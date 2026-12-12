import assert from 'node:assert/strict'
import {mkdir,mkdtempDisposable,readFile,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {publicSync} from '../sync/public-sync.mjs'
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
  assert.match(name,/\/orbitPublicV1\/[0-9a-f]{64}$/)
  if(op.delete)cloud.delete(name)
  else{
   writes++
   const payload=op.update.fields.payload.stringValue
   assert.doesNotMatch(payload,/private|read_file/)
   cloud.set(name,JSON.parse(payload).rows.map(r=>r[0]))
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
assert.doesNotMatch(await readFile(join(dir,'public-sent-v1.json'),'utf8'),/private|read_file|rows/)
await assert.rejects(firestore('demo',async()=>'never')([],[key]),/public copies/)
await assert.rejects(commit([],['../orbitBatches']),/Invalid document/)
