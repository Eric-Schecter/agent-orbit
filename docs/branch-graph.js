'use strict'

function graphValue(measure,field){
 if((field==='events'||field==='tools')&&measure.value!=null&&measure.value<10000)return String(measure.value)
 return measure.text??=usageText(measure.value)
}
function shareLabel(m){
 if(m.value==null)return 'No usage data'
 if(!m.value)return 'No activity'
 const rounded=Math.round(10000*m.share)/100
 const percent=m.share>0&&m.share<.0001?'<0.01':m.share<1&&rounded===100?'>99.99':rounded
 return percent+'% by subagents'
}
function measureTip(m,field){
 return rankLabels[graphMetric(field)]+'  '+exactNumber(m.value)
}

// The rim encodes depth. The center describes this sender's visible work,
// never a presumed role, the parent's tools or the rest of the subtree.
const activityShapes={
 Read:'M3 5Q8 3 12 6Q16 3 21 5V19Q16 17 12 20Q8 17 3 19Z M12 6V20',
 Search:'M17 10A7 7 0 1 1 3 10A7 7 0 1 1 17 10 M15 15L21 21',
 Edit:'M4 15L16 3L21 8L9 20L3 21Z M13 6L18 11',
 Build:'M3 20L14 9 M7 6L10 3L21 14L18 17Z',
 Verify:'M3 12L9 18L21 5',
 Debug:'M7 10Q7 4 12 4Q17 4 17 10V15A5 5 0 0 1 7 15Z M7 10H17 M3 8L7 11 M3 15H7 M4 21L8 18 M21 8L17 11 M21 15H17 M20 21L16 18',
 Media:'M6 3L21 12L6 21Z',
 Images:'M3 4H21V20H3Z M3 16L9 10L15 16L18 13L21 16 M16 8H17',
 Git:'M6 6V17 M6 16C6 10 17 15 17 7 M6 2A2 2 0 1 0 6 6A2 2 0 1 0 6 2 M6 17A2 2 0 1 0 6 21A2 2 0 1 0 6 17 M17 3A2 2 0 1 0 17 7A2 2 0 1 0 17 3',
 Scripts:'M4 5L11 12L4 19 M13 19H21',
 Browser:'M3 4H21V20H3Z M3 9H21 M7 6.5H8',
 Network:'M21 12A9 9 0 1 1 3 12A9 9 0 1 1 21 12 M3 12H21 M12 3Q4 12 12 21Q20 12 12 3',
 Benchmark:'M4 18A9 9 0 1 1 20 18 M11 15L17 9',
 Launch:'M5 19L19 5 M7 5H19V17',
 Processes:'M2 13H7L10 4L14 20L17 11H22',
 Progress:'M4 19V14 M12 19V9 M20 19V4',
 Batch:'M3 8L12 3L21 8L12 13Z M3 13L12 18L21 13 M3 18L12 23L21 18',
 Collaboration:'M3 5H21V17H11L6 21V17H3Z M8 11H16',
 Other:'M5 12H5.5 M12 12H12.5 M19 12H19.5',
 Agent:'M4 8H20V20H4Z M12 8V3 M9 13V15 M15 13V15'
}
// At a few pixels across, fine details like the robot antenna, the pencil
// outline or the window frame can close up. Keep the identifying strokes.
const compactShapes={
 Read:'M4 6L12 8L20 6V18L12 20L4 18Z M12 8V20',
 Search:'M16 10A6 6 0 1 1 4 10A6 6 0 1 1 16 10 M15 15L20 20',
 Edit:'M4 20L6 14L16 4L20 8L10 18Z',
 Build:'M5 19L15 9 M10 4L20 14',
 Debug:'M8 5H16V16Q12 23 8 16Z M4 10H20 M4 15H20',
 Images:'M4 6H20V18H4Z M5 17L11 11L18 18',
 Git:'M7 4V20 M7 15L17 9V4',
 Scripts:'M4 5L11 12L4 19 M14 18H21',
 Network:'M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12 M2 12H22 M12 2V22',
 Browser:'M4 5H20V19H4Z M4 10H20',
 Processes:'M2 12H7L10 4L14 20L17 12H22',
 Collaboration:'M4 5H20V16H13L8 20V16H4Z',
 Agent:'M4 7H20V18H4Z M9 12V13 M15 12V13'
}
const activityPaths=new Map()
function subagentMark(n){
 if(!n.parent&&!n.outsideParent)return null
 const own=n.usage.own
 const top=topPurposes(own)
 if(!top.length){
  const message=n.lastKind==='message'||n.lastKind==='reply'
  return message?'Collaboration':'Agent'
 }
 const key=top[0][0]
 return Object.hasOwn(activityShapes,key)?key:'Other'
}
function compactActivity(r){return r*state.zoom<7}
function paintActivity(c,key,x,y,r){
 const ink=intentColors[key]||'#afc3db'
 const size=r*state.zoom,compact=compactActivity(r)
 const path=(compact&&compactShapes[key])||activityShapes[key]
 if(!activityPaths.has(path))activityPaths.set(path,new Path2D(path))
 const scale=r/(compact?13:15)
 c.save()
 c.translate(x,y);c.scale(scale,scale);c.translate(-12,-12)
 c.lineCap=c.lineJoin='round'
 c.strokeStyle=ink
 c.lineWidth=key==='Other'?4:compact?Math.min(3.5,14/size):Math.max(2.1,23/size)
 c.stroke(activityPaths.get(path))
 c.restore()
}

