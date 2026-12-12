import {createHash} from 'node:crypto'
import {readFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {savePrivate} from './firestore.mjs'
import {packPublic,publicWindowMs} from './public-pack.mjs'

const validKey=k=>/^[0-9a-f]{64}$/.test(k)
const digest=batch=>createHash('sha256').update(batch.payload).digest('hex')

// Read only locally acknowledged snapshots. A new installation can backfill the
// rolling week even when the private collector has no new log entries to send.
export function publicSync({dir,secret,commit}){
 const cache=join(dir,'sources-v1'),manifest=join(dir,'public-sent-v1.json')
 const dirty=new Set(),revisit=new Map()
 let sent
 function changed(key){
  if(!validKey(key))throw Error('Invalid source key')
  dirty.add(key)
 }
 async function flush(now=Date.now()){
  if(!sent){
   const keys=await readdir(cache).catch(e=>{if(e.code==='ENOENT')return [];throw e})
   for(const key of keys)if(validKey(key))changed(key)
   try{sent=JSON.parse(await readFile(manifest,'utf8'))}
   catch(e){if(e.code!=='ENOENT')throw e;sent={}}
  }
  for(const [key,at] of revisit)if(at<=now)changed(key)
  const work=[...dirty]
  dirty.clear()
  const pending=new Map()
  let writes=0,removed=0
  try{
   for(const key of work){
    const session=JSON.parse(await readFile(join(cache,key),'utf8'))
    let next=Infinity,recent=false
    for(const [time] of session.rows){
     if(time<now-publicWindowMs)continue
     if(time>now)next=Math.min(next,time)
     else{
      recent=true
      // Recut a partially expired batch even when its source file is idle.
      next=Math.min(next,time+publicWindowMs+1)
     }
    }
    if(next===Infinity)revisit.delete(key)
    else revisit.set(key,next)
    if(!recent)continue
    for(const batch of packPublic(session,secret,now)){
     if(sent[batch.id]?.hash!==digest(batch))pending.set(batch.id,batch)
    }
   }
   const updates=[...pending.values()].sort((a,b)=>b.toMs-a.toMs)
   for(let i=0;i<updates.length;i+=25){
    const group=updates.slice(i,i+25)
    await commit(group)
    for(const b of group)sent[b.id]={hash:digest(b),toMs:b.toMs}
    writes+=group.length
    await savePrivate(manifest,sent)
   }
  }catch(error){
   // Repack on retry; the cutoff may have advanced since a failed commit.
   for(const key of work)changed(key)
   sent=undefined
   throw error
  }
  // Security rules stop reads on expiry even if the device is asleep. Reclaim
  // only our own expired public copies, with clock skew margin for cleanup.
  const expired=Object.keys(sent).filter(id=>sent[id].toMs<now-publicWindowMs-300000)
  for(let i=0;i<expired.length;i+=100){
   const ids=expired.slice(i,i+100)
   await commit([],ids)
   for(const id of ids)delete sent[id]
   removed+=ids.length
   await savePrivate(manifest,sent)
  }
  return {writes,removed}
 }
 return {changed,flush}
}
