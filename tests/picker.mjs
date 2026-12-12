import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

const source=readFileSync(new URL('../docs/sources.js',import.meta.url),'utf8')
const handle={kind:'directory',name:'sessions'}
function browser(clipboard,open=()=>handle){
 const calls=[]
 const context={navigator:{clipboard}}
 context.window=context
 vm.runInNewContext(source,context)
 context.showDirectoryPicker=async options=>{
  calls.push(['open',options.id,options.mode])
  return open()
 }
 context.showManualPath=(family,path)=>calls.push(['manual',family,path])
 return {pick:context.pickLocalFolder,calls}
}

// The picker must wait for the clipboard write to finish, even if it is slow.
let finish
const path='~/.codex/sessions'
const ready=browser({writeText:value=>new Promise(resolve=>{
 ready.calls.push(['copy',value])
 finish=resolve
})})
const selection=ready.pick('Codex',path)
assert.deepEqual(ready.calls,[['copy',path]])
finish()
assert.equal(await selection,handle)
assert.deepEqual(ready.calls,[['copy',path],['open','orbit-codex','read']])

const windowsPath='%USERPROFILE%\\.claude\\projects'
for(const clipboard of [undefined,{}, {writeText:async()=>{throw new DOMException('Blocked','NotAllowedError')}}]){
 const blocked=browser(clipboard)
 assert.equal(await blocked.pick('Claude',windowsPath),null)
 assert.deepEqual(blocked.calls,[['manual','Claude',windowsPath]])
}

// Dismissing the native picker is independent of clipboard permissions.
const cancel=new DOMException('Cancelled','AbortError')
const dismissed=browser({writeText:async()=>{}},()=>{throw cancel})
await assert.rejects(dismissed.pick('Gemini','~/.gemini/tmp'),e=>e===cancel)
assert.deepEqual(dismissed.calls,[['open','orbit-gemini','read']])
