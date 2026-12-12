'use strict'

// Group on full collector IDs. Platform labels and short codes are display-only.
function validDeviceId(id){
 return typeof id==='string'&&/^[a-f0-9]{24}$/.test(id)
}
function sessionDevices(sessions,matches){
 const result=new Map()
 for(const s of sessions){
  if(s.folder!=='cloud')continue
  // A tagged batch identifies other fragments of the same session. Two
  // conflicting tags are never resolved by the order in which pages arrive.
  if(!validDeviceId(s.deviceId)){
   if(!result.has(s.id))result.set(s.id,null)
   continue
  }
  const prior=result.get(s.id)
  result.set(s.id,prior!=null&&prior!==s.deviceId?'unassigned':s.deviceId)
 }
 for(const [id,value] of result){
  if(value)continue
  const match=matches?.get(id)
  result.set(id,validDeviceId(match)?match:'unassigned')
 }
 return result
}
function devicePlatforms(sessions,local){
 const platforms=new Map(local)
 for(const s of sessions){
  if(s.folder!=='cloud'||!validDeviceId(s.deviceId)||!s.devicePlatform)continue
  const prior=platforms.get(s.deviceId)
  platforms.set(s.deviceId,prior===undefined||prior===s.devicePlatform?s.devicePlatform:'')
 }
 return platforms
}
function deviceCodes(ids,platforms=new Map()){
 const sorted=[...new Set(ids)].filter(validDeviceId).sort()
 return new Map(sorted.map((id,i)=>{
  let n=4
  while([sorted[i-1],sorted[i+1]].some(other=>other?.startsWith(id.slice(0,n))))n+=2
  const platform=platforms.get(id)
  const prefix=['Mac','Win','Linux'].includes(platform)?platform:'Device'
  return [id,prefix+' '+id.slice(0,n).toUpperCase()]
 }))
}
function createDeviceMenu(menu,changed){
 let codes=new Map(),signature=''
 function title(id){
  if(menu.hidden)return ''
  return id==='unassigned'?'Unassigned':codes.get(id)||''
 }
 function update(folder,logs,current){
  // Only a server-confirmed private snapshot grants this view. Ignore both
  // legacy tags and local preview lookups for every other source.
  if(folder.id!=='cloud'||folder.owner!==true||folder.guest!==false||!logs.size){
   codes.clear()
   signature=''
   menu.hidden=true
   menu.replaceChildren()
   menu.remove()
   return {sources:null,selected:''}
  }
  const sources=sessionDevices(logs.values(),folder.devices)
  const platforms=devicePlatforms(logs.values(),folder.platforms)
  const here=folder.localDevice
  const ids=new Set(sources.values())
  // A later tagged batch can resolve the last unknown session.
  if(current==='unassigned'&&(!ids.has(current)||![...ids].some(validDeviceId)))current=''
  if(current)ids.add(current)
  const next=[...ids].sort().map(id=>id+'-'+(platforms.get(id)||'')).join('/')+'|'+(here||'')
  if(next!==signature){
   signature=next
   codes=deviceCodes(ids,platforms)
   menu.hidden=!codes.size
   menu.replaceChildren(new Option('All devices',''))
   for(const [id,code] of codes){
    const item=new Option(code,id)
    if(id===here)item.title=code+' · This computer'
    menu.append(item)
   }
   if(codes.size&&ids.has('unassigned')){
    const unknown=new Option('Unassigned','unassigned')
    unknown.title='No matching device ID, or conflicting IDs for this session'
    menu.append(unknown)
   }
  }
  if(menu.value!==current)menu.value=current
  return {sources,selected:current}
 }
 menu.onchange=()=>{if(!menu.hidden)changed(menu.value)}
 return {title,update}
}
