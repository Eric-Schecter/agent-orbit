'use strict'

function graphValue(measure,field){
 if((field==='events'||field==='tools')&&measure.value!=null&&measure.value<10000)return String(measure.value)
 return measure.text??=usageText(measure.value)
}
function shareLabel(m){
 if(m.value==null)return 'No usage data'
 if(!m.value)return 'No activity'
 return Math.round(100*m.share)+'% by subagents'
}
function measureTip(m,field){
 return rankLabels[graphMetric(field)]+'  '+exactNumber(m.value)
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
 let heading=n.lead?'Branch · '+n.usage.members+(n.usage.members===1?' session':' sessions'):
  n.id+' · '+n.sessions.length+(n.sessions.length===1?' session':' sessions')
 let sub=shareLabel(m)
 if(n.model&&!n.sessions.length){heading=n.id;sub='CLI target'}
 if(target){
  const group=target.measure===target.branchMeasure&&target.usage.members>1
  const stats=group?target.usage.total:target.usage.own
  heading=(target.rank?'#'+target.rank+' · ':'')+purposeHeading(stats)
  if(!group)sub=target.lead?'Lead session':target.parent?'Subagent':target.depth?'Solo session':'Unknown parent'
 }
 label(heading,x,y+r+20,n.col,'600 13px',124)
 const model=modelCaption(target||n)
 if(model)label(model,x,y+r+37,'#b5d7ef','500 11px',124)
 label(sub,x,y+r+(model?54:37),m.share?'#71e5d2':'#afc3db','11px',118)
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
  if(n.model||n.lead)placed.push({x,y:y+r+33*z,dx:66*z,dy:30*z})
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
