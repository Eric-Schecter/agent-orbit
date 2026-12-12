import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdir,mkdtempDisposable,readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openCodeSessions,openCodeStamp} from '../sync/opencode.mjs'

await using tmp=await mkdtempDisposable(join(tmpdir(),'orbit-opencode-'))
const home=join(tmp.path,'home #1')
const dir=h=>join(h,'.local','share','opencode')
async function create(h){
 await mkdir(dir(h),{recursive:true})
 return new DatabaseSync(join(dir(h),'opencode.db'))
}
const scan=h=>Array.fromAsync(openCodeSessions({home:h}))
assert.equal(await openCodeStamp(home),null)
assert.deepEqual(await scan(home),[])
assert.deepEqual(await readdir(tmp.path),[])

const t=Date.UTC(2026,5,2),model={id:'gpt-6.3-astra'},tokens={input:4,output:5,reasoning:9,cache:{read:17,write:3}}
const tool={type:'tool',id:'call1',name:'shell',time:{created:t+1},state:{
 input:{command:'echo secret-command'},content:[{text:'secret-output'}]}}
const message={model,tokens,content:[{type:'text',text:'secret-message'},tool,
 {type:'tool',id:'call2',name:'read',state:{input:{path:'/tmp/test.js'}}}]}
const db=await create(home)
let first
try{
 db.exec(`PRAGMA journal_mode=WAL;
  CREATE TABLE session_v2(id TEXT,project_id TEXT,parent_id TEXT);
  CREATE TABLE session_message(id TEXT,session_id TEXT,seq INTEGER,type TEXT,time_created INTEGER,data TEXT);
  CREATE TABLE session_part(message_id TEXT,session_id TEXT,ordinal INTEGER,type TEXT,call_id TEXT,time_created INTEGER,data TEXT);
  INSERT INTO session_v2 VALUES('a','p',NULL),('b','p','a')`)
 const write=db.prepare('INSERT INTO session_message VALUES(?,?,?,?,?,?)')
 write.run('m0','a',0,'user',t-1,JSON.stringify(message))
 write.run('m1','a',1,'assistant',t,JSON.stringify(message))
 write.run('m2','a',2,'assistant',t+4,JSON.stringify({model,tokens,content:[]}))
 write.run('m3','b',0,'assistant',t+5,JSON.stringify({model,content:[]}))
 const part=db.prepare('INSERT INTO session_part VALUES(?,?,?,?,?,?,?)')
 part.run('m1','a',1,'tool',tool.id,t+1,JSON.stringify(tool))
 part.run('m3','b',0,'tool','call3',t+6,JSON.stringify({name:'edit',state:{input:{path:'code.js'}}}))
 const stamp=await openCodeStamp(home)
 first=await scan(home)
 assert.equal(await openCodeStamp(home),stamp)
 assert.deepEqual(await scan(home),first)
 assert.equal(first.length,2)
 const [s,child]=first
 assert.equal(s.family,'OpenCode')
 assert.equal(s.id,'a@OpenCode')
 assert.equal(child.id,'b@OpenCode')
 assert.equal(child.parent,s.id)
 assert.deepEqual(s.rows.map(r=>r[2]),['tool','tool','reply'])
 assert.deepEqual(s.rows.map(r=>r[0]),[t+1,t,t+4])
 assert.equal(child.rows[0][0],t+6)
 assert.equal(child.rows[0][4],'edit_file')
 assert.equal(child.rows[0][8],null)
 assert.equal(s.rows[0][10],'GPT-6.3 Astra')
 const usage=s.rows[0][8]
 assert.deepEqual(usage,{group:usage.group,shared:2,input:24,output:14,total:38,cached:17,reasoning:9})
 assert.equal(s.rows[1][8].group,usage.group)
 assert.notEqual(s.rows[2][8].group,usage.group)
 assert.doesNotMatch(JSON.stringify(first),/secret-/)
 write.run('m4','b',1,'assistant',t+7,JSON.stringify({model,tokens,content:[]}))
 assert.notEqual(await openCodeStamp(home),stamp)
 assert.deepEqual((await scan(home))[0],s)
}finally{db.close()}

// A closed WAL database must not acquire sidecars just from being inspected.
const files=await readdir(dir(home))
assert.deepEqual((await scan(home))[0],first[0])
assert.deepEqual(await readdir(dir(home)),files)
const old=join(tmp.path,'legacy')
const legacy=await create(old)
try{
 legacy.exec(`CREATE TABLE session(id TEXT,project_id TEXT,parent_id TEXT);
  CREATE TABLE message(id TEXT,session_id TEXT,time_created INTEGER,data TEXT);
  CREATE TABLE part(id TEXT,session_id TEXT,message_id TEXT,time_created INTEGER,data TEXT);
  INSERT INTO session VALUES('old','p',NULL)`)
 legacy.prepare("INSERT INTO message VALUES ('m','old',?,?)").run(t,JSON.stringify({role:'assistant',modelID:model.id,tokens}))
 legacy.prepare("INSERT INTO part VALUES ('p','old','m',?,?)").run(t,JSON.stringify({
  type:'tool',tool:'bash',callID:'c',state:{time:{start:t+4},input:{command:'echo secret-command'}}}))
}finally{legacy.close()}
const [s]=await scan(old)
assert.equal(s.rows[0][0],t+4)
assert.equal(s.rows[0][4],'exec_command')
assert.equal(s.rows[0][8].total,38)
assert.equal(s.rows[0][10],'GPT-6.3 Astra')
assert.doesNotMatch(JSON.stringify(s),/secret-/)
const broken=join(tmp.path,'secret-directory')
;(await create(broken)).close()
const errors=[]
assert.deepEqual(await Array.fromAsync(openCodeSessions({home:broken,onError:e=>errors.push(e)})),[])
assert.equal(errors.length,1)
assert.equal(errors[0].code,'OPENCODE_READ_FAILED')
assert.doesNotMatch(errors[0].message,/secret-directory/)
