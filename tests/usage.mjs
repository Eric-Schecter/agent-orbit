import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

const api={}
vm.runInNewContext(readFileSync(new URL('../docs/usage.js',import.meta.url),'utf8'),api)
const {timelineBins,cacheHitRate,showCacheHit}=api
const first={group:'a',input:90,cached:81,total:125,shared:2}
const second={group:'b',input:10,cached:0,total:20}
const event=(time,u)=>[time,'s','tool','',null,[],'Read','',u]
const data=[event(10,first),event(21,first),event(22,null),event(30,second)]
const [total]=timelineBins(data,10,30,1)
assert.equal(total.samples,2)
assert.equal(total.total,145)
assert.equal(total.count,4)
assert.equal(cacheHitRate(total),'81.0%')
const out={}
showCacheHit(out,total)
assert.equal(out.textContent,'Cache hit 81.0%')
assert.match(out.title,/81 cached \/ 100 input tokens/)
const [a,b]=timelineBins(data,10,30,2)
assert.equal(cacheHitRate(a),'90.0%')
assert.equal(cacheHitRate(b),'0.0%')
assert.equal(a.input+b.input,total.input)
assert.equal(a.cached+b.cached,total.cached)
assert.equal(cacheHitRate(timelineBins(data,10,30,1,2)[0]),'90.0%')
assert.equal(cacheHitRate(timelineBins(data,22,29,1)[0]),'—')
assert.equal(cacheHitRate({input:0,cached:0}),'—')
assert.equal(cacheHitRate({input:100,cached:101}),'—')
assert.equal(cacheHitRate({input:100,cached:100}),'100.0%')
assert.equal(cacheHitRate({input:20}),'—')

const calls=[
 [10,'a',{group:'x',input:12,output:8,cached:7,total:20},''],
 [11,'a',{group:'x',input:12,output:8,cached:7,total:20},'Gemini 4 Neon'],
 [12,'b',{group:'y',input:3,output:2,cached:1,total:5},'Gemini 4 Neon'],
 [13,'a',{group:'z',input:2,output:1,cached:0,total:3},'Auto'],
 [14,'a',{group:'w',input:1,output:1,cached:0,total:2},'']
].map(([t,id,u,label])=>[t,id,'tool','','',[],'','',u,'',label])
const report=api.modelUsage(calls,calls.length,id=>id)
assert.equal(report.total,timelineBins(calls,10,14,1)[0].total)
assert.equal(report.requests,4)
assert.equal(report.identified,25)
assert.equal(report.groups[0].agents.size,2)
assert.equal(report.groups[0].cached,8)
assert.equal(report.groups[0].output,10)
assert.equal(report.groups[1].model,'Auto')
assert.equal(report.groups[2].model,'Unreported')
assert.equal(api.modelUsage(calls,1).identified,0)
calls[0][10]='Other'
assert.equal(api.modelUsage(calls,2).groups[0].model,'Conflicting labels')
