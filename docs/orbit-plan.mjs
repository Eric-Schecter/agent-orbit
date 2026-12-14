// Rendering and Bullet use identical dimensions in world units.
export const pieceSize={edge:.198,radius:.122}
export const pieceCapacity=1500

// Stable slots. Three.js materials and the raw RGB sand texture share a tint.
export const providers=[
 {name:'OpenAI',matches:/^(?:GPT-|o[134]\b)/,agent:'Codex',color:0x10b68c},
 {name:'Google',matches:/^Gemini /,agent:'Gemini',color:0xfbbc05,accents:[0x4285f4,0xea4335,0xfbbc05,0x34a853]},
 {name:'DeepSeek',matches:/^DeepSeek /,color:0x4d6bfe},
 {name:'Anthropic',matches:/^Claude /,agent:'Claude',color:0xd97757},
 {name:'Tencent',matches:/^HY4 /,color:0x00b6ed}
].map(p=>({...p,sand:[p.color>>16,p.color>>8&255,p.color&255]}))
const slotFor=model=>providers.findIndex(p=>p.matches.test(model))
export const pieceBudget=pieceCapacity-providers.length

// A later conflicting label or a second provider can revoke a previous
// estimate. Reserve space for the entire selection throughout playback.
export function planOrbit({total}){
 const minimum=Math.max(1,total/pieceBudget)
 const decade=10**Math.floor(Math.log10(minimum))
 const unit=Math.ceil(decade*[1,1.5,2,2.5,3,4,5,6,8,10].find(n=>n*decade>=minimum))
 return {unit,volume:total}
}

// Only used for requests without an explicit model. Multi-provider clients
// need independent evidence from the same session through the playhead.
function estimateSlot({family,labels}){
 const native=providers.findIndex(p=>p.agent===family)
 if(!labels?.size)return native
 const seen=new Set(Array.from(labels,slotFor))
 if(seen.size!==1||native>=0&&!seen.has(native))return -1
 return seen.values().next().value
}

export function orbitUsage(plan,report,includeCache){
 const ports=providers.map(()=>({label:'',value:0,models:[],estimates:new Map(),count:0}))
 const amount=g=>g.total-(includeCache?0:g.cached)
 let total=0,unattributed=0,estimated=0
 for(const g of report.groups){
  const value=amount(g)
  total+=value
  const i=slotFor(g.model)
  if(i<0){unattributed+=value;continue}
  const port=ports[i]
  port.label=providers[i].name
  port.models.push({name:g.model,value})
  port.value+=value
 }
 // Reassign a subset of the unknown balance without altering the total.
 for(const part of report.missing||[]){
  const i=estimateSlot(part),value=amount(part)
  if(i<0||!value)continue
  const port=ports[i]
  const source=part.family+(part.labels?.size?' session':'')
  port.label=providers[i].name
  port.estimates.set(source,(port.estimates.get(source)||0)+value)
  port.value+=value
  estimated+=value
  unattributed-=value
 }
 for(const port of ports)port.count=Math.round(port.value/plan.unit)
 return {total,unattributed,estimated,ports}
}
