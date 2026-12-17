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
for(const [share,label] of [
 [0,'0'],[.000001,'<0.01'],[.0001,'0.01'],[.003456,'0.35'],[.35,'35'],[.999999,'>99.99'],[1,'100']
])assert.equal(api.shareLabel({value:20,share}),label+'% by subagents')
assert.equal(api.shareLabel({value:null,share:null}),'No usage data')
assert.equal(api.shareLabel({value:0,share:null}),'No activity')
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
assert.deepEqual(text,['9K','Tokens','Branch','5 sessions'])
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
// Keep model data for details without adding a third line to the graph.
const namedHub={...hub,sessions:[lead],...summary([a,missing])}
const namedLead={...lead,hub:namedHub,...summary([b])}
const focusedGroup={...namedLead,measure:lead.branchMeasure,usage:{members:5,total:lead.usage.own}}
const outsideChild={...namedLead,lead:false,outsideParent:true,depth:0}
outsideChild.mark=api.subagentMark(outsideChild)
assert.equal(outsideChild.mark,'Scripts')
for(const [focus,expected] of [
 [null,['9K','Tokens','Codex','1 session']],
 [namedLead,['6K','Tokens','#1 · Scripts · Edit','Lead session']],
 [outsideChild,['6K','Tokens','#1 · Scripts · Edit','Subagent']],
 [focusedGroup,['9K','Tokens','#1 · Scripts · Edit','5 sessions']]
]){
 text.length=0
 const offsets=[]
 api.drawMeasure(paint,namedHub,focus,'tokens',(s,x,y)=>{
  text.push(s)
  offsets.push(y-hub.y-hub.r)
 })
 assert.deepEqual(text,expected)
 assert.deepEqual(offsets,[20,37])
}
// A child promoted to the center of a filtered branch keeps the branch readout.
text.length=0
api.drawMeasure(paint,{...outsideChild,lead:true},null,'tokens',s=>text.push(s))
assert.deepEqual(text,['9K','Tokens','Branch','5 sessions'])
// A zero share still shows the session count. A target with no known session stays explicit.
for(const [node,sub] of [
 [{...namedHub,measure:{value:50,share:0}},'1 session'],
 [{...hub,measure:{value:null,share:null}},'Delegation target']
]){
 const labels=[]
 api.drawMeasure(paint,node,null,'tokens',s=>labels.push(s))
 assert.deepEqual(labels,['Codex',sub])
}
// Keep the full agent name in its own row in narrow side-by-side tiles.
const compactLabels=[]
api.drawMeasure(paint,{...namedHub,id:'CodeBuddy',labelWidth:89},null,'tokens',
 (s,x,y,col,font,width)=>compactLabels.push([s,width]))
assert.deepEqual(compactLabels,[['CodeBuddy',89],['1 session',89]])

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

// Activity marks use only the sender's visible tool calls. Nested work,
// incoming delegation and a future call must never suggest a role.
const tree=new Map(['main','helper','nested'].map((id,i)=>[id,{
 id,family:'Codex',parentId:['','main','helper'][i],hub,role:i?'opaque-id':''
}]))
api.linkSessions(tree)
const events=[
 [1,'main','spawn','helper','tool',[],'Collaboration'],
 [2,'helper','message','main','tool',[],'Collaboration'],
 [3,'helper','tool','','tool',[],'Search'],
 [4,'nested','tool','','tool',[],'Verify'],
 [5,'nested','tool','','tool',[],'Verify'],
 [6,'helper','tool','','tool',[],'Edit'],
 [7,'helper','tool','','tool',[],'Edit']
]
function markAt(id,limit){
 const n=tree.get(id)
 n.lastKind=events.slice(0,limit).findLast(row=>row[1]===id)?.[2]
 n.usage=api.branchMetrics(tree,events,limit).get(id)
 return n.mark=api.subagentMark(n)
}
assert.equal(markAt('main',7),null)
assert.equal(api.subagentSummary(tree.get('main')),'')
const summaryAt=limit=>{
 markAt('helper',limit)
 return api.subagentSummary(tree.get('helper'))
}
assert.match(summaryAt(1),/^Type  Unknown\nPurpose  No activity/)
assert.match(summaryAt(2),/^Type  Messenger · Inferred\nPurpose  Exchanges messages/)
assert.match(summaryAt(5),/^Type  Search assistant · Inferred\nPurpose  Finds files or matching text\.\n$/)
assert.match(summaryAt(7),/^Type  Editor · Inferred\nPurpose  Changes files and finds files or matching text\./)
assert.doesNotMatch(summaryAt(3),/opaque-id|Verifier|Editor|Changes|checks/)
assert.equal(markAt('helper',1),'Agent')
assert.equal(markAt('helper',2),'Collaboration')
assert.equal(markAt('helper',5),'Search')
assert.equal(markAt('nested',5),'Verify')
assert.equal(markAt('helper',6),'Edit') // same tie-break as the ranked title
assert.equal(markAt('helper',7),'Edit')
assert.equal(markAt('helper',3),'Search')
const helper=tree.get('helper')
const paths=[],dots=[]
api.Path2D=class {constructor(path){this.path=path}}
const brush={...paint,stroke(path){if(path)paths.push(path)},arc(...args){dots.push(args)}}
Object.assign(helper,{x:0,y:0,r:3,opacity:1,measure:{value:42}})
state.zoom=1
api.drawMeasure(brush,helper,null,'events')
assert.equal(paths.length,1)
assert.equal(dots.length,0)
assert.match(paths[0].path,/A6 6/) // small search symbol
api.magnifyActivity(brush,helper)
assert.equal(paths.length,2)
assert.notEqual(paths[0],paths[1])
assert.equal(helper.r,3)
state.zoom=3
api.drawMeasure(brush,helper,null,'events')
assert.equal(paths[2],paths[1]) // hover and zoom reuse the full path
helper.r=10
text.length=0
api.drawMeasure(brush,helper,null,'events')
assert.deepEqual(text,['42'])
assert.equal(paths[3],paths[1])

// No category may collapse to a common dot in an unzoomed dense orbit.
state.zoom=1
const keys=vm.runInNewContext('Object.keys(activityShapes)',api)
for(const key of keys){
 const own={events:1,tools:1,purposes:new Map([[key,1]])}
 const description=api.subagentSummary({mark:key,usage:{own}})
 assert.match(description,/^Type  .+\nPurpose  .+\.\n$/)
 assert.equal(description.includes('Inferred'),!['Other','Agent'].includes(key))
}
const delegated={mark:'Agent',lastKind:'spawn',usage:{own:{events:1,tools:0,purposes:new Map()}}}
assert.match(api.subagentSummary(delegated),/Delegator · Inferred/)
const hidden={mark:'Other',role:'private-alias',usage:{own:{events:1,tools:1,purposes:new Map([['raw-tool',1]])}}}
assert.doesNotMatch(api.subagentSummary(hidden),/raw-tool|private-alias|Inferred/)
const partialTools={events:5,tools:5,purposes:new Map([['Other',3],['Edit',2]])}
assert.match(api.subagentSummary({mark:'Other',usage:{own:partialTools}}),/^Type  Unknown\nPurpose  Changes files\. Other activity is unclassified\./)
paths.length=dots.length=0
for(const key of keys)api.paintActivity(brush,key,0,0,4.5)
assert.equal(dots.length,0)
assert.equal(paths.length,keys.length)
assert(paths.every(p=>p.path.startsWith('M')))
assert.equal(new Set(paths.map(p=>p.path)).size,keys.length)
api.paintActivity(brush,keys[0],0,0,5.5)
assert.equal(paths.at(-1),paths[0])
