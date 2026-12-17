'use strict'
const $=id=>document.getElementById(id)
const palette={OpenCode:'#54ddcc',CodeBuddy:'#f499ca','DeepSeek Harness':'#9ca5ff',Antigravity:'#c0e873',Codex:'#6ecbff',Gemini:'#b89aff',Claude:'#ffac76',Action:'#59deb6',File:'#d6dfed',Terminal:'#ffcf87'}
const kinds={tool:'Tool call',spawn:'Spawn',dispatch:'Delegation',reply:'Reply',message:'Message',session:'Session start',failure:'Launch failed',stop:'Stop',switch:'Model switch'}
const clock=t=>new Date(t).toTimeString().slice(0,8)
const date=t=>new Date(t).toLocaleDateString('sv-SE')
const hour=3600000
const short=(s,n)=>s.length>n?s.slice(0,n-1)+'…':s
// Only explicit collapses persist while live data or replay adds new families.
const collapsed=new Set()
const isExpanded=id=>!collapsed.has(id)
const state={device:'',live:true,playing:false,project:'',agent:'',filter:'',window:6*hour,time:Date.now(),zoom:1,x:0,y:0}
setupBranches()
let agents={},all=[],rows=[],layout=[],links=[],hits=[],etag='',lastDraw=0,lastTick=0,dirty=true
let tokenOrbit=null
let start,end,cursor=0,loading=false,drag=null,scopeMembers=null
function el(tag,parent,text,cls){
 const e=document.createElement(tag)
 if(cls)e.className=cls
 e.textContent=text
 parent.append(e)
 return e
}
function option(parent,value,text){
 const o=el('option',parent,text);o.value=value
}
function color(id){return palette[agents[id]?.[0]]||'#a1bad4'}
function name(id){
 if(id.startsWith('cli:'))return agents[id][0]+' · Delegation target'
 const [family,,,role]=agents[id]
 const shortId=family==='Gemini'?id.split('@')[0].slice(-8):id.split('@')[0].slice(0,8)
 return family+' · '+(role||shortId)
}
function modelDetails(node){
 if(!node.modelCounts)return node.count?'\nModel not reported':''
 const entries=[...node.modelCounts].sort((a,b)=>b[1]-a[1])
 const missing=node.count-entries.reduce((sum,[,n])=>sum+n,0)
 if(missing)entries.push(['Unreported',missing])
 const latest=node.lastModel!=='Auto'?(node.partialModels?'\nLast known  ':'\nLatest  ')+node.lastModel+' · '+date(node.lastModelAt).slice(5)+' '+clock(node.lastModelAt):''
 return latest+'\n'+entries.map(([label,n])=>(label==='Auto'?'Auto (model unreported)':label)+'  ·  '+exactNumber(n)+(n===1?' event':' events')).join('\n')
}
function toolName(s){
 return s.replace(/^mcp__/,'').replaceAll('__',' / ')
}
const title=document.querySelector('main .title')
title.id='networkTitle'
title.innerHTML='<select id="project" aria-label="Project"></select><button id="clearFilters" hidden>Clear filters</button>'
const tip=el('div',document.querySelector('.stage'),'')
tip.id='networkTip';tip.hidden=true
const range=document.createElement('select')
range.id='rangeSelect';range.setAttribute('aria-label','Time range')
for(const [v,text] of [[1,'Last hour'],[6,'Last 6 hours'],[24,'Last 24 hours'],[168,'Last 7 days'],[0,'All time']])option(range,v,text)
range.value='6'

$('clock').after(range)
const device=document.createElement('select')
device.id='device';device.setAttribute('aria-label','Device')
device.hidden=true
$('filter').replaceChildren();option($('filter'),'','All events')
option($('filter'),'returns','Returns')
option($('filter'),'scripts','Script details')
for(const [k,v] of Object.entries(kinds))option($('filter'),k,v)
const depthColors=['#a4b2c4','#77bdff','#52dfca','#c3a3ff']
function sessionLevels(nodes){
 const counts=[0,0,0,0]
 for(const n of nodes){
  if(n.model)continue
  // A direct parent proves membership even if its own depth is unknown.
  if(n.parent||n.outsideParent){
   counts[2]++
   if(n.depth>=3)counts[3]++
  }else counts[n.depth===1?1:0]++
 }
 return counts
}
function sessionLegend(nodes){
 const key=$('legend')
 const counts=sessionLevels(nodes)
 const families=state.agent?[...new Set(nodes.map(n=>n.family))]:null
 const field=graphMetric($('branchMetric').value)
 const marked=nodes.some(n=>n.mark)
 const signature=families?'focus/'+families.join('/'):counts.join('/')+field+marked
 if(key.dataset.signature===signature)return
 key.dataset.signature=signature
 key.replaceChildren()
 if(!state.agent){
  for(const i of [1,2,3,0]){
   if(!counts[i])continue
   const part=el('span',key,['Unknown','Top level','Subagents','incl. nested'][i],i?'level':'level unknown')
   part.style.setProperty('--tone',depthColors[i])
   part.prepend(el('i',part,['?','1','2+','3+'][i]))
   el('b',part,counts[i].toLocaleString('en-US'))
  }
  el('span',key,'Size = '+rankLabels[field].toLowerCase(),'encoding')
  if(marked)el('span',key,'Icon = top activity')
  el('span',key,'Subagent share','arcKey')
  el('span',key,'Glow = recent activity')
 }else{
  for(const family of families){
   const span=el('span',key,family)
   const dot=el('i',span,'','dot');dot.style.color=palette[family]
   span.prepend(dot)
  }
 }
}
const intentColors={
 'Read':'#67baff','Search':'#57d7e8','Edit':'#5ce1a5','Build':'#f4d566','Verify':'#b999ff',
 'Debug':'#ff8088','Media':'#ffab68','Collaboration':'#f58fc4','Git':'#d5e3f3','Benchmark':'#73d9a1','Launch':'#f4bb78','Scripts':'#a5cb86','Processes':'#8ab0c9','Progress':'#ca9dbe','Images':'#73dad4','Batch':'#c2aaf7','Network':'#83b8fb','Browser':'#de9aff','Other':'#889bb7'
}
// Use the complete taxonomy, never the changing index in the visible subset.
const purposeOrder=Object.keys(intentColors).filter(key=>key!=='Collaboration')
function purposeColumns(nodes){
 const columns=[[],[]]
 for(const n of nodes){
  const rank=purposeOrder.indexOf(n.purpose)
  const side=rank<0?Array.from(n.purpose).reduce((v,c)=>v^(c.codePointAt(0)&1),0):rank%2
  columns[side].push(n)
  n.dir=side?1:-1
 }
 for(const column of columns){
  column.sort((a,b)=>purposeOrder.indexOf(a.purpose)-purposeOrder.indexOf(b.purpose)||a.purpose.localeCompare(b.purpose))
  column.forEach((n,i)=>{n.columnSize=column.length;n.position=(i+.5)/column.length})
 }
 return columns.flat()
}
let purposeMode=true,chosen='',page=0,network=null
const pages=el('div',document.querySelector('.stage'),'')
pages.style.cssText='position:absolute;bottom:12px;right:14px;display:flex;align-items:center;gap:8px;font-size:12px'
const prev=el('button',pages,'‹'),number=el('span',pages,''),next=el('button',pages,'›')
prev.onclick=()=>{page--;dirty=true}
next.onclick=()=>{page++;dirty=true}
function changePurpose(key){
 chosen=key
 page=0
 $('feed').scrollTop=0
 state.filter='';$('filter').value=''
 resetMap()
}
function changeView(on){
 purposeMode=on
 branchView.id=''
 branchView.events=Boolean(activityScope)
 collapsed.clear()
 changePurpose('')
 $('legend').style.display=on?'none':''
 rebuild()
}
// Retain presentation state independently of snapshots rebuilt from the event log.
const motion=new Map()
let sceneKey=''
function sampleNode(entry,now){
 const u=Math.max(0,Math.min(1,(now-entry.start)/entry.ms))
 const f=entry.leaving&&entry.parent?u*u*(3-2*u):1-(1-u)**3
 for(const k of ['x','y','r','opacity']){
  entry.node[k]=entry.origin[k]+(entry.goal[k]-entry.origin[k])*f
 }
}
function snapshot(n){
 return {x:n.x,y:n.y,r:n.r??4,opacity:n.opacity??1}
}
function joinScene(now){
 const scene=JSON.stringify([purposeMode,chosen,page,state.project,state.agent,state.device,state.live,state.window,branchView.id])
 if(scene!==sceneKey){landings=[];motion.clear();sceneKey=scene}
 const seen=new Set()
 function bind(key,n,col,title,parent=null){
  seen.add(key)
  const goal=snapshot(n)
  let entry=motion.get(key)
  if(!entry){
   const origin={...goal,opacity:0,r:goal.r*.28}
   if(parent){
    origin.x+=(parent.x-origin.x)*.35
    origin.y+=(parent.y-origin.y)*.35
   }
   entry={origin,goal,start:now,ms:420}
   motion.set(key,entry)
  }else{
   sampleNode(entry,now)
   if(entry.leaving||entry.goal.x!==goal.x||entry.goal.y!==goal.y||entry.goal.r!==goal.r){
    entry.origin=snapshot(entry.node)
    entry.goal=goal
    entry.start=now
    entry.ms=460
   }
  }
  bindings.set(n,entry)
  Object.assign(entry,{node:n,col,title,parent,leaving:false})
  sampleNode(entry,now)
 }
 if(purposeMode){
  for(const m of network.models)bind('family:'+m.family,m,palette[m.family],m.family)
  for(const n of network.purposes){
   bind('purpose:'+n.purpose,n,intentColors[n.purpose],n.purpose)
   for(const obj of chosen?network.visible:n.preview){
    bind('target:'+n.purpose+':'+obj.key,obj,intentColors[n.purpose],obj.label,n)
   }
  }
 }else{
  for(const n of layout){
   bind('agent:'+n.id,n,n.col,n.model?n.id:name(n.id))
   for(const obj of n.satellites)bind('object:'+obj.key,obj,obj.col,obj.label,n)
  }
 }
 for(const [key,entry] of motion){
  if(seen.has(key)||entry.leaving)continue
  if(hovered?.objectKey&&hovered.objectKey===entry.node.key){hovered=null;tip.hidden=true}
  sampleNode(entry,now)
  entry.origin=snapshot(entry.node)
  entry.goal={...entry.origin,opacity:0,r:entry.origin.r*.25}
  entry.start=now;entry.ms=entry.parent?1200:360;entry.leaving=true
 }
}
// Only a travelling pulse seen in the previous frame can cause a landing.
// Use event time for arrival, wall time for the size animation at any replay speed.
const bindings=new WeakMap()
let landings=[],lastPreview=null
function trackLanding(node,remaining){
 const entry=bindings.get(node)
 if(entry)landings.push({entry,due:objectClock()+remaining})
}
function animateGrowth(now){
 const clock=objectClock()
 if(lastPreview===preview){
  for(const {entry,due} of landings){
   if(clock>=due&&(entry.growthStart==null||now-entry.growthStart>=85))entry.growthStart=now
  }
 }else for(const e of motion.values())delete e.growthStart
 lastPreview=preview
 landings=[]
 for(const e of motion.values()){
  if(e.growthStart==null)continue
  const u=(now-e.growthStart)/540
  if(u>=1){delete e.growthStart;continue}
  e.node.r*=1+.13*Math.sin(u*11)*Math.exp(-4.6*u)*(1-u)
 }
}

