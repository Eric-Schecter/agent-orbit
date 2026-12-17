'use strict'

// The public feed contains purposes and pseudonyms only. Use the two most
// frequent tool categories as a visual cue, never as an inferred task title.
const branchView={id:'',events:false,highlight:'',rows:new Map(),scope:null}
const shortTokens=new Intl.NumberFormat('en-US',{notation:'compact',maximumSignificantDigits:3})
const exactNumber=value=>value==null?'Unavailable':value.toLocaleString('en-US')
const usageText=value=>value==null?'—':shortTokens.format(value)
const topPurposes=stats=>stats.top??=[...stats.purposes].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))
const purposeHeading=s=>s.heading??=topPurposes(s).slice(0,2).map(([p])=>p).join(' · ')||(s.events?'Session activity':'Recipient only')
const rankLabels={tokens:'Tokens',uncached:'Uncached tokens',tools:'Tool calls',events:'Events',last:'Last activity'}

// The session role is a routing alias. Describe only this subagent's visible
// work, using the same primary category as its icon and up to one secondary.
const activityTypes=new Map([
 ['Read',['File reader','reads file contents']],
 ['Search',['Search assistant','finds files or matching text']],
 ['Edit',['Editor','changes files']],
 ['Build',['Builder','compiles or packages code']],
 ['Verify',['Verifier','runs tests or checks']],
 ['Debug',['Debugger','investigates errors']],
 ['Media',['Media processor','works with media files']],
 ['Images',['Image inspector','examines images or screenshots']],
 ['Git',['Git assistant','works with version control']],
 ['Scripts',['Script runner','runs scripts or shell commands']],
 ['Browser',['Browser operator','interacts with web pages']],
 ['Network',['Network client','requests online resources']],
 ['Benchmark',['Performance tester','measures performance']],
 ['Launch',['Launcher','starts applications or services']],
 ['Processes',['Process manager','monitors or controls processes']],
 ['Progress',['Planner','tracks task progress']],
 ['Batch',['Batch processor','runs operations in batches']],
 ['Collaboration',['Coordinator','coordinates with other agents']]
])
function subagentSummary(n){
 if(!n.mark)return ''
 const own=n.usage.own
 const secondary=activityTypes.get(topPurposes(own)[1]?.[0])
 const sentence=action=>action[0].toUpperCase()+action.slice(1)+'.'
 let primary=activityTypes.get(n.mark)
 if(!own.tools){
  if(n.lastKind==='message'||n.lastKind==='reply')primary=['Messenger','exchanges messages with other agents']
  if(n.lastKind==='spawn'||n.lastKind==='dispatch')primary=['Delegator','delegates work to another agent']
 }
 if(!primary){
  const reason=secondary?sentence(secondary[1])+' Other activity is unclassified.':
   !own.events?'No activity from this subagent yet.':
   own.tools?'Tool activity is unclassified.':'Not enough visible activity.'
  return 'Type  Unknown\nPurpose  '+reason+'\n'
 }
 const [type,action]=primary
 const purpose=sentence(action+(secondary?' and '+secondary[1]:''))
 return 'Type  '+type+' · Inferred\nPurpose  '+purpose+'\n'
}

function branchMode(){
 const available=!purposeMode&&!state.agent&&all.length>0
 const show=available&&!branchView.events
 $('branchTabs').hidden=!available
 $('feedTitle').hidden=available
 $('filter').hidden=$('usageKey').hidden=$('feed').hidden=show
 $('branchPane').hidden=!show
 $('branchMetric').hidden=!available
 $('showBranches').setAttribute('aria-pressed',String(show))
 $('showEvents').setAttribute('aria-pressed',String(!show))
 if(!show)branchView.highlight=''
 if(!available){
  branchView.rows.clear()
  $('branchRanks').replaceChildren()
  $('branchSummary').replaceChildren()
  $('branchCaption').replaceChildren()
  $('branchName').textContent=''
  branchView.scope=null
 }
}
function inspectBranch(id){
 branchView.id=id
 if(id)collapsed.delete(agents[id][0])
 branchView.events=false
 branchView.highlight=''
 state.filter=$('filter').value=''
 $('feed').scrollTop=0
 resetMap()
 rebuild()
}
function setupBranches(){
 $('showBranches').onclick=()=>{branchView.events=false;dirty=true}
 $('showEvents').onclick=()=>{branchView.events=true;dirty=true}
 $('replayBranch').onclick=()=>mode(false)
 $('branchMetric').onchange=()=>{
  branchView.highlight=''
  $('branchPane').scrollTop=0
  dirty=true
 }
 const list=$('branchRanks')
 const highlight=e=>{branchView.highlight=e.target.closest('button')?.dataset.session||''}
 list.onpointerover=list.onfocusin=highlight
 list.onpointerleave=list.onfocusout=()=>{branchView.highlight=''}
 list.onclick=e=>{
  const id=e.target.closest('button')?.dataset.session
  if(!id||!agents[id])return
  if(branchView.id)select(state.project,id)
  else inspectBranch(id)
 }
}

