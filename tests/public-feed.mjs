import assert from 'node:assert/strict'
import {gzipSync} from 'node:zlib'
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
const time=t=>Math.floor(t/hour)*hour
const session=(t,id='x')=>{
 const [batch]=packPublic({id,family:'Codex',rows:[[t,id,'tool','','read_file',[],'Read','',null,'c']]},'x'.repeat(32),now)
 return JSON.parse(batch.payload)
}
function page(id,parts){
 const times=parts.flatMap(s=>s.rows.map(r=>r[0])).concat(parts.length?[]:[now])
 const data={fromMs:Math.min(...times),toMs:Math.max(...times),payload:'gz:'+gzipSync(JSON.stringify(parts)).toString('base64')}
 return {id,data:()=>data}
}
const first=session(now-3000),recent=page('recent',[first])
const old=page('old',[session(now-week+180000)])
const middle=page('middle',[session(now-12*hour)])
let success,deny,stops=0,queryHistory=async()=>[]
const events=[],errors=[],live=[],history=[],visible=new Map()
const api={
 collection:(db,name)=>{assert.equal(name,'orbitPublicV2');return name},
 where:(...args)=>args,query:(coll,...filters)=>filters,
 getDocsFromServer:async q=>{history.push(q);return {docs:await queryHistory(q)}},
 onSnapshot(q,options,fn,err){
  live.push(q);success=fn;deny=err
  return ()=>stops++
 }
}
let resolve
function update(e){
 events.push(e)
 if(e.first)visible.clear()
 for(const [key,s] of e.updates){
  if(s)visible.set(key,s)
  else visible.delete(key)
 }
 resolve?.()
}
function next(){return new Promise(r=>resolve=r)}
const listen=ms=>subscribePublic(api,{},ms,update,e=>errors.push(e),decodeBatch)
const start=docs=>success({metadata:{fromCache:false},docs})
const change=(doc,type='modified')=>success({metadata:{fromCache:false},docChanges:()=>[{doc,type}]})
const stop=listen(6*hour)
const split=time(now-6*hour)
assert.deepEqual(live,[[['fromMs','>=',split]]])
assert.equal(history.length,0)
await success({metadata:{fromCache:true},docs:[recent]})
assert.equal(events.length,0)
await start([recent])
assert.equal(events[0].first,true)
assert.equal(visible.size,1)

// Repeated fragments from one session, plus a second session, in one page.
// Snapshot order must survive two simultaneous decompressions.
const more=page('recent',[first,session(now-2000),session(now-1000,'y')])
await Promise.all([change(more),change(recent)])
assert.equal(events.at(-2).updates.length,3)
assert.equal(events.at(-1).updates.filter(([,s])=>!s).length,2)
assert.equal(visible.size,1)
assert(!events.at(-1).first)
await change(page('recent',[]))
assert.equal(visible.size,0)
assert.equal(events.at(-1).invalid,0)
await change(more)
assert.equal(visible.size,3)
await change(more,'removed')
assert.equal(visible.size,0)
await change(recent,'added')

// Range expansion reads only the missing prefix, with no listener recreation.
queryHistory=async()=>[middle]
const loaded=next()
stop.setWindow(24*hour)
await loaded
const prefix=time(now-24*hour)
assert.deepEqual(history[0],[['fromMs','>=',prefix],['fromMs','<',split]])
assert.equal(visible.size,2)
let retry=0
queryHistory=async()=>{
 if(!retry++)throw {code:'permission-denied'}
 return [old]
}
const full=next()
stop.setWindow(week)
await full
assert.deepEqual(history[1],[['fromMs','>=',now-week+15000],['fromMs','<',prefix]])
assert.deepEqual(history[2],[['fromMs','>=',now-week+120000],['fromMs','<',prefix]])
assert.equal(visible.size,3)
stop.setWindow(hour)
assert.equal(visible.size,1)
stop.setWindow(week)
assert.equal(visible.size,3)
assert.equal(history.length,3)
assert.equal(live.length,1)
now+=180001
prune()
assert.deepEqual(events.at(-1).updates,[['old/0',null]])
assert.equal(events.at(-1).first,false)

// Reject an entire malformed page and retire any visible fragments it replaces.
for(const bad of [
 page('recent',[first,{...first,project:'Private'}]),
 {id:'recent',data:()=>({...recent.data(),payload:'gz:broken'})},
 {id:'recent',data:()=>({...recent.data(),payload:'gz:'+gzipSync(' '.repeat(2*1024*1024)+'[]').toString('base64')})}
]){
 await change(bad)
 assert.equal(events.at(-1).invalid,1)
 assert(!visible.has('recent/0'))
 await change(recent)
 assert.equal(events.at(-1).invalid,0)
}
stop()
deny({code:'aborted'})
assert.deepEqual(errors,[])
const stop2=listen(0)
assert.deepEqual(live[1],[['fromMs','>=',time(now-6*hour)]])
await start([old,recent])
assert.equal(visible.size,1)

// A late history response must not clear a newer view or resurrect a closed one.
let finish
queryHistory=()=>new Promise(r=>finish=r)
stop2.setWindow(week)
stop2.setWindow(hour)
assert.equal(visible.size,1)
const before=events.length
finish([middle])
await setImmediate()
assert.equal(events.length,before)
stop2()
const stop3=listen(week)
const pending=start([recent])
stop3()
finish([middle])
await pending
await setImmediate()
assert.equal(stops,3)
assert.equal(events.length,before)
assert.deepEqual(errors,[])
