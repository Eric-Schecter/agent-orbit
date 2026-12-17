'use strict'

// Correlate already de-duplicated rows. Never write through to a session, a
// tool destination, a parent, or a usage group. Receipt of a request and
// attribution of later work are different claims.
function crossActivity(events,agents,pages){
 const admission=120000,idle=120000,lifetime=600000
 const evidence=new Map(),groups=new Map(),seen=new Set(),explicit=new Set()
 const isCross=r=>!!(r[3]&&agents[r[3]]&&agents[r[1]]?.[0]!==agents[r[3]][0])
 function group(row,family){
  const origin=agents[row[1]]?.[4]
  // A guest page groups uploads, not necessarily physical devices. Never
  // equate all guests, unassigned collectors or identical platform labels.
  const source=origin==='Cloud'?pages?.get(row):
   (origin==='Local'||validDeviceId(origin))?origin:null
  if(!source)return
  const key=family+'/'+source
  if(!groups.has(key))groups.set(key,{starts:[],requests:[]})
  return groups.get(key)
 }
 for(const row of events){
  const [,actor,kind,to]=row
  const [family,,parent,role]=agents[actor]
  if(!seen.has(actor)){
   seen.add(actor)
   if(!parent&&!role&&kind!=='failure'&&kind!=='stop')group(row,family)?.starts.push(row)
  }
  if(!isCross(row))continue
  const cli=to.startsWith('cli:')
  const link={request:row,recipient:cli?'':to,inferred:false,first:null}
  // Receipt of the result is independent of attribution to a session.
  // The caller can observe an exit even if no recipient log is available.
  const marker=row[11]
  if(cli&&kind==='dispatch'&&Array.isArray(marker)&&marker.length===2){
   const [at,signal]=marker
   if(Number.isSafeInteger(at)&&at>=row[0]&&at-row[0]<=86400000&&['exit','mcp','error','end'].includes(signal))
    link.back={at,signal,inferred:signal==='end'}
  }
  evidence.set(row,link)
  if(cli&&kind==='dispatch')group(row,agents[to][0])?.requests.push(link)
  else if(!cli&&['dispatch','spawn','message'].includes(kind))explicit.add(to)
 }
 // A first observed row is only a hint. Require one candidate in both
 // directions. Overlapping requests and competing starts have no winner.
 const inferredStarts=new Map()
 for(const {requests,starts} of groups.values()){
  let lo=0,hi=0
  for(const [i,link] of requests.entries()){
   const t=link.request[0]
   while(lo<starts.length&&starts[lo][0]<t)lo++
   hi=Math.max(lo,hi)
   while(hi<starts.length&&starts[hi][0]<=t+admission)hi++
   if(hi-lo!==1)continue
   const start=starts[lo],id=start[1]
   const prev=requests[i-1],next=requests[i+1]
   if(explicit.has(id)||(prev&&prev.request[0]+admission>=start[0])||
      (next&&next.request[0]<=start[0]))continue
   link.recipient=id
   link.inferred=true
   link.publicBatch=agents[id][4]==='Cloud'
   inferredStarts.set(start,link)
  }
 }
 const active=new Map()
 function begin(link){
  active.set(link.recipient,{link,last:link.request[0]})
 }
 for(const row of events){
  const [time,actor,kind,to]=row
  const start=inferredStarts.get(row)
  if(start)begin(start)
  const flow=active.get(actor)
  if(flow){
   const {link,last}=flow
   if(time-last>idle||time-link.request[0]>lifetime||time>link.back?.at||kind==='failure'||kind==='stop'){
    active.delete(actor)
   }else{
    // A forwarded request remains its own recorded event. Never count it
    // again as an additional operation for the preceding delegation.
    if(!isCross(row)&&kind!=='session'){
     link.first??=row
     evidence.set(row,link)
     // A text response identifies a plausible finish, not delivery. An
     // addressed reply already has its own route and must not be echoed.
     if(kind==='reply'&&!to&&!link.back&&link.request[2]==='dispatch')
      link.back={at:time,signal:'reply',inferred:true,basis:row}
    }
    flow.last=time
    if(kind==='reply')active.delete(actor)
   }
  }
  if(isCross(row)&&!to.startsWith('cli:')){
   if(kind==='stop'||kind==='failure')active.delete(to)
   if(kind==='dispatch'||kind==='spawn'||kind==='message')begin(evidence.get(row))
  }
 }
 return evidence
}

