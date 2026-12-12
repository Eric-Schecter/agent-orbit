import assert from 'node:assert/strict'
import {gunzipSync} from 'node:zlib'
import {hourMs,hourPages} from '../sync/public-pages.mjs'
import {packPublic} from '../sync/public-pack.mjs'
import {decodeBatch} from '../docs/cloud.mjs'

const key='simulated-key-'.repeat(4)
const start=Date.UTC(2026,10,25,12),hour=start/hourMs
const session=(id,n,items=0)=>({
 id,family:'Codex',project:'private',
 rows:Array.from({length:n},(_,i)=>[start+10*i,id,'tool','','exec_command',
  Array.from({length:items},(_,j)=>({label:'private.txt',key:id+i+'-'+j,type:'file'})),
  'Read','',null,id+':'+i])
})
function merge(sources){
 const fragments=sources.flatMap(s=>packPublic(s,key,start+hourMs))
 const pages=hourPages(hour,fragments,key)
 assert.deepEqual(hourPages(hour,[...fragments].reverse(),key),pages)
 const expected=fragments.flatMap(f=>JSON.parse(f.payload).rows).map(x=>JSON.stringify(x)).sort()
 const rows=[]
 for(const b of pages){
  assert.match(b.payload,/^gz:/)
  assert(b.payload.length<=204800)
  const text=gunzipSync(Buffer.from(b.payload.slice(3),'base64')).toString()
  assert(text.length<2*1024*1024)
  assert.doesNotMatch(text,/private|exec_command/)
  for(const s of JSON.parse(text)){
   const session=decodeBatch({data:()=>({...b,payload:JSON.stringify(s)})})
   assert(session)
   rows.push(...session.rows)
  }
 }
 assert.deepEqual(rows.map(x=>JSON.stringify(x)).sort(),expected)
 return pages
}
assert.equal(merge([session('a',12),session('b',26)]).length,1)
const first=merge([session('a',65)])
assert.equal(first.length,2)
const appended=merge([session('a',70)])
assert.deepEqual(first[0],appended[0])
assert.equal(first[1].id,appended[1].id)
assert.notEqual(first[1].payload,appended[1].payload)
const mixed=merge([session('a',2300),session('b',400)])
assert(mixed.length>=4)
assert(merge([session('a',40,800)]).length>1)
assert.throws(()=>hourPages(hour,[{payload:'{"project":"private"}'}],key))
assert.throws(()=>hourPages(hour+1,packPublic(session('x',1),key,start),key))
