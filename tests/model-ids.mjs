import assert from 'node:assert/strict'
import {File} from 'node:buffer'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {modelLabel,safeLabel} from '../docs/model-ids.mjs'
import {pack} from '../sync/pack.mjs'
import {packPublic} from '../sync/public-pack.mjs'
import {hourPages,hourMs} from '../sync/public-pages.mjs'
import {decodeBatch} from '../docs/cloud.mjs'

for(const [id,label] of [
 ['gpt-6.3-private','GPT-6.3'],['gpt-5.4-mini','GPT-5.4 mini'],
 ['gpt-6.3-astra','GPT-6.3 Astra'],['gpt-6.2-ASTRA','GPT-6.2 Astra'],
 ['gpt-6.2-sol','GPT-6.2 Sol'],['gpt-6.1-sol','GPT-6.1 Sol'],
 ['gpt-6.1-terra','GPT-6.1 Terra'],['gpt-6-luna','GPT-6 Luna'],
 ['gpt-6.2','GPT-6.2'],['gpt-6.2-sol-private','GPT-6.2 Sol'],
 ['gpt-6.2-private-astra','GPT-6.2'],
 ['codex-auto-private','Auto'],['gpt-5.1-codex-max','GPT-5.1 Codex max'],
 ['claude-sonnet-4-6','Claude Sonnet 4.6'],['claude-3-5-haiku-20241022','Claude Haiku 3.5'],
 ['gemini-2.5-pro','Gemini 2.5 Pro'],['gemini-3-flash-preview','Gemini 3 Flash'],
 ['gemini-2.5-flash-lite','Gemini 2.5 Flash Lite'],['o3-mini','o3 mini']
]){
 assert.equal(modelLabel(id),label)
 assert.equal(safeLabel(label),label)
}
for(const value of [null,{},'private','gpt-6.3 /private','<synthetic>','/private/gpt-5.4','gpt-5.4\nprivate']){
 assert.equal(modelLabel(value),'')
 assert.equal(safeLabel(value),'')
}
assert.equal(safeLabel('GPT-6.3-private'),'')
assert.equal(safeLabel('GPT-6.2 Astra-private'),'')
const context=vm.createContext({onmessage:null,TextDecoder,modelLabel,setTimeout})
for(const file of ['codex-worker','adapters','usage']){
 vm.runInContext(readFileSync(new URL('../docs/'+file+'.js',import.meta.url),'utf8'),context)
}
const make=family=>({id:'sample',family,project:family,rows:[],offset:0,pending:[]})
const timestamp='2026-01-01T00:00:00Z'
const line=(type,payload)=>JSON.stringify({timestamp,type,payload})+'\n'
const turn=model=>line('turn_context',{model,private:'x'.repeat(512)})
const tool=id=>line('response_item',{type:'function_call',name:'read_file',call_id:id})
const codex=make('Codex')
let text=turn('codex-auto-private')+tool('A')+tool('B')
const scan=()=>context.scan(new File([text],'rollout-sample.jsonl'),codex)
await scan()
assert.equal(codex.rows[0][10],'Auto')
text+=line('token_usage_record',{model:'gpt-6.3-astra-private',thread_id:'sample'})+
 line('event_msg',{type:'token_count',info:{total_token_usage:{total_tokens:18},
 last_token_usage:{total_tokens:18,input_tokens:10,output_tokens:8}}})+
 turn('gpt-6.2-sol')+tool('C')+line('token_usage_record',{model:'gpt-4o',thread_id:'other'})+
 line('token_usage_record',{model:'gpt-6.2',thread_id:'sample'})+
 line('event_msg',{type:'task_started'})+tool('D')+turn('private')+tool('E')
await scan()
assert.deepEqual(codex.rows.map(r=>r[10]),['GPT-6.3 Astra','GPT-6.3 Astra','GPT-6.2 Sol',undefined,undefined])
assert.equal(context.timelineBins(codex.rows,0,Date.now(),1)[0].total,18)
assert.doesNotMatch(JSON.stringify(codex),/private/)
const switched=make('Codex')
const turns=turn('gpt-6.2-sol')+tool('a')+line('token_usage_record',{model:'gpt-6.2-astra'})+
 line('event_msg',{type:'task_complete'})+turn('gpt-6.2-sol')+tool('b')+
 line('token_usage_record',{model:'codex-auto-review'})
