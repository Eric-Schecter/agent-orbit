import assert from 'node:assert/strict'
import {appendFile,mkdir,mkdtemp,readFile,readdir,rm,stat,symlink,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import * as zlib from 'node:zlib'
import {readSources,portableZstd} from '../sync/reader.mjs'

const home=await mkdtemp(join(tmpdir(),'orbit-reader-'))
const cacheDir=join(home,'cache')
const collect=(options={})=>Array.fromAsync(readSources({home,cacheDir,...options}))
const timestamp='2026-01-01T00:00:00Z'
const line=(type,payload,ordinal)=>JSON.stringify({type,timestamp,payload,ordinal})+'\n'
const metadata=(id,extra={})=>line('session_meta',{id,cwd:'/redacted/demo',...extra},0)
const call=(call_id,ordinal=2)=>line('response_item',{type:'function_call',name:'exec_command',call_id,
 arguments:JSON.stringify({cmd:'echo private-command'})},ordinal)
const usage=line('event_msg',{type:'token_count',info:{
 total_token_usage:{total_tokens:12},last_token_usage:{total_tokens:12,input_tokens:10,output_tokens:2}
}})
try{
 const codex=join(home,'.codex/sessions/2026/01/01')
 const archive=join(home,'.codex/archived_sessions')
 const claude=join(home,'.claude/projects/test')
 const gemini=join(home,'.gemini/tmp/demo/chats')
 await Promise.all([codex,archive,claude,gemini].map(p=>mkdir(p,{recursive:true})))
 const live=join(codex,'rollout-child.jsonl')
 const input=metadata('child',{source:{subagent:{thread_spawn:{parent_thread_id:'root',agent_path:'/root/task'}}},
  subagent_history_start_ordinal:4})+metadata('root')+call('inherited')+
  line('response_item',{type:'message',content:'private-prompt'})+call('child-call',4)
 await writeFile(live,input)
 // Stopping or failing during delivery must replay the same pending snapshot.
 const iterator=readSources({home,cacheDir})
 const first=(await iterator.next()).value
 assert.equal(first.id,'child')
 assert.equal(first.parent,'root')
 assert.equal(first.role,'task')
 assert.equal(first.rows.length,1)
 assert.equal(first.rows[0][9],'child-call')
 assert.equal(first.rows[0][8],null)
 await iterator.return()
 const [retry]=await collect()
 assert.equal(retry.key,first.key)
 assert.deepEqual(await collect(),[])
 const index=join(cacheDir,'sources-v1')
 const cache=join(index,first.key)
 if(process.platform!=='win32'){
  assert.equal((await stat(index)).mode&0o777,0o700)
  assert.equal((await stat(cache)).mode&0o777,0o600)
  await symlink(live,join(codex,'rollout-link.jsonl'))
 }
 assert.doesNotMatch(await readFile(cache,'utf8'),/private-prompt|private-command|redacted/)
 // Partial lines are retried. A pending token sample must survive a restart.
 await appendFile(live,usage.trimEnd())
 const [partial]=await collect()
 assert.equal(partial.rows[0][8],null)
 await appendFile(live,'\n'+call('next',6))
 const {readSources:restarted}=await import('../sync/reader.mjs?restart')
 const [resumed]=await Array.fromAsync(restarted({home,cacheDir}))
 assert.equal(resumed.rows.length,2)
 assert.equal(resumed.rows[0][8].total,12)
 assert.deepEqual(await collect(),[])
 // A write while the consumer is busy must be read on the next pass.
 await appendFile(live,call('during-scan',7))
 for await(const batch of readSources({home,cacheDir})){
  assert.equal(batch.rows.length,3)
  await appendFile(live,call('during-upload',8))
 }
 assert.equal((await collect())[0].rows.length,4)
 await writeFile(live,metadata('replacement')+call('new'))
 const [replacement]=await collect()
 assert.equal(replacement.key,first.key)
 assert.equal(replacement.rows.length,1)
 assert.equal(replacement.rows[0][1],'replacement')
 const compressed=join(archive,'rollout-old.jsonl.zst')
 const archiveText=metadata('old')+call('archive')+usage
 // The same synthetic fixture, precompressed for runtimes without native zstd.
 const packed=zlib.zstdCompressSync?.(archiveText)??Buffer.from(
  'KLUv/WAQAf0HANaQMR5gZ6oDCKOLlK9lI934oVYZjzAE3ZGB/8iXpQAQQZwpACgAKQBX64lzpcwO9L184BgjYJjCMEXAYY6fv6Ydt61+ufY25HjFuPHn+w76iU3dyxnT1MlJQ9teaKPjFxcSpjln6paC/DLPbVVBbSdVCwsF6eWK8U/zSLGtiAUfAB/SHjlHVEtHEj+P7bbJBOrLF7EOCSpiTJ22xgmlNdifb4Q55zxa8ouRr6Oyl3kY53ETjRIxbW42uPXydpITckvAncSG2i1ijxQANrm4skBpYhasoBSecHb9MwUWBaHFdyTEImlnuIgsK2u5jcnwWfieZZZ5xC8eyvESTrwcFA==','base64')
 const chunks=await Array.fromAsync(portableZstd([packed.subarray(0,7),packed.subarray(7)]))
 assert.equal(Buffer.concat(chunks).toString(),archiveText)
 await writeFile(compressed,packed)
 await writeFile(join(claude,'test.jsonl'),JSON.stringify({type:'assistant',timestamp,message:{
  id:'reply',content:[{type:'tool_use',name:'Read',id:'use',input:{file_path:'test.ts'}}]
 }})+'\n')
 const gemMessage={type:'gemini',timestamp,id:'message',toolCalls:[{name:'glob',id:'test'}]}
 await writeFile(join(gemini,'session-msg.jsonl'),JSON.stringify(gemMessage)+'\n')
 await writeFile(join(gemini,'session-legacy.json'),JSON.stringify({messages:[gemMessage]}))
 const [archived,recent]=await Promise.all([collect({archives:'only'}),collect({archives:false})])
 assert.equal(archived.length,1)
 assert.equal(archived[0].rows[0][8].total,12)
 assert.deepEqual(recent.map(s=>s.family).sort(),['Claude','Gemini','Gemini'])
 assert.ok(recent.every(s=>s.rows.length===1))
 assert.ok(recent.filter(s=>s.family==='Gemini').every(s=>s.project==='demo'))
 assert.deepEqual(await collect(),[])
 assert.equal((await readdir(index)).length,5)
 await writeFile(compressed,'not a real archive')
 const errors=[]
 await collect({onError:(e,key)=>errors.push([e,key])})
 assert.equal(errors.length,1)
 assert.equal(errors[0][1],archived[0].key)
 assert.ok(!errors[0][0].message.includes(home))
}finally{
 await rm(home,{recursive:true,force:true})
}
