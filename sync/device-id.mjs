import {createHash,createHmac} from 'node:crypto'

// The collector's existing random key is installation-specific. Derive two
// separate pseudonyms without exposing an OS, hostname or Firebase identity.
export function deviceId(secret,visibility='private',source='local'){
 if(typeof secret!=='string'||secret.length<32)throw Error('A private device key is required')
 if(!['private','public'].includes(visibility)||!['local','relay'].includes(source))
  throw Error('Invalid device namespace')
 return createHmac('sha256',secret).update('agent-orbit/device/v1/'+visibility+'/'+source).digest('hex').slice(0,24)
}

// The platform is display metadata only. Never derive it from a log, host
// name, OS release or user-supplied device label.
export function devicePlatform(source='local'){
 if(source==='relay')return 'Win'
 if(source!=='local')return
 switch(process.platform){
  case 'darwin':return 'Mac'
  case 'win32':return 'Win'
  case 'linux':return 'Linux'
 }
}

// Old SSH snapshots have no device metadata. Recognize their exact cache keys
// and keep the legacy relay separate from the collector's own sessions.
export function relayKey({family,id}){
 return createHash('sha256').update('windows/v1/'+family+'/'+id).digest('hex')
}
export function sourceOf(key,session){
 return key&&key===relayKey(session)?'relay':'local'
}