await context.scan(new File([turns],'rollout-switch.jsonl'),switched)
assert.deepEqual(switched.rows.map(r=>r[10]),['GPT-6.2 Astra','GPT-6.2 Sol'])
const claude=make('Claude'),gemini=make('Gemini')
context.claudeRecord(claude,{type:'assistant',timestamp,message:{id:'message',model:'claude-opus-4-6',
 content:[{type:'tool_use',id:'a',name:'Read'}]}})
context.claudeRecord(claude,{type:'assistant',timestamp,message:{id:'message',
 content:[{type:'tool_use',id:'b',name:'Read'}]}})
assert.deepEqual(claude.rows.map(r=>r[10]),['Claude Opus 4.6','Claude Opus 4.6'])
context.geminiRecord(gemini,{type:'gemini',timestamp,id:'gem',toolCalls:[{id:'a',name:'glob'}]})
context.geminiRecord(gemini,{type:'gemini',timestamp,id:'gem',model:'gemini-2.5-pro'})
assert.equal(gemini.rows[0][10],'Gemini 2.5 Pro')
assert.equal(gemini.rows.length,1)

// New optional metadata must neither renumber IDs nor change token groups.
const secret='a'.repeat(40)
const current=pack(codex,secret)[0]
const original=pack({...codex,rows:codex.rows.map(r=>r.slice(0,10))},secret)[0]
const unpack=b=>decodeBatch({data:()=>b})
assert.equal(current.id,original.id)
assert.deepEqual(unpack(current).rows.map(r=>r.slice(0,10)),unpack(original).rows)
assert.equal(unpack(current).rows[2][10],'GPT-6.2 Sol')
assert.equal(unpack(original).rows[0][10],undefined)
for(const models of [['GPT-4o'],['private',null,null,null,null]]){
 const b={...current,payload:JSON.stringify({...JSON.parse(current.payload),models})}
 assert.equal(unpack(b).rows[0][10],undefined)
}

// Mix out-of-order events across private batches, hourly buckets and live tails.
const start=Date.parse(timestamp)
const rows=Array.from({length:153},(_,i)=>{
 const r=codex.rows[i%codex.rows.length].slice()
 r[0]=start+(i%2?hourMs:0)+152-i
 r[9]='call'+i
 return r
})
const session={...codex,rows}
const expected=new Map(rows.map(r=>[r[0],r[10]]))
const now=start+hourMs+150
const plain=packPublic(session,secret,now)
const labeled=packPublic(session,secret,now,true)
assert(!plain.some(b=>b.payload.includes('models')))
assert.deepEqual(plain.map(b=>b.id),labeled.map(b=>b.id))
let count=0
for(const hour of [start/hourMs,start/hourMs+1]){
 const batches=labeled.filter(b=>Math.floor(b.fromMs/hourMs)===hour)
 for(const page of hourPages(hour,batches,secret)){
  const raw=gunzipSync(Buffer.from(page.payload.slice(3),'base64')).toString()
  assert.doesNotMatch(raw,/private|read_file/)
  for(const part of JSON.parse(raw)){
   assert(part.rows.every(r=>r.length===10))
   const decoded=unpack({...page,payload:JSON.stringify(part)})
   for(const row of decoded.rows){
    count++
    assert.equal(row[10],expected.get(row[0]))
   }
  }
 }
}
assert.equal(count,rows.length-1)

for(const [id,label] of [['gemini-4-neon','Gemini 4 Neon'],['gemini-4-hydrogen-tiered-high','Gemini 4 Hydrogen Tiered High'],['claude-opus-5-5-medium','Claude Opus 5.5 Medium']]){
 assert.equal(modelLabel(id),label)
 assert.equal(safeLabel(label),label)
 assert.equal(modelLabel(id+'-private'),'')
}
