'use strict'

// A role is scoped to its parent. Repeated batches of one session are common.
function sessionTargets(sessions){
 const byId=new Map(),roles=new Map(),roots=new Map()
 for(const s of sessions){
  byId.set(s.id,s)
  if(!s.parent||!s.role)continue
  if(!roles.has(s.parent))roles.set(s.parent,new Map())
  const group=roles.get(s.parent)
  if(!group.has(s.role))group.set(s.role,s.id)
  else if(group.get(s.role)!==s.id)group.set(s.role,'')
 }
 function root(s){
  if(!s.parent)return ''
  const path=[]
  while(s.parent&&!roots.has(s.id)){
   // A second visit before resolving this path means a cycle.
   roots.set(s.id,'')
   path.push(s.id)
   s=byId.get(s.parent)
   if(!s)return ''
  }
  const id=roots.get(s.id)??(s.role?'':s.id)
  for(const key of path)roots.set(key,id)
  return id
 }
 return (s,dest)=>{
  if(!dest)return ''
  if(byId.has(dest))return dest
  if(dest==='root')return root(s)
  return roles.get(s.id)?.get(dest)??roles.get(s.parent)?.get(dest)??''
 }
}

// Only the visible prefix of spawn events can fill gaps in parent metadata.
// Depth zero preserves uncertainty when the beginning of a chain is missing.
function linkSessions(byId){
 for(const n of byId.values()){
  const candidates=n.spawnedBy
  const id=n.parentId||(candidates?.size===1?candidates.values().next().value:'')
  n.parent=byId.get(id)||null
  n.children=[]
  n.reason=''
  n.depth=0
  if(n.parent)n.depth=null
  else if(id)n.reason='Parent outside view'
  else if(candidates?.size>1)n.reason='Multiple possible parents'
  else if(n.family==='Codex'&&!n.role)n.depth=1
  else n.reason='No parent information'
 }
 for(const start of byId.values()){
  if(start.depth!==null)continue
  const path=[]
  let n=start
  while(n.depth===null){
   path.push(n)
   n.depth=-1
   n=n.parent
  }
  // Remove only the cyclic edges. Descendants still have a known direct parent.
  while(n.depth===-1){
   const next=n.parent
   n.parent=null
   n.depth=0
   n.reason='Parent cycle'
   n=next
  }
  for(let i=path.length-1;i>=0;i--){
   const node=path[i]
   if(!node.parent)continue
   node.depth=node.parent.depth?node.parent.depth+1:0
   if(!node.depth)node.reason='Incomplete parent chain'
  }
 }
 for(const n of byId.values())n.parent?.children.push(n)
}

// Measure along the ellipse so the short ends get just as much space per node.
function orbitArc(rx,ry,gap){
 const start=Math.PI/2+gap,step=(Math.PI*2-gap*2)/256
 const arc=[0]
 for(let i=1;i<=256;i++){
  const t=start+step*(i-.5)
  arc.push(arc[i-1]+step*Math.hypot(rx*Math.sin(t),ry*Math.cos(t)))
 }
 function angle(d){
  let lo=0,hi=256
  while(hi-lo>1){
   const m=(lo+hi)>>1
   if(arc[m]<d)lo=m
   else hi=m
  }
  return start+step*(lo+(d-arc[lo])/(arc[hi]-arc[lo]))
 }
 return {length:arc[256],angle}
}

// A subtree occupies a contiguous sector. Its parent sits above the middle
// of that sector. Stay in first-seen order even when activity changes.
function sessionOrbits(hub,width,height,lead=null){
 const tiers=new Map([1,2,3,0].map(i=>[i,[]]))
 const stack=hub.sessions.filter(n=>n!==lead&&(n.parent?.hub!==hub||n.parent===lead)).reverse()
 const order=[]
 let leaves=0
 while(stack.length){
  const n=stack.pop(),last=stack.length
  tiers.get(Math.min(n.depth,3)).push(n)
  order.push(n)
  for(let i=n.children.length-1;i>=0;i--){
   const child=n.children[i]
   if(child.hub===hub)stack.push(child)
  }
  n.slot=null
  if(stack.length===last)n.slot=n.parent?.hub===hub?leaves++ + .5:undefined
 }
 for(let i=order.length-1;i>=0;i--){
  const n=order[i]
  if(n.slot!==null)continue
  const peers=n.children.filter(child=>child.hub===hub)
  n.slot=(peers[0].slot+peers.at(-1).slot)/2
 }
 const bands=[...tiers].filter(([,nodes])=>nodes.length)
 const rx=Math.max(12,width/2-24),ry=Math.max(12,height/2-22)
 const minAxis=Math.min(rx,ry)
 const first=bands.length===1?1:Math.min(.8,Math.max(1.4/(bands.length+.55),(hub.r+27)/minAxis))
 const step=(1-first)/Math.max(1,bands.length-1)
 const room=Math.max(4,bands.length===1?minAxis-hub.r:minAxis*step)
 hub.orbits=[]
 for(const [index,[depth,group]] of bands.entries()){
  const scale=first+step*index,ax=rx*scale,ay=ry*scale
  const gap=ay<hub.r+65?Math.asin(Math.min(.93,62/ax)):0
  const {length,angle}=orbitArc(ax,ay,gap)
  hub.orbits.push({rx:ax,ry:ay,depth})
  const pitch=length/group.length
  const spread=Math.min(1,Math.max(leaves,group.length)/6)
  const target=n=>.5+(n.slot/leaves-.5)*spread
  // Standalone sessions fill unused slots. A long run of them in the log
  // must not push all parents to one side of a busy ring.
  const solo=group.filter(n=>n.slot===undefined)
  let nodes=group
  if(solo.length){
   nodes=Array(group.length)
   let next=0,remaining=group.length-solo.length
   for(const n of group){
    if(n.slot===undefined)continue
    const i=Math.min(group.length-remaining,Math.max(next,Math.floor(target(n)*group.length)))
    nodes[i]=n
    next=i+1
    remaining--
   }
   let j=0
   for(let i=0;i<nodes.length;i++)nodes[i]??=solo[j++]
  }
  // Dense tiers stagger neighboring dots within the band, never into another tier.
  const lanes=Math.min(3,Math.ceil(10/pitch),Math.max(1,Math.floor(room/12)))
  const laneGap=Math.min(12,room/(lanes+1))
  const spacing=Math.min(36,pitch)
  let last=-spacing/2
  for(const [i,n] of nodes.entries()){
   const goal=solo.length?(i+.5)*pitch:length*target(n)
   const pos=Math.min(length-(nodes.length-i-.5)*spacing,Math.max(last+spacing,goal))
   last=pos
   const t=angle(pos),offset=(i%lanes-(lanes-1)/2)*laneGap
   n.x=hub.x+(ax+offset)*Math.cos(t)
   n.y=hub.y+(ay+offset)*Math.sin(t)
   const cap=Math.max(2,Math.min(17,room*.38,spacing*lanes*.42,lanes>1?laneGap*.43:Infinity))
   const weight=n.strength??Math.min(1,Math.log2(n.count+1)/9)
   n.r=Math.max(1.5,cap*(.34+.66*weight))
  }
 }
}
