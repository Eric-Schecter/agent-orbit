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
assert(stop.covers(interval/6))
assert(!stop.covers(0))
assert(!stop.covers(2*interval))
stop.setWindow(interval/6)
assert(!updates.length)
next({...cache,metadata:{fromCache:false}})
assert.deepEqual(updates[0].updates,[[item.id,batch]])
assert.equal(updates[0].first,true)
const changed=(type,doc)=>next({metadata:{fromCache:false},docChanges:()=>[{type,doc}],size:type==='removed'?0:1})
changed('modified',doc)
assert(!updates.at(-1).limited&&!updates.at(-1).first)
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
const history=listen(0)
assert.deepEqual(query,[[db,'orbitBatches'],['orderBy','toMs','desc'],['where','toMs','>',0]])
const hour=3600000,week=168*hour
const dated=(id,ms)=>({id,data:()=>({
 fromMs:ms,toMs:ms,payload:JSON.stringify({...batch,rows:[[ms,...batch.rows[0].slice(1)]]})
})})
// The live listener retains late edits even while their batches are hidden.
const recent=Array.from({length:201},(_,i)=>dated('r'+i,at-i*1000))
const yesterday=dated('yesterday',at-25*hour)
const old=dated('old',at-2*week)
const docs=[...recent,yesterday,old,{id:'bad',data:()=>({...item,toMs:at-3*week,payload:'x'})}]
next({docs,size:docs.length,metadata:{fromCache:false}})
assert.equal(updates.at(-1).updates.length,204)
assert.equal(updates.at(-1).invalid,1)
assert(!updates.at(-1).limited)
history.setWindow(week)
assert.equal(updates.at(-1).invalid,0)
assert.equal(updates.at(-1).updates.length,202)
assert(updates.at(-1).first&&!updates.at(-1).limited)
history.setWindow(hour)
assert(updates.at(-1).limited)
assert.deepEqual(updates.at(-1).updates.map(([id])=>id),recent.slice(0,200).map(d=>d.id))
changed('removed',recent[1])
assert.deepEqual(updates.at(-1).updates,[[recent[200].id,decodeBatch(recent[200])],[recent[1].id,null]])
const edit=dated('old',at-3*week)
changed('modified',edit)
assert.deepEqual(updates.at(-1).updates,[])
history.setWindow(0)
assert(updates.at(-1).first&&!updates.at(-1).limited)
assert.equal(updates.at(-1).updates.length,203)
assert.deepEqual(new Map(updates.at(-1).updates).get('old'),decodeBatch(edit))
const count=updates.length
fail({code:'permission-denied'})
assert.deepEqual(errors,['permission-denied'])
assert(!history.covers(week))
history.setWindow(week)
changed('added',old)
assert.equal(updates.length,count)
assert.equal(stops,2)
