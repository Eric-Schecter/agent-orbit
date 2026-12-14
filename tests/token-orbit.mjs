import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import vm from 'node:vm'
import {orbitUsage,planOrbit,pieceCapacity,pieceSize,providers} from '../docs/orbit-plan.mjs'

const file=name=>new URL('../docs/'+name,import.meta.url)
const usage={}
vm.runInNewContext(readFileSync(file('usage.js'),'utf8'),usage)
const row=(group,model,total,cached)=>[0,'a','tool','','',[],'','',
 {group,total,input:total-1,output:1,cached},'',model]

test('orbit aggregates visible requests by provider, including late model labels',()=>{
 const rows=[row('a','',91,35),row('a','GPT-6.3 Astra',91,35),row('b','Gemini 4 Neon',30,18),
  row('c','GPT-6.2 Sol',8,3),row('d','DeepSeek V4 Pro',4,1)]
 const report=usage.modelUsage(rows),plan=planOrbit(report)
 const early=orbitUsage(plan,usage.modelUsage(rows,1),true)
 assert.equal(early.total,91)
 assert.equal(early.unattributed,91)
 assert.ok(early.ports.every(p=>!p.label&&!p.value))
 const {ports,total,unattributed}=orbitUsage(plan,report,true)
 assert.equal(total,133)
 assert.equal(unattributed,0)
 assert.deepEqual(ports.filter(p=>p.label).map(p=>p.label),['OpenAI','Google','DeepSeek'])
 assert.deepEqual(ports.map(p=>p.count),[99,30,4,0,0])
 assert.deepEqual(ports[0].models.map(m=>m.name),['GPT-6.3 Astra','GPT-6.2 Sol'])
 const net=orbitUsage(plan,report,false)
 assert.equal(net.total,76)
 assert.deepEqual(net.ports.map(p=>p.value),[61,12,3,0,0])
 rows[0][10]='Gemini 4 Neon'
 const fixed=usage.modelUsage(rows)
 assert.equal(orbitUsage(planOrbit(fixed),fixed,true).unattributed,91)
})

test('each provider has a stable port, and mixed-provider sessions stay ambiguous',()=>{
 const rows=['Claude Opus 5.5 Medium','HY4 Flash','o3 mini','DeepSeek Flash','Gemini 3 Pro',
  'Auto','','Unknown','GPT-4o','o1','o4 mini'].map((name,i)=>row(i,name,100+i,10))
 const report=usage.modelUsage(rows,rows.length,()=>'Codex')
 const plan=planOrbit(report)
 const {ports,total,unattributed}=orbitUsage(plan,report,true)
 assert.deepEqual(ports.map(p=>p.label),['OpenAI','Google','DeepSeek','Anthropic','Tencent'])
 assert.deepEqual(ports.map(p=>p.value),[429,104,103,100,101])
 assert.equal(unattributed,318)
 assert.equal(plan.volume,total)
 assert.equal(total,report.total)
 const net=orbitUsage(plan,report,false)
 assert.equal(net.unattributed,288)
 assert.equal(net.ports.reduce((sum,p)=>sum+p.value,net.unattributed),total-110)
 const earlier=orbitUsage(plan,usage.modelUsage(rows,2),true)
 assert.deepEqual(earlier.ports.map(p=>p.label),['','','','Anthropic','Tencent'])
 const unknown=usage.modelUsage([row('a','Auto',100,50)])
 assert.equal(orbitUsage(planOrbit(unknown),unknown,false).unattributed,50)
})

