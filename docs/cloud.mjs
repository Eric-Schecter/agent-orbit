// The viewer is read-only. Only the local collector writes to Firestore.
const sdkBase='https://www.gstatic.com/firebasejs/13.4.0/'
const recentLimit=200
const validId=v=>typeof v==='string'&&/^[0-9a-f]{24}$/.test(v)
const families=new Set(['Codex','Claude','Gemini'])
const integer=n=>Number.isSafeInteger(n)&&n>=0
function validRow(r,id){
 if(!Array.isArray(r)||r.length!==10||!integer(r[0])||r[0]>8640000000000000||r[1]!==id)return false
 if(![r[2],r[3],r[4],r[6],r[7],r[9]].every(v=>typeof v==='string'&&v.length<=80))return false
 if(!Array.isArray(r[5])||!r[5].every(o=>o&&typeof o.key==='string'&&typeof o.label==='string'&&['file','terminal'].includes(o.type)))return false
 const u=r[8]
 return u===null||u&&validId(u.group)&&[u.total,u.input,u.output,u.cached,u.reasoning,u.shared].every(integer)
}

export function decodeBatch(doc){
 const data=doc.data()
 if(!integer(data.fromMs)||!integer(data.toMs)||data.toMs<data.fromMs||typeof data.payload!=='string'||data.payload.length>204800)return null
 let s
 try{s=JSON.parse(data.payload)}catch{return null}
 if(!families.has(s?.family)||!validId(s.id)||typeof s.project!=='string'||s.project.length>80)return null
 if(![s.role,s.parent].every(v=>v===''||validId(v)))return null
 if(!Array.isArray(s.rows)||!s.rows.length||s.rows.length>100||!s.rows.every(r=>validRow(r,s.id)&&r[0]>=data.fromMs&&r[0]<=data.toMs))return null
 return {family:s.family,id:s.id,role:s.role,parent:s.parent,project:s.project,rows:s.rows}
}

// Replace by document ID, since a tail batch can gain events or usage after arrival.
// Subscribe only to the selected range. All-time access requires an explicit user action.
export function subscribe(api,db,windowMs,update,failed){
 const filters=[api.orderBy('toMs','desc')]
 if(windowMs)filters.push(api.where('toMs','>=',Date.now()-windowMs),api.limit(recentLimit))
 const query=api.query(api.collection(db,'orbitBatches'),...filters)
 let active=true,first=true
 const invalid=new Set()
 const stop=api.onSnapshot(query,{includeMetadataChanges:true},snapshot=>{
  if(!active)return
  // Wait for server authorization before rendering cached data for a new listener.
  if(first&&snapshot.metadata.fromCache)return
  const changes=first?snapshot.docs.map(doc=>({doc,type:'added'})):snapshot.docChanges()
  const updates=changes.map(({doc,type})=>{
   const session=type==='removed'?null:decodeBatch(doc)
   if(type!=='removed'&&!session)invalid.add(doc.id)
   else invalid.delete(doc.id)
   return [doc.id,session]
  })
  update({updates,first,offline:snapshot.metadata.fromCache,limited:Boolean(windowMs&&snapshot.size===recentLimit),invalid:invalid.size})
  first=false
 },error=>{if(active)failed(error.code)})
 return ()=>{active=false;stop()}
}