function animateScene(now){
 for(const [key,entry] of motion){
  sampleNode(entry,now)
  if(entry.leaving&&now-entry.start>=entry.ms)motion.delete(key)
 }
}
function paintDepartures(c,circle,label){
 for(const entry of motion.values()){
  if(!entry.leaving)continue
  const {node:n,col,title,parent}=entry
  c.save()
  c.globalAlpha=n.opacity
  if(parent&&n.wire){
   n.wire(c,n)
  }
  if(parent&&n.type){objectIcon(c,n,false);c.restore();continue}
  circle(n.x,n.y,n.r,col+'42',col)
  label(short(title,18),n.x,n.y+n.r+13,col,'10px',105)
  c.restore()
 }
}
// Only the overview ages out. The paged inspector remains a historical list.
let nextExpiry=Infinity
const holdTime=5000
// Finish the last animation in wall time without extending the date range.
let tailMs=0
let replaySpeed=parseFloat($('speed').value)||4
function objectClock(){return state.time+(preview?.elapsed??tailMs*replaySpeed)}
function objectLifetime(){
 return pulseDuration()+holdTime*(state.live||preview?1:replaySpeed)
}
function recentObjects(items,limit,archive=false){
 const result=[],now=objectClock(),life=objectLifetime()
 for(const obj of items){
  if(archive){
   if(result.length>=limit)break
   result.push(obj)
   continue
  }
  const expiry=obj.t+life
  if(expiry<=now)continue
  if(preview&&!obj.pulses.length)continue
  result.push(obj)
  nextExpiry=Math.min(nextExpiry,expiry)
 }
 return result
}

// Local vector glyphs, shared by preview, detail and session satellites.
const objectGlyphs={
 file:['File','#cedef1','M6 3H14L19 8V21H6Z M14 3V9H19 M9 13H16 M9 17H14'],
 code:['Code','#79cbff','M8 6L2 12L8 18 M16 6L22 12L16 18 M14 3L10 21'],
 script:['Script','#ffcf74','M8 3H6V8Q6 12 3 12Q6 12 6 16V21H8 M16 3H18V8Q18 12 21 12Q18 12 18 16V21H16 M11 12H13'],
 image:['Image','#64e2b3','M3 4H21V20H3Z M3 17L9 11L14 16L17 13L21 17 M16 8A1.4 1.4 0 1 0 16 10.8A1.4 1.4 0 1 0 16 8'],
 video:['Video','#ff93b5','M4 5H20V19H4Z M10 9L15 12L10 15Z'],
 sound:['Audio','#deabff','M9 17V6L20 3V15 M9 17A3 2.5 0 1 1 3 17A3 2.5 0 1 1 9 17 M20 15A3 2.5 0 1 1 14 15A3 2.5 0 1 1 20 15'],
 config:['Config','#b8a4ff','M3 7H8 M12 7H21 M3 17H13 M17 17H21 M12 7A2 2 0 1 1 8 7A2 2 0 1 1 12 7 M17 17A2 2 0 1 1 13 17A2 2 0 1 1 17 17'],
 data:['Data','#5fdada','M3 6A9 3 0 1 0 21 6A9 3 0 1 0 3 6V18C3 22 21 22 21 18V6 M3 12C3 16 21 16 21 12'],
 model:['3D asset','#ffac73','M12 2L21 7V17L12 22L3 17V7Z M3 7L12 12L21 7 M12 12V22'],
 terminal:['Terminal','#ffcf87','M4 5L11 12L4 19 M13 19H21'],
 workspace:['Workspace','#f6ca72','M2 6H10L12 9H22L20 20H3Z M3 11H21'],
 doc:['Document','#bad6ff','M5 3H19V21H5Z M9 8H15 M9 12H15 M9 16H13']
}
for(const glyph of Object.values(objectGlyphs))glyph[2]=new Path2D(glyph[2])
const extensionIcons={}
for(const [type,list] of Object.entries({
 code:'js jsx mjs cjs ts tsx cpp hpp cc c h cs java go rs swift gd glsl shader html css vue kt',
 script:'py sh zsh bash ps1 bat cmd rb lua',image:'png jpg jpeg webp gif bmp svg ico tiff exr avif',
 video:'mp4 webm mov mkv avi',sound:'wav mp3 ogg flac aac m4a',config:'json toml yaml yml ini xml cfg conf plist',
 data:'db sqlite sqlite3 csv tsv jsonl parquet xlsx sql',model:'blend gltf glb fbx obj usd usdz stl uasset tscn',
 doc:'md txt pdf doc docx rst log pptx'
}))for(const ext of list.split(' '))extensionIcons[ext]=type
function glyphOf(o){
 return objectGlyphs[o.type==='file'?extensionIcons[o.label.split('.').pop().toLowerCase()]:o.type]||objectGlyphs.file
}
function objectIcon(c,o,interactive=true){
 const [kind,col,path]=glyphOf(o)
 const r=o.r,hot=hovered?.objectKey===o.key
 c.save();c.translate(o.x,o.y)
 c.fillStyle='#0b1726';c.strokeStyle=col;c.lineWidth=hot?2:1
 c.beginPath();c.arc(0,0,r,0,Math.PI*2);c.fill();c.fillStyle=col+(hot?'44':'19');c.fill();c.stroke()
 c.scale(r/16,r/16);c.translate(-12,-12)
 c.lineCap='round';c.lineJoin='round';c.lineWidth=2.2;c.stroke(path);c.restore()
 if(interactive)hits.push({x:o.x,y:o.y,w:r+2,h:r+2,object:true,objectKey:o.key,t:o.t,
  text:o.label+'\n'+kind+' · '+o.count+'×'+(o.project?' · '+o.project:'')+'\n'+o.action+' · '+date(o.t)+' '+clock(o.t)})
}

function setHeading(text){
 $('heading').textContent=text
 $('heading').hidden=!text
}
function purposeGraph(){
 const sources=new Map(),buckets=new Map(),direct=new Map()
 function modelFor(id){
  const family=agents[id][0]
  if(!sources.has(family))sources.set(family,{family,count:0,sessions:new Set(),local:[]})
  const m=sources.get(family)
  if(!id.startsWith('cli:'))m.sessions.add(id)
  return m
 }
 const pulse=visiblePulses()
 for(let i=0;i<cursor;i++){
  const [t,id,k,dest,v,objects,purpose='Other']=rows[i]
  if(chosen&&chosen!==purpose)continue
  const active=pulse(rows[i])
  const source=modelFor(id),family=source.family
  source.count++
  countModel(source,rows[i])
  // Communication is a relationship, never an intermediate purpose node.
  if(dest||purpose==='Collaboration'){
   const target=dest?modelFor(dest):null
   const text=(flowNames[k]||kinds[k]||toolName(v))+' · '+name(id)+(dest?' → '+name(dest):' · '+toolName(v))
   if(!target||source===target){
    if(active)source.local.push({t,k,text})
   }else{
    const key=family+'>'+target.family+'|'+k
    if(!direct.has(key))direct.set(key,{source,target,k,pulses:[]})
    if(active)direct.get(key).pulses.push({t,text})
   }
   continue
  }
  if(!buckets.has(purpose))buckets.set(purpose,{purpose,count:0,known:0,objects:new Map(),edges:new Map()})
  const node=buckets.get(purpose)
  node.count++
  // One family can do the same work for recorded and inferred recipients.
  // Keep separate curves so either one can pulse without relabeling the other.
  const inferred=activityScope==='cross'&&!!visibleLink(rows[i])?.inferred
  const edgeKey=inferred?family+'?':family
  if(!node.edges.has(edgeKey))node.edges.set(edgeKey,{source,inferred,count:0,pulses:[]})
  const edge=node.edges.get(edgeKey)
  edge.count++
  if(active)edge.pulses.push({t,k,action:rows[i][7]||toolName(v),hasTarget:Boolean(objects.length)})
  const targets=objects
  if(targets.length)node.known++
  for(const obj of targets){
   if(!node.objects.has(obj.key))node.objects.set(obj.key,{...obj,count:0,pulses:[],project:agents[id][1]})
   const target=node.objects.get(obj.key)
   target.count++;target.t=t;target.action=rows[i][7]||toolName(v)
   if(active)target.pulses.push({t,k,action:target.action})
  }
 }
 if(!chosen)for(const {link,from,to,kind,active} of returnPaths()){
  const source=modelFor(from),target=modelFor(to)
  const key=source.family+'>'+target.family+'|'+kind
  if(!direct.has(key))direct.set(key,{source,target,k:kind,pulses:[],back:true})
  if(active){
   const {at,label,direction}=returnDetails(link,agents)
   direct.get(key).pulses.push({t:at,link,text:label+' · '+clock(at)+'\n'+direction})
  }
 }
 const w=graph.clientWidth,h=graph.clientHeight
 const models=[...sources.values()].sort((a,b)=>a.family.localeCompare(b.family))
 const purposes=purposeColumns(buckets.values())
 const compact=w<680
 const cy=h*.51
 const pitch=Math.min(99,(h-120)/Math.max(1,models.length-1))
 models.forEach((m,i)=>{
  m.x=chosen?w*.115:w*.5
  m.y=cy+(i-(models.length-1)/2)*Math.max(12,pitch)
  m.r=Math.max(11,Math.min(compact?22:33,12+1.6*Math.log2(m.count+1),(pitch-38)/2))
 })
 purposes.forEach(n=>{
  const amount=n.columnSize,step=n.position
  n.x=chosen?w*.36:w*(.5+n.dir*(.185+.052*Math.sin(Math.PI*step)))
  n.y=chosen?cy:57+step*(h-103)
  n.r=chosen?30:Math.max(11,Math.min(21,(h-110)/amount*.31,12+Math.log2(n.count+1)))
  // Count active objects across all pages, including the focused view.
  const active=recentObjects(n.objects.values())
  n.preview=chosen?[]:active.sort((a,b)=>b.t-a.t)
  n.tooltip=[n.purpose+' · '+n.count.toLocaleString('en-US')+' actions',
   'Total objects: '+n.objects.size.toLocaleString('en-US'),
   'Active objects: '+active.length.toLocaleString('en-US'),
   chosen?'Click to return':'Click to view all'].join('\n')
  if(!tip.hidden&&hovered?.purpose===n.purpose&&tip.textContent!==n.tooltip)tip.textContent=n.tooltip
  n.preview.forEach((obj,j)=>{
   const step=(h-103)/amount, width=compact?52:Math.min(98,w*.098)
   const first=n.r+width+4+Math.min(compact?28:52,w*.055)
   const room=Math.max(0,Math.min(n.x,w-n.x)-first-16)
   const pairs=Math.ceil(n.preview.length/2)
   const dy=n.preview.length===1?0:Math.min(13,step*.215)
   obj.x=n.x+n.dir*(first+Math.min(room,Math.floor(j/2)*Math.min(34,room/pairs)+(j%2)*Math.min(20,room/pairs*.68)))
   obj.y=n.y+(j%2?dy:-dy)
   obj.r=Math.max(5,Math.min(12,step*.215,room/Math.max(1,pairs-1)*.45||10))
  })
 })
 const current=buckets.get(chosen)
 const perPage=Math.max(3,Math.min(9,Math.floor((h-108)/42)))
 const objects=current?[...current.objects.values()].sort((a,b)=>b.t-a.t):[]
 const total=Math.max(1,Math.ceil(objects.length/perPage))
 page=Math.max(0,Math.min(page,total-1))
 pages.style.display=total>1?'flex':'none'
 number.textContent=(page+1)+' / '+total
 prev.disabled=!page;next.disabled=page+1===total
 const visible=page?objects.slice(page*perPage,(page+1)*perPage):recentObjects(objects,perPage,true)
 visible.forEach((obj,i)=>{
  obj.x=w*.60;obj.y=cy+(i-(visible.length-1)/2)*Math.min(54,(h-104)/visible.length)
  obj.r=Math.min(17,(h-104)/visible.length*.4)
 })
 network={models,purposes,visible,current,direct}
 setHeading(chosen)
 $('stats').replaceChildren()
 if(chosen){
  const metrics=[['Actions',current?.count||0],['With objects',current?.known||0],['Objects',objects.length]]
  for(const [title,n] of metrics)el('b',el('span',$('stats'),title),n.toLocaleString())
 }
 $('detail').hidden=!chosen
 $('detail').textContent='All purposes'
 $('detail').classList.toggle('overview',false)
 $('detail').onclick=()=>changePurpose('')
}
function paintPurpose(c,w,h,circle,label){
 if(!network)return
 const {models,purposes,visible,current}=network
 const duration=pulseDuration()
 function line(a,b,col,count,pulses,leg,inferred=false){
  const latest=pulses.at(-1)
  col=flowColors[latest?.k]||col
  const active=pulses.some(p=>pulseAge(p.t)<duration)
  const focus=hovered&&(a.family&&hovered.id===a.family||b.purpose&&hovered.purpose===b.purpose)
  if(leg)b.wire=(ctx,end)=>objectRoute(ctx,a,end,col,false,false)
  const bend=(b.x>a.x?1:-1)*(inferred&&b.edges.has(a.family)?-.64:.64)
  const stroke=activityScope==='cross'?'#77dfc6':col
  const path=leg?objectRoute(c,a,b,col,active,focus):route(c,a,b,stroke,active,focus,models.length>2&&!chosen,bend,inferred)
  for(const p of pulses){
   const f=pulseAge(p.t)/duration
   const split=leg||p.hasTarget&&(chosen?visible.length>0:b.preview?.length>0)
   const u=split?(leg?(f-.45)/.55:f/.45):f
   if(u>=0&&u<1&&p===pulses.at(-1))activity(c,leg?b:a,col,u)
   if(!leg&&p===latest&&flowNames[p.k]&&u>=0&&u<1)markArrow(c,path,a,b,p.k,col,true,inferred)
   comet(c,circle,path,u,flowColors[p.k]||col,p.action+' · '+clock(p.t),b,duration*(split?(leg?.55:.45):1))
  }
 }
 for(const n of purposes)for(const edge of n.edges.values())
  line(edge.source,n,intentColors[n.purpose],edge.count,edge.pulses,false,edge.inferred)
 for(const obj of visible)line(current,obj,intentColors[chosen],obj.count,obj.pulses,true)
 function disc(n,col){
  const {x,y,r}=n
  const g=c.createRadialGradient(x,y,0,x,y,r*2)
  g.addColorStop(0,col+'45');g.addColorStop(1,col+'00')
  circle(x,y,r*2,g)
  circle(x,y,r*1.18,null,col+'40')
  circle(x,y,r,'#101e2e',col);circle(x,y,r*.88,col+'15')
  c.font='600 '+Math.max(10,r*.61)+'px -apple-system,sans-serif'
  c.fillStyle='#f4faff';c.textAlign='center';c.fillText(n.count,x,y+r*.2,r*1.7)
 }
 // Opposite directions run on opposite sides of the model column.
 for(const {source:a,target:b,k,pulses,back} of network.direct.values()){
  const focus=hovered?.id===a.family||hovered?.id===b.family||arrowFocused(a,b,k)
  const age=p=>back?returnAge(p.link):pulseAge(p.t)
  const active=pulses.some(p=>age(p)<duration)
  const col=activityScope==='cross'&&!back?'#77dfc6':flowColors[k]||'#70bcff',side=b.y>a.y?1:-1
  const spread=k==='returnError'?1.48:k==='inferredReturn'?1.86:back?1.16:1
  const lane=side*Math.min(w*.155,90+Math.abs(b.y-a.y)*.18)*spread
  const x0=a.x+side*a.r,x1=b.x+side*b.r
  const path=t=>{
   const v=1-t
   return [v**3*x0+3*v*v*t*(a.x+lane)+3*v*t*t*(b.x+lane)+t**3*x1,a.y+(b.y-a.y)*t*t*(3-2*t)]
  }
  c.save();c.globalAlpha=active?.8:focus?.55:back?.42:.26;c.strokeStyle=col;c.lineWidth=active?1.8:1
  if(k==='inferredReturn')c.setLineDash([5,4])
  c.beginPath();c.moveTo(x0,a.y);c.bezierCurveTo(a.x+lane,a.y,b.x+lane,b.y,x1,b.y);c.stroke();c.restore()
  if(active||focus||k==='dispatch'||activityScope||back)markArrow(c,path,a,b,k,col,active)
  for(const p of pulses){
   const f=age(p)/duration
   if(f<.24)activity(c,a,col,f)
   comet(c,circle,path,f,col,p.text,b,duration)
  }
 }
 highlightArrow(c)
 for(const m of models){
  for(const p of m.local){
   const f=pulseAge(p.t)/duration,col=flowColors[p.k]||'#70bcff'
   if(f<0||f>=1)continue
   if(p.k==='failure'){failedPulse(c,m,f);continue}
   const path=u=>[m.x+(m.r+6)*Math.sin(u*2*Math.PI),m.y-(m.r+6)*Math.cos(u*2*Math.PI)]
   comet(c,circle,path,f,col,p.text,m,duration)
  }
  c.globalAlpha=m.opacity
  disc(m,palette[m.family])
  const maxWidth=Math.min(w*(chosen?.215:.32),162)
  label(m.family,m.x,m.y+m.r+14,palette[m.family],'600 12px',maxWidth)
  const text=!m.sessions.size?m.family+' · Delegation target · Session unknown'+statsFor(m.family):m.family+' · '+m.sessions.size+(m.sessions.size===1?' session':' sessions')+modelDetails(m)+statsFor(m.family)+'\nClick to expand sessions'
  if(hovered?.id===m.family&&!tip.hidden&&tip.textContent!==text)tip.textContent=text
  const labelWidth=Math.min(c.measureText(m.family).width,maxWidth)
  hits.push({x:m.x,y:m.y+7,w:Math.max(m.r+9,labelWidth/2+4),h:m.r+15,node:m,model:true,id:m.family,text})
 }
 c.globalAlpha=1
 for(const n of purposes){
  c.globalAlpha=n.opacity
  const col=intentColors[n.purpose]
  disc(n,col)
  if(chosen){
   label(n.purpose+' −',n.x,n.y+n.r+19,col,'600 13px',95)
   hits.push({x:n.x,y:n.y,w:44,h:n.r+24,node:n,purpose:n.purpose,text:n.tooltip})
   continue
  }
  const compact=w<680
  const width=compact?52:Math.min(98,w*.098)
  const lx=n.x+n.dir*(n.r+width/2+4)
  label(n.purpose,lx,n.y+4,col,'600 12px',width)
  hits.push({x:(n.x+lx)/2,y:n.y,w:Math.abs(n.x-lx)/2+Math.max(n.r,width/2),h:n.r+3,node:n,purpose:n.purpose,text:n.tooltip})
  for(const o of n.preview){
   const anchor={x:lx+n.dir*width/2,y:n.y,r:0,opacity:n.opacity}
   c.globalAlpha=1
   line(anchor,o,col,1,o.pulses,true)
   c.globalAlpha=o.opacity
   objectIcon(c,o)
  }
 }
 c.globalAlpha=1
 for(const o of visible){
  c.globalAlpha=o.opacity
  objectIcon(c,o)
  const [kind,col]=glyphOf(o)
  c.textAlign='left';c.font='500 12px -apple-system,sans-serif';c.fillStyle=col
  c.fillText(kind+' · '+o.count+'× · '+clock(o.t),o.x+o.r+11,o.y+4,w*.32)
 }
 c.globalAlpha=1
 if(!purposes.length&&!models.length)label('No matching actions',w/2,h/2,'#94a8c4')
 else if(chosen&&!visible.length)label('No objects recorded',w*.73,h*.51,'#9fb1c9','12px',w*.38)
}

