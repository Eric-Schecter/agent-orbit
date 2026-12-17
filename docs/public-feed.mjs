// Public queries are ordered by the oldest row in each UTC-hour page.
// A cold visit opens six live hours. Reopening a recent snapshot rechecks
// the last two hour buckets (including the last compaction) and any gap.
import {safeLabel} from './model-ids.mjs?v=3'
import {validReturns} from './return-times.mjs?v=1'
const hour=3600000,week=168*hour
const floorHour=ms=>Math.floor(ms/hour)*hour
const duration=ms=>[hour,6*hour,24*hour,week].includes(ms)?ms:6*hour

async function unpack(raw,decode){
 const {fromMs,toMs,payload}=raw
 if(!Number.isSafeInteger(fromMs)||!Number.isSafeInteger(toMs)||fromMs>toMs||floorHour(fromMs)!==floorHour(toMs)||
   typeof payload!=='string'||payload.length>204800||!payload.startsWith('gz:'))throw Error('Invalid guest page')
 const bytes=Uint8Array.from(atob(payload.slice(3)),c=>c.charCodeAt(0))
 const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
 const reader=stream.getReader(),text=new TextDecoder()
 let json='',size=0
 while(true){
  const {done,value}=await reader.read()
  if(done)break
  size+=value.length
  if(size>2*1024*1024){
   await reader.cancel()
   throw Error('Oversize guest page')
  }
  json+=text.decode(value,{stream:true})
 }
 const parts=JSON.parse(json+text.decode())
 if(!Array.isArray(parts))throw Error('Invalid guest payload')
 let cacheable=true
 // [] clears an obsolete page. Never persist legacy device tags or extra
 // metadata, even when the decoder can safely display the public rows.
 const sessions=parts.map(part=>{
  const s=decode({data:()=>({fromMs,toMs,payload:JSON.stringify(part)})})
  if(!s||s.project!=='Public'||s.rows.some(row=>
   row[4]!=='tool'||row[7]!==''||row[5].some(o=>o.label!==(o.type==='file'?'File':'Terminal'))))
   throw Error('Invalid guest fragment')
  if(Object.keys(part).some(k=>!['family','id','role','parent','project','rows','models','returns'].includes(k))||
     !validReturns(part)||
     part.models!==undefined&&(!Array.isArray(part.models)||part.models.length!==s.rows.length||
       part.models.some(v=>v!==null&&!safeLabel(v)))||
     s.rows.some(r=>r[5].some(o=>Object.keys(o).length!==3)||r[8]&&Object.keys(r[8]).length!==7))cacheable=false
  return s
 })
 return {raw,parts:sessions,cacheable}
}