export async function mountCloud(config,{range,onLogs,size}){
 const byId=id=>document.getElementById(id)
 const panel=byId('cloudPanel'),dialog=byId('sourceDialog'),manage=byId('manage')
 const signIn=byId('cloudSignIn'),signOut=byId('cloudSignOut'),history=byId('cloudHistory'),retry=byId('cloudRetry')
 const folder={id:'cloud'}
 let unsubscribe,user,db,api,waiting
 byId('sourcePanel').hidden=true
 panel.hidden=false
 dialog.setAttribute('aria-labelledby','cloudTitle')
 manage.textContent='Cloud'
 manage.onclick=()=>dialog.showModal()
 byId('closeCloud').onclick=()=>dialog.close()
 dialog.onclick=e=>{if(e.target===dialog)dialog.close()}
 function status(text,detail){
  byId('health').textContent=text
  byId('cloudStatus').textContent=detail
  const empty=!size()
  document.body.classList.toggle('welcome',empty)
  if(empty&&dialog.open)dialog.close()
  const host=empty?byId('landing'):dialog
  if(panel.parentElement!==host)host.append(panel)
 }
 function clear(){
  clearTimeout(waiting)
  unsubscribe?.()
  unsubscribe=undefined
  if(size())onLogs(folder,[],true)
  history.hidden=retry.hidden=true
 }
 function failed(code){
  clear()
  retry.hidden=false
  const denied=code==='permission-denied'
  status(denied?'Access denied':'Cloud unavailable',denied?
   'This Google account cannot read the private feed. Sign out to switch accounts.':
   'Could not load events. Check your connection or try again later.')
 }
 function watch(){
  if(!user)return
  unsubscribe?.()
  clearTimeout(waiting)
  history.hidden=retry.hidden=true
  const ms=Number(range.value)*3600000
  status('Loading…',ms?'Connecting to the private feed…':'Loading full history…')
  waiting=setTimeout(()=>{
   retry.hidden=false
   status('Connecting…','Still waiting for Firebase. Check your connection or retry.')
  },12000)
  try{
   unsubscribe=subscribe(api,db,ms,({updates,first,offline,limited,invalid})=>{
    clearTimeout(waiting)
    retry.hidden=true
    if(first||updates.length)onLogs(folder,updates,first)
    history.hidden=!ms||Boolean(size()&&!limited)
    const detail=invalid?invalid+' unreadable batches.':limited?'Showing the latest '+recentLimit+' batches. Choose All time for full history.':
      size()?size().toLocaleString()+' events loaded across full batches. The graph counts events in the selected range up to the playhead.':
      ms?'No events in this range. Waiting for activity…':'No events yet. Waiting for the collector…'
    status(offline?'Offline':invalid?'Check data':limited?'Recent batches':'Connected',
      (offline?'Offline. Showing the last update. ':'')+detail)
   },failed)
  }catch{failed()}
 }
 history.onclick=()=>{
  range.value='0'
  range.dispatchEvent(new Event('change'))
  if(dialog.open)dialog.close()
 }
 retry.onclick=watch
 range.addEventListener('change',watch)
 // A restored page must check the current tab's session before showing events again.
 window.addEventListener('pagehide',event=>{
  if(event.persisted){
   clear()
   status('Private feed','Checking access…')
  }
 })
 window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()})
 status('Private feed','Connecting to Firebase…')
 try{
  const [appApi,authApi,storeApi]=await Promise.all(['app','auth','firestore'].map(name=>import(sdkBase+'firebase-'+name+'.js')))
  const app=appApi.initializeApp(config)
  const auth=authApi.initializeAuth(app,{
   persistence:authApi.browserSessionPersistence,
   popupRedirectResolver:authApi.browserPopupRedirectResolver
  })
  api=storeApi
  db=api.getFirestore(app)
  signIn.onclick=async()=>{
   signIn.disabled=true
   try{await authApi.signInWithPopup(auth,new authApi.GoogleAuthProvider())}
   catch(e){
    const issue=/^auth\/[a-z-]+$/.test(e.code)?e.code.slice(5):'unknown'
    const message={
     'popup-blocked':'Allow pop-ups to sign in with Google.',
     'unauthorized-domain':'This site is not authorized for sign-in.',
     'popup-closed-by-user':'Sign in to view your private activity.',
     'web-storage-unsupported':'Allow browser storage for this site to sign in.',
     'network-request-failed':'Google sign-in could not connect. Check your network and try again.',
     'operation-not-allowed':'Google sign-in is disabled for this project.'
    }[issue]
    status('Private feed',message||'Sign-in failed ('+issue+'). Try again or use local folders.')
   }finally{signIn.disabled=false}
  }
  signOut.onclick=async()=>{
   clear()
   status('Signing out…','Signing out…')
   try{await authApi.signOut(auth)}
   catch{status('Sign-out failed','Try signing out again or close this tab.')}
  }
  authApi.onAuthStateChanged(auth,current=>{
   clear()
   user=current
   signIn.hidden=Boolean(user)
   signOut.hidden=!user
   if(user)watch()
   else status('Private feed','Sign in to view your synced activity and replay previous sessions.')
  })
 }catch{
  retry.hidden=false
  retry.onclick=()=>location.reload()
  status('Cloud unavailable','Could not connect to Firebase. Try again or open local folders.')
 }
}
