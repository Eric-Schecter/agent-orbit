import assert from 'node:assert/strict'
import {gzipSync} from 'node:zlib'
import {setTimeout as wait} from 'node:timers/promises'
import {subscribePublic} from '../docs/public-feed.mjs'
import {decodeBatch} from '../docs/cloud.mjs'
import {packPublic} from '../sync/public-pack.mjs'

const hour=3600000,week=168*hour,base=Date.UTC(2026,9,5,12,30)
let now=base
Date.now=()=>now
const timers=new Map()
globalThis.setTimeout=(fn,ms)=>{timers.set(ms,fn);return ms}
globalThis.clearTimeout=ms=>timers.delete(ms)
let prune
globalThis.setInterval=fn=>{prune=fn}
globalThis.document=new EventTarget()
function hide(hidden){
 document.hidden=hidden
 document.dispatchEvent(new Event('visibilitychange'))
}
function doc(key,times,extra={}){
 const id=key.repeat(64)
 const rows=times.map((t,i)=>[t,key,'tool','','read_file',[{key:'foo',type:'file',label:'personal.md'}],'Read','',null,String(i)])
 const [batch]=packPublic({id:key,family:'Codex',rows},'x'.repeat(32),now)
 const part={...JSON.parse(batch.payload),...extra}
 const payload='gz:'+gzipSync(JSON.stringify([part])).toString('base64')
 return {id,data:()=>({fromMs:batch.fromMs,toMs:batch.toMs,payload})}
}
const old=doc('a',[base-week+20000,base-week+90000])
const day=doc('b',[base-12*hour]),middle=doc('c',[base-4*hour])
const recent=doc('d',[base-1000]),retired=doc('e',[base-hour])
let data,attempts=0
const cache={load:async()=>data,save:async value=>{attempts++;data=structuredClone(value)}}
const live=[],history=[],seen=new Map(),events=[],errors=[]
const api={
 collection:(_,c)=>c,where:(k,op,value)=>value,query:(c,...values)=>values,
 onSnapshot([split],_,next,fail){
  const record={split,next:docs=>next({metadata:{fromCache:false},docs}),fail}
  live.push(record)
  return ()=>record.stopped=true
 },
 async getDocsFromServer([start,end]){
  history.push([start,end])
  return {docs:[old,day,middle,recent,retired].filter(d=>d.data().fromMs>=start&&d.data().fromMs<end)}
 }
}
function update(e){
 if(e.first)seen.clear()
 for(const [id,s] of e.updates)if(s)seen.set(id,s);else seen.delete(id)
 events.push(e)
}
const count=()=>[...seen.values()].reduce((n,s)=>n+s.rows.length,0)
async function until(fn){
 for(let i=0;i<300;i++){if(fn())return;await wait(5)}
 throw Error('Timed out')
}
async function open(ms,store=cache){
 const before=live.length
 const close=subscribePublic(api,{},ms,update,code=>errors.push(code),decodeBatch,store)
 await until(()=>live.length>before)
 return close
}
const cold=await open(week)
await live.at(-1).next([middle,retired,recent])
await until(()=>data)
assert.equal(history.length,1)
assert.equal(data.pages.length,5)
assert.equal(count(),6)
cold()
const firstSaved=data
now+=30000
const warm=await open(week)
assert.equal(count(),5) // One expired event within a mixed page.
assert.equal(events.at(-1).cachedAt,base)
assert.equal(live.at(-1).split,Date.UTC(2026,9,5,11))
assert.equal(history.length,1)
await live.at(-1).next([recent])
assert.equal(count(),4)
assert.equal(data.pages.length,4)
assert(!events.at(-1).offline)
assert(!events.at(-1).first)
warm.setWindow(hour)
assert.equal(count(),1)
warm.setWindow(week)
assert.equal(count(),4)
assert.equal(history.length,1)

// Pause a background listener and catch up from the last known time.
hide(true)
const prev=live.at(-1)
timers.get(60000)()
assert(prev.stopped)
now+=3*hour
hide(false)
assert.equal(live.length,3)
assert.equal(live.at(-1).split,Date.UTC(2026,9,5,12))
await live.at(-1).next([recent])
assert.equal(count(),3)
assert.equal(history.length,1)
now+=12*hour
timers.get(12*hour)()
assert.equal(history.length,1)
assert.equal(live.at(-1).split,Math.floor(now/hour)*hour-hour)
assert(events.at(-1).cachedAt)
await live.at(-1).next([])
assert.equal(count(),3)
warm()

// A stale prefix must be rechecked on a new visit, even if a tail changed.
const coldAgain=await open(week)
assert.equal(history.length,2)
await live.at(-1).next([])
await until(()=>data.checkedAt===now)
coldAgain()
data=firstSaved
const fallback=await open(6*hour)
live.at(-1).fail({code:'resource-exhausted'})
assert.equal(events.at(-1).reason,'resource-exhausted')
assert.equal(events.at(-1).cachedAt,base)
fallback.setWindow(week)
assert.equal(count(),4)
now=base+week
fallback.setWindow(week)
assert.equal(count(),0)
assert.equal(history.length,2)
fallback()

// Invalid cached pages trigger a cold fetch. Refuse private and legacy tags
// in storage while keeping a valid legacy session visible without its tags.
now=base
const tagged=doc('f',[now-500],{deviceId:'1'.repeat(24),devicePlatform:'Win'})
const bad=doc('1',[now-500],{project:'Private'})
data={...firstSaved,pages:[{id:bad.id,...bad.data()}]}
const before=events.length,writes=attempts
const retry=await open(6*hour)
assert.equal(events.length,before)
await live.at(-1).next([tagged])
assert.equal(count(),1)
assert(!seen.values().next().value.deviceId)
assert.equal(attempts,writes)
await live.at(-1).fail({code:'permission-denied'})
assert.deepEqual(errors,['permission-denied'])
retry()
const empty=await open(hour,{load:async()=>{throw Error('Disabled')}})
live.at(-1).fail({code:'resource-exhausted'})
assert.deepEqual(errors,['permission-denied','resource-exhausted'])
empty()
let finish
const n=live.length
const stop=subscribePublic(api,{},week,update,assert.fail,decodeBatch,{load:()=>new Promise(r=>finish=r)})
stop()
finish(firstSaved)
await wait(10)
assert.equal(live.length,n)

// Losing quota mid-fetch still leaves the confirmed live hours available.
let reject
data=null
api.getDocsFromServer=()=>new Promise((_,fail)=>reject=fail)
const partial=await open(week)
await live.at(-1).next([recent])
reject({code:'resource-exhausted'})
await until(()=>events.at(-1).reason==='resource-exhausted'&&events.at(-1).partial)
assert.equal(count(),1)
assert.equal(data.coverage,Math.floor(base/hour)*hour-6*hour)
assert.deepEqual(errors,['permission-denied','resource-exhausted'])
partial()

// A stalled listener renewal must still expire the old rendered data.
now=base
data=firstSaved
const stale=await open(week)
await live.at(-1).next([recent])
assert.equal(count(),5)
now+=12*hour
timers.get(12*hour)()
assert.equal(count(),3)
now=base+week
prune()
assert.equal(count(),0)
stale()
