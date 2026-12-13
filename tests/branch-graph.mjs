import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

const state={zoom:1,x:0,y:0}
const api={state,intentColors:{},expanded:new Set(['Codex'])}
for(const file of ['session-tree','branch-metrics','branches','branch-graph']){
 vm.runInNewContext(readFileSync(new URL('../docs/'+file+'.js',import.meta.url),'utf8'),api)
}
assert.equal(api.graphMetric('last'),'events')
assert.equal(api.graphMetric('uncached'),'uncached')
assert.equal(api.graphValue({value:null}),'—')
assert.equal(api.graphValue({value:0}),'0')
assert.equal(api.shareLabel({value:20,share:.35}),'35% by subagents')
const arcs=[],text=[]
const paint={
 save(){},restore(){},beginPath(){},stroke(){},lineTo(){},moveTo(){},roundRect(){},fill(){},
 translate(){},scale(){},arc(...args){arcs.push(args)},
 fillText(s){text.push(s)},measureText(s){return {width:s.length*6}}
}
const hub={model:true,id:'Codex',x:185,y:180,r:31,measure:{value:9000,share:.25},sessions:[]}
const lead={hub,lead:true,rank:1,rankPurpose:'Scripts · Edit',rankValue:'6K',x:185,y:180,r:31,
 usage:{members:5,own:{purposes:new Map([['Scripts',4],['Edit',3]])}},
 measure:{value:6000,share:0},branchMeasure:hub.measure}
api.drawMeasure(paint,lead,null,'tokens',s=>text.push(s))
assert.deepEqual(text,['9K','Tokens','Branch · 5 sessions','25% by subagents'])
assert.equal(arcs.length,1)
assert.equal(arcs[0][4]-arcs[0][3],Math.PI/2)
text.length=0
api.drawMeasure(paint,lead,lead,'tokens',s=>text.push(s))
assert.deepEqual(text,['6K','Tokens','#1 · Scripts · Edit','Lead session'])
assert.equal(arcs.length,1)

// Unlabelled events from a different device can arrive between named calls.
const missing=[20,'unknown']
const a=[10,'a'],b=[30,'b'],auto=[40,'a']
a[10]='GPT-6.2 Sol'
b[10]='GPT-6.2 Astra'
auto[10]='Auto'
const summary=rows=>{
 const n={}
 for(const row of rows)api.countModel(n,row)
 return n
}
assert.equal(api.modelCaption(summary([missing])),'')
assert.equal(api.modelCaption(summary([a])),'GPT-6.2 Sol')
assert.equal(api.modelCaption(summary([auto])),'Auto')
const partial=summary([a,missing,b,auto])
assert.equal(api.modelCaption(partial),'Last known · GPT-6.2 Astra')
assert.equal(partial.lastModelAt,30)
assert.deepEqual(Object.fromEntries(partial.modelCounts),{'GPT-6.2 Sol':1,'GPT-6.2 Astra':1,Auto:1})
assert.equal(missing[10],undefined)
text.length=0
api.drawMeasure(paint,{...hub,...summary([a,missing])},null,'tokens',s=>text.push(s))
assert(text.includes('Last known · GPT-6.2 Sol'))
assert(!text.some(s=>s.includes('Astra')))

// A crowded hierarchy should keep callouts outside nodes and reserved UI
// space. Hovering another row should never move a callout that is still shown.
for(const [w,h] of [[365,415],[441,540],[1040,655]]){
 const key=36
 Object.assign(hub,{x:w/2,y:(h+32-key)/2,r:Math.min(w*.085,36),sessions:[]})
 for(let i=0;i<17;i++){
  const n={hub,depth:1,opacity:1,children:[],id:String(i),strength:i<3?1:.3}
  if(i<3)Object.assign(n,{rank:i+1,rankPurpose:'Scripts · Edit',rankValue:'1.75M'})
  hub.sessions.push(n)
  for(let j=0;j<6;j++){
   const child={hub,depth:2,opacity:1,parent:n,children:[],strength:.1}
   hub.sessions.push(child)
   n.children.push(child)
  }
 }
 api.sessionOrbits(hub,w-12,h-68-key)
 const nodes=[hub,...hub.sessions]
 for(const zoom of [1,.8]){
  state.zoom=zoom
  const hits=[],focus=[]
  api.drawRanks(paint,nodes,new Set(),hits,w,h,key)
  assert.equal(hits.length,3)
  const px=x=>(x-w/2)*zoom+w/2,py=y=>(y-h/2)*zoom+h/2
  for(const [i,r] of hits.entries()){
   assert.ok(px(r.x-r.w)>=5&&px(r.x+r.w)<=w-5&&py(r.y-r.h)>=51&&py(r.y+r.h)<=h-key-14)
   for(const n of nodes){
    const dx=Math.max(0,Math.abs(n.x-r.x)-r.w),dy=Math.max(0,Math.abs(n.y-r.y)-r.h)
    assert.ok(dx*dx+dy*dy>n.r*n.r)
   }
   for(const a of hits.slice(0,i))assert.ok(Math.abs(a.x-r.x)>a.w+r.w||Math.abs(a.y-r.y)>a.h+r.h)
  }
  api.drawRanks(paint,nodes,new Set([hub.sessions[7]]),focus,w,h,key)
  assert.deepEqual(focus,[hits[1]])
 }
}

assert.equal(api.modelCaption(summary([a,missing,b])),'GPT-6.2 Astra')