const from=(family,group,model,total,cached=0)=>{
 const event=row(group,model,total,cached)
 event[1]=family
 return event
}
test('unlabeled calls use the source agent, never a target or the entire unreported group',()=>{
 const rows=[
  from('Codex','a','',100,70),from('Codex','a','',100,70),
  from('Gemini','b','Auto',45,20),from('Claude','c','',30,7),
  from('Antigravity','d','',6,2),from('OpenCode','e','',7,4),
  from('CodeBuddy','f','',8,3),from('DeepSeek Harness','g','',9,2)
 ]
 rows[0][3]='Claude'
 const report=usage.modelUsage(rows,rows.length,id=>id),plan=planOrbit(report)
 const full=orbitUsage(plan,report,true)
 assert.equal(report.requests,7)
 assert.equal(report.identified,0)
 assert.equal(full.total,205)
 assert.equal(full.estimated,175)
 assert.equal(full.unattributed,30)
 assert.deepEqual(full.ports.map(p=>p.value),[100,45,0,30,0])
 assert.equal(full.ports[0].label,'OpenAI')
 assert.equal(full.ports[0].models.length,0)
 assert.equal(full.ports[0].estimates.get('Codex'),100)
 assert.equal(full.ports[1].estimates.get('Gemini'),45)
 const net=orbitUsage(plan,report,false)
 assert.equal(net.total,97)
 assert.equal(net.estimated,78)
 assert.equal(net.unattributed,19)
 assert.deepEqual(net.ports.map(p=>p.value),[30,25,0,23,0])
})

test('only visible evidence from one session can resolve a multi-provider client',()=>{
 const rows=[from('s1','a','',90,80),from('s2','b','DeepSeek Flash',20),
  from('s1','c','Gemini 4 Neon',15),from('s1','d','Gemini 3 Pro',15),
  from('s1','e','Claude Opus 4',40)]
 const report=n=>usage.modelUsage(rows,n,()=>'Antigravity')
 const plan=planOrbit(report(5)),at=n=>orbitUsage(plan,report(n),true)
 assert.equal(at(2).unattributed,90)
 assert.equal(at(4).ports[1].value,120)
 assert.equal(at(4).ports[1].estimates.get('Antigravity session'),90)
 assert.equal(report(4).identified,50)
 assert.equal(at(5).unattributed,90)
 assert.equal(at(5).estimated,0)
 assert.equal(at(5).ports[1].value,30)
 assert.equal(at(4).estimated,90)
})

test('reported labels supersede estimates and conflicts cannot be guessed',()=>{
 const rows=[from('Codex','a','Auto',125),from('Codex','a','DeepSeek Flash',125),
  from('Codex','b','',200),from('Claude','c','',70),from('Gemini','c','',70),
  from('Codex','a','GPT-4o',125)]
 const report=n=>usage.modelUsage(rows,n,id=>id)
 const plan=planOrbit(report(6)),at=n=>orbitUsage(plan,report(n),true)
 assert.equal(at(1).ports[0].estimates.get('Codex'),125)
 assert.equal(at(2).estimated,0)
 assert.equal(at(2).ports[2].value,125)
 assert.equal(at(5).unattributed,270)
 assert.equal(at(6).unattributed,395)
 assert.equal(at(6).total,395)
 assert.equal(at(6).estimated,0)
})

test('sand and pieces use a distinct shared base tint per provider',()=>{
 assert.equal(new Set(providers.map(p=>p.color)).size,providers.length)
 for(const {sand,color} of providers)assert.equal(sand.reduce((v,n)=>v*256+n,0),color)
})

test('a later conflict does not shrink capacity for earlier playback',()=>{
 const rows=[row('shared','Claude Sonnet 4',9e9,500),row('shared','GPT-4o',9e9,500)]
 const report=usage.modelUsage(rows),plan=planOrbit(report)
 const early=orbitUsage(plan,usage.modelUsage(rows,1),true)
 const port=early.ports.find(p=>p.label==='Anthropic')
 assert.ok(port.count>0&&port.count<=pieceCapacity)
 const final=orbitUsage(plan,report,true)
 assert.equal(final.unattributed,early.total)
 assert.ok(final.ports.every(p=>!p.count&&!p.label))
})

