import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {packPublic} from '../sync/public-pack.mjs'

const api={}
vm.runInNewContext(readFileSync(new URL('../docs/session-tree.js',import.meta.url),'utf8'),api)
const {sessionTargets,linkSessions}=api
const session=(id,parent='',role='',family='Codex')=>({id,parent,role,family})
const main=session('main'),a=session('a','main','reviewer'),b=session('b','main','writer')
const sub=session('sub','a','writer'),extra=session('extra','main','writer')
const orphan=session('orphan','unloaded','helper'),child=session('child','orphan','helper')
const loop=[session('x','y'),session('y','x'),session('self','self')]
const target=sessionTargets([main,a,b,{...b},sub,orphan,child,...loop])
assert.equal(target(main,'writer'),'b')
assert.equal(target(a,'writer'),'sub')
assert.equal(target(b,'reviewer'),'a')
assert.equal(target(sub,'root'),'main')
assert.equal(target(main,'root'),'')
assert.equal(target(child,'root'),'')
assert.equal(target(loop[0],'root'),'')
assert.equal(target(loop[2],'root'),'')
assert.equal(target(main,'missing'),'')
const ambiguous=sessionTargets([main,a,b,extra,{...b}])
assert.equal(ambiguous(main,'writer'),'')
assert.equal(ambiguous(a,'writer'),'')
assert.equal(ambiguous(a,'b'),'b')

// Match full private aliases after the same remapping used by the public feed.
const [m,c,g]=[main,a,sub].map(s=>{
 const dest=s===main?'reviewer':'root'
 const row=[1,s.id,s===main?'spawn':'message',dest,'tool',[],'Collaboration','',null,'call']
 const [batch]=packPublic({...s,rows:[row]},'x'.repeat(32),2)
 return JSON.parse(batch.payload)
})
const resolve=sessionTargets([m,c,g])
assert.equal(resolve(m,m.rows[0][3]),c.id)
assert.equal(resolve(g,g.rows[0][3]),m.id)

function nodes(sessions){
 return new Map(sessions.map(s=>[s.id,{...s,parentId:s.parent,spawnedBy:new Set()}]))
}
const byId=nodes([sub,b,a,main,child,orphan,...loop,session('descendant','x'),
 session('other','','','Gemini'),session('partial','','helper'),session('conflict')])
const get=id=>byId.get(id)
get('a').spawnedBy.add('b') // Recorded parent wins.
get('orphan').spawnedBy.add('main')
get('conflict').spawnedBy=new Set(['a','b'])
linkSessions(byId)
assert.deepEqual(Array.from(get('main').children,n=>n.id),['b','a'])
assert.equal(get('sub').depth,3)
assert.equal(get('sub').parent,get('a'))
assert.equal(get('a').depth,2)
assert.equal(get('main').depth,1)
for(const id of ['partial','other','orphan','conflict','self','x','y']){
 assert.equal(get(id).depth,0)
 assert(get(id).reason)
 assert.equal(get(id).parent,null)
}
assert.equal(get('descendant').parent,get('x'))
assert.equal(get('descendant').depth,0)
assert.equal(get('child').parent,get('orphan'))
assert.equal(get('child').depth,0)

// Replaying forward then backward must neither leak an edge nor duplicate it.
get('other').spawnedBy.add('sub')
linkSessions(byId)
assert.equal(get('other').depth,4)
assert.equal(get('sub').children.length,1)
get('other').spawnedBy.clear()
linkSessions(byId)
assert.equal(get('other').depth,0)
assert.equal(get('sub').children.length,0)
assert.equal(get('main').children.length,2)

const chain=Array.from({length:12000},(_,i)=>session(String(i),i?String(i-1):'')).reverse()
const deep=nodes(chain)
linkSessions(deep)
assert.equal(deep.get('11999').depth,12000)
assert.equal(sessionTargets(chain)(chain[0],'root'),'0')

