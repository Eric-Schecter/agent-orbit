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
  return open(options)
 }
 context.showManualPath=(family,path)=>calls.push(['manual',family,path])
 return {pick:context.pickLocalFolder,logDirectory:context.logDirectory,calls}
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

// A known folder is the picker starting point. Leave the user's clipboard alone.
const saved=browser({writeText:async()=>saved.calls.push(['copy'])},options=>{
 assert.equal(options.startIn,handle)
 return handle
})
assert.equal(await saved.pick('Codex',path,handle),handle)
assert.deepEqual(saved.calls,[['open','orbit-codex','read']])

// An agent root may hold credentials and other unrelated files. Only resolve
// its known log directory, and never fall back to the root on failure.
for(const [family,root,child] of [
 ['Codex','.codex','sessions'],
 ['Claude','.claude','projects'],
 ['Gemini','.gemini','tmp']
]){
 const direct={kind:'directory',name:child}
 const lookups=[]
 const parent={kind:'directory',name:root,async getDirectoryHandle(name,options){
  lookups.push(name)
  assert.ok(!options?.create)
  return direct
 }}
 assert.equal(await saved.logDirectory(family,parent),direct)
 assert.deepEqual(lookups,[child])
 assert.equal(await saved.logDirectory(family,direct),direct)
 parent.getDirectoryHandle=async()=>{throw new DOMException('Missing','NotFoundError')}
 await assert.rejects(saved.logDirectory(family,parent))
}
