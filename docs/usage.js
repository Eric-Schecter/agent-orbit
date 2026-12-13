'use strict'

// Count a model request at its first visible call, even across time bins.
function timelineBins(data,from,to,n,limit=data.length){
 const bins=Array.from({length:n},()=>({count:0,total:0,input:0,cached:0,samples:0,link:false}))
 const seen=new Set()
 for(let i=0;i<limit;i++){
  const row=data[i]
  if(row[0]<from||row[0]>to)continue
  const j=Math.min(n-1,Math.floor((row[0]-from)/Math.max(1,to-from)*n))
  const b=bins[j],u=row[8]
  b.count++
  if(row[3])b.link=true
  if(u?.group==null||!Number.isSafeInteger(u.total)||seen.has(u.group))continue
  seen.add(u.group)
  b.samples++;b.total+=u.total;b.input+=u.input;b.cached+=u.cached
 }
 return bins
}

// Weight by recorded input volume. Outputs never enter the denominator.
function cacheHitRate({input,cached}){
 return input>0&&cached>=0&&cached<=input?(100*cached/input).toFixed(1)+'%':'—'
}
function showCacheHit(element,usage){
 const rate=cacheHitRate(usage)
 element.textContent='Cache hit '+rate
 element.title=rate==='—'?'No usable input token counts':
  usage.cached.toLocaleString('en-US')+' cached / '+usage.input.toLocaleString('en-US')+' input tokens'+
  '\nRecorded requests up to the playhead. Shared requests count once. Output tokens are excluded.'
}

// A request can be split across tools or documents. Resolve labels only
// within the same usage group, never from a nearby event in the session.
function modelUsage(data,limit=data.length,familyOf=()=>null){
 const requests=new Map()
 for(let i=0;i<limit;i++){
  const row=data[i],u=row[8]
  if(u?.group==null||!Number.isSafeInteger(u.total))continue
  let req=requests.get(u.group)
  if(!req){
   req={u,source:row[1],label:'',auto:false,conflict:false}
   requests.set(u.group,req)
  }
  const label=row[10]
  if(label==='Auto')req.auto=true
  else if(label){
   if(req.label&&req.label!==label)req.conflict=true
   req.label=label
  }
 }
 const groups=new Map()
 let total=0,identified=0
 for(const {u,source,label,auto,conflict} of requests.values()){
  const model=conflict?'Conflicting labels':label||(auto?'Auto':'Unreported')
  if(!groups.has(model))groups.set(model,{model,total:0,input:0,cached:0,output:0,requests:0,agents:new Set()})
  const g=groups.get(model)
  g.requests++;g.total+=u.total;g.input+=u.input;g.cached+=u.cached;g.output+=u.output
  const family=familyOf(source)
  if(family)g.agents.add(family)
  total+=u.total
  if(label&&!conflict)identified+=u.total
 }
 return {total,identified,requests:requests.size,groups:[...groups.values()].sort((a,b)=>b.total-a.total||a.model.localeCompare(b.model))}
}
