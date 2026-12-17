import {createHash} from 'node:crypto'
import {readFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {savePrivate} from './firestore.mjs'
import {packPublic,publicWindowMs} from './public-pack.mjs'
import {emptyPayload,hourMs,hourPages} from './public-pages.mjs'

const validKey=k=>/^[0-9a-f]{64}$/.test(k)
const digest=batch=>createHash('sha256').update(batch.payload).digest('hex')
async function manifest(file){
 try{return JSON.parse(await readFile(file,'utf8'))}
 catch(e){if(e.code!=='ENOENT')throw e;return {}}
}

// Rebuild the in-memory hour index once after startup. The disk manifest
// contains only confirmed document digests and timestamps, never payloads.
export function publicSync({dir,secret,commit,retire,includeModels=false}){
 const cache=join(dir,'sources-v1'),file=join(dir,'public-sent-v2.json')
 const oldFile=join(dir,'public-sent-v1.json')
 const dirty=new Set(),revisit=new Map(),sources=new Map(),hours=new Map()
 let sent,previous,edgeMs,openHour
 function changed(key){
  if(!validKey(key))throw Error('Invalid source key')
  dirty.add(key)
 }
 async function refresh(key,now,touched){
  const session=JSON.parse(await readFile(join(cache,key),'utf8'))
  let next=Infinity,recent=false
  for(const [time] of session.rows){
   if(time<now-publicWindowMs)continue
   if(time>now)next=Math.min(next,time)
   else{
    recent=true
    next=Math.min(next,time+publicWindowMs+1)
   }
  }
  if(next===Infinity)revisit.delete(key)
  else revisit.set(key,next)
  const before=sources.get(key)||new Map(),after=new Map()
  if(recent){
   for(const b of packPublic(session,secret,now,includeModels)){
    const hour=Math.floor(b.fromMs/hourMs)
    if(!after.has(hour))after.set(hour,[])
    after.get(hour).push(b)
   }
  }
  for(const hour of new Set([...before.keys(),...after.keys()])){
   const old=before.get(hour),batches=after.get(hour)
   if(old&&batches&&old.length===batches.length&&old.every((b,i)=>b.payload===batches[i].payload))continue
   touched.add(hour)
   if(!hours.has(hour))hours.set(hour,new Map())
   const entries=hours.get(hour)
   if(batches)entries.set(key,batches)
   else entries.delete(key)
   if(!entries.size)hours.delete(hour)
  }
  if(after.size)sources.set(key,after)
  else sources.delete(key)
 }
 function updatesFor(hour,now){
  const unique=new Map()
  for(const batches of hours.get(hour)?.values()||[]){
   for(const b of batches){
    // A session can move from a live file to a compressed archive.
    const old=unique.get(b.id)
    if(!old||b.toMs>old.toMs||(b.toMs===old.toMs&&b.payload.length>old.payload.length))unique.set(b.id,b)
   }
  }
  const pages=hourPages(hour,unique.values(),secret,edgeMs,hour<openHour)
  const present=new Set(pages.map(b=>b.id))
  const updates=pages.filter(b=>sent[b.id]?.hash!==digest(b))
  // A surplus page still costs a read even when cleared. Replace it with an
  // empty, expiring marker in the same commit as the surviving rows. Retire
  // legacy empty pages too. Only cleanup() may delete expired documents.
  const cutoff=now-publicWindowMs
  for(const [id,b] of Object.entries(sent)){
   if(Math.floor(b.fromMs/hourMs)!==hour||present.has(id)||b.fromMs<cutoff||(b.empty&&b.fromMs===cutoff))continue
   updates.push({id,payload:emptyPayload})
  }
  return updates
 }
 async function cleanup(index,path,remove,now){
  const expired=Object.keys(index).filter(id=>index[id].toMs<now-publicWindowMs-300000)
  for(let i=0;i<expired.length;i+=100){
   const ids=expired.slice(i,i+100)
   await remove([],ids)
   for(const id of ids)delete index[id]
   await savePrivate(path,index)
  }
  return expired.length
 }
 async function flushCurrent(at){
  const now=at??Date.now()
  const touched=new Set()
  if(!sent){
   const keys=await readdir(cache).catch(e=>{if(e.code==='ENOENT')return [];throw e})
   for(const key of keys)if(validKey(key))changed(key)
   sent=await manifest(file)
   for(const b of Object.values(sent))if(b.fromMs>=now-publicWindowMs)touched.add(Math.floor(b.fromMs/hourMs))
  }
  for(const [key,at] of revisit)if(at<=now)changed(key)
  const work=[...dirty]
  dirty.clear()
  let writes=0
  try{
   for(const key of work)await refresh(key,now,touched)
   // The last open hour may have gone quiet. Compact it once, even if no
   // source has changed since the hour rolled over.
   const current=Math.floor(now/hourMs)
   if(current!==openHour){
    if(hours.has(openHour))touched.add(openHour)
    openHour=current
   }
   // The guest query allows 15s for clock difference. With a 10s collector
   // interval, keep at least 30s separate and move the split twice per minute.
   const cutoff=now-publicWindowMs
   const nextEdge=Math.ceil(cutoff/30000)*30000+30000
   if(edgeMs!==nextEdge){
    edgeMs=nextEdge
    for(let h=Math.floor(cutoff/hourMs);h<=Math.floor(edgeMs/hourMs);h++){
     if(hours.has(h))touched.add(h)
    }
   }
   // Keep each affected hour atomic, batching only as needed for the REST size limit.
   const changes=[...touched].sort((a,b)=>b-a).map(hour=>updatesFor(hour,now))
   let pending=[]
   async function send(){
    if(!pending.length)return
    // A large first upload can outlast the rules' 60s write grace. Stamp
    // only empty markers at send time, outside the guest query's 15s margin.
    const expiredAt=(at??Date.now())-publicWindowMs
    for(const b of pending)if(b.payload===emptyPayload)b.fromMs=b.toMs=expiredAt
    await commit(pending)
    for(const b of pending)sent[b.id]={hash:digest(b),fromMs:b.fromMs,toMs:b.toMs,empty:b.payload===emptyPayload}
    writes+=pending.length
    await savePrivate(file,sent)
    pending=[]
   }
   for(const updates of changes){
    if(pending.length+updates.length>25)await send()
    for(const b of updates){
     if(pending.length===25)await send()
     pending.push(b)
    }
   }
   await send()
  }catch(error){
   // Reload acknowledged state and recut expired rows after an interrupted commit.
   sent=undefined
   hours.clear();sources.clear();revisit.clear()
   throw error
  }
  return {writes,removed:await cleanup(sent,file,commit,now)}
 }
 // Watchers retry the retired collection independently. A rejection there
 // cannot put current live pages and their return updates into backoff.
 async function cleanupLegacy(at=Date.now()){
  if(!retire)return {removed:0}
  previous??=await manifest(oldFile)
  return {removed:await cleanup(previous,oldFile,retire,at)}
 }
 async function flush(at){
  const current=await flushCurrent(at)
  current.removed+=(await cleanupLegacy(at)).removed
  return current
 }
 return {changed,flush,flushCurrent,cleanupLegacy}
}
