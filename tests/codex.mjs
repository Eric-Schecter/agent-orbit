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
