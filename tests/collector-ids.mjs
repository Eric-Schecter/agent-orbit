import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdir,mkdtempDisposable,readFile,readdir,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gunzipSync} from 'node:zlib'
import {deviceId,devicePlatform,sourceOf} from '../sync/device-id.mjs'
import {pack} from '../sync/pack.mjs'
import {uploadSession} from '../sync/firestore.mjs'
import {packPublic} from '../sync/public-pack.mjs'
import {hourMs,hourPages} from '../sync/public-pages.mjs'
import {publicSync} from '../sync/public-sync.mjs'
import {indexDevices} from '../sync/private-index.mjs'
import {readDeviceIndex,decodeBatch} from '../docs/cloud.mjs'

const sha=v=>createHash('sha256').update(v).digest('hex')
const secret=sha('collector one'),guest=deviceId(secret,'public'),owner=deviceId(secret)
const relay=deviceId(secret,'public','relay')
const platform={darwin:'Mac',win32:'Win',linux:'Linux'}[process.platform]
assert.equal(devicePlatform(),platform)
assert.equal(devicePlatform('relay'),'Win')
assert.equal(devicePlatform('invalid'),undefined)
assert.match(guest,/^[a-f0-9]{24}$/)
assert.equal(guest,deviceId(secret,'public','local'))
assert.equal(new Set([guest,owner,relay,deviceId(secret,'private','relay'),
 deviceId(sha('collector two'),'public'),deviceId(sha('collector three'),'public')]).size,6)
assert.throws(()=>deviceId(''))
assert.throws(()=>deviceId(secret,'invalid'))
assert.throws(()=>deviceId(secret,'private','hostname'))

const now=Date.UTC(2026,0,6,11,30)
const row=i=>[now-300+i,'private','tool','','read_file',[],'Read','',
 {group:'private'+i,input:5,output:1,total:6},'c'+i,'GPT-6.3 Astra']
const local={id:'private',family:'Codex',key:sha('local'),deviceId:'injected',devicePlatform:'injected',
 rows:Array.from({length:102},(_,i)=>row(i))}
const remote={...local,id:'b'.repeat(24),rows:[row(150)]}
remote.key=sha('windows/v1/'+remote.family+'/'+remote.id)
assert.equal(sourceOf(remote.key,remote),'relay')
assert.equal(sourceOf(local.key,remote),'local')
assert.equal(sourceOf(remote.key,local),'local')
const read=b=>JSON.parse(b.payload)
const before=pack(local,secret)
assert.throws(()=>pack(local,secret,'injected'))
assert(!read(before[0]).deviceId)
assert(!read(before[0]).devicePlatform)
assert(!read(pack(local,secret,undefined,'Win')[0]).devicePlatform)
assert(!read(pack(local,secret,owner,'injected')[0]).devicePlatform)
for(const name of ['Mac','Win','Linux'])assert.equal(read(pack(local,secret,owner,name)[0]).devicePlatform,name)
for(const [i,b] of pack(local,secret,owner).entries()){
 assert.equal(b.id,before[i].id)
 assert.equal(read(b).deviceId,owner)
 assert.deepEqual(read(b).rows,read(before[i]).rows)
}

// Older private receipts keep their original hashes until a real change.
await using tmp=await mkdtempDisposable(join(tmpdir(),'orbit-collector-id-'))
const dir=tmp.path,receipts=join(dir,'sent-v1'),cache=join(dir,'sources-v1')
// The pairing command must work offline and with read-only access.
const root=fileURLToPath(new URL('../',import.meta.url))
const {projectId}=JSON.parse(await readFile(join(root,'docs/firebase-config.json'),'utf8'))
const install=join(dir,'.agent-orbit',projectId)
const showId=()=>spawnSync(process.execPath,['--permission','--allow-fs-read='+root,'--allow-fs-read='+dir,
 join(root,'sync/cli.mjs'),'device-id'],{encoding:'utf8',env:{...process.env,HOME:dir,USERPROFILE:dir}})
assert.notEqual(showId().status,0)
assert.deepEqual(await readdir(dir),[])
await mkdir(install,{recursive:true})
await writeFile(join(install,'device.json'),JSON.stringify({project:projectId,secret,uid:'fake',refresh:'private'}))
const command=showId()
assert.equal(command.status,0,command.stderr)
assert.equal(command.stdout.trim(),owner)
assert.equal(command.stderr,'')
await mkdir(receipts)
const receipt=join(receipts,before[0].id)
const hashes=Object.fromEntries(before.map(b=>[b.id,sha(b.payload)]))
// One batch has never had an ID, the other was acknowledged before platform labels.
hashes[before[1].id]=sha(pack(local,secret,owner)[1].payload)
await writeFile(receipt,JSON.stringify(hashes))
const sent=[],options={dir,secret,commit:async entries=>sent.push(...entries)}
assert.equal(await uploadSession(local,options),0)
local.rows.push(row(102))
assert.equal(await uploadSession(local,options),1)
assert.equal(sent[0].id,before[1].id)
assert.equal(read(sent[0]).deviceId,owner)
assert.equal(read(sent[0]).devicePlatform,platform)
assert.equal(await uploadSession(local,options),0)
assert.deepEqual(JSON.parse(await readFile(receipt,'utf8')),{...hashes,[before[1].id]:sha(sent[0].payload)})
assert.equal(await uploadSession(remote,options),1)
assert.equal(read(sent[1]).deviceId,deviceId(secret,'private','relay'))
assert.equal(read(sent[1]).devicePlatform,'Win')

