import {restoreModels} from './model-ids.mjs?v=3'
import {restoreReturns} from './return-times.mjs?v=1'
import {subscribePublic} from './public-feed.mjs?v=5'
import {guestCache} from './guest-cache.mjs?v=1'

// The viewer is read-only. Only the local collector writes to Firestore.
const sdkBase='https://www.gstatic.com/firebasejs/13.4.0/'
const recentLimit=200,week=168*3600000
const validId=v=>typeof v==='string'&&/^[0-9a-f]{24}$/.test(v)
const families=new Set(['Codex','Claude','Gemini','OpenCode','CodeBuddy','DeepSeek Harness','Antigravity'])
const integer=n=>Number.isSafeInteger(n)&&n>=0
function validRow(r,id){
 if(!Array.isArray(r)||r.length!==10||!integer(r[0])||r[0]>8640000000000000||r[1]!==id)return false
 if(![r[2],r[3],r[4],r[6],r[7],r[9]].every(v=>typeof v==='string'&&v.length<=80))return false
 if(!Array.isArray(r[5])||!r[5].every(o=>o&&typeof o.key==='string'&&typeof o.label==='string'&&['file','terminal'].includes(o.type)))return false
 const u=r[8]
 return u===null||u&&validId(u.group)&&[u.total,u.input,u.output,u.cached,u.reasoning,u.shared].every(integer)
}

export function decodeBatch(doc,owner=false){
 return decodeBatchData(doc.data(),owner)
}
function decodeBatchData(data,owner){
 if(!integer(data.fromMs)||!integer(data.toMs)||data.toMs<data.fromMs||typeof data.payload!=='string'||data.payload.length>204800)return null
 let s
 try{s=JSON.parse(data.payload)}catch{return null}
 if(!families.has(s?.family)||!validId(s.id)||typeof s.project!=='string'||s.project.length>80)return null
 if(![s.role,s.parent].every(v=>v===''||validId(v)))return null
 if(!Array.isArray(s.rows)||!s.rows.length||s.rows.length>100||!s.rows.every(r=>validRow(r,s.id)&&r[0]>=data.fromMs&&r[0]<=data.toMs))return null
 restoreModels(s)
 restoreReturns(s)
 const session={family:s.family,id:s.id,role:s.role,parent:s.parent,project:s.project,rows:s.rows}
 // Legacy public pages may still carry device tags. Only the authorized
 // private subscription opts in to decoding device metadata.
 if(owner===true&&s.project!=='Public'&&validId(s.deviceId)){
  session.deviceId=s.deviceId
  if(['Mac','Win','Linux'].includes(s.devicePlatform))session.devicePlatform=s.devicePlatform
 }
 return session
}

// Legacy session aliases are private. They never enter the event stream or
// affect the playback window, the recent batch limit, or usage totals.
export function readDeviceIndex(docs){
 const devices=new Map(),platforms=new Map()
 for(const doc of docs){
  const {fromMs,toMs,payload}=doc.data()
  if(fromMs!==0||toMs!==0||typeof payload!=='string'||payload.length>204800)continue
  let index
  try{index=JSON.parse(payload)}catch{continue}
  if(index?.type!=='devices-v1'||!validId(index.deviceId)||!Array.isArray(index.sessions)||
     index.sessions.length>6000||!index.sessions.every(validId))continue
  const {deviceId:id,devicePlatform:os}=index
  if(['Mac','Win','Linux'].includes(os)){
   platforms.set(id,platforms.has(id)&&platforms.get(id)!==os?'':os)
  }
  for(const s of index.sessions)devices.set(s,devices.has(s)&&devices.get(s)!==id?null:id)
 }
 return {devices,platforms}
}

