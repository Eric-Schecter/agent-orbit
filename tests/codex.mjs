import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {File} from 'node:buffer'
const context={onmessage:null,TextDecoder}
vm.runInNewContext(readFileSync(new URL('../docs/codex-worker.js',import.meta.url),'utf8'),context)
const state={offset:0,rows:[],pending:[]}
const line=payload=>JSON.stringify({timestamp:'2026-01-01T00:00:00Z',type:payload.id?'session_meta':'response_item',payload})
const call=id=>line({type:'function_call',name:'read_file',call_id:id,arguments:JSON.stringify({path:'测试.ts'})})
let data=[line({id:'root',cwd:'/demo'}),call('a'),call('b')].join('\n')
const scan=()=>context.scan(new File([data],'test.jsonl'),state)
await scan()
assert.equal(state.rows.length,1)
data+='\n'+line({type:'token_count',info:{total_token_usage:{total_tokens:100},last_token_usage:{total_tokens:100,input_tokens:80,output_tokens:20,cached_input_tokens:50}}})+'\n'
await scan()
await scan()
assert.equal(state.rows.length,2)
assert.equal(state.rows[0][5][0].label,'测试.ts')
assert.equal(state.rows[0][8].shared,2)
assert.equal(state.rows[0][8].cached,50)
assert.equal(state.rows[0][8].group,state.rows[1][8].group)
assert.equal(state.offset,Buffer.byteLength(data))

const start=Date.parse('2026-01-01T00:00:00Z')
const dispatch=id=>line({type:'function_call',name:'exec_command',call_id:id,
 arguments:JSON.stringify({cmd:'opencode run "private-prompt"'})})
const output=(id,result,delay=1000)=>JSON.stringify({timestamp:new Date(start+delay).toISOString(),
 type:'response_item',payload:{type:'function_call_output',call_id:id,...result}})
const finished='Chunk ID: 12ab\nWall time: 1.2 seconds\nProcess exited with code 0\nOriginal token count: 24\nOutput:\nprivate-result'
const running='Wall time: 0.1 seconds\nProcess running with session ID 90\nOutput:\n'+finished
const outcomes=[
 [{exit_code:0},'exit'],[{output:{exit_code:9}},'error'],[{output:finished},'exit'],
 [{output:'Exit code: 2\nWall time: 5 seconds\nOutput:\nprivate-result'},'error'],
 [{output:JSON.stringify({exit_code:0,output:'private-result'})},'exit'],
 [{output:'private-result\n'+finished}], [{output:'Process exited with code 0'}],
 [{output:running}], [{output:running,exit_code:0}], [{output:{exit_code:0,session_id:90}}],
 [{output:{exit_code:0,status:'in_progress'}}], [{output:{exit_code:'0'}}],
 [{output:{response:{exit_code:0}}}], [{output:'{"output":"exit_code: 0"}'}],
 [{exit_code:0},undefined,-1], [{exit_code:0},'exit',86400000], [{exit_code:0},undefined,86400001]
]
for(const [result,expected,delay=1000] of outcomes){
 const s={id:'worker',offset:0,rows:[],pending:[]}
 const stream=[dispatch('cli'),call('read'),output('read',{exit_code:0}),output('wrong',{exit_code:0}),
  output('cli',result,delay),''].join('\n')
 await context.scan(new File([stream],'test.jsonl'),s)
 assert.equal(s.rows.length,2)
 assert.deepEqual(structuredClone(s.rows[0][11]),expected?[start+delay,expected]:undefined)
 assert.equal(s.rows[1][11],undefined)
 assert.doesNotMatch(JSON.stringify(s),/private-/)
}

// Returning after token usage must refresh the original row in the browser,
// including when an incomplete output is read again on a later poll.
const worker=vm.createContext({onmessage:null,TextDecoder,modelVersion:1})
vm.runInContext(readFileSync(new URL('../docs/codex-worker.js',import.meta.url),'utf8'),worker)
vm.runInContext("family='Codex'",worker)
const fileKey='rollout-worker.jsonl'
const poll=async()=>{
 const file=new File([data],fileKey)
 await worker.read({key:fileKey,h:{name:fileKey,getFile:async()=>file}})
 const change=vm.runInContext('updates.values().next().value',worker)
 vm.runInContext('updates.clear()',worker)
 return change
}
data=[call('read'),dispatch('request'),line({type:'token_count',info:{total_token_usage:{total_tokens:100},
 last_token_usage:{total_tokens:100,input_tokens:80,output_tokens:20}}}),''].join('\n')
const before=await poll()
const completion=output('request',{output:finished})
data+=output('read',{output:'private-body'.repeat(60000)})+'\n'+completion
assert.equal(await poll(),undefined)
data+='\n'
const patch=await poll()
assert.equal(patch.from,1)
assert.equal(patch.rows.length,1)
assert.deepEqual(Array.from(patch.rows[0][11]),[start+1000,'exit'])
assert.equal(before.rows[1][11],undefined)
assert.deepEqual(patch.rows[0][8],before.rows[1][8])
assert.equal(patch.rows[0][8].group,before.rows[0][8].group)
assert.doesNotMatch(vm.runInContext('JSON.stringify([...sessions])',worker),/private-/)
data+=output('request',{exit_code:1})+'\n'
assert.equal(await poll(),undefined)
