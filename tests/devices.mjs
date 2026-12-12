import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {decodeBatch} from '../docs/cloud.mjs'
import {packPublic} from '../sync/public-pack.mjs'
import {pack} from '../sync/pack.mjs'
import {deviceId} from '../sync/device-id.mjs'

const api={}
vm.runInNewContext(readFileSync(new URL('../docs/devices.js',import.meta.url),'utf8'),api)
const {sessionDevices,deviceCodes}=api
const now=Date.now(),secrets=['a','b','c'].map(s=>s.repeat(64))
const raw={family:'Codex',id:'same-session',rows:[[now,'same-session','tool','','read_file',[],'Read','',null,'one']]}
const decode=b=>({...decodeBatch({data:()=>b}),folder:'cloud'})
const publicBatch=s=>packPublic(raw,s,now,false,true)[0]
const guests=secrets.map(s=>decode(publicBatch(s)))
const owners=secrets.map(s=>decode(pack(raw,s,deviceId(s))[0]))
for(const list of [guests,owners]){
 const sources=sessionDevices(list)
 assert.equal(sources.size,3)
 assert.equal(new Set(sources.values()).size,3)
 for(const s of list)assert.equal(sources.get(s.id),s.deviceId)
}
assert(!guests.some(s=>owners.some(p=>p.deviceId===s.deviceId)))
const [one,two]=guests
const old={...one,deviceId:undefined}
const conflict={...old,deviceId:two.deviceId}
const matches=new Map([[one.id,two.deviceId]])
assert.equal(sessionDevices([old]).get(one.id),'unassigned')
assert.equal(sessionDevices([old],matches).get(one.id),two.deviceId)
for(const list of [[one,old],[old,one]])assert.equal(sessionDevices(list,matches).get(one.id),one.deviceId)
for(const list of [[conflict,one,one],[one,old,conflict]])assert.equal(sessionDevices(list,matches).get(one.id),'unassigned')
for(const id of ['Host machine','A'.repeat(24),[],[one.deviceId],null,'<script>']){
 const b=publicBatch(secrets[0])
 const session=decode({...b,payload:JSON.stringify({...JSON.parse(b.payload),deviceId:id})})
 assert(!session.deviceId)
 assert.equal(session.rows.length,1)
}
const ids=['abcd'+'a'.repeat(20),'abcd'+'b'.repeat(20),'e'.repeat(24)]
const codes=deviceCodes([...ids,'unassigned',ids[0]])
assert.equal(codes.size,3)
assert.equal(codes.get(ids[0]),'Device ABCDAA')
assert.equal(codes.get(ids[1]),'Device ABCDBB')
assert.equal(codes.get(ids[2]),'Device EEEE')
assert.deepEqual([...deviceCodes([...ids].reverse())],[...codes])

// Prefixes are cosmetic. Same-platform collectors still have separate IDs.
const platformMap=new Map([[ids[0],'Mac'],[ids[1],'Mac'],[ids[2],'Win']])
const labeled=deviceCodes(ids,platformMap)
assert.equal(labeled.get(ids[0]),'Mac ABCDAA')
assert.equal(labeled.get(ids[1]),'Mac ABCDBB')
assert.equal(labeled.get(ids[2]),'Win EEEE')
const withPlatform=devicePlatform=>{
 const b=publicBatch(secrets[0])
 return decode({...b,payload:JSON.stringify({...JSON.parse(b.payload),devicePlatform})})
}
for(const platform of ['Mac','Win','Linux'])assert.equal(withPlatform(platform).devicePlatform,platform)
for(const invalid of ['Hostname','macOS 15',['Mac'],null])assert.equal(withPlatform(invalid).devicePlatform,undefined)
const mixed=api.devicePlatforms([withPlatform('Win'),withPlatform('Mac')])
assert.match(deviceCodes([one.deviceId],mixed).get(one.deviceId),/^Device /)
const legacy=api.devicePlatforms([old],new Map([[one.deviceId,'Win']]))
assert.match(deviceCodes([one.deviceId],legacy).get(one.deviceId),/^Win /)

// The menu contains only filters, and never depends on local storage.
api.Option=class {
 constructor(text,value){this.text=text;this.value=value}
}
const menu={
 replaceChildren(...options){this.options=options;this.value=options[0].value},
 append(item){this.options.push(item)}
}
let selected=''
const filter=api.createDeviceMenu(menu,value=>{selected=value})
const sources=new Map([...ids,'unassigned'].map((id,i)=>[i,id]))
filter.update(sources,'',ids[0],platformMap)
assert.equal(menu.hidden,false)
assert.deepEqual(menu.options.map(o=>o.text),['All devices','Mac ABCDAA','Mac ABCDBB','Win EEEE','Unassigned'])
assert.equal(filter.title(ids[2]),'Win EEEE')
menu.value=ids[2]
menu.onchange()
assert.equal(selected,ids[2])
filter.update(sources,selected,ids[0],platformMap)
assert.equal(menu.value,selected)
filter.update(sources,'',ids[0],platformMap)
assert.equal(menu.value,'')
assert.equal(filter.update(sources,'unassigned',ids[0],platformMap),'unassigned')
sources.set(3,ids[1])
assert.equal(filter.update(sources,'unassigned',ids[0],platformMap),'')
assert.equal(menu.value,'')
assert.deepEqual(menu.options.map(o=>o.text),['All devices','Mac ABCDAA','Mac ABCDBB','Win EEEE'])
assert.equal(filter.update(new Map([[0,'unassigned']]),'unassigned',undefined,new Map()),'')
assert.equal(menu.hidden,true)