// Replace by document ID, since a tail batch can gain events or usage after arrival.
// Grow the live query only on demand. Its authorized batches stay in this
// subscription's memory, so narrowing and returning need no additional reads.
export function subscribe(api,db,windowMs,update,failed){
 const filters=[api.orderBy('toMs','desc')]
 const capped=windowMs>0&&windowMs<week
 filters.push(windowMs?api.where('toMs','>=',Date.now()-windowMs):api.where('toMs','>',0))
 if(capped)filters.push(api.limit(recentLimit))
 const query=api.query(api.collection(db,'orbitBatches'),...filters)
 let active=true,ready=false,offline=false,interval=windowMs,shown=new Map(),stop
 const batches=new Map()
 function render(first){
  const cutoff=interval?Date.now()-interval:1
  const recent=interval>0&&interval<week
  const matches=[]
  for(const entry of batches.values())if(entry.toMs>=cutoff)matches.push(entry)
  // Match Firestore's descending order, including its document ID tie-break.
  if(recent&&matches.length>recentLimit){
   matches.sort((a,b)=>b.toMs-a.toMs||(a.id<b.id?1:-1))
   matches.length=recentLimit
  }
  const next=new Map(),updates=[]
  let invalid=0
  for(const entry of matches){
   const {id,session}=entry
   next.set(id,entry)
   if(!session)invalid++
   if(first||shown.get(id)!==entry)updates.push([id,session])
  }
  if(!first)for(const id of shown.keys())if(!next.has(id))updates.push([id,null])
  shown=next
  update({updates,first,offline,limited:recent&&shown.size===recentLimit,invalid})
 }
 function close(){
  if(!active)return
  active=false
  batches.clear()
  shown.clear()
  stop?.()
 }
 close.covers=ms=>active&&(!windowMs||ms>0&&ms<=windowMs)
 close.setWindow=ms=>{
  if(!close.covers(ms))return
  interval=ms
  if(ready)render(true)
 }
 stop=api.onSnapshot(query,{includeMetadataChanges:true},snapshot=>{
  if(!active)return
  // Wait for server authorization before rendering cached data for a new listener.
  offline=snapshot.metadata.fromCache
  if(!ready&&offline)return
  const first=!ready
  const changes=first?snapshot.docs.map(doc=>({doc,type:'added'})):snapshot.docChanges()
  for(const {doc,type} of changes){
   if(type==='removed')batches.delete(doc.id)
   else{
    const data=doc.data()
    batches.set(doc.id,{id:doc.id,toMs:data.toMs,session:decodeBatchData(data,true)})
   }
  }
  ready=true
  render(first)
 },error=>{
  if(!active)return
  close()
  failed(error.code)
 })
 if(!active)stop()
 return close
}

async function connect(config,ownerMode){
 // The public dashboard never initializes Auth or restores a saved account.
 const sdk=name=>import(sdkBase+'firebase-'+name+'.js')
 const [appApi,api,authApi]=await Promise.all([sdk('app'),sdk('firestore'),ownerMode&&sdk('auth')])
 const app=appApi.initializeApp(config)
 // Refill older hours once to pick up backfilled return evidence.
 const client={api,guestFeed:(...args)=>subscribePublic(...args,guestCache(config.projectId+'-ag4'))}
 if(!ownerMode)return {...client,db:api.getFirestore(app)}
 const auth=authApi.initializeAuth(app,{
  persistence:authApi.browserSessionPersistence,
  popupRedirectResolver:authApi.browserPopupRedirectResolver
 })
 return {...client,authApi,auth,db:api.getFirestore(app)}
}

