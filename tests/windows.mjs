import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdir,mkdtemp,appendFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {tmpdir} from 'node:os'
import {decodeSource,windowsHost} from '../sync/windows.mjs'
import {packPublic} from '../sync/public-pack.mjs'

assert.equal(windowsHost([]),undefined)
assert.equal(windowsHost(['--windows','host-1']),'host-1')
for(const alias of ['-oProxyCommand=bad','bad host','user@host','../path','',undefined])
 assert.throws(()=>windowsHost(['--windows',alias]))
assert.throws(()=>decodeSource('orbit1 bad'))
const home=await mkdtemp(join(tmpdir(),'orbit-windows-'))
try{
 const folder=join(home,'.codex','sessions','2026','11','01')
 await mkdir(folder,{recursive:true})
 const file=join(folder,'rollout-private-session.jsonl')
 const env={...process.env,HOME:home,USERPROFILE:home,LOCALAPPDATA:home}
 const source=fileURLToPath(new URL('../sync/windows-source.mjs',import.meta.url))
 const event=(type,payload)=>JSON.stringify({timestamp:new Date().toISOString(),type,payload})+'\n'
 const tool=call_id=>event('response_item',{type:'function_call',name:'read_file',call_id,
  arguments:JSON.stringify({path:'/private-source/private-file.ts'})})
 await appendFile(file,event('session_meta',{id:'private-session',cwd:'/private-source'})+
  event('response_item',{type:'message',content:'private-message'})+tool('private-call'))
 function scan(){
  const result=spawnSync(process.execPath,[source,'--once'],{env,encoding:'utf8'})
  assert.equal(result.status,0)
  const lines=result.stdout.trim().split(/\r?\n/)
  assert.equal(lines.length,2)
  assert.equal(lines[1],'ready 0')
  const s=decodeSource(lines[0])
  assert.doesNotMatch(JSON.stringify(s),/private-|\//)
  return s
 }
 const first=scan()
 assert.equal(first.rows.length,1)
 assert.deepEqual(scan(),first)
 await appendFile(file,tool('private-next'))
 const second=scan()
 assert.equal(second.id,first.id)
 assert.equal(second.rows.length,2)
 assert.deepEqual(second.rows[0],first.rows[0])
 const [guest]=packPublic(second,'mock-key'.repeat(8))
 assert.doesNotMatch(guest.payload,/private-|read_file|\.ts/)
 assert.equal(JSON.parse(guest.payload).project,'Public')
}finally{
 await rm(home,{recursive:true,force:true})
}
