// Supplement the original dispatch only. The ten-column event, its call ID
// and its usage group must survive a later completion without changing.
const families=new Set(['Codex','Claude','Gemini','OpenCode','CodeBuddy','DeepSeek Harness','Antigravity'])
const signals=new Set(['exit','mcp','error','end'])

function validReturn(row,family,value){
 if(!Array.isArray(value)||value.length!==2||!signals.has(value[1]))return false
 const [start,,kind,target]=row
 if(kind!=='dispatch'||typeof target!=='string'||!target.startsWith('cli:')||
    !families.has(family)||target==='cli:'+family||!families.has(target.slice(4)))return false
 const at=value[0]
 return Number.isSafeInteger(at)&&at>=start&&at<=8640000000000000&&at-start<=86400000
}

// Like model labels, the sparse side column is rebuilt whenever rows are
// sliced, regrouped or sorted. Only the timestamp and a fixed signal survive.
export function addReturn(batch,family,value){
 const valid=validReturn(batch.rows.at(-1),family,value)
 if(valid&&!batch.returns)batch.returns=Array(batch.rows.length-1).fill(null)
 if(batch.returns)batch.returns.push(valid?[value[0],value[1]]:null)
}

export function validReturns(batch){
 return batch.returns===undefined||Array.isArray(batch.returns)&&batch.returns.length===batch.rows.length&&
  batch.returns.every((value,i)=>value===null||validReturn(batch.rows[i],batch.family,value))
}

export function restoreReturns(batch){
 if(!batch.returns||!validReturns(batch))return
 for(const [i,value] of batch.returns.entries()){
  if(value)batch.rows[i][11]=value
 }
}
