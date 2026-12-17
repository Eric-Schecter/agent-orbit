// Classify a direct request, not its outcome. Never resolve a destination from
// the prompt, process output, a session timestamp or a mention in another tool.
const programs=new Map([
 ['codex',['Codex','exec']],['opencode',['OpenCode','run']],['opencode-cli',['OpenCode','run']],
 ['dsh',['DeepSeek Harness','headless']],['claude',['Claude','--print']],
 ['codebuddy',['CodeBuddy','--print']],['codebuddy-code',['CodeBuddy','--print']],
 ['gemini',['Gemini','--prompt']]
])
const switches=new Set(['--auto','--archived','--skip-git-repo-check','--full-auto','--json',
 '--yolo','--ephemeral','--verbose','--dangerously-bypass-approvals-and-sandbox','--dangerously-skip-permissions'])
const options=new Set(['-m','--model','-s','--sandbox','-C','--cd','-c','--config','--dir','--agent',
 '--variant','--format','--output-format','--permission-mode','--approval-mode','--add-dir',
 '-o','--output-last-message','--output-schema','--color','--profile','-i','--image'])

function directRequest(command){
 if(typeof command!=='string'||command.includes('\0'))return ''
 // Read just the prefix and check for a nonempty task argument. Scan token
 // boundaries once, even for malformed quotes or long runs of escaped spaces.
 let rest=command.trimStart()
 function take(n){rest=rest.slice(n).replace(/^[ \t]+/,'')}
 function word(){
  const quote=rest[0]==='"'||rest[0]==="'"?rest[0]:''
  let i=quote.length
  for(;i<rest.length;i++){
   const ch=rest[i]
   if(quote?ch===quote:/[\s;&|<>()`"']/.test(ch))break
   if(ch==='\\'&&quote!=="'")i++
  }
  if(i>rest.length||quote&&rest[i]!==quote)return ''
  const end=i+quote.length
  if(end<rest.length&&!/[\s;&|<>]/.test(rest[end]))return ''
  const token=rest.slice(quote.length,i)
  take(end)
  return /[^\s\\]/.test(token)?token:''
 }
 if(/^cd[ \t]/i.test(rest)){
  take(2)
  if(/^(?:--|\/d)[ \t]/i.test(rest))take(2)
  if(!word()||!rest.startsWith('&&'))return ''
  take(2)
 }
 if(/^&[ \t]/.test(rest))take(1)
 const exe=word().split(/[\\/]/).at(-1).toLowerCase().replace(/\.(?:exe|cmd|bat|ps1)$/,'')
 const spec=programs.get(exe)
 if(!spec)return ''
 const [family,verb]=spec
 let prompt=false
 if(!verb.startsWith('-')){
  const action=word()
  if(action!==verb&&!(exe==='codex'&&action==='e'))return ''
  prompt=true
 }
 for(let n=0;rest.startsWith('-');n++){
  if(n>=64)return ''
  const flag=/^--?[\w-]+(?=$|[= \t])/.exec(rest)?.[0]
  if(!flag)return ''
  take(flag.length)
  if(switches.has(flag)){
   if(rest.startsWith('='))return ''
   continue
  }
  if(verb.startsWith('-')&&(flag==='-p'||flag===verb)){
   prompt=true
   if(rest.startsWith('='))take(1)
   continue
  }
  if(!options.has(flag))return ''
  if(rest.startsWith('='))take(1)
  if(rest.startsWith('-')||!word())return ''
 }
 if(!prompt||rest.startsWith('#'))return ''
 const task=word()
 if(!task||task.startsWith('-')||/^(?:--help|-h|--version|--dump-config)(?:\s|$)/.test(rest))return ''
 return family
}

const utf8=new TextDecoder('utf-8',{fatal:true})
export function dispatchTarget(name,raw){
 if(name!=='run_command'&&name!=='call_mcp_tool')return ''
 if(!(raw instanceof Uint8Array)||!raw.length||raw.length>4*1024*1024)return ''
 // The short-lived arguments stay local. Only an allowlisted family can
 // leave this function, including when JSON is corrupt or incomplete.
 try{
  const a=JSON.parse(utf8.decode(raw))
  if(name==='call_mcp_tool'){
   const server=a.ServerName??a.serverName??a.server_name
   const tool=a.ToolName??a.toolName??a.tool_name
   return server==='workbuddy'&&tool==='workbuddy_run_task'?'CodeBuddy':''
  }
  return directRequest(a.CommandLine??a.commandLine??a.command_line??a.command??a.cmd)
 }catch{return ''}
}

// Only inspect an already recognized dispatch. A tool end time by itself
// does not establish a reply. Never retain the output or identify a session
// from free-form text inside it.
const exitMarker='Command exited with code '
export function dispatchOutcome(name,response,notice){
 const bytes=raw=>raw instanceof Uint8Array?Buffer.from(raw.buffer,raw.byteOffset,raw.byteLength):null
 const body=bytes(response)
 if(name==='call_mcp_tool'){
  // WorkBuddy can return a login challenge in the diagnostic without a reply.
  // A valid answer may itself mention a /login route.
  if(!body?.some(byte=>byte>32))return bytes(notice)?.includes('/login')?'error':''
  if(body.includes('/login')&&/^(?:please (?:run|use) )?\/login(?:[.\s]|$)/i.test(body.toString('latin1',0,40)))return 'error'
  return 'mcp'
 }
 if(name!=='run_command'||!body)return ''
 // Antigravity puts the terminal status above stdout, sometimes after a few
 // wrapper lines. Reject quoted, conflicting or buried status strings.
 const offset=body.indexOf(exitMarker)
 if(offset<0||offset>1024||(offset&&body[offset-1]!==10)||body.indexOf(exitMarker,offset+1)!==-1)return ''
 const at=offset+exitMarker.length,lf=body.indexOf(10,at)
 const end=lf<0?body.length:lf
 if(end-at>12)return ''
 const match=/^(0|-?[1-9]\d{0,9})\.\r?$/.exec(body.toString('latin1',at,end))
 if(!match)return ''
 return match[1]==='0'?'exit':'error'
}
