import assert from 'node:assert/strict'
import {appendFile,mkdir,mkdtemp,rm,symlink,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {zstdCompressSync} from 'node:zlib'
import {harnessSessions,harnessStamp} from '../sync/harness.mjs'

const home=await mkdtemp(join(tmpdir(),'orbit-harness-'))
const previous=process.env.DSH_HOME
const fetchSessions=(onError)=>Array.fromAsync(harnessSessions({home,onError}))
const t=Date.UTC(2026,0,1)
const frame=(...items)=>zstdCompressSync(items.map(x=>JSON.stringify(x)+'\n').join(''))
const metadata={type:'session',id:'child',createdAt:t,cwd:'/private-path/demo',parentSession:'root',isSeeded:true}
const event=(seq,type,data={})=>({type,seq,time:t+seq,data})
const usage={inputTokens:3,cacheWriteTokens:10,cacheReadTokens:6,outputTokens:2,totalTokens:21}
const message=(seq,id,model)=>event(seq,'assistant/message',{
 turn:1,step:seq,usage,message:{id,source:{model},content:'private-reply'}
})
const call=(seq,callId)=>event(seq,'tool/call',{turn:1,step:5,callId,name:'bash',
 arguments:JSON.stringify({command:'echo private-command',description:'private-description'})})
try{
 delete process.env.DSH_HOME
 assert.equal(await harnessStamp(home),null)
 assert.deepEqual(await fetchSessions(),[])
 const dir=join(home,'.dsh/sessions/project/one')
 await mkdir(dir,{recursive:true})
 const path=join(dir,'session.v2.jsonl.zstd')
 await writeFile(path,Buffer.concat([
  frame(metadata),
  frame(message(1,'inherited','gpt-6.2-astra'),event(2,'session/end-seed')),
  frame(event(3,'request/context',{model:'gpt-6.2-astra'}),event(4,'assistant/attempt',{turn:1,step:5,usage})),
  frame(message(5,'first','gpt-6.2-sol'),call(6,'a'),call(7,'b'),call(8,'a'))
 ]))
 const stamp=await harnessStamp(home)
 assert.match(stamp,/^[a-f0-9]{64}$/)
 const [s]=await fetchSessions()
 assert.equal(s.family,'DeepSeek Harness')
 assert.equal(s.id,'child@DeepSeek Harness')
 assert.equal(s.parent,'root@DeepSeek Harness')
 assert.equal(s.project,'demo')
 assert.deepEqual(s.rows.map(r=>r[0]),[t+6,t+7])
 assert.equal(s.rows[0][10],'GPT-6.2 Sol')
 assert.deepEqual(s.rows[0][8],{input:19,output:2,cached:6,reasoning:0,total:21,
  group:JSON.stringify([s.id,'first']),shared:2})
 assert.deepEqual(s.rows[1][8],s.rows[0][8])
 assert.doesNotMatch(JSON.stringify(s),/private-|inherited/)
 assert.deepEqual(await fetchSessions(),[s])
 assert.equal(await harnessStamp(home),stamp)
 await appendFile(path,frame(event(9,'session/end-seed'),message(10,'second')))
 assert.notEqual(await harnessStamp(home),stamp)
 const [updated]=await fetchSessions()
 assert.deepEqual(updated.rows.slice(0,2),s.rows)
 assert.equal(updated.rows[2][2],'reply')
 assert.equal(updated.rows[2][10],'GPT-6.2 Astra')
 assert.equal(updated.rows[2][8].shared,1)
 if(process.platform!=='win32'){
  const before=await harnessStamp(home)
  await symlink(path,join(dir,'session.v3.jsonl.zstd'))
  await symlink(dir,join(dir,'..','linked'))
  assert.equal(await harnessStamp(home),before)
  assert.deepEqual(await fetchSessions(),[updated])
 }
 process.env.DSH_HOME=join(home,'custom')
 const root=join(process.env.DSH_HOME,'sessions')
 await mkdir(root,{recursive:true})
 await writeFile(join(root,'session.v2.jsonl.zstd'),frame({...metadata,isSeeded:false},
  message(1,'original'),event(2,'session/end-seed')))
 const [original]=await fetchSessions()
 assert.equal(original.rows[0][2],'reply')
 await writeFile(join(root,'session.v3.jsonl.zstd'),Buffer.from('bad private-archive'))
 const errors=[]
 assert.deepEqual(await fetchSessions((e,key)=>errors.push([e.message,key])),[original])
 assert.equal(errors.length,1)
 assert.doesNotMatch(errors[0][0],/private|custom/)
 assert.match(errors[0][1],/^[a-f0-9]{64}$/)
 await writeFile(join(root,'session.v3.jsonl.zstd'),frame({...metadata,id:'empty',isSeeded:false}))
 const [,empty]=await fetchSessions()
 assert.equal(empty.rows.length,1)
 assert.equal(empty.rows[0][2],'session')
 assert.equal(empty.rows[0][8],null)
}finally{
 if(previous===undefined)delete process.env.DSH_HOME
 else process.env.DSH_HOME=previous
 await rm(home,{recursive:true,force:true})
}
