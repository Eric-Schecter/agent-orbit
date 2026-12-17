import assert from 'node:assert/strict'
import {mkdir,mkdtempDisposable} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {antigravitySessions,antigravityStamp} from '../sync/antigravity.mjs'

// Minimal protobuf metadata. Each response bills once, even with multiple tools.
function uint(n){
 const bytes=[]
 while(n>=128){bytes.push(128+n%128);n=Math.floor(n/128)}
 return Buffer.from([...bytes,n])
}
function field(n,value){
 if(typeof value==='number')return Buffer.concat([uint(n*8),uint(value)])
 const data=Buffer.from(value)
 return Buffer.concat([uint(n*8+2),uint(data.length),data])
}
await using tmp=await mkdtempDisposable(join(tmpdir(),'orbit-antigravity-'))
const home=tmp.path,base=join(home,'.gemini','antigravity'),dir=join(base,'conversations')
await mkdir(dir,{recursive:true})
const parent='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',child='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
function conversation(id,start,calls){
 using db=new DatabaseSync(join(dir,id+'.db'))
 db.exec('CREATE TABLE trajectory_meta(cascade_id TEXT); CREATE TABLE steps(idx INTEGER,step_type INTEGER,metadata BLOB)')
 db.prepare('INSERT INTO trajectory_meta VALUES (?)').run(id)
 const insert=db.prepare('INSERT INTO steps VALUES (?,?,?)')
 function step(idx,type,key,...parts){
  insert.run(idx,type,Buffer.concat([field(1,field(1,start+idx)),field(key,Buffer.concat(parts))]))
 }
 step(0,15,9,field(2,80),field(3,20),field(11,'private-response-'+id))
 calls.forEach(([name,args],i)=>step(i+1,132,4,field(1,'private-call-'+i),field(2,name),field(3,JSON.stringify(args))))
}
conversation(parent,1750000000,[
 ['invoke_subagent',{TypeName:'private-worker',Task:'private-task'}],
 ['run_command',{CommandLine:'opencode run "private-prompt"'}]
])
conversation(child,1750000003,[['send_message',{Recipient:parent,Message:'private-message'}]])

const read=()=>Array.fromAsync(antigravitySessions({home,index:'fixture'}))
const ledger=sessions=>sessions.flatMap(s=>s.rows.map(r=>[s.id,r[0],r[9],r[8]])).sort()
const stamp=await antigravityStamp(home),before=await read()
assert.equal(before.length,2)
assert.ok(before.every(s=>!s.parent))
assert.equal(before.flatMap(s=>s.rows).find(r=>r[2]==='spawn')[3],'')
const original=ledger(before)
{
 // A late index alone must invalidate both otherwise unchanged conversations.
 using db=new DatabaseSync(join(base,'conversation_summaries.db'))
 db.exec('CREATE TABLE conversation_summaries(conversation_id TEXT,parent_conversation_id TEXT,agent_name TEXT)')
 const insert=db.prepare('INSERT INTO conversation_summaries VALUES (?,?,?)')
 insert.run(parent,null,null)
 insert.run(child,parent,'private-worker')
}
assert.notEqual(await antigravityStamp(home),stamp)
const after=await read()
assert.deepEqual(ledger(after),original)
const p=after.find(s=>s.rows.length===2),c=after.find(s=>s.rows.length===1)
assert.equal(c.parent,p.id)
assert.deepEqual(p.rows.map(r=>[r[2],r[3]]),[['spawn',c.id],['dispatch','cli:OpenCode']])
assert.deepEqual(Array.from(c.rows[0]).slice(2,4),['message',p.id])
assert.equal(p.rows[0][8].shared,2)
assert.deepEqual(p.rows[0][8],p.rows[1][8])
const groups=new Map(ledger(after).map(([,,,u])=>[u.group,u.total]))
assert.deepEqual([...groups.values()],[100,100])
assert.doesNotMatch(JSON.stringify([before,after]),new RegExp('private-|'+parent+'|'+child))