export async function mountCloud(config,{range,onLogs,size,ownerMode=false},init=connect){
 const byId=id=>document.getElementById(id)
 const panel=byId('cloudPanel'),dialog=byId('sourceDialog'),manage=byId('manage')
 const signIn=byId('cloudSignIn'),signOut=byId('cloudSignOut'),history=byId('cloudHistory'),retry=byId('cloudRetry')
 const notice=byId('cloudNotice'),allTime=range.querySelector('option[value="0"]')
 let unsubscribe,waiting,client,account,privateFeed=false,version=0
 let ownerFolder,stopDevices
 byId('sourcePanel').hidden=true
 byId('cloudPublic').hidden=!ownerMode
 panel.hidden=false
 dialog.setAttribute('aria-labelledby','cloudTitle')
 manage.onclick=()=>dialog.showModal()
 byId('closeCloud').onclick=()=>dialog.close()
 dialog.onclick=e=>{if(e.target===dialog)dialog.close()}
 function status(text,detail,loading=false){
  byId('health').textContent=text
  byId('live').textContent=text==='Cached'?'Latest':'Live'
  byId('cloudStatus').textContent=detail
  const empty=!size()
  const connecting=loading&&empty&&!ownerMode
  document.body.classList.toggle('connecting',connecting)
  document.body.classList.toggle('welcome',empty&&!connecting)
  byId('dashboard').inert=byId('toolbar').inert=connecting
  if(empty&&dialog.open)dialog.close()
  const host=empty?byId('landing'):dialog
  if(panel.parentElement!==host)host.append(panel)
 }
 // A Google account alone does not grant access. Wait for a server-confirmed private query.
 function access(owner){
  document.body.classList.toggle('guest',!owner)
  byId('cloudTitle').textContent=owner?'Private activity':ownerMode&&!account?'Owner access':'Public activity'
  manage.textContent=owner?'Cloud':account?'Guest · Account':'Public'
  signIn.hidden=!ownerMode||!client||Boolean(account)
  signOut.hidden=!account
  if(owner){
   if(!allTime.parentElement)range.append(allTime)
  }else{
   if(range.value==='0'){
    range.value='6'
    range.onchange() // Reset the graph window without opening another listener.
   }
   allTime.remove()
  }
  history.textContent=owner?'Load all history':'Show last 7 days'
 }
 function stop(){
  ++version
  clearTimeout(waiting)
  unsubscribe?.()
  unsubscribe=undefined
  history.hidden=retry.hidden=true
 }
 function clear(){
  stop()
  stopDevices?.()
  stopDevices=ownerFolder=undefined
  if(size())onLogs({id:'cloud'},[],true)
  access(false)
 }
 function watchDevices(){
  const {api,db}=client
  const folder=ownerFolder={id:'cloud',guest:false,owner:true}
  const index=api.query(api.collection(db,'orbitBatches'),api.where('toMs','==',0))
  stopDevices=api.onSnapshot(index,{includeMetadataChanges:true},snapshot=>{
   if(ownerFolder!==folder||snapshot.metadata.fromCache)return
   Object.assign(folder,readDeviceIndex(snapshot.docs))
   if(size())onLogs(folder,[])
  },error=>{
   if(ownerFolder===folder)failed(error.code)
  })
 }
 function failed(code){
  clear()
  if(privateFeed&&code==='permission-denied'){
   privateFeed=false
   notice.textContent='This account has guest access only. Sign out to use the owner account.'
   watch()
   return
  }
  retry.hidden=false
  if(code==='resource-exhausted'){
   status('Read limit reached','The cloud read limit has been reached. Try again later or use local folders.')
   return
  }
  status('Cloud unavailable','Could not load events. Check your connection or try again later.')
 }
 function watch(event){
  if(ownerMode&&!account)return
  // An explicit retry, sign-out or account change discards the entire cache.
  const ms=Number(range.value)*3600000
  const move=event?.type==='change'&&(!privateFeed||unsubscribe?.covers?.(ms))&&unsubscribe?.setWindow
  if(move){
   clearTimeout(waiting)
   history.hidden=retry.hidden=true
  }else stop()
  const id=version,guest=!privateFeed
  const {api,db,guestFeed}=client
  const listen=guest?guestFeed:subscribe
  status('Loading…',guest?'Loading public activity…':ms?'Checking private access…':'Loading full history…',true)
  waiting=setTimeout(()=>{
   retry.hidden=false
   status('Connecting…','Still waiting for Firebase. Check your connection or retry.')
  },12000)
  try{
   if(move)return move(ms)
   const cancel=listen(api,db,ms,({updates,first,offline,limited,invalid,cachedAt,partial,reason})=>{
    if(id!==version)return
    const ms=Number(range.value)*3600000
    clearTimeout(waiting)
    retry.hidden=true
    if(first)access(!guest)
    if(first&&!guest&&!ownerFolder)watchDevices()
    if(first||updates.length)onLogs(guest?{id:'cloud',guest:true,owner:false}:ownerFolder,updates,first)
    history.hidden=guest?ms>=week:!ms||Boolean(size()&&!limited)
    if(guest&&cachedAt){
     retry.hidden=false
     const stamp=new Date(cachedAt).toLocaleString()
     const info=reason==='resource-exhausted'?'Cloud read limit reached. ':reason?'Cloud unavailable. ':'Waiting for live updates. '
     const rangeNote=partial?' Only part of this range was saved.':!size()?' No saved events in this range.':''
     status('Cached',info+'Showing public data saved on '+stamp+'.'+rangeNote)
     return
    }
    const detail=invalid?invalid+' unreadable batches.':limited?'Showing the latest '+recentLimit+' batches. Choose All time for full history.':
      !size()?ms?'No events in this range. Waiting for activity…':'No events yet. Waiting for the collector…':
      guest?'Watch live activity or replay the last 7 days. All events in this view are anonymized.':
      size().toLocaleString()+' events loaded across full batches. The graph counts events in the selected range up to the playhead.'
    status(offline?'Offline':invalid?'Check data':limited?'Recent batches':'Connected',
      (offline?'Offline. Showing the last update. ':'')+detail)
   },code=>{if(id===version)failed(code)},decodeBatch)
   if(id===version)unsubscribe=cancel
   else cancel()
  }catch{if(id===version)failed()}
 }
 history.onclick=()=>{
  range.value=privateFeed?'0':'168'
  range.dispatchEvent(new Event('change'))
  if(dialog.open)dialog.close()
 }
 retry.onclick=()=>client&&(!ownerMode||account)?watch():location.reload()
 // A restored page must verify access again before showing a previous session.
 window.addEventListener('pagehide',event=>{
  if(event.persisted){
   clear()
   status('Connecting…',ownerMode?'Checking access…':'Loading public activity…',true)
  }
 })
 window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()})
 access(false)
 status('Connecting…',ownerMode?'Checking access…':'Loading public activity…',true)
 waiting=setTimeout(()=>{
  retry.hidden=false
  status('Connecting…','Still connecting. Check your network or retry.')
 },12000)
 try{
  client=await init(config,ownerMode)
  range.addEventListener('change',watch)
  if(!ownerMode)return watch()
  const {authApi,auth}=client
  signIn.onclick=async()=>{
   signIn.disabled=true
   notice.textContent=''
   try{await authApi.signInWithPopup(auth,new authApi.GoogleAuthProvider())}
   catch(e){
    const issue=/^auth\/[a-z-]+$/.test(e.code)?e.code.slice(5):'unknown'
    const message={
     'popup-blocked':'Allow pop-ups to sign in with Google.',
     'unauthorized-domain':'This site is not authorized for sign-in.',
     'popup-closed-by-user':'Sign-in cancelled.',
     'web-storage-unsupported':'Allow browser storage for this site to sign in.',
     'network-request-failed':'Google sign-in could not connect. Check your network and try again.',
     'operation-not-allowed':'Google sign-in is disabled for this project.'
    }[issue]
    notice.textContent=message||'Sign-in failed ('+issue+'). Try again or use local folders.'
   }finally{signIn.disabled=false}
  }
  signOut.onclick=async()=>{
   clear()
   signOut.disabled=true
   status('Signing out…','Signing out…')
   try{await authApi.signOut(auth)}
   catch{status('Sign-out failed','Try signing out again or close this tab.')}
   finally{signOut.disabled=false}
  }
  authApi.onAuthStateChanged(auth,current=>{
   account=current
   privateFeed=Boolean(current)
   notice.textContent=''
   clear()
   if(current)watch()
   else status('Signed out','Sign in with the authorized Google account to view private activity and all history.')
  })
 }catch{
  clearTimeout(waiting)
  retry.hidden=false
  retry.onclick=()=>location.reload()
  status('Cloud unavailable','Could not connect to Firebase. Try again or open local folders.')
 }
}
