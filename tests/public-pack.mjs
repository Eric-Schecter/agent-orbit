import assert from 'node:assert/strict'
import {pack} from '../sync/pack.mjs'
import {packPublic,publicWindowMs} from '../sync/public-pack.mjs'
import {decodeBatch} from '../docs/cloud.mjs'

const key='test-device-secret-'.repeat(3)
const hour=3600000,now=Date.UTC(2026,0,15,22,10),start=now-7*24*hour
assert.equal(publicWindowMs,now-start)
const items=[
 {key:'private-file',type:'file',label:'private-report.ts'},
 {key:'private-terminal',type:'terminal',label:'private-shell'},
 {key:'private-extra',type:'private',label:'private-tag'}
]
const usage={input:90,output:10,total:100,shared:2,cached:60,group:'private-request',note:'private'}
const row=t=>[t,'private-session','tool','','exec_command',items,'Scripts','python3',usage,'private-'+t,'private-tail']
const sample={family:'Codex',id:'private-session',project:'private-project',rows:[
 row(start-1),row(start+10),row(start),row(start+hour),row(now),row(now+1)
]}
const original=structuredClone(sample)
const batches=packPublic(sample,key,now)
assert.deepEqual(sample,original)
assert.deepEqual(packPublic(sample,key,now),batches)
assert.deepEqual(batches.map(b=>[b.fromMs,b.toMs]),[
 [start,start+10],[start+hour,start+hour],[now,now]
])
assert.equal(new Set(batches.map(b=>b.id)).size,3)
const decode=b=>decodeBatch({data:()=>b})
for(const batch of batches){
 assert.match(batch.id,/^[0-9a-f]{64}$/)
 const data=decode(batch)
 assert.equal(data.project,'Public')
 for(const r of data.rows){
  assert(r[0]>=start&&r[0]<=now)
  assert.equal(r[4],'tool')
  assert.deepEqual(r[5].map(v=>v.label),['File','Terminal'])
  for(const obj of r[5])assert.match(obj.key,/^(file|terminal):[0-9a-f]{24}$/)
  assert.equal(r[6],'Scripts')
  assert.equal(r[7],'')
  assert.equal(r[8].cached,60)
 }
}
const wire=JSON.stringify(batches)
assert.doesNotMatch(wire,/private|exec_command|python3|\.ts|Project |File-/i)
const other=pack(sample,key)[0],otherSession=decode(other)
for(const token of [other.id,otherSession.id,otherSession.rows[1][8].group,otherSession.rows[1][9],
 ...otherSession.rows[1][5].map(o=>o.key)])assert(!wire.includes(token))
assert.notEqual(packPublic(sample,key+'2',now)[0].id,batches[0].id)
assert.throws(()=>packPublic(sample,'',now))
assert.throws(()=>packPublic(sample,key,NaN))
assert.deepEqual(packPublic({...sample,rows:[row(start-1),row(now+1)]},key,now),[])

// Expiry must only change rows in the affected hourly bucket. The next source
// batch and its fallback call hashes must not shift when a prefix expires.
const long={...sample,rows:Array.from({length:105},(_,i)=>row(start+i).slice(0,9))}
const before=packPublic(long,key,now)
const after=packPublic(long,key,now+20)
assert.equal(before.length,2)
assert.deepEqual(after[1],before[1])
assert.equal(after[0].id,before[0].id)
assert.equal(after[0].fromMs,start+20)
assert.deepEqual(decode(after[0]).rows,decode(before[0]).rows.slice(20))
assert.deepEqual(packPublic(long,key,now+100),before.slice(1))

const parent=decode(packPublic({...sample,rows:[
 [now,sample.id,'spawn','private-role','spawn_agent',[],'Collaboration','',usage,'private-spawn']
]},key,now)[0])
const child=decode(packPublic({...sample,id:'private-child',parent:sample.id,role:'private-role',rows:[
 [now,'private-child','message',sample.id,'send_message',[],'Collaboration','',usage,'private-send']
]},key,now)[0])
assert.equal(parent.id,child.parent)
assert.equal(child.rows[0][3],parent.id)
assert.equal(parent.rows[0][3],child.role)
assert.equal(parent.rows[0][8].group,child.rows[0][8].group)
assert.doesNotMatch(JSON.stringify([parent,child]),/private|spawn_agent|send_message/)
