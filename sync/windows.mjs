import {spawn} from 'node:child_process'
import {relayKey} from './device-id.mjs'
import {mkdir,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {gunzipSync} from 'node:zlib'
import {savePrivate,uploadSession} from './firestore.mjs'
import {restoreModels} from '../docs/model-ids.mjs'

export function windowsHost(args){
 const at=args.indexOf('--windows')
 if(at<0)return
 const host=args[at+1]
 if(!host||!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(host))throw Error('Expected a Windows SSH alias')
 return host
}

export function decodeSource(line){
 if(!line.startsWith('orbit1 ')||line.length>16*1024*1024)throw Error('Unexpected source data')
 const json=gunzipSync(Buffer.from(line.slice(7),'base64'),{maxOutputLength:64*1024*1024})
 const parts=JSON.parse(json.toString('utf8'))
 if(!Array.isArray(parts)||!parts.length)throw Error('Empty source')
 const {family,id,role,parent,project}=parts[0]
 if(!['Codex','Claude','Gemini','OpenCode','CodeBuddy','DeepSeek Harness'].includes(family)||!/^Project [a-f0-9]{8}$/.test(project)||
    !/^[a-f0-9]{24}$/.test(id)||![role,parent].every(s=>s===''||/^[a-f0-9]{24}$/.test(s)))
  throw Error('Invalid source')
 const rows=[]
 for(const part of parts){
  if(part.id!==id||part.family!==family||part.project!==project||part.role!==role||part.parent!==parent||
    !Array.isArray(part.rows)||part.rows.length>100)throw Error('Invalid fragment')
  for(const r of part.rows){
   if(!Array.isArray(r)||r.length!==10||r[1]!==id||!Array.isArray(r[5])||
    r[5].some(o=>!(/^(File-[a-f0-9]{8}(\.[a-z0-9]+)?|Terminal [a-f0-9]{8})$/.test(o.label))))
    throw Error('Invalid source event')
  }
  restoreModels(part)
  rows.push(...part.rows)
 }
 return {family,id,role,parent,project,rows}
}

// Use the same private uploader and rolling public index as the local collector.
// Repacking applies the allowlists again, with the receiver's own aliases.
export async function receiveWindows(host,options,onCheckpoint,once=false){
 windowsHost(['--windows',host])
 const dir=join(options.dir,'sources-v1')
 await mkdir(dir,{recursive:true,mode:0o700})
 const child=spawn('ssh',['-nT','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes',
  '-o','ConnectTimeout=8','-o','ServerAliveInterval=15','-o','ServerAliveCountMax=2',
  host,'node.exe AppData/Local/AgentOrbit/app/sync/windows-source.mjs'+(once?' --once':'')],
  {stdio:['ignore','pipe','ignore']})
 const done=new Promise(resolve=>{
  child.on('error',()=>resolve(-1))
  child.on('close',code=>resolve(code))
 })
 let files=0,events=0,writes=0,errors=0,ready=false
 const lines=createInterface({input:child.stdout,crlfDelay:Infinity})
 try{
  for await(const line of lines){
   if(/^ready \d+$/.test(line)){
    errors+=Number(line.slice(6))
    if(!once&&(!ready||files||errors))console.log(new Date().toISOString(),'windows',{files,events,writes,errors})
    if(!once)files=events=writes=errors=0
    ready=true
    continue
   }
   const s=decodeSource(line)
   const key=relayKey(s)
   const file=join(dir,key)
   const existing=await readFile(file,'utf8').catch(e=>{if(e.code!=='ENOENT')throw e})
   if(existing!==JSON.stringify(s)){
    writes+=await uploadSession({...s,key},options)
    await savePrivate(file,s)
    onCheckpoint?.(key)
   }
   files++
   events+=s.rows.length
  }
  if(await done!==0||!once||!ready)throw Error('Windows source disconnected')
  return {files,events,writes,errors}
 }finally{
  lines.close()
  if(child.exitCode===null)child.kill()
 }
}
