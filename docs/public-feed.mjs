// UTC-hour pages never span two hours. One live listener covers the last six
// hours. Selecting a longer range fetches only the missing prefix, once.
const hour=3600000,week=168*hour
const floorHour=ms=>Math.floor(ms/hour)*hour
const duration=ms=>[hour,6*hour,24*hour,week].includes(ms)?ms:6*hour

async function unpack(doc,decode){
 const {fromMs,toMs,payload}=doc.data()
 if(typeof payload!=='string'||payload.length>204800||!payload.startsWith('gz:'))throw Error('Invalid guest page')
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
 // A compacted page may have several fragments of the same session. [] clears
 // an obsolete page. Every nonempty fragment passes the existing row checks.
 return parts.map(part=>{
  const s=decode({data:()=>({fromMs,toMs,payload:JSON.stringify(part)})})
  if(!s||s.project!=='Public'||s.rows.some(row=>
   row[4]!=='tool'||row[7]!==''||row[5].some(o=>o.label!==(o.type==='file'?'File':'Terminal'))))
   throw Error('Invalid guest fragment')
  return s
 })
}

export function subscribePublic(api,db,windowMs,update,failed,decode){
 const collection=api.collection(db,'orbitPublicV2')
 const pages=new Map()
 let interval=duration(windowMs),shown=new Map()
 let active=true,replace=true,offline=false,ready=false,stop,renew,epoch=0
 let coverage,loading=false
 const desired=()=>interval===week?Date.now()-week:floorHour(Date.now()-interval)

 function render(metadata=false){
  if(!active)return
  const cutoff=Date.now()-interval,expiry=Date.now()-week
  // Discard expired rows from the in-memory history even during idle Replay.
  for(const [id,page] of pages){
   if(page.toMs<expiry)pages.delete(id)
   else if(page.fromMs<expiry&&page.parts){
    for(const s of page.parts)s.rows=s.rows.filter(r=>r[0]>=expiry)
    page.fromMs=expiry
   }
  }
  if(!ready||desired()<coverage)return
  const next=new Map(),updates=[]
  let invalid=0
  for(const [id,page] of pages){
   if(page.toMs<cutoff)continue
   if(!page.parts){invalid++;continue}
   for(const [i,s] of page.parts.entries()){
    const rows=s.rows.filter(r=>r[0]>=cutoff)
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
  if(first||metadata||updates.length)update({updates,first,offline,limited:false,invalid})
 }

 const prune=()=>render()
 const timer=setInterval(prune,15000)
 const page=globalThis.document
 page?.addEventListener('visibilitychange',prune)
 function close(){
  if(!active)return
  active=false
  stop?.()
  clearInterval(timer)
  clearTimeout(renew)
  page?.removeEventListener('visibilitychange',prune)
  pages.clear()
  shown.clear()
 }
 function error(e){
  if(!active)return
  close()
  failed(e.code)
 }
 async function apply(changes,generation){
  // A single atomic commit may move rows from the tail to another document.
  // Decode the whole snapshot before updating any keys visible to the graph.
  const results=await Promise.all(changes.map(async({doc,type})=>{
   if(type==='removed')return [doc.id,null]
   const {fromMs,toMs}=doc.data()
   const parts=await unpack(doc,decode).catch(()=>null)
   return [doc.id,{fromMs,toMs,parts}]
  }))
  if(!active||generation!==epoch)return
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
      // The server compares fromMs to request.time. Leave room for transport
      // delay and retry with more margin when the viewer's clock runs slow.
      const q=api.query(collection,api.where('fromMs','>=',lower+margin),api.where('fromMs','<',coverage))
      const snapshot=await api.getDocsFromServer(q)
      if(!active||generation!==epoch)return
      await apply(snapshot.docs.map(doc=>({doc})),generation)
      if(!active||generation!==epoch)return
      coverage=lower
      break
     }catch(e){
      if(!active||generation!==epoch)return
      if(e.code!=='permission-denied'||margin===900000||!full)throw e
     }
    }
   }
   render()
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
  if(desired()<coverage)history()
  else render()
 }
 function connect(){
  const generation=++epoch
  const valid=()=>active&&generation===epoch
  const split=floorHour(Date.now()-6*hour)
  stop?.()
  ready=false
  loading=false
  coverage=split
  pages.clear()
  let initial=true,queue=Promise.resolve()
  try{
   const live=api.query(collection,api.where('fromMs','>=',split))
   stop=api.onSnapshot(live,{includeMetadataChanges:true},snapshot=>{
    if(!valid()||(initial&&snapshot.metadata.fromCache))return
    const changes=initial?snapshot.docs.map(doc=>({doc})):snapshot.docChanges()
    initial=false
    // A larger page can take longer to decompress than a later tail update.
    queue=queue.then(async()=>{
     if(!valid())return
     await apply(changes,generation)
     if(!valid())return
     ready=true
     offline=snapshot.metadata.fromCache
     render(true)
    }).catch(e=>{if(valid())error(e)})
    return queue
   },e=>{if(valid())error(e)})
   history()
   // Rotate the live bound well before it reaches Firestore's seven-day limit.
   renew=setTimeout(connect,12*hour)
  }catch(e){error(e)}
 }
 connect()
 return close
}
