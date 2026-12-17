import assert from 'node:assert/strict'
import {mkdir,mkdtempDisposable,readFile,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {publicSync} from '../sync/public-sync.mjs'
import {hourMs} from '../sync/public-pages.mjs'
import {firestore,publicStore} from '../sync/firestore.mjs'
import {publicWindowMs} from '../sync/public-pack.mjs'

await using temp=await mkdtempDisposable(join(tmpdir(),'orbit-test-'))
const dir=temp.path,source=join(dir,'sources-v1')
const now=Date.UTC(2026,3,5,0,30),weekAgo=now-publicWindowMs
const row=t=>[t,'a','tool','','read_file',[],'Read','',null,'id-'+t]
const snapshot=(key,times)=>writeFile(join(source,key),JSON.stringify({
 id:key,family:'Codex',project:'private',rows:times.map(row)
}))
const key='a'.repeat(64),secret='x'.repeat(64),cloud=new Map()
let writes=0,fail=false
const commit=publicStore('demo-orbit',async()=>'test',async(url,body)=>{
 if(fail)throw Error('offline')
 for(const op of body.writes){
  const name=op.delete||op.update.name
  assert.match(name,/\/orbitPublicV2\/[0-9a-f]{64}$/)
  if(op.delete)cloud.delete(name)
  else{
   writes++
   const encoded=op.update.fields.payload.stringValue
   assert.equal(encoded.slice(0,3),'gz:')
   const payload=gunzipSync(Buffer.from(encoded.slice(3),'base64')).toString()
   assert.doesNotMatch(payload,/private|read_file/)
   cloud.set(name,JSON.parse(payload).flatMap(s=>s.rows.map(r=>r[0])))
  }
 }
})
const local=()=>publicSync({dir,secret,commit})
await mkdir(source)
await snapshot(key,[weekAgo-1,weekAgo,weekAgo+100,now,now+1000])
const sync=local()
assert.deepEqual(await sync.flush(now),{writes:2,removed:0})
const contents=()=>[...cloud.values()].flat().sort((a,b)=>a-b)
assert.deepEqual(contents(),[weekAgo,weekAgo+100,now])
assert.equal((await sync.flush(now+1)).writes,1)
assert.deepEqual(contents(),[weekAgo+100,now])
assert.equal((await sync.flush(now+1000)).writes,1)
assert.deepEqual(contents(),[weekAgo+100,now,now+1000])
assert.equal((await local().flush(now+1000)).writes,0)
assert.equal((await sync.flush(now+301000)).removed,1)
assert.deepEqual(contents(),[now,now+1000])
assert.throws(()=>sync.changed('../device.json'))
await snapshot(key,[now,now+1000,now+2000])
sync.changed(key)
fail=true
await assert.rejects(sync.flush(now+302000),/offline/)
fail=false
assert.equal((await sync.flush(now+302010)).writes,1)
assert.equal(writes,5)
assert.deepEqual(contents(),[now,now+1000,now+2000])
assert.doesNotMatch(await readFile(join(dir,'public-sent-v2.json'),'utf8'),/private|read_file|rows/)
await assert.rejects(firestore('demo',async()=>'never')([],[key]),/public copies/)
await assert.rejects(commit([],['../orbitBatches']),/Invalid document/)

// Two sessions share an hour and a rolling tail. Moving rows across the tail
// boundary, restarting, and correcting a source must leave no duplicate events.
const base=now+602000
const times=Array.from({length:258},(_,i)=>base+i)
const other='b'.repeat(64)
await snapshot(key,times.slice(0,40))
await snapshot(other,times.slice(40,256))
sync.changed(key);sync.changed(other)
assert.equal((await sync.flush(base+256)).writes,1)
assert.deepEqual(contents(),times.slice(0,256))
await snapshot(other,times.slice(40,257))
sync.changed(other)
assert.equal((await sync.flush(base+260)).writes,2)
assert.deepEqual(contents(),times.slice(0,257))
await snapshot(other,times.slice(40))
sync.changed(other)
assert.equal((await sync.flush(base+300)).writes,1)
assert.deepEqual(contents(),times)
assert.equal((await local().flush(base+300)).writes,0)
await snapshot(other,[])
sync.changed(other)
assert.equal((await sync.flush(base+400)).writes,2)
assert.deepEqual(contents(),times.slice(0,40))
assert.equal((await local().flush(base+400)).writes,0)
const old='c'.repeat(64),calls=[]
await writeFile(join(dir,'public-sent-v1.json'),JSON.stringify({[old]:{toMs:weekAgo}}))
const upgraded=publicSync({dir,secret,commit,retire:async(batches,ids)=>calls.push([batches,ids])})
assert.equal((await upgraded.flush(base+500)).removed,1)
assert.deepEqual(calls,[[[],[old]]])
assert.equal((await upgraded.flush(base+600)).removed,0)

// Advancing the clock alone must split the oldest page before it becomes
// unreadable. The full batch stays intact for the private history.
const oldest=base+598000-publicWindowMs
await snapshot(key,[oldest+48000,oldest+90000,oldest+240000])
upgraded.changed(key)
await upgraded.flush(oldest+publicWindowMs)
const visibleAt=t=>[...cloud.values()].filter(a=>a[0]>=t+15000).flat().sort((a,b)=>a-b)
assert.deepEqual(visibleAt(oldest),[oldest+48000,oldest+90000,oldest+240000])
await upgraded.flush(oldest+publicWindowMs+40000)
assert.deepEqual(visibleAt(oldest+40000),[oldest+90000,oldest+240000])
assert.deepEqual(contents(),[oldest+48000,oldest+90000,oldest+240000])
assert.equal((await upgraded.flush(oldest+publicWindowMs+41000)).writes,0)

// A quiet hour compacts on the next tick even without a changed() call.
const nextHour=Math.ceil(base/hourMs)*hourMs
await snapshot(key,times)
upgraded.changed(key)
await upgraded.flush(nextHour-1)
assert.equal([...cloud.values()].filter(a=>a.length).length,2)
assert.deepEqual(contents(),times)
assert.deepEqual(await upgraded.flush(nextHour),{writes:2,removed:0})
assert.equal([...cloud.values()].filter(a=>a.length).length,1)
assert.deepEqual(contents(),times)
assert.equal((await local().flush(nextHour)).writes,0)
assert.equal((await upgraded.flush(nextHour+10000)).writes,0)
await snapshot(key,[...times,base+501])
upgraded.changed(key)
assert.equal((await upgraded.flush(nextHour+20000)).writes,1)
assert.deepEqual(contents(),[...times,base+501])

// A denied legacy cleanup must not block a late return on a current page.
await writeFile(join(dir,'public-sent-v1.json'),JSON.stringify({[old]:{toMs:weekAgo}}))
const fresh=publicSync({dir,secret,commit,retire:async()=>{throw Object.assign(Error('denied'),{status:403})}})
await assert.rejects(fresh.cleanupLegacy(nextHour+30000),{status:403})
const request=[base,'a','dispatch','cli:Claude','exec_command',[],'Collaboration','',null,'dispatch']
async function publish(){
 await writeFile(join(source,key),JSON.stringify({id:key,family:'Codex',project:'private',rows:[request]}))
 fresh.changed(key)
 return fresh.flushCurrent(nextHour+30000)
}
assert.equal((await publish()).writes,1)
request[11]=[base+5000,'exit']
assert.equal((await publish()).writes,1)
assert.deepEqual(contents(),[base])
assert.equal((await publish()).writes,0)
await assert.rejects(fresh.cleanupLegacy(nextHour+30000),{status:403})
