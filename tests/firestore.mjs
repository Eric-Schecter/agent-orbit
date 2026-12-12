import assert from 'node:assert/strict'
import {mkdtempDisposable} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {firestore,uploadSession} from '../sync/firestore.mjs'
import {pack} from '../sync/pack.mjs'

await using temp=await mkdtempDisposable(join(tmpdir(),'orbit-sync-'))
const secret='fake-secret-'.repeat(4)
const session={family:'Codex',id:'test',project:'secret project',rows:[]}
const row=n=>[n,'test','tool','','read_file',[],'Read','',null,'c'+n]
session.rows=Array.from({length:104},(_,i)=>row(i))
const sent=[]
const options={dir:temp.path,secret,commit:async frames=>sent.push(...frames)}
await assert.rejects(uploadSession(session,{...options,commit:async()=>{throw Error('offline')}}))
assert.equal(await uploadSession(session,options),2)
assert.equal(await uploadSession(session,options),0)
session.rows.push(row(104))
assert.equal(await uploadSession(session,options),1)
assert.equal(sent[1].id,sent[2].id)
assert.equal(JSON.parse(sent[2].payload).rows.length,5)
assert.ok(!JSON.stringify(sent).includes('secret project'))
const long={...session,id:'long',rows:Array.from({length:2501},(_,i)=>row(i))}
const acknowledged=new Set()
await assert.rejects(uploadSession(long,{...options,commit:async frames=>{
 if(acknowledged.size)throw Object.assign(Error('quota'),{status:429})
 for(const b of frames)acknowledged.add(b.id)
}}),{status:429})
assert.equal(acknowledged.size,25)
assert.equal(await uploadSession(long,options),1)
assert.ok(!acknowledged.has(sent.at(-1).id))
assert.equal(await uploadSession(long,options),0)
if(process.env.ORBIT_EMULATOR==='1'){
 const project='demo-orbit'
 const url='http://127.0.0.1:8787/v1/projects/'+project+'/databases/(default)/documents'
 const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url')
 const jwt=(user,provider,email)=>{
  const now=Math.floor(Date.now()/1000)
  return [enc({alg:'none',typ:'JWT'}),enc({aud:project,sub:user,user_id:user,iat:now,exp:now+3600,auth_time:now,
    iss:'https://securetoken.google.com/'+project,email,email_verified:true,firebase:{sign_in_provider:provider,identities:{}}}),''].join('.')
 }
 const owner=jwt('reader','google.com','viewer@example.invalid')
 const other=jwt('reader2','google.com','another@example.invalid')
 const writer=jwt('FRIENDLY_DEVICE','anonymous')
 const write=(token,rows)=>firestore(project,async()=>token,async(_,body,headers)=>{
  const r=await fetch(url+':commit',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body)})
  if(!r.ok)throw Error(String(r.status))
 })(rows)
 const get=async token=>(await fetch(url+'/orbitBatches',{headers:token?{Authorization:'Bearer '+token}:{}})).status
 const batch=pack(session,secret)
 await write(writer,batch)
 await write(writer,batch)
 assert.equal(await get(owner),200)
 for(const who of [undefined,other,writer])assert.ok([401,403].includes(await get(who)))
 for(const who of [owner,other,jwt('NEW_DEVICE','anonymous')])await assert.rejects(write(who,batch),/403/)
 await assert.rejects(write(writer,[{...batch[0],fromMs:-1}]),/403/)
 console.log('Private reader, device write-only, anonymous/foreign denial and schema checks passed')
}
