import assert from 'node:assert/strict'
import {newSession,addTurn} from '../sync/extra-turns.mjs'
import {packPublic} from '../sync/public-pack.mjs'
import {pack} from '../sync/pack.mjs'
const s=newSession('Gemini','test','project')
const time=Date.now()
for(const [command,target] of [
 ['codex exec private','Codex'],['claude -p private','Claude'],['opencode run private','OpenCode'],
 ['"C:\\Program Files\\CodeBuddy.cmd" --print private','CodeBuddy'],['dsh headless private','DeepSeek Harness'],
 ['gemini --prompt private','Gemini'],['echo claude -p private',''],['codex exec --help',''],
 ['opencode --version',''],['git status && claude -p private',''],['claude login','']
]){
 addTurn(s,{id:command,time,calls:[{name:'shell',args:{command}}]})
 const row=s.rows.at(-1)
 assert.equal(row[2],target?'dispatch':'tool')
 assert.equal(row[3],target?'cli:'+target:'')
}
s.rows.push([time,s.id,'dispatch','cli:private','tool',[],'Collaboration','',null,'test'])
for(const fn of [pack,packPublic]){
 const [doc]=fn(s,'x'.repeat(64))
 assert(!doc.payload.includes('private'))
 assert.equal(JSON.parse(doc.payload).rows[0][3],'cli:Codex')
}
