'use strict'
const logPaths={Codex:'.codex/sessions',Claude:'.claude/projects',Gemini:'.gemini/tmp'}
async function logDirectory(family,selected){
 const [parent,child]=logPaths[family].split('/')
 const name=selected.name.toLowerCase()
 if(name===parent)return selected.getDirectoryHandle(child)
 if(Object.values(logPaths).some(path=>path.startsWith(name+'/')))
  throw new DOMException('Different agent directory','TypeMismatchError')
 return selected
}
function openLocalFolder(family,startIn){
 const options={id:'orbit-'+family.toLowerCase(),mode:'read'}
 if(startIn)options.startIn=startIn
 return showDirectoryPicker(options)
}
function showManualPath(family,path){
 const input=$('folderPath')
 $('manualPath').hidden=false
 $('openManual').dataset.family=family
 input.value=path
 input.focus()
 input.select()
}
async function pickLocalFolder(family,path,startIn){
 if(startIn)return openLocalFolder(family,startIn)
 // Finish copying while the page still has focus, before opening the native dialog.
 try{await navigator.clipboard.writeText(path)}
 catch{
  showManualPath(family,path)
  return null
 }
 return openLocalFolder(family)
}

// Each read-only grant is independent. A revoked grant must not stop other agents.
async function mountSources(onLogs){
 const folders=new Map(),panel=$('sourcePanel'),modal=$('sourceDialog')
 const types={Codex:'Codex',Claude:'Claude Code',Gemini:'Gemini CLI'}
 function recent(family){
  let last
  for(const f of folders.values())if(f.family===family&&(!last||f.pickedAt>last.pickedAt))last=f
  return last?.handle
 }
 const win=/Win/.test(navigator.platform)
 let db
 const note=text=>{$('notice').textContent=text}
 function request(q){return new Promise((resolve,reject)=>{q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)})}
 function save(f){
  if(!db)return
  const {handle,family,archives,pickedAt}=f
  try{
   const t=db.transaction('folders','readwrite')
   t.onabort=()=>note('Folder access could not be saved. Reopen the folder next time.')
   t.objectStore('folders').put({handle,family,archives,pickedAt},f.id)
  }catch{note('This browser cannot remember folders. Access is limited to this tab.')}
 }
 function summary(){
  const list=[...folders.values()]
  for(const button of $('sourceChoices').children){
   const handle=recent(button.dataset.family)
   button.title=handle?'Start in '+handle.name:'Copy '+button.querySelector('code').textContent+' and open the folder picker'
  }
  const running=list.filter(f=>f.worker)
  const waiting=list.some(f=>!f.worker)
  $('manage').textContent=waiting?'Review sources':list.length?'Sources · '+list.length:'Sources'
  $('health').textContent=running.some(f=>f.busy)?'Indexing…':waiting?'Access needed':
   list.some(f=>f.errors)?'Check sources':all.length?all.length.toLocaleString()+' events':'Local only'
  const welcome=!all.length
  document.body.classList.toggle('welcome',welcome)
  if(welcome&&modal.open)modal.close()
  const host=welcome?$('landing'):modal
  if(panel.parentElement!==host)host.append(panel)
 }
 function remove(f){
  f.worker?.terminate()
  f.worker=null
  note('')
  folders.delete(f.id)
  f.item.remove()
  if(db)db.transaction('folders','readwrite').objectStore('folders').delete(f.id)
  // Only remove Orbit's cached records for this source, never the underlying files.
  const q=indexedDB.open('orbit-codex-v1',1)
  q.onupgradeneeded=()=>q.result.createObjectStore('files')
  q.onsuccess=()=>{
   const index=q.result
   const range=f.id==='last'?IDBKeyRange.bound('','\uffff'):IDBKeyRange.bound([f.id],[f.id,[]])
   index.transaction('files','readwrite').objectStore('files').delete(range)
   index.close()
  }
  onLogs(f,[],true)
  summary()
 }
 function pause(f,message){
  f.worker?.terminate()
  f.worker=null
  f.status.textContent=message
  f.resume.hidden=false
  f.resume.textContent='Resume'
  summary()
 }
 function start(f){
  if(!folders.has(f.id))return
  f.worker?.terminate()
  const worker=f.worker=new Worker('./codex-worker.js?v=local7-returns')
  f.resume.hidden=true
  f.busy=true
  f.status.textContent='Reading folder…'
  summary()
  worker.onerror=()=>pause(f,'Reader failed · Try again')
  worker.onmessage=({data})=>{
   if(worker!==f.worker||!folders.has(f.id))return
   if(data.error)return pause(f,data.error)
   if(data.manifest){
    const known=new Set(data.manifest)
    const stale=[]
    for(const [key,s] of logs)if(s.folder===f.id){
     const path=key.slice(f.id.length+1)
     if(!known.has(path))stale.push([path,null])
    }
    if(stale.length){onLogs(f,stale);summary()}
    return
   }
   const {updates,count,checked,compressed,errors,cacheWarning}=data
   if(updates.length)onLogs(f,updates)
   f.errors=errors
   f.busy=checked<count
   let label=f.busy?'Indexing '+checked+' / '+count:count?'Watching '+count+' file'+(count===1?'':'s'):'No matching logs'
   if(errors)label+=' · '+errors+' unreadable'
   if(cacheWarning)label+=' · Cache unavailable'
   if(!f.busy&&count&&!errors&&!all.length)label+=' · No activity recorded'
   f.status.textContent=label
   if(f.archive){
    f.archive.hidden=!compressed&&!f.archives
    f.archiveLabel.textContent='Include compressed history'+(compressed?' ('+compressed.toLocaleString()+(compressed===1?' file)':' files)'):'')
   }
   summary()
  }
  worker.postMessage({handle:f.handle,family:f.family,id:f.id,archives:f.archives})
 }
 async function resume(f,interactive){
  try{
   const permission=interactive?await f.handle.requestPermission({mode:'read'}):await f.handle.queryPermission({mode:'read'})
   if(permission==='granted')start(f)
   else pause(f,permission==='denied'?'Access denied · Check site permissions':'Permission needed')
  }catch{pause(f,'Unable to open · Remove and add again')}
 }
 function register(f){
  f.pickedAt??=0
  folders.set(f.id,f)
  const item=f.item=el('div',$('savedFolders'),'','savedFolder')
  const info=el('div',item,'')
  el('strong',info,f.family+' / '+f.handle.name)
  f.status=el('small',info,'Checking access…')
  f.resume=el('button',item,'Resume')
  f.resume.hidden=true
  f.resume.onclick=()=>resume(f,true)
  const forget=el('button',item,'Remove','forget')
  forget.title='Forget this folder and its Orbit cache. Files are untouched.'
  forget.onclick=()=>remove(f)
  if(f.family==='Codex'){
   const label=f.archive=el('label',info,'')
   label.hidden=true
   const toggle=el('input',label,'')
   toggle.type='checkbox';toggle.checked=f.archives
   f.archiveLabel=el('span',label,'')
   toggle.onchange=()=>{
    f.archives=toggle.checked
    if(f.archives)note('History is indexed locally. Large archives can take several minutes. Choose All time to see older events.')
    else note('')
    save(f)
    if(!f.archives)onLogs(f,[],false,true)
    if(f.worker)start(f)
   }
  }
 }
 async function add(family,path,dropped){
  note('')
  $('manualPath').hidden=true
  const prior=recent(family)
  try{
   const selected=dropped?await dropped:path?await pickLocalFolder(family,path,prior):await openLocalFolder(family)
   if(!selected||selected.kind!=='directory'){
    if(dropped)note('Drop a log folder rather than an individual file.')
    return
   }
   // Narrow a selected agent directory before passing it to the reader or IndexedDB.
   const handle=await logDirectory(family,selected)
   for(const f of folders.values()){
    if(f.family!==family)continue
    if(await f.handle.isSameEntry(handle)){
     f.handle=handle;f.pickedAt=Date.now();save(f);summary()
     if(!f.worker)start(f)
     else note('This folder is already connected.')
     return
    }
    if(await f.handle.resolve(handle).catch(()=>null)||await handle.resolve(f.handle).catch(()=>null)){
     note('This folder overlaps an existing source. Remove the old source first.')
     return
    }
   }
   const f={handle,family,id:crypto.randomUUID(),archives:false,pickedAt:Date.now()}
   register(f);save(f);start(f)
  }catch(e){
   if(e.name==='AbortError')return
   // A browser permission prompt can outlive the original click.
   if(e.name==='NotFoundError'||e.name==='TypeMismatchError')note('Select the '+logPaths[family]+' folder for '+types[family]+'.')
   else if(path&&e.name==='SecurityError')showManualPath(family,path)
   else note('Could not open that folder. Allow read access and try again.')
  }
 }
 $('openManual').onclick=()=>add($('openManual').dataset.family)
 $('folderPath').onclick=e=>e.target.select()
 $('manage').onclick=()=>modal.showModal()
 $('closeSources').onclick=()=>modal.close()
 modal.addEventListener('click',e=>{if(e.target===modal)modal.close()})
 const mac=/Mac/.test(navigator.platform)
 $('pickerHint').textContent='First time? Add copies the path. '+(mac?
  'Press ⇧ ⌘ G, paste with ⌘ V, then press Return.':
  'Press Ctrl+L, paste with Ctrl+V, then press Enter.')
 $('manualHint').textContent='Copy the selected path with '+(mac?'⌘ C':'Ctrl+C')+', then choose Open folder.'
 for(const [family,title] of Object.entries(types)){
  const path=logPaths[family]
  const button=el('button',$('sourceChoices'),'','sourceChoice')
  button.dataset.family=family
  const dot=el('i',button,'','dot')
  dot.style.color=palette[family]
  el('strong',button,title)
  const location=win?'%USERPROFILE%\\'+path.replaceAll('/','\\'):'~/'+path
  el('code',button,location)
  el('span',button,'+ Add')
  button.setAttribute('aria-label','Add '+title+' folder')
  button.setAttribute('aria-describedby','pickerHint')
  button.disabled=true
  button.onclick=()=>add(family,location)
  button.ondragover=e=>{
   if(!e.dataTransfer.types.includes('Files'))return
   e.preventDefault()
   e.dataTransfer.dropEffect='copy'
   button.classList.add('drop')
  }
  button.ondragleave=()=>button.classList.remove('drop')
  button.ondrop=e=>{
   e.preventDefault()
   button.classList.remove('drop')
   const items=Array.from(e.dataTransfer.items).filter(item=>item.kind==='file')
   if(items.length!==1||!items[0].getAsFileSystemHandle)return note('Drop one folder or use + Add.')
   return add(family,null,items[0].getAsFileSystemHandle())
  }
 }
 if(!window.showDirectoryPicker){
  note('Use desktop Chrome or Edge on HTTPS or localhost to open a folder.')
  return
 }
 try{
  const q=indexedDB.open('orbit-folder',1)
  q.onupgradeneeded=()=>q.result.createObjectStore('folders')
  db=await request(q)
  const store=db.transaction('folders').objectStore('folders')
  const [keys,items]=await Promise.all([request(store.getAllKeys()),request(store.getAll())])
  for(const [i,saved] of items.entries()){
   const f={id:keys[i],...(saved.kind==='directory'?{handle:saved,family:'Codex',archives:false}:saved)}
   if(!f.handle)continue
   register(f);resume(f,false)
  }
 }catch{note('Folder access cannot be saved in this browser. You can still use this tab.')}
 for(const button of $('sourceChoices').children)button.disabled=false
 document.addEventListener('visibilitychange',()=>{
  if(!document.hidden)for(const f of folders.values())f.worker?.postMessage({refresh:true})
 })
 summary()
}
