// Only the validated, compressed orbitPublicV2 documents belong here. This
// cache never shares a database with Firebase Auth, the owner feed or folders.
const hour=3600000,week=168*hour
const time=n=>Number.isSafeInteger(n)&&n>=0
function pageOK(p){
 return p&&Object.keys(p).length===4&&typeof p.id==='string'&&/^[a-f0-9]{64}$/.test(p.id)&&
  time(p.fromMs)&&time(p.toMs)&&p.fromMs<=p.toMs&&p.toMs-p.fromMs<=hour&&
  typeof p.payload==='string'&&p.payload.length>=31&&p.payload.length<=204800&&
  p.payload.length%4===3&&/^gz:H4sI[A-Za-z0-9+/]+={0,2}$/.test(p.payload)
}

function snapshot(meta,pages,now){
 const cutoff=now-week
 const checkedAt=meta?.checkedAt===undefined?meta?.savedAt:meta.checkedAt
 if(!time(meta?.savedAt)||!time(meta.coverage)||meta.coverage>meta.savedAt||
    !time(checkedAt)||checkedAt>meta.savedAt||
    meta.savedAt<cutoff||meta.savedAt>now||!Array.isArray(pages))return null
 const coverage=Math.max(meta.coverage,cutoff),entries=new Map()
 for(const p of pages){
  if(!pageOK(p)||entries.has(p.id)||p.toMs>meta.savedAt+300000)return null
  // An hour can straddle expiry. The feed revalidates its contents and
  // drops individual expired rows before delivering anything to the UI.
  if(p.toMs>=coverage)entries.set(p.id,p)
 }
 return {coverage,savedAt:meta.savedAt,checkedAt,entries}
}

// A new snapshot replaces its entire queried interval, including removals.
// A slower tab may supply a contiguous prefix but cannot revert a newer tail.
function merge(stored,incoming){
 if(!stored)return incoming
 if(!incoming)return stored
 const [older,newer]=stored.savedAt>incoming.savedAt?[incoming,stored]:[stored,incoming]
 if(older.coverage<newer.coverage&&older.savedAt>=newer.coverage&&
    older.checkedAt>=newer.savedAt-6*hour){
  for(const [id,p] of older.entries){
   if(p.toMs<newer.coverage&&!newer.entries.has(id))newer.entries.set(id,p)
  }
  newer.coverage=older.coverage
  newer.checkedAt=Math.min(older.checkedAt,newer.checkedAt)
 }
 return newer
}

function reconcile(store,records,input){
 const now=Date.now(),meta=records.find(r=>r?.id==='window')
 const pages=records.filter(r=>r?.id!=='window')
 const stored=meta?.count===pages.length?snapshot(meta,pages,now):null
 const result=merge(stored,input&&snapshot(input,input.pages,now))
 if(!stored&&records.length)store.clear()
 if(!result)return null
 const {entries,coverage,savedAt,checkedAt}=result
 const old=new Map(stored?pages.map(p=>[p.id,p]):[])
 for(const id of old.keys())if(!entries.has(id))store.delete(id)
 for(const [id,page] of entries){
  const prev=old.get(id)
  if(!prev||prev.fromMs!==page.fromMs||prev.toMs!==page.toMs||prev.payload!==page.payload)store.put(page)
 }
 if(!stored||coverage!==meta.coverage||savedAt!==meta.savedAt||checkedAt!==meta.checkedAt||entries.size!==meta.count)
  store.put({id:'window',coverage,savedAt,checkedAt,count:entries.size})
 return {coverage,savedAt,checkedAt,pages:[...entries.values()]}
}

export function guestCache(projectId){
 function transaction(input){
  // Serialize the merge across tabs. A blocked upgrade, disabled storage or
  // a quota error must not break live updates or a freshly fetched range.
  if(typeof projectId!=='string'||!/^[a-z0-9-]{1,64}$/.test(projectId))return null
  return new Promise(resolve=>{
   const open=indexedDB.open('orbit-guest-v2-'+projectId,1)
   let canceled=false
   const fail=()=>{canceled=true;resolve(null)}
   open.onblocked=open.onerror=fail
   open.onupgradeneeded=()=>open.result.createObjectStore('pages',{keyPath:'id'})
   open.onsuccess=()=>{
    const db=open.result
    try{
     if(canceled)return
     const tx=db.transaction('pages','readwrite')
     const store=tx.objectStore('pages'),read=store.getAll()
     let result
     read.onsuccess=()=>{
      try{result=reconcile(store,read.result,input)}
      catch{tx.abort()}
     }
     tx.oncomplete=()=>resolve(result)
     tx.onabort=tx.onerror=fail
    }catch{fail()}
    finally{db.close()}
   }
  }).catch(()=>null)
 }
 return {
  async load(){return transaction()},
  async save(input){await transaction(input)}
 }
}