// Draw the inspected mark above its neighbors, without moving their hit areas.
function magnifyActivity(c,n){
 if(!n?.mark||n.r*state.zoom>=15)return
 const r=16/state.zoom
 c.save()
 c.globalAlpha=n.opacity
 c.fillStyle='#0c1827';c.strokeStyle=n.col;c.lineWidth=1.5/state.zoom
 c.beginPath();c.arc(n.x,n.y,r,0,Math.PI*2);c.fill();c.stroke()
 paintActivity(c,n.mark,n.x,n.y,r)
 c.restore()
}
function measureArc(c,n,m,center){
 if(!m.share)return
 c.save()
 c.strokeStyle='#52dfca'
 c.lineWidth=center?3.5:Math.min(2.6,n.r*.25)
 c.beginPath()
 c.arc(n.x,n.y,n.r+(center?3.5:2),-Math.PI/2,Math.PI*(2*m.share-.5))
 c.stroke()
 c.restore()
}

// The hub doubles as a large readout for dots too small to contain a number.
// A focused branch shows its aggregate until a single session is highlighted.
function drawMeasure(c,n,focus,field,label){
 const {x,y,r}=n,center=n.model||n.lead
 const target=center&&focus?.hub===(n.hub||n)?focus:null
 const m=target?target.measure:n.lead?n.branchMeasure:n.measure
 measureArc(c,n,m,center)
 if(n.mark&&!center){
  const roomy=r*state.zoom>=21
  paintActivity(c,n.mark,x,y-(roomy?r*.25:0),roomy?r*.65:r)
  if(roomy){
   c.font='600 '+r*.45+'px -apple-system,sans-serif'
   c.textAlign='center';c.fillStyle='#e1eefc'
   c.fillText(graphValue(m,graphMetric(field)),x,y+r*.58,1.46*r)
  }
  return
 }
 const unit=field==='uncached'?'Uncached':rankLabels[graphMetric(field)]
 if(r*state.zoom>10){
  const twoLines=center&&r>22
  c.font='600 '+(center?r*.52:Math.max(9/state.zoom,r*.65))+'px -apple-system,sans-serif'
  c.textAlign='center'
  c.fillStyle='#f3faff'
  c.fillText(graphValue(m,graphMetric(field)),x,y+(twoLines?.04:.23)*r,1.7*r)
  if(twoLines){
   c.font='500 '+Math.min(11,r*.31)+'px -apple-system,sans-serif'
   c.fillStyle='#a8c4df'
   c.fillText(unit,x,y+.48*r,1.52*r)
  }
 }
 if(!center)return
 const width=n.labelWidth??124
 const group=target&&target.measure===target.branchMeasure&&target.usage.members>1
 const count=group?target.usage.members:n.lead?n.usage.members:n.sessions.length
 let heading=n.lead?'Branch':n.id
 let sub=count?count+(count===1?' session':' sessions'):'Delegation target'
 if(target){
  const stats=group?target.usage.total:target.usage.own
  heading=(target.rank?'#'+target.rank+' · ':'')+purposeHeading(stats)
  if(!group)sub=target.lead?'Lead session':(target.parent||target.outsideParent)?'Subagent':target.depth?'Solo session':'Unknown parent'
 }
 label(heading,x,y+r+20,n.col,'600 13px',width)
 label(sub,x,y+r+37,'#afc3db','11px',Math.min(width,118))
}

