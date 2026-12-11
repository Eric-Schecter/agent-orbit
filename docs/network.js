'use strict'
const $=id=>document.getElementById(id)
const palette={OpenCode:'#54ddcc',CodeBuddy:'#f499ca','DeepSeek Harness':'#9ca5ff',Codex:'#6ecbff',Gemini:'#b89aff',Claude:'#ffac76',Action:'#59deb6',File:'#d6dfed',Terminal:'#ffcf87'}
const kinds={tool:'Tool call',spawn:'Spawn',dispatch:'Delegation',reply:'Reply',message:'Message',session:'Session start',failure:'Launch failed',stop:'Stop',switch:'Model switch'}
const clock=t=>new Date(t).toTimeString().slice(0,8)
const date=t=>new Date(t).toLocaleDateString('sv-SE')
const hour=3600000
const short=(s,n)=>s.length>n?s.slice(0,n-1)+'…':s
const expanded=new Set()
const state={device:'',live:true,playing:false,project:'',agent:'',filter:'',window:6*hour,time:Date.now(),zoom:1,x:0,y:0}
let agents={},all=[],rows=[],layout=[],links=[],hits=[],etag='',lastDraw=0,lastTick=0,dirty=true
let start,end,cursor=0,loading=false,drag=null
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
 const [family,,,role]=agents[id]
 return family+' · '+(role||id.slice(0,8))
}
function toolName(s){
 return s.replace(/^mcp__/,'').replaceAll('__',' / ')
}
const title=document.querySelector('main .title')
title.id='networkTitle'
title.innerHTML='<button id="world">Overview</button><span class="crumb">›</span><select id="project" aria-label="Project"></select><span class="crumb">›</span><select id="agent" aria-label="Session"></select>'
$('platform').id='mapTools'
$('mapTools').innerHTML='<button id="out" aria-label="Zoom out">−</button><button id="fit">Reset</button><button id="in" aria-label="Zoom in">＋</button>'
const tip=el('div',document.querySelector('.stage'),'')
tip.id='networkTip';tip.hidden=true
const range=document.createElement('select')
range.id='rangeSelect';range.setAttribute('aria-label','Time range')
for(const [v,text] of [[1,'Last hour'],[6,'Last 6 hours'],[24,'Last 24 hours'],[168,'Last 7 days'],[0,'All time']])option(range,v,text)
range.value=location.protocol==='https:'?'0':'6'
if(range.value==='0')state.window=0
$('clock').after(range)
$('filter').replaceChildren();option($('filter'),'','All events')
option($('filter'),'scripts','Script details')
for(const [k,v] of Object.entries(kinds))option($('filter'),k,v)
for(const [k,v] of Object.entries(palette)){
 if(k==='File'||k==='Terminal')continue
 const span=el('span',$('legend'),k)
 const dot=el('i',span,'','dot');dot.style.color=v
 if(k==='Action')dot.style.boxShadow='0 0 8px '+v
 span.prepend(dot)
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
 expanded.clear()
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
 const scene=JSON.stringify([purposeMode,chosen,page,state.project,state.agent,state.device,state.live,state.window])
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
 if(entry)landings.push({entry,due:(preview?preview.elapsed:state.time)+remaining})
}
function animateGrowth(now){
 const clock=preview?preview.elapsed:state.time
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
function objectClock(){return state.time+(preview?.elapsed||0)}
function objectLifetime(){
 return pulseDuration()+holdTime*(state.live||preview?1:parseFloat($('speed').value))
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

function purposeGraph(){
 const sources=new Map(),buckets=new Map(),ids=new Set(),direct=new Map()
 function modelFor(id){
  const family=agents[id][0]
  if(!sources.has(family))sources.set(family,{family,count:0,sessions:new Set(),local:[]})
  const m=sources.get(family)
  m.sessions.add(id)
  return m
 }
 const cutoff=state.time-pulseDuration()
 for(let i=0;i<cursor;i++){
  const [t,id,k,dest,v,objects,purpose='Other']=rows[i]
  ids.add(id)
  if(dest)ids.add(dest)
  if(chosen&&chosen!==purpose)continue
  const source=modelFor(id),family=source.family
  source.count++
  // Communication is a relationship, never an intermediate purpose node.
  if(dest||purpose==='Collaboration'){
   const target=dest?modelFor(dest):null
   const active=preview?rows[i]===preview.event:t>=cutoff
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
  if(!node.edges.has(family))node.edges.set(family,{source,count:0,pulses:[]})
  const edge=node.edges.get(family)
  edge.count++
  if((preview?rows[i]===preview.event:t>=cutoff))edge.pulses.push({t,k,action:rows[i][7]||toolName(v),hasTarget:Boolean(objects.length)})
  const targets=objects
  if(targets.length)node.known++
  for(const obj of targets){
   if(!node.objects.has(obj.key))node.objects.set(obj.key,{...obj,count:0,pulses:[],project:agents[id][1]})
   const target=node.objects.get(obj.key)
   target.count++;target.t=t;target.action=rows[i][7]||toolName(v)
   if((preview?rows[i]===preview.event:t>=cutoff))target.pulses.push({t,k,action:target.action})
  }
 }
 const w=graph.clientWidth,h=graph.clientHeight
 const models=[...sources.values()].sort((a,b)=>a.family.localeCompare(b.family))
 const purposes=purposeColumns(buckets.values())
 const compact=w<680
 const cy=h*.51
 models.forEach((m,i)=>{
  m.x=chosen?w*.115:w*.5
  m.y=cy+(i-(models.length-1)/2)*Math.min(99,(h-110)/models.length)
  m.r=Math.max(11,Math.min(compact?22:33,12+1.6*Math.log2(m.count+1),(h-100)/models.length*.31))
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
 $('heading').textContent=chosen?'Activity by purpose  /  '+chosen:'Activity by purpose'
 $('hint').textContent=chosen?'Click an object to jump to its latest action':'Click a purpose for objects or a model for sessions'
 $('stats').replaceChildren()
 const metrics=chosen?[['Actions',current?.count||0],['With objects',current?.known||0],['Objects',objects.length]]:
  [['Sessions',ids.size],['Purposes',purposes.length],['Events',cursor]]
 for(const [title,n] of metrics)el('b',el('span',$('stats'),title),n.toLocaleString())
 $('detail').hidden=!chosen
 $('detail').textContent='All purposes'
 $('detail').style.left='16px';$('detail').style.right='auto'
 $('detail').onclick=()=>changePurpose('')
}
function paintPurpose(c,w,h,circle,label){
 if(!network)return
 const {models,purposes,visible,current}=network
 const duration=pulseDuration()
 function line(a,b,col,count,pulses,leg){
  const latest=pulses.at(-1)
  col=flowColors[latest?.k]||col
  const active=pulses.some(p=>pulseAge(p.t)<duration)
  const focus=hovered&&(hovered.id===a.family||hovered.purpose===b.purpose&&b.purpose)
  if(leg)b.wire=(ctx,end)=>objectRoute(ctx,a,end,col,false,false)
  const path=leg?objectRoute(c,a,b,col,active,focus):route(c,a,b,col,active,focus,models.length>2&&!chosen,(b.x>a.x?1:-1)*.64)
  for(const p of pulses){
   const f=pulseAge(p.t)/duration
   const split=leg||p.hasTarget&&(chosen?visible.length>0:b.preview?.length>0)
   const u=split?(leg?(f-.45)/.55:f/.45):f
   if(u>=0&&u<1&&p===pulses.at(-1))activity(c,leg?b:a,col,u)
   if(!leg&&p===latest&&flowNames[p.k]&&u>=0&&u<1)flowMark(c,path,p.k,col)
   comet(c,circle,path,u,flowColors[p.k]||col,p.action+' · '+clock(p.t),b,duration*(split?(leg?.55:.45):1))
  }
 }
 for(const n of purposes)for(const edge of n.edges.values())
  line(edge.source,n,intentColors[n.purpose],edge.count,edge.pulses,false)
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
 for(const {source:a,target:b,k,pulses} of network.direct.values()){
  const focus=hovered?.id===a.family||hovered?.id===b.family
  const active=pulses.some(p=>pulseAge(p.t)<duration)
  if(!active&&!focus)continue
  const col=flowColors[k]||'#70bcff',side=b.y>a.y?1:-1
  const lane=side*Math.min(w*.155,90+Math.abs(b.y-a.y)*.18)
  const x0=a.x+side*a.r,x1=b.x+side*b.r
  const path=t=>{
   const v=1-t
   return [v**3*x0+3*v*v*t*(a.x+lane)+3*v*t*t*(b.x+lane)+t**3*x1,a.y+(b.y-a.y)*t*t*(3-2*t)]
  }
  c.save();c.globalAlpha=active?.8:.35;c.strokeStyle=col;c.lineWidth=active?1.8:1
  c.beginPath();c.moveTo(x0,a.y);c.bezierCurveTo(a.x+lane,a.y,b.x+lane,b.y,x1,b.y);c.stroke();c.restore()
  flowMark(c,path,k,col,active)
  for(const p of pulses){
   const f=pulseAge(p.t)/duration
   if(f<.24)activity(c,a,col,f)
   comet(c,circle,path,f,col,p.text,b,duration)
  }
 }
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
  label(m.family+' +',m.x,m.y+m.r+17,palette[m.family],'600 12px',w*.21)
  hits.push({x:m.x,y:m.y+7,w:m.r+9,h:m.r+15,model:true,id:m.family,text:m.family+' · '+m.sessions.size+(m.sessions.size===1?' session':' sessions')+statsFor(m.family)+'\nClick to expand sessions'})
 }
 c.globalAlpha=1
 for(const n of purposes){
  c.globalAlpha=n.opacity
  const col=intentColors[n.purpose]
  disc(n,col)
  if(chosen){
   label(n.purpose+' −',n.x,n.y+n.r+19,col,'600 13px',95)
   hits.push({x:n.x,y:n.y,w:44,h:n.r+24,purpose:n.purpose,text:n.tooltip})
   continue
  }
  const compact=w<680
  const width=compact?52:Math.min(98,w*.098)
  const lx=n.x+n.dir*(n.r+width/2+4)
  label(n.purpose,lx,n.y+4,col,'600 12px',width)
  hits.push({x:(n.x+lx)/2,y:n.y,w:Math.abs(n.x-lx)/2+Math.max(n.r,width/2),h:n.r+3,purpose:n.purpose,text:n.tooltip})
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

function resetMap(){state.zoom=1;state.x=state.y=0;tip.hidden=true;dirty=true}
function select(project='',agent=''){
 chosen='';page=0
 expanded.clear()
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
$('world').onclick=()=>select()
$('project').onchange=e=>select(e.target.value)
$('agent').onchange=e=>select(e.target.value?agents[e.target.value][1]:state.project,e.target.value)
$('filter').onchange=e=>{state.filter=e.target.value;dirty=true}
$('fit').onclick=resetMap
function zoom(f,x=0,y=0){
 const old=state.zoom
 state.zoom=Math.min(8,Math.max(.45,old*f))
 state.x=x-(x-state.x)*state.zoom/old;state.y=y-(y-state.y)*state.zoom/old
}
$('out').onclick=()=>zoom(.8);$('in').onclick=()=>zoom(1.25)
function dropdowns(){
 const projects=new Map(),ids=new Set()
 for(let i=all.length-1;i>=0;i--){
  const id=all[i][1],p=agents[id][1]
  if(state.device&&agents[id][4]!==state.device)continue
  if(!projects.has(p))projects.set(p,new Set())
  projects.get(p).add(id)
  if(!state.project||state.project===p)ids.add(id)
 }
 if(document.activeElement!==$('project')){
  $('project').replaceChildren();option($('project'),'','All projects')
  for(const [p,set] of projects)option($('project'),p,p+'  ·  '+set.size)
  $('project').value=state.project
 }
 if(document.activeElement!==$('agent')){
  $('agent').replaceChildren();option($('agent'),'','All sessions')
  for(const id of ids)option($('agent'),id,agents[id][4]+' · '+name(id)+(state.project?'':'  /  '+agents[id][1]))
  $('agent').value=state.agent
 }
}
function find(t){
 let lo=0,hi=rows.length
 while(lo<hi){const m=(lo+hi)>>1;if(rows[m][0]<=t)lo=m+1;else hi=m}
 return lo
}
function rebuild(changed=false){
 preview=null
 dropdowns()
 const relevant=all.filter(e=>(!state.device||agents[e[1]][4]===state.device)&&(state.agent?e[1]===state.agent||e[3]===state.agent:
  !state.project||agents[e[1]][1]===state.project||agents[e[3]]?.[1]===state.project))
 end=state.live?Date.now():relevant.at(-1)?.[0]+objectLifetime()+100||Date.now()
 start=state.window?end-state.window:relevant[0]?.[0]||end-hour
 if(!state.live&&relevant.length&&relevant[0][0]>start)start=relevant[0][0]
 rows=relevant.filter(e=>e[0]>=start&&e[0]<=end)
 if(!state.live&&rows.length)start=rows[0][0]
 if(state.live)state.time=end
 else if(changed)state.time=rows[0]?.[0]||start
 state.time=Math.max(start,Math.min(end,state.time))
 $('world').classList.toggle('chosen',!state.project)
 $('heading').textContent=state.agent?'Session activity':state.project?'Project activity':'All activity'
 $('history').classList.toggle('on',!state.live)
 $('live').classList.toggle('on',state.live)
 for(const id of ['play','speed','skip'])$(id).disabled=state.live
 $('hint').textContent=state.agent?'Click a session to switch or drag to pan':'Click a model to expand or a session for details'
 dirty=true
}
function mode(live){
 state.live=live;state.playing=!live
 rebuild(true)
}
$('live').onclick=()=>mode(true);$('history').onclick=()=>mode(false)
range.onchange=()=>{state.window=Number(range.value)*hour;rebuild(true)}
$('play').onclick=()=>{preview=null;if(state.time>=end)state.time=start;state.playing=!state.playing;dirty=true}
$('skip').onclick=()=>{landings=[];preview=null;state.playing=false;state.time=rows[find(state.time)]?.[0]||end;dirty=true}
// A feed preview animates one row while the historical cursor stays fixed.
let preview=null
function pulseAge(t){
 return preview ? preview.elapsed : state.time-t
}
function seek(t){
 landings=[]
 preview=null
 if(state.live){
  state.live=false
  $('live').classList.remove('on');$('history').classList.add('on')
  for(const id of ['play','speed','skip'])$(id).disabled=false
 }
 state.playing=false;state.time=t;dirty=true
}
$('seek').oninput=e=>seek(start+(end-start)*Number(e.target.value)/100000)
// Translate generated event metadata while preserving user filenames and project names.
const eventLabels={
 "阅读": "Read",
 "搜索": "Search",
 "创作": "Edit",
 "构建": "Build",
 "验证": "Verify",
 "调试": "Debug",
 "媒体生成": "Media",
 "协作": "Collaboration",
 "版本管理": "Git",
 "性能测试": "Benchmark",
 "启动应用": "Launch",
 "运行脚本": "Scripts",
 "运行跟踪": "Processes",
 "进度同步": "Progress",
 "图像分析": "Images",
 "批量操作": "Batch",
 "网络请求": "Network",
 "浏览器操作": "Browser",
 "其他": "Other",
 "启动本地服务并打开界面": "Start local service and open UI",
 "测试命令分类和事件解析": "Test command and event parsing",
 "检查事件合并与会话关联": "Check event merging and session links",
 "检查本机服务的接口响应": "Check local API response",
 "查询会话索引与调用记录": "Query session and call history",
 "轮询图片任务并解码保存精灵帧": "Poll image job and save sprite frames",
 "统计各帧不透明像素的连续区间": "Measure opaque pixel runs",
 "对比参考帧和工作帧的轮廓差异": "Compare frame silhouettes",
 "计算画面与基准帧的像素差异": "Compare pixels with reference",
 "解码精灵帧并检查像素颜色与透明度": "Inspect sprite colors and alpha",
 "解码视频帧并统计像素亮度": "Measure video frame brightness",
 "拼接精灵帧并用最近邻缩放预览图": "Assemble sprite preview",
 "录制或抽取特效画面，制作对照图": "Capture VFX comparison",
 "处理并缩放精灵预览图": "Resize sprite preview",
 "检索远程源码树中的相关实现": "Search remote source tree",
 "获取远程文件": "Fetch remote file",
 "解析 XML 工程和节点属性": "Read XML project properties",
 "编译插桩版本，对比基准与实时运行": "Compare instrumented builds",
 "生成测试代码并编译渲染变体": "Build rendering test variants",
 "编译渲染器、着色器或测试目标": "Build renderer or shaders",
 "改变叶节点参数，多轮运行渲染基准": "Benchmark leaf settings",
 "运行渲染对照组并汇总帧耗时": "Benchmark rendering variants",
 "多轮运行并统计 GPU 和帧耗时": "Measure GPU and frame times",
 "采集渲染结果并测量画面差异": "Compare rendered frames",
 "抓取渲染帧用于画面对照": "Capture render frames",
 "对比不同渲染或 Metal 着色器变体": "Compare shader variants",
 "检查代码差异并运行对照测试": "Test code differences",
 "从运行日志汇总性能指标": "Summarize performance logs",
 "检查工作区、源码和已有测试产物": "Inspect workspace and test outputs",
 "查看本地图片或界面截图": "View image or screenshot",
 "启动交互式参数面板": "Launch parameter panel"
}
function displayEvent(row){
 row[6]=eventLabels[row[6]]||row[6]||'Other'
 if(row[7])row[7]=eventLabels[row[7]]||row[7]
 row[4]=row[4].replace('退出码','Exit code').replace('连通性测试','Connection test').replace('需要登录','Sign-in required').replace('工具报错','Tool error').replace('返回','reply')
 for(const o of row[5])if(o.type==='terminal')o.label=o.label.replace(/^终端/,'Terminal')
 return row
}
const hosted=location.protocol==='https:'
const base=hosted?'http://127.0.0.1:8765':''
const devices=[{name:/Mac/.test(navigator.platform)?'Mac':'Local',path:'/network'},{name:'Windows',path:'/windows'}]
const deviceSelect=document.createElement('select')
deviceSelect.id='device';deviceSelect.setAttribute('aria-label','Device')
option(deviceSelect,'','All devices')
for(const d of devices)option(deviceSelect,d.name,d.name)
$('world').after(deviceSelect)
deviceSelect.onchange=()=>{state.device=deviceSelect.value;select()}
const connect=document.createElement('a')
connect.href=base+'/pair';connect.textContent='Connect devices';connect.className='connect'
$('health').before(connect);connect.hidden=true
let token=hosted?sessionStorage.getItem(location.pathname+'orbit.session'):''
let pairCode=hosted?new URLSearchParams(location.hash.slice(1)).get('pair'):''
if(pairCode)history.replaceState(null,'',location.pathname)
function requireConnection(message){
 connect.hidden=false
 $('health').textContent=message
 $('feed').replaceChildren()
 el('div',$('feed'),'Start Orbit on this computer, then choose Connect devices. Allow local network access when prompted.','empty')
}
function fromDevice(data,device){
 const prefix=id=>id?id+'@'+device:''
 const agents=Object.fromEntries(Object.entries(data.agents).map(([id,a])=>[prefix(id),[...a.slice(0,4),device]]))
 for(const row of data.rows){
  row[1]=prefix(row[1]);row[3]=prefix(row[3])
  for(const obj of row[5])if(obj.key)obj.key=prefix(obj.key)
  if(row[8])row[8].group=prefix(row[8].group)
  displayEvent(row)
 }
 return {agents,rows:data.rows}
}
async function readDevice(d){
 const headers={}
 if(d.tag)headers['If-None-Match']=d.tag
 if(hosted)headers.Authorization='Bearer '+token
 const r=await fetch(base+d.path,{headers,cache:'no-store',signal:AbortSignal.timeout(15000)})
 if(r.status===403&&hosted){token='';sessionStorage.removeItem(location.pathname+'orbit.session');return false}
 if(r.status===204){d.disabled=true;return false}
 d.disabled=false
 if(!r.ok&&r.status!==304)throw Error()
 d.online=r.headers.get('X-Orbit-Online')==='1'
 if(r.status===304)return false
 const body=await r.json()
 if(!body.rows)return false
 d.data=fromDevice(body,d.name)
 d.tag=r.headers.get('ETag')
 return true
}
async function refresh(){
 if(loading)return
 loading=true
 try{
  if(pairCode){
   const r=await fetch(base+'/exchange',{method:'POST',headers:{'X-Orbit-Code':pairCode}})
   pairCode=''
   if(r.ok){token=await r.text();sessionStorage.setItem(location.pathname+'orbit.session',token)}
  }
  if(hosted&&!token){requireConnection('Not connected');return}
  const changed=await Promise.all(devices.map(async d=>{
   try{return await readDevice(d)}catch{d.online=false;return false}
  }))
  if(hosted&&!token){requireConnection('Reconnect to continue');return}
  const count=devices.filter(d=>!d.disabled).length
  deviceSelect.hidden=count===1
  const online=devices.filter(d=>d.online&&d.data).length
  connect.hidden=!hosted||online>0
  if(changed.some(Boolean)){
   const ready=devices.filter(d=>d.data)
   agents=Object.assign({},...ready.map(d=>d.data.agents))
   all=ready.flatMap(d=>d.data.rows).sort((a,b)=>a[0]-b[0])
   if(state.live||!rows.length)rebuild()
  }else if(state.live&&state.window){
   start=end-state.window
   if(rows.length&&rows[0][0]<start)rebuild()
  }
  for(const [i,d] of devices.entries()){
   deviceSelect.options[i+1].textContent=d.name+(d.online&&d.data?'':d.data?' · Offline':' · Waiting')
  }
  $('health').textContent=online?online+'/'+count+(count===1?' device online':' devices online'):all.length?'Offline · Last snapshot':'Waiting for collectors'
  const led=document.createElement('i');led.className='led'
  if(online<count)led.style.color='#f6bf72'
  $('health').prepend(led)
 }catch{requireConnection('Check local access')}
 finally{loading=false}
}
function feed(){
 tokenSummary(rows,cursor,8,start,state.time)
 let peakUsage=1
 for(let j=0;j<(preview?.limit??cursor);j++)peakUsage=Math.max(peakUsage,rows[j][8]?.total||0)
 const parent=$('feed'),scroll=parent.scrollTop
 parent.replaceChildren()
 for(let i=(preview?.limit??cursor)-1;i>=0&&parent.childElementCount<100;i--){
  const [t,a,k,b,v,files]=rows[i]
  if(state.filter==='scripts'?!rows[i][7]:state.filter&&state.filter!==k)continue
  if(purposeMode&&chosen&&chosen!==rows[i][6])continue
  const row=el('button',parent,'')
  el('i',row,'','dot').style.color=flowColors[k]||color(a)
  el('strong',row,flowNames[k]&&b&&agents[a][0]!==agents[b][0]?flowNames[k]+' · '+agents[a][0]+' → '+agents[b][0]:name(a)+(b?' → '+name(b):''))
  if(b)row.title=name(a)+' → '+name(b)
  el('time',row,clock(t)).title=date(t)
  el('small',row,agents[a][4]+' · '+agents[a][1]+' · '+(purposeMode&&!b&&rows[i][6]!=='Collaboration'?rows[i][6]:kinds[k])+' · '+(rows[i][7]||toolName(v))+(files.length?' · '+files.map(f=>f.label||f).join(', '):''))
  tokenMeter(row,rows[i][8],peakUsage,preview?.event===rows[i])
  const event=rows[i]
  if(preview?.event===event)row.style.background='#21405a'
  row.onclick=()=>{
   const limit=preview?.limit??cursor
   seek(t)
   page=0
   preview={event,elapsed:0,started:null,limit}
  }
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
 $('barCache').textContent=b.input?(100*b.cached/b.input).toFixed(1)+'%':'—'
 barTip.hidden=barGuide.hidden=false
 barGuide.style.left=(i*rect.width/bins.length)+'px'
 barGuide.style.width=rect.width/bins.length+'px'
 barTip.style.left=Math.max(8,Math.min(innerWidth-barTip.offsetWidth-8,barX-barTip.offsetWidth/2))+'px'
 const top=track.parentElement.getBoundingClientRect().top
 barTip.style.top=(top>barTip.offsetHeight+10?top-barTip.offsetHeight-8:rect.bottom+8)+'px'
}
// Use the same full-width coordinate system as the bars, including the endpoints.
const slider=$('seek')
function scrub(e){
 const rect=track.getBoundingClientRect()
 const fraction=Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width))
 slider.value=Math.round(100000*fraction)
 seek(start+(end-start)*fraction)
}
slider.addEventListener('pointerdown',e=>{
 if(!e.isPrimary||e.button!==0)return
 e.preventDefault();slider.focus({preventScroll:true})
 slider.setPointerCapture(e.pointerId)
 scrub(e)
})
track.addEventListener('pointermove',e=>{
 if(slider.hasPointerCapture(e.pointerId))scrub(e)
 barX=e.clientX;showBar()
})
slider.addEventListener('pointerup',e=>{
 if(slider.hasPointerCapture(e.pointerId)){scrub(e);slider.releasePointerCapture(e.pointerId)}
})
track.addEventListener('pointerleave',hideBar)
track.addEventListener('pointercancel',hideBar)
track.addEventListener('pointerup',e=>{if(e.pointerType==='touch')hideBar()})
window.addEventListener('blur',hideBar)
window.addEventListener('scroll',hideBar)
function timelineBins(data,from,to,n){
 const bins=Array.from({length:n},()=>({count:0,total:0,input:0,cached:0,samples:0,link:false}))
 const seen=new Set()
 for(const row of data){
  if(row[0]<from||row[0]>to)continue
  const j=Math.min(n-1,Math.floor((row[0]-from)/Math.max(1,to-from)*n))
  const b=bins[j],u=row[8]
  b.count++
  if(row[3])b.link=true
  if(!u||seen.has(u.group))continue
  seen.add(u.group)
  b.samples++;b.total+=u.total;b.input+=u.input;b.cached+=u.cached
 }
 return bins
}
function timeline(){
 const [c,w,h]=canvas('bars'),n=Math.max(1,Math.floor(w/5))
 const stats=timelineBins(rows,start,end,n)
 barData={from:start,to:end,bins:stats}
 showBar()
 const bins=stats.map(b=>byTokens?b.total:b.count)
 const peak=Math.max(1,...bins),ratio=(state.time-start)/(end-start)
 bins.forEach((v,i)=>{
  const height=v?4+Math.sqrt(v/peak)*(h-10):2
  c.fillStyle=!byTokens&&stats[i].link?'#ffbe77':(i/n<=ratio?(byTokens?'#52d8b1':'#5ba7d6'):'#34485e')
  c.fillRect(i*w/n,h-height,3,height)
 })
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
 if(preview)return 2600
 return state.live?7500:Math.max(1700,parseFloat($('speed').value)*1200)
}
let statsFor=()=>''
function arrange(){
 statsFor=callStats(rows,cursor,id=>agents[id][0])
 if(purposeMode){purposeGraph();return}
 pages.style.display='none'
 $('detail').hidden=false
 $('detail').textContent='Back to overview'
 $('detail').onclick=()=>changeView(true)
 const byId=new Map(),edges=new Map(),models=new Map()
 let communications=0
 const cutoff=state.time-pulseDuration()
 function agent(id){
  if(byId.has(id))return byId.get(id)
  const [family,p]=agents[id]
  if(!models.has(family)){
   models.set(family,{id:family,model:true,count:0,col:color(id),objects:new Map(),unresolved:[],sessions:[],internal:0})
  }
  const hub=models.get(family)
  const n={id,p,hub,count:0,objects:new Map(),unresolved:[],col:color(id)}
  hub.sessions.push(n)
  byId.set(id,n)
  return n
 }
 function visible(n){
  return state.agent||expanded.has(n.hub.id)?n:n.hub
 }
 for(let i=0;i<cursor;i++){
  const [t,a,k,b,v,files]=rows[i],n=agent(a)
  n.count++;n.hub.count++
  const from=visible(n)
  if(k==='failure'&&(preview?rows[i]===preview.event:t>=cutoff))(from.failed??=[]).push(t)
  if(b){
   communications++
   const to=visible(agent(b))
   if(from===to){
    from.internal=(from.internal||0)+1
    if((preview?rows[i]===preview.event:t>=cutoff))(from.internalTimes??=[]).push(t)
   }else{
    const key=from.id+'>'+to.id+'|'+k
    if(!edges.has(key))edges.set(key,{from,to,weight:0,messages:[],kind:k,col:flowColors[k]||'#ffbd75'})
    const edge=edges.get(key)
    edge.weight++
    if((preview?rows[i]===preview.event:t>=cutoff))edge.messages.push(t)
   }
  }
  if(k==='tool'){
   const action=toolName(v)
   if(!files.length&&(preview?rows[i]===preview.event:t>=cutoff))from.unresolved.push({t,action})
   for(const item of files){
    const object=typeof item==='string'?{type:'file',key:a+'/'+item,label:item}:item
    let target=from.objects.get(object.key)
    if(!target){
     target={...object,pulses:[],count:0}
     from.objects.set(object.key,target)
    }
    target.t=t;target.action=action;target.count++
    if((preview?rows[i]===preview.event:t>=cutoff))target.pulses.push({t,action})
   }
  }
 }
 layout=state.agent?[...byId.values()]:[...models.values()]
 links=[...edges.values()]
 if(!state.agent){
  for(const hub of models.values()){
   if(!expanded.has(hub.id))continue
   for(const session of hub.sessions){
    layout.push(session)
    links.push({from:hub,to:session,col:hub.col,membership:true})
   }
  }
 }
 layout.sort((a,b)=>a.id.localeCompare(b.id))
 if(!state.agent&&layout.length)placeSwarm([...models.values()],graph.clientWidth,graph.clientHeight)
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
 for(const [title,n] of [['Sessions',byId.size],['Messages',communications],['Events',cursor]]){
  el('b',el('span',$('stats'),title),n.toLocaleString())
 }
}
// Allocate each family a region proportional to its visible population.
function placeSwarm(hubs,w,h){
 const groups=hubs.map(n=>({n,children:expanded.has(n.id)?n.sessions:[]}))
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
  n.x=x+width/2;n.y=y+height/2-(count&&count<=3?0:10)
  n.r=Math.max(12,Math.min(size*(count?.085:.145),18+Math.log2(n.count+1)*1.55))
  if(!count)return
  const rings=Math.max(1,Math.ceil((Math.sqrt(1+count/1.8)-1)/2))
  const rx=width*.44,ry=height*(count<=3?.32:.435)
  n.orbits=[]
  let offset=0
  for(let ring=1;ring<=rings;ring++){
   const total=Math.max(ring,Math.round(count*ring*(ring+1)/(rings*(rings+1)))-(ring===1&&rings>1?2:0))
   const amount=total-offset,scale=(ring+.65)/(rings+.65)
   const ax=rx*scale,ay=ry*scale
   n.orbits.push([ax,ay])
   for(let j=0;j<amount;j++){
    const child=children[offset+j]
    // Reserve the lower arc for the hub caption on tight inner rings.
    const gap=ay<n.r+65?Math.min(1.35,Math.asin(Math.min(.97,68/ax))):0
    const angle=count<=3?-Math.PI/2+(j-(amount-1)/2)*1.12:gap?Math.PI/2+gap+(2*Math.PI-2*gap)*(j+.5)/amount:2*Math.PI*j/amount+ring*.43
    child.x=n.x+ax*Math.cos(angle);child.y=n.y+ay*Math.sin(angle)
    child.r=Math.max(4,Math.min(16,5+Math.log2(child.count+1),Math.min(ax,ay)*2.3/amount,size*.13/(rings+.4)))
   }
   offset=total
  }
 }
 pack(groups,12,48,w-24,h-79)
}
let hovered=null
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
function route(c,a,b,col,active,focus,quiet,bend){
 const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy)||1
 const k=bend*Math.min(72,len*.19)/len
 const mx=(a.x+b.x)/2-dy*k,my=(a.y+b.y)/2+dx*k
 const point=t=>{
  const u=(a.r+(len-a.r-b.r)*t)/len,v=1-u
  return [v*v*a.x+2*u*v*mx+u*u*b.x,v*v*a.y+2*u*v*my+u*u*b.y]
 }
 if(!quiet||active||focus){
  c.save();c.globalAlpha=Math.min(a.opacity??1,b.opacity??1)*(focus?.8:active?.48:.105)
  c.strokeStyle=col;c.lineWidth=active?1.65:1
  c.beginPath();c.moveTo(a.x,a.y);c.quadraticCurveTo(mx,my,b.x,b.y);c.stroke();c.restore()
 }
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

function draw(){
 const [c,w,h]=canvas('graph')
 const z=state.zoom
 hits=[]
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
 for(const n of layout)for(const [rx,ry] of n.orbits||[]){
  c.beginPath();c.ellipse(n.x,n.y,rx,ry,0,0,Math.PI*2)
  c.strokeStyle=n.col+'28';c.lineWidth=1;c.stroke()
 }
 for(const {from:a,to:b,col,weight,membership,pulses,kind,messages=[]} of links){
  const active=messages.some(t=>pulseAge(t)<duration)||pulses?.some(p=>pulseAge(p.t)<duration)
  const focus=hovered?.id&&(hovered.id===a.id||hovered.id===b.id)
  if(membership&&hovered?.id!==b.id)continue
  if(pulses)b.wire=(ctx,end)=>route(ctx,a,end,col,false,false,false,.85)
  const path=route(c,a,b,col,active,focus,layout.length>10&&!pulses,weight?1:(pulses ? .85 : 0))
  if(active)activity(c,a,col,pulseAge(messages.at(-1)??pulses.at(-1).t)/duration)
  for(const p of pulses||[])comet(c,circle,path,pulseAge(p.t)/duration,palette.Action,p.action+' → '+b.label,b,duration)
  if(flowNames[kind]&&(active||focus))flowMark(c,path,kind,col,active)
  for(const t of messages)comet(c,circle,path,pulseAge(t)/duration,col,clock(t),b,duration)
 }
 for(const n of layout){
  for(const child of n.satellites){
   c.globalAlpha=child.opacity
   objectIcon(c,child)
  }
  c.globalAlpha=n.opacity
  const {x,y,r,col}=n
  const glow=c.createRadialGradient(x,y,0,x,y,r*2.4)
  glow.addColorStop(0,col+'47');glow.addColorStop(1,col+'00')
  circle(x,y,r*2.4,glow)
  circle(x,y,r*1.26,null,col+'55')
  circle(x,y,r,'#0c1827',col)
  circle(x,y,r*.88,col+'1a')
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
  c.globalAlpha=n.opacity
  if(r>10){
   c.font='600 '+Math.max(10,r*.62)+'px -apple-system,sans-serif'
   c.textAlign='center';c.fillStyle='#f3faff';c.fillText(n.count,x,y+r*.2,r*1.6)
  }
  if(n.model){
   const open=expanded.has(n.id)
   const title=n.id+'  '+(open?'−':'+')
   label(title,x,y+r+20,col,'600 14px',132)
   label(n.sessions.length+(n.sessions.length===1?' session':' sessions'),x,y+r+38,'#b3c6de','12px',120)
   if(n.internal){
    circle(x,y,r*1.12,null,'#ffbd7588')
    for(const t of n.internalTimes||[]){
     const phase=pulseAge(t)/duration
     if(phase<0||phase>=1)continue
     const angle=phase*Math.PI*2
     circle(x+Math.cos(angle)*r*1.12,y+Math.sin(angle)*r*1.12,3,'#ffbd75')
    }
   }
   const text=n.id+' · '+n.count+' events\n'+n.sessions.length+(n.sessions.length===1?' session':' sessions')+(n.internal?' · Internal messages '+n.internal+'×':'')+statsFor(n.id)+'\nClick to '+(open?'collapse':'expand')
   hits.push({x,y:y+18,w:Math.max(42,r),h:r+25,id:n.id,model:true,text})
  }else{
   const title=name(n.id)
   if((r*z>=12&&layout.length<20)||z>1.6||layout.length<=8)label(layout.length>20&&z<1.3?title.split(' · ').at(-1):title,x,y+r+16,col,'600 11px',Math.min(122,5.8*r))
   hits.push({x,y,w:Math.max(r+4,12),h:r+9,id:n.id,p:n.p,text:n.p+'\n'+title+' · '+n.count+' events\n'+n.id.split('/')[0]})
  }
 }
 c.globalAlpha=1
 if(!layout.length)label('No events in this time range',w/2,h/2,'#aabbcf')
 c.restore()
}
function hit(e){
 const w=$('graph').clientWidth,h=$('graph').clientHeight
 const x=(e.offsetX-w/2-state.x)/state.zoom+w/2,y=(e.offsetY-h/2-state.y)/state.zoom+h/2
 const near=n=>Math.abs(n.x-x)<=n.w&&Math.abs(n.y-y)<=n.h
 return hits.find(n=>n.action&&near(n))||[...hits].reverse().find(near)
}
const graph=$('graph')
graph.onwheel=e=>{e.preventDefault();zoom(e.deltaY<0?1.15:1/1.15,e.offsetX-graph.clientWidth/2,e.offsetY-graph.clientHeight/2)}
graph.onpointerdown=e=>{
 drag={x:e.clientX,y:e.clientY,left:state.x,top:state.y}
 graph.setPointerCapture(e.pointerId);tip.hidden=true
}
graph.onpointermove=e=>{
 if(drag){state.x=drag.left+e.clientX-drag.x;state.y=drag.top+e.clientY-drag.y;return}
 const target=hit(e)
 hovered=target
 graph.style.cursor=target?'pointer':'grab'
 tip.hidden=!target
 if(target){
  tip.textContent=target.text
  tip.style.left=Math.max(5,Math.min(e.offsetX+14,graph.clientWidth-tip.offsetWidth-6))+'px'
  tip.style.top=Math.max(5,Math.min(e.offsetY+12,graph.clientHeight-tip.offsetHeight-8))+'px'
 }
}
graph.onpointerup=e=>{
 if(!drag)return
 const click=Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5
 drag=null
 const target=hit(e)
 if(!click||!target)return
 if(target.action)return
 if(target.object){seek(target.t);return}
 if(target.purpose){
  changePurpose(chosen?'':target.purpose)
  return
 }
 if(target.model){
  if(purposeMode)changeView(false)
  if(expanded.has(target.id)){expanded.delete(target.id);if(!expanded.size)changeView(true)}
  else expanded.add(target.id)
  resetMap()
 }else select(target.p,target.id)
}
graph.onpointercancel=()=>{drag=null}
graph.onpointerleave=()=>{tip.hidden=true;hovered=null}
$('speed').onchange=()=>{landings=[];dirty=true}
window.onresize=()=>{dirty=true}
function frame(t){
 const dt=Math.min(100,t-lastTick);lastTick=t
 if(all.length){
  if(state.live){end=state.time=Date.now()}
  else if(state.playing){
   const next=rows[find(state.time)]?.[0]
   const prev=rows[find(state.time)-1]?.[0]
   if(next-state.time>60000&&state.time-prev>objectLifetime())state.time=next-1000
   state.time=Math.min(end,state.time+dt*parseFloat($('speed').value))
   if(state.time>=end)state.playing=false
  }
  const index=find(state.time)
  if(dirty||index!==cursor||objectClock()>=nextExpiry){
   cursor=index;dirty=false;nextExpiry=Infinity
   arrange();joinScene(t);feed()
  }
  if(preview){
   preview.started??=t
   preview.elapsed=t-preview.started
  }
  animateScene(t)
  animateGrowth(t)
  if(t-lastDraw>130){
   lastDraw=t;timeline()
   $('play').textContent=state.playing?'Ⅱ':'▶'
   $('date').textContent=date(state.time);$('clock').textContent=clock(state.time)
   $('seek').value=(state.time-start)/(end-start)*100000
  }
  draw()
 }
 requestAnimationFrame(frame)
}
$('legend').style.display='none'
refresh()
setInterval(refresh,2000)
requestAnimationFrame(frame)
