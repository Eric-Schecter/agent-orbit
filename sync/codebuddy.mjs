import {createHash} from 'node:crypto'
import {constants} from 'node:fs'
import {lstat,open,readdir} from 'node:fs/promises'
import {basename,join,relative} from 'node:path'
import {newSession,addTurn} from './extra-turns.mjs'

// CodeBuddy keeps JSONL files both directly under projects and one level down.
// Ignore heartbeat .tmp files, tool results, traces and independent WorkBuddy data.
async function stat(path){
 try{return await lstat(path)}catch(e){if(e.code!=='ENOENT')throw e}
}
async function sources(home){
 const base=join(home,'.codebuddy'),files=[]
 if(!(await stat(home))?.isDirectory()||!(await stat(base))?.isDirectory())return files
 async function visit(dir,depth){
  if(!(await stat(dir))?.isDirectory())return
  for(const entry of await readdir(dir,{withFileTypes:true})){
   const path=join(dir,entry.name)
   if(entry.isDirectory()&&depth===0)await visit(path,1)
   if(entry.isFile()&&entry.name.endsWith('.jsonl'))files.push(path)
  }
 }
 for(const name of ['projects','sessions'])await visit(join(base,name),0)
 return files.sort()
}

export async function codeBuddyStamp(home){
 const digest=createHash('sha256')
 let found=false
 for(const path of await sources(home)){
  const file=await stat(path)
  if(!file?.isFile())continue
  found=true
  digest.update(JSON.stringify([relative(home,path),file.size,file.mtimeMs,file.ctimeMs,file.ino]))
 }
 return found?digest.digest('hex'):null
}

const valid=n=>Number.isSafeInteger(n)&&n>=0
const key=s=>typeof s==='string'&&s.length>0&&s.length<=256
const timestamp=t=>valid(t)?t:typeof t==='string'?Date.parse(t):NaN
const qualify=id=>id.endsWith('@CodeBuddy')?id:id+'@CodeBuddy'
function detail(parts,name){
 const values=(Array.isArray(parts)?parts:[parts]).map(v=>v?.[name]).filter(valid)
 if(values.length)return values.reduce((a,b)=>a+b,0)
}

// One response reports the same usage in up to three different representations.
// Prompt and completion counts already include cache reads and reasoning.
function usageOf(e,p){
 const u=p.usage,raw=p.rawUsage,m=e.message?.usage??e.usage
 const input=u?.inputTokens??raw?.prompt_tokens??m?.input_tokens
 const output=u?.outputTokens??raw?.completion_tokens??m?.output_tokens
 if(!valid(input)||!valid(output))return
 const total=u?.totalTokens??raw?.total_tokens??m?.total_tokens??input+output
 const cached=detail(u?.inputTokensDetails,'cached_tokens')??raw?.prompt_tokens_details?.cached_tokens??
  raw?.prompt_cache_hit_tokens??raw?.cache_read_input_tokens??raw?.cached_tokens??m?.cached_input_tokens??0
 const reasoning=detail(u?.outputTokensDetails,'reasoning_tokens')??raw?.completion_tokens_details?.reasoning_tokens??
  raw?.completion_thinking_tokens??m?.reasoning_output_tokens??0
 return {input,output,total,cached,reasoning}
}

const callTypes=new Set(['function_call','tool_call','tool_use'])
function tools(e){
 const list=[]
 if(callTypes.has(e.type))list.push(e)
 const content=e.content??e.message?.content
 if(Array.isArray(content))for(const b of content)if(callTypes.has(b?.type))list.push(b)
 const calls=e.toolCalls??e.tool_calls??e.message?.tool_calls
 if(Array.isArray(calls))list.push(...calls)
 return list.map(c=>({
  id:c?.callId??c?.call_id??c?.id,name:c?.name??c?.function?.name,
  args:c?.input??c?.arguments??c?.args??c?.function?.arguments,time:timestamp(c?.timestamp)
 }))
}

function record(sessions,e,stem,index){
 if(!e||typeof e!=='object')return
 const time=timestamp(e.timestamp)
 if(!valid(time)||!time)return
 const role=e.role??e.message?.role
 const assistant=e.type==='assistant'||e.type==='message'&&role==='assistant'||callTypes.has(e.type)
 if(!assistant&&!(e.type==='message'&&role==='user'))return
 const sessionId=e.sessionId??stem
 if(!key(sessionId))return
 const id=qualify(sessionId)
 const parent=key(e.parentSessionId)?qualify(e.parentSessionId):''
 let s=sessions.get(id)
 if(!s){
  s=newSession('CodeBuddy',id,e.cwd,parent)
  sessions.set(id,s)
 }else if(parent&&!s.parent)s.parent=parent
 // parentId links consecutive messages, not sessions. A failed request may
 // have only a user turn, so keep its start until real activity replaces it.
 if(!assistant){
  if(!s.rows.length)addTurn(s,{id:'start',time,calls:[]})
  return
 }
 const p=e.providerData||{}
 const request=key(p.messageId)?p.messageId:
  key(p.conversationRequestId)&&valid(p.stepSeq)?JSON.stringify([p.conversationRequestId,p.stepSeq]):
  key(e.id)?e.id:'line-'+index
 addTurn(s,{id:request,time,model:p.model??p.requestModelId??e.message?.model??e.model,
  calls:tools(e),usage:usageOf(e,p)})
}

export async function* codeBuddySessions({home,onError}){
 const sessions=new Map()
 for(const path of await sources(home)){
  let fd
  try{
   if(!(await stat(path))?.isFile())continue
   fd=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW||0))
   const file=await fd.stat()
   if(!file.isFile()||!file.size)continue
   const stem=basename(path,'.jsonl')
   let index=0
   for await(const line of fd.readLines({end:file.size-1,autoClose:false})){
    index++
    let e
    try{e=JSON.parse(line)}catch{continue}
    record(sessions,e,stem,index)
   }
  }catch(e){
   if(e.code==='ENOENT')continue
   const error=Object.assign(Error('CodeBuddy session read failed'),{code:e.code||'READ_FAILED'})
   if(!onError)throw error
   onError(error,createHash('sha256').update(relative(home,path)).digest('hex'))
  }finally{await fd?.close()}
 }
 for(const s of sessions.values()){
  s.rows.sort((a,b)=>a[0]-b[0])
  if(s.rows.length)yield s
 }
}