function orbit(sessions,w=1000,h=540){
 const graph=nodes(sessions)
 const hub={x:w/2,y:h/2,r:30,sessions:[...graph.values()]}
 for(const n of hub.sessions)Object.assign(n,{hub,count:10})
 linkSessions(graph)
 api.sessionOrbits(hub,w,h)
 for(const n of hub.sessions){
  assert(n.r>0&&n.x>=n.r&&n.x+n.r<=w&&n.y>=n.r&&n.y+n.r<=h)
 }
 return {graph,hub}
}
const ag=(id,parent='')=>session(id,parent,'','Antigravity')
const native=orbit([ag('kid','parent'),ag('parent'),ag('grandchild','kid'),ag('missing','hidden'),ag('legacy')])
assert.deepEqual(Array.from(native.hub.orbits,o=>o.depth),[1,2,3,0])
for(const [id,level] of [['parent',1],['kid',2],['grandchild',3],['missing',0],['legacy',0]]){
 assert.equal(native.graph.get(id).depth,level)
}
assert.equal(native.graph.get('missing').reason,'Parent outside view')
native.graph.delete('kid')
linkSessions(native.graph)
assert.equal(native.graph.get('parent').depth,0)
assert.equal(native.graph.get('grandchild').depth,0)

const tree=orbit([main,a,b,sub,orphan])
assert.deepEqual(Array.from(tree.hub.orbits,o=>o.depth),[1,2,3,0])
for(const n of tree.hub.sessions){
 const band=tree.hub.orbits.find(o=>o.depth===n.depth)
 const d=Math.hypot((n.x-tree.hub.x)/band.rx,(n.y-tree.hub.y)/band.ry)
 assert(Math.abs(1-d)<1e-6)
}
const before=tree.hub.sessions.map(n=>[n.x,n.y])
tree.graph.get('b').count=1500
api.sessionOrbits(tree.hub,1000,540)
assert.deepEqual(tree.hub.sessions.map(n=>[n.x,n.y]),before)
assert(tree.graph.get('b').r>tree.graph.get('a').r)

// A long run of independent sessions must not squeeze all branches together.
const busy=Array.from({length:16},(_,i)=>session('parent'+i))
const solo=Array.from({length:65},(_,i)=>session('solo'+i))
const children=Array.from({length:160},(_,i)=>session('child'+i,'parent'+Math.floor(i/10)))
for(const [width,height] of [[1040,580],[580,1040],[300,300]]){
 const {graph,hub}=orbit([...busy,...solo,...children],width,height)
 assert.deepEqual(Array.from(hub.orbits,o=>o.depth),[1,2])
 for(const ring of hub.orbits){
  assert.equal(ring.rx,ring.ry)
  assert(ring.rx<=Math.min(width,height)/2)
 }
 const points=hub.sessions.map(n=>n.x.toFixed(2)+'/'+n.y.toFixed(2))
 assert.equal(new Set(points).size,hub.sessions.length)
 for(const s of busy){
  const parent=graph.get(s.id)
  for(const c of parent.children){
   assert((c.x-hub.x)*(parent.x-hub.x)+(c.y-hub.y)*(parent.y-hub.y)>0)
  }
 }
}

// Seven-day view. Include incomplete columns at the circular seam and
// check the largest possible neighboring icons as well as the smallest.
for(const count of [359,360,361,421]){
 const parents=Array.from({length:47},(_,i)=>session('p'+i))
 const tasks=Array.from({length:count},(_,i)=>session('t'+i,'p'+(i%16)))
 const {hub}=orbit([...parents,...tasks],750,450)
 const marked=hub.sessions.filter(n=>n.parent)
 for(const n of marked)Object.assign(n,{mark:'Scripts',strength:0})
 api.sessionOrbits(hub,750,450)
 for(const n of marked)assert(n.r>=4.8)
 const positions=marked.map(n=>[n.x,n.y])
 for(const n of marked)Object.assign(n,{mark:'Verify',strength:1})
 api.sessionOrbits(hub,750,450)
 assert.deepEqual(marked.map(n=>[n.x,n.y]),positions)
 for(const n of marked){
  assert(Math.hypot(n.x-hub.x,n.y-hub.y)+n.r<=225)
  for(const other of hub.sessions){
   if(other!==n)assert(Math.hypot(n.x-other.x,n.y-other.y)>n.r+other.r)
  }
 }
}
