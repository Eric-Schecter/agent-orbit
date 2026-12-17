import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

// Use the dashboard's real log ingestion, scope handler, replay and graph layout.
const element=()=>({
 hidden:true,dataset:{},style:{setProperty(){}},classList:{toggle(){}},
 clientWidth:800,clientHeight:500,offsetHeight:24,append(){},prepend(){},after(){},
 remove(){},replaceChildren(){},setAttribute(){},addEventListener(){}
})
const elements=new Map()
function get(id){
 if(!elements.has(id))elements.set(id,element())
 return elements.get(id)
}
const ctx=vm.createContext({
 window:element(),document:{getElementById:get,createElement:element,querySelector:get},
 URLSearchParams,location:{protocol:'file:'},Path2D:class{},ResizeObserver:class{observe(){}},
 requestAnimationFrame(){},mountSources(){},renderModelUsage(){}
})
const run=code=>vm.runInContext(code,ctx)
const read=file=>readFileSync(new URL('../docs/'+file,import.meta.url),'utf8')
run(read('index.html').match(/const flowColors=[\s\S]*?(?=function clearLegacyRoute)/)[0])
for(const file of ['session-tree','branch-metrics','usage','devices','branches','branch-graph','cross-activity','network'])
 run(read(file+'.js'))
ctx.timeline=()=>{}
get('modelsPage').hidden=false // Advance the real playback cursor without a canvas.
get('branchMetric').value='tokens'
run('state.window=0')
const scope=get('activityScope')
// Exercise both renderers and the real pointer handler, including pan/zoom.
const graph=get('graph'),rings=[]
ctx.devicePixelRatio=2
const paint={
 setTransform(){},clearRect(){},fillRect(){},save(){},restore(){},translate(){},scale(){},rotate(){},
 beginPath(){},closePath(){},moveTo(){},lineTo(){},quadraticCurveTo(){},bezierCurveTo(){},
 fill(){},stroke(){},fillText(){},roundRect(){},ellipse(){},setLineDash(){},
 createRadialGradient(){return {addColorStop(){}}},measureText(s){return {width:String(s).length*6}},
 arc(x,y,r){rings.push([x,y,r])}
}
graph.getContext=()=>paint
function hoverArrow(kind,zoom=1){
 const before=run('state.time')
 if(zoom!==1)run('Object.assign(state,{zoom:'+zoom+',x:12,y:-9})')
 ctx.draw()
 const arrow=run('arrows.find(a=>a.kind==="'+kind+'")')
 assert.ok(arrow)
 const [x,y]=arrow.head
 const pointer={offsetX:(x-400)*zoom+400+run('state.x'),offsetY:(y-250)*zoom+250+run('state.y')}
 graph.onpointermove(pointer)
 assert.equal(run('hovered.kind'),kind)
 assert.equal(run('tip.hidden'),true)
 assert.equal(ctx.arrowAt(...arrow.path(.28),false)?.kind,kind)
 const cover={node:{x,y,r:4}}
 run('hits').push(cover)
 assert.equal(ctx.hit(pointer),cover)
 run('hits').pop()
 ctx.arrange() // Hover must survive a live layout rebuild without swapping direction.
 ctx.draw()
 rings.length=0
 ctx.highlightArrow(paint)
 assert.deepEqual(rings,[arrow.from,arrow.to].map(n=>[n.x,n.y,n.r+4/zoom]))
 graph.onpointerleave()
 rings.length=0
 ctx.highlightArrow(paint)
 assert.equal(rings.length,0)
 assert.equal(run('state.time'),before)
 if(zoom!==1)ctx.resetMap()
}
function choose(value){scope.value=value;scope.onchange({target:scope})}
const ids=()=>run('rows.map(r=>r[9]).join()')
const t=Date.UTC(2026,0,1,12),folder={id:'local'},family='DeepSeek Harness'
const usage=(group,total,shared=1)=>({group,total,input:total-1,output:1,cached:0,reasoning:0,shared})
function event(s,id,offset,kind,u,dest=''){
 return [t+offset,s,kind,dest,'tool',[],kind==='tool'?'Read':'Collaboration','',u,id]
}
const target={id:'worker',family,project:'demo',rows:[
 event('worker','read',1000,'tool',usage('pair',30,2)),
 event('worker','read2',31000,'tool',usage('pair',30,2)),
 event('worker','reply',35000,'reply',usage('answer',5))
]}
ctx.onLogs(folder,[
 ['caller',{id:'caller',family:'Antigravity',project:'demo',rows:[
  event('caller','send',0,'dispatch',usage('request',10),'cli:'+family)]}],
 ['unrelated',{id:'other',family,project:'demo',rows:[
  event('other','before',-3600000,'tool',usage('before',40)),
  event('other','after',3600000,'tool',usage('after',50))]}]
])
choose('cross')
assert.equal(ids(),'send')
ctx.onLogs(folder,[['worker',target]]) // A late session changes evidence for an existing dispatch.
ctx.onLogs(folder,[['worker',target]])
assert.equal(ids(),'send,read,read2,reply')
assert.ok(run('rows.every(r=>all.includes(r))'))
get('history').onclick()
ctx.seekTimeline(0,false);ctx.frame(1)
assert.equal(run('cursor'),1)
assert.equal(run('modelUsage(rows,cursor).total'),10)
ctx.seekTimeline(1,false);ctx.frame(2)
assert.equal(run('cursor'),4)
assert.equal(run('state.time'),t+35000)
const bins=run('timelineBins(rows,start,end,5,cursor)')
assert.equal(bins.reduce((sum,b)=>sum+b.count,0),4)
assert.equal(bins.reduce((sum,b)=>sum+b.total,0),45)
assert.equal(run('modelUsage(rows,cursor).total'),45)
ctx.changeView(false)
ctx.arrange()
assert.match(run('statsFor("Antigravity")'),/DeepSeek Harness × 1/)
assert.equal(run('layout.filter(n=>n.model).reduce((sum,n)=>sum+n.measure.value,0)'),45)
assert.equal(run('layout.find(n=>n.id==="worker").usage.own.tokens'),35)
assert.equal(run('layout.find(n=>n.id==="worker").parent'),null)
choose('messages')
assert.equal(ids(),'')
choose('')
assert.equal(ids(),'before,send,read,read2,reply,after')
assert.equal(run('modelUsage(rows).total'),135)