function updateMapControls(){
 // Opposite wheel steps can leave a fractional pixel of drift.
 const centered=Math.abs(state.zoom-1)<1e-8&&Math.hypot(state.x,state.y)<.01
 if(centered){state.zoom=1;state.x=state.y=0}
 $('fit').hidden=purposeMode||centered
 hovered=null
 tip.hidden=true
}
function resetMap(){
 state.zoom=1;state.x=state.y=0
 drag=null
 graph.classList.toggle('exploring',!purposeMode)
 graph.style.cursor=''
 updateMapControls()
 dirty=true
}
function select(project='',agent='',keepBranch=false){
 chosen='';page=0
 if(!agent&&!keepBranch)branchView.id=''
 state.project=project;state.agent=agent
 state.filter='';$('filter').value=''
 const before=state.time
 const wasLive=state.live
 resetMap();rebuild(true)
 if(wasLive&&project&&!rows.length){
  state.live=false;state.playing=false;rebuild(true);state.time=end
 }else if(!wasLive&&!state.playing){
  state.time=before>=start&&before<=end?before:end
 }
}
let activityScope='',crossEvidence=new Map(),subParents=null
let returns=[],returnCursor=0
function hasReturned(link){
 if(!link?.back||link.back.at>state.time)return false
 return preview?.event!==link.request||preview.backDelay!=null&&preview.elapsed>=preview.backDelay
}
function returnAge(link){
 if(state.live&&link.back.liveAt!=null)return objectClock()-link.back.liveAt
 if(!preview)return objectClock()-link.back.at
 if(preview.event!==link.request||preview.backDelay==null)return Infinity
 return preview.elapsed-preview.backDelay
}
function returnStyle(link){
 return link.back.inferred?'inferredReturn':link.back.signal==='error'?'returnError':'returned'
}
function* returnPaths(){
 const duration=pulseDuration()
 for(const [at,link] of returns){
  if(at>state.time)break
  if(!hasReturned(link))continue
  const [,caller,,target]=link.request
  yield {link,from:target,to:caller,kind:returnStyle(link),active:returnAge(link)<duration}
 }
}
function visibleLink(row){
 const link=crossEvidence.get(row)
 return link?.first&&link.first[0]<=state.time?link:null
}
function matchesActivity([time,a,k,b],scope,parents){
 if(!scope)return true
 const cross=Boolean(b&&agents[b]&&agents[a][0]!==agents[b][0])
 const message=k==='message'||(k==='reply'&&Boolean(b))
 const sub=!cross&&(k==='spawn'||k==='stop'||k==='dispatch')
 if(scope==='cross')return cross
 if(scope==='messages')return message
 if(scope==='subagents'){
  // One predicate over original rows, even when a nested spawn is both a
  // lifecycle event and a child action. Keep replies without a destination.
  const sender=parents?.get(a)
  if(sub||sender&&time>=sender.since)return true
  const child=message&&b&&parents?.get(b)
  return Boolean(child&&child.id===a&&time>=child.since)
 }
 return cross||sub||message||k==='failure'
}
$('activityScope').onchange=e=>{
 activityScope=e.target.value
 branchView.events=Boolean(activityScope)
 branchView.id=''
 chosen='';page=0
 state.filter=$('filter').value=''
 $('feed').scrollTop=0
 resetMap();rebuild()
}
function updateClearFilters(){$('clearFilters').hidden=!(state.project||state.agent||state.filter)}
$('clearFilters').onclick=()=>{
 if(activityScope){activityScope=$('activityScope').value='';rebuild()}
 if(!state.project&&!state.agent){
  state.filter=$('filter').value=''
  updateClearFilters();dirty=true
  return
 }
 select()
}
$('project').onchange=e=>select(e.target.value)
$('filter').onchange=e=>{state.filter=e.target.value;updateClearFilters();dirty=true}
$('fit').onclick=resetMap
function zoom(f,x=0,y=0){
 const old=state.zoom
 state.zoom=Math.min(8,Math.max(.45,old*f))
 state.x=x-(x-state.x)*state.zoom/old;state.y=y-(y-state.y)*state.zoom/old
 updateMapControls()
}
function updateProjects(){
 const project=$('project')
 if(guestView||(all.length&&document.activeElement===project))return
 const projects=new Map()
 for(let i=all.length-1;i>=0;i--){
  const id=all[i][1],p=agents[id][1]
  if(state.device&&agents[id][4]!==state.device)continue
  if(!projects.has(p))projects.set(p,new Set())
  projects.get(p).add(id)
 }
 project.replaceChildren();option(project,'','All projects')
 for(const [p,set] of projects)option(project,p,p+'  ·  '+set.size)
 project.value=state.project
}
function find(t,events=rows){
 let lo=0,hi=events.length
 while(lo<hi){const m=(lo+hi)>>1;if(events[m][0]<=t)lo=m+1;else hi=m}
 return lo
}
function rebuild(changed=false){
 preview=null
 if(changed||state.live)tailMs=0
 updateProjects()
 const cross=activityScope==='cross'
 $('linkedKey').hidden=cross
 $('confirmedKey').hidden=$('inferredKey').hidden=$('returnErrorKey').hidden=!cross
 const deviceRows=state.device?all.filter(r=>agents[r[1]][4]===state.device):all
 const accept=e=>state.agent?e[1]===state.agent||e[3]===state.agent:
  !state.project||agents[e[1]][1]===state.project||agents[e[3]]?.[1]===state.project
 const relevant=cross?deviceRows:deviceRows.filter(accept)
 // Playback speed must never change the time range or its event counts.
 end=state.live?Date.now():relevant.at(-1)?.[0]??Date.now()
 start=state.window?end-state.window:relevant[0]?.[0]??end-hour
 subParents=activityScope==='subagents'?subagentParents(relevant,agents,end):null
 rows=cross?crossRows(relevant,crossEvidence,start,end,accept):
  relevant.filter(e=>e[0]>=start&&e[0]<=end&&matchesActivity(e,activityScope,subParents))
 scopeMembers=null
 if(branchView.id&&!state.agent){
  const ids=branchMembers(branchView.id,rows,agents)
  const scoped=rows.filter(e=>ids.has(e[1]))
  if(scoped.length){
   scopeMembers=ids
   rows=scoped
  }else branchView.id=''
 }
 returns=crossEvidence.size?returnSchedule(rows,crossEvidence):[]
 returnCursor=0
 if(!state.live&&rows.length){
  start=rows[0][0]
  end=Math.max(rows.at(-1)[0],returns.at(-1)?.[0]??0)
 }
 if(end<=start)end=start+1
 if(state.live)state.time=end
 else if(changed)state.time=rows[0]?.[0]||start
 state.time=Math.max(start,Math.min(end,state.time))
 $('activityEmpty').hidden=!activityScope||!all.length||rows.length>0
 updateClearFilters()
 setHeading(state.agent?'Session activity':branchView.id?'Branch activity':'')
 $('history').classList.toggle('on',!state.live)
 $('live').classList.toggle('on',state.live)
 for(const id of ['play','speed'])$(id).disabled=state.live
 dirty=true
}
let endedPlaying=false
function mode(live){
 endedPlaying=false
 state.live=live;state.playing=!live
 rebuild(true)
}
$('live').onclick=()=>mode(true);$('history').onclick=()=>mode(false)
range.onchange=()=>{initialRange=false;state.window=Number(range.value)*hour;branchView.id='';rebuild(true)}
const deviceMenu=createDeviceMenu(device,id=>{
 const before=state.time
 state.device=id
 branchView.highlight=''
 $('feed').scrollTop=$('branchPane').scrollTop=0
 // A branch or session can belong to the other device. Keep the view and
 // playback position, and leave the existing cloud subscription untouched.
 select()
 if(!state.live)state.time=Math.max(start,Math.min(end,before))
})
$('play').onclick=()=>{
 preview=null;endedPlaying=false
 if(state.time>=end)state.time=start
 state.playing=!state.playing;dirty=true
}
// In Cross-agent, a request can replay its visible follow-ups. Compress
// pauses between actions without synthesizing events or moving their timestamps.
let preview=null
function feedPreview(event,limit,through=state.time){
 const result={event,limit,through,elapsed:0,started:null}
 const link=crossEvidence.get(event)
 if(link?.request!==event)return result
 const times=new Map([[event[0],0]])
 if(activityScope==='cross'&&link.first){
  for(let i=0;i<limit;i++){
   if(crossEvidence.get(rows[i])===link)times.set(rows[i][0],0)
  }
 }
 if(times.size>1){
  const gap=Math.min(440,4400/(times.size-1))
  let step=0
  for(const t of times.keys())if(t!==event[0])times.set(t,1500+gap*step++)
  result.times=times
 }
 // Give the last action time to land, even for sub-second commands. Keep
 // the return clock separate in case the reply and exit have the same time.
 if(link.back?.at<=through&&returns.some(([,l])=>l===link)&&
    (!link.back.basis||rows.indexOf(link.back.basis)<limit)){
  result.times=times
  result.backDelay=1500+Math.max(...times.values())
  result.backAt=link.back.at
 }
 return result
}
function pulseAge(t){
 return preview ? preview.elapsed-(preview.times?.get(t)??0) : objectClock()-t
}
function seek(t,playing=false){
 endedPlaying=false
 tokenOrbit?.seek(playing?find(t-550*replaySpeed):null)
 tailMs=0
 landings=[]
 preview=null
 if(state.live){
  state.live=false
  $('live').classList.remove('on');$('history').classList.add('on')
  for(const id of ['play','speed'])$(id).disabled=false
 }
 state.playing=playing;state.time=t;dirty=true
}
function seekTimeline(fraction,playing=state.live||state.playing||endedPlaying){
 seek(start+(end-start)*fraction,playing)
}
$('seek').oninput=e=>{if(!scrubbing)seekTimeline(Number(e.target.value)/100000)}
let initialRange=true,guestView=false
pages.style.display='none'
const logs=new Map()
function onLogs(folder,updates,remove=false,hideArchives=false){
 guestView=Boolean(folder.guest)
 if(remove||hideArchives){
  for(const [key,s] of logs)if(s.folder===folder.id&&(remove||key.endsWith('.zst')))logs.delete(key)
 }
 for(const [path,s] of updates){
  const key=folder.id+'/'+path
  if(s?.from){
   const existing=logs.get(key)
   existing.rows.length=s.from
   for(const row of s.rows)existing.rows.push(row)
  }else if(s)logs.set(key,{...s,family:folder.family||s.family,folder:folder.id})
  else logs.delete(key)
 }
 const resolve=sessionTargets(logs.values()),seen=new Set(),events=[]
 agents=Object.create(null)
 const {sources,selected}=deviceMenu.update(folder,logs,state.device)
 state.device=selected
 if(!device.hidden&&!device.isConnected)range.after(device)
 for(const s of logs.values()){
  const cloud=s.folder==='cloud'
  const source=cloud?device.hidden?'Cloud':sources.get(s.id):'Local'
  agents[s.id]=[s.family,guestView?'':s.project,s.parent||'',cloud?s.role?.slice(0,8):s.role||'',source]
 }
 // Some Codex forks repeat earlier parent calls. Keep a single copy and retain
 // the original target name so it can resolve when more sessions are loaded.
 const publicPages=guestView?new WeakMap():null
 for(const [path,s] of logs){
  // A guest page is an upload boundary, never a device identifier.
  const page=publicPages&&/^cloud\/([0-9a-f]{64})\//.exec(path)?.[1]
  for(const row of s.rows){
   const key=s.family+':'+row[0]+':'+row[9]
   if(seen.has(key))continue
   seen.add(key)
   // Keep the original destination in the log for later live snapshots.
   if(row[3]){
    const linked=row.slice()
    const family=row[3].startsWith('cli:')?row[3].slice(4):''
    if(row[2]==='dispatch'&&Object.hasOwn(palette,family)&&!['Action','File','Terminal'].includes(family)){
     // An external dispatch identifies a family, never a specific receiving session.
     agents[row[3]]=[family,'','','','']
    }else linked[3]=resolve(s,row[3])
    events.push(linked)
   }else events.push(row)
   if(page)publicPages.set(events.at(-1),page)
  }
 }
 const incremental=state.live&&all.length&&!remove
 all=events.sort((a,b)=>a[0]-b[0])
 const evidence=crossActivity(all,agents,publicPages)
 if(incremental)liveReturns(crossEvidence,evidence,Date.now())
 crossEvidence=evidence
 if(!all.length){
  if(!$('modelsPage').hidden)renderModelUsage([],0)
  $('activityEmpty').hidden=true
  initialRange=true;cursor=0
  state.live=true;state.playing=false;purposeMode=true
  motion.clear();network=null;hits=[];arrows.length=0;pages.style.display='none'
  layout=[];links=[];landings=[];lastPreview=null;hovered=null
  positions.clear();previousTopology='';statsFor=()=>''
  tip.textContent=''
  $('detail').hidden=true;$('legend').style.display='none'
  for(const id of ['stats','feed','range','tokenSum','cacheHit','date','clock','eventPeak','tokenPeak','barTime','barEvents','barTokens','barCache'])$(id).replaceChildren()
  barData=null;hideBar()
  for(const id of ['graph','bars'])canvas(id)
  select()
  branchMode()
  return
 }
 if(folder.id!=='cloud'&&initialRange&&state.live&&all.at(-1)[0]<Date.now()-state.window){
  range.value='0';state.window=0
 }
 initialRange=false
 if(state.agent&&!agents[state.agent]||state.project&&!all.some(r=>agents[r[1]][1]===state.project)){
  select()
  return
 }
 // The first snapshot replaces the old time range asynchronously. In Replay,
 // start at the first event in the newly loaded range, then retain the playhead.
 const replaced=folder.id==='cloud'&&remove
 const active=!replaced&&preview
 rebuild(replaced)
 if(active){
  const event=rows.find(r=>r[0]===active.event[0]&&r[1]===active.event[1]&&r[9]===active.event[9])
  if(event)preview={...feedPreview(event,Math.min(active.limit,rows.length),active.through),started:active.started,elapsed:active.elapsed}
 }
}
function feed(){
 if(!$('branchPane').hidden)return
 const usage=timelineBins(rows,start,state.time,1,cursor)[0]
 $('tokenSum').textContent=usage.samples?exactNumber(usage.total)+' tokens':'Usage unavailable'
 $('tokenSum').title='Recorded usage up to the playhead, including cached input. Shared requests count once.'
 showCacheHit($('cacheHit'),usage)
 let peakUsage=1
 for(let j=0;j<(preview?.limit??cursor);j++)peakUsage=Math.max(peakUsage,rows[j][8]?.total||0)
 const parent=$('feed'),scroll=parent.scrollTop
 parent.replaceChildren()
 const limit=preview?.limit??cursor,through=preview?.through??state.time
 function playRow(row,event){
  if(preview?.event===event)row.style.background='#21405a'
  row.onclick=()=>{
   if(chosen&&state.filter==='returns'){chosen='';resetMap()}
   seek(event[0])
   page=0
   preview=feedPreview(event,limit,through)
  }
 }
 function returnBadge(row,link,showTime){
  const {at,label,reason,direction,inferred,error}=returnDetails(link,agents)
  const text=label+(showTime?' · '+clock(at):'')
  const badge=el('span',row,text,'evidence'+(inferred?' inferred':error?' returnError':''))
  badge.title=direction+' · '+date(at)+' '+clock(at)+'\n'+reason
  row.title=(row.title?row.title+'\n':'')+badge.title+'\nClick to replay the round trip.'
 }
 // A separate listing of the same requests, ordered by return time. No
 // second token meter or event is generated for these visual cues.
 if(state.filter==='returns'){
  for(let i=find(through,returns)-1;i>=0&&parent.childElementCount<100;i--){
   const [at,link]=returns[i]
   const row=el('button',parent,'')
   el('i',row,'','dot').style.color=flowColors[returnStyle(link)]
   el('strong',row,returnDetails(link,agents).direction)
   el('time',row,clock(at)).title=date(at)
   returnBadge(row,link,false)
   const ms=at-link.request[0]
   el('small',row,'Requested '+date(link.request[0]).slice(5)+' '+clock(link.request[0])+' · '+(ms<1000?ms+'ms':Math.round(ms/1000)+'s'))
   playRow(row,link.request)
  }
 }else for(let i=limit-1;i>=0&&parent.childElementCount<100;i--){
  const [t,a,k,b,v,files]=rows[i]
  if(state.filter==='scripts'?!rows[i][7]:state.filter&&state.filter!==k)continue
  if(purposeMode&&chosen&&chosen!==rows[i][6])continue
  const row=el('button',parent,'')
  el('i',row,'','dot').style.color=flowColors[k]||color(a)
  el('strong',row,flowNames[k]&&b&&agents[a][0]!==agents[b][0]?flowNames[k]+' · '+agents[a][0]+' → '+agents[b][0]:name(a)+(b?' → '+name(b):''))
  if(b)row.title=name(a)+' → '+name(b)
  el('time',row,clock(t)).title=date(t)
  const link=crossEvidence.get(rows[i])
  if(link&&(activityScope==='cross'||link.request===rows[i])){
   const [text,reason]=evidenceText(link,rows[i],agents,state.time)
   const inferred=link.inferred&&(link.request!==rows[i]||visibleLink(rows[i]))
   const badge=el('span',row,text,'evidence'+(inferred?' inferred':''))
   badge.title=reason
   const replay=activityScope==='cross'&&link.request===rows[i]&&visibleLink(rows[i])
   row.title=(row.title?row.title+'\n':'')+reason+(replay?'\nClick to replay the request and follow-up activity.':'')
   if(link.request===rows[i]&&hasReturned(link)&&(!link.back.basis||returns.some(([,l])=>l===link)))returnBadge(row,link,true)
  }
  const action=(purposeMode||guestView||activityScope==='cross')&&!b&&rows[i][6]!=='Collaboration'?rows[i][6]:kinds[k]
  const detail=guestView?[action,files.length?files.length+(files.length===1?' object':' objects'):'']:
   [device.hidden?agents[a][4]:deviceMenu.title(agents[a][4]),agents[a][1],action,rows[i][7]||toolName(v),files.map(f=>f.label||f).join(', ')]
  const info=el('small',row,detail.filter(Boolean).join(' · '))
  const model=rows[i][10]
  if(model){
   const badge=el('span',info,model,'eventModel')
   badge.style.setProperty('--model-color',color(a))
   badge.title=model==='Auto'?'Automatic selection · Actual model unreported':'Model reported for this event'
   info.prepend(badge)
  }else info.title='No model was reported for this event.'
  tokenMeter(row,rows[i][8],peakUsage,preview?.event===rows[i])
  playRow(row,rows[i])
 }
 if(!parent.children.length)el('div',parent,'No matching events. Try replay or a longer time range.','empty')
 parent.scrollTop=scroll
}
function canvas(id){
 const el=$(id),w=el.clientWidth,h=el.clientHeight,d=devicePixelRatio
 if(el.width!==Math.round(w*d)||el.height!==Math.round(h*d)){el.width=Math.round(w*d);el.height=Math.round(h*d)}
 const c=el.getContext('2d');c.setTransform(d,0,0,d,0,0);c.clearRect(0,0,w,h)
 return [c,w,h]
}
const track=$('track'),barTip=$('barTip'),barGuide=$('barGuide')
let barData=null,barX=null
function hideBar(){
 barX=null
 barTip.hidden=barGuide.hidden=true
}
function showBar(){
 if(barX===null||!barData)return
 const {from,to,bins}=barData,rect=track.getBoundingClientRect()
 const x=barX-rect.left
 if(x<0||x>rect.width||!rect.width)return hideBar()
 const i=Math.min(bins.length-1,Math.floor(x*bins.length/rect.width))
 const b=bins[i],step=(to-from)/bins.length
 const left=Math.ceil(from+i*step),right=i===bins.length-1?to:Math.ceil(from+(i+1)*step)
 const timeText=t=>clock(t)+(step<1000?'.'+String(new Date(t).getMilliseconds()).padStart(3,'0'):'')
 const fmt=n=>n.toLocaleString('en-US')
 $('barTime').textContent=date(left)+'  '+timeText(left)+' – '+(date(left)===date(right)?'':date(right)+'  ')+timeText(right)
 $('barEvents').textContent=fmt(b.count)
 $('barTokens').textContent=b.samples?fmt(b.total):b.count?'Unavailable':'0'
 $('barCache').textContent=cacheHitRate(b)
 barTip.hidden=barGuide.hidden=false
 barGuide.style.left=(i*rect.width/bins.length)+'px'
 barGuide.style.width=rect.width/bins.length+'px'
 barTip.style.left=Math.max(8,Math.min(innerWidth-barTip.offsetWidth-8,barX-barTip.offsetWidth/2))+'px'
 const top=track.parentElement.getBoundingClientRect().top
 barTip.style.top=(top>barTip.offsetHeight+10?top-barTip.offsetHeight-8:rect.bottom+8)+'px'
}
// Use the same full-width coordinate system as the bars, including the endpoints.
const slider=$('seek')
let scrubbing=null
function scrub(e){
 if(scrubbing?.id!==e.pointerId)return
 const rect=track.getBoundingClientRect()
 const fraction=Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width))
 if(scrubbing.fraction===fraction)return
 scrubbing.fraction=fraction
 slider.value=Math.round(100000*fraction)
 seekTimeline(fraction,scrubbing.playing)
}
slider.addEventListener('pointerdown',e=>{
 if(!e.isPrimary||e.button!==0||scrubbing)return
 e.preventDefault();slider.focus({preventScroll:true})
 // Hold the playhead throughout the gesture, even over the last bin.
 scrubbing={id:e.pointerId,playing:state.live||state.playing||endedPlaying}
 slider.setPointerCapture(e.pointerId)
 scrub(e)
})
track.addEventListener('pointermove',e=>{
 if(scrubbing)scrub(e)
 barX=e.clientX;showBar()
})
function finishScrub(e){
 if(!scrubbing||e.type!=='blur'&&scrubbing.id!==e.pointerId)return
 if(e.type==='pointerup')scrub(e)
 const {id}=scrubbing
 scrubbing=null
 if(slider.hasPointerCapture(id))slider.releasePointerCapture(id)
}
for(const type of ['pointerup','pointercancel','lostpointercapture'])slider.addEventListener(type,finishScrub)
window.addEventListener('blur',finishScrub)
track.addEventListener('pointerleave',hideBar)
track.addEventListener('pointercancel',hideBar)
track.addEventListener('pointerup',e=>{if(e.pointerType==='touch')hideBar()})
window.addEventListener('blur',hideBar)
window.addEventListener('scroll',hideBar)
function timeline(){
 const [c,w,h]=canvas('bars'),n=Math.max(1,Math.floor(w/5))
 // Playback only moves the playhead. Reuse counts until the range or data changes.
 if(barData?.rows!==rows||barData.bins.length!==n||end-barData.to>=1000||barData.to>end)
  barData={rows,from:start,to:end,bins:timelineBins(rows,start,end,n)}
 const stats=barData.bins
 showBar()
 const ratio=(state.time-start)/(end-start),step=w/n
 const events=Math.max(...stats.map(b=>b.count)),tokens=Math.max(...stats.map(b=>b.total))
 $('eventPeak').textContent='0–'+usageText(events)
 $('tokenPeak').textContent=stats.some(b=>b.samples)?'0–'+usageText(tokens):'Unavailable'
 // Align both measurements on the same time bin, with independent peaks.
 const mid=Math.floor(h/2),span=mid-4
 c.fillStyle='#38516a'
 c.fillRect(0,mid,w,1)
 for(const [i,b] of stats.entries()){
  if(!b.count)continue
  const x=Math.round((i+.5)*step-1.5),played=i/n<=ratio
  const height=Math.max(2,Math.round(span*b.count/events))
  c.fillStyle=b.link?'#ffbe77':played?'#68afe1':'#385674'
  c.fillRect(x,mid-1-height,3,height)
  if(!b.samples||!b.total)continue
  c.fillStyle=played?'#50d9b2':'#286558'
  c.fillRect(x,mid+2,3,Math.max(2,Math.round(span*b.total/tokens)))
 }
 c.fillStyle='#bdeaff';c.fillRect(Math.min(w-2,ratio*w),0,2,h)
 $('range').replaceChildren()
 const ticks=w>570?5:2
 for(let i=0;i<=ticks;i++){
  const t=start+(end-start)*i/ticks
  el('span',$('range'),(end-start>hour*12?date(t).slice(5)+' ':'')+clock(t))
 }
}
// Only instance IDs and observed communication participate in positioning.
let previousTopology='',positions=new Map()
function placeAgents(nodes,edges){
 const width=graph.clientWidth,height=graph.clientHeight
 const key=[width,height,...nodes.map(n=>n.id),...edges.map(e=>e.from.id+'>'+e.to.id).sort()].join('|')
 if(key===previousTopology){
  for(const n of nodes)Object.assign(n,positions.get(n.id))
  return
 }
 const peers=new Map(nodes.map(n=>[n.id,new Set()]))
 for(const {from,to} of edges){
  peers.get(from.id).add(to.id)
  peers.get(to.id).add(from.id)
 }
 const count=nodes.length
 const spacing=Math.sqrt(width*Math.max(130,height-95)/Math.max(count,1))
 const radius=Math.min(32,Math.max(5,spacing*.112))
 const halfW=Math.max(20,width/2-Math.max(66,radius*2.5))
 const halfH=Math.max(20,height/2-50-radius*1.9)
 const ranked=[...nodes].sort((a,b)=>peers.get(b.id).size-peers.get(a.id).size)
 ranked.forEach((n,i)=>{
  const angle=i*2.399963
  const d=count===1?0:Math.sqrt((i+.15)/count)
  n.x=Math.cos(angle)*d*halfW
  n.y=Math.sin(angle)*d*halfH
  n.r=radius*(1+Math.min(.45,peers.get(n.id).size*.055))
 })
 // Relax the same graph to the same coordinates on each refresh.
 const gap=Math.min(166,spacing*.83)
 for(let pass=0;pass<95;pass++){
  for(const n of nodes){
   const pull=peers.get(n.id).size
   n.dx=-n.x*(.004+Math.min(.055,pull*.003))
   n.dy=-n.y*(.004+Math.min(.055,pull*.003))
  }
  for(let i=0;i<count;i++)for(let j=0;j<i;j++){
   const a=nodes[i],b=nodes[j]
   const x=a.x-b.x,y=(a.y-b.y)*1.35
   const distance=Math.hypot(x,y)||.01
   const connected=peers.get(a.id).has(b.id)
   const force=.17*Math.max(0,gap-distance)+.009*gap*gap/(distance+10)
       -(connected?.043*Math.max(0,distance-gap*.92):0)
   const dx=x/distance*force,dy=y/distance*force*.74
   a.dx+=dx;a.dy+=dy;b.dx-=dx;b.dy-=dy
  }
  for(const n of nodes){
   const cool=1-pass/110
   n.x=Math.max(-halfW,Math.min(halfW,n.x+n.dx*cool))
   n.y=Math.max(-halfH,Math.min(halfH,n.y+n.dy*cool))
  }
 }
 positions=new Map()
 for(const n of nodes){
  n.x+=width/2;n.y+=height/2
  positions.set(n.id,{x:n.x,y:n.y,r:n.r})
 }
 previousTopology=key
}
function pulseDuration(){
 if(preview)return preview.times?1500:2600
 return state.live?7500:Math.max(1700,replaySpeed*1200)
}
// At high speeds thousands of calls may share one frame. Sample only the
// moving lights, keeping separate time slots for communication and tools.
function visiblePulses(){
 if(preview?.times){
  const link=crossEvidence.get(preview.event)
  return row=>crossEvidence.get(row)===link&&preview.times.has(row[0])&&pulseAge(row[0])<pulseDuration()
 }
 if(preview)return row=>row===preview.event
 const duration=pulseDuration(),cutoff=objectClock()-duration
 if(state.live||replaySpeed<=256||cursor-find(cutoff-1)<=192)return row=>row[0]>=cutoff
 const slots=new Set()
 return row=>{
  if(row[0]<cutoff)return false
  const slot=2*Math.floor(row[0]/(duration/96))+(row[3]?1:0)
  if(slots.has(slot))return false
  slots.add(slot)
  return true
 }
}
let statsFor=()=>''
function linksToHub(edges,hub){return [...edges.values()].some(e=>e.to===hub||e.from===hub)}
function arrange(){
 statsFor=callStats(rows,cursor,id=>agents[id][0])
 branchMode()
 if(purposeMode){purposeGraph();return}
 pages.style.display='none'
 $('detail').hidden=false
 $('detail').textContent=state.agent?'Back to sessions':branchView.id?'All branches':'Back to overview'
 $('detail').title=$('detail').textContent
 $('detail').classList.toggle('overview',!state.agent&&!branchView.id)
 $('detail').onclick=()=>{
  if(!state.agent&&branchView.id)return inspectBranch('')
  if(!state.agent)return changeView(true)
  const family=agents[state.agent][0]
  select(state.project,'',true)
  collapsed.delete(family)
 }
 const byId=new Map(),edges=new Map(),models=new Map()
 const pulse=visiblePulses()
 function hubFor(id){
  const family=agents[id][0]
  if(!models.has(family))models.set(family,{id:family,family,model:true,count:0,col:color(id),objects:new Map(),unresolved:[],sessions:[],internal:0,measure:{value:null,share:null}})
  return models.get(family)
 }
 function agent(id){
  if(byId.has(id))return byId.get(id)
  const [family,p,recordedParent,role]=agents[id]
  const parent=subParents?.get(id)
  const parentId=parent&&parent.since<=state.time?parent.id:recordedParent
  const hub=hubFor(id)
  const n={id,p,hub,family,parentId,role,spawnedBy:new Set(),count:0,objects:new Map(),unresolved:[],col:color(id)}
  hub.sessions.push(n)
  byId.set(id,n)
  return n
 }
 function visible(n){
  return state.agent||isExpanded(n.hub.id)?n:n.hub
 }
 for(let i=0;i<cursor;i++){
  const [t,a,k,b,v,files]=rows[i],n=agent(a)
  n.count++;n.hub.count++;n.lastAt=n.hub.lastAt=t
  n.lastKind=k
  countModel(n,rows[i]);countModel(n.hub,rows[i])
  const from=visible(n)
  const active=pulse(rows[i])
  if(k==='failure'&&active)(from.failed??=[]).push(t)
  if(b){
   const cli=b.startsWith('cli:')
   if(!cli&&scopeMembers&&!scopeMembers.has(b))continue
   // Show the inferred route only after the receiving activity is visible.
   // It is never a parent, a spawn, a usage transfer or a replacement ID.
   const link=cli&&activityScope==='cross'?visibleLink(rows[i]):null
   const inferred=!!(link?.inferred&&(!scopeMembers||scopeMembers.has(link.recipient)))
   const dest=inferred?agent(link.recipient):cli?hubFor(b):agent(b)
   const to=cli&&!inferred?dest:visible(dest)
   if(inferred)dest.followUp=link
   dest.lastAt=t
   if(!cli)dest.hub.lastAt=t
   if(k==='spawn')dest.spawnedBy.add(a)
   if(from===to){
    from.internal=(from.internal||0)+1
    if(active)(from.internalTimes??=[]).push(t)
   }else{
    const key=from.id+'>'+to.id+'|'+k+(inferred?'?':'')
    const col=activityScope==='cross'&&agents[a][0]!==agents[b][0]?(inferred?'#ffc083':'#77dfc6'):flowColors[k]||'#ffbd75'
    if(!edges.has(key))edges.set(key,{from,to,weight:0,messages:[],kind:k,col,inferred})
    const edge=edges.get(key)
    edge.weight++
    if(active)edge.messages.push(t)
   }
  }
  if(k==='tool'){
   const action=toolName(v)
   if(!files.length&&active)from.unresolved.push({t,action})
   for(const item of files){
    const object=typeof item==='string'?{type:'file',key:a+'/'+item,label:item}:item
    let target=from.objects.get(object.key)
    if(!target){
     target={...object,pulses:[],count:0}
     from.objects.set(object.key,target)
    }
    target.t=t;target.action=action;target.count++
    if(active)target.pulses.push({t,action})
   }
  }
 }
 for(const {link,from:target,to:caller,kind,active} of returnPaths()){
  // A recorded CLI exit belongs to the requested agent family. Do not
  // promote a guessed session to an explicitly identified recipient.
  const origin=link.back.basis?.[1]||target
  const from=origin.startsWith('cli:')?hubFor(origin):visible(agent(origin))
  const to=visible(agent(caller))
  const key=from.id+'>'+to.id+'|'+kind
  if(!edges.has(key))edges.set(key,{from,to,kind,col:flowColors[kind],weight:0,backs:[],inferred:link.back.inferred})
  const edge=edges.get(key)
  edge.weight++
  if(active)edge.backs.push(link)
 }
 linkSessions(byId)
 if(!state.agent){
  // Never import a hidden parent's other work to recognise a child.
  if(subParents)for(const n of byId.values()){
   n.outsideParent=!!n.parentId&&!byId.has(n.parentId)&&subParents.has(n.id)
  }
  const usage=branchMetrics(byId,rows,cursor)
  const order=[...byId.values()].filter(n=>!n.parent)
  for(const n of order){
   n.rootId=n.parent?.rootId||n.id
   n.usage=usage.get(n.id)
   n.mark=subagentMark(n)
   for(const child of n.children)order.push(child)
  }
  graphMeasures(byId,$('branchMetric').value,branchView.id)
  renderBranches(byId)
 }
 layout=state.agent?[...byId.values(),...[...models.values()].filter(h=>linksToHub(edges,h))]:[...models.values()]
 links=[...edges.values()]
 if(!state.agent){
  for(const hub of models.values()){
   if(!isExpanded(hub.id))continue
   for(const n of hub.sessions){
    n.col=depthColors[!n.depth&&(n.parent||n.outsideParent)?2:Math.min(n.depth,3)]
    layout.push(n)
   }
  }
 }
 layout.sort((a,b)=>a.id.localeCompare(b.id))
 sessionLegend(layout)
 if(!state.agent&&layout.length){
  // A single selected branch has a concrete lead. Put it at the center
  // so fan-out links no longer cross the model's aggregate count.
  const root=byId.get(branchView.id)
  const lead=root&&models.size===1&&isExpanded(root.family)?root:null
  if(lead)layout=layout.filter(n=>!n.model)
  placeSwarm([...models.values()],graph.clientWidth,graph.clientHeight,lead)
 }
 else placeAgents(layout,links)
 const placed=new Map()
 for(const n of layout){
  const shown=recentObjects([...n.objects.values()].sort((a,b)=>b.t-a.t))
  n.satellites=[]
  for(const [j,target] of shown.entries()){
   let node=placed.get(target.key)
   if(!node){
    const angle=shown.length===1?-.65:Math.PI+(j+.15)*Math.PI/(shown.length-.7)
    const dist=n.r*(n.model?2.65:layout.length===1?4.6:2.05)
    node={...target,r:Math.min(12,dist*.85/Math.max(1,shown.length-1)),x:n.x+dist*Math.cos(angle),y:n.y+dist*.82*Math.sin(angle),
          col:target.type==='terminal'?palette.Terminal:palette.File}
    n.satellites.push(node)
    placed.set(target.key,node)
   }else{
    node.count+=target.count
    if(target.t>node.t){node.t=target.t;node.action=target.action}
   }
   links.push({from:n,to:node,col:node.col,pulses:target.pulses})
  }
  const visibleKeys=new Set(shown.map(obj=>obj.key))
  for(const obj of n.objects.values()){
   if(!visibleKeys.has(obj.key))n.unresolved.push(...obj.pulses)
  }
 }
 $('stats').replaceChildren()
}
// Allocate each family a region proportional to its visible population.
function placeSwarm(hubs,w,h,lead){
 const groups=hubs.map(n=>({n,children:isExpanded(n.id)?n.sessions:[]}))
 for(const g of groups)g.weight=5+g.children.length**.85
 groups.sort((a,b)=>b.weight-a.weight||a.n.id.localeCompare(b.n.id))
 function pack(items,x,y,width,height){
  if(items.length>1){
   const sum=items.reduce((s,g)=>s+g.weight,0)
   let k=1,left=items[0].weight
   while(k<items.length-1&&left+items[k].weight*.5<sum/2)left+=items[k++].weight
   const frac=Math.min(.78,left/sum),horizontal=width>=height
   const dx=horizontal?width*frac:0,dy=horizontal?0:height*frac
   pack(items.slice(0,k),x,y,dx||width,dy||height)
   pack(items.slice(k),x+dx,y+dy,width-dx,height-dy)
   return
  }
  const {n,children}=items[0],count=children.length
  const size=Math.min(width,height)
  n.labelWidth=Math.max(24,Math.min(124,width-14))
  n.x=x+width/2;n.y=y+height/2-(count?0:12)
  n.r=Math.max(12,Math.min(size*(count?.085:.145),18+Math.log2(n.count+1)*1.55))
  if(!count)return
  sessionOrbits(n,width,height,lead)
  if(lead)Object.assign(lead,{lead:true,x:n.x,y:n.y,r:n.r,orbits:n.orbits})
 }
 pack(groups,6,50,w-12,h-68-$('legend').offsetHeight)
}
let hovered=null
// Keep only arrows actually painted this frame. Layout objects are rebuilt
// during playback, so match the direction and kind by stable endpoint names.
const arrows=[]
const endpoint=n=>n.id??n.family??n.purpose
function arrowFocused(a,b,kind,inferred=false){
 return hovered?.arrow&&hovered.kind===kind&&hovered.inferred===inferred&&
  endpoint(hovered.from)===endpoint(a)&&endpoint(hovered.to)===endpoint(b)
}
function markArrow(c,path,from,to,kind,col,caption,inferred=false){
 const head=path(.64)
 arrows.push({arrow:true,head,path,from,to,kind,col,inferred})
 flowMark(c,path,kind,col,caption,head)
}
// Curve distance is needed only on pointer movement. Use the same trimmed
// path as the travelling light, with a screen-space tolerance at every zoom.
function arrowAt(x,y,heads){
 const z=state.zoom,limit=heads?Math.max(8,10/z):4/z
 let closest,best=limit*limit
 for(const arrow of arrows){
  if(heads){
   const [a,b]=arrow.head,d=(a-x)**2+(b-y)**2
   if(d<best){closest=arrow;best=d}
   continue
  }
  const steps=Math.ceil(20*Math.max(1,Math.sqrt(z)))
  let [a,b]=arrow.path(0)
  for(let i=1;i<=steps;i++){
   const [u,v]=arrow.path(i/steps),dx=u-a,dy=v-b
   const t=Math.max(0,Math.min(1,((x-a)*dx+(y-b)*dy)/(dx*dx+dy*dy||1)))
   const d=(x-a-t*dx)**2+(y-b-t*dy)**2
   if(d<best){closest=arrow;best=d}
   a=u;b=v
  }
 }
 return closest
}
function highlightArrow(c){
 if(!hovered?.arrow)return
 const edge=arrows.find(e=>arrowFocused(e.from,e.to,e.kind,e.inferred))
 if(!edge){hovered=null;graph.style.cursor='';return}
 const {path,from,to,kind,head,inferred}=edge
 const col=inferred?'#ffc083':edge.col,z=state.zoom
 c.save()
 c.globalAlpha=1
 c.strokeStyle=c.shadowColor=col;c.shadowBlur=10
 c.lineWidth=2.5/z
 if(inferred||kind==='inferredReturn')c.setLineDash([5,4])
 else c.lineCap='round'
 c.beginPath();c.moveTo(...path(0))
 for(let i=1;i<=48;i++)c.lineTo(...path(i/48))
 c.stroke()
 c.setLineDash([])
 flowMark(c,path,kind,'#ffffff',false,head,Math.max(1.2,1.35/z))
 for(const n of [from,to]){
  c.beginPath();c.arc(n.x,n.y,n.r+4/z,0,Math.PI*2)
  c.lineWidth=2.6/z;c.strokeStyle=col;c.stroke()
  c.lineWidth=1/z;c.strokeStyle='#f0ffff';c.stroke()
 }
 c.restore()
}
// Fan out from the source rim with a single bend. Short branches stay shallow.
function objectRoute(c,a,b,col,active,focus){
 const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy)||1
 const bend=Math.min(36,len*.16)*Math.tanh(dy/Math.max(32,len*.62))*Math.sign(dx)
 const mx=(a.x+b.x)/2-dy/len*bend,my=(a.y+b.y)/2+dx/len*bend
 const start=Math.min(.45,a.r/(Math.hypot(mx-a.x,my-a.y)||1))
 const end=Math.min(.45,b.r/(Math.hypot(mx-b.x,my-b.y)||1))
 const x0=a.x+(mx-a.x)*start,y0=a.y+(my-a.y)*start
 const x1=b.x+(mx-b.x)*end,y1=b.y+(my-b.y)*end
 c.save()
 c.globalAlpha=Math.min(a.opacity??1,b.opacity??1)*(focus?.85:active?.75:.36)
 c.strokeStyle=col;c.lineWidth=active?1.7:1.1
 c.beginPath();c.moveTo(x0,y0);c.quadraticCurveTo(mx,my,x1,y1);c.stroke();c.restore()
 return t=>{
  const v=1-t
  return [v*v*x0+2*v*t*mx+t*t*x1,v*v*y0+2*v*t*my+t*t*y1]
 }
}
function route(c,a,b,col,active,focus,dense,bend,inferred=false){
 const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy)||1
 const k=bend*Math.min(72,len*.19)/len
 const mx=(a.x+b.x)/2-dy*k,my=(a.y+b.y)/2+dx*k
 const point=t=>{
  const u=(a.r+(len-a.r-b.r)*t)/len,v=1-u
  return [v*v*a.x+2*u*v*mx+u*u*b.x,v*v*a.y+2*u*v*my+u*u*b.y]
 }
 c.save();c.globalAlpha=Math.min(a.opacity??1,b.opacity??1)*(focus?.8:active?.55:dense?.18:.27)
 if(inferred){c.setLineDash([5,4]);c.globalAlpha=Math.max(c.globalAlpha,.54)}
 c.strokeStyle=inferred?'#ffc083':col;c.lineWidth=active?1.65:inferred?1.35:1
 c.beginPath();c.moveTo(a.x,a.y);c.quadraticCurveTo(mx,my,b.x,b.y);c.stroke();c.restore()
 return point
}
function activity(c,node,col,f){
 if(f<0||f>=1)return
 const angle=f*Math.PI*2
 c.save();c.strokeStyle=col;c.lineCap='round';c.lineWidth=2
 c.shadowColor=col;c.shadowBlur=8;c.globalAlpha=Math.min(1,(1-f)*6)
 for(const offset of [0,Math.PI]){
  c.beginPath();c.arc(node.x,node.y,node.r+5,angle+offset,angle+offset+1.25);c.stroke()
 }
 c.restore()
}
function comet(c,circle,path,f,col,text,target,travel){
 if(f<0||f>=1)return
 trackLanding(target,(1-f)*travel)
 const t=f*(1.22-.22*f),[x,y]=path(t)
 c.save()
 for(let j=12;j>0;j--){
  const u=t-j*.014
  if(u<0)continue
  c.globalAlpha=(1-j/13)**1.5
  circle(...path(u),3.4-j*.21,col)
 }
 c.globalAlpha=1;c.shadowColor=col;c.shadowBlur=13
 circle(x,y,4,col);circle(x,y,1.9,'#ffffff');c.shadowBlur=0
 if(f<.22){
  const q=f/.22
  c.globalAlpha=.92*(1-q);c.lineWidth=1.6
  circle(...path(0),4+q*15,null,col)
 }
 c.restore()
 hits.push({x,y,w:7,h:7,action:true,text})
}

