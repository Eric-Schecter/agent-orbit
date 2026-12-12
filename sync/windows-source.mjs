// Launched by the collector over SSH. The Windows account keeps its own
// parser cache and masking key. Only allowlisted event fields cross SSH.
import {homedir} from 'node:os'
import {join} from 'node:path'
import {createHash,randomBytes} from 'node:crypto'
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises'
import {gzipSync} from 'node:zlib'
import {setTimeout as wait} from 'node:timers/promises'
import {once} from 'node:events'
import {readSources} from './reader.mjs'
import {pack} from './pack.mjs'

process.umask(0o077)
const home=homedir()
const cacheDir=join(process.env.LOCALAPPDATA||home,'AgentOrbit','cache')
const index=join(cacheDir,'sources-v1')
async function identity(){
 await mkdir(cacheDir,{recursive:true,mode:0o700})
 const file=join(cacheDir,'mask.key')
 try{await writeFile(file,randomBytes(32).toString('hex'),{flag:'wx',mode:0o600})}
 catch(e){if(e.code!=='EEXIST')throw e}
 const key=await readFile(file,'utf8')
 if(!/^[0-9a-f]{64}$/.test(key))throw Error('Invalid masking key')
 return key
}
async function emit(line){
 if(!process.stdout.write(line+'\n'))await once(process.stdout,'drain')
}
async function main(){
 const secret=await identity()
 const seen=new Set()
 const sent=new Map()
 let first=true,nextHistory=0,heartbeat=0
 async function send(session){
  const batches=pack(session,secret)
  if(!batches.length)return
  // Never include local filenames, source cache keys or parser state.
  const parts=batches.map(b=>JSON.parse(b.payload))
  const payload=JSON.stringify(parts)
  const digest=createHash('sha256').update(payload).digest('hex')
  if(sent.get(parts[0].id)===digest)return
  await emit('orbit1 '+gzipSync(payload).toString('base64'))
  sent.set(parts[0].id,digest)
 }
 do{
  let errors=0
  const archives=Date.now()>=nextHistory
  if(archives)nextHistory=Date.now()+900000
  for await(const s of readSources({home,cacheDir,archives,onError:()=>errors++})){
   await send(s)
   if(first)seen.add(s.key)
  }
  // A broken connection can lose the last write to stdout. Reconcile all
  // cached sessions once per connection. The receiver skips known hashes.
  if(first){
   for(const key of await readdir(index)){
    if(!/^[0-9a-f]{64}$/.test(key)||seen.has(key))continue
    await send(JSON.parse(await readFile(join(index,key),'utf8')))
   }
   seen.clear()
   first=false
  }
  if(errors||Date.now()>=heartbeat){
   await emit('ready '+errors)
   heartbeat=Date.now()+30000
  }
  if(process.argv.includes('--once'))break
  await wait(5000)
 }while(true)
}
process.stdout.on('error',()=>process.exit(1))
main().catch(()=>{console.error('Orbit source failed');process.exitCode=1})
