import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,mkdtempDisposable,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {emptyPayload,hourMs,hourPages} from '../sync/public-pages.mjs'
import {packPublic,publicWindowMs} from '../sync/public-pack.mjs'
import {publicSync} from '../sync/public-sync.mjs'

// At 257 events the old 64-row and new 256-row rolling tails both produce
// the same archive + one-row tail. Simulate an upgrade with two quiet hours,
// fourteen busy hours and a formerly cleared slot still in the read window.
await using tmp=await mkdtempDisposable(join(tmpdir(),'orbit-upgrade-'))
const dir=tmp.path,cache=join(dir,'sources-v1'),secret='x'.repeat(64)
const start=Date.UTC(2026,10,25,0),cloud=new Map(),receipts={}
let now=start+16*hourMs
await mkdir(cache)
function publish(page){
 const {id,fromMs,toMs,payload}=page
 cloud.set(id,page)
 receipts[id]={fromMs,toMs,hash:createHash('sha256').update(payload).digest('hex'),empty:payload===emptyPayload}
}
for(let h=0;h<16;h++){
 const time=start+h*hourMs,id=String(h).padStart(64,'0')
 const rows=Array.from({length:h<2?44:257},(_,i)=>[time+i,id,'tool','','read_file',[],'Read','',
  {group:i,total:150,input:120,output:30,cached:68},id+'-'+i,i%2?'GPT-6.2 Astra':'GPT-6.2 Sol'])
 const session={family:'Codex',id,rows}
 await writeFile(join(cache,id),JSON.stringify(session))
 for(const page of hourPages(time/hourMs,packPublic(session,secret,now,true),secret))publish(page)
}
publish({id:'f'.repeat(64),fromMs:start,toMs:start,payload:emptyPayload})
await writeFile(join(dir,'public-sent-v2.json'),JSON.stringify(receipts))
const visible=()=>[...cloud.values()].filter(b=>b.fromMs>=now-publicWindowMs+15000)
const events=()=>visible().flatMap(b=>{
 const frames=JSON.parse(gunzipSync(Buffer.from(b.payload.slice(3),'base64')))
 return frames.flatMap(s=>s.rows.map((r,i)=>JSON.stringify([s.id,r,s.models[i]])))
}).sort()
const original=events()
assert.equal(visible().length,31)
let commits=0
async function commit(pages,expired=[]){
 assert(pages.length<=25)
 for(const b of pages){
  if(b.payload===emptyPayload)assert.equal(b.fromMs,now-publicWindowMs)
  else assert(b.fromMs>=start+2*hourMs)
  cloud.set(b.id,b)
 }
 for(const id of expired){
  assert.equal(cloud.get(id).payload,emptyPayload)
  assert(cloud.get(id).toMs<now-publicWindowMs-300000)
  cloud.delete(id)
 }
 // An atomic change cannot transiently lose or duplicate any usage groups.
 assert.deepEqual(events(),original)
 if(++commits===1)now+=90000
}
const local=()=>publicSync({dir,secret,commit,includeModels:true})
const clock=Date.now
try{
 Date.now=()=>now
 assert.deepEqual(await local().flush(),{writes:29,removed:0})
 assert.equal(commits,2)
 assert.equal(visible().length,16)
 const sync=local()
 assert.deepEqual(await sync.flush(),{writes:0,removed:0})
 now+=300001
 assert.deepEqual(await sync.flush(),{writes:0,removed:15})
 assert.equal(cloud.size,16)
 assert.deepEqual(await local().flush(),{writes:0,removed:0})
}finally{
 Date.now=clock
}