// Work in screen pixels so labels remain legible at every zoom. Try short
// leaders first, all around the dot, before falling back to a smaller label.
function rankSlot(dot,w,h,area,circles,rects){
 const dx=w/2,dy=h/2
 for(const gap of [6,15,28]){
  for(const turn of [0,1,-1,2,-2,3,-3,4,-4,5,-5,6,-6,7,-7,8]){
   const angle=dot.angle+turn*Math.PI/8
   const a=Math.cos(angle),b=Math.sin(angle)
   const d=dot.r+gap+Math.min(dx/Math.abs(a),dy/Math.abs(b))
   const x=dot.x+d*a,y=dot.y+d*b
   if(x-dx<6||x+dx>area.width-6||y-dy<area.top||y+dy>area.bottom)continue
   if(rects.some(p=>Math.abs(x-p.x)<p.dx+dx+4&&Math.abs(y-p.y)<p.dy+dy+4))continue
   if(circles.some(p=>{
    if(Math.abs(p.x-x)>dx+p.r+3||Math.abs(p.y-y)>dy+p.r+3)return false
    const u=Math.max(0,Math.abs(p.x-x)-dx),v=Math.max(0,Math.abs(p.y-y)-dy)
    return u*u+v*v<(p.r+3)**2
   }))continue
   return {x,y,dx,dy,a,b}
  }
 }
}
function rankFormats(c,n){
 const rank='#'+n.rank,number=rank+'  '+n.rankValue
 const [primary,second]=n.rankPurpose.split(' · ')
 const note=n.lead?'Lead · '+primary:n.rankPurpose
 const color=intentColors[primary]||'#a8c6e1'
 const formats=[]
 function add(lines,compact=false){
  const width=Math.max(...lines.map(line=>c.measureText(line).width))
  formats.push({lines,width:Math.ceil(width)+(compact?9:15),height:lines.length*13+(compact?5:9),color})
 }
 add([number,note])
 if(n.lead||second)add([number,n.lead?'Lead':primary,n.lead?primary:second],true)
 add([number,primary],true)
 add([rank,primary],true)
 add([rank],true)
 return formats
}
function drawRanks(c,nodes,branch,hits,w,h,legendHeight){
 const ranked=nodes.filter(n=>n.rank&&n.opacity>.75).sort((a,b)=>a.rank-b.rank)
 if(!ranked.length)return
 const z=state.zoom,ox=w/2*(1-z)+state.x,oy=h/2*(1-z)+state.y
 const area={width:w,top:52,bottom:h-legendHeight-15}
 const placed=[],circles=[]
 for(const n of nodes){
  const x=n.x*z+ox,y=n.y*z+oy,r=n.r*z
  circles.push({x,y,r})
  for(const obj of n.satellites||[])circles.push({x:obj.x*z+ox,y:obj.y*z+oy,r:obj.r*z})
  if(n.model||n.lead)placed.push({x,y:y+r+25*z,dx:((n.labelWidth??124)/2+4)*z,dy:22*z})
 }
 c.save()
 c.translate(-ox/z,-oy/z);c.scale(1/z,1/z)
 c.textAlign='center'
 for(const n of ranked){
  // Prefer the hub side, leaving outgoing links visible around each branch.
  const dot={x:n.x*z+ox,y:n.y*z+oy,r:n.r*z,angle:Math.atan2(n.hub.y-n.y,n.hub.x-n.x)}
  if(dot.x<0||dot.x>w||dot.y<0||dot.y>h)continue
  c.font='600 11px -apple-system,sans-serif'
  const formats=n.rankFormats??=rankFormats(c,n)
  let slot,format
  for(format of formats){
   slot=rankSlot(dot,format.width,format.height,area,circles,placed)
   if(slot)break
  }
  if(!slot)continue
  placed.push(slot)
  const {x,y,dx,dy,a,b}=slot
  // Reserve the other ranks even while dimmed so hovering never moves a label.
  if(branch.size&&!branch.has(n))continue
  c.globalAlpha=n.opacity
  c.strokeStyle='#527c9e'
  c.beginPath();c.moveTo(dot.x+a*(dot.r+2),dot.y+b*(dot.r+2));c.lineTo(x,y);c.stroke()
  c.fillStyle='#102338'
  c.beginPath();c.roundRect(x-dx,y-dy,2*dx,2*dy,6);c.fill();c.stroke()
  format.lines.forEach((line,i)=>{
   c.fillStyle=i===0?'#e1f3ff':i===1?format.color:'#a7bbd4'
   c.fillText(line,x,y+4+(i-(format.lines.length-1)/2)*13)
  })
  hits.push({x:(x-ox)/z,y:(y-oy)/z,w:dx/z,h:dy/z,id:n.id,p:n.p,text:n.tip,branchLabel:true})
 }
 c.restore()
}
