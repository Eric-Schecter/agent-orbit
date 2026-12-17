import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

const api={}
for(const file of ['session-tree','usage','branch-metrics']){
 vm.runInNewContext(readFileSync(new URL('../docs/'+file+'.js',import.meta.url),'utf8'),api)
}
const {linkSessions,branchMetrics,branchMembers,graphMeasures,metricValue}=api
function tree(pairs){
 const byId=new Map(pairs.map(([id,parentId])=>[id,{family:'Codex',id,parentId}]))
 linkSessions(byId)
 return byId
}
const byId=tree([['child','main'],['leaf','child'],['main'],['peer'],['orphan','missing'],['worker','orphan']])
const shared={group:'request',total:80,input:70,cached:42,shared:2}
const rows=[
 [0,'child','tool','','tool',[],'Read','',shared],
 [1,'main','message','peer','tool',[],'Collaboration','',null],
 [2,'child','tool','','tool',[],'Read','',shared],
 [3,'leaf','tool','','tool',[],'Edit','',{group:'edit',total:21,input:20,cached:7}],
 [4,'leaf','reply','main','tool',[],'Collaboration','',null],
 [5,'main','tool','','tool',[],'Read','',{group:'main',total:15,input:10,cached:0}],
 [6,'worker','tool','','tool',[],'Verify','',{group:'empty',total:0,input:0,cached:0}],
 [7,'peer','tool','','tool',[],'Search','',shared]
]
const full=branchMetrics(byId,rows,rows.length)
const main=full.get('main'),child=full.get('child')
assert.equal(full.size,6)
assert.equal(main.members,3)
assert.deepEqual({...main.own,purposes:Object.fromEntries(main.own.purposes)},{
 events:2,tools:1,tokens:15,input:10,cached:0,samples:1,purposes:{Read:1},first:1,last:5
})
assert.deepEqual({...main.total,purposes:Object.fromEntries(main.total.purposes)},{
 events:6,tools:4,tokens:116,input:100,cached:49,samples:3,purposes:{Read:3,Edit:1},first:0,last:5
})
assert.equal(api.cacheHitRate(main.total),'49.0%')
assert.equal(api.cacheHitRate(main.own),'0.0%')
assert.equal(child.members,2)
assert.equal(child.own.samples,1)
assert.equal(child.total.tokens,101)
assert.equal(child.total.events,4)
assert.equal(child.total.last,4)
assert.equal(full.get('peer').own.events,1)
assert.equal(full.get('peer').own.samples,0)
assert.equal(full.get('peer').own.tokens,null)

// Unknown ancestry still permits attribution inside the visible branch.
const orphan=full.get('orphan')
assert.equal(byId.get('orphan').depth,0)
assert.equal(orphan.members,2)
assert.equal(orphan.own.tokens,null)
assert.equal(orphan.own.first,null)
assert.equal(orphan.total.first,6)
assert.equal(orphan.total.samples,1)
assert.equal(orphan.total.tokens,0)
assert.equal(orphan.total.cached,0)

// Rewind across a shared request and a message that only addresses the peer.
const early=branchMetrics(byId,rows,2)
assert.equal(early.get('main').total.tokens,80)
assert.equal(api.cacheHitRate(early.get('main').total),'60.0%')
assert.equal(early.get('main').own.tokens,null)
assert.equal(early.get('main').total.last,1)
assert.equal(early.get('main').total.purposes.has('Edit'),false)
assert.equal(early.get('peer').own.events,0)
assert.equal(early.get('peer').own.last,null)
assert.equal(main.total.tokens,116)
const empty=branchMetrics(byId,rows,0).get('main').total
assert.equal(empty.events,0)
assert.equal(empty.cached,null)
assert.equal(empty.first,null)
assert.equal(empty.last,null)

const chain=tree(Array.from({length:12000},(_,i)=>[String(i),i?String(i-1):'']))
const deep=branchMetrics(chain,[[0,'11999','tool','','tool',[],'Build','',shared]],1)
assert.equal(deep.get('0').members,12000)
assert.equal(deep.get('0').total.tokens,80)

// Drill-down follows delegation only. Later children enter the same live scope.
const agents={
 main:['Codex','','',''],peer:['Codex','','',''],child:['Codex','','main','reader'],
 leaf:['Codex','','child','nested'],fresh:['Codex','','','']
}
const events=[[0,'main','tool',''],[1,'main','message','peer'],[2,'peer','tool',''],
 [3,'child','tool',''],[4,'leaf','message','main']]
