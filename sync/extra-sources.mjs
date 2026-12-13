import {createHash} from 'node:crypto'
import {openCodeSessions,openCodeStamp} from './opencode.mjs'
import {codeBuddySessions,codeBuddyStamp} from './codebuddy.mjs'
import {harnessSessions,harnessStamp} from './harness.mjs'

import {antigravityStamp,antigravitySessions} from './antigravity.mjs'

const readers=[
 ['Antigravity',antigravityStamp,antigravitySessions],
 ['OpenCode',openCodeStamp,openCodeSessions],
 ['CodeBuddy',codeBuddyStamp,codeBuddySessions],
 ['DeepSeek Harness',harnessStamp,harnessSessions]
]
const hash=s=>createHash('sha256').update(s).digest('hex')
const scans=new Map()

// Fingerprint each data store once per poll, then compare complete per-session
// snapshots. An interrupted upload never advances the source fingerprint.
export async function* extraSources({home,index,report}){
 for(const [family,fingerprint,sessions] of readers){
  const source=hash(JSON.stringify([home,index,family]))
  let failed=false
  function onError(error){
   failed=true
   report(error||{},source)
  }
  try{
   const revision=await fingerprint(home)
   if(revision==null){scans.delete(source);continue}
   if(scans.get(source)===revision)continue
   for await(const s of sessions({home,onError})){
    if(!s.id||s.family!==family||!Array.isArray(s.rows))throw Error('Invalid session')
    if(!s.rows.length)continue
    const data={family,id:s.id,role:s.role||'',parent:s.parent||'',project:s.project||family,rows:s.rows}
    const key=hash(JSON.stringify(['extra/v1',family,s.id]))
    yield {key,stamp:hash(JSON.stringify(data)),...data}
   }
   if(!failed)scans.set(source,revision)
  }catch(error){onError(error)}
 }
}
