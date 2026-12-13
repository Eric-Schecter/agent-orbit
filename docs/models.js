'use strict'
function renderModelUsage(data,limit,familyOf){
 const {total,identified,requests,groups}=modelUsage(data,limit,familyOf)
 const percent=n=>total?(100*n/total).toFixed(1)+'%':'—'
 const number=n=>n.toLocaleString('en-US')
 $('modelTotal').textContent=number(total)
 $('modelSamples').textContent=number(requests)+' requests · '+percent(identified)+' of tokens attributed to a named model'
 const body=$('modelRows')
 body.replaceChildren()
 for(const g of groups){
  const tr=el('tr',body,'')
  const name=el('th',tr,g.model)
  name.scope='row'
  el('small',name,[...g.agents].sort().join(' · '))
  const volume=el('td',tr,number(g.total))
  const bar=el('div',volume,'','volume')
  const span=el('i',bar,'')
  span.style.width=100*g.total/Math.max(1,groups[0].total)+'%'
  if(['Unreported','Auto','Conflicting labels'].includes(g.model))span.className='unknown'
  for(const value of [percent(g.total),number(g.input-g.cached),number(g.cached),number(g.output),cacheHitRate(g),number(g.requests)])el('td',tr,value)
 }
 $('noUsage').hidden=groups.length>0
}
function showModelPage(){
 const open=location.hash==='#models'
 $('modelsPage').hidden=!open
 $('dashboard').classList.toggle('reporting',open)
 $('modelLink').setAttribute('aria-expanded',String(open))
 $(open?'modelControls':'graphControls').prepend($('activityScope'))
 $('modelRows').replaceChildren()
 dirty=true
}
window.addEventListener('hashchange',showModelPage)
showModelPage()
