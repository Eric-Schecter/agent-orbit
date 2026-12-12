// Security rules compare each document's oldest timestamp to the server clock.
// Keep the long-lived listener well inside the week. Fetch old hours once so
// the query never starts failing as the seven-day boundary advances.
const hour=3600000,week=168*hour

export function subscribePublic(api,db,windowMs,update,failed,decode){
 const interval=[hour,6*hour,24*hour,week].includes(windowMs)?windowMs:6*hour
 const collection=api.collection(db,'orbitPublicV1')
 const current=new Map(),invalid=new Set()
 let active=true,initial=true,offline=false,stop,renew,epoch=0
 const emit=(updates,first=false)=>{
  update({updates,first,offline,limited:false,invalid:invalid.size})
 }
 function read(doc,cutoff){
  const s=decode(doc)
  if(!s||s.project!=='Public'||s.rows.some(row=>
    row[4]!=='tool'||row[7]!==''||row[5].some(o=>o.label!==(o.type==='file'?'File':'Terminal')))){
   invalid.add(doc.id)
   return null
  }
  invalid.delete(doc.id)
  return clip(s,cutoff)
 }
 function clip(session,cutoff){
  const rows=session.rows.filter(r=>r[0]>=cutoff)
  if(!rows.length)return null
  return rows.length===session.rows.length?session:{...session,rows}
 }
 function change(id,session,updates){
  if(session)current.set(id,session)
  else current.delete(id)
  updates.push([id,session])
 }
 // Expire old rows during Replay and while idle, even if the writer goes offline.
 function prune(){
  if(!active||initial)return
  const cutoff=Date.now()-interval,updates=[]
  for(const [id,s] of current){
   if(s.rows.some(r=>r[0]<cutoff))change(id,clip(s,cutoff),updates)
  }
  if(updates.length)emit(updates)
 }
 const timer=setInterval(prune,15000)
 const page=globalThis.document
 page?.addEventListener('visibilitychange',prune)
 function close(){
  active=false
  stop?.()
  clearInterval(timer)
  clearTimeout(renew)
  page?.removeEventListener('visibilitychange',prune)
 }
 async function connect(){
  const generation=++epoch,now=Date.now()
  const valid=()=>active&&generation===epoch
  function error(e){
   if(!valid())return
   close()
   failed(e.code)
  }
  try{
   // Public batches span at most one hour. Include the overlapping bucket.
   const split=now-Math.min(interval+hour,25*hour)
   let older=[]
   if(interval===week){
    // A small margin covers transport delay. A slow client clock may require
    // a narrower query; the server always enforces the full privacy boundary.
    for(const margin of [15000,120000,900000]){
     try{
      const history=api.query(collection,api.where('fromMs','>=',now-week+margin),api.where('fromMs','<',split))
      older=(await api.getDocsFromServer(history)).docs
      break
     }catch(e){
      if(!valid())return
      if(e.code!=='permission-denied'||margin===900000)throw e
     }
    }
   }
   if(!valid())return
   const live=api.query(collection,api.where('fromMs','>=',split))
   let first=true
   stop?.()
   stop=api.onSnapshot(live,{includeMetadataChanges:true},snapshot=>{
    if(!valid()||(first&&snapshot.metadata.fromCache))return
    offline=snapshot.metadata.fromCache
    const updates=[],cutoff=Date.now()-interval
    if(first){
     const removed=new Set(current.keys())
     invalid.clear()
     for(const doc of [...older,...snapshot.docs]){
      removed.delete(doc.id)
      change(doc.id,read(doc,cutoff),updates)
     }
     for(const id of removed)change(id,null,updates)
     older=[]
     first=false
    }else{
     for(const {type,doc} of snapshot.docChanges()){
      if(type==='removed')invalid.delete(doc.id)
      change(doc.id,type==='removed'?null:read(doc,cutoff),updates)
     }
    }
    const replace=initial
    initial=false
    emit(updates,replace)
   },error)
   // Refresh the query before it can approach the server's access boundary.
   renew=setTimeout(connect,12*hour)
  }catch(e){error(e)}
 }
 connect()
 return close
}
