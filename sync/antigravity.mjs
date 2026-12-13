// Local Antigravity SQLite sessions. Never query step_payload, user text, tool
// arguments, request traces or generated output. Only the stable step metadata
// carries the authoritative response usage, including separately billed summaries.
import {createHash} from 'node:crypto'
import {lstat,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {modelLabel} from '../docs/model-ids.mjs'
import {newSession,addTurn} from './extra-turns.mjs'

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
export async function antigravityStamp(home){
 const list=await files(home)
 const keep=new Set(list.map(e=>e.path))
 for(const [p,value] of memory)if(value.home===home&&!keep.has(p))memory.delete(p)
 return list.length?digest(JSON.stringify(list.map(o=>[o.name,o.stamp]))):null
}

// Length-delimited fields are views into one row, never UTF-8 decoded except
// for the short built-in tool identifier. Skip unknown protobuf fields.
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
function parse(db,filename){
 const models=stepModels(db)
 const meta=db.prepare('SELECT cascade_id FROM trajectory_meta LIMIT 2').all()
 if(meta.length!==1||String(meta[0].cascade_id).toLowerCase()+'.db'!==filename)bad()
 const s=newSession(family,digest(filename)+'@Antigravity',family)
 const turns=new Map(),seenCalls=new Set()
 let current=null
 // The database index orders the response and its tools even if the host
 // clock moved backwards. A roll-up step (23) is an independent response.
 const stmt=db.prepare('SELECT idx,step_type,metadata FROM steps ORDER BY idx')
 for(const {idx,step_type:type,metadata} of stmt.iterate()){
  if(type!==132)current=null
  if(!metadata?.length)continue
  const m=fields(metadata,[1,4,9,35])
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
  const tool=fields(m[4],[1,2]),id=idOf(tool[1])||fallback
  if(seenCalls.has(id))continue
  seenCalls.add(id)
  const name=tool[2]?.length<=64?Buffer.from(tool[2]).toString('utf8'):''
  const [canonical,purpose]=tools.get(name)||['tool','Other']
  if(!current){
   current={id:'orphan:'+id,time,calls:[],usage:null}
   turns.set(current.id,current)
  }
  current.calls.push({id,name:canonical,purpose,time})
 }
 for(const turn of turns.values()){
  addTurn(s,turn)
  if(!turn.calls.length)continue
  const start=s.rows.length-turn.calls.length
  for(const [i,call] of turn.calls.entries()){
   const r=s.rows[start+i]
   r[4]=call.name
   r[6]=call.purpose
   if(call.name==='spawn_agent')r[2]='spawn'
   if(call.name==='send_message')r[2]='message'
  }
 }
 return s
}
async function load(entry){
 const {DatabaseSync}=await import('node:sqlite')
 const {path,live,busy,stamp,name}=entry
 if(busy||live&&!(await info(path+'-shm'))?.isFile())bad()
 const db=new DatabaseSync(live?path:pathToFileURL(path).href+'?immutable=1',
  {readOnly:true,allowExtension:false})
 let result
 try{
  db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=200; BEGIN')
  result=parse(db,name)
 }finally{db.close()}
 if((await revision(path))?.stamp!==stamp)bad()
 return result
}
export async function* antigravitySessions({home,index,onError}){
 for(const entry of await files(home)){
  try{
   const previous=memory.get(entry.path)
   if(index&&previous?.index===index&&previous.stamp===entry.stamp)continue
   const session=await load(entry)
   if(session.rows.length)yield session
   // Only advance once the caller has durably accepted this session.
   if(index)memory.set(entry.path,{home,index,stamp:entry.stamp})
  }catch{
   const e=Object.assign(Error('Antigravity session scan failed'),{code:'ANTIGRAVITY_READ_FAILED'})
   if(!onError)throw e
   onError(e,digest(entry.path))
  }
 }
}