function subagentTip({count,tokens},measure,field){
 if(!count)return 'No linked subagents'
 const amount=tokens==null?'Token usage unavailable':exactNumber(tokens)+' tokens'
 const parts=[count+(count===1?' subagent':' subagents'),amount]
 if(graphMetric(field)!=='tokens')parts.push(measureTip({value:measure.delegated},field))
 if(measure.value>0&&(graphMetric(field)!=='tokens'||tokens!=null))parts.push(shareLabel(measure))
 return parts.join(' · ')
}
function hubTip(n,field,open){
 if(!n.sessions.length)return n.id+' · Delegation target · Session unknown'+statsFor(n.id)
 const sessions=n.sessions.length+(n.sessions.length===1?' session':' sessions')
 const internal=n.internal?' · Internal messages '+n.internal+'×':''
 const details=n.subagents?'\n'+measureTip(n.measure,field)+'\n'+subagentTip(n.subagents,n.measure,field):''
 return n.id+' · '+sessions+' · '+exactNumber(n.count)+' events'+internal+
  details+modelDetails(n)+statsFor(n.id)+'\nClick to '+(open?'collapse':'expand')
}
function sessionTip(n){
 const level=n.outsideParent?'Subagent · Parent outside view':n.parent&&!n.depth?'Subagent · Unknown level':n.depth===1?'Top level · No recorded parent':n.depth===2?'Subagent · Level 2':
  n.depth?'Nested subagent · Level '+n.depth:'Unknown level · '+n.reason
 const lines=[name(n.id)+' · '+level+modelDetails(n)]
 if(!device.hidden)lines.push(deviceMenu.title(agents[n.id][4]))
 if(n.followUp){
  const [status,reason]=evidenceText(n.followUp,n.followUp.first,agents,state.time)
  lines.push(status,reason)
 }
 if(n.parent)lines.push('Parent  '+name(n.parent.id))
 if(n.children.length&&n.usage?.members!==n.children.length+1)lines.push('Direct subagents  '+n.children.length)
 if(n.usage){
  const {own,total,members}=n.usage
  const field=$('branchMetric').value
  if(members>1){
   const tokens=total.samples>own.samples?total.tokens-(own.tokens??0):null
   lines.push('Branch · '+measureTip(n.branchMeasure,field),subagentTip({count:members-1,tokens},n.branchMeasure,field))
  }
  lines.push('Session · '+measureTip({value:metricValue(own,graphMetric(field))},field))
  lines.push(exactNumber(own.events)+' events · '+exactNumber(own.tools)+' tool calls'+(own.samples?' · '+usageText(own.tokens)+' tokens':''))
  const top=topPurposes(own).slice(0,2)
  if(top.length)lines.push((n.mark?'Top tools  ':'')+top.map(([p,count])=>p+' '+count).join(' · '))
  else if(n.mark)lines.push(n.mark==='Collaboration'?'Message activity · No visible tool calls':
   own.events?'No visible tool calls':'Recipient only · No visible tool calls')
 }else lines.push(exactNumber(n.count)+(n.count===1?' event':' events'))
 lines.push('Last activity  '+date(n.lastAt)+' '+clock(n.lastAt))
 if(!guestView)lines.push(n.p,n.id.split('/')[0])
 return subagentSummary(n)+lines.join('\n')
}

