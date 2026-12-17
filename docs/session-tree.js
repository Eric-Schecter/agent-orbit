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
 // Older Antigravity collectors omitted all parents. Only promote a root
 // when a visible native child actually names it in the conversation index.
 const nativeParents=new Set()
 for(const n of byId.values()){
  if(n.family==='Antigravity'&&n.parentId)nativeParents.add(n.parentId)
 }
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
  else if(!n.role&&(n.family==='Codex'||(n.family==='Antigravity'&&nativeParents.has(n.id))))n.depth=1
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
 const minAxis=Math.max(12,Math.min(width/2-24,height/2-22))
 const first=bands.length===1?1:Math.min(.8,Math.max(1.4/(bands.length+.55),(hub.r+27)/minAxis))
 const step=(1-first)/Math.max(1,bands.length-1)
 const room=Math.max(4,bands.length===1?minAxis-hub.r:minAxis*step)
 hub.orbits=[]
 for(const [index,[depth,group]] of bands.entries()){
  const radius=minAxis*(first+step*index)
  const gap=radius<hub.r+65?Math.asin(Math.min(.93,62/radius)):0
  const length=radius*(Math.PI*2-2*gap)
  hub.orbits.push({rx:radius,ry:radius,depth})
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
  // Give busy subagent rings extra lanes, using more space inside the
  // orbit than outside it so the outermost icons stay clear of the legend.
  const icons=group.some(n=>n.mark)
  const outside=Math.min(14,room*.32)
  const span=room*.52+outside
  const lanes=icons?Math.min(6,Math.ceil(17/pitch),1+Math.floor(span/11)):
   Math.min(3,Math.ceil(10/pitch),Math.max(1,Math.floor(room/12)))
  const laneGap=icons?Math.min(15,span/Math.max(1,lanes-1)):Math.min(12,room/(lanes+1))
  const extent=(lanes-1)*laneGap
  const inner=radius-(icons?Math.max(extent/2,extent-outside):extent/2)
  // Complete the last column of slots, otherwise the first and last icons
  // can land next to each other on the same lane where the circle closes.
  const slots=Math.ceil(nodes.length/lanes)*lanes
  const spacing=Math.min(36,length/slots)
  const along=spacing*lanes*inner/radius
  const cap=icons?Math.max(2,Math.min(17,room*.38,along*.44,lanes>1?laneGap*.44:Infinity)):
   Math.max(2,Math.min(17,room*.38,spacing*lanes*.42,lanes>1?laneGap*.43:Infinity))
  let last=-spacing/2
  for(const [i,n] of nodes.entries()){
   const goal=lanes>1||solo.length?(i+.5)*length/slots:length*target(n)
   const pos=Math.min(length-(nodes.length-i-.5)*spacing,Math.max(last+spacing,goal))
   last=pos
   const t=Math.PI/2+gap+pos/radius,d=inner+(i%lanes)*laneGap
   n.x=hub.x+d*Math.cos(t)
   n.y=hub.y+d*Math.sin(t)
   const weight=n.strength??Math.min(1,Math.log2(n.count+1)/9)
   // Leave room for a pictogram where the existing lane can accommodate it.
   const base=n.mark?Math.min(10,cap*.68+1.2,cap*.9):cap*.34
   n.r=Math.max(1.5,base+(cap-base)*weight)
  }
 }
}
