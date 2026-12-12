import assert from 'node:assert/strict'
import {setImmediate} from 'node:timers/promises'
import {subscribePublic} from '../docs/public-feed.mjs'
import {decodeBatch} from '../docs/cloud.mjs'
import {packPublic} from '../sync/public-pack.mjs'

const hour=3600000,week=168*hour
let now=Date.UTC(2026,9,5,12,30)
Date.now=()=>now
let prune
const realTimer=globalThis.setInterval
globalThis.setInterval=f=>{prune=f;return realTimer(f,1000000)}
const make=t=>{
 const [batch]=packPublic({id:'x',family:'Codex',rows:[[t,'x','tool','','read_file',[],'Read','',null,'c']]},'x'.repeat(32),now)
 return {id:batch.id,data:()=>batch}
}
const old=make(now-week+30000),recent=make(now-3000)
let current,history,success,deny,stops=0,attempts=0
const events=[],errors=[]
const api={
 collection:(db,name)=>{assert.equal(name,'orbitPublicV1');return name},
 where:(...args)=>args,query:(coll,...filters)=>filters,
 getDocsFromServer:async q=>{
  history=q
  if(!attempts++)throw {code:'permission-denied'}
  return {docs:[old]}
 },
 onSnapshot(q,options,fn,err){
  current=q;success=fn;deny=err
  return ()=>stops++
 }
}
const listen=ms=>subscribePublic(api,{},ms,e=>events.push(e),e=>errors.push(e),decodeBatch)
const stop=listen(week)
await setImmediate()
assert.deepEqual(history,[['fromMs','>=',now-week+120000],['fromMs','<',now-hour*25]])
assert.deepEqual(current,[['fromMs','>=',now-hour*25]])
success({metadata:{fromCache:true},docs:[recent]})
assert.equal(events.length,0)
success({metadata:{fromCache:false},docs:[recent]})
assert.equal(events[0].updates.length,2)
assert.equal(events[0].first,true)
now+=30001
prune()
assert.deepEqual(events.at(-1).updates,[[old.id,null]])
assert.equal(events.at(-1).first,false)
const bad={id:'bad',data:()=>({...recent.data(),payload:recent.data().payload.replace('Public','Private')})}
success({metadata:{fromCache:false},docChanges:()=>[{doc:bad,type:'added'}]})
assert.equal(events.at(-1).invalid,1)
stop()
deny({code:'aborted'})
assert.deepEqual(errors,[])
const stop2=listen(0)
assert.deepEqual(current,[['fromMs','>=',now-hour*7]])
success({metadata:{fromCache:false},docs:[old,recent]})
assert.equal(events.at(-1).updates.filter(([,s])=>s).length,1)
stop2()
const stop3=listen(week)
stop3()
await setImmediate()
assert.equal(stops,2)