// A click previews only the follow-ups already visible at selection time.
choose('cross')
run('seek(rows[0][0]); preview=feedPreview(rows[0],rows.length)')
ctx.frame(100)
assert.equal(run('cursor'),1)
assert.equal(run('visibleLink(rows[0])'),null)
ctx.frame(1600)
assert.equal(run('cursor'),2)
assert.ok(run('visibleLink(rows[0]).inferred'))
ctx.frame(2100)
assert.equal(run('cursor'),3)
ctx.frame(2700)
assert.equal(run('cursor'),4)
assert.equal(run('modelUsage(rows,cursor).total'),45)
ctx.arrange()
assert.ok(run('links.some(e=>e.inferred&&e.to.id==="worker")'))
assert.equal(run('feedPreview(rows[0],1).times'),undefined)
ctx.changeView(true)
ctx.arrange()
const readEdges=()=>run('[...network.purposes.find(p=>p.purpose==="Read").edges.values()]')
assert.ok(readEdges()[0].inferred)
// A new competing session revokes an old inference on the next snapshot.
ctx.onLogs(folder,[['competitor',{id:'second',family,project:'demo',rows:[
 event('second','other',2100,'tool',usage('unrelated',60))]}]])
assert.equal(ids(),'send')
assert.equal(run('modelUsage(rows).total'),10)
ctx.onLogs(folder,[['competitor',null]])
assert.equal(ids(),'send,read,read2,reply')
assert.equal(run('modelUsage(rows).total'),45)

// Recorded and inferred sessions can feed the same purpose from one family.
ctx.onLogs(folder,[
 ['direct',{id:'another',family:'Antigravity',project:'demo',rows:[
  event('another','send-direct',200000,'dispatch',usage('request2',12),'exact')]}],
 ['recipient',{id:'exact',family,project:'demo',rows:[
  event('exact','read-direct',201000,'tool',usage('direct-read',8))]}]
])
ctx.seekTimeline(1,false);ctx.frame(3000);ctx.arrange()
assert.equal(readEdges().length,2)
assert.equal(readEdges().find(edge=>edge.inferred).count,2)
assert.equal(readEdges().find(edge=>!edge.inferred).count,1)
assert.equal(run('modelUsage(rows,cursor).total'),65)

// The standalone return is a graph cue. It can outlive the last billable
// action, including when it arrives in a later snapshot of the same call.
const outgoing=event('caller','send',0,'dispatch',usage('request',10),'cli:'+family)
const update=marker=>ctx.onLogs(folder,[['caller',{id:'caller',family:'Antigravity',project:'demo',rows:[
 marker?[...outgoing,null,marker]:outgoing]}]])