function splitMeter(parent,lead,other,max){
 const track=el('span',parent,'','splitMeter')
 for(const value of [lead,other])el('i',track,'').style.width=(max?value*100/max:0)+'%'
 return track
}

function branchSummary(roots,metric){
 const host=$('branchSummary')
 host.replaceChildren()
 const key=el('div',host,'','branchKey')
 el('span',key,branchView.id?'This session':'Lead sessions')
 el('span',key,'Subagents')
 key.title='Each branch starts at the first visible session in a chain. Subagents include all linked descendants.'
 const uncached=metric==='uncached'
 for(const [field,label] of [['tools','Tool calls'],uncached?['uncached','Uncached']:['tokens','Tokens']]){
  let total=0,lead=0,samples=0,input=0,cached=0
  for(const n of roots){
   total+=metricValue(n.usage.total,field)??0
   if(!n.outsideParent||branchView.id)lead+=metricValue(n.usage.own,field)??0
   samples+=n.usage.total.samples
   input+=n.usage.total.input??0
   cached+=n.usage.total.cached??0
  }
  const unavailable=field!=='tools'&&!samples
  const row=el('div',host,'','branchMeasure')
  const title=el('span',row,label+'  ')
  el('b',title,unavailable?'—':field==='tools'?exactNumber(total):usageText(total))
  el('small',row,total?shareLabel({value:total,share:(total-lead)/total}):unavailable?'No usage data':'')
  const track=splitMeter(host,lead,total-lead,total)
  row.title=track.title=unavailable?'No usage records':label+'  '+exactNumber(total)+
   '\nLead sessions  '+exactNumber(lead)+'\nSubagents  '+exactNumber(total-lead)+
   (field==='tokens'?'\nIncludes '+exactNumber(cached)+' cached tokens. Only recorded usage is counted.':
    field==='uncached'?'\nRecorded tokens minus cached input. No price estimate.':'')
  if(field!=='tools'&&samples){
   const note=el('p',host,'','cacheNote')
   el('span',note,usageText(cached)+' cached · '+usageText(uncached?total:total-cached)+' uncached')
   showCacheHit(el('b',note,'','cacheHit'),{input,cached})
   note.title='Each recorded request is counted once. Missing usage is excluded. Uncached includes new input and output.'
  }
 }
 if(!branchView.id)return
 const totals={tools:0,purposes:new Map()}
 for(const n of roots){
  totals.tools+=n.usage.total.tools
  for(const [purpose,count] of n.usage.total.purposes)totals.purposes.set(purpose,(totals.purposes.get(purpose)||0)+count)
 }
 if(!totals.tools)return
 el('div',host,'Top tool purposes','purposeHeading')
 for(const [key,count] of topPurposes(totals).slice(0,3)){
  const row=el('div',host,'','purposeLine')
  el('span',row,key)
  const track=splitMeter(row,count,0,totals.tools)
  track.firstChild.style.background=intentColors[key]||intentColors.Other
  el('span',row,exactNumber(count))
  row.title=key+' · '+(100*count/totals.tools).toFixed(1)+'% of tool calls'
 }
}

