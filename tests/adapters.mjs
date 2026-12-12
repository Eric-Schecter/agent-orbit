import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {File} from 'node:buffer'
import vm from 'node:vm'

const worker=vm.createContext({onmessage:null,TextDecoder,setTimeout,structuredClone})
worker.importScripts=(...files)=>{
 for(const file of files)vm.runInContext(readFileSync(new URL('../docs/'+file,import.meta.url),'utf8'),worker)
}
worker.importScripts('codex-worker.js')
if(!worker.scanClaude)worker.importScripts('adapters.js')

const init=family=>({id:'sample',family,project:family,offset:0,rows:[],pending:[]})
const timestamp='2026-01-01T01:02:03.000Z'
const jsonl=(...events)=>events.map(e=>JSON.stringify(e)+'\n').join('')
const claude=init('Claude')
const user={type:'user',timestamp,cwd:'/local/demo',message:{content:'private prompt'}}
const use=(id,name,input)=>({type:'assistant',timestamp,message:{id:'one',
 content:[{type:'tool_use',id,name,input}],
 usage:{input_tokens:10,cache_read_input_tokens:7,cache_creation_input_tokens:3,output_tokens:4}}})
let stream=jsonl(user)
const scan=()=>worker.scan(new File([stream],'session.jsonl'),claude)
await scan()
assert.equal(claude.rows[0][2],'session')
stream+=jsonl(use('read','Read',{file_path:'/local/测试.ts'}),use('test','Bash',{command:'node --check app.js'}))
const block=jsonl(use('update','Edit',{file_path:'demo.ts',new_string:'private edit'}))
stream+=block.slice(0,-1)
await scan()
assert.equal(claude.project,'demo')
assert.equal(claude.rows.length,2)
assert.equal(claude.rows[0][5][0].label,'测试.ts')
assert.equal(claude.rows[1][6],'Verify')
assert.equal(claude.rows[0][8].total,24)
assert.equal(claude.rows[1][8].cached,7)
stream+='\n'+block
await scan()
assert.equal(claude.rows.length,3)
assert.equal(claude.rows[2][6],'Edit')
assert.equal(claude.rows[0][8].shared,3)
assert.doesNotMatch(JSON.stringify(claude),/private|local\/|node --check/)

const gemini=init('Gemini')
const meta={sessionId:'abc',startTime:timestamp}
const event={id:'two',type:'gemini',timestamp,content:'private text',
 toolCalls:[{id:'a',name:'run_shell_command',args:{command:'git status'}}]}
const update={...event,tokens:{input:20,output:4,thoughts:3,cached:10,total:27}}
const first=jsonl(meta,event)
const file=data=>new File([data],'session-test.jsonl')
await worker.scan(file(first),gemini)
assert.equal(gemini.rows.length,1)
assert.equal(gemini.rows[0][8],null)
await worker.scan(file(first+jsonl(update)),gemini)
assert.equal(gemini.rows.length,1)
assert.equal(gemini.rows[0][6],'Git')
assert.equal(gemini.rows[0][8].total,27)
assert.equal(gemini.rows[0][8].reasoning,3)
const previous=init('Gemini')
const old=new File([JSON.stringify({...meta,messages:[update]})],'session-test.json')
await worker.scan(old,previous)
await worker.scan(old,previous)
assert.deepEqual(structuredClone(previous.rows),structuredClone(gemini.rows))
assert.doesNotMatch(JSON.stringify(previous),/private|git status/)
