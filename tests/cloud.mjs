import assert from 'node:assert/strict'
import {decodeBatch,subscribe} from '../docs/cloud.mjs'
import {pack} from '../sync/pack.mjs'

const secret='x'.repeat(32)
const at=Date.now()
const row=[at,'a','tool','','read_file',[{type:'file',label:'private.js',key:'local'}],'Read','',
 {total:80,input:70,output:10,cached:20,reasoning:0,shared:1,group:'sample'},'one']
const session={family:'Codex',id:'a',role:'root',project:'private',rows:[row]}
const [item]=pack(session,secret)
const doc={id:item.id,data:()=>item}
const batch=decodeBatch(doc)
assert.equal(batch.rows[0][8].cached,20)
assert.equal(batch.rows[0][1],batch.id)
assert.doesNotMatch(JSON.stringify(batch),/private/)
assert.equal(decodeBatch({data:()=>({...item,payload:'invalid'})}),null)
assert.equal(decodeBatch({data:()=>({...item,fromMs:at+1})}),null)
for(const invalid of [
 {family:'bad'}, {role:'PUBLIC'}, {rows:[row]}, {rows:[Array(10).fill(null)]},
 {rows:Array(101).fill(batch.rows[0])}
]){
 const data=()=>({...item,payload:JSON.stringify({...batch,...invalid})})
 assert.equal(decodeBatch({data}),null)
}

let query,next,fail,stops=0,errors=[],updates=[]
const db={}
const api={
 orderBy:(...args)=>['orderBy',...args],where:(...args)=>['where',...args],limit:n=>['limit',n],
 collection:(...args)=>args,query:(...args)=>args,
 onSnapshot:(q,options,success,error)=>{
  query=q
  assert.equal(options.includeMetadataChanges,true)
  next=success;fail=error
  return ()=>stops++
 }
}
const listen=ms=>subscribe(api,db,ms,v=>updates.push(v),e=>errors.push(e))
const interval=6*3600*1000
const stop=listen(interval)
assert.deepEqual(query[0],[db,'orbitBatches'])
assert.deepEqual(query[1],['orderBy','toMs','desc'])
assert.deepEqual(query[2].slice(0,3),['where','toMs','>='])
assert(query[2][3]>=at-interval)
assert.deepEqual(query[3],['limit',200])
const cache={docs:[doc],metadata:{fromCache:true},size:1}
next(cache)
assert(!updates.length)
next({...cache,metadata:{fromCache:false}})
assert.deepEqual(updates[0].updates,[[item.id,batch]])
assert.equal(updates[0].first,true)
const changed=(type,doc)=>next({metadata:{fromCache:false},docChanges:()=>[{type,doc}],size:200})
changed('modified',doc)
assert(updates.at(-1).limited&&!updates.at(-1).first)
changed('modified',{id:item.id,data:()=>({...item,payload:'[]'})})
assert.equal(updates.at(-1).invalid,1)
assert.deepEqual(updates.at(-1).updates,[[item.id,null]])
changed('removed',doc)
assert.equal(updates.at(-1).invalid,0)
assert.deepEqual(updates.at(-1).updates,[[item.id,null]])
stop()
fail({code:'stale'})
changed('added',doc)
assert.equal(stops,1)
assert.deepEqual(errors,[])
assert.equal(updates.length,4)
listen(0)
assert.deepEqual(query,[[db,'orbitBatches'],['orderBy','toMs','desc'],['where','toMs','>',0]])
fail({code:'permission-denied'})
assert.deepEqual(errors,['permission-denied'])