// Keep the same buttons across snapshots so focus and scroll survive live data.
function renderBranches(byId){
 const focused=Boolean(branchView.id)
 const roots=[...byId.values()].filter(n=>!n.parent&&n.usage.total.events)
 const items=focused?[...byId.values()]:roots
 const field=$('branchMetric').value
 const stats=n=>focused?n.usage.own:n.usage.total
 const value=n=>metricValue(stats(n),field)
 items.sort((a,b)=>(value(b)??-1)-(value(a)??-1)||stats(b).events-stats(a).events||a.id.localeCompare(b.id))
 const labelFor=v=>field==='last'?(v==null?'—':(date(v)===date(state.time)?'':date(v).slice(5)+' ')+clock(v).slice(0,5)):
  field==='tokens'||field==='uncached'?usageText(v):exactNumber(v)
 // Keep the canvas live in Events mode without rebuilding the hidden list.
 for(const [i,n] of items.slice(0,3).entries()){
  const v=value(n)
  if(v==null||v<=0)continue
  n.rank=i+1
  n.rankValue=labelFor(v)
  n.rankPurpose=purposeHeading(stats(n))
 }
 if($('branchPane').hidden)return
 const max=items.length?value(items[0]):0
 $('branchHead').hidden=!focused
 if(focused)$('branchName').textContent=name(branchView.id)
 const pane=$('branchPane')
 if(branchView.scope!==branchView.id){
  pane.scrollTop=0
  branchView.scope=branchView.id
  branchView.highlight=''
 }
 branchSummary(roots,field)
 const caption=$('branchCaption')
 caption.replaceChildren()
 el('strong',caption,items.length+(focused?(items.length===1?' session':' sessions'):(items.length===1?' branch':' branches')))
 el('span',caption,rankLabels[field]+' ↓')
 const list=$('branchRanks'),keep=new Set()
 for(const [i,n] of items.entries()){
  const s=stats(n),v=value(n),usage=n.usage
  const heading=purposeHeading(s),label=labelFor(v)
  const count=usage.members-1
  const identity=name(n.id)
  const summary=focused?(n.id===branchView.id?'Lead session':'Subagent'):count?count+(count===1?' subagent':' subagents'):n.outsideParent?'Subagent':n.depth?'Solo':'Unknown parent'
  const model=focused?modelCaption(n):''
  const subtitle=identity+'  ·  '+summary+(model?' · '+model:'')
  const tip=subagentSummary(n)+identity+(focused?modelDetails(n):'')+'\n'+exactNumber(s.events)+(s.events===1?' event':' events')+' · '+exactNumber(s.tools)+(s.tools===1?' tool call':' tool calls')+'\n'+
   (s.samples?exactNumber(s.tokens)+' recorded tokens\n'+exactNumber(s.cached)+' cached · '+exactNumber(metricValue(s,'uncached'))+' uncached\nInput cache hit rate  '+cacheHitRate(s):'Token usage unavailable')+
   (s.last!=null?'\nLast event  '+date(s.last)+' '+clock(s.last):'')+
   (focused?'\nInspect session':'\nInspect branch')
  let button=branchView.rows.get(n.id)
  if(!button){
   button=document.createElement('button')
   button.className='branchRow'
   button.dataset.session=n.id
   branchView.rows.set(n.id,button)
  }
  keep.add(n.id)
  const own=metricValue(usage.own,field)??0
  const signature=JSON.stringify([i,heading,label,subtitle,tip,field,max,own,v,n.mark])
  if(button.signature!==signature){
   button.signature=signature
   button.title=tip
   button.replaceChildren()
   el('span',button,'#'+(i+1),i<3?'rank topRank':'rank')
   const title=el('strong',button,heading)
   if(n.mark){
    const icon=document.createElementNS('http://www.w3.org/2000/svg','svg')
    icon.setAttribute('viewBox','0 0 24 24')
    icon.setAttribute('aria-hidden','true')
    icon.style.color=intentColors[n.mark]||'#afc3db'
    const path=document.createElementNS(icon.namespaceURI,'path')
    path.setAttribute('d',activityShapes[n.mark])
    icon.append(path);title.prepend(icon)
   }
   el('b',button,label)
   el('small',button,subtitle)
   if(field!=='last'){
    const bar=splitMeter(button,own,(v??0)-own,max)
    if(focused&&n.id!==branchView.id)bar.firstChild.style.background='var(--sub)'
   }
  }
  if(list.children[i]!==button)list.insertBefore(button,list.children[i]||null)
 }
 for(const [id,button] of branchView.rows)if(!keep.has(id)){
  button.remove()
  branchView.rows.delete(id)
  if(branchView.highlight===id)branchView.highlight=''
 }
}

function highlightBranch(n){
 const key=branchView.id?n?.id:n?.rootId
 if(branchView.matched===key)return
 branchView.rows.get(branchView.matched)?.classList.remove('match')
 branchView.rows.get(key)?.classList.add('match')
 branchView.matched=key
}
