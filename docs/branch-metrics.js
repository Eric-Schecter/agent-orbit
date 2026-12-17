'use strict'

// A summary belongs only to the sender and the visible prefix of the timeline.
// A missing label must neither erase a known model nor inherit it on the row.
function countModel(node,row){
 const label=row[10]
 node.partialModels=!label||label==='Auto'
 if(!label)return
 if(label!=='Auto'||!node.lastModel){
  node.lastModel=label
  node.lastModelAt=row[0]
 }
 const counts=node.modelCounts??=new Map()
 counts.set(label,(counts.get(label)||0)+1)
}
function modelCaption(node){
 if(!node.lastModel)return ''
 if(node.lastModel==='Auto')return 'Auto'
 return (node.partialModels?'Last known · ':'')+node.lastModel
}

// Each event belongs to its sender. Attribute a shared request to the first
// visible call, just as the dashboard does for its overall token total.
function branchMetrics(byId,rows,cursor){
 const result=new Map(),seen=new Set(),order=[]
 function empty(){
  return {events:0,tools:0,tokens:null,input:null,cached:null,samples:0,purposes:new Map(),first:null,last:null}
 }
 for(const n of byId.values()){
  result.set(n.id,{own:empty(),total:empty(),members:1})
  if(!n.parent)order.push(n)
 }
 for(let i=0;i<cursor;i++){
  const row=rows[i],own=result.get(row[1])?.own
  if(!own)continue
  own.events++
  own.first??=row[0]
  own.last=row[0]
  if(row[2]==='tool'){
   const purpose=row[6]||'Other'
   own.tools++
   own.purposes.set(purpose,(own.purposes.get(purpose)||0)+1)
  }
  const u=row[8]
  if(u?.group==null||!Number.isSafeInteger(u.total)||seen.has(u.group))continue
  seen.add(u.group)
  own.samples++
  own.tokens=(own.tokens??0)+u.total
  own.input=(own.input??0)+u.input
  own.cached=(own.cached??0)+(u.cached??0)
 }
 function add(into,part){
  if(!part.events)return
  into.first=Math.min(into.first??part.first,part.first)
  into.last=Math.max(into.last??part.last,part.last)
  into.events+=part.events
  into.tools+=part.tools
  if(part.samples){
   into.samples+=part.samples
   into.tokens=(into.tokens??0)+part.tokens
   into.input=(into.input??0)+part.input
   into.cached=(into.cached??0)+part.cached
  }
  for(const [key,count] of part.purposes)into.purposes.set(key,(into.purposes.get(key)||0)+count)
 }
 // Walk the forest backwards so every subtree is merged just once. Unknown
 // levels can still have known children, so depth alone cannot order this.
 for(const n of order)for(const child of n.children)order.push(child)
 for(let i=order.length-1;i>=0;i--){
  const n=order[i],branch=result.get(n.id)
  add(branch.total,branch.own)
  if(!n.parent)continue
  const parent=result.get(n.parent.id)
  parent.members+=branch.members
  add(parent.total,branch.total)
 }
 return result
}

// Resolve the same forest for the activity filter and branch inspection.
function sessionForest(rows,agents,until=Infinity){
 const nodes=new Map()
 function get(key){
  if(!nodes.has(key)){
   const [family,,parentId,role]=agents[key]
   nodes.set(key,{id:key,family,parentId,role,spawnedBy:new Set()})
  }
  return nodes.get(key)
 }
 for(const [time,from,kind,to] of rows){
  if(time>until)break
  get(from)
  if(to&&kind==='spawn'){
   const child=get(to)
   child.spawnedBy.add(from)
   child.spawnTime??=time
  }
 }
 linkSessions(nodes)
 return nodes
}

// A native parent ID holds for the session, even if its parent is outside
// the time window. A spawn alone is evidence only from that event onward.
function subagentParents(rows,agents,until){
 const nodes=sessionForest(rows,agents,until),parents=new Map()
 for(const n of nodes.values()){
  const id=n.parent?.id||(!nodes.has(n.parentId)&&n.parentId)
  if(!id||id.startsWith('cli:')||n.id.startsWith('cli:'))continue
  const parent=agents[id]
  if(parent&&(parent[0]!==n.family||parent[4]!==agents[n.id][4]))continue
  parents.set(n.id,{id,since:n.parentId?-Infinity:n.spawnTime})
 }
 return parents
}

// Only outbound rows are part of the branch totals. A message to a peer
// doesn't import that peer's other activity.
function branchMembers(id,rows,agents){
 const nodes=sessionForest(rows,agents)
 const found=new Set([id])
 for(const key of found)for(const child of nodes.get(key)?.children||[])found.add(child.id)
 return found
}

function metricValue(stats,field){
 if(field==='uncached')return stats.samples?Math.max(0,stats.tokens-stats.cached):null
 return stats[field]
}

// Recency changes the ranking, but a timestamp is not a volume.
function graphMetric(field){
 return field==='last'?'events':field
}

// Match the ranking scope. A model counts each sender once, including when
// a branch spans models.
function graphMeasures(byId,field,focusedId=''){
 field=graphMetric(field)
 const hubs=new Map()
 function measure(value,delegated){
  return {value,delegated,share:value>0?delegated/value:null}
 }
 for(const n of byId.values()){
  const own=metricValue(n.usage.own,field),total=metricValue(n.usage.total,field)
  n.branchMeasure=measure(total,total==null?null:Math.max(0,total-(own??0)))
  n.measure=focusedId||n.parent?measure(own,0):n.branchMeasure
  if(!hubs.has(n.hub))hubs.set(n.hub,{value:null,delegated:0,max:0,children:0,tokens:null})
  const hub=hubs.get(n.hub)
  if(own!=null)hub.value=(hub.value??0)+own
  // Own usage has already been de-duplicated across the visible timeline.
  // Adding subtree totals here would charge nested requests to every ancestor.
  if(n.parent||n.outsideParent){
   hub.children++
   hub.delegated+=own??0
   const tokens=n.usage.own.tokens
   if(tokens!=null)hub.tokens=(hub.tokens??0)+tokens
  }
  hub.max=Math.max(hub.max,n.measure.value??0)
 }
 for(const [hub,{value,delegated,children,tokens}] of hubs){
  hub.measure=measure(value,value==null?null:delegated)
  hub.subagents={count:children,tokens}
 }
 for(const n of byId.values()){
  const max=hubs.get(n.hub).max
  n.strength=max?Math.sqrt((n.measure.value??0)/max):0
 }
}