// Static links are evidence of delegation. Only actual events get comets.
function drawTree(c){
 const id=branchView.highlight||hovered?.id
 const focus=id&&layout.find(n=>!n.model&&n.id===id)
 highlightBranch(focus)
 const branch=new Set()
 if(focus){
  branch.add(focus)
  for(const n of branch)for(const child of n.children)branch.add(child)
  for(let n=focus.parent;n;n=n.parent)branch.add(n)
 }
 for(const n of layout)for(const {rx,ry,depth} of n.orbits||[]){
  c.beginPath();c.ellipse(n.x,n.y,rx,ry,0,0,Math.PI*2)
  c.strokeStyle=depthColors[depth]+'36';c.lineWidth=1
  c.setLineDash(depth?[]:[3,5]);c.stroke();c.setLineDash([])
 }
 for(const n of layout){
  if(!n.parent)continue
  const a=isExpanded(n.parent.family)?n.parent:n.parent.hub
  if(a===n.hub||!Number.isFinite(a.x))continue
  const lit=branch.has(n)&&branch.has(n.parent)
  c.save()
  c.globalAlpha=Math.min(a.opacity,n.opacity)*(lit?.88:focus?.055:.27)
  c.lineWidth=lit?1.75:1
  c.strokeStyle=n.col
  c.beginPath();c.moveTo(a.x,a.y)
  if(a.hub===n.hub){
   // Start radially, then fan out into the child's sector.
   const bend=Math.min(.52,Math.hypot(n.x-a.x,n.y-a.y)/Math.max(1,Math.hypot(a.x-n.hub.x,a.y-n.hub.y))*.38)
   c.quadraticCurveTo(a.x+(a.x-n.hub.x)*bend,a.y+(a.y-n.hub.y)*bend,n.x,n.y)
  }else c.lineTo(n.x,n.y)
  c.stroke();c.restore()
 }
 return {branch,focus}
}

