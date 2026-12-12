'use strict'
// Keep command text, prompts and tool results out of the event cache.
const leaf=s=>String(s||'').split(/[\\/]/).filter(Boolean).pop()||''
const parse=s=>{try{return JSON.parse(s)}catch{return null}}
const rules=[
 ['Git',/\bgit\s/],['Verify',/\b(test|pytest|vitest|jest|tsc|lint)\b|--check/],
 ['Build',/\b(build|make|cmake|cargo|clang|gcc|xcodebuild)\b/],
 ['Edit',/apply_patch|write_file|edit_file|\b(mkdir|cp|mv|touch|tee)\s|\bsed -i/],
 ['Images',/view_image|screenshot/],['Media',/imagegen|ffmpeg|image_gen/],
 ['Browser',/browser|playwright|cua_repl/],['Network',/web__|\b(curl|wget)\s/],
 ['Search',/search|\b(rg|grep|find|ls|fd)\s/],['Read',/read_file|\b(cat|head|tail|sed|wc|less)\s/],
 ['Processes',/write_stdin|\b(ps|kill|lsof)\s/],['Scripts',/\b(python3?|node|bash|sh|zsh)\b/],
 ['Progress',/update_plan|request_user_input/]
]
function action(s,p,t){
 const raw=String(p.input||''),a=parse(p.arguments)||{}
 let tool=String(p.name||'tool')
 if(tool==='exec')tool=raw.match(/tools\.(\w+)\s*\(/)?.[1]||tool
 const cmd=String(a.cmd||raw.match(/\bcmd\s*:\s*["'`]([^"'`\n]+)/)?.[1]||'').slice(0,4096)
 const kind=({spawn_agent:'spawn',send_message:'message',followup_task:'message',interrupt_agent:'stop',close_agent:'stop'})[tool]||'tool'
 const target=leaf(a.target||a.task_name)
 const purpose=kind!=='tool'||tool==='wait_agent'?'Collaboration':
  rules.find(([,re])=>re.test(tool+' '+cmd+' '))?.[0]||(/exec/.test(tool)?'Scripts':'Other')
 const objects=new Map()
 const paths=[a.path||a.file_path||raw.match(/\bpath\s*:\s*["']([^"'\n]+)/)?.[1]]
 if(tool==='apply_patch')for(const m of raw.matchAll(/\*\*\* (?:Update|Add|Delete) File: ([^\n]+)/g))paths.push(m[1])
 if(cmd&&!/[;&|<>\n]/.test(cmd))paths.push(...cmd.split(/\s+/).slice(1))
 for(const path of paths){
  const label=leaf(path)
  if(!/^[\w\p{L}][\w\p{L} .@()+-]{0,90}\.\w{1,12}$/u.test(label)||/secret|credential|token|passwd|\.(pem|key|env)$/i.test(label))continue
  let hash=0
  for(const c of String(path))hash=(Math.imul(31,hash)+c.charCodeAt(0))|0
  const key='file:'+s.project+':'+hash
  objects.set(key,{key,label,type:'file'})
 }
 if(!objects.size&&a.session_id&&/^\d+$/.test(a.session_id))
  objects.set('terminal',{key:s.id+':'+a.session_id,label:'Terminal #'+a.session_id,type:'terminal'})
 const detail=purpose==='Scripts'&&cmd.match(/^\s*(python3?|node|bash|sh|zsh)\b/)?.[1]||''
 s.pending.push(s.rows.length)
 s.rows.push([t,s.id,kind,kind==='tool'?'':target,tool,[...objects.values()],purpose,detail,null,p.call_id||s.offset])
}
function record(s,e){
 const p=e?.payload,t=Date.parse(e?.timestamp)
 if(!p||!Number.isFinite(t))return
 if(e.type==='session_meta'){
  const sub=p.source?.subagent?.thread_spawn
  s.id=p.id||p.session_id||s.id
  s.project=leaf(p.cwd)||'Codex'
  s.parent=sub?.parent_thread_id||''
  s.role=leaf(sub?.agent_path)
 }else if(['function_call','custom_tool_call'].includes(p.type))action(s,p,t)
 else if(['task_started','task_complete','turn_aborted'].includes(p.type)||e.type==='compacted')s.pending=[]
 else if(p.type==='token_count'){
  const total=p.info?.total_token_usage?.total_tokens,u=p.info?.last_token_usage
  if(!Number.isInteger(total)||total===s.last)return
  const prev=s.last,calls=s.pending
  s.last=total;s.pending=[]
  if(!calls.length||!u?.total_tokens||u.input_tokens+u.output_tokens!==u.total_tokens||
     (prev!=null&&total-prev!==u.total_tokens))return
  const usage={total:u.total_tokens,input:u.input_tokens,output:u.output_tokens,cached:u.cached_input_tokens||0,
   reasoning:u.reasoning_output_tokens||0,shared:calls.length,group:s.id+':'+s.offset}
  for(const i of calls)s.rows[i][8]=usage
 }
}
const decoder=new TextDecoder()
async function marker(file,size){
 const bytes=new Uint8Array(await file.slice(Math.max(0,size-512),size).arrayBuffer())
 let hash=0
 for(const b of bytes)hash=(Math.imul(31,hash)+b)|0
 return hash
}
async function scan(file,s){
 // Offsets are bytes. Retry an unterminated final line on the next poll.
 let pos=s.offset,tail=new Uint8Array(),skip=false
 for await(const chunk of file.slice(pos).stream()){
  let start=0
  while(start<chunk.length){
   const nl=chunk.indexOf(10,start),end=nl<0?chunk.length:nl
   let line=chunk.subarray(start,end)
   if(!skip&&tail.length){
    const joined=new Uint8Array(tail.length+line.length)
    joined.set(tail);joined.set(line,tail.length);line=joined;tail=new Uint8Array()
   }
   if(nl<0){
    if(line.length>2000000||line.length>400&&!/session_meta|_call"|token_count|task_started|task_complete|turn_aborted|compacted/.test(decoder.decode(line.subarray(0,300))))skip=true
    if(!skip)tail=line.slice()
    break
   }
   s.offset=pos+end+1
   if(!skip&&/session_meta|_call"|token_count|task_started|task_complete|turn_aborted|compacted/.test(decoder.decode(line.subarray(0,300))))
    record(s,parse(decoder.decode(line)))
   skip=false;start=end+1
  }
  pos+=chunk.length
 }
 s.marker=await marker(file,file.size)
 s.size=file.size;s.modified=file.lastModified
}
const sessions=new Map()
let root,db
function request(q){return new Promise((resolve,reject)=>{q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)})}
async function cache(){
 const q=indexedDB.open('orbit-codex-v1',1)
 q.onupgradeneeded=()=>q.result.createObjectStore('files')
 db=await request(q)
}
async function list(dir,out,prefix=''){
 for await(const h of dir.values()){
  if(h.kind==='directory'){
   if(/^(sessions|archived_sessions|\d{1,4})$/.test(h.name))await list(h,out,prefix+h.name+'/')
  }else if(/^rollout-.*\.jsonl$/i.test(h.name))out.push([prefix+h.name,h])
 }
}
async function poll(){
 let errors=0,done=0,updates=[],last=0
 const files=[]
 function flush(){
  postMessage({updates,done,count:files.length,errors});updates=[];last=Date.now()
 }
 try{
  await list(root,files)
  files.sort((a,b)=>b[1].name.localeCompare(a[1].name))
  async function read([key,h]){
   try{
    const file=await h.getFile()
    let s=sessions.get(key)
    if(!s&&db)s=await request(db.transaction('files').objectStore('files').get(key)).catch(()=>null)
    if(!s||file.size<s.size||file.size===s.size&&file.lastModified!==s.modified||
       file.size>s.size&&await marker(file,s.size)!==s.marker)
     s={id:h.name.slice(-42,-6),project:'Codex',rows:[],pending:[],offset:0}
    const changed=file.size!==s.size||file.lastModified!==s.modified
    if(changed){
     // A file can change during a read. Commit the new cursor only on success.
     if(sessions.has(key))s=structuredClone(s)
     await scan(file,s)
     if(db)await request(db.transaction('files','readwrite').objectStore('files').put(s,key)).catch(()=>{})
    }
    if(changed||!sessions.has(key))updates.push([key,s])
    sessions.set(key,s)
   }catch{errors++}
   }
  // Revisit recent sessions while old logs are still being indexed.
  let recent=Date.now()
  for(const entry of files){
   await read(entry)
   done++
   if(Date.now()-recent>2000){
    for(const hot of files.slice(0,Math.min(8,done)))await read(hot)
    recent=Date.now()
   }
   if(Date.now()-last>1000&&done<files.length)flush()
  }
  const keys=new Set(files.map(x=>x[0]))
  for(const key of sessions.keys())if(!keys.has(key)){sessions.delete(key);updates.push([key,null])}
  flush()
 }catch{postMessage({error:'Folder unavailable · Reopen folder'})}
 setTimeout(poll,2000)
}
onmessage=async e=>{
 root=e.data
 await cache().catch(()=>{})
 poll()
}
