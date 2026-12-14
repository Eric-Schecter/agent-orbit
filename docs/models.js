'use strict'
function renderModelUsage(data,limit,familyOf){
 if(!$('orbitPage').hidden){
  if(!all.length)closeOrbit()
  else if(tokenOrbit)tokenOrbit.update(data,limit,familyOf,state.live||state.playing,!state.live&&state.time>=end)
  else if(!orbitFailed)openOrbit()
  return
 }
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
// The graph and table work without WebGL, WASM, or a network fetch for 3D assets.
let orbitPending=false,orbitFailed=false
function closeOrbit(){
 tokenOrbit?.dispose()
 tokenOrbit=null
 $('orbitScene').classList.remove('openSand','docked')
 $('orbitScene').replaceChildren()
 $('orbitUnit').textContent=''
 $('orbitCaption').hidden=true
 $('orbitStatus').hidden=false
 $('orbitStatus').textContent='Preparing Token view…'
}
function failOrbit(){
 closeOrbit()
 orbitFailed=true
 $('orbitStatus').textContent='3D view unavailable. Open Models for the same usage data or try a browser with WebGL 2.'
}
async function openOrbit(){
 if(orbitPending)return
 orbitPending=true
 try{
  const style=$('orbitMaterial').value
  const [{createOrbit},material]=await Promise.all([
   import('./token-orbit.mjs?v=arrival1'),
   style==='sand'?import('./orbit-sand.mjs?v=flyby1'):import('./orbit-pieces.mjs')
  ])
  if(style!==$('orbitMaterial').value){dirty=true;return}
  if(!$('orbitPage').hidden&&all.length){
   tokenOrbit=createOrbit({modelUsage,failOrbit,...material})
   dirty=true
  }
 }catch(error){
  console.error(error)
  if(!$('orbitPage').hidden)failOrbit()
 }finally{orbitPending=false}
}
function showModelPage(){
 const orbit=location.hash==='#orbit'
 const open=orbit||location.hash==='#models'
 if(!orbit)closeOrbit()
 orbitFailed=false
 $('orbitPage').hidden=$('orbitCache').hidden=!orbit
 $('modelsPage').hidden=!open
 $('modelsPage').classList.toggle('orbitOpen',orbit)
 $('dashboard').classList.toggle('reporting',open)
 $('modelLink').setAttribute('aria-expanded',String(open&&!orbit))
 $('orbitLink').setAttribute('aria-expanded',String(orbit))
 $(orbit?'toOrbit':'toModels').setAttribute('aria-current','page')
 $(orbit?'toModels':'toOrbit').removeAttribute('aria-current')
 $(open?'modelControls':'graphControls').prepend($('activityScope'))
 $('modelRows').replaceChildren()
 $('modelTotal').textContent='0'
 $('modelSamples').textContent=''
 dirty=true
}
$('orbitMaterial').onchange=()=>{closeOrbit();orbitFailed=false;dirty=true}
$('includeCache').onchange=()=>{dirty=true}
window.addEventListener('hashchange',showModelPage)
showModelPage()
