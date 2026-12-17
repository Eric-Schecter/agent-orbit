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
// A direct, noninteractive CLI request identifies the intended agent only.
// Do not infer a successful response, or match a session by timestamp.
function cliTarget(cmd){
 const m=/^\s*(?:&\s+)?(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))\s+([\s\S]+)$/.exec(cmd)
 if(!m)return ''
 const exe=leaf(m[1]||m[2]||m[3]).toLowerCase().replace(/\.(exe|cmd|ps1|bat)$/,'')
 const args=m[4].trim()
 if(/(?:^|\s)(?:--help|-h|--version|--dump-config)(?:\s|$)/.test(args))return ''
 if(exe==='codex'&&/^(?:exec|e)\s+(?!-)(?![;&|])\S/.test(args))return 'Codex'
 if(['opencode','opencode-cli'].includes(exe)&&/^run\s+[^;&|\s-]/.test(args))return 'OpenCode'
 if(exe==='dsh'&&/^headless\s+[^;&|\s-]/.test(args))return 'DeepSeek Harness'
 const prompt=exe==='gemini'?/^(?:-p|--prompt)(?:\s+|=)[^;&|\s-]/:/^(?:-p|--print)(?:\s+|=)[^;&|\s-]/
 if(prompt.test(args))return new Map([['gemini','Gemini'],['claude','Claude'],['codebuddy','CodeBuddy']]).get(exe)||''
 return ''
}
function action(s,p,t){
 const raw=String(p.input||''),a=parse(p.arguments)||{}
 let tool=String(p.name||'tool')
 if(tool==='exec')tool=raw.match(/tools\.(\w+)\s*\(/)?.[1]||tool
 const cmd=String(a.cmd||raw.match(/\bcmd\s*:\s*["'`]([^"'`\n]+)/)?.[1]||'').slice(0,4096)
 const cli=tool==='exec_command'&&cliTarget(cmd)
 const kind=cli?'dispatch':({spawn_agent:'spawn',send_message:'message',followup_task:'message',interrupt_agent:'stop',close_agent:'stop'})[tool]||'tool'
 const target=cli?'cli:'+cli:leaf(a.target||a.task_name)
 const purpose=kind!=='tool'||tool==='wait_agent'?'Collaboration':
  rules.find(([,re])=>re.test(tool+' '+cmd+' '))?.[0]||(/exec/.test(tool)?'Scripts':'Other')
 const objects=new Map()
 const paths=[a.path||a.file_path||raw.match(/\bpath\s*:\s*["']([^"'\n]+)/)?.[1]]
 if(tool==='apply_patch')for(const m of raw.matchAll(/\*\*\* (?:Update|Add|Delete) File: ([^\n]+)/g))paths.push(m[1])
 if(!cli&&cmd&&!/[;&|<>\n]/.test(cmd))paths.push(...cmd.split(/\s+/).slice(1))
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
 const row=[t,s.id,kind,kind==='tool'?'':target,tool,[...objects.values()],purpose,detail,null,p.call_id||s.offset]
 if(s.turnModel)row.push(s.turnModel)
 s.rows.push(row)
}
// Only a terminal tool status can close a CLI dispatch. Never search stdout
// for a purported exit code or keep output/terminal IDs in the cache.
function cliExit(p){
 const text=typeof p.output==='string'?p.output:''
 const result=text.startsWith('{')?parse(text):p.output
 for(const part of [p,result]){
  if(part?.session_id!=null||part?.status!=null&&!['completed','failed','exited'].includes(part.status))return
 }
 if(/^(?:Chunk ID: [\w-]+\r?\n)?(?:Wall time: \d+(?:\.\d+)? seconds\r?\n)?Process running\b/.test(text))return
 if(p.exit_code!==undefined&&result?.exit_code!==undefined&&p.exit_code!==result.exit_code)return
 let code=p.exit_code!==undefined?p.exit_code:result?.exit_code
 if(code===undefined){
  const status=/^(?:Chunk ID: [\w-]+\r?\n)?Wall time: \d+(?:\.\d+)? seconds\r?\nProcess exited with code (-?\d+)\r?\n(?:Original token count: \d+\r?\n)?Output:(?:\r?\n|$)/.exec(text)||
   /^Exit code: (-?\d+)\r?\nWall time: \d+(?:\.\d+)? seconds\r?\nOutput:(?:\r?\n|$)/.exec(text)
  if(status)code=Number(status[1])
 }
 if(Number.isSafeInteger(code))return code===0?'exit':'error'
}
function finishDispatch(s,p,t){
 const hits=s.cliPending?.filter(i=>s.rows[i][9]===p.call_id)
 if(!hits?.length)return
 s.cliPending=s.cliPending.filter(i=>s.rows[i][9]!==p.call_id)
 if(hits.length!==1)return
 const i=hits[0],row=s.rows[i]
 if(row[2]!=='dispatch'||!row[3].startsWith('cli:')||t<row[0]||t-row[0]>86400000)return
 const exit=cliExit(p)
 if(!exit)return
 s.rows[i]=row.slice()
 s.rows[i][11]=[t,exit]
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
  s.turnModel=''
 }else if(e.type==='turn_context'){
  s.turnModel=modelLabel(p.model)
 }else if(e.type==='token_usage_record'){
  // Usage identifies this response more precisely than the turn selector.
  // Annotate pending calls only. token_count remains the sole token source.
  const label=modelLabel(p.model)
  if(label&&label!=='Auto'&&(!p.thread_id||p.thread_id===s.id)){
   for(const i of s.pending){
    // A version-only usage record must not erase the turn's named variant.
    if(s.rows[i][10]?.startsWith(label+' '))continue
    s.rows[i]=s.rows[i].slice()
    s.rows[i][10]=label
   }
  }
 }else if(['function_call','custom_tool_call'].includes(p.type)){
  action(s,p,t)
  // Token usage may arrive before tool completion. Persist only row indices.
  if(p.type==='function_call'&&s.rows.at(-1)[2]==='dispatch'&&typeof p.call_id==='string'&&p.call_id)
   (s.cliPending??=[]).push(s.rows.length-1)
 }else if(e.type==='response_item'&&p.type==='function_call_output'){
  finishDispatch(s,p,t)
 }else if(['task_started','task_complete','turn_aborted'].includes(p.type)||e.type==='compacted'){
  s.pending=[]
  delete s.cliPending
  if(e.type!=='compacted')s.turnModel=''
 }
 else if(p.type==='token_count'){
  const total=p.info?.total_token_usage?.total_tokens,u=p.info?.last_token_usage
  if(!Number.isInteger(total)||total===s.last)return
  const prev=s.last,calls=s.pending
  s.last=total;s.pending=[]
  if(!calls.length||!u?.total_tokens||u.input_tokens+u.output_tokens!==u.total_tokens||
     (prev!=null&&total-prev!==u.total_tokens))return
  const usage={total:u.total_tokens,input:u.input_tokens,output:u.output_tokens,cached:u.cached_input_tokens||0,
   reasoning:u.reasoning_output_tokens||0,shared:calls.length,group:s.id+':'+s.offset}
  for(const i of calls){s.rows[i]=s.rows[i].slice();s.rows[i][8]=usage}
 }
}
const decoder=new TextDecoder()
async function marker(file,size){
 const bytes=new Uint8Array(await file.slice(Math.max(0,size-512),size).arrayBuffer())
 let hash=0
 for(const b of bytes)hash=(Math.imul(31,hash)+b)|0
 return hash
}
const codexHeader=/session_meta|turn_context|token_usage_record|_call"|token_count|task_started|task_complete|turn_aborted|compacted/
// File offsets are bytes, including newlines. Keep an incomplete last line for the next read.
// Buffer only matching records. A multi-MB image result should not be joined or decoded.
async function readLines(file,s,consume,header,stream=file.slice(s.offset).stream()){
 let pos=s.offset,parts=[],length=0,skip=false,yielded=Date.now()
 function relevant(bytes){
  if(!header)return true
  const prefix=decoder.decode(bytes.subarray(0,384))
  if(header===codexHeader&&/"type"\s*:\s*"function_call_output"/.test(prefix)){
   if(!s.cliPending?.length)return false
   const call=/"call_id"\s*:\s*"([^"\\]+)"/.exec(prefix)?.[1]
   return !!call&&s.cliPending.some(i=>s.rows[i][9]===call)
  }
  return header.test(prefix)
 }
 for await(const chunk of stream){
  let start=0
  while(start<chunk.length){
   const nl=chunk.indexOf(10,start),end=nl<0?chunk.length:nl
   const part=chunk.subarray(start,end)
   length+=part.length
   if(!skip&&length===part.length&&part.length>=384&&!relevant(part))skip=true
   if(length>8*1024*1024)skip=true
   if(nl<0){
    if(!skip)parts.push(part.slice())
    break
   }
   s.offset=pos+end+1
   if(!skip&&length){
    let line=part
    if(parts.length){
     line=new Uint8Array(length)
     let offset=0
     for(const piece of parts){line.set(piece,offset);offset+=piece.length}
     line.set(part,offset)
    }
    if(relevant(line))consume(s,parse(decoder.decode(line)))
   }
   parts=[];length=0;skip=false;start=end+1
  }
  pos+=chunk.length
  if(Date.now()-yielded>60&&typeof setTimeout==='function'){
   await new Promise(resolve=>setTimeout(resolve,0))
   yielded=Date.now()
  }
 }
}
async function scan(file,s){
 if(file.name.endsWith('.zst')){
  await readLines(file,s,record,codexHeader,zstdStream(file))
 }else if(s.family==='Claude')await scanClaude(file,s)
 else if(s.family==='Gemini')await scanGemini(file,s)
 else await readLines(file,s,record,codexHeader)
 s.marker=await marker(file,file.size)
 s.size=file.size;s.modified=file.lastModified
}
const sessions=new Map(),failures=new Set(),updates=new Map()
let root,db,family,id,archives,observer,timer,scanning=false,pendingScan=false
let count=0,compressed=0,checked=0,lastFlush=0,cacheWarning=false,firstScan=true
let lastArchiveCheck=0,scheduled=false
function request(q){return new Promise((resolve,reject)=>{q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)})}
async function cache(){
 const q=indexedDB.open('orbit-codex-v1',1)
 q.onupgradeneeded=()=>q.result.createObjectStore('files')
 db=await request(q)
}
function fileKey(key){
 // The first single-folder version used unprefixed keys. Reuse its existing index.
 return id==='last'?key:[id,key]
}
function matches(name){
 if(family==='Claude')return /\.jsonl$/i.test(name)
 if(family==='Gemini')return /^session-.*\.jsonl?$/i.test(name)
 return /^rollout-.*\.jsonl(\.zst)?$/.test(name)
}
function visit(name,depth){
 if(family==='Codex')return /^(sessions|archived_sessions|\d{1,4})$/.test(name)
 if(family==='Gemini')return depth===0||name==='chats'
 return depth<2||name==='subagents'
}
async function list(dir,files,prefix='',depth=0){
 for await(const h of dir.values()){
  if(h.kind==='directory'){
   if(visit(h.name,depth))await list(h,files,prefix+h.name+'/',depth+1)
  }else if(matches(h.name))files.push({key:prefix+h.name,h,archive:h.name.endsWith('.zst')})
 }
}
function flush(force=false){
 if(!force&&Date.now()-lastFlush<800)return
 postMessage({updates:[...updates],checked,count,compressed,errors:failures.size,cacheWarning})
 updates.clear();lastFlush=Date.now()
}
async function read({key,h,archive}){
 try{
  const file=await h.getFile()
  let s=sessions.get(key),from=0
  if(!s&&db)s=await request(db.transaction('files').objectStore('files').get(fileKey(key))).catch(()=>null)
  if(s?.modelVersion!==modelVersion)s=null
  const changed=file.size!==s?.size||file.lastModified!==s?.modified
  if(changed){
   const append=s&&!archive&&file.size>s.size&&await marker(file,s.size)===s.marker
   if(!append){
    const parts=key.split('/')
    const project=family==='Gemini'&&parts.at(-2)==='chats'?(parts.at(-3)||root.name):family
    const stem=h.name.replace(/\.jsonl?(\.zst)?$/,'')
    const uid=family==='Codex'?stem.slice(-36):stem+'@'+family
    s={id:uid,family,project,rows:[],pending:[],offset:0,modelVersion}
   }else if(sessions.has(key)){
    // Keep the last good snapshot if the file changes underneath a streaming read.
    // Codex appends can change the usage of pending calls as well as adding rows.
    if(family==='Codex')from=s.pending[0]??s.rows.length
    s={...s,rows:s.rows.slice(),pending:s.pending.slice()}
    if(s.cliPending)s.cliPending=s.cliPending.slice()
    if(s.requests)s.requests=structuredClone(s.requests)
   }
   await scan(file,s)
   // A late terminal status can update a row older than the pending usage.
   if(from){
    const before=sessions.get(key)
    for(const i of before.cliPending||[])if(s.rows[i]!==before.rows[i])from=Math.min(from,i)
   }
   if(db)await request(db.transaction('files','readwrite').objectStore('files').put(s,fileKey(key))).catch(()=>{cacheWarning=true})
  }
  if(changed||!sessions.has(key)){
   const {id,project,parent,role,rows}=s
   if(!from||from<rows.length)updates.set(key,{id,project,parent,role,from,rows:from?rows.slice(from):rows})
   sessions.set(key,s)
  }
  failures.delete(key)
 }catch(e){
  if(e.name==='NotAllowedError')throw e
  failures.add(key)
 }
}
function failed(e){
 clearTimeout(timer)
 observer?.disconnect()
 postMessage({error:e.name==='NotAllowedError'?'Permission needed':'Folder unavailable'})
}
// New events stay responsive while older compressed files are indexed sequentially.
let archiveQueue=[],unpacking=false
async function unpack(){
 if(unpacking)return
 unpacking=true
 try{
  while(archiveQueue.length){
   const entry=archiveQueue.shift()
   await read(entry)
   checked++;flush()
  }
  flush(true)
 }catch(e){failed(e)}
 finally{unpacking=false}
}
async function poll(){
 if(scanning){pendingScan=true;return}
 scanning=true;pendingScan=false;scheduled=false
 try{
  const files=[]
  await list(root,files)
  const plain=files.filter(f=>!f.archive)
  const packed=files.filter(f=>f.archive)
  compressed=packed.length
  count=plain.length+(archives?compressed:0)
  checked=0
  const keys=new Set(files.map(x=>x.key))
  for(const key of sessions.keys())if(!keys.has(key)){
   sessions.delete(key);updates.set(key,null)
  }
  for(const key of failures)if(!keys.has(key))failures.delete(key)
  // Stat in bounded batches so a long-lived, recently resumed session comes first.
  if(firstScan){
   // On a restart the UI may still have events from files removed while access was lost.
   postMessage({manifest:files.filter(f=>archives||!f.archive).map(f=>f.key)})
   firstScan=false
   for(let i=0;i<plain.length;i+=12)await Promise.all(plain.slice(i,i+12).map(async f=>{
    try{f.time=(await f.h.getFile()).lastModified}catch{f.time=0}
   }))
   plain.sort((a,b)=>b.time-a.time)
  }
  for(let i=0;i<plain.length;i+=6){
   const batch=plain.slice(i,i+6)
   await Promise.all(batch.map(read))
   checked+=batch.length
   if(updates.size&&checked<plain.length)flush()
  }
  if(archives&&!unpacking){
   const verify=Date.now()-lastArchiveCheck>60000
   if(verify)lastArchiveCheck=Date.now()
   archiveQueue=packed.filter(f=>verify||!sessions.has(f.key)&&!failures.has(f.key)).sort((a,b)=>b.key.localeCompare(a.key))
   if(archiveQueue.length)unpack()
  }
  if(archives)checked=Math.max(0,count-archiveQueue.length-Number(unpacking))
  flush(true)
  timer=setTimeout(poll,pendingScan?150:observer?30000:2000)
 }catch(e){failed(e)}
 finally{scanning=false}
}
function schedule(){
 if(scheduled)return
 clearTimeout(timer)
 if(scanning)pendingScan=true
 else{scheduled=true;timer=setTimeout(poll,350)}
}
onmessage=async({data})=>{
 if(data.refresh){if(root)schedule();return}
 ;({handle:root,id,family,archives}=data)
 const models=await import('./model-ids.mjs?v=3')
 globalThis.modelLabel=models.modelLabel
 globalThis.modelVersion=models.modelVersion
 if(family!=='Codex')importScripts('./adapters.js?v=2')
 if(archives)importScripts('./zstd.js')
 await cache().catch(()=>{cacheWarning=true})
 if(typeof FileSystemObserver==='function'){
  try{
   observer=new FileSystemObserver(schedule)
   await observer.observe(root,{recursive:true})
  }catch{observer=null}
 }
 poll()
}
