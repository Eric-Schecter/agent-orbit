import assert from 'node:assert/strict'
import {mkdtempDisposable} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {gzipSync} from 'node:zlib'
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
// Use local Firestore with the template identities set to viewer@example.invalid
// and FRIENDLY_DEVICE. Emulator 1.22 needs -Duser.language=en -Duser.country=US
// on systems whose default locale has no translated validation messages.
if(process.env.ORBIT_EMULATOR==='1'){
 const project='demo-orbit'
 const port=Number(process.env.ORBIT_EMULATOR_PORT||8787)
 const url='http://127.0.0.1:'+port+'/v1/projects/'+project+'/databases/(default)/documents'
 const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url')
 const jwt=(user,provider,email,verified=true)=>{
  const now=Math.floor(Date.now()/1000)
  return [enc({alg:'none',typ:'JWT'}),enc({aud:project,sub:user,user_id:user,iat:now,exp:now+3600,auth_time:now,
    iss:'https://securetoken.google.com/'+project,email,email_verified:verified,firebase:{sign_in_provider:provider,identities:{}}}),''].join('.')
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
 const unverified=jwt('reader','google.com','viewer@example.invalid',false)
 const wrongProvider=jwt('reader','password','viewer@example.invalid')
 for(const who of [undefined,other,writer,unverified,wrongProvider])assert.ok([401,403].includes(await get(who)))
 for(const who of [owner,other,jwt('NEW_DEVICE','anonymous')])await assert.rejects(write(who,batch),/403/)
 await assert.rejects(write(writer,[{...batch[0],fromMs:-1}]),/403/)
 const call=(method,path,token,body)=>fetch(url+path,{method,headers:{
  'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})
 },body:body&&JSON.stringify(body)})
 const denied=async request=>assert.ok([401,403].includes((await request).status))
 const index={id:'d'.repeat(64),fromMs:0,toMs:0,payload:JSON.stringify({
  type:'devices-v1',deviceId:'e'.repeat(24),devicePlatform:'Mac',sessions:[JSON.parse(batch[0].payload).id]
 })}
 await write(writer,[index])
 const directory=token=>call('POST',':runQuery',token,{structuredQuery:{from:[{collectionId:'orbitBatches'}],
  where:{fieldFilter:{field:{fieldPath:'toMs'},op:'EQUAL',value:{integerValue:'0'}}}}})
 for(const who of [undefined,writer,other,unverified,wrongProvider])await denied(directory(who))
 const privateDocs=await (await directory(owner)).json()
 assert.deepEqual(privateDocs.map(d=>d.document.fields.payload.stringValue),[index.payload])
 const now=Date.now(),cutoff=now-604800000
 const comparison=(op,ms)=>({fieldFilter:{field:{fieldPath:'fromMs'},op,value:{integerValue:String(ms)}}})
 const query=(collectionId,since,token,until)=>{
  const lower=comparison('GREATER_THAN_OR_EQUAL',since)
  const where=until==null?lower:{compositeFilter:{op:'AND',filters:[lower,comparison('LESS_THAN',until)]}}
  return call('POST',':runQuery',token,{structuredQuery:{from:[{collectionId}],where}})
 }
 await denied(query('orbitBatches',cutoff+30000))
 await denied(query('orbitBatches',cutoff+30000,undefined,now))
 await denied(call('GET','/orbitBatches/'+batch[0].id))
 await denied(call('DELETE','/orbitBatches/'+batch[0].id,writer))

 const stranger=jwt('NEW_DEVICE','anonymous')
 const gz=data=>'gz:'+gzipSync(JSON.stringify(data)).toString('base64')
 for(const collection of ['orbitPublicV1','orbitPublicV2']){
  const compact=collection==='orbitPublicV2'
  const payload=compact?gz([JSON.parse(batch[0].payload)]):batch[0].payload
  const path=id=>'/'+collection+'/'+id.repeat(64)
  const put=(token,id,fromMs,toMs,fields={})=>call('PATCH',path(id),token,{fields:{
   fromMs:{integerValue:String(fromMs)},toMs:{integerValue:String(toMs)},payload:{stringValue:payload},...fields
  }})
  for(const who of [undefined,other,owner,stranger,jwt('FRIENDLY_DEVICE','google.com')]){
   await denied(put(who,'a',now-1000,now))
  }
  await denied(put(writer,'a',now-3600001,now))
  await denied(put(writer,'a',now,now+600000))
  await denied(put(writer,'a',cutoff-120000,cutoff-119000))
  await denied(put(writer,'a',now,now,{original:{stringValue:'private'}}))
  await denied(put(writer,'a',now,now,{payload:{stringValue:'gz:'+'a'.repeat(204798)}}))
  await denied(put(writer,'g',now,now))
  if(compact){
   for(const stringValue of ['{}','gz:',batch[0].payload])await denied(put(writer,'a',now,now,{payload:{stringValue}}))
  }
  assert.equal((await put(writer,'a',now-1000,now)).status,200)
  if(compact)assert.equal((await put(writer,'a',now-1000,now,{payload:{stringValue:gz([])}})).status,200)
  assert.equal((await put(writer,'a',now-1000,now+10)).status,200)
  // The 60-second grace applies to upload latency only. A mixed-age batch is
  // immediately unavailable to guests even if they request it by document ID.
  assert.equal((await put(writer,'b',cutoff-5000,cutoff+60000)).status,200)
  assert.equal((await put(writer,'c',cutoff-5000,cutoff-2000)).status,200)
  for(const who of [undefined,other,owner]){
   assert.equal((await call('GET',path('a'),who)).status,200)
   await denied(call('GET',path('b'),who))
   await denied(call('GET',path('c'),who))
   await denied(call('GET','/'+collection,who))
   for(const upper of [undefined,now]){
    await denied(query(collection,cutoff-1,who,upper))
    const response=await query(collection,cutoff+30000,who,upper)
    assert.equal(response.status,200)
    const result=await response.json()
    assert.deepEqual(result.filter(r=>r.document).map(r=>r.document.name.split('/').at(-1)),['a'.repeat(64)])
   }
  }
  for(const who of [undefined,stranger,owner])await denied(call('DELETE',path('c'),who))
  await denied(call('DELETE',path('a'),writer))
  await denied(call('DELETE',path('b'),writer))
  assert.equal((await call('DELETE',path('c'),writer)).status,200)
 }
 console.log('Verified private owner, enrolled writer, V1 and V2 guest queries, expiration and cleanup')
}
