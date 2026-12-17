import assert from 'node:assert/strict'
import {test} from 'node:test'
import {gzipSync,gunzipSync} from 'node:zlib'
import {pack} from '../sync/pack.mjs'
import {packPublic,publicWindowMs} from '../sync/public-pack.mjs'
import {hourMs,hourPages} from '../sync/public-pages.mjs'
import {decodeBatch} from '../docs/cloud.mjs'
import {subscribePublic} from '../docs/public-feed.mjs'

const key='private-key'.repeat(4),now=Date.now()-1000
const start=Math.floor(now/hourMs)*hourMs-2*hourMs
const usage={group:'private-group',total:123,input:118,output:5,shared:2}
const session=rows=>({family:'Antigravity',id:'private-id',project:'private-project',rows})
const event=(t,signal)=>[t,'private-id','dispatch','cli:Codex','exec_command',[],
 'Collaboration','',usage,'private-call-'+t,'Gemini 4 Neon',signal]
const decode=b=>decodeBatch({data:()=>b}).rows
const baseline=rows=>session(rows.map(row=>row.slice(0,11)))
const strip=({payload,...rest})=>{
 const {returns,...original}=JSON.parse(payload)
 return {...rest,payload:JSON.stringify(original)}
}

test('a late return updates only the side column of the existing private dispatch',()=>{
 const input=session([event(start),event(start+100),event(start+200)])
 const before=pack(input,key)
 input.rows[1][11]=[start+12345,'exit']
 const after=pack(input,key)
 assert.deepEqual(after.map(strip),before)
 assert.deepEqual(JSON.parse(after[0].payload).returns,[null,[start+12345,'exit'],null])
 assert.ok(JSON.parse(after[0].payload).rows.every(row=>row.length===10))
 assert.equal(decode(before[0])[1][11],undefined)
 const rows=decode(after[0])
 assert.deepEqual(rows[1][11],input.rows[1][11])
 assert.deepEqual(rows.map(row=>row.slice(0,11)),decode(before[0]))
 assert.equal(new Set(rows.map(row=>row[8].group)).size,1)
 assert.deepEqual(pack(input,key),after)
})

test('rejected evidence never drops the original event or leaks an arbitrary field',()=>{
 const bad=[[start-1,'exit'],[start+86400001,'exit'],[start+.1,'exit'],[start,'private'],
  [start,'end','private'],[String(start),'exit'],{time:start,status:'private'},null]
 const rows=bad.map(v=>event(start,v))
 for(const [kind,target] of [['tool','cli:Codex'],['dispatch','cli:Antigravity'],['dispatch','cli:private'],['dispatch','']]){
  const r=event(start,[start,'exit'])
  r[2]=kind;r[3]=target;rows.push(r)
 }
 assert.deepEqual(pack(session(rows),key),pack(baseline(rows),key))
 const [b]=pack(session([event(start)]),key)
 for(const returns of [...bad.map(v=>[v]),[],[[start,'exit'],null],'private']){
  const payload=JSON.stringify({...JSON.parse(b.payload),returns})
  assert.deepEqual(decode({...b,payload}),decode(b))
 }
})

test('guest redaction, expiry, UTC regrouping and sorting keep returns on the right calls',()=>{
 const rows=Array.from({length:215},(_,i)=>{
  const t=start+(i%2)*hourMs+215-i
  return event(t,i%5?[t+300,['exit','mcp','end','error'][i%4]]:null)
 })
 rows.push(event(now-publicWindowMs-1,[now-1,'exit']),event(start+300,[now+1,'exit']))
 const expected=new Map(rows.map(r=>[r[0],r[11]?.[0]<=now?r[11]:undefined]))
 const current=packPublic(session(rows),key,now)
 assert.deepEqual(current.map(strip),packPublic(baseline(rows),key,now))
 let count=0
 for(const hour of [start/hourMs,start/hourMs+1]){
  const fragments=current.filter(b=>Math.floor(b.fromMs/hourMs)===hour)
  const pages=hourPages(hour,fragments,key)
  assert.deepEqual(pages.map(p=>p.id),hourPages(hour,fragments.map(strip),key).map(p=>p.id))
  for(const page of pages){
   const json=gunzipSync(Buffer.from(page.payload.slice(3),'base64')).toString()
   assert.doesNotMatch(json,/private|Gemini 4 Neon|exec_command/)
   for(const part of JSON.parse(json)){
    assert.ok(part.rows.every(r=>r.length===10))
    for(const r of decode({...page,payload:JSON.stringify(part)})){
     assert.deepEqual(r[11],expected.get(r[0]))
     count++
    }
   }
  }
 }
 assert.equal(count,rows.length-1)
})

test('the guest cache accepts valid signals and excludes malformed side columns',async()=>{
 const [b]=packPublic(session([event(start,[start+30,'exit'])]),key,now)
 const part=JSON.parse(b.payload)
 for(const [returns,safe] of [[part.returns,true],[[[start+30,'exit','private']],false],[[],false]]){
  const payload='gz:'+gzipSync(JSON.stringify([{...part,returns}])).toString('base64')
  let connected,saved=false,visible
  const ready=new Promise(resolve=>connected=resolve)
  const api={collection(){},query(){},where(){},onSnapshot(q,o,next){connected(next);return ()=>{}}}
  const cache={load:async()=>null,save:async()=>{saved=true}}
  const close=subscribePublic(api,{},6*hourMs,e=>visible=e.updates[0]?.[1],assert.fail,decodeBatch,cache)
  try{
   const publish=await ready
   await publish({metadata:{fromCache:false},docs:[{id:b.id,data:()=>({...b,payload})}]})
   assert.equal(saved,safe)
   assert.deepEqual(visible.rows[0][11],safe?[start+30,'exit']:undefined)
  }finally{close()}
 }
})
