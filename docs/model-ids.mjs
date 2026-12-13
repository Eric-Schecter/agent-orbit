// Only retain standard model labels. A deployment alias, region, date or other
// private suffix must never make it into a saved label or a cloud payload.
export const modelVersion=2
const title=s=>s[0].toUpperCase()+s.slice(1)
// Exact generation IDs only. Keep variants distinct without guessing retail names.
const generationLabels=new Map([
 ['gemini-4-neon','Gemini 4 Neon'],['gemini-4-neon-h','Gemini 4 Neon H'],
 ['gemini-4-hydrogen','Gemini 4 Hydrogen'],
 ['gemini-4-hydrogen-tiered-high','Gemini 4 Hydrogen Tiered High'],
 ['gemini-3.8-flash-n','Gemini 3.8 Flash N'],
 ['claude-opus-5-5-medium','Claude Opus 5.5 Medium'],
 ['claude-sonnet-5-5-medium','Claude Sonnet 5.5 Medium']
])
export function modelLabel(value){
 if(typeof value!=='string'||value.length>96)return ''
 const id=value.toLowerCase()
 if(generationLabels.has(id))return generationLabels.get(id)
 if(/^(?:codex-)?auto(?:-[a-z0-9-]+)?$/.test(id))return 'Auto'
 const deepseek=/^deepseek(?:-v([34](?:\.\d)?))?-(flash|pro|chat|reasoner)$/.exec(id)
 if(deepseek)return 'DeepSeek '+(deepseek[1]?'V'+deepseek[1]+' ':'')+title(deepseek[2])
 if(/^hy4-flash(?:-free)?$/.test(id))return 'HY4 Flash'
 // A version can have several variants. Never derive a name from the number.
 const named=/^gpt-(6(?:\.\d)?)-(astra|sol|terra|luna)(?:-[a-z0-9-]+)?$/.exec(id)
 if(named)return 'GPT-'+named[1]+' '+title(named[2])
 const gpt=/^gpt-([456](?:\.\d|o)?)(?:-(codex(?:-mini|-max)?|mini|nano|pro))?(?:-[a-z0-9-]+)?$/.exec(id)
 if(gpt)return 'GPT-'+gpt[1]+(gpt[2]?' '+gpt[2].replace('codex','Codex').replace('-',' '):'')
 const o=/^o([134])(?:-(mini|pro))?(?:-\d{4}-\d\d-\d\d)?$/.exec(id)
 if(o)return 'o'+o[1]+(o[2]?' '+o[2]:'')
 const claude=/^claude-(opus|sonnet|haiku)-([345])(?:[-.](\d))?(?:-\d{8})?$/.exec(id)
 const legacy=/^claude-([345])(?:[-.](\d))?-(opus|sonnet|haiku)(?:-\d{8})?$/.exec(id)
 if(claude||legacy){
  const [,tier,major,minor]=claude||[null,legacy[3],legacy[1],legacy[2]]
  return 'Claude '+title(tier)+' '+major+(minor?'.'+minor:'')
 }
 const gemini=/^gemini-([1234](?:\.\d)?)-(pro|flash-lite|flash)(?:-(?:preview|exp|\d{3})(?:-\d\d-\d\d)?)?$/.exec(id)
 if(gemini)return 'Gemini '+gemini[1]+' '+gemini[2].split('-').map(title).join(' ')
 return ''
}

// Validate at both ends, even for already parsed data from an older cache.
// Do not forward arbitrary labels supplied in an extra event column.
export function safeLabel(value){
 if(typeof value!=='string'||value.length>36)return ''
 if([...generationLabels.values()].includes(value))return value
 return modelLabel(value.replaceAll(' ','-'))===value?value:''
}

// The ten-column wire format is shared with older dashboards. Optional labels
// live beside the rows and travel with their own event when pages are sorted.
export function addModel(batch,value){
 const label=safeLabel(value)
 if(label&&!batch.models)batch.models=Array(batch.rows.length-1).fill(null)
 if(batch.models)batch.models.push(label||null)
}
export function restoreModels(batch){
 if(!Array.isArray(batch.models)||batch.models.length!==batch.rows.length)return
 for(const [i,row] of batch.rows.entries()){
  const label=safeLabel(batch.models[i])
  if(label)row[10]=label
 }
}
