import assert from 'node:assert/strict'
import {gzipSync} from 'node:zlib'
import {guestCache} from '../docs/guest-cache.mjs'

// Deterministic, request-based IndexedDB double. No persistent browser state.
const databases=new Map(),writes=[]
const originalIDB=globalThis.indexedDB,originalNow=Date.now
const hour=3600000,week=168*hour,start=Date.UTC(2026,2,31,12)
let now=start
Date.now=()=>now
globalThis.indexedDB={
 open(name){
  const request={}
  queueMicrotask(()=>{
   request.result={
    createObjectStore(){databases.set(name,new Map())},
    close(){},
    transaction(_name,mode){
     assert.equal(mode,'readwrite')
     const rows=databases.get(name)
     const store={
      getAll(){
       const read={result:structuredClone([...rows.values()])}
       queueMicrotask(()=>{
        read.onsuccess()
        if(!tx.aborted)tx.oncomplete()
       })
       return read
      },
      put(value){writes.push(value.id);rows.set(value.id,structuredClone(value))},
      delete(id){rows.delete(id)},
      clear(){rows.clear()}
     }
     const tx={objectStore:()=>store,abort(){tx.aborted=true;tx.onabort()}}
     return tx
    }
   }
   if(!databases.has(name))request.onupgradeneeded()
   request.onsuccess()
  })
  return request
 }
}
const gz=value=>'gz:'+gzipSync(JSON.stringify(value)).toString('base64')
const page=(digit,fromMs,toMs=fromMs)=>({id:digit.repeat(64),fromMs,toMs,payload:gz([])})
const wide=start-week,narrow=start-6*hour
const expired=page('0',wide-10),edge=page('1',wide-10,wide+3)
const old=page('2',start-20*hour),live=page('3',start-hour),removed=page('4',start-2*hour)
const changed={...live,payload:gz([{project:'Public',rows:[]}])}
const full={pages:[expired,edge,old,live,removed],coverage:wide-10,savedAt:start}
const cache=guestCache('test-project'),otherTab=guestCache('test-project')
const sorted=pages=>pages.slice().sort((a,b)=>a.id.localeCompare(b.id))
async function expect(pages,coverage,savedAt,checkedAt=start){
 const value=await cache.load()
 assert.deepEqual({...value,pages:sorted(value.pages)},{pages:sorted(pages),coverage,savedAt,checkedAt})
}
try{
 assert.equal(await cache.load(),null)
 await cache.save(full)
 await expect([edge,old,live,removed],wide,start)
 assert.equal(await guestCache('another-project').load(),null)
 const rows=[...databases.values()][0]
 assert.equal(rows.has(expired.id),false)
 writes.length=0
 await cache.save(full)
 assert.deepEqual(writes,[])
 now+=5
 await expect([old,live,removed],wide+5,start)
 assert.equal(rows.has(edge.id),false)
 writes.length=0
 await otherTab.save({pages:[changed],coverage:narrow,savedAt:now})
 await expect([old,changed],wide+5,now)
 assert.deepEqual(writes.filter(id=>id.length===64),[live.id])
 await cache.save(full) // Delayed broad response cannot restore removed pages.
 await expect([old,changed],wide+5,now)
 const reverse=guestCache('reverse')
 await reverse.save({pages:[changed],coverage:narrow,savedAt:now})
 await reverse.save(full)
 assert.deepEqual(sorted((await reverse.load()).pages),[old,changed])
 assert.equal((await reverse.load()).checkedAt,start)
 now++
 await cache.save({pages:[],coverage:narrow,savedAt:now})
 await expect([old],wide+6,now)
 const savedAt=now++
 for(const bad of [
  {...live,id:'owner'}, {...live,uid:'owner'}, {...live,payload:'private'},
  {...live,payload:'gz:H4sI'+'A'.repeat(204800)}, {...live,fromMs:live.toMs+1},
  {...live,toMs:live.fromMs+hour+1}, {...live,fromMs:now+300001,toMs:now+300001}
 ])await cache.save({pages:[bad],coverage:wide,savedAt:now})
 await cache.save({pages:[live,live],coverage:wide,savedAt:now})
 await expect([old],wide+7,savedAt)
 rows.get(old.id).payload='invalid'
 assert.equal(await cache.load(),null)
 assert.equal(rows.size,0)
 await cache.save(full)
 rows.delete(old.id)
 assert.equal(await cache.load(),null)
 await cache.save({...full,checkedAt:start-6*hour})
 await expect([old,live,removed],wide+7,start,start-6*hour)
 await cache.save({pages:[changed],coverage:narrow,savedAt:now})
 await expect([changed],narrow,now,now)
 rows.clear()
 await cache.save(full)
 now=start+week+1
 assert.equal(await cache.load(),null)
 assert.equal(rows.size,0)
 globalThis.indexedDB={open(){const req={};queueMicrotask(()=>req.onblocked());return req}}
 assert.equal(await cache.load(),null)
 globalThis.indexedDB=undefined
 await cache.save(full)
 assert.equal(await cache.load(),null)
}finally{
 Date.now=originalNow
 if(originalIDB===undefined)delete globalThis.indexedDB
 else globalThis.indexedDB=originalIDB
}