ctx.onLogs(folder,[['worker',target]],true)
update()
ctx.seekTimeline(1,false);ctx.frame(3100);ctx.arrange()
assert.equal(run('returns.length'),1)
assert.ok(run('network.direct.get("DeepSeek Harness>Antigravity|inferredReturn").back'))
hoverArrow('inferredReturn')
assert.equal(run('modelUsage(rows,cursor).total'),45)
update([t+56000,'exit'])
update([t+56000,'exit'])
assert.equal(run('end'),t+56000)
assert.equal(run('returns.length'),1)
assert.equal(run('returns[0][1].back.inferred'),false)
assert.equal(run('feedPreview(rows[0],4,start+35000).backDelay'),undefined)
ctx.seekTimeline(1,false);ctx.frame(3200)
run('preview=feedPreview(rows[0],cursor)')
ctx.frame(3300)
assert.equal(run('state.time'),t)
ctx.frame(6010);ctx.arrange()
assert.equal(run('cursor'),4)
assert.equal(run('returnCursor'),0)
assert.equal(run('[...network.direct.values()].some(e=>e.back)'),false)
ctx.frame(7300);ctx.arrange()
assert.equal(run('state.time'),t+56000)
assert.equal(run('returnCursor'),1)
assert.equal(run('network.direct.get("DeepSeek Harness>Antigravity|returned").pulses.length'),1)
hoverArrow('dispatch')
hoverArrow('returned')
assert.equal(run('modelUsage(rows,cursor).total'),45)
assert.equal(run('timelineBins(rows,start,end,5).reduce((n,b)=>n+b.count,0)'),4)
ctx.changeView(false);ctx.arrange()
assert.ok(run('links.some(e=>e.kind==="returned"&&e.from.id==="DeepSeek Harness"&&e.to.id==="caller"&&!e.inferred)'))
hoverArrow('returned',1.5)
assert.equal(run('layout.filter(n=>n.model).reduce((sum,n)=>sum+n.measure.value,0)'),45)
ctx.seekTimeline(0,false);ctx.frame(7500);ctx.arrange()
assert.ok(run('!links.some(e=>e.backs)'))
ctx.onLogs(folder,[['worker',null]])
update([t+700,'error'])
ctx.seekTimeline(1,false);ctx.frame(7600);ctx.arrange()
assert.ok(run('links.some(e=>e.kind==="returnError"&&e.to.id==="caller")'))
hoverArrow('returnError')
assert.equal(ids(),'send')
assert.equal(run('modelUsage(rows).total'),10)
assert.equal(run('end'),t+700)
choose('')
assert.equal(run('modelUsage(rows).total'),10)

// A child may itself spawn a child, share a request with another tool, or
// have only a parent ID. Keep both tools but charge that request just once.
const codex=(id,parent,rows)=>[id,{id,family:'Codex',parent,rows,project:'demo'}]
const history=[
 codex('lead','',[
  event('lead','unrelated',0,'tool',usage('parent-work',80)),
  event('lead','start',10,'spawn',usage('spawn',10),'kid'),
  event('lead','ask',20,'message',null,'kid'),
  event('lead','peer',30,'message',null,'other'),
  event('lead','external',90,'dispatch',usage('cli',8),'cli:OpenCode'),
  event('lead','stop',100,'stop',null,'kid')]),
 codex('kid','lead',[
  event('kid','nested',40,'spawn',usage('child-spawn',5),'leaf'),
  event('kid','read',50,'tool',usage('pair',20,2)),
  event('kid','edit',51,'tool',usage('pair',20,2)),
  event('kid','reply',80,'reply',usage('reply',7))]),
 codex('leaf','',[
  event('leaf','too-early',5,'tool',usage('early',100)),
  event('leaf','test',60,'tool',usage('leaf',12)),
  event('leaf','back',70,'message',null,'kid')]),
 codex('other','',[event('other','independent',75,'tool',usage('unrelated',30))]),
 codex('solo','not-loaded',[event('solo','solo-work',85,'tool',usage('solo',6))])]
ctx.onLogs(folder,history,true)
choose('subagents')
const expected='start,ask,nested,read,edit,test,back,reply,solo-work,stop'
const assertUsage=(at,amount,delegated)=>{
 ctx.seek(t+at);ctx.frame(8000+at);ctx.arrange()
 const data=run('rows.slice(0,cursor)')
 assert.equal(new Set(data).size,data.length)
 assert(run('rows.every(r=>all.includes(r))'))
 assert.equal(run('modelUsage(rows,cursor).total'),amount)
 assert.equal(run('timelineBins(rows,start,end,100,cursor).reduce((s,b)=>s+b.total,0)'),amount)
 const hub=run('layout.find(n=>n.model&&n.id==="Codex")')
 assert.equal(hub.measure.value,amount)
 assert.equal(hub.measure.delegated,delegated)
 assert.equal(hub.subagents.tokens,delegated)
 return hub
}
assert.equal(ids(),expected)
assertUsage(50,35,25)
const allChildren=assertUsage(100,60,50)
assert.equal(allChildren.subagents.count,3)
assert.deepEqual([...run('sessionLevels(layout)')],[0,1,3,1])
assert.deepEqual([...ctx.sessionLevels([{depth:0},{depth:0,parent:{}},{depth:0,outsideParent:true}])],[1,0,2,0])
assert.match(ctx.hubTip(allChildren,'tokens',true),/3 subagents · 50 tokens · 83.33% by subagents/)
assert.match(ctx.sessionTip(allChildren.sessions.find(s=>s.id==='lead')),/2 subagents · 44 tokens/)
assert.equal(run('layout.find(n=>n.id==="leaf").parent.id'),'kid')
assert.equal(run('layout.find(n=>n.id==="solo").outsideParent'),true)
ctx.onLogs(folder,history)
ctx.onLogs(folder,[['duplicate',history[1][1]]])
assert.equal(ids(),expected)
assertUsage(51,35,25)
assertUsage(100,60,50)
run('state.window=45;rebuild()')
assert.equal(ids(),'test,back,reply,solo-work,stop')
assertUsage(100,25,25)
run('state.window=0')
choose('')
assert.equal(run('modelUsage(rows).total'),278)
choose('subagents')
assert.equal(ids(),expected)
assertUsage(100,60,50)
