import {lstat} from 'node:fs/promises'
import {homedir} from 'node:os'
import {isAbsolute,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {newSession,addTurn} from './extra-turns.mjs'

const alias=id=>id?id+'@OpenCode':''
function database(home){
 const xdg=process.env.XDG_DATA_HOME
 const data=home===homedir()&&xdg&&isAbsolute(xdg)?xdg:join(home,'.local','share')
 return join(data,'opencode','opencode.db')
}
async function info(path){
 try{
  const st=await lstat(path,{bigint:true})
  if(!st.isFile())throw Error('Invalid OpenCode database')
  return st
 }catch(e){if(e.code!=='ENOENT')throw e}
}
const mark=st=>st?[st.dev,st.ino,st.size,st.mtimeNs,st.ctimeNs].join(':'):'-'
export async function openCodeStamp(home){
 const file=database(home),db=await info(file)
 if(!db)return null
 return mark(db)+'/'+mark(await info(file+'-wal'))
}

// OpenCode accounts for cache reads/writes and reasoning separately.
function usage(raw){
 if(!raw)return
 const t=JSON.parse(raw)
 const {input,output,reasoning=0}=t||{}
 const {read=0,write=0}=t?.cache||{}
 if(![input,output,reasoning,read,write].every(n=>Number.isSafeInteger(n)&&n>=0))return
 const incoming=input+read+write,outgoing=output+reasoning
 return {input:incoming,output:outgoing,cached:read,reasoning,total:incoming+outgoing}
}

// Fetch only tool inputs, never tool outputs, reasoning, or message text.
// Completed V2 messages embed calls, while a stream can have separate parts.
function queries(db){
 const tables=new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(r=>r.name))
 const v2=tables.has('session_v2')&&tables.has('session_message')
 const sessions=db.prepare('SELECT id,project_id,parent_id FROM '+(v2?'session_v2':'session')+' ORDER BY id')
 const messages=db.prepare(v2?
  `SELECT id,time_created time,data->>'$.model.id' model,data->>'$.tokens' tokens
   FROM session_message WHERE session_id=? AND type='assistant' ORDER BY seq,id`:
  `SELECT id,time_created time,data->>'$.modelID' model,data->>'$.tokens' tokens
   FROM message WHERE session_id=? AND data->>'$.role'='assistant' ORDER BY time_created,id`)
 const tools=[]
 if(v2)tools.push(db.prepare(`SELECT m.id message_id,coalesce(c.value->>'$.id',c.key) id,
   c.value->>'$.name' name,c.value->>'$.state.input' args,c.value->>'$.time.created' time
   FROM session_message m,json_each(m.data,'$.content') c
   WHERE m.session_id=? AND m.type='assistant' AND c.type='object' AND c.value->>'$.type'='tool'
   ORDER BY m.seq,c.key`))
 if(v2&&tables.has('session_part'))tools.push(db.prepare(`SELECT message_id,
   coalesce(data->>'$.id',call_id,ordinal) id,data->>'$.name' name,data->>'$.state.input' args,
   coalesce(data->>'$.time.created',time_created) time
   FROM session_part WHERE session_id=? AND type='tool' ORDER BY ordinal`))
 if(!v2)tools.push(db.prepare(`SELECT message_id,coalesce(data->>'$.callID',id) id,
   data->>'$.tool' name,data->>'$.state.input' args,coalesce(data->>'$.state.time.start',time_created) time
   FROM part WHERE session_id=? AND data->>'$.type'='tool' ORDER BY time_created,id`))
 return {sessions,messages,tools}
}

function readSession({messages,tools},session){
 const {id,project_id,parent_id}=session
 const s=newSession('OpenCode',alias(id),project_id,alias(parent_id))
 const calls=new Map()
 for(const query of tools)for(const call of query.all(id)){
  if(!calls.has(call.message_id))calls.set(call.message_id,[])
  if(typeof call.args==='string'&&call.args.startsWith('{'))call.args=JSON.parse(call.args)
  calls.get(call.message_id).push(call)
 }
 for(const m of messages.all(id)){
  addTurn(s,{id:m.id,time:m.time,model:m.model,calls:calls.get(m.id)||[],usage:usage(m.tokens)})
 }
 return s
}

export async function* openCodeSessions({home,onError}){
 let db
 const result=[]
 try{
  const before=await openCodeStamp(home)
  if(!before)return
  const file=database(home),wal=await info(file+'-wal')
  // A read-only SQLite connection can still create sidecars on an idle WAL
  // database. Use immutable mode only without a pending log, then check for
  // concurrent changes before returning any rows.
  if(wal?.size&&!await info(file+'-shm'))throw Error('Missing WAL index')
  if(!wal?.size&&(await info(file+'-journal'))?.size)throw Error('Database is busy')
  const {DatabaseSync}=await import('node:sqlite')
  db=new DatabaseSync(wal?.size?file:pathToFileURL(file).href+'?immutable=1',{readOnly:true})
  db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=200')
  const queriesForDb=queries(db)
  for(const session of queriesForDb.sessions.all())result.push(readSession(queriesForDb,session))
  db.close()
  db=null
  if(before!==await openCodeStamp(home))throw Error('OpenCode data changed')
 }catch{
  const error=Object.assign(Error('OpenCode database scan failed'),{code:'OPENCODE_READ_FAILED'})
  if(!onError)throw error
  onError(error)
  return
 }finally{db?.close()}
 // A caller can wait on uploads for minutes. No read locks survive a yield.
 yield* result
}
