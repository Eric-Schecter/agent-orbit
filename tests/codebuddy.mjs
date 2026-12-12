import assert from 'node:assert/strict'
import {appendFile,mkdir,mkdtempDisposable,symlink,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {codeBuddySessions,codeBuddyStamp} from '../sync/codebuddy.mjs'

await using temp=await mkdtempDisposable(join(tmpdir(),'orbit-codebuddy-'))
const home=temp.path,base=join(home,'.codebuddy')
const projects=join(base,'projects'),nested=join(projects,'project'),sessions=join(base,'sessions')
const scan=()=>Array.fromAsync(codeBuddySessions({home}))
assert.equal(await codeBuddyStamp(home),null)
assert.deepEqual(await scan(),[])
await mkdir(nested,{recursive:true})
await mkdir(sessions)
const t=Date.UTC(2026,5,1)
const user={type:'message',role:'user',id:'u',sessionId:'a',timestamp:t,cwd:'/secret-dir/project',content:'secret-question'}
const assistant={...user,role:'assistant',parentId:'u',id:'m',timestamp:t+1,content:'secret-reply',status:'completed',
 providerData:{messageId:'r',model:'hy4-flash-free',usage:{inputTokens:50,outputTokens:10,totalTokens:60,
  inputTokensDetails:[{cached_tokens:11}],outputTokensDetails:[{reasoning_tokens:4}]},
  rawUsage:{prompt_tokens:50,completion_tokens:10,total_tokens:60}},
 message:{usage:{input_tokens:50,output_tokens:10,total_tokens:60}}}
const outside=join(home,'.workbuddy')
await mkdir(outside)
const external=join(outside,'other.jsonl')
await writeFile(external,JSON.stringify({...assistant,sessionId:'other'}))
await writeFile(join(sessions,'heartbeat.tmp'),JSON.stringify(user))
if(process.platform!=='win32'){
 await symlink(external,join(projects,'other.jsonl'))
 await symlink(outside,join(projects,'link'),'dir')
}
assert.equal(await codeBuddyStamp(home),null)
assert.deepEqual(await scan(),[])

// The same transcript may be present at both levels. Skip reasoning mirrors
// even when they have their own IDs, and tolerate a partial line on append.
const transcript=[user,{...assistant,type:'reasoning',providerData:{...assistant.providerData,messageId:'think'}},
 assistant,{...assistant,id:'duplicate'}].map(e=>JSON.stringify(e)).join('\n')+'\n{'
await writeFile(join(projects,'a.jsonl'),transcript)
const file=join(nested,'a.jsonl')
await writeFile(file,transcript)
await writeFile(join(nested,'b.jsonl'),[user,{type:'message',role:'assistant',timestamp:t+1,status:'incomplete'}]
 .map(e=>JSON.stringify({...e,sessionId:'b',parentSessionId:'a'})).join('\n'))
const stamp=await codeBuddyStamp(home)
assert.ok(stamp)
const first=await scan()
assert.equal(first.length,2)
assert.deepEqual(first,await scan())
assert.equal(stamp,await codeBuddyStamp(home))
const [s,child]=first
assert.equal(s.family,'CodeBuddy')
assert.equal(s.id,'a@CodeBuddy')
assert.equal(s.parent,'')
assert.equal(s.project,'project')
assert.equal(child.parent,s.id)
assert.equal(child.id,'b@CodeBuddy')
assert.deepEqual(child.rows.map(r=>[r[0],r[2],r[8]]),[[t,'session',null]])
assert.deepEqual(s.rows.map(r=>[r[0],r[2],r[10]]),[[t+1,'reply','HY4 Flash']])
const usage=s.rows[0][8]
assert.deepEqual(usage,{group:usage.group,shared:1,input:50,output:10,total:60,cached:11,reasoning:4})

const next={type:'message',role:'assistant',sessionId:'a',id:'next',timestamp:t+3,
 providerData:{model:'deepseek-v4.1-flash',conversationRequestId:'conversation',stepSeq:2,
  rawUsage:{prompt_tokens:18,completion_tokens:2,prompt_cache_hit_tokens:7,completion_tokens_details:{reasoning_tokens:1}}},
 tool_calls:[{id:'one',function:{name:'Read',arguments:'{"path":"/secret-dir/file.js"}'}},
  {id:'two',function:{name:'Bash',arguments:'{"command":"echo secret-command"}'}}]}
await appendFile(file,'\n'+JSON.stringify(next)+'\n'+JSON.stringify({...next,id:'next-copy'}))
assert.notEqual(stamp,await codeBuddyStamp(home))
const updated=await scan()
const rows=updated[0].rows
assert.deepEqual(rows[0],s.rows[0])
assert.deepEqual(rows.slice(1).map(r=>r[4]),['read_file','exec_command'])
assert.equal(rows[1][10],'DeepSeek V4.1 Flash')
const shared=rows[1][8]
assert.notEqual(shared.group,usage.group)
assert.deepEqual(shared,{group:shared.group,shared:2,input:18,output:2,total:20,cached:7,reasoning:1})
assert.deepEqual(rows[2][8],shared)
assert.doesNotMatch(JSON.stringify(updated),/secret-/)
