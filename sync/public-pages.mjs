// Only accept redacted public fragments here. Never serialize a raw log session.
import {createHmac} from 'node:crypto'
import {gzipSync} from 'node:zlib'
import {addModel} from '../docs/model-ids.mjs'
import {deviceId,devicePlatform} from './device-id.mjs'

export const hourMs=3600000
const maxEncoded=200*1024,maxDecoded=1536*1024,tailRows=64
const encode=text=>'gz:'+gzipSync(text,{level:6}).toString('base64')
export const emptyPayload=encode('[]')

// All sessions in the same UTC hour share a small rolling tail. Every 64
// events, the previous tail joins the archive. A new call only changes one
// small document, even in a very busy hour. Late edits can still amend it.
export function hourPages(hour,fragments,secret,edgeMs=0){
 const events=[]
 const publicIds=new Map(['local','relay'].map(source=>[deviceId(secret,'public',source),devicePlatform(source)]))
 for(const b of fragments){
  const session=JSON.parse(b.payload)
  if(session.project!=='Public')throw Error('Only public fragments can be merged')
  if(session.deviceId!==undefined&&!publicIds.has(session.deviceId))throw Error('Invalid public device alias')
  for(const [i,r] of session.rows.entries()){
   if(Math.floor(r[0]/hourMs)!==hour||r[4]!=='tool'||r[7]!==''||
     !r[5].every(o=>o.label===(o.type==='file'?'File':'Terminal')))
    throw Error('Invalid public fragment')
   events.push({row:r,session,label:session.models?.[i]})
  }
 }
 if(!events.length)return []
 // Deterministic tie-breaking prevents a restart from rewriting unchanged pages.
 events.sort((a,b)=>a.row[0]-b.row[0]||a.row[9].localeCompare(b.row[9])||a.session.id.localeCompare(b.session.id))
 const pages=[]
 function write(part,slot){
  const groups=[],last=new Map()
  for(const {row,session,label} of part){
   const {family,id,role,parent}=session
   let group=last.get(id)
   // Individual frames retain the existing browser validator's limits.
   if(!group||group.frame.deviceId!==session.deviceId||group.frame.rows.length>=100||group.objects+row[5].length>1200){
    const frame={family,id,role,parent,project:'Public',rows:[],deviceId:session.deviceId,
     devicePlatform:publicIds.get(session.deviceId)}
    groups.push(frame)
    group={frame,objects:0}
    last.set(id,group)
   }
   group.frame.rows.push(row)
   addModel(group.frame,label)
   group.objects+=row[5].length
  }
  const json=JSON.stringify(groups)
  const payload=json.length<=maxDecoded?encode(json):null
  if(!payload||payload.length>maxEncoded){
   if(part.length<2)throw Error('Oversized public event')
   const half=Math.floor(part.length/2)
   write(part.slice(0,half),slot+'L')
   write(part.slice(half),slot+'R')
   return
  }
  const id=createHmac('sha256',secret).update('orbit/public/pages/v2/'+hour+'/'+slot).digest('hex')
  pages.push({id,fromMs:part[0].row[0],toMs:part.at(-1).row[0],payload})
 }
 // A guest query leaves a small clock/transport margin at the seven-day
 // boundary. Isolate those rows so it can't skip the rest of the hour.
 if(events[0].row[0]<edgeMs&&events.at(-1).row[0]>=edgeMs){
  const split=events.findIndex(e=>e.row[0]>=edgeMs)
  write(events.splice(0,split),'edge')
 }
 const boundary=Math.floor((events.length-1)/tailRows)*tailRows
 for(let i=0;i<boundary;i+=1024)write(events.slice(i,Math.min(boundary,i+1024)),'archive'+i)
 write(events.slice(boundary),'tail')
 return pages
}