const scope=()=>[...branchMembers('main',events,agents)].sort()
assert.deepEqual(scope(),['child','leaf','main'])
events.push([5,'main','spawn','fresh'])
assert.deepEqual(scope(),['child','fresh','leaf','main'])
events.push([6,'peer','spawn','fresh'])
assert.deepEqual(scope(),['child','leaf','main'])
assert.deepEqual([...branchMembers('child',events,agents)].sort(),['child','leaf'])
assert.equal(deep.get('0').total.purposes.get('Build'),1)

// The branch crosses two models. The shared request must still count once.
const model={},other={},unknown={}
for(const n of byId.values()){
 n.hub=n.id==='peer'?unknown:['main','child'].includes(n.id)?model:other
 n.usage=full.get(n.id)
}
const rootNode=byId.get('main'),childNode=byId.get('child')
graphMeasures(byId,'tokens')
assert.deepEqual({...rootNode.measure},{value:116,delegated:101,share:101/116})
assert.deepEqual({...childNode.measure},{value:80,delegated:0,share:0})
assert.deepEqual({...childNode.branchMeasure},{value:101,delegated:21,share:21/101})
assert.deepEqual({...model.measure},{value:95,delegated:80,share:80/95})
assert.deepEqual({...other.measure},{value:21,delegated:21,share:1})
assert.deepEqual({...unknown.measure},{value:null,delegated:null,share:null})
assert.equal(byId.get('peer').measure.value,null)
assert.equal(byId.get('peer').strength,0)
assert.deepEqual({...byId.get('orphan').measure},{value:0,delegated:0,share:null})
assert.equal(rootNode.strength,1)
assert.equal(childNode.strength,Math.sqrt(80/116))
assert.equal(byId.get('leaf').strength,1)

graphMeasures(byId,'uncached','main')
assert.deepEqual({...rootNode.measure},{value:15,delegated:0,share:0})
assert.deepEqual({...rootNode.branchMeasure},{value:67,delegated:52,share:52/67})
assert.deepEqual({...model.measure},{value:53,delegated:38,share:38/53})
assert.equal(rootNode.strength,Math.sqrt(15/38))
assert.equal(childNode.strength,1)
assert.equal(byId.get('peer').measure.value,null)
assert.equal(byId.get('worker').measure.value,0)

graphMeasures(byId,'tools')
assert.deepEqual({...rootNode.measure},{value:4,delegated:3,share:.75})
assert.equal(model.measure.value,3)
assert.equal(metricValue(main.total,'last'),5)
for(const field of ['events','last']){
 graphMeasures(byId,field)
 assert.deepEqual({...rootNode.measure},{value:6,delegated:4,share:4/6})
 assert.deepEqual({...model.measure},{value:4,delegated:2,share:.5})
}

for(const n of byId.values())n.usage=early.get(n.id)
graphMeasures(byId,'tokens')
assert.deepEqual({...rootNode.measure},{value:80,delegated:80,share:1})
assert.deepEqual({...model.measure},{value:80,delegated:80,share:1})
assert.equal(other.measure.value,null)
// The activity filter honours native metadata and unambiguous spawns only.
const family={
 a:['Codex','','','','Mac'],b:['Codex','','','','Mac'],c:['Codex','','a','','Mac'],
 d:['Codex','','','','Mac'],other:['Codex','','a','','Win'],orphan:['Codex','','missing','','Mac'],
 loop:['Codex','','loop','','Mac'],alias:['Codex','','','role','Mac']
}
const traffic=[
 [0,'a','tool',''],[1,'b','spawn','c'],[2,'d','tool',''],[3,'a','spawn','d'],
 [4,'orphan','reply',''],[5,'loop','tool',''],[6,'alias','tool',''],[7,'other','tool',''],
 [8,'b','spawn','d']
]
const parents=t=>api.subagentParents(traffic,family,t)
assert.equal(parents(2).has('d'),false)
assert.equal(parents(3).get('d').since,3)
assert.equal(parents(7).get('c').id,'a')
assert.equal(parents(7).get('orphan').id,'missing')
assert.deepEqual([...parents(8).keys()].sort(),['c','orphan'])
assert.equal(byId.get('leaf').strength,0)
