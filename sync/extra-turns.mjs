// Normalize tool calls without retaining request arguments or response text.
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {modelLabel} from '../docs/model-ids.mjs'

const worker=readFileSync(new URL('../docs/codex-worker.js',import.meta.url),'utf8')
const action=vm.runInNewContext(worker+'\naction',{onmessage:null,TextDecoder})
const aliases=new Map()
for(const [tool,names] of Object.entries({
 read_file:'read readfile readfiles file_read cat view',
 edit_file:'edit write multiedit writefile editfile replace strreplace file_edit file_write createfile',
 apply_patch:'applypatch patch',
 search:'glob grep find ls list listfiles listdirectory search searchfiles codesearch ripgrep',
 exec_command:'bash shell terminal executecommand runcommand runshellcommand runterminalcmd exec execcommand powershell',
 web__search:'websearch searchweb',
 web__fetch:'webfetch fetch fetchurl',
 update_plan:'todowrite todoread updateplan question askuserquestion',
 spawn_agent:'task agent spawnagent subagent subagentfork',
 send_message:'sendmessage',
 wait_agent:'listagents waitagent',
 write_stdin:'joboutput',
 view_image:'viewimage readimage'
})){
 for(const name of names.split(' '))aliases.set(name.replaceAll('_',''),tool)
}
const turns=new WeakMap()
const count=n=>Number.isSafeInteger(n)&&n>=0
const time=t=>count(t)&&t>0&&t<=8640000000000000
const key=v=>typeof v==='string'&&v.length>0||count(v)
const leaf=value=>typeof value==='string'?value.split(/[\\/]/).filter(Boolean).at(-1)||'':''
export function newSession(family,id,project,parent='',role=''){
 const session={family,id,project:leaf(project)||family,parent:parent||'',role:role||'',rows:[]}
 turns.set(session,new Map())
 return session
}
function usageOf(sample){
 if(!sample)return
 const {input,output,cached=0,reasoning=0,total=input+output}=sample
 if(![input,output,total,cached,reasoning].every(count)||cached>input||reasoning>output||!total)return
 return {total,input,output,cached,reasoning}
}
function objectArgs(call){
 let a=call.args
 if(typeof a==='string'){
  try{a=JSON.parse(a)}catch{a={}}
 }
 if(!a||typeof a!=='object')return {}
 const cmd=a.command??a.cmd??a.script
 const path=a.path??a.file_path??a.filePath??a.absolute_path??a.file
 return {cmd:typeof cmd==='string'?cmd.slice(0,4096):'',path:typeof path==='string'?path.slice(0,4096):''}
}
export function addTurn(s,{id,time:t,calls=[],usage,model}){
 if(!key(id)||!time(t))return
 const groups=turns.get(s)
 const group=JSON.stringify([s.id,id])
 const turn=groups.get(group)||{calls:new Map()}
 groups.set(group,turn)
 turn.usage=usageOf(usage)||turn.usage
 turn.model=modelLabel(model)||turn.model
 for(const [i,call] of calls.entries()){
  if(!call||typeof call.name!=='string'||!call.name)continue
  const item=key(call.id)?call.id:i
  if(turn.calls.has(item))continue
  const tool=aliases.get(call.name.toLowerCase().replace(/[-_]/g,''))||'tool'
  const args=objectArgs(call)
  const event={name:tool,arguments:JSON.stringify(args),call_id:JSON.stringify([s.id,id,item])}
  if(tool==='apply_patch'&&typeof call.args?.patchText==='string')event.input=call.args.patchText.slice(0,65536)
  const frame={project:s.project,id:s.id,pending:[],rows:[]}
  action(frame,event,time(call.time)?call.time:t)
  const row=frame.rows[0]
  if(turn.reply){
   s.rows[s.rows.indexOf(turn.reply)]=row
   delete turn.reply
  }else{
   if(s.rows[0]?.[2]==='session')s.rows.length=0
   s.rows.push(row)
  }
  turn.calls.set(item,row)
 }
 // A billed text-only response is one reply, never a fabricated tool call.
 if(!turn.calls.size&&!turn.reply){
  if(!turn.usage){
   if(!s.rows.length)s.rows.push([t,s.id,'session','',s.family,[],'Collaboration','',null,s.id+':start'])
   return
  }
  if(s.rows[0]?.[2]==='session')s.rows.length=0
  turn.reply=[t,s.id,'reply','','tool',[],'Collaboration','',null,group]
  s.rows.push(turn.reply)
 }
 const shared=turn.calls.size||1
 const sample=turn.usage?{...turn.usage,group,shared}:null
 for(const row of turn.reply?[turn.reply]:turn.calls.values()){
  row[8]=sample
  if(turn.model)row[10]=turn.model
 }
}
