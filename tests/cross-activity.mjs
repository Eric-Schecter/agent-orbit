import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {test} from 'node:test'

const api={}
for(const file of ['devices','cross-activity','usage']){
 vm.runInNewContext(readFileSync(new URL('../docs/'+file+'.js',import.meta.url),'utf8'),api)
}
const {crossActivity,crossRows,evidenceText,modelUsage}=api
const device='a'.repeat(24),other='b'.repeat(24)
const agent=(family,id=device,parent='')=>[family,'',parent,'',id]
const agents={a:agent('Antigravity'),b:agent('Codex'),c:agent('Codex'),d:agent('Claude'),
 child:agent('Codex',device,'c'),remote:agent('Codex',other),
 'cli:Codex':agent('Codex',''),'cli:Claude':agent('Claude','')}
const row=(sec,id,kind='tool',to='',group=sec)=>Object.freeze([sec*1000,id,kind,to,'tool',[],
 kind==='tool'?'Search':'Collaboration','',{total:5,input:4,output:1,cached:0,group},id+sec])
const send=row(1,'a','dispatch','cli:Codex')
const read=row(3,'b'),edit=row(4,'b','tool','',3)
const scope=(events,env=agents,pages)=>{
 const ev=crossActivity(events,env,pages)
 return crossRows(events,ev,0,Infinity,()=>true)
}

test('explicit session beats timing, replay stops at its reply and shared requests count once',()=>{
 const direct=row(1,'a','dispatch','b')
 const done=row(6,'b','reply')
 const rows=[row(0,'b'),direct,row(2,'c'),read,edit,done,row(7,'b')]
 const ev=crossActivity(rows,agents)
 assert.deepEqual(scope(rows),[direct,read,edit,done])
 assert.equal(ev.get(edit).inferred,false)
 assert.match(evidenceText(ev.get(edit),edit,agents,9000)[0],/^Confirmed session/)
 assert.equal(modelUsage(scope(rows)).total,15)
 assert.equal(modelUsage(rows).total,30)
 assert.deepEqual(crossRows(rows,ev,1001,6000,()=>true),[])
 assert.deepEqual(crossRows(rows,ev,0,4000,r=>r[1]==='b'),[direct,read,edit])
 assert.deepEqual(crossRows(rows.slice(2),ev,0,6000,()=>true),[])
})

test('timing is a unique hint, never a parent or a confirmed destination',()=>{
 const rows=[send,row(2,'child'),read,edit,row(7,'remote')]
 const ev=crossActivity(rows,agents)
 assert.deepEqual(scope(rows),[send,read,edit])
 assert.equal(ev.get(read),ev.get(send))
 assert.equal(ev.get(send).inferred,true)
 assert.equal(ev.get(send).recipient,'b')
 assert.equal(read[3],'')
 assert.equal(send[3],'cli:Codex')
 assert.equal(agents.b[2],'')
 assert.doesNotMatch(evidenceText(ev.get(send),send,agents,2000)[0],/Inferred/)
 assert.match(evidenceText(ev.get(send),send,agents,3000)[0],/Inferred session/)
 assert.match(evidenceText(ev.get(read),read,agents,3000)[0],/^Inferred/)
 assert.equal(modelUsage(scope(rows)).total,10)
})

test('ambiguous, late, ongoing, stopped or other-device work stays out',()=>{
 const concurrent=row(2,'d','dispatch','cli:Codex')
 assert.deepEqual(scope([send,concurrent,read]),[send,concurrent])
 assert.deepEqual(scope([send,read,row(6,'c')]),[send])
 assert.deepEqual(scope([row(0,'b'),send,read]),[send])
 assert.deepEqual(scope([send,row(122,'b')]),[send])
 assert.deepEqual(scope([send,read,row(124,'b')]),[send,read])
 assert.deepEqual(scope([send,read,row(4,'b','failure'),row(5,'b')]),[send,read])
 assert.deepEqual(scope([send,row(7,'remote')]),[send])
 assert.deepEqual(scope([send,read],{...agents,b:agent('Codex','unassigned')}),[send])
 const stream=[send,...[2,110,220,330,440,550,602].map(sec=>row(sec,'b'))]
 assert.deepEqual(scope(stream),stream.slice(0,-1))
})

