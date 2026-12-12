import assert from 'node:assert/strict'
import {pack} from '../sync/pack.mjs'

const secret = 'private-device-seed-'.repeat(3)
const session = {family:'Codex',key:'private-path',id:'private-parent',project:'private-project',rows:[]}
const sample = {total:105,input:90,cached:70,output:15,reasoning:4,shared:2,group:'private-request',vendor:'private-extra'}
const files = [
  {key:'private-key',type:'file',label:'private-report.TS',raw:'private'},
  {key:'private-other',type:'file',label:'private-other.private'},
  {key:'private-terminal',type:'terminal',label:'private-command'},
  {key:'private-tag',type:'private',label:'private-label'}
]
const event = i => [100000+i,session.id,'tool','','private-tool',files,'private-purpose','private-script',sample,'private-call-'+i,'private-tail']
const rows = Array.from({length:103},(_,i)=>event(i))
rows[0][2] = 'spawn'
rows[0][3] = 'private-role'
rows[0][4] = 'spawn_agent'
rows[0][6] = 'Collaboration'
rows[1][2] = 'message'
rows[1][3] = 'private-child'
rows[2][4] = 'read_file'
rows[2][6] = 'Read'
session.rows = rows
const copy = structuredClone(session)
const batches = pack(session,secret)
assert.deepEqual(session,copy)
assert.doesNotMatch(JSON.stringify(batches),/private/i)
assert.deepEqual(batches.map(b=>[b.fromMs,b.toMs]),[[100000,100099],[100100,100102]])
assert.deepEqual(pack(session,secret),batches)
assert.deepEqual(pack({...session,rows:[]},secret),[])
assert.notEqual(pack(session,secret+'2')[0].id,batches[0].id)
const [first,last] = batches.map(b=>JSON.parse(b.payload))
assert.equal(first.rows.length,100)
assert.equal(first.rows[2][4],'read_file')
assert.equal(first.rows[2][6],'Read')
assert.equal(first.rows[3][4],'tool')
assert.equal(first.rows[3][6],'Other')
const scripts = ['python','python3','node','bash','sh','zsh','node private.js','private'].map((name,i)=>{
  const row = event(i)
  row[6] = 'Scripts'
  row[7] = name
  return row
})
const scriptRows = JSON.parse(pack({...session,rows:scripts},secret)[0].payload).rows
assert.deepEqual(scriptRows.map(r=>r[7]),['python','python3','node','bash','sh','zsh','',''])
assert.doesNotMatch(JSON.stringify(scriptRows),/private/i)
assert.equal(first.rows[0][5].length,3)
assert.match(first.rows[0][5][0].label,/^File-[a-f0-9]{8}\.ts$/)
assert.match(first.rows[0][5][1].label,/^File-[a-f0-9]{8}$/)
assert.match(first.rows[0][5][2].label,/^Terminal [a-f0-9]{8}$/)
assert.equal(first.rows[99][8].group,last.rows[0][8].group)
assert.equal(first.rows[99][8].cached,70)
assert.equal(first.rows[99].length,10)
assert.equal(first.rows[99][1],first.id)
assert.equal(new Set(first.rows.map(row=>row[9])).size,100)

const child = {...session,id:'private-child',role:'private-role',parent:session.id,
  rows:[rows[2],[110000,'private-child','message','root','send_message',[],'Collaboration','',null,'private-blob']]}
const sub = JSON.parse(pack(child,secret)[0].payload)
assert.equal(sub.parent,first.id)
assert.equal(first.rows[0][3],sub.role)
assert.equal(first.rows[1][3],sub.id)
assert.equal(sub.rows[1][3],'root')
assert.equal(sub.project,first.project)
assert.equal(sub.rows[0][9],first.rows[2][9])
const changed = pack({...session,rows:[...rows,event(103)]},secret)
assert.deepEqual(changed[0],batches[0])
assert.equal(changed[1].id,batches[1].id)
assert.notEqual(changed[1].payload,batches[1].payload)
assert.throws(()=>pack(session,''))
assert.throws(()=>pack({...session,family:'private'},secret))
assert.throws(()=>pack({...session,rows:[['private']]},secret))
const questionable = event(5)
questionable[8] = {...sample,input:'private'}
assert.equal(JSON.parse(pack({...session,rows:[questionable]},secret)[0].payload).rows[0][8],null)
const many = event(4)
many[5] = Array.from({length:700},()=>files[0])
const big = pack({...session,rows:[many,many]},secret)
assert.equal(big.length,2)
for(const b of big)assert.ok(Buffer.byteLength(b.payload) <= 200*1024)