// A repeated type can be matched only when index, completion times and
// native child starts agree. Sorting for correlation must not reorder events.
const boss='cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const first='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',second='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const start=1750000010
conversation(boss,start,[
 ['invoke_subagent',{TypeName:'same'}],['invoke_subagent',{TypeName:'same'}],
 ['send_message',{Recipient:child}], // unrelated branch
 ['call_mcp_tool',{ServerName:'workbuddy',ToolName:'workbuddy_run_task',Arguments:{task:'private-task'}}]
])
for(const id of [first,second])conversation(id,start+5,[['read_file',{}]])
{
 using db=new DatabaseSync(join(base,'conversation_summaries.db'))
 for(const id of [second,first])db.prepare('INSERT INTO conversation_summaries VALUES (?,?,?)').run(id,boss,'same')
}
const beforeStarts=await read()
const b=beforeStarts.find(s=>s.rows.length===4)
assert.equal(b.rows[0][3],'')
assert.equal(b.rows[1][3],'')
assert.equal(b.rows[2][3],'')
assert.equal(b.rows[3][3],'cli:CodeBuddy')
assert.equal(beforeStarts.filter(s=>s.parent===b.id).length,2)
const time=(sec,nanos=0)=>Buffer.concat([field(1,sec),field(2,nanos)])
{
 using db=new DatabaseSync(join(dir,boss+'.db'))
 for(const idx of [1,2]){
  const prior=db.prepare('SELECT metadata FROM steps WHERE idx=?').get(idx).metadata
  db.prepare('UPDATE steps SET metadata=? WHERE idx=?').run(Buffer.concat([prior,field(8,time(start+idx+1))]),idx)
 }
}
function born(id,sec,nanos=0){
 using db=new DatabaseSync(join(dir,id+'.db'))
 db.exec('DELETE FROM steps WHERE idx=-1')
 db.prepare('INSERT INTO steps VALUES (-1,101,?)').run(field(1,time(sec,nanos)))
}
born(first,start+2,20000000)
born(second,start+3,30000000)
const matched=await read()
const parentNode=matched.find(s=>s.id===b.id)
assert.deepEqual(ledger([parentNode]),ledger([b]))
assert.deepEqual(parentNode.rows.slice(0,2).map(r=>r[3]),[matched.at(-1).id,matched.at(-2).id])
assert.deepEqual(await read(),[])
born(first,start+3,10000000) // Overlap. Only a child database changed.
const overlap=await read()
assert.deepEqual(overlap.find(s=>s.id===b.id).rows.slice(0,2).map(r=>r[3]),['',''])
assert.equal(overlap.find(s=>s.id!==b.id).parent,b.id)
{
 using db=new DatabaseSync(join(base,'conversation_summaries.db'))
 db.prepare('UPDATE conversation_summaries SET parent_conversation_id=? WHERE conversation_id=?').run(child,parent)
}
const cycle=await read()
assert.ok(cycle.filter(s=>[p.id,c.id].includes(s.id)).every(s=>!s.parent&&s.rows.every(r=>r[3]===''||r[2]==='dispatch')))

// A late result enriches its existing call, even when a response was shared
// with several other tools. Older databases can lack step_payload entirely.
const caller='ffffffff-ffff-4fff-8fff-ffffffffffff'
const cli=['run_command',{CommandLine:'codex exec "private-task"'}]
const mcp=['call_mcp_tool',{ServerName:'workbuddy',ToolName:'workbuddy_run_task'}]
const result=(text,tag=1)=>field(140,field(2,field(tag,text)))
const ok=result('private-wrapper\nCommand exited with code 0.\nprivate-stdout')
const cases=[
 [cli,ok,'exit'],
 [cli,result('Command exited with code 42.\r\nprivate-error'),'error'],
 [mcp,result('private-answer'),'mcp'],
 [mcp,result('private-notice /login',6),'error'],
 [mcp,result('Please run /login'),'error'],
 [mcp,result('Updated /login route'),'mcp'],
 [cli,result('Command is still running.'),null],
 [cli,field(140,field(1,'private-input')),null],
 [cli,Buffer.from([255]),null],
 [cli,ok,null,'missing'],
 [cli,ok,null,'backwards'],
 [cli,result('private-quote Command exited with code 0.'),null],
 [cli,result('Command exited with code 0.\nCommand exited with code 1.'),null],
 [mcp,result(''),null],
 [['run_command',{CommandLine:'echo private-task'}],ok,null]
]
conversation(caller,start,cases.map(([call])=>call))
{
 using db=new DatabaseSync(join(dir,caller+'.db'))
 db.exec('CREATE TABLE gen_metadata(data BLOB)')
 db.prepare('INSERT INTO gen_metadata VALUES (?)').run(Buffer.concat([field(1,field(19,'gemini-4-neon')),field(2,uint(0))]))
 for(const [i,[,,,timing]] of cases.entries()){
  if(timing==='missing')continue
  const idx=i+1,prior=db.prepare('SELECT metadata FROM steps WHERE idx=?').get(idx).metadata
  const end=timing==='backwards'?start:start+idx+5
  db.prepare('UPDATE steps SET metadata=? WHERE idx=?').run(Buffer.concat([prior,field(8,time(end))]),idx)
 }
}
const [withoutPayload]=await read()
assert.ok(withoutPayload.rows.every(r=>!r[11]))
{
 using db=new DatabaseSync(join(dir,caller+'.db'))
 db.exec('ALTER TABLE steps ADD COLUMN step_payload BLOB')
 const put=db.prepare('UPDATE steps SET step_payload=? WHERE idx=?')
 for(const [i,[,payload]] of cases.entries())put.run(payload,i+1)
}
const [completed]=await read()
assert.deepEqual(ledger([completed]),ledger([withoutPayload]))
assert.equal(completed.rows.length,cases.length)
for(const [i,[,,status]] of cases.entries()){
 const row=completed.rows[i]
 assert.equal(row[10],'Gemini 4 Neon')
 assert.deepEqual(row[11],status?[(start+i+6)*1000,status]:undefined)
 assert.equal(row[8].shared,cases.length)
}
assert.doesNotMatch(JSON.stringify(completed),/private-|Command exited|\/login/)
assert.deepEqual(await read(),[])
