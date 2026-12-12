// Read a fixed byte range of each local session and reuse the dashboard's parsers.
import {createHash,randomUUID} from 'node:crypto'
import {constants,readFileSync} from 'node:fs'
import {lstat,mkdir,open,readFile,readdir,rename,unlink,writeFile} from 'node:fs/promises'
import {basename,dirname,join,relative,sep} from 'node:path'
import {Readable} from 'node:stream'
import vm from 'node:vm'
import {portableZstd} from './portable-zstd.mjs'
export {portableZstd}
import {extraSources} from './extra-sources.mjs'
import {modelLabel,modelVersion} from '../docs/model-ids.mjs'
import * as zlib from 'node:zlib'

const scripts=['codex-worker','adapters'].map(name=>new vm.Script(
 readFileSync(new URL('../docs/'+name+'.js',import.meta.url),'utf8'),{filename:name+'.js'}
))
// The browser starts one worker per family. Keep its mutable matchers isolated
// when a history pass and a live pass are running at the same time.
function makeParser(family){
 const ctx=vm.createContext({onmessage:null,modelLabel,TextDecoder,Uint8Array,setTimeout})
 for(const script of scripts)script.runInContext(ctx)
 ctx.header=vm.runInContext('family='+JSON.stringify(family)+'; codexHeader',ctx)
 return ctx
}
const parsers={Codex:makeParser('Codex'),Claude:makeParser('Claude'),Gemini:makeParser('Gemini')}
const hash=value=>createHash('sha256').update(value).digest('hex')
const confirmed=new Map()

function codexRecord(s,e){
 if(!e?.payload)return
 if(e.type==='session_meta'){
  // A fork can include its parent's session metadata and tool calls.
  if(s.hasMeta)return
  s.hasMeta=true
  s.historyEnd=e.payload.subagent_history_start_ordinal
 }else if(e.ordinal<s.historyEnd)return
 parsers.Codex.record(s,e)
}

// File.stream() and File.text() would invalidate a snapshot if a live file grows.
// Use one descriptor and explicit positions, without holding it over a network call.
function snapshot(fd,stat,name){
 const size=stat.size
 async function bytes(start,end){
  const buf=Buffer.alloc(end-start)
  let offset=0
  while(offset<buf.length){
   const {bytesRead}=await fd.read(buf,offset,buf.length-offset,start+offset)
   if(!bytesRead)throw new Error('Source truncated during read')
   offset+=bytesRead
  }
  return buf
 }
 function slice(start=0,end=size){
  return {
   async *stream(){
    while(start<end){
     const next=Math.min(start+512*1024,end)
     yield await bytes(start,next)
     start=next
    }
   },
   async arrayBuffer(){return (await bytes(start,end)).buffer}
  }
 }
 return {name,size,lastModified:stat.mtimeMs,slice,text:async()=>(await bytes(0,size)).toString('utf8')}
}

// On Windows, Node can report different dev values for lstat(path) and
// fstat(handle) of the same file. Cache keys already include the source path.
const stamp=st=>[process.platform==='win32'?0:st.dev,st.ino,st.size,st.mtimeMs,st.ctimeMs].join(':')
async function loadState(file){
 try{
  const s=JSON.parse(await readFile(file,'utf8'))
  if(s.requests)s.requests=new Map(s.requests)
  return s
 }catch(e){
  if(e.code!=='ENOENT'&&!(e instanceof SyntaxError))throw e
  return null
 }
}
async function changed(entry){
 const {family,path,archive,cache,stat}=entry
 const parser=parsers[family]
 if(confirmed.get(cache)===stamp(stat))return
 let s=await loadState(cache)
 if(s?.stamp===stamp(stat)){
  confirmed.set(cache,s.stamp)
  return
 }
 const fd=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW||0))
 try{
  const now=await fd.stat()
  if(!now.isFile())return
  const file=snapshot(fd,now,basename(path))
  // Leave unchanged historical files alone. Re-read an old active file once
  // on its next change so a mid-turn append has its original model context.
  const append=s?.modelVersion===modelVersion&&!archive&&now.ino===s.ino&&now.size>s.size&&await parser.marker(file,s.size)===s.marker
  if(!append){
   const stem=file.name.replace(/\.jsonl?(\.zst)?$/,'')
   const id=family==='Codex'?stem.slice(-36):stem+'@'+family
   const project=family==='Gemini'&&basename(dirname(path))==='chats'?basename(dirname(dirname(path))):family
   s={family,id,project,parent:'',role:'',rows:[],pending:[],offset:0,modelVersion}
  }
  if(family==='Codex'){
   let stream=file.slice(s.offset).stream()
   if(archive&&zlib.createZstdDecompress){
    const input=Readable.from(stream,{objectMode:false})
    stream=input.compose(zlib.createZstdDecompress({chunkSize:256*1024}))
   }else if(archive)stream=portableZstd(stream)
   await parser.readLines(file,s,codexRecord,parser.header,stream)
   s.size=now.size
   s.marker=await parser.marker(file,now.size)
  }else await parser.scan(file,s)
  s.ino=now.ino
  s.stamp=stamp(now)
  return s
 }finally{await fd.close()}
}