// Return times are animation cues, never event rows or token samples.
// Keep both the dispatch and any inferred reply inside the active selection.
function returnSchedule(rows,evidence){
 const schedule=[],selected=new Set()
 for(const row of rows){
  const link=evidence.get(row)
  if(!link?.back)continue
  if(link.request===row)selected.add(link)
  if(selected.has(link)&&row===(link.back.basis||link.request))schedule.push([link.back.at,link])
 }
 return schedule.sort((a,b)=>a[0]-b[0])
}

// A guest refresh can take longer than a pulse. Give a newly received
// result one animation without shifting its historical time or restarting
// it on every snapshot, including when a guess is later confirmed.
function liveReturns(previous,current,now){
 const seen=new Map()
 const key=r=>JSON.stringify([r[1],r[0],r[9]])
 for(const [row,link] of previous){
  if(link.request===row&&link.back)seen.set(key(row),link.back.liveAt??link.back.at)
 }
 for(const [row,link] of current){
  if(link.request!==row||!link.back)continue
  const {at}=link.back
  const prior=seen.get(key(row))
  if(prior!=null)link.back.liveAt=prior
  else if(at<=now&&at>=now-60000)link.back.liveAt=now
 }
}

function returnDetails(link,agents){
 const {at,signal,inferred}=link.back
 const [,caller,,to]=link.request
 const direction=agents[to][0]+' → '+agents[caller][0]
 const label=inferred?'Inferred return':signal==='error'?'Confirmed error':'Confirmed return'
 const reason={
  exit:'The caller recorded a zero exit code. Task quality is unknown.',
  mcp:'The caller received a tool response.',
  error:'The caller recorded a failed invocation or a nonzero exit code.',
  end:'The tool ended without a recorded result.',
  reply:'A matched session replied. Receipt by the caller was not recorded.'
 }[signal]
 return {at,direction,label,reason,inferred,error:signal==='error'}
}

// Use the visible request as the gate, even when the two agents have
// different project aliases. A focused session can inspect either end.
function crossRows(events,evidence,from,to,accept){
 const included=new Set(),visible=new Set()
 for(const r of events){
  if(r[0]<from||r[0]>to)continue
  const link=evidence.get(r)
  if(!link)continue
  if(link.request===r)visible.add(link)
  if(accept(r))included.add(link)
 }
 return events.filter(r=>{
  const link=evidence.get(r)
  return r[0]>=from&&r[0]<=to&&visible.has(link)&&included.has(link)
 })
}

function evidenceText(link,row,agents,playhead){
 const request=row===link.request
 const known=!link.request[3].startsWith('cli:')
 const seen=link.first&&link.first[0]<=playhead
 const family=agents[link.request[1]][0]
 if(request&&!known&&!seen)return ['Confirmed request','The target agent is recorded. No receiving session has been matched here.']
 if(request&&known)return ['Confirmed link','The destination session is recorded.']
 if(!link.inferred)return ['Confirmed session · from '+family,'The recorded recipient logged this activity.']
 const seconds=Math.round((link.first[0]-link.request[0])/1000)
 const reason='One matching session first observed in the '+(link.publicBatch?'same public batch (device unknown)':'same source')+
  ' within 2 min. First follow-up +'+seconds+'s. No shared session ID.'
 return [request?'Confirmed request · Inferred session':'Inferred · from '+family,reason]
}
