import assert from 'node:assert/strict'
import {mountCloud,decodeBatch} from '../docs/cloud.mjs'
import {pack} from '../sync/pack.mjs'

// Minimal DOM and SDK stubs isolate account changes from the network.
class Element extends EventTarget {
 #hidden=true
 shown=false
 set hidden(v){this.#hidden=v;if(!v)this.shown=true}
 get hidden(){return this.#hidden}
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
classes.toggle=(name,on)=>on?classes.add(name):classes.delete(name)
let range,allTime,graphWindow,rows
function choose(hours){range.value=String(hours);range.dispatchEvent(new Event('change'))}

let authChanged,guest,privateQuery,indexQuery,lastFolder,subscriptions
const client={
 api:{
  orderBy:k=>k,where:(...args)=>args,limit:n=>n,query:(...args)=>args,collection:(_,name)=>name,
  onSnapshot(query,options,publish,fail){
   const record={query,publish,fail}
   if(query[1]?.[1]==='==')indexQuery=record
   else privateQuery=record
   return ()=>record.stopped=true
  }
 },
 guestFeed(api,db,ms,publish,fail,decode){
  assert.equal(decode,decodeBatch)
  subscriptions++
  const record=guest={ms,publish,fail}
  const stop=()=>record.stopped=true
  stop.setWindow=value=>record.ms=value
  return stop
 }
}
const device='a'.repeat(24)
const [item]=pack({family:'Codex',id:'id',rows:[[Date.now(),'id','tool','','read_file',[],'Read','',null,'call']]},'x'.repeat(32),device,'Mac')
const doc={id:item.id,data:()=>item}
const snapshot={docs:[doc],size:1,metadata:{fromCache:false}}
const guestData={updates:[['public',{}]],first:true}
function mount(ownerMode){
 elements.clear()
 classes.clear()
 classes.add('welcome')
 globalThis.window=new EventTarget()
 globalThis.document={getElementById:el,body:{classList:classes}}
 range=el('range')
 allTime=el('allTime')
 range.value=graphWindow='6'
 range.append(allTime)
 range.querySelector=()=>allTime
 range.onchange=()=>graphWindow=range.value
 range.addEventListener('change',range.onchange)
 rows=[]
 subscriptions=0
 authChanged=guest=privateQuery=indexQuery=lastFolder=undefined
 return mountCloud({},{
  ownerMode,range,size:()=>rows.length,
  onLogs(folder,updates,remove){
   lastFolder=folder
   if(remove)rows=[]
   for(const [key,s] of updates){
    assert.equal(folder.owner,!folder.guest)
    assert.equal(s.deviceId,folder.guest?undefined:device)
    assert.equal(s.devicePlatform,folder.guest?undefined:'Mac')
    rows.push([folder.guest,key])
   }
  }
 },async(_,requested)=>{
  assert.equal(requested,Boolean(ownerMode))
  if(!ownerMode)return client // Public clients have no Google auth SDK.
  return {...client,authApi:{
   onAuthStateChanged:(_,cb)=>authChanged=cb,
   signOut:async()=>authChanged(null)
  }}
 })
}

function checkPublic(){
 assert.equal(privateQuery,undefined)
 assert.equal(allTime.parentElement,null)
 assert.equal(el('manage').textContent,'Public')
 assert.equal(el('cloudSignIn').shown,false)
 assert.equal(el('cloudSignOut').shown,false)
 for(const id of ['cloudStatus','cloudNotice','cloudTitle']){
  assert.doesNotMatch(el(id).textContent||'',/google|sign in/i)
 }
}

// Cold start and no recent events. A 7-day view remains reachable without login.
const starting=mount()
assert.equal(el('cloudSignIn').shown,false)
assert(classes.has('connecting')&&!classes.has('welcome'))
await starting
checkPublic()
assert(el('dashboard').inert&&el('toolbar').inert)
assert.equal(guest.ms,6*3600000)
guest.publish({updates:[],first:true})
checkPublic()
assert(!el('dashboard').inert&&!el('toolbar').inert)
assert(!el('cloudHistory').hidden)
assert.equal(el('cloudHistory').textContent,'Show last 7 days')
el('cloudHistory').onclick()
assert.equal(guest.ms,168*3600000)
assert.equal(subscriptions,1)
guest.publish(guestData)
assert(!classes.has('welcome')&&classes.has('guest'))
assert.deepEqual(rows,[[true,'public']])
el('manage').onclick()
assert(el('sourceDialog').open)
checkPublic()
el('closeCloud').onclick()

// A failed guest subscription must offer a retry, never an account prompt.
const offline=guest
guest.fail('unavailable')
checkPublic()
assert(offline.stopped)
assert.equal(el('cloudRetry').hidden,false)
el('cloudRetry').onclick()
assert.equal(subscriptions,2)
assert.equal(guest.ms,168*3600000)
guest.publish(guestData)
offline.publish({updates:[],first:true})
assert.deepEqual(rows,[[true,'public']])
checkPublic()
guest.publish({...guestData,offline:true,cachedAt:Date.now(),reason:'resource-exhausted',partial:true})
assert.equal(el('health').textContent,'Cached')
assert.equal(el('live').textContent,'Latest')
assert.match(el('cloudStatus').textContent,/read limit.*part of this range/i)
assert(!el('cloudRetry').hidden)
guest.publish({updates:[],first:false,offline:false})
assert.equal(el('live').textContent,'Live')
assert(el('cloudRetry').hidden)
guest.fail('resource-exhausted')
assert.match(el('cloudStatus').textContent,/cloud read limit/i)
assert.equal(rows.length,0)

// Only the owner entry point waits for Google. No guest reads during login.
await mount(true)
assert.equal(el('cloudSignIn').shown,false)
authChanged(null)
assert.equal(el('cloudPublic').hidden,false)
assert.equal(el('cloudSignIn').hidden,false)
assert.equal(typeof el('cloudSignIn').onclick,'function')
assert.equal(subscriptions,0)
assert.equal(privateQuery,undefined)

// Google sign-in alone cannot expose private data or unlock All time.
authChanged({uid:'other'})
assert.equal(privateQuery.query[0],'orbitBatches')
privateQuery.publish({...snapshot,metadata:{fromCache:true}})
assert.equal(indexQuery,undefined)
assert.equal(allTime.parentElement,null)
assert.deepEqual(rows,[])
privateQuery.fail({code:'permission-denied'})
assert.equal(indexQuery,undefined)
assert(privateQuery.stopped)
assert.equal(subscriptions,1)
guest.publish(guestData)
assert(classes.has('guest'))
assert.equal(allTime.parentElement,null)
assert(!el('cloudSignOut').hidden)
assert.match(el('cloudNotice').textContent,/guest access/)
const stale=guest
await el('cloudSignOut').onclick()
assert(stale.stopped)
assert.equal(el('cloudSignIn').hidden,false)
assert.equal(subscriptions,1)
assert.deepEqual(rows,[])

// A verified viewer can replay the entire history. Revoking access removes it.
authChanged({uid:'owner'})
privateQuery.publish(snapshot)
const directory=indexQuery
assert.deepEqual(directory.query,['orbitBatches',['toMs','==',0]])
const id=JSON.parse(item.payload).id
const indexSnapshot={docs:[{data:()=>({fromMs:0,toMs:0,payload:JSON.stringify({
 type:'devices-v1',deviceId:device,devicePlatform:'Mac',sessions:[id]
})})}],metadata:{fromCache:false}}
directory.publish({...indexSnapshot,metadata:{fromCache:true}})
assert.equal(lastFolder.devices,undefined)
directory.publish(indexSnapshot)
assert.equal(lastFolder.devices.get(id),device)
assert.equal(lastFolder.platforms.get(device),'Mac')
assert.deepEqual(rows,[[false,item.id]])
assert.equal(allTime.parentElement,range)
assert(!classes.has('guest'))
const shortQuery=privateQuery
choose(1)
choose(6)
assert.equal(privateQuery,shortQuery)
assert(!shortQuery.stopped)
choose(168)
assert(shortQuery.stopped)
assert.equal(privateQuery.query.length,3) // No recent-batch cap for the 7-day view.
const sevenDays=privateQuery
choose(24)
assert.equal(privateQuery,sevenDays) // Narrowed during the first server read.
privateQuery.publish(snapshot)
choose(168)
assert.equal(privateQuery,sevenDays)
assert(!sevenDays.stopped)
choose(0)
assert(sevenDays.stopped)
assert.deepEqual(privateQuery.query,['orbitBatches','toMs',['toMs','>',0]])
assert.equal(indexQuery,directory)
privateQuery.publish(snapshot)
assert.deepEqual(rows,[[false,item.id]])
const oldOwner=privateQuery
for(const hours of [1,24,168,6,0]){
 choose(hours)
 assert.equal(privateQuery,oldOwner)
 assert(!oldOwner.stopped)
 assert.equal(indexQuery,directory)
 assert.deepEqual(rows,[[false,item.id]])
}
await el('cloudSignOut').onclick()
assert(oldOwner.stopped)
assert(directory.stopped)
directory.publish(indexSnapshot)
assert.equal(lastFolder.devices,undefined)
assert.equal(graphWindow,'6')
assert.equal(allTime.parentElement,null)
assert.deepEqual(rows,[])
assert.equal(subscriptions,1)
assert.equal(el('cloudSignIn').hidden,false)
oldOwner.publish(snapshot)
stale.publish(guestData)
assert.deepEqual(rows,[])
assert.equal(allTime.parentElement,null)

// Restoring an existing session should go straight to the access check.
await mount(true)
authChanged({uid:'owner'})
assert.equal(el('cloudSignIn').shown,false)
assert.equal(allTime.parentElement,null)
privateQuery.publish(snapshot)
assert.equal(el('cloudSignIn').shown,false)
assert.equal(allTime.parentElement,range)
assert.equal(subscriptions,0)
choose(0)
privateQuery.publish(snapshot)
choose(1)
const revoked=privateQuery
indexQuery.fail({code:'permission-denied'})
assert(indexQuery.stopped&&revoked.stopped)
assert.deepEqual(rows,[])
assert.equal(allTime.parentElement,null)
assert(classes.has('guest'))
guest.publish(guestData)
revoked.publish(snapshot)
assert.deepEqual(rows,[[true,'public']])
