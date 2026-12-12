import {createHmac} from 'node:crypto'
import {pack} from './pack.mjs'

const hour=3600000
export const publicWindowMs=7*24*hour

// Use a separate key for every public alias, including usage groups and call IDs.
// Pack before slicing by time so expiration never renumbers the surviving calls.
export function packPublic(session,secret,now=Date.now()){
 if(typeof secret!=='string'||secret.length<32)throw Error('A private device key is required')
 if(!Number.isSafeInteger(now)||now<0)throw Error('Invalid public snapshot time')
 const key=createHmac('sha256',secret).update('agent-orbit/public/v1').digest('hex')
 const cutoff=now-publicWindowMs
 const result=[]
 for(const batch of pack(session,key)){
  if(batch.toMs<cutoff||batch.fromMs>now)continue
  const {family,id,role,parent,rows}=JSON.parse(batch.payload)
  const buckets=new Map()
  for(const row of rows){
   const [time,actor,kind,target,,items,purpose,,usage,call]=row
   if(time<cutoff||time>now)continue
   const bucket=Math.floor(time/hour)
   if(!buckets.has(bucket))buckets.set(bucket,[])
   // Preserve the graph topology, never a filename, extension or terminal ID.
   const objects=items.map(({key,type})=>({key,type,label:type==='file'?'File':'Terminal'}))
   buckets.get(bucket).push([time,actor,kind,target,'tool',objects,purpose,'',usage,call])
  }
  // A long-running session can span days. Each document covers at most one
  // UTC hour, and its oldest event controls the read deadline in Firestore.
  for(const [bucket,events] of buckets){
   const times=events.map(row=>row[0])
   const name=createHmac('sha256',key).update(batch.id+':'+bucket).digest('hex')
   const payload=JSON.stringify({family,id,role,parent,project:'Public',rows:events})
   result.push({id:name,fromMs:Math.min(...times),toMs:Math.max(...times),payload})
  }
 }
 return result
}
