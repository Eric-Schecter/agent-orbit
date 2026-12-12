import {createHmac} from 'node:crypto'
import {pack} from './pack.mjs'
import {deviceId,devicePlatform,sourceOf} from './device-id.mjs'
import {addModel} from '../docs/model-ids.mjs'

const hour=3600000
export const publicWindowMs=7*24*hour

// Use a separate key for every public alias, including usage groups and call IDs.
// Pack before slicing by time so expiration never renumbers the surviving calls.
export function packPublic(session,secret,now=Date.now(),includeModels=false,includeDevices=false){
 if(typeof secret!=='string'||secret.length<32)throw Error('A private device key is required')
 if(!Number.isSafeInteger(now)||now<0)throw Error('Invalid public snapshot time')
 const key=createHmac('sha256',secret).update('agent-orbit/public/v1').digest('hex')
 const source=includeDevices?sourceOf(session.key,session):undefined
 const device=source?{deviceId:deviceId(secret,'public',source),devicePlatform:devicePlatform(source)}:undefined
 const cutoff=now-publicWindowMs
 const result=[]
 for(const batch of pack(session,key)){
  if(batch.toMs<cutoff||batch.fromMs>now)continue
  const {family,id,role,parent,rows,models}=JSON.parse(batch.payload)
  const buckets=new Map()
  for(const [i,row] of rows.entries()){
   const [time,actor,kind,target,,items,purpose,,usage,call]=row
   if(time<cutoff||time>now)continue
   const bucket=Math.floor(time/hour)
   if(!buckets.has(bucket))buckets.set(bucket,{rows:[]})
   // Preserve the graph topology, never a filename, extension or terminal ID.
   const objects=items.map(({key,type})=>({key,type,label:type==='file'?'File':'Terminal'}))
   const part=buckets.get(bucket)
   part.rows.push([time,actor,kind,target,'tool',objects,purpose,'',usage,call])
   if(includeModels)addModel(part,models?.[i])
  }
  // A long-running session can span days. Each document covers at most one
  // UTC hour, and its oldest event controls the read deadline in Firestore.
  for(const [bucket,part] of buckets){
   const times=part.rows.map(row=>row[0])
   const name=createHmac('sha256',key).update(batch.id+':'+bucket).digest('hex')
   const payload=JSON.stringify({family,id,role,parent,project:'Public',...part,...device})
   result.push({id:name,fromMs:Math.min(...times),toMs:Math.max(...times),payload})
  }
 }
 return result
}