test('one scale across the playhead, bounded even with billions of tokens',()=>{
 const empty=usage.modelUsage([])
 assert.equal(orbitUsage(planOrbit(empty),empty,true).total,0)
 for(const n of [1,37,1000,49900,49901,59000,59001,990000,99999999,10000000000]){
  const rows=['GPT-4o','Claude Sonnet 4','DeepSeek Flash','HY4 Flash','Gemini 3 Pro'].map((name,i)=>row(i,name,n,0))
  const full=usage.modelUsage(rows),plan=planOrbit(full)
  for(const cursor of [1,2,3,4,5]){
   const report=usage.modelUsage(rows,cursor)
   const {total,ports}=orbitUsage(plan,report,true)
   assert.equal(total,cursor*n)
   const pieces=ports.reduce((sum,p)=>sum+p.count,0)
   assert(pieces<=pieceCapacity)
   assert(Math.abs(pieces*plan.unit-total)<=plan.unit*cursor*.5)
  }
 }
})

test('small pieces give a dense stream without changing recorded usage',()=>{
 const data=[row('a','GPT-6.3',3700000,3600000),row('b','Gemini 4 Neon',2100000,2000000)]
 const report=usage.modelUsage(data),plan=planOrbit(report)
 const {ports,total}=orbitUsage(plan,report,true)
 assert.equal(plan.unit,4000)
 assert.equal(total,5800000)
 assert.deepEqual(ports.map(p=>p.count),[925,525,0,0,0])
 assert.equal(orbitUsage(plan,report,false).total,200000)
})

test('real Ammo worker restores a seek, handles additions and removes old pieces',async()=>{
 const wasmBinary=readFileSync(file('vendor/three-r180/ammo.wasm'))
 const ammo=createRequire(import.meta.url)('../docs/vendor/three-r180/ammo.js')
 let resolve,reply
 const ready=new Promise(r=>{resolve=r})
 const ctx={self:{},importScripts(){},Ammo:()=>ammo({wasmBinary}),postMessage(msg){
  if(msg.ready||msg.error)resolve(msg)
  else reply=msg
 }}
 vm.runInNewContext(readFileSync(file('orbit-worker.js'),'utf8'),ctx)
 assert.equal((await ready).ready,true)
 const ports=[[-3.15,3.89,-.4],[3.15,3.89,-.4],[0,2.55,-3.15],[-1.7,2.7,-2.8],[1.7,2.7,-2.8]]
 function step(counts,rebuild,dt=0){
  ctx.self.onmessage({data:{counts,pieceSize,ports,dt,angle:0,rebuild,pour:false,version:3}})
  assert.equal(reply.version,3)
  assert.equal(reply.pose.length,reply.sizes.reduce((a,b)=>a+b,0)*7)
  return reply
 }
 const base=[20,10,5]
 const initial=step(base,true)
 assert.deepEqual([...initial.sizes],base)
 const burst=step([24,9,6],false,1/30)
 assert.deepEqual([...burst.sizes],[23,9,6])
 const next=step([24,9,6],false,1/30)
 assert.deepEqual([...next.sizes],[24,9,6])
 assert(next.pose[20*7+1]>3)
 for(let i=0;i<25;i++)step([24,9,6],false,.08)
 assert(reply.pose[20*7+1]<1)
 assert.deepEqual(step(base,true).pose,initial.pose)
 assert.equal(step([0,0,0],true).pose.length,0)
 const dense=[499,499,499]
 const {pose}=step(dense,true)
 for(let i=0;i<pose.length;i+=7){
  const r=Math.hypot(pose[i],pose[i+2])
  assert(r>2.40&&r<4.18)
  assert(pose[i+1]>0&&pose[i+1]<1.5)
 }
 step([0,0,0],true)
 const drops=new Set()
 for(let i=0;i<30;i++)drops.add(step([90,0,0],false,1/30).sizes[0])
 assert(drops.size>=20)
 assert(reply.sizes[0]>=60)
 assert.deepEqual([...step([0,1,2,3,4],true).sizes],[0,1,2,3,4])
 assert.deepEqual([...step([0,0,0,0,8],false,1/30).sizes],[0,0,0,0,7])
 assert.deepEqual([...step([0,0,0],true).sizes],[0,0,0])
})