async function checkpoint(path,body,stamp){
 const temp=path+'.'+randomUUID()
 try{
  await writeFile(temp,body,{mode:0o600,flag:'wx'})
  await rename(temp,path)
  confirmed.set(path,stamp)
 }catch(error){
  await unlink(temp).catch(()=>{})
  throw error
 }
}

const roots=[
 ['Codex','.codex/sessions'],['Codex','.codex/archived_sessions'],
 ['Claude','.claude/projects'],['Gemini','.gemini/tmp']
]
async function walk(dir,family,archives,out,report,depth=0){
 const parser=parsers[family]
 let children
 try{
  if(!depth&&!(await lstat(dir)).isDirectory())return
  children=await readdir(dir,{withFileTypes:true})
 }catch(e){
  if(e.code!=='ENOENT')report(e,hash(dir))
  return
 }
 for(const child of children){
  const path=join(dir,child.name)
  if(child.isDirectory()){
   if(parser.visit(child.name,depth))await walk(path,family,archives,out,report,depth+1)
  }else if(child.isFile()&&parser.matches(child.name)){
   const archive=child.name.endsWith('.zst')
   if(archive?archives!==false:archives!=='only')out.push({path,family,archive})
  }
 }
}

/**
 * Perform one pass. A consumer acknowledges each full event snapshot by advancing
 * the iterator. A stopped consumer gets the unacknowledged file on the next pass.
 */
export async function* readSources({home,cacheDir,archives=true,onError,onCheckpoint}){
 const report=(error,key)=>{
  const code=error.code||'READ_FAILED'
  const safe=Object.assign(new Error('Session scan failed ('+code+')'),{code})
  if(!onError)throw safe
  onError(safe,key)
 }
 const index=join(cacheDir,'sources-v1')
 await mkdir(index,{recursive:true,mode:0o700})
 const files=[]
 for(const [family,root] of roots){
  if(archives==='only'&&family!=='Codex')continue
  await walk(join(home,root),family,archives,files,report)
 }
 for(let i=0;i<files.length;i+=24)await Promise.all(files.slice(i,i+24).map(async entry=>{
  entry.key=hash(relative(home,entry.path).split(sep).join('/'))
  entry.cache=join(index,entry.key)
  try{entry.stat=await lstat(entry.path)}catch(e){if(e.code!=='ENOENT')report(e,entry.key)}
 }))
 files.sort((a,b)=>a.archive-b.archive||(b.stat?.mtimeMs||0)-(a.stat?.mtimeMs||0))
 for(const entry of files){
  if(!entry.stat?.isFile())continue
  const state=await changed(entry).catch(e=>report(e,entry.key))
  if(!state)continue
  const body=JSON.stringify({...state,requests:state.requests?[...state.requests]:undefined})
  const {family,id,role,parent,project,rows}=state
  yield {key:entry.key,family,id,role,parent,project,rows}
  await checkpoint(entry.cache,body,state.stamp)
  onCheckpoint?.(entry.key)
 }
 if(archives!=='only'){
  for await(const session of extraSources({home,index,report})){
   const {key,stamp,...data}=session
   const file=join(index,key)
   if(confirmed.get(file)===stamp)continue
   const previous=await loadState(file)
   if(previous?.stamp!==stamp){
    yield {key,...data}
    await checkpoint(file,JSON.stringify({...data,stamp}),stamp)
    onCheckpoint?.(key)
   }else confirmed.set(file,stamp)
  }
 }
}