test('guest inference needs the same page, not merely the Cloud label',()=>{
 const guest={...agents,a:agent('Antigravity','Cloud'),b:agent('Codex','Cloud')}
 const pages=new Map([[send,'p1'],[read,'p2']])
 assert.deepEqual(scope([send,read],guest),[send])
 assert.deepEqual(scope([send,read],guest,pages),[send])
 pages.set(read,'p1')
 const ev=crossActivity([send,read],guest,pages)
 assert.deepEqual(scope([send,read],guest,pages),[send,read])
 assert.match(evidenceText(ev.get(read),read,guest,4000)[1],/device unknown/)
})

test('a receiving agent can delegate onward without duplicating a row or request',()=>{
 const forward=row(4,'b','dispatch','cli:Claude',3)
 const next=row(5,'d')
 const rows=[send,read,forward,next]
 const ev=crossActivity(rows,agents)
 assert.deepEqual(scope(rows),rows)
 assert.equal(ev.get(next).request,forward)
 assert.equal(ev.get(read).request,send)
 assert.equal(modelUsage(scope(rows)).total,15)
})

test('only a visible matching reply supports an inferred return and an explicit recipient never echoes',()=>{
 const done=row(5,'b','reply')
 const rows=[send,read,done]
 const ev=crossActivity(rows,agents)
 assert.equal(api.returnSchedule(rows.slice(0,2),ev).length,0)
 assert.equal(api.returnSchedule(rows.slice(1),ev).length,0)
 const [[at,link]]=api.returnSchedule(rows,ev)
 assert.equal(at,5000)
 assert.equal(link.back.inferred,true)
 assert.equal(api.returnDetails(link,agents).direction,'Codex → Antigravity')
 for(const other of [[send,read],[send,read,row(4,'c'),done],
   [row(1,'a','dispatch','b'),read,row(4,'b','reply','a')]]){
  assert.equal(api.returnSchedule(other,crossActivity(other,agents)).length,0)
 }
})

test('a terminal result wins over a guessed recipient and closes the activity window',()=>{
 const call=[...send,null,[4200,'exit']]
 const rows=[call,read,row(6,'b','reply')]
 const ev=crossActivity(rows,agents)
 assert.deepEqual(scope(rows),[call,read])
 assert.equal(ev.get(call).inferred,true)
 assert.equal(ev.get(call).back.inferred,false)
 assert.equal(api.returnDetails(ev.get(call),agents).label,'Confirmed return')
 const early=[...send,null,[1100,'error']]
 const failed=crossActivity([early,read],agents)
 assert.equal(api.returnDetails(failed.get(early),agents).error,true)
 assert.deepEqual(scope([early,read]),[early])
 assert.equal(api.returnSchedule([early],failed).length,1)
 const invalid=[...send,null,[999,'exit']]
 assert.equal(api.returnSchedule([invalid],crossActivity([invalid],agents)).length,0)
})

test('late live results pulse once without moving the recorded return or reviving old history',()=>{
 const done=row(4,'b','reply')
 const old=crossActivity([send,read],agents),guess=crossActivity([send,read,done],agents)
 api.liveReturns(old,guess,16000)
 assert.equal(guess.get(send).back.liveAt,16000)
 const call=[...send,null,[4400,'exit']]
 const current=crossActivity([call,read,done],agents)
 api.liveReturns(guess,current,21000)
 assert.equal(current.get(call).back.liveAt,16000)
 assert.equal(current.get(call).back.at,4400)
 assert.equal(current.get(call).back.inferred,false)
 const history=crossActivity([call,read],agents)
 api.liveReturns(old,history,66000)
 assert.equal(history.get(call).back.liveAt,undefined)
})
