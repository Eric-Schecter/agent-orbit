// Local DeepSeek Harness journals are concatenated Zstandard frames of JSONL.
import {createHash} from 'node:crypto'
import {constants} from 'node:fs'
import {lstat,open,readdir} from 'node:fs/promises'
import {join,relative,resolve} from 'node:path'
import {portableZstd} from './portable-zstd.mjs'
import {newSession,addTurn} from './extra-turns.mjs'

const family='DeepSeek Harness'
const identity=id=>typeof id==='string'&&id?id+'@'+family:''
const digest=value=>createHash('sha256').update(value).digest('hex')

async function journals(home){
 const base=resolve(process.env.DSH_HOME||join(home,'.dsh'))
 const root=join(base,'sessions'),files=[]
 async function walk(dir,depth){
  const entries=await readdir(dir,{withFileTypes:true})
  for(const entry of entries){
   const path=join(dir,entry.name)
   if(entry.isDirectory()&&depth<2)await walk(path,depth+1)
   if(!entry.isFile()||!/^session(?:\.v\d+)?\.jsonl\.zstd$/.test(entry.name))continue
   const st=await lstat(path,{bigint:true})
   if(st.isFile())files.push({path,stamp:JSON.stringify([relative(root,path),
    String(st.ino),String(st.size),String(st.mtimeNs),String(st.ctimeNs)])})
  }
 }
 try{
  if(!process.env.DSH_HOME&&!(await lstat(home)).isDirectory())return null
  if(!(await lstat(base)).isDirectory()||!(await lstat(root)).isDirectory())return null
 }catch(e){if(e.code==='ENOENT')return null;throw e}
 await walk(root,0)
 return files.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)
}

export async function harnessStamp(home){
 const files=await journals(home)
 return files&&digest(files.map(f=>f.stamp).join('\n'))
}

// Harness reports fresh input, cache writes and cache reads separately.
// Only reads are hits, but all three contribute to total input.
function usage(sample){
 if(!sample)return
 const {inputTokens,outputTokens:output,cacheReadTokens:cached=0,cacheWriteTokens:written=0,
  totalTokens,reasoningTokens:reasoning=0}=sample
 if(![inputTokens,output,cached,written].every(n=>Number.isSafeInteger(n)&&n>=0))return
 const input=inputTokens+cached+written
 return {input,output,cached,reasoning,total:totalTokens??input+output}
}

async function* records(file,size){
 const bytes=file.createReadStream({autoClose:false,start:0,end:size-1})
 const decoder=new TextDecoder()
 let partial=''
 // Native one-shot decoding may return just the first (metadata) frame.
 for await(const chunk of portableZstd(bytes)){
  const lines=(partial+decoder.decode(chunk,{stream:true})).split('\n')
  partial=lines.pop()
  for(const line of lines)if(line.trim())yield JSON.parse(line)
 }
 partial+=decoder.decode()
 if(partial.trim())yield JSON.parse(partial)
}

async function readSession(path){
 const file=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW||0))
 try{
  const stat=await file.stat()
  if(!stat.isFile()||!stat.size)return
  let s,seeded,model,step
  for await(const {type,data={},time,seq,...meta} of records(file,stat.size)){
   if(!s){
    if(type!=='session'||!identity(meta.id))throw Error('Missing session header')
    s=newSession(family,identity(meta.id),meta.cwd,identity(meta.parentSession))
    seeded=meta.isSeeded===true
    addTurn(s,{id:'start',time:meta.createdAt,calls:[]})
    continue
   }
   // Only forked journals carry a copied prefix. Ordinary sessions can also
   // contain end-seed markers after genuine requests and must keep those.
   if(seeded){
    if(type==='session/end-seed')seeded=false
    continue
   }
   if(type==='request/context'||type==='model/selection')model=data.model
   if(type==='subagent/descriptor')model=data.agentModel||model
   if(type==='assistant/message'){
    const id=data.message?.id||'message:'+(seq??[data.turn,data.step].join(':'))
    step={turn:data.turn,step:data.step,id}
    addTurn(s,{id,time,model:data.message?.source?.model||model,calls:[],usage:usage(data.usage)})
   }
   if(type==='tool/call'&&step&&step.turn===data.turn&&step.step===data.step){
    addTurn(s,{id:step.id,time,calls:[{id:data.callId||seq,name:data.name,args:data.arguments,time}]})
   }
  }
  return s
 }finally{await file.close()}
}

export async function* harnessSessions({home,onError}){
 for(const {path} of await journals(home)||[]){
  try{
   const session=await readSession(path)
   if(session)yield session
  }catch{
   const error=Object.assign(new Error('Could not read Harness journal'),{code:'HARNESS_READ_FAILED'})
   if(!onError)throw error
   onError(error,digest(path))
  }
 }
}
