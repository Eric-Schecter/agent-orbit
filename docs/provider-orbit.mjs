// Planet motion is measured in display seconds, independently of how much
// history passes the playhead. Coordinates are local to the sand simulation.
const tau=Math.PI*2
export const revolutionSeconds=60
export const orbitHeight=6.25
export const orbitDepth=2.05
export const orbitTilt=.45
export const outletOffset=.34

export function orbitRadius(count){
 return Math.max(3.25,.22+1.03*(count-1))
}
export function orbitPoint(radius,angle,out){
 const f=Math.sin(angle)
 out[0]=radius*Math.cos(angle)
 out[1]=orbitHeight-orbitTilt*f
 out[2]=orbitDepth*f
 return out
}
const slotPhase=(index,count)=>(index-(count-1)/2)*tau/count-Math.PI/2
function position(radius,phase,seconds,out){
 orbitPoint(radius,phase+seconds*tau/revolutionSeconds,out)
 out[1]-=outletOffset
 return out
}
export function sourcePosition(index,count,seconds,out){
 return position(orbitRadius(count),slotPhase(index,count),seconds,out)
}

const duration=.9
function smooth(t){
 t=Math.max(0,Math.min(1,t))
 return t*t*(3-2*t)
}
const mix=(a,b,t)=>a+(b-a)*t

// Keep the change of seating separate from the shared rotation. Sampling a
// future flyby must not advance the animation or change the current frame.
export class PlanetLayout{
 slots=new Map()
 start=-Infinity
 end=-Infinity
 from=0
 to=0
 progress(now){return smooth((now-this.start)/duration)}
 radius(now){return mix(this.from,this.to,this.progress(now))}
 phase(id,now){
  const {from,to}=this.slots.get(id)
  return mix(from,to,this.progress(now))
 }
 position(id,now,out){
  return position(this.radius(now),this.phase(id,now),now,out)
 }
 arrange(ids,now,animate){
  const next=new Map()
  let arrivals=0
  for(const [i,id] of ids.entries()){
   const old=animate&&this.slots.get(id)
   const to=slotPhase(i,ids.length)
   const from=old?this.phase(id,now):to
   const born=old?old.born:animate?now+.075*arrivals++:-Infinity
   next.set(id,{from,to,born})
  }
  const target=orbitRadius(ids.length)
  this.from=animate&&this.slots.size?this.radius(now):target
  this.to=target
  this.start=animate?now:-Infinity
  this.end=this.start+duration
  for(const slot of next.values())this.end=Math.max(this.end,slot.born+duration)
  this.slots=next
 }
 // Light first, then the surface, rings and name. All timings are in
 // display seconds, including at the highest replay speed.
 entrance(id,now,out){
  const t=(now-this.slots.get(id).born)/duration
  out.light=smooth(t/.32)
  out.flash=out.light*(1-smooth((t-.32)/.68))
  out.size=smooth((t-.04)/.7)
  out.rings=smooth((t-.21)/.79)
  out.label=smooth((t-.3)/.56)
 }
}

// Comets and the two visible populations share the same inclined ellipse.
export const belt={rx:7,rz:4.4,height:6.42,tiltX:.24,tiltZ:-.46}
export function beltPoint(angle,out){
 const {rx,rz,height,tiltX,tiltZ}=belt
 const c=Math.cos(angle),s=Math.sin(angle)
 out[0]=rx*c
 out[1]=height+tiltX*c+tiltZ*s
 out[2]=rz*s
 return out
}
