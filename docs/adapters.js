'use strict'
// Reuse the worker's object extraction and purpose rules, retaining native tool names.
const toolAliases=new Map(Object.entries({
 Read:'read_file',Write:'write_file',Edit:'edit_file',MultiEdit:'edit_file',NotebookEdit:'edit_file',
 Grep:'search',Glob:'search',Bash:'exec_command',WebSearch:'web__search',WebFetch:'web__fetch',
 Task:'spawn_agent',Agent:'spawn_agent',SendMessage:'send_message',TodoWrite:'update_plan',
 run_shell_command:'exec_command',replace:'edit_file',read_many_files:'read_file',
 list_directory:'search',glob:'search',grep_search:'search',google_web_search:'web__search',web_fetch:'web__fetch'
}))
function sessionOnly(s,t,family){
 if(!s.rows.length&&Number.isFinite(t))
  s.rows.push([t,s.id,'session','',family,[],'Collaboration','',null,s.id+':start'])
}
function toolBatch(s,t,message,calls,usage,model){
 // Both clients can append further blocks for the same model response.
 s.requests??=new Map()
 const group=s.id+':'+message
 const indices=s.requests.get(group)||[]
 for(const [i,call] of calls.entries()){
  if(typeof call?.name!=='string')continue
  const time=Date.parse(call.timestamp)||t
  if(!Number.isFinite(time))continue
  const id=group+':'+(call.id||i)
  if(indices.some(index=>s.rows[index][9]===id))continue
  if(s.rows[0]?.[2]==='session')s.rows.length=0
  const a=call.args||call.input||{}
  const args={cmd:a.command,path:a.file_path||a.path||a.absolute_path||a.notebook_path}
  action(s,{name:toolAliases.get(call.name)||call.name,arguments:JSON.stringify(args),call_id:id},time)
  s.pending.length=0
  s.rows.at(-1)[4]=call.name
  indices.push(s.rows.length-1)
 }
 if(!indices.length)return
 s.requests.set(group,indices)
 const sample=usage||s.rows[indices[0]][8]
 const label=(model&&modelLabel(model))||s.rows[indices[0]][10]
 if(!sample&&!label)return
 const shared=sample&&{...sample,group,shared:indices.length}
 for(const index of indices){
  const row=s.rows[index].slice()
  if(shared)row[8]=shared
  if(label)row[10]=label
  s.rows[index]=row
 }
}
function claudeRecord(s,e){
 if(!e||!['assistant','user'].includes(e.type)||!e.message)return
 const t=Date.parse(e.timestamp)
 if(e.cwd)s.project=leaf(e.cwd)||s.project
 sessionOnly(s,t,'Claude')
 if(e.type!=='assistant')return
 const {content,usage:u,id}=e.message
 const calls=Array.isArray(content)?content.filter(block=>block?.type==='tool_use'):[]
 let usage
 if(Number.isInteger(u?.input_tokens)&&Number.isInteger(u.output_tokens)){
  const cached=u.cache_read_input_tokens||0
  const input=u.input_tokens+cached+(u.cache_creation_input_tokens||0)
  usage={input,cached,output:u.output_tokens,total:input+u.output_tokens,reasoning:0}
 }
 toolBatch(s,t,id||e.uuid||s.offset,calls,usage,e.message.model)
}
async function scanClaude(file,s){
 await readLines(file,s,claudeRecord,null)
}
function geminiRecord(s,e){
 if(!e)return
 if(e.sessionId&&e.startTime)sessionOnly(s,Date.parse(e.startTime),'Gemini')
 if(!['gemini','user'].includes(e.type))return
 const t=Date.parse(e.timestamp)
 sessionOnly(s,t,'Gemini')
 if(e.type!=='gemini')return
 const u=e.tokens
 let usage
 if(Number.isInteger(u?.input)&&Number.isInteger(u.output)){
  const reasoning=u.thoughts||0,input=u.input+(u.tool||0),output=u.output+reasoning
  usage={input,output,reasoning,cached:u.cached||0,total:u.total??input+output}
 }
 toolBatch(s,t,e.id||s.offset,Array.isArray(e.toolCalls)?e.toolCalls:[],usage,e.model)
}
async function scanGemini(file,s){
 if(/\.jsonl$/i.test(file.name))return readLines(file,s,geminiRecord,null)
 // Earlier CLI releases rewrite a complete JSON conversation.
 const data=JSON.parse(await file.text())
 if(!Array.isArray(data?.messages))throw Error('Invalid Gemini session')
 s.rows=[];s.requests=new Map()
 geminiRecord(s,data)
 for(const [i,message] of data.messages.entries()){
  s.offset=i
  geminiRecord(s,message)
 }
 s.offset=file.size
}
