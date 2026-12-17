import { createHmac } from 'node:crypto'
import {addModel} from '../docs/model-ids.mjs'
import {addReturn} from '../docs/return-times.mjs'

// Public vocabulary only. Never copy through an arbitrary event, tool, object or usage map.
const families = new Set(['Codex', 'Claude', 'Gemini', 'OpenCode', 'CodeBuddy', 'DeepSeek Harness', 'Antigravity'])
const kinds = new Set(['tool','spawn','message','stop','session','dispatch','reply','failure','switch'])
const interpreters = new Set(['python','python3','node','bash','sh','zsh'])
const purposes = new Set([
  'Read','Search','Edit','Build','Verify','Debug','Media','Collaboration','Git',
  'Benchmark','Launch','Scripts','Processes','Progress','Images','Batch','Network','Browser','Other'
])
const tools = new Set([
  'read_file','write_file','edit_file','exec_command','write_stdin','apply_patch','view_image',
  'search','exec','spawn_agent','send_message','followup_task','interrupt_agent','close_agent',
  'wait_agent','update_plan','request_user_input','request_user_input_async','web__run',
  'Read','Write','Edit','MultiEdit','NotebookEdit','Grep','Glob','Bash','WebSearch','WebFetch',
  'Task','Agent','SendMessage','TodoWrite','run_shell_command','replace','read_many_files',
  'list_directory','glob','grep_search','google_web_search','web_fetch'
])
const extensions = new Set((
  'js jsx mjs cjs ts tsx cpp hpp cc c h cs java go rs swift gd glsl shader html css vue kt ' +
  'py sh zsh bash ps1 bat cmd rb lua png jpg jpeg webp gif bmp svg ico tiff exr avif ' +
  'mp4 webm mov mkv avi wav mp3 ogg flac aac m4a json toml yaml yml ini xml cfg conf plist ' +
  'db sqlite sqlite3 csv tsv jsonl parquet xlsx sql blend gltf glb fbx obj usd usdz stl uasset tscn ' +
  'md txt pdf doc docx rst log pptx'
).split(' '))
const validId = value => (typeof value === 'string' && value.length > 0) || Number.isSafeInteger(value)
const count = value => Number.isSafeInteger(value) && value >= 0

function usage(u, alias) {
  if (!u || !validId(u.group)) return null
  const {total, input, output, cached = 0, reasoning = 0, shared = 1} = u
  if (![total,input,output,cached,reasoning,shared].every(count) ||
      !shared || cached > input || reasoning > output) return null
  return {total,input,output,cached,reasoning,shared,group:alias('usage',u.group)}
}

function objects(items, alias) {
  const result = []
  if (!Array.isArray(items)) return result
  for (const item of items) {
    if (!validId(item?.key) || !['file','terminal'].includes(item.type)) continue
    const type = item.type
    const id = alias(type,item.key)
    const ext = typeof item.label === 'string' && item.label.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase()
    const label = type === 'terminal' ? 'Terminal ' + id.slice(0,8)
      : 'File-' + id.slice(0,8) + (extensions.has(ext) ? '.' + ext : '')
    result.push({key:type + ':' + id, type, label})
    if (result.length === 1000) break
  }
  return result
}

// Preserve file order so new calls only change the tail. Usage can arrive later.
// The reader may also report a fork containing copies of earlier calls.
export function pack(session, secret, deviceId, platform) {
  if (typeof secret !== 'string' || secret.length < 32) throw Error('A private device key is required')
  if (deviceId !== undefined && (typeof deviceId !== 'string' || !/^[0-9a-f]{24}$/.test(deviceId)))
    throw Error('Invalid device alias')
  const devicePlatform = deviceId && ['Mac','Win','Linux'].includes(platform) ? platform : undefined
  if (!families.has(session?.family) || !validId(session.id) || !Array.isArray(session.rows))
    throw Error('Invalid session')
  const {family} = session
  const hash = (...parts) => createHmac('sha256',secret).update(JSON.stringify([family,...parts])).digest('hex')
  const alias = (...parts) => hash(...parts).slice(0,24)
  // A target may refer to a session ID or a role. Both must resolve in the same namespace.
  const identity = value => validId(value) ? alias('identity',value) : ''
  const id = identity(session.id)
  const role = identity(session.role)
  const parent = identity(session.parent)
  const project = 'Project ' + alias('project',typeof session.project === 'string' ? session.project : '').slice(0,8)
  const batches = []
  let part = {rows:[]}, objectCount = 0
  function flush() {
    const {rows} = part
    if (!rows.length) return
    const times = rows.map(row => row[0])
    const payload = JSON.stringify({family,id,role,parent,project,...part,deviceId,devicePlatform})
    if (Buffer.byteLength(payload) > 200 * 1024) throw Error('Event batch too large')
    batches.push({id:hash('batch',session.id,batches.length),fromMs:Math.min(...times),toMs:Math.max(...times),payload})
    part = {rows:[]}
    objectCount = 0
  }
  for (const [i,row] of session.rows.entries()) {
    if (!Array.isArray(row) || !count(row[0]) || row[0] > 8640000000000000 || !kinds.has(row[2]))
      throw Error('Invalid event')
    const items = objects(row[5],alias)
    if (part.rows.length >= 100 || objectCount + items.length > 1200) flush()
    objectCount += items.length
    const cli = row[2] === 'dispatch' && typeof row[3] === 'string' &&
      row[3].startsWith('cli:') && families.has(row[3].slice(4))
    const dest = cli || row[3] === 'root' ? row[3] : identity(row[3])
    const tool = row[2] === 'session' ? family : tools.has(row[4]) ? row[4] : 'tool'
    const purpose = purposes.has(row[6]) ? row[6] : 'Other'
    const call = typeof row[9] === 'string' && row[9] ? alias('call',row[9]) : alias('offset',id,i)
    const detail = purpose === 'Scripts' && interpreters.has(row[7]) ? row[7] : ''
    part.rows.push([row[0],id,row[2],dest,tool,items,purpose,detail,usage(row[8],alias),call])
    addModel(part,row[10])
    addReturn(part,family,row[11])
  }
  flush()
  return batches
}
