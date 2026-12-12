import {homedir,tmpdir} from 'node:os'
import {join} from 'node:path'
import {readFile,mkdtempDisposable} from 'node:fs/promises'
import {randomBytes} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import {device,firestore,uploadSession,checkConfig} from './firestore.mjs'
import {readSources} from './reader.mjs'
import {pack} from './pack.mjs'

process.umask(0o077)
const home=homedir(),action=process.argv[2]
const config=JSON.parse(await readFile(new URL('../docs/firebase-config.json',import.meta.url),'utf8'))
const dir=join(home,'.agent-orbit',config.projectId)
const code=e=>e.status?'HTTP '+e.status:e.code||e.name

async function preview(){
 await using temp=await mkdtempDisposable(join(tmpdir(),'orbit-preview-'))
 const summary={files:0,events:0,documents:0,bytes:0,errors:0},secret=randomBytes(32).toString('hex')
 const archives=process.argv.includes('--archives')
 for await(const session of readSources({home,cacheDir:temp.path,archives,onError:()=>summary.errors++})){
  summary.files++;summary.events+=session.rows.length
  for(const batch of pack(session,secret)){
   summary.documents++
   summary.bytes+=Buffer.byteLength(batch.payload)
  }
 }
 console.log(JSON.stringify(summary))
}

async function main(){
 if(action==='preview')return preview()
 if(!['enroll','once','watch','rules'].includes(action))throw Error('Use preview, enroll, rules, once, or watch')
 checkConfig(config)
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
 async function loop(archives,delay){
  let backoff=0
  do{
   const started=Date.now()
   let files=0,writes=0,errors=0
   try{
    for await(const session of readSources({home,cacheDir:dir,archives,onError:()=>errors++})){
     writes+=await uploadSession(session,options)
     files++
    }
    if(writes||errors||action==='once')console.log(new Date().toISOString(),archives?'history':'live',{files,writes,errors})
    backoff=0
   }catch(e){
    if(action==='once')throw e
    backoff=e.status===429?900000:Math.min(Math.max(5000,backoff*2),300000)
    console.error(new Date().toISOString(),'Sync paused',code(e),'retry in',backoff/1000,'s')
   }
   if(action==='once')break
   await wait(backoff||Math.max(500,delay-(Date.now()-started)))
  }while(true)
 }
 // Keep historical decompression off the critical path of ongoing sessions.
 await Promise.all([loop(false,5000),loop('only',15*60000)])
}
main().catch(e=>{console.error('Orbit',code(e));process.exitCode=1})