function draw(){
 const [c,w,h]=canvas('graph')
 const z=state.zoom
 hits=[]
 arrows.length=0
 c.fillStyle='#97b9dc18'
 for(let x=12;x<w;x+=24)for(let y=12;y<h;y+=24)c.fillRect(x,y,1,1)
 c.save()
 c.translate(w/2+state.x,h/2+state.y);c.scale(z,z);c.translate(-w/2,-h/2)
 function circle(x,y,r,fill,stroke){
  c.beginPath();c.arc(x,y,r,0,Math.PI*2)
  if(fill){c.fillStyle=fill;c.fill()}
  if(stroke){c.strokeStyle=stroke;c.stroke()}
 }
 function label(text,x,y,col,font='12px',maxWidth=170){
  c.font=font+' -apple-system,sans-serif';c.textAlign='center'
  const width=Math.min(maxWidth,c.measureText(text).width)
  c.fillStyle='#0c1621bf';c.beginPath();c.roundRect(x-width/2-4,y-12,width+8,17,4);c.fill()
  c.fillStyle=col;c.fillText(text,x,y,maxWidth)
 }
 paintDepartures(c,circle,label)
 if(purposeMode){paintPurpose(c,w,h,circle,label);c.restore();return}
 const duration=pulseDuration()
 function particle(x,y,col,action){
  c.shadowColor=col;c.shadowBlur=10
  circle(x,y,3.5,col);circle(x,y,1.4,'#efffff')
  c.shadowBlur=0
  if(action)hits.push({x,y,w:7,h:7,text:action,action:true})
 }
 const {branch,focus}=state.agent?{branch:new Set()}:drawTree(c)
 const field=$('branchMetric').value
 const captions=[]
 for(const {from:a,to:b,col,weight,pulses,kind,inferred,messages=[],backs} of links){
  const returning=backs?.some(link=>returnAge(link)<duration)
  const active=returning||messages.some(t=>pulseAge(t)<duration)||Boolean(pulses?.some(p=>pulseAge(p.t)<duration))
  const focus=hovered?.id&&(hovered.id===a.id||hovered.id===b.id)||arrowFocused(a,b,kind,inferred)
  // drawTree already connects parent and child sessions.
  if(!active&&!focus&&!state.agent&&kind!=='dispatch'&&(b.parent===a||a.parent===b))continue
  if(pulses)b.wire=(ctx,end)=>route(ctx,a,end,col,false,false,false,.85)
  const bend=kind==='returnError'?1.5:kind==='inferredReturn'?1.9:weight?1:.85
  const path=route(c,a,b,col,active,focus,layout.length>10&&!pulses&&kind!=='dispatch',bend,inferred)
  if(active)activity(c,a,col,(returning?returnAge(backs.at(-1)):pulseAge(messages.at(-1)??pulses.at(-1).t))/duration)
  for(const p of pulses||[])comet(c,circle,path,pulseAge(p.t)/duration,palette.Action,p.action+' → '+b.label,b,duration)
  if(flowNames[kind]&&(active||focus||kind==='dispatch'||backs)){
   const [x,y]=path(.5)
   const caption=active&&!captions.some(([px,py])=>Math.abs(px-x)<78&&Math.abs(py-y)<41)
   if(caption)captions.push([x,y])
   markArrow(c,path,a,b,kind,col,caption,inferred)
  }
  for(const link of backs||[]){
   const {at,label,direction}=returnDetails(link,agents)
   comet(c,circle,path,returnAge(link)/duration,col,label+' · '+clock(at)+'\n'+direction,b,duration)
  }
  for(const t of messages){
   const info=(inferred?'Inferred session · ':'')+(flowNames[kind]||'Activity')+' · '+clock(t)+'\n'+(a.model?a.id:name(a.id))+' → '+(b.model?b.id:name(b.id))
   comet(c,circle,path,pulseAge(t)/duration,col,info,b,duration)
  }
 }
 highlightArrow(c)
 for(const n of layout){
  for(const child of n.satellites){
   c.globalAlpha=child.opacity
   objectIcon(c,child)
  }
  const {x,y,r,col}=n
  const recent=Math.exp(-Math.max(0,objectClock()-n.lastAt)/(duration*2))
  const lit=branch.has(n)
  const opacity=n.opacity*(branch.size&&!lit&&!n.model ? .37 : 1)
  const compact=n.mark&&compactActivity(r)
  c.globalAlpha=opacity*(n.model||lit?1:.16+.84*recent)
  const glow=c.createRadialGradient(x,y,0,x,y,r*2.4)
  glow.addColorStop(0,col+(n.model?'47':'92'));glow.addColorStop(1,col+'00')
  circle(x,y,r*2.4,glow)
  if(!compact)circle(x,y,r*1.26,null,col+'55')
  c.globalAlpha=opacity*(n.model||lit||compact?1:.67+.33*recent)
  c.lineWidth=lit?1.9:compact?.8/z:1
  if(n.depth===0)c.setLineDash([3,3])
  circle(x,y,r,'#0c1827',compact&&!lit?col+'78':col)
  c.lineWidth=1;c.setLineDash([])
  if(!compact)circle(x,y,r*.88,col+'1a')
  for(const t of n.failed||[])failedPulse(c,n,pulseAge(t)/duration)
  for(const pulse of n.unresolved){
   const f=pulseAge(pulse.t)/duration
   if(f<0||f>=1)continue
   if(pulse===n.unresolved.at(-1))activity(c,n,palette.Action,f)
   const angle=2*Math.PI*f-Math.PI/2
   const orbit=r*1.34
   for(let j=9;j>0;j--){
    const theta=angle-j*.045
    c.globalAlpha=1-j/10
    circle(x+Math.cos(theta)*orbit,y+Math.sin(theta)*orbit,2,palette.Action)
   }
   c.globalAlpha=1
   particle(x+Math.cos(angle)*orbit,y+Math.sin(angle)*orbit,palette.Action,pulse.action)
  }
  c.globalAlpha=opacity
  if(n.measure)drawMeasure(c,n,focus,field,label)
  else if(r*z>10){
   c.font='600 '+Math.max(10,r*.62)+'px -apple-system,sans-serif'
   c.textAlign='center';c.fillStyle='#f3faff';c.fillText(n.count,x,y+r*.2,r*1.6)
  }
  if(n.model){
   const open=isExpanded(n.id)
   if(n.internal){
    circle(x,y,r*1.12,null,'#ffbd7588')
    for(const t of n.internalTimes||[]){
     const phase=pulseAge(t)/duration
     if(phase<0||phase>=1)continue
     const angle=phase*Math.PI*2
     circle(x+Math.cos(angle)*r*1.12,y+Math.sin(angle)*r*1.12,3,'#ffbd75')
    }
   }
   const text=n.tip??=hubTip(n,field,open)
   if(hovered?.id===n.id&&!tip.hidden&&tip.textContent!==text)tip.textContent=text
   hits.push({x,y:y+18,w:Math.max(Math.min(42,(n.labelWidth??124)/2),r),h:r+25,node:n,id:n.id,model:true,text})
  }else{
   if(state.agent&&((r*z>=12&&layout.length<20)||layout.length<=8)){
    label(name(n.id),x,y+r+16,col,'600 11px',Math.min(122,5.8*r))
   }
   const text=n.tip??=sessionTip(n)
   if(hovered?.id===n.id&&!tip.hidden&&tip.textContent!==text)tip.textContent=text
   hits.push({x,y,w:Math.max(r+3,8),h:Math.max(r+3,8),node:n,id:n.id,p:n.p,text})
  }
 }
 c.globalAlpha=1
 if(!state.agent){
  drawRanks(c,layout,branch,hits,w,h,$('legend').offsetHeight)
  magnifyActivity(c,focus)
 }
 if(!layout.length)label('No events in this time range',w/2,h/2,'#aabbcf')
 c.restore()
}
function hit(e){
 const w=$('graph').clientWidth,h=$('graph').clientHeight
 const x=(e.offsetX-w/2-state.x)/state.zoom+w/2,y=(e.offsetY-h/2-state.y)/state.zoom+h/2
 const near=n=>Math.abs(n.x-x)<=n.w&&Math.abs(n.y-y)<=n.h
 const head=arrowAt(x,y,true)
 // Nodes and rank labels are drawn over the arrows. Only their visible
 // area, not the extra padding around small dots, should mask a head.
 if(head){
  for(let i=hits.length-1;i>=0;i--){
   const h=hits[i],n=h.node
   if((n&&Math.hypot(n.x-x,n.y-y)<=n.r)||((h.branchLabel||h.object)&&near(h)))return h
  }
  return head
 }
 if(!purposeMode){
  let closest,distance=Infinity
  for(const n of hits){
   if(!n.id||n.model||n.branchLabel||!near(n))continue
   const d=Math.hypot(n.x-x,n.y-y)
   if(d<=n.w&&d<distance){closest=n;distance=d}
  }
  if(closest)return closest
 }
 return hits.find(n=>n.action&&near(n))||[...hits].reverse().find(near)||arrowAt(x,y,false)
}
const graph=$('graph')
graph.onwheel=e=>{
 if(purposeMode||!e.deltaY)return
 e.preventDefault()
 zoom(e.deltaY<0?1.15:1/1.15,e.offsetX-graph.clientWidth/2,e.offsetY-graph.clientHeight/2)
}
graph.onpointerdown=e=>{
 if(!e.isPrimary||e.button!==0)return
 drag={id:e.pointerId,x:e.clientX,y:e.clientY,left:state.x,top:state.y,moved:false}
 graph.setPointerCapture(e.pointerId);tip.hidden=true
}
graph.onpointermove=e=>{
 if(drag){
  if(drag.id!==e.pointerId)return
  const dx=e.clientX-drag.x,dy=e.clientY-drag.y
  if(!drag.moved&&Math.hypot(dx,dy)<5)return
  drag.moved=true
  if(purposeMode)return
  graph.style.cursor='grabbing'
  state.x=drag.left+dx;state.y=drag.top+dy
  updateMapControls()
  return
 }
 const target=hit(e)
 hovered=target
 if(target?.arrow){
  graph.style.cursor='default'
  tip.hidden=true
  return
 }
 graph.style.cursor=target?'pointer':''
 tip.hidden=!target
 if(target){
  tip.textContent=target.text
  tip.classList.toggle('measureTip',!purposeMode&&!state.agent&&Boolean(target.id))
  const width=graph.clientWidth,height=graph.clientHeight,tw=tip.offsetWidth,th=tip.offsetHeight
  let left=e.offsetX+14,top=e.offsetY+12
  if(tip.classList.contains('measureTip')){
   if(left+tw>width-6)left=e.offsetX-tw-14
   // Use the opposite edge on compact screens, leaving the selected dot and
   // the center readout visible even when the pointer is on an inner orbit.
   if(width<800||left<0)top=e.offsetY<height/2?height-th-8:6
   else if(top+th>height-8)top=e.offsetY-th-12
  }
  tip.style.left=Math.max(5,Math.min(left,width-tw-6))+'px'
  tip.style.top=Math.max(5,Math.min(top,height-th-8))+'px'
 }
}
graph.onpointerup=e=>{
 if(!drag||drag.id!==e.pointerId)return
 const click=!drag.moved&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5
 drag=null
 graph.style.cursor=''
 if(!click)return
 const target=hit(e)
 if(!target)return
 if(target.action||target.arrow)return
 if(target.branchLabel&&!branchView.id)return inspectBranch(target.id)
 if(target.object){seek(target.t);return}
 if(target.purpose){
  changePurpose(chosen?'':target.purpose)
  return
 }
 if(target.model){
  if(!purposeMode&&layout.some(n=>n.model&&n.id===target.id&&!n.sessions.length))return
  if(purposeMode)return changeView(false)
  if(isExpanded(target.id)){
   collapsed.add(target.id)
   if(!layout.some(n=>n.model&&isExpanded(n.id)))return changeView(true)
  }else collapsed.delete(target.id)
  resetMap()
 }else select(state.project,target.id)
}
graph.onpointercancel=graph.onlostpointercapture=e=>{
 if(drag?.id===e.pointerId){drag=null;graph.style.cursor=''}
}
graph.onpointerleave=()=>{tip.hidden=true;hovered=null}
$('speed').onchange=()=>{replaySpeed=parseFloat($('speed').value);landings=[];dirty=true}
new ResizeObserver(()=>{dirty=true}).observe(graph)
function frame(t){
 const dt=Math.min(100,t-lastTick);lastTick=t
 if(all.length){
  if(state.live||state.playing||state.time<end||preview)tailMs=0
  else tailMs=Math.min(holdTime+1700,tailMs+dt)
  if(state.live){
   end=state.time=Date.now()
   if(state.window){
    start=end-state.window
    if(rows.length&&rows[0][0]<start)rebuild()
   }
  }
  else if(state.playing&&!scrubbing){
   const nextIndex=find(state.time)
   const nextReturn=find(state.time,returns)
   const next=Math.min(rows[nextIndex]?.[0]??Infinity,returns[nextReturn]?.[0]??Infinity)
   const prev=rows[nextIndex-1]?.[0]
   const last=Math.max(prev??start,returns[nextReturn-1]?.[0]??start)
   if(Number.isFinite(next)&&next-state.time>60000&&state.time-last>objectLifetime())state.time=next-1000
   state.time=Math.min(end,state.time+dt*replaySpeed)
   if(state.time>=end){state.playing=false;endedPlaying=true}
  }
  if(preview){
   preview.started??=t
   preview.elapsed=t-preview.started
   if(preview.times)for(const [when,delay] of preview.times){
    if(delay>preview.elapsed)break
    state.time=when
   }
   if(preview.elapsed>=preview.backDelay){
    state.time=preview.backAt
    if(!preview.arrived){preview.arrived=true;dirty=true}
   }
  }
  const index=find(state.time),backIndex=find(state.time,returns)
  if(dirty||index!==cursor||backIndex!==returnCursor||objectClock()>=nextExpiry){
   returnCursor=backIndex
   cursor=index;dirty=false;nextExpiry=Infinity
   if($('modelsPage').hidden){arrange();joinScene(t);feed()}
   else renderModelUsage(rows,cursor,id=>agents[id]?.[0])
  }
  if($('modelsPage').hidden){animateScene(t);animateGrowth(t)}
  tokenOrbit?.frame(t,!scrubbing&&(state.live||state.playing),!scrubbing&&!state.live&&state.time>=end)
  if(t-lastDraw>130){
   lastDraw=t;timeline()
   $('play').textContent=state.playing?'Ⅱ':'▶'
   $('date').textContent=date(state.time);$('clock').textContent=clock(state.time)
   $('seek').value=(state.time-start)/(end-start)*100000
  }
  if($('modelsPage').hidden)draw()
 }
 requestAnimationFrame(frame)
}
$('legend').style.display='none'
async function boot(){
 const hosted=location.protocol==='https:'||['localhost','127.0.0.1','[::1]'].includes(location.hostname)
 const params=new URLSearchParams(location.search)
 if(!hosted||params.has('local')){
  $('health').textContent='Local only'
  $('cloudMode').hidden=!hosted
  $('sourcePanel').hidden=false
  return mountSources(onLogs)
 }
 // Saved folder permissions can reveal local filenames without another prompt.
 // Never open them implicitly when a cloud page fails to load.
 const ownerMode=params.has('owner')
 if(ownerMode){
  $('cloudTitle').textContent='Owner access'
  $('cloudStatus').textContent='Checking access…'
  $('cloudPublic').hidden=false
 }else{
  // Show the dashboard itself while Firestore loads, with no account prompt.
  document.body.classList.add('guest','connecting')
  document.body.classList.remove('welcome')
  $('dashboard').inert=$('toolbar').inert=true
  $('manage').textContent='Public'
  $('date').textContent=date(state.time)
  $('clock').textContent=clock(state.time)
  rebuild()
 }
 $('cloudPanel').hidden=false
 try{
  const [response,{mountCloud}]=await Promise.all([
   fetch('./firebase-config.json',{cache:'no-store',signal:AbortSignal.timeout(5000)}),
   import('./cloud.mjs?v=15-returns')
  ])
  const config=response.ok?await response.json():null
  if(!config?.projectId||!config.apiKey||!config.appId||config.authDomain!==config.projectId+'.firebaseapp.com')
   throw Error('Missing cloud configuration')
  await mountCloud(config,{range,onLogs,size:()=>all.length,ownerMode})
 }catch{
  document.body.classList.remove('connecting')
  document.body.classList.add('welcome')
  $('dashboard').inert=$('toolbar').inert=false
  $('health').textContent='Cloud unavailable'
  $('cloudStatus').textContent='Could not load cloud activity. Try again or open local folders.'
  $('cloudRetry').hidden=false
  $('cloudRetry').onclick=()=>location.reload()
 }
}
boot()
requestAnimationFrame(frame)
