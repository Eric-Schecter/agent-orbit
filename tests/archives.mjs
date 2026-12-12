import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {File} from 'node:buffer'
import {zstdCompressSync} from 'node:zlib'
import vm from 'node:vm'

const worker=vm.createContext({onmessage:null,TextDecoder,Uint8Array,setTimeout})
worker.self=worker
worker.importScripts=(...files)=>{
 for(const file of files)vm.runInContext(readFileSync(new URL('../docs/'+file,import.meta.url),'utf8'),worker)
}
worker.importScripts('codex-worker.js','zstd.js')
const timestamp='2026-01-01T00:00:00Z'
const record=(type,payload)=>JSON.stringify({type,payload,timestamp})+'\n'
const tool=id=>record('response_item',{type:'function_call',call_id:id,name:'read_file',arguments:JSON.stringify({path:'测试.ts'})})
const input=record('session_meta',{id:'sid',cwd:'/test'})+
 record('response_item',{type:'function_call_output',output:'x'.repeat(520000)})+
 tool('read')+record('event_msg',{type:'token_count',info:{
  total_token_usage:{total_tokens:110},last_token_usage:{total_tokens:110,input_tokens:100,output_tokens:10}
 }})+tool('again')
const state=()=>({rows:[],pending:[],project:'Codex',offset:0})
const plain=state(),packed=state()
await worker.scan(new File([input],'rollout-sample.jsonl'),plain)
await worker.scan(new File([zstdCompressSync(input)],'rollout-sample.jsonl.zst'),packed)
assert.equal(packed.rows.length,2)
assert.equal(packed.rows[0][8].total,110)
assert.deepEqual(structuredClone(packed.rows),structuredClone(plain.rows))
assert.equal(packed.offset,Buffer.byteLength(input))