// An obsolete fifth argument cannot expose a device, even alongside models.
const plain=packPublic(local,secret,now)
for(const models of [false,true]){
 const parts=packPublic(local,secret,now,models,true)
 assert.deepEqual(parts,packPublic(local,secret,now,models))
 for(const [i,b] of parts.entries()){
  assert.equal(b.id,plain[i].id)
  assert.deepEqual(read(b).rows,read(plain[i]).rows)
  assert(!('deviceId' in read(b))&&!('devicePlatform' in read(b)))
  assert.equal(Boolean(read(b).models),models)
  for(const r of read(b).rows)assert.equal(r.length,10)
 }
}
for(const extra of [{deviceId:owner},{deviceId:guest},{devicePlatform:'Win'},{deviceId:null}]){
 const invalid={payload:JSON.stringify({...read(plain[0]),...extra})}
 assert.throws(()=>hourPages(Math.floor(now/hourMs),[invalid],secret),/Device metadata is private/)
}

// A legacy configuration cannot add tags to either local or relayed sessions.
await mkdir(cache)
for(const s of [local,remote])await writeFile(join(cache,s.key),JSON.stringify({...s,key:local.key}))
const pages=new Map()
const run=(includeDevices,includeModels=false)=>publicSync({dir,secret,includeDevices,includeModels,commit:async entries=>{
 for(const b of entries){
  const text=gunzipSync(Buffer.from(b.payload.slice(3),'base64')).toString()
  assert.doesNotMatch(text,/injected|private|deviceId|devicePlatform/)
  assert.equal(text.includes('Astra'),includeModels)
  for(const id of [secret,owner,guest,relay,deviceId(secret,'private','relay')])assert(!text.includes(id))
  pages.set(b.id,JSON.parse(text))
 }
}}).flush(now)
const frames=()=>[...pages.values()].flat()
const rows=()=>frames().flatMap(f=>f.rows)
assert.equal((await run(false)).writes,1)
const original=rows()
const originalPages=[...pages.keys()]
assert.equal((await run(true)).writes,0)
assert.equal((await run(true,true)).writes,1)
assert.deepEqual([...pages.keys()],originalPages)
assert.deepEqual(rows(),original)
assert.equal((await run(false,true)).writes,0)
assert.equal((await run(false)).writes,1)
assert.deepEqual([...pages.keys()],originalPages)
assert.deepEqual(rows(),original)

// No event docs are touched to label old sessions, even after a usage edit.
const prior=await readFile(receipt,'utf8')
await writeFile(join(cache,local.key),JSON.stringify({...local,stamp:'local'}))
await writeFile(join(cache,sha('no-receipt')),JSON.stringify({...local,id:'never-sent',stamp:'local'}))
const summary={local:1,relay:1,skipped:1,documents:2,writes:0}
assert.deepEqual(await indexDevices({dir,secret}),summary)
const directory=[]
const apply=()=>indexDevices({dir,secret,commit:async entries=>directory.push(...entries)})
assert.deepEqual(await apply(),{...summary,writes:2})
await apply()
assert.deepEqual(directory.slice(0,2),directory.slice(2))
assert.equal(await readFile(receipt,'utf8'),prior)
for(const entry of directory){
 assert.match(entry.id,/^[a-f0-9]{64}$/)
 assert.equal(entry.toMs,0)
 assert.equal(entry.fromMs,0)
 assert(![...sent,...before].some(b=>b.id===entry.id))
 assert.doesNotMatch(entry.payload,/private|injected|read_file|Astra|tokens|rows/)
 assert(!entry.payload.includes(guest)&&!entry.payload.includes(secret))
 assert.equal(decodeBatch({data:()=>entry},true),null)
}
const docs=directory.map(entry=>({data:()=>entry}))
const index=readDeviceIndex(docs)
assert.equal(index.devices.size,2)
assert.equal(index.devices.get(read(before[0]).id),owner)
assert.equal(index.devices.get(read(sent[1]).id),deviceId(secret,'private','relay'))
assert.equal(index.platforms.get(owner),platform)
assert.equal(index.platforms.get(deviceId(secret,'private','relay')),'Win')
const alternate={...read(directory[0]),deviceId:sha('different').slice(0,24)}
const edited=payload=>({data:()=>({...directory[0],payload})})
assert.equal(readDeviceIndex([...docs,edited(JSON.stringify(alternate))]).devices.get(alternate.sessions[0]),null)
assert.equal(readDeviceIndex([edited('bad json'),edited(JSON.stringify({...alternate,sessions:['x']}))]).devices.size,0)
