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
