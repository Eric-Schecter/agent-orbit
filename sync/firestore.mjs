import {createHash, randomBytes, randomUUID} from 'node:crypto'
import {mkdir, readFile, rename, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {pack} from './pack.mjs'
import {deviceId,devicePlatform,sourceOf} from './device-id.mjs'

export async function savePrivate(path,value){
 const tmp=path+'.'+randomUUID()
 await writeFile(tmp,JSON.stringify(value),{mode:0o600,flag:'wx'})
 await rename(tmp,path)
}

async function load(path){
 try{return JSON.parse(await readFile(path,'utf8'))}
 catch(e){if(e.code!=='ENOENT')throw e}
}

// Never propagate an HTTP body, credential, request URL or log content to diagnostics.
async function post(url,body,headers={}){
 const r=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(25000),
  headers:{'Content-Type':'application/json',...headers},body:typeof body==='string'?body:JSON.stringify(body)})
 if(!r.ok)throw Object.assign(Error('Firebase HTTP '+r.status),{status:r.status})
 return r.json()
}

export function checkConfig(config){
 if(!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(config.projectId||'')||
    !/^AIza[\w-]{35}$/.test(config.apiKey||'')||config.authDomain!==config.projectId+'.firebaseapp.com')
  throw Error('Configure a Firebase web project first')
}

export async function device(config,dir,enroll=false){
 checkConfig(config)
 await mkdir(dir,{recursive:true,mode:0o700})
 const file=join(dir,'device.json')
 const key=encodeURIComponent(config.apiKey)
 let state=await load(file)
 if(!state&&enroll){
  const r=await post('https://identitytoolkit.googleapis.com/v1/accounts:signUp?key='+key,{returnSecureToken:true})
  if(!r.localId||!r.refreshToken)throw Error('Anonymous sign-in unavailable')
  state={project:config.projectId,uid:r.localId,refresh:r.refreshToken,secret:randomBytes(32).toString('hex')}
  await savePrivate(file,state)
 }
 if(!state||state.project!==config.projectId)throw Error('No enrolled device for this project')
 let idToken,until=0,refreshing
 async function refresh(){
  const data=await post('https://securetoken.googleapis.com/v1/token?key='+key,
   new URLSearchParams({grant_type:'refresh_token',refresh_token:state.refresh}).toString(),
   {'Content-Type':'application/x-www-form-urlencoded'})
  if(data.user_id!==state.uid||!data.id_token)throw Error('Device identity mismatch')
  if(data.refresh_token&&data.refresh_token!==state.refresh){
   state.refresh=data.refresh_token
   await savePrivate(file,state)
  }
  idToken=data.id_token
  until=Date.now()+Number(data.expires_in)*1000-120000
 }
 async function token(){
  if(!idToken||Date.now()>=until){
   refreshing??=refresh().finally(()=>{refreshing=null})
   await refreshing
  }
  return idToken
 }
 return {uid:state.uid,secret:state.secret,token}
}

function collectionWriter(projectId,token,send,collection){
 const database='projects/'+projectId+'/databases/(default)/documents'
 const url='https://firestore.googleapis.com/v1/'+database+':commit'
 const doc=id=>{
  if(!/^[a-f0-9]{64}$/.test(id))throw Error('Invalid document ID')
  return database+'/'+collection+'/'+id
 }
 return async (batches,expired=[])=>{
  if(!batches.length&&!expired.length)return
  if(expired.length&&collection==='orbitBatches')throw Error('Only public copies can expire')
  const writes=batches.map(({id,fromMs,toMs,payload})=>({update:{
   name:doc(id),
   fields:{fromMs:{integerValue:String(fromMs)},toMs:{integerValue:String(toMs)},payload:{stringValue:payload}}
  }}))
  for(const id of expired)writes.push({delete:doc(id)})
  await send(url,{writes},{Authorization:'Bearer '+await token()})
 }
}

export const firestore=(projectId,token,send=post)=>collectionWriter(projectId,token,send,'orbitBatches')
export const publicStore=(projectId,token,send=post)=>collectionWriter(projectId,token,send,'orbitPublicV2')
export const legacyPublicStore=(projectId,token,send=post)=>collectionWriter(projectId,token,send,'orbitPublicV1')

export async function uploadSession(session,{dir,secret,commit}){
 const source=sourceOf(session.key,session)
 const batches=pack(session,secret,deviceId(secret,'private',source),devicePlatform(source))
 if(!batches.length)return 0
 const index=join(dir,'sent-v1')
 await mkdir(index,{recursive:true,mode:0o700})
 const file=join(index,batches[0].id)
 const previous=await load(file)||{}
 const next={},pending=[]
 for(const b of batches){
  next[b.id]=createHash('sha256').update(b.payload).digest('hex')
  if(previous[b.id]===next[b.id])continue
  // Both pre-ID and ID-only receipts remain valid until the data changes.
  if(previous[b.id]){
   const legacy=JSON.parse(b.payload)
   delete legacy.devicePlatform
   if(previous[b.id]===createHash('sha256').update(JSON.stringify(legacy)).digest('hex'))continue
   delete legacy.deviceId
   if(previous[b.id]===createHash('sha256').update(JSON.stringify(legacy)).digest('hex'))continue
  }
  pending.push(b)
 }
 // Remember each acknowledged commit, so a later outage or quota error does not
 // consume more writes by resending the start of a long session on retry.
 for(let i=0;i<pending.length;i+=25){
  const chunk=pending.slice(i,i+25)
  await commit(chunk)
  for(const b of chunk)previous[b.id]=next[b.id]
  await savePrivate(file,previous)
 }
 return pending.length
}
