import {createHmac} from 'node:crypto'
import {readFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {deviceId,devicePlatform,sourceOf} from './device-id.mjs'
import {pack} from './pack.mjs'

// A zero time range reserves these documents for the owner's device lookup.
// Only index previously acknowledged sessions. Never replay event snapshots
// from the cache, which may predate a correction to the original usage.
export async function indexDevices({dir,secret,commit}){
 const cache=join(dir,'sources-v1')
 const sessions=new Map()
 let skipped=0
 for(const file of await readdir(cache,{withFileTypes:true})){
  if(!file.isFile()||!/^[a-f0-9]{64}$/.test(file.name))continue
  const s=JSON.parse(await readFile(join(cache,file.name),'utf8'))
  if(!s.rows?.length)continue
  const source=sourceOf(file.name,s)
  if(source==='local'&&!s.stamp){skipped++;continue}
  // Use the same alias and first batch ID as the original uploader.
  const [first]=pack({...s,rows:[s.rows[0]]},secret)
  let sent
  try{sent=JSON.parse(await readFile(join(dir,'sent-v1',first.id),'utf8'))}
  catch(error){if(error.code!=='ENOENT')throw error}
  if(!/^[a-f0-9]{64}$/.test(sent?.[first.id])){skipped++;continue}
  const {id}=JSON.parse(first.payload)
  if(sessions.has(id)&&sessions.get(id)!==source)throw Error('Conflicting session origins')
  sessions.set(id,source)
 }
 const batches=[],counts={local:0,relay:0,skipped}
 for(const source of ['local','relay']){
  const ids=[...sessions.keys()].filter(id=>sessions.get(id)===source).sort()
  counts[source]=ids.length
  for(let i=0;i<ids.length;i+=6000){
   const id=createHmac('sha256',secret).update('orbit/private/devices/v1/'+source+'/'+i).digest('hex')
   const payload=JSON.stringify({type:'devices-v1',deviceId:deviceId(secret,'private',source),
    devicePlatform:devicePlatform(source),sessions:ids.slice(i,i+6000)})
   batches.push({id,fromMs:0,toMs:0,payload})
  }
 }
 if(commit)for(let i=0;i<batches.length;i+=25)await commit(batches.slice(i,i+25))
 return {...counts,documents:batches.length,writes:commit?batches.length:0}
}
