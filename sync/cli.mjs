import {homedir,tmpdir} from 'node:os'
import {join} from 'node:path'
import {readFile,mkdtemp,rm} from 'node:fs/promises'
import {randomBytes} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import {device,firestore,publicStore,legacyPublicStore,uploadSession,checkConfig} from './firestore.mjs'
import {deviceId} from './device-id.mjs'
import {publicSync} from './public-sync.mjs'
import {readSources} from './reader.mjs'
import {pack} from './pack.mjs'
import {receiveWindows,windowsHost} from './windows.mjs'

process.umask(0o077)
const home=homedir(),action=process.argv[2]
const config=JSON.parse(await readFile(new URL('../docs/firebase-config.json',import.meta.url),'utf8'))
const dir=join(home,'.agent-orbit',config.projectId)
const code=e=>e.status?'HTTP '+e.status:e.code||e.name

async function preview(){
 const cacheDir=await mkdtemp(join(tmpdir(),'orbit-preview-'))
 const summary={files:0,events:0,documents:0,bytes:0,errors:0},secret=randomBytes(32).toString('hex')
 const archives=process.argv.includes('--archives')
 try{
  for await(const session of readSources({home,cacheDir,archives,onError:()=>summary.errors++})){
   summary.files++;summary.events+=session.rows.length
   for(const batch of pack(session,secret)){
    summary.documents++
    summary.bytes+=Buffer.byteLength(batch.payload)
   }
  }
 }finally{
  await rm(cacheDir,{recursive:true,force:true})
 }
 console.log(JSON.stringify(summary))
}

async function main(){
 if(action==='preview')return preview()
 if(!['enroll','once','watch','rules','device-id','index-devices'].includes(action))throw Error('Use preview, enroll, device-id, index-devices, rules, once, or watch')
 checkConfig(config)
 if(action==='device-id'){
  // Inspect an existing installation without enrollment, token refresh or writes.
  const {project,secret}=JSON.parse(await readFile(join(dir,'device.json'),'utf8'))
  if(project!==config.projectId)throw Error('Device project mismatch')
  console.log(deviceId(secret))
  return
 }
 const auth=await device(config,dir,action==='enroll')
 if(action==='enroll'){console.log('Collector identity ready. No events uploaded.');return}
 if(action==='rules'){
  // Keep real identities in a private file, never in the repository.
  const {writeFile}=await import('node:fs/promises')
  const email=(await readFile(join(dir,'viewer.txt'),'utf8')).trim()
  if(!/^[a-z0-9._%+-]+@[a-z0-9.-]+$/i.test(email)||!/^\w+$/.test(auth.uid))throw Error('Invalid identity')
  const rules=await readFile(new URL('../firestore.rules',import.meta.url),'utf8')
  await writeFile(join(dir,'firestore.rules'),rules.replace('OWNER@example.invalid',email).replace('DEVICE_UID',auth.uid),{mode:0o600})
  return
 }
 const commit=firestore(config.projectId,auth.token)
 const options={dir,secret:auth.secret,commit}
 if(action==='index-devices'){
  const {indexDevices}=await import('./private-index.mjs')
  const apply=process.argv.includes('--apply')
  console.log(await indexDevices({...options,commit:apply?commit:undefined}))
  return
 }
 const guests=process.argv.includes('--public')?
  publicSync({...options,includeModels:process.argv.includes('--public-models'),
   commit:publicStore(config.projectId,auth.token),retire:legacyPublicStore(config.projectId,auth.token)}):null
 async function loop(name,delay,run,minRetry=5000){
  let backoff=0
  do{
   const started=Date.now()
   try{
    const result=await run()
    if(result.writes||result.errors||result.removed||action==='once')console.log(new Date().toISOString(),name,result)
    backoff=0
   }catch(e){
    if(action==='once')throw e
    backoff=e.status===429?900000:Math.min(Math.max(minRetry,backoff*2),300000)
    console.error(new Date().toISOString(),name,'sync paused',code(e),'retry in',backoff/1000,'s')
   }
   if(action==='once')break
   await wait(backoff||Math.max(500,delay-(Date.now()-started)))
  }while(true)
 }
 async function collect(archives){
  let files=0,writes=0,errors=0
  const source={home,cacheDir:dir,archives,onError:()=>errors++,onCheckpoint:guests?.changed}
  for await(const session of readSources(source)){
   writes+=await uploadSession(session,options)
   files++
  }
  return {files,writes,errors}
 }
 // Public retries must never delay the owner's live feed or archived history.
 const host=windowsHost(process.argv)
 const jobs=[loop('live',5000,()=>collect(false)),loop('history',15*60000,()=>collect('only'))]
 if(host)jobs.push(loop('windows',30000,()=>receiveWindows(host,options,guests?.changed,action==='once')))
 if(guests&&action==='watch'){
  jobs.push(loop('public',10000,guests.flushCurrent))
  jobs.push(loop('legacy public cleanup',300000,guests.cleanupLegacy,300000))
 }
 await Promise.all(jobs)
 if(guests&&action==='once')await loop('public',0,guests.flush)
}
main().catch(e=>{console.error('Orbit',code(e));process.exitCode=1})