export function subscribePublic(api,db,windowMs,update,failed,decode,cache){
 const collection=api.collection(db,'orbitPublicV2')
 const pages=new Map(),page=globalThis.document
 let interval=duration(windowMs),shown=new Map()
 let active=true,replace=true,offline=true,ready=false,stop,renew,epoch=0
 let coverage,available,savedAt,checkedAt,checking,loading=false,paused=false,pauseTimer,reason
 const desired=()=>interval===week?Date.now()-week:floorHour(Date.now()-interval)

 function render(metadata=false){
  if(!active)return
  const now=Date.now(),cutoff=now-interval,expiry=now-week
  // Discard expired rows even during offline Replay or a long idle tab.
  for(const [id,{raw,parts}] of pages){
   if(raw.toMs<expiry)pages.delete(id)
   else if(raw.fromMs<expiry&&parts){
    for(const s of parts)s.rows=s.rows.filter(r=>r[0]>=expiry)
   }
  }
  if(!savedAt)return
  const pending=offline||!ready||desired()<coverage
  const next=new Map(),updates=[]
  let invalid=0
  for(const [id,{raw,parts}] of pages){
   if(raw.toMs<cutoff||raw.toMs<available)continue
   if(!parts){invalid++;continue}
   for(const [i,s] of parts.entries()){
    const rows=s.rows.filter(r=>r[0]>=cutoff&&r[0]<=now)
    if(!rows.length)continue
    const key=id+'/'+i,last=shown.get(key)
    next.set(key,{source:s,count:rows.length})
    if(replace||last?.source!==s||last.count!==rows.length){
     // The graph resolves targets in place. Leave cached aliases untouched.
     updates.push([key,{...s,rows:rows.map(r=>r.slice())}])
    }
   }
  }
  if(!replace)for(const key of shown.keys())if(!next.has(key))updates.push([key,null])
  shown=next
  const first=replace
  replace=false
  if(first||metadata||updates.length)update({updates,first,offline:pending,limited:false,invalid,
    cachedAt:pending?savedAt:undefined,partial:cutoff<available,reason})
 }
 function publish(metadata=false){
  if(!ready||offline)return
  // Preserve the confirmed tail even if a larger history request fails.
  // The stored coverage only advances after each history query succeeds.
  available=coverage
  checkedAt=checking
  savedAt=Date.now()
  if(desired()>=coverage)render(metadata)
  if(!cache)return
  const records=[]
  for(const {raw,parts,cacheable} of pages.values()){
   if(raw.toMs<coverage)continue
   if(!cacheable)return // Never mark a partial or invalid interval complete.
   if(parts.length)records.push(raw)
  }
  cache.save({pages:records,coverage,savedAt,checkedAt}).catch(()=>{})
 }
 const timer=setInterval(()=>render(),15000)
 function disconnect(){
  ++epoch
  clearTimeout(renew)
  stop?.()
  stop=undefined
  ready=loading=false
 }
 function close(){
  if(!active)return
  active=false
  disconnect()
  clearInterval(timer)
  clearTimeout(pauseTimer)
  page?.removeEventListener('visibilitychange',visibility)
  pages.clear()
  shown.clear()
 }
 function error(e){
  if(!active)return
  if(savedAt&&['resource-exhausted','unavailable','deadline-exceeded','aborted'].includes(e.code)){
   disconnect()
   reason=e.code
   offline=true
   render(true)
   return
  }
  close()
  failed(e.code)
 }
 async function apply(changes,generation,lower,upper=Infinity){
  // Decode the whole snapshot before updating any keys visible to the graph.
  const results=await Promise.all(changes.map(async({doc,type})=>{
   if(type==='removed')return [doc.id,null]
   const {fromMs,toMs,payload}=doc.data()
   const raw={id:doc.id,fromMs,toMs,payload},prev=pages.get(doc.id)
   if(prev&&prev.raw.payload===payload&&prev.raw.fromMs===fromMs&&prev.raw.toMs===toMs)return [doc.id,prev]
   return [doc.id,await unpack(raw,decode).catch(()=>({raw,parts:null}))]
  }))
  if(!active||generation!==epoch)return
  // Full server snapshots also remove obsolete IDs after compaction.
  if(lower!==undefined){
   for(const [id,{raw}] of pages)if(raw.toMs>=lower&&raw.fromMs<upper)pages.delete(id)
  }
  for(const [id,result] of results){
   if(result)pages.set(id,result)
   else pages.delete(id)
  }
 }

 async function history(){
  if(!active||loading)return
  loading=true
  const generation=epoch
  try{
   while(desired()<coverage){
    const lower=desired(),full=interval===week
    for(const margin of full?[15000,120000,900000]:[0]){
     try{
      const q=api.query(collection,api.where('fromMs','>=',lower+margin),api.where('fromMs','<',coverage))
      const snapshot=await api.getDocsFromServer(q)
      if(!active||generation!==epoch)return
      await apply(snapshot.docs.map(doc=>({doc})),generation,lower,coverage)
      if(!active||generation!==epoch)return
      coverage=lower
      break
     }catch(e){
      if(!active||generation!==epoch)return
      if(e.code!=='permission-denied'||margin===900000||!full)throw e
     }
    }
   }
   publish(true)
  }catch(e){
   if(active&&generation===epoch&&desired()<coverage)error(e)
  }finally{
   if(generation===epoch)loading=false
  }
 }

 close.setWindow=ms=>{
  if(!active)return
  interval=duration(ms)
  replace=true
  if(offline)render(true)
  if(!paused&&!reason&&desired()<coverage)history()
  else if(!offline)render()
 }
 function connect(rotate=false){
  if(!active||paused)return
  const continuous=rotate&&ready&&!offline&&!loading
  disconnect()
  offline=true
  if(rotate)render(true)
  const generation=epoch,valid=()=>active&&generation===epoch
  const now=Date.now(),warm=continuous||savedAt&&now-checkedAt<6*hour
  const split=warm?Math.min(floorHour(now)-hour,floorHour(continuous?now:savedAt)):floorHour(now-6*hour)
  coverage=warm?Math.min(available,split):split
  checking=warm?checkedAt:now
  reason=undefined
  let initial=true,queue=Promise.resolve()
  try{
   const live=api.query(collection,api.where('fromMs','>=',split))
   stop=api.onSnapshot(live,{includeMetadataChanges:true},snapshot=>{
    if(!valid()||(initial&&snapshot.metadata.fromCache))return
    const full=initial,changes=full?snapshot.docs.map(doc=>({doc})):snapshot.docChanges()
    initial=false
    // A larger page can take longer to decompress than a later tail update.
    queue=queue.then(async()=>{
     if(!valid())return
     await apply(changes,generation,full?split:undefined)
     if(!valid())return
     ready=true
     offline=snapshot.metadata.fromCache
     if(offline)render(true)
     else publish(true)
    }).catch(e=>{if(valid())error(e)})
    return queue
   },e=>{if(valid())error(e)})
   if(!valid()){stop?.();stop=undefined;return}
   if(desired()<coverage)history()
   // Stay within the seven-day read rule even for a permanently open tab.
   renew=setTimeout(()=>connect(true),12*hour)
  }catch(e){error(e)}
 }
 function visibility(){
  clearTimeout(pauseTimer)
  render()
  if(page.hidden){
   pauseTimer=setTimeout(()=>{
    if(!active||!page.hidden)return
    paused=true
    disconnect()
    offline=true
   },60000)
  }else if(paused){
   paused=false
   render(true)
   connect()
  }
 }
 async function restore(){
  let timeout
  try{
   const data=await Promise.race([cache.load(),new Promise(resolve=>{timeout=setTimeout(resolve,1500)})])
   if(!active||!data)return
   const entries=await Promise.all(data.pages.map(raw=>unpack(raw,decode)))
   if(!active||entries.some(p=>!p.cacheable))return
   for(const entry of entries)pages.set(entry.raw.id,entry)
   available=data.coverage
   savedAt=data.savedAt
   checkedAt=data.checkedAt??savedAt
   render(true)
  }catch{/* Unavailable storage or invalid pages require a cold fetch. */}
  finally{
   clearTimeout(timeout)
   connect()
  }
 }
 page?.addEventListener('visibilitychange',visibility)
 if(page?.hidden)visibility()
 if(cache)restore()
 else connect()
 return close
}
