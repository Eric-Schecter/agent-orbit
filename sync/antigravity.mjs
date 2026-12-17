// Usage comes exclusively from local step metadata. For recognized delegations,
// inspect the matching tool result transiently for a terminal status. Never
// store arguments, command output, transcripts or traces.
import {createHash} from 'node:crypto'
import {lstat,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {modelLabel} from '../docs/model-ids.mjs'
import {newSession,addTurn} from './extra-turns.mjs'
import {dispatchTarget,dispatchOutcome} from './antigravity-dispatch.mjs'

const family='Antigravity'
const digest=x=>createHash('sha256').update(x).digest('hex')
const dbName=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.db$/i
const valid=n=>Number.isSafeInteger(n)&&n>=0
const bad=()=>{throw Error('Invalid Antigravity metadata')}
const idOf=b=>b instanceof Uint8Array&&b.length>0&&b.length<=1024?digest(b):''
const memory=new Map()

async function info(p){
 try{return await lstat(p,{bigint:true})}
 catch(e){if(e.code!=='ENOENT')throw e}
}
async function revision(path){
 const states=await Promise.all(['','-wal','-journal'].map(s=>info(path+s)))
 if(!states[0])return null
 if(states.some(s=>s&&!s.isFile()))bad()
 return {stamp:states.map(s=>s?[s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join(':'):'-').join('/'),
  busy:!!states[2]?.size,live:!!states[1]?.size,empty:!states[0].size}
}
async function files(home){
 let dir=home
 for(const name of ['','.gemini','antigravity','conversations']){
  dir=join(dir,name)
  if(!(await info(dir))?.isDirectory())return []
 }
 const out=[]
 for(const e of await readdir(dir,{withFileTypes:true})){
  if(!e.isFile()||!dbName.test(e.name))continue
  const path=join(dir,e.name),r=await revision(path)
  if(r&&!r.empty)out.push({path,...r,name:e.name.toLowerCase()})
 }
 return out.sort((a,b)=>a.name.localeCompare(b.name))
}
async function summaryFile(home,list){
 if(!list.length)return
 const path=join(home,'.gemini','antigravity','conversation_summaries.db')
 const r=await revision(path)
 if(r&&!r.empty)return {path,...r}
}
export async function antigravityStamp(home){
 const list=await files(home),summary=await summaryFile(home,list)
 const keep=new Set(list.map(e=>e.path))
 for(const [p,value] of memory)if(value.home===home&&!keep.has(p))memory.delete(p)
 return list.length?digest(JSON.stringify([summary?.stamp,list.map(o=>[o.name,o.stamp])])):null
}

// Keep length-delimited fields as views into one row. Skip unknown fields.
function fields(buf,keep){
 if(!(buf instanceof Uint8Array)||buf.length>4*1024*1024)bad()
 let at=0
 const out=Object.create(null)
 function integer(){
  let n=0
  for(let i=0;i<10&&at<buf.length;i++){
   const b=buf[at++]
   n+=(b&127)*2**(7*i)
   if(b<128)return n
  }
  bad()
 }
 while(at<buf.length){
  const tag=integer(),field=Math.floor(tag/8),wire=tag%8
  if(!valid(tag)||!field||field>536870911)bad()
  if(wire===0){
   const n=integer()
   if(keep.includes(field)){if(!valid(n))bad();out[field]=n}
  }else{
   const size=wire===2?integer():wire===5?4:wire===1?8:-1
   if(!valid(size)||size>buf.length-at)bad()
   if(wire===2&&keep.includes(field))out[field]=buf.subarray(at,at+size)
   at+=size
  }
 }
 return out
}
function timeOf(buf){
 const x=fields(buf,[1,2]),nanos=x[2]??0
 if(!valid(x[1])||!valid(nanos)||nanos>=1e9)bad()
 const ms=x[1]*1000+Math.floor(nanos/1e6)
 if(!valid(ms)||!ms||ms>8640000000000000)bad()
 return ms
}
function sample(buf){
 const u=fields(buf,[2,3,4,5,7,9,11,12])
 const [fresh,output,write,cached,reasoning]=[2,3,4,5,9].map(n=>u[n]??0)
 if(![fresh,output,write,cached,reasoning].every(valid))bad()
 const input=fresh+write+cached,total=input+output
 if(!valid(total)||reasoning>output)bad()
 // Thinking and visible output are components of output. Both the retries
 // and gen_metadata mirror the same responses and must not be added here.
 return {key:idOf(u[11])||idOf(u[12])||idOf(u[7]),usage:total?{input,output,total,cached,reasoning}:null}
}
const tools=new Map([
 ['read_file',['read_file','Read']],['view_file',['read_file','Read']],
 ['write_file',['write_file','Edit']],['edit_file',['edit_file','Edit']],
 ['run_command',['exec_command','Scripts']],['command_status',['write_stdin','Processes']],
 ['update_focus',['update_plan','Progress']],['update_steps',['update_plan','Progress']],
 ['manage_task',['update_plan','Progress']],['ask_question',['request_user_input','Progress']],
 ['search_web',['web__run','Network']],['webview_browser',['tool','Browser']],
 ['generate_image',['tool','Media']],['send_message',['send_message','Collaboration']],
 ['invoke_subagent',['spawn_agent','Collaboration']],['manage_subagents',['wait_agent','Collaboration']],
 ['grep_search',['search','Search']],['find_by_name',['search','Search']],
 ['list_dir',['search','Search']],['view_image',['view_image','Images']]
])
// Generation metadata links a model to exact step indices. Never count its
// mirrored usage. Missing or conflicting labels leave the response unassigned.
function stepModels(db){
 const models=new Map()
 if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='gen_metadata'").get())return models
 for(const {data} of db.prepare('SELECT data FROM gen_metadata WHERE length(data)<=4194304').iterate()){
  try{
   const g=fields(data,[1,2]),raw=fields(g[1],[19])[19]
   if(!(raw instanceof Uint8Array)||raw.length>96||!(g[2] instanceof Uint8Array))continue
   const id=Buffer.from(raw).toString('utf8')
   if(!modelLabel(id))continue
   let idx=0,shift=0
   for(const byte of g[2]){
    idx+=(byte&127)*2**shift
    if(!valid(idx)||shift>49)break
    if(byte&128){shift+=7;continue}
    models.set(idx,models.has(idx)&&models.get(idx)!==id?'':id)
    idx=shift=0
   }
  }catch{ /* An unsupported optional record must not drop usage. */ }
 }
 return models
}
const sessionId=filename=>digest(filename)+'@Antigravity'
function conversationId(value){
 if(typeof value!=='string'||value.length!==36||!dbName.test(value+'.db'))return ''
 return sessionId(value.toLowerCase()+'.db')
}
const agentType=value=>typeof value==='string'&&value.length&&value.length<=256?digest(value):''

// Only an explicit parent establishes a branch. The agent type stays local
// and is used only to disambiguate the parent's spawn events.
function relations(db){
 const parents=new Map(),children=new Map(),types=new Map()
 if(!db)return {parents,children}
 const columns=new Set(db.prepare("PRAGMA table_info('conversation_summaries')").all().map(c=>c.name))
 if(!columns.has('conversation_id')||!columns.has('parent_conversation_id'))return {parents,children}
 const type=columns.has('agent_name')?'agent_name':'NULL'
 const rows=db.prepare('SELECT conversation_id, parent_conversation_id, '+type+' AS agent FROM conversation_summaries WHERE parent_conversation_id IS NOT NULL')
 for(const row of rows.iterate()){
  const child=conversationId(row.conversation_id),parent=conversationId(row.parent_conversation_id)
  if(!child||!parent||child===parent)continue
  parents.set(child,parents.has(child)?'':parent)
  types.set(child,agentType(row.agent))
 }
 const checked=new Set()
 for(const child of parents.keys()){
  let id=child
  const path=new Set()
  while(id&&parents.has(id)&&!checked.has(id)){
   if(path.has(id)){
    do{
     const next=parents.get(id)
     parents.delete(id)
     id=next
    }while(parents.has(id))
    break
   }
   path.add(id)
   id=parents.get(id)
  }
  for(const item of path)checked.add(item)
 }
 for(const [child,parent] of parents){
  if(!parent)continue
  if(!children.has(parent))children.set(parent,new Map())
  const group=children.get(parent),type=types.get(child)
  if(!type)continue
  if(!group.has(type))group.set(type,[])
  group.get(type).push({id:child})
 }
 return {parents,children}
}

// Field 8 is the end of the tool step. A native child begins at step 101.
// These timestamps are optional and never replace event or usage timestamps.
function optionalTime(raw){
 try{return timeOf(raw)}catch{return null}
}
function childStart(db,name){
 const first=db.prepare('SELECT step_type,metadata FROM steps ORDER BY idx LIMIT 1').get()
 if(first?.step_type!==101||!first.metadata)return null
 const id=db.prepare('SELECT cascade_id FROM trajectory_meta LIMIT 1').get()?.cascade_id
 if(conversationId(id)!==sessionId(name))return null
 return optionalTime(fields(first.metadata,[1])[1])
}
function bindSpawns(requests,children){
 for(const [type,calls] of requests){
  const kids=children?.get(type)
  if(!kids||kids.length!==calls.length)continue
  if(calls.length===1){calls[0].target=kids[0].id;continue}
  // For repeated types require a complete set and unambiguous ordering.
  // Never pick the closest sibling when two launches overlap.
  if(calls.some(c=>!c.end||c.end<c.time)||kids.some(k=>!k.start))continue
  calls.sort((a,b)=>a.end-b.end)
  kids.sort((a,b)=>a.start-b.start)
  if(kids.some((k,i)=>k.start<calls[i].end||k.start-calls[i].end>1000))continue
  for(const [i,k] of kids.entries()){
   if(i&&kids[i-1].start>=calls[i].end)continue
   if(i+1<calls.length&&calls[i+1].end<=k.start)continue
   calls[i].target=k.id
  }
 }
}

function routing(name,raw){
 const target=dispatchTarget(name,raw)
 if(target)return {dispatch:'cli:'+target}
 if((name==='send_message'||name==='invoke_subagent')&&raw instanceof Uint8Array){
  try{
   const args=JSON.parse(Buffer.from(raw).toString('utf8'))
   return name==='send_message'?{recipient:conversationId(args.Recipient)}:{type:agentType(args.TypeName)}
  }catch{ /* Missing routing metadata cannot invalidate billed usage. */ }
 }
 return {}
}

// Query only the individual tool result after routing has identified a
// delegation. Databases without result payloads still provide valid usage.
function returnReader(db){
 let query
 return (idx,metadata,name,time,end)=>{
  if(!end||end<time||end-time>86400000)return
  try{
   if(query===undefined){
    const available=db.prepare("PRAGMA table_info('steps')").all().some(c=>c.name==='step_payload')
    query=available?db.prepare('SELECT step_payload FROM steps WHERE idx=? AND step_type=132 AND metadata=? AND length(step_payload)<=4194304'):null
   }
   const payload=query?.get(idx,metadata)?.step_payload
   if(!payload)return
   const tool=fields(payload,[140])[140]
   const output=tool&&fields(tool,[2])[2]
   if(!output)return
   const result=fields(output,[1,6])
   const status=dispatchOutcome(name,result[1],result[6])
   if(status)return [end,status]
  }catch{ /* Optional result formats must never invalidate a billed turn. */ }
 }
}

function parse(db,filename,{parents,children}){
 const models=stepModels(db)
 const meta=db.prepare('SELECT cascade_id FROM trajectory_meta LIMIT 2').all()
 if(meta.length!==1||String(meta[0].cascade_id).toLowerCase()+'.db'!==filename)bad()
 const id=sessionId(filename)
 const s=newSession(family,id,family,parents.get(id))
 const readReturn=returnReader(db)
 const requests=new Map()
 const turns=new Map(),seenCalls=new Set()
 let current=null
 // The database index orders the response and its tools even if the host
 // clock moved backwards. A roll-up step (23) is an independent response.
 const stmt=db.prepare('SELECT idx,step_type,metadata FROM steps ORDER BY idx')
 for(const {idx,step_type:type,metadata} of stmt.iterate()){
  if(type!==132)current=null
  if(!metadata?.length)continue
  const m=fields(metadata,[1,4,8,9,35])
  if(!m[1])continue
  const time=timeOf(m[1]),fallback=idOf(m[35])||'step:'+idx
  if(type===14&&!s.rows.length)addTurn(s,{id:'start',time})
  if(type===15||m[9]){
   const {key,usage}=m[9]?sample(m[9]):{key:'',usage:null}
   const id=key||fallback
   const turn=turns.get(id)||{id,time,calls:[],usage:null}
   if(usage&&turn.usage&&JSON.stringify(turn.usage)!==JSON.stringify(usage))bad()
   if(usage)turn.usage=usage
   const model=models.get(idx)
   if(model)turn.model=turn.model===undefined||turn.model===model?model:''
   turns.set(id,turn)
   if(type===15)current=turn
  }
  if(type!==132||!m[4])continue
  const tool=fields(m[4],[1,2,3]),id=idOf(tool[1])||fallback
  if(seenCalls.has(id))continue
  seenCalls.add(id)
  const name=tool[2]?.length<=64?Buffer.from(tool[2]).toString('utf8'):''
  const [canonical,purpose]=tools.get(name)||['tool','Other']
  if(!current){
   current={id:'orphan:'+id,time,calls:[],usage:null}
   turns.set(current.id,current)
  }
  const call={id,name:canonical,purpose,time,...routing(name,tool[3])}
  if(call.dispatch)call.outcome=readReturn(idx,metadata,name,time,optionalTime(m[8]))
  if(call.type){
   call.end=optionalTime(m[8])
   if(!requests.has(call.type))requests.set(call.type,[])
   requests.get(call.type).push(call)
  }
  current.calls.push(call)
 }
 bindSpawns(requests,children.get(s.id))
 for(const turn of turns.values()){
  addTurn(s,turn)
  if(!turn.calls.length)continue
  const start=s.rows.length-turn.calls.length
  for(const [i,call] of turn.calls.entries()){
   const r=s.rows[start+i]
   r[4]=call.name
   r[6]=call.purpose
   // Enrich the original row after grouping. Never replay a call, split its
   // request or copy the recipient's usage onto the sender.
   if(call.dispatch){
    r[2]='dispatch'
    r[3]=call.dispatch
    r[6]='Collaboration'
    if(call.outcome){
     r[10]??=null
     r[11]=call.outcome
    }
   }else if(call.name==='spawn_agent'){
    r[2]='spawn'
    if(call.target)r[3]=call.target
   }else if(call.name==='send_message'){
    r[2]='message'
    const to=call.recipient
    if(to&&(s.parent===to||parents.get(to)===s.id))r[3]=to
   }
  }
 }
 return s
}
async function load(entry,read){
 const {DatabaseSync}=await import('node:sqlite')
 const {path,live,busy,stamp,name}=entry
 if(busy||live&&!(await info(path+'-shm'))?.isFile())bad()
 const db=new DatabaseSync(live?path:pathToFileURL(path).href+'?immutable=1',
  {readOnly:true,allowExtension:false})
 let result
 try{
  db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=200; BEGIN')
  result=read(db,name)
 }finally{db.close()}
 if((await revision(path))?.stamp!==stamp)bad()
 return result
}
export async function* antigravitySessions({home,index,onError}){
 const list=await files(home),summary=await summaryFile(home,list)
 const links=summary?await load(summary,relations):relations()
 const entries=new Map(list.map(e=>[sessionId(e.name),e]))
 for(const entry of list){
  try{
   const groups=links.children.get(sessionId(entry.name))
   const siblings=groups?[...groups.values()].filter(group=>group.length>1).flat():[]
   const stamp=JSON.stringify([entry.stamp,summary?.stamp,...siblings.map(k=>entries.get(k.id)?.stamp)])
   const previous=memory.get(entry.path)
   if(index&&previous?.index===index&&previous.stamp===stamp)continue
   for(const kid of siblings){
    const record=entries.get(kid.id)
    if(record)kid.start=await load(record,childStart)
   }
   const session=await load(entry,(db,name)=>parse(db,name,links))
   if(session.rows.length)yield session
   // Only advance once the caller has durably accepted this session.
   if(index)memory.set(entry.path,{home,index,stamp})
  }catch{
   const e=Object.assign(Error('Antigravity session scan failed'),{code:'ANTIGRAVITY_READ_FAILED'})
   if(!onError)throw e
   onError(e,digest(entry.path))
  }
 }
}
