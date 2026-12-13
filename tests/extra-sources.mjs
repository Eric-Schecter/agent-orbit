import assert from 'node:assert/strict'
import {mkdir,mkdtempDisposable,writeFile,appendFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {gunzipSync} from 'node:zlib'
import {newSession,addTurn} from '../sync/extra-turns.mjs'
import {readSources} from '../sync/reader.mjs'
import {pack} from '../sync/pack.mjs'
import {packPublic} from '../sync/public-pack.mjs'
import {hourPages,hourMs} from '../sync/public-pages.mjs'
import {decodeBatch} from '../docs/cloud.mjs'
import {modelLabel,safeLabel} from '../docs/model-ids.mjs'

for(const [id,name] of [['deepseek-flash','DeepSeek Flash'],['deepseek-v4.1-flash','DeepSeek V4.1 Flash'],
 ['deepseek-v4-pro','DeepSeek V4 Pro'],['hy4-flash-free','HY4 Flash']]){
 assert.equal(modelLabel(id),name)
 assert.equal(safeLabel(name),name)
}
assert.equal(modelLabel('deepseek-flash-private'),'')
const time=Date.UTC(2026,0,31,12,30),secret='x'.repeat(64)
const usage={input:130,output:30,total:160,cached:85,reasoning:8,private:'secret-sample'}
const batches=[]
for(const family of ['Antigravity','OpenCode','CodeBuddy','DeepSeek Harness','Codex','Claude','Gemini']){
 const s=newSession(family,'private-id','/private-path/demo')
 addTurn(s,{time,id:'first',calls:[],usage})
 const calls=[{id:'a',name:'shell',args:{command:'git status private-command'}},
  {id:'b',name:'read',args:{path:'/private-path/file.js'}}]
 addTurn(s,{time,id:'first',calls})
 addTurn(s,{time,id:'first',calls,usage})
 addTurn(s,{time:time+10,id:'second',calls:[],usage})
 assert.deepEqual(s.rows.map(r=>r[2]),['tool','tool','reply'])
 assert.deepEqual(s.rows.map(r=>r[6]),['Git','Read','Collaboration'])
 assert.deepEqual(s.rows.map(r=>r[8].shared),[2,2,1])
 assert.equal(new Set(s.rows.map(r=>r[8].group)).size,2)
 assert.doesNotMatch(JSON.stringify(s),/private-command|private-path|secret-sample/)
 const [owner]=pack(s,secret)
 assert.doesNotMatch(owner.payload,/private-|secret-sample|file\.js/)
 assert.equal(decodeBatch({data:()=>owner}).family,family)
 batches.push(...packPublic(s,secret,time+100))
}
const [page]=hourPages(Math.floor(time/hourMs),batches,secret)
const parts=JSON.parse(gunzipSync(Buffer.from(page.payload.slice(3),'base64')))
assert.equal(parts.length,7)
assert.doesNotMatch(JSON.stringify(parts),/private-|secret-sample|file\.js|git status/)
for(const part of parts)assert(decodeBatch({data:()=>({...page,payload:JSON.stringify(part)})}))

// A retry, a restart and a new append must work without replaying old groups.
await using tmp=await mkdtempDisposable(join(tmpdir(),'orbit-extra-'))
const home=tmp.path,cacheDir=join(home,'cache'),src=join(home,'.codebuddy/projects')
delete process.env.DSH_HOME
await mkdir(src,{recursive:true})
const file=join(src,'a.jsonl')
const line=(id,n)=>JSON.stringify({type:'message',role:'assistant',timestamp:time+n,id,sessionId:'session',
 providerData:{messageId:id,usage:{inputTokens:1,outputTokens:2,totalTokens:3}}})+'\n'
await writeFile(file,line('a',1))
const collect=()=>Array.fromAsync(readSources({home,cacheDir,archives:false}))
const iterator=readSources({home,cacheDir})
const first=(await iterator.next()).value
assert.equal(first.family,'CodeBuddy')
await iterator.return()
assert.equal((await collect())[0].key,first.key)
assert.deepEqual(await collect(),[])
assert.deepEqual(await Array.fromAsync(readSources({home,cacheDir,archives:'only'})),[])
await appendFile(file,line('a',1)+line('b',2))
const [second]=await collect()
assert.equal(second.rows.length,2)
assert.equal(second.key,first.key)
assert.equal(second.rows[0][9],first.rows[0][9])
assert.equal((await readdir(join(cacheDir,'sources-v1'))).length,1)
assert.deepEqual(await collect(),[])
