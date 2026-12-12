import assert from 'node:assert/strict'
import {mountCloud,decodeBatch} from '../docs/cloud.mjs'
import {pack} from '../sync/pack.mjs'

// Minimal DOM and SDK stubs isolate account changes from the network.
class Element extends EventTarget {
 hidden=true
 parentElement=null
 append(e){e.parentElement=this}
 remove(){this.parentElement=null}
 showModal(){this.open=true}
 close(){this.open=false}
 setAttribute(){}
}
const elements=new Map()
function el(id){
 if(!elements.has(id))elements.set(id,new Element())
 return elements.get(id)
}
const classes=new Set()
globalThis.window=new EventTarget()
globalThis.document={
 getElementById:el,
 body:{classList:{toggle:(name,on)=>on?classes.add(name):classes.delete(name)}}
}
const range=el('range'),allTime=el('allTime')
range.value='6'
range.append(allTime)
range.querySelector=()=>allTime
let graphWindow='6'
range.onchange=()=>graphWindow=range.value
range.addEventListener('change',range.onchange)
function choose(hours){range.value=String(hours);range.dispatchEvent(new Event('change'))}

let authChanged,guest,privateQuery
const client={
 authApi:{onAuthStateChanged:(_,cb)=>authChanged=cb,signOut:async()=>authChanged(null)},
 api:{
  orderBy:k=>k,where:(...args)=>args,limit:n=>n,query:(...args)=>args,collection:(_,name)=>name,
  onSnapshot(query,options,publish,fail){
   const record=privateQuery={query,publish,fail}
   return ()=>record.stopped=true
  }
 },
 guestFeed(api,db,ms,publish,fail,decode){
  assert.equal(decode,decodeBatch)
  const record=guest={ms,publish,fail}
  return ()=>record.stopped=true
 }
}
const [item]=pack({family:'Codex',id:'id',rows:[[Date.now(),'id','tool','','read_file',[],'Read','',null,'call']]},'x'.repeat(32))
const doc={id:item.id,data:()=>item}
const snapshot={docs:[doc],size:1,metadata:{fromCache:false}}
const guestData={updates:[['public',{}]],first:true}
let rows=[]
await mountCloud({},{
 range,size:()=>rows.length,
 onLogs(folder,updates,remove){
  if(remove)rows=[]
  for(const [key] of updates)rows.push([folder.guest,key])
 }
},async()=>client)

// Cold start and no recent events. A 7-day view remains reachable without login.
authChanged(null)
assert.equal(guest.ms,6*3600000)
assert.equal(privateQuery,undefined)
assert.equal(allTime.parentElement,null)
guest.publish({updates:[],first:true})
assert(!el('cloudHistory').hidden&&!el('cloudSignIn').hidden)
assert.equal(el('cloudHistory').textContent,'Show last 7 days')
el('cloudHistory').onclick()
assert.equal(guest.ms,168*3600000)
guest.publish(guestData)
assert(!classes.has('welcome')&&classes.has('guest'))
assert.deepEqual(rows,[[true,'public']])

// Google sign-in alone cannot expose private data or unlock All time.
const stale=guest
authChanged({uid:'other'})
assert(stale.stopped)
assert.equal(privateQuery.query[0],'orbitBatches')
assert.equal(privateQuery.query.length,3) // No recent-batch cap for the 7-day view.
privateQuery.publish({...snapshot,metadata:{fromCache:true}})
assert.equal(allTime.parentElement,null)
assert.deepEqual(rows,[])
privateQuery.fail({code:'permission-denied'})
assert(privateQuery.stopped)
guest.publish(guestData)
assert(classes.has('guest'))
assert.equal(allTime.parentElement,null)
assert(!el('cloudSignOut').hidden)
assert.match(el('cloudNotice').textContent,/guest access/)
await el('cloudSignOut').onclick()

// A verified viewer can replay the entire history. Revoking access removes it.
authChanged({uid:'owner'})
privateQuery.publish(snapshot)
assert.equal(allTime.parentElement,range)
assert(!classes.has('guest'))
choose(0)
assert.deepEqual(privateQuery.query,['orbitBatches','toMs'])
privateQuery.publish(snapshot)
assert.deepEqual(rows,[[false,item.id]])
const oldOwner=privateQuery
await el('cloudSignOut').onclick()
assert(oldOwner.stopped)
assert.equal(graphWindow,'6')
assert.equal(allTime.parentElement,null)
assert.deepEqual(rows,[])
assert.equal(guest.ms,6*3600000)
guest.publish(guestData)
oldOwner.publish(snapshot)
stale.publish({updates:[],first:true})
assert.deepEqual(rows,[[true,'public']])

// Offline and empty states still offer the owner login.
guest.fail('unavailable')
assert.equal(el('cloudSignIn').hidden,false)
assert.equal(el('cloudRetry').hidden,false)
el('cloudRetry').onclick()
guest.publish(guestData)
assert(!classes.has('welcome'))
