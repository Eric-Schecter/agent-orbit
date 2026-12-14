import {providers} from './orbit-plan.mjs'
import {diskHeight,flightPath} from './comet-path.mjs?v=flyby1'
export {diskHeight}

// The simulation and renderer share positions. A grain can represent a
// fraction of a token or a batch, but its entire weight travels with it.
export const side=97,step=1/60
const middle=(side-1)/2,size=side*side,tau=Math.PI*2
const volume=116,slope=.37,rate=148,baseCell=.22
const gravity=9.81,exitSpeed=1.7
export const releaseSteps=24

// A comet breaks up at the rim. From there, steady radial drift and
// increasing angular speed tighten the spiral before free fall.
function fly(g){
 const u=Math.min(1,g.age/g.drain)
 const tail=Math.max(0,g.age-g.drain)
 const angle=g.azimuth+g.sweep*u*(.29+.71*u)+g.exitSpin*tail/(1+1.8*tail)
 const r=g.rim+(g.exit-g.rim)*u
 const spread=1-.58*u+.28*tail
 g.x=r*Math.cos(angle)+g.ox*spread+g.vx*tail
 g.z=r*Math.sin(angle)+g.oz*spread+g.vz*tail
 const disk=diskHeight(g.x,g.z)+g.ox*(.30+g.scatter*(1-u))
 g.y=disk-tail*(exitSpeed+.5*gravity*tail)
}

const sum=a=>a.reduce((s,x)=>s+x,0)
const edges=new Float32Array(size)
const turns=new Float32Array(size),softness=new Float32Array(size),profile=new Float32Array(size)
for(let i=0;i<size;i++){
 // A little variation in friction breaks up uniform avalanche fronts.
 edges[i]=slope*(1+.085*Math.sin(i%side*1.75+Math.floor(i/side)*.92))
 const x=(i%side-middle)*baseCell,z=(Math.floor(i/side)-middle)*baseCell
 const a=Math.atan2(z,x),r=Math.hypot(x,z)
 profile[i]=r*(1+.046*Math.sin(5*a+.8*r)+.032*Math.cos(9*a-.5*r)+.026*Math.sin(16*a+r))
 turns[i]=Math.PI/2-a+.30*Math.sin(r*1.55+a*2)+.13*Math.sin(2.8*r-3*a)
 softness[i]=.04+.18/(1+r)
}

export class SandBed{
 field=new Float32Array(size*4)
 depth=new Float64Array(size)
 clock=0
 tick=0
 settle=0
 get busy(){return this.settle>0||this.waiting.some(Boolean)||this.flights.some(f=>f.length)||this.grains.some(g=>g.length)}
 random(){return (this.seed=Math.imul(1664525,this.seed)+1013904223>>>0)/4294967296}

 // Seeking restores the historical balance. Projection of the provider
 // shares onto the mound is shared with uninterrupted playback in pack().
 reset(values,capacity,animate){
  this.capacity=capacity
  this.cell=baseCell
  this.seed=173
  this.tick=this.clock=this.settle=0
  this.targets=values.slice()
  this.waiting=values.map(n=>animate?n:0)
  this.flights=values.map(()=>[])
  this.serial=values.map(()=>0)
  this.mass=values.map(()=>new Float64Array(size))
  this.impacts=values.map(()=>0)
  this.grains=values.map(()=>[])
  this.pool=[]
  this.depth.fill(0)
  const history=values.map((n,m)=>n-this.waiting[m]),total=sum(history)
  if(total){
   const radius=Math.cbrt(3*volume*total/(capacity*Math.PI*slope))
   let weight=0
   for(let i=0;i<size;i++)weight+=Math.max(0,radius-profile[i])
   for(const [m,n] of history.entries()){
    if(!n)continue
    const channel=this.mass[m]
    for(let i=0;i<size;i++)channel[i]=Math.max(0,radius-profile[i])*n/weight
   }
  }
  this.measure()
  for(let i=0;i<5;i++)this.relax(i)
  this.pack()
 }

 // Merge requests without queuing a separate animation for every event.
 update(values,capacity){
  let rescale=capacity!==this.capacity
  this.capacity=capacity
  for(let m=0;m<values.length;m++){
   const delta=values[m]-this.targets[m]
   if(delta>0){
    this.waiting[m]+=delta
   }else if(delta<0){
    const f=values[m]/this.targets[m],c=this.mass[m]
    for(let i=0;i<size;i++)c[i]*=f
    for(const flight of this.flights[m])flight.weight*=f
    for(const g of this.grains[m])g.weight*=f
    this.waiting[m]*=f
    this.impacts[m]*=f
    if(!f)this.flights[m].length=this.grains[m].length=0
    rescale=true
   }
   this.targets[m]=values[m]
  }
  if(rescale){
   this.measure()
   this.pack()
   this.settle=60
  }
 }

 measure(){
  this.scale=volume/(this.cell*this.cell*this.capacity)
  this.depth.fill(0)
  for(const c of this.mass)for(let i=0;i<size;i++)this.depth[i]+=c[i]*this.scale
 }

 // Grow the domain instead of reflecting grains or storing overflow at a rim.
 expand(){
  this.cell*=2
  for(const c of this.mass){
   const old=c.slice()
   c.fill(0)
   for(let i=0;i<size;i++){
    if(!old[i])continue
    const x=(i%side+middle)/2,z=(Math.floor(i/side)+middle)/2
    const j=Math.floor(z)*side+Math.floor(x),u=x%1,v=z%1
    c[j]+=old[i]*(1-u)*(1-v);c[j+1]+=old[i]*u*(1-v)
    c[j+side]+=old[i]*(1-u)*v;c[j+side+1]+=old[i]*u*v
   }
  }
  this.measure()
 }

 // Bilinear contact with the very same height map sampled by Three.js.
 // Only a resting grain deposits its weight, once, at its last position.
 ground(x,z,channel,weight){
  while(Math.max(Math.abs(x),Math.abs(z))>(middle-2)*this.cell)this.expand()
  const u=x/this.cell+middle,v=z/this.cell+middle
  const a=Math.floor(u),b=Math.floor(v),i=b*side+a
  const p=u-a,q=v-b,h=this.depth
  if(channel){
   const dx=weight*p,dz=weight*q,cross=dx*q
   const w0=weight*(1-p)*(1-q),w1=dx*(1-q),w2=dz*(1-p)
   channel[i]+=w0;channel[i+1]+=w1;channel[i+side]+=w2;channel[i+side+1]+=cross
   h[i]+=w0*this.scale;h[i+1]+=w1*this.scale
   h[i+side]+=w2*this.scale;h[i+side+1]+=cross*this.scale
   return
  }
  return (h[i]*(1-p)+h[i+1]*p)*(1-q)+(h[i+side]*(1-p)+h[i+side+1]*p)*q
 }

 // Move material only between adjacent cells above the angle of repose.
 // Alternate sweep direction to avoid biasing the pile to one side.
 relax(tick){
  const h=this.depth,dx=tick&1?-1:1,dz=tick&2?-side:side
  const offsets=[dx,-dx,dz,-dz,dx+dz,-dx+dz,dx-dz,-dx-dz]
  for(let z=1;z<side-1;z++)for(let x=1;x<side-1;x++){
   const i=(dz<0?side-1-z:z)*side+(dx<0?side-1-x:x)
   if(h[i]<=.9*slope*this.cell)continue
   for(let d=0;d<8;d++){
    const j=i+offsets[d]
    const excess=h[i]-h[j]-edges[i]*this.cell*(d<4?1:Math.SQRT2)
    if(excess<=0)continue
    const drop=excess*.49,f=drop/h[i]
    h[i]-=drop;h[j]+=drop
    for(const c of this.mass){
     const move=c[i]*f
     c[i]-=move;c[j]+=move
    }
   }
  }
  for(let i=0;i<side;i++){
   if(h[i]||h[i+size-side]||h[i*side]||h[i*side+side-1]){this.expand();break}
  }
 }

 // Accumulate nearby requests in one moving head until it nears the
 // planet. Its full weight then transfers to the spiral over a short arc.
 advanceFlights(m,ports){
  const list=this.flights[m]
  if(this.waiting[m]){
   let head=list.at(-1)
   if(!head||head.age>=.55*head.pass){
    head=flightPath(m,this.serial[m]++,ports,this.tick*step-this.clock)
    list.push(head)
   }
   head.weight+=this.waiting[m]
   this.waiting[m]=0
  }
  for(let i=list.length-1;i>=0;i--){
   const flight=list[i]
   flight.age+=step
   if(flight.age<flight.duration)continue
   const remaining=releaseSteps-Math.floor((flight.age-flight.duration)/step+1e-8)
   const amount=flight.weight/remaining
   this.emit(m,flight,amount)
   if(remaining===1)list.splice(i,1)
   else flight.weight-=amount
  }
 }

 emit(m,flight,amount){
  const strength=Math.min(1,(amount/this.capacity*1500)**.36)
  const count=Math.ceil(rate*strength)
  for(let i=0;i<count;i++){
   const g=this.pool.pop()||{}
   g.weight=amount/count
   g.age=-step*this.random()
   g.salt=this.random()
   g.azimuth=flight.azimuth+.13*(this.random()-.5)
   g.scatter=1.7*this.random()**4
   g.rim=flight.rim*(.92+.16*this.random())
   g.exit=.056+.090*this.random()
   g.drain=(.74+.10*g.rim)*(.93+.14*this.random())
   g.sweep=(1.26+.27*this.random())*tau
   g.exitSpin=1.71*g.sweep/g.drain
   const a=this.random()*tau
   const r=(.045+.089*strength)*this.random()**.65
   g.ox=r*Math.cos(a);g.oz=r*Math.sin(a)
   g.vx=(this.random()-.5)*.35;g.vz=(this.random()-.5)*.35
   g.rolling=0
   this.grains[m].push(g)
  }
 }

 // At contact some grains skip and roll along the local slope before resting.
 move(g,m){
  g.age+=step
  if(!g.rolling){
   fly(g)
   if(g.age<g.drain)return true
   const floor=this.ground(g.x,g.z)
   if(g.y>floor)return true
   this.impacts[m]+=g.weight/this.capacity
   if(this.random()<.18/(1+120*g.weight*this.scale))return false
   const a=Math.atan2(g.z,g.x)+(this.random()-.5)*1.86
   const speed=1.25+3.3*this.random()
   g.vx=Math.cos(a)*speed;g.vz=Math.sin(a)*speed
   // Fast grains can clear a ridge. Use a free ballistic arc until the
   // *next* contact, then follow the slope with friction.
   const speedY=exitSpeed+gravity*(g.age-g.drain)
   g.lift=(.03+.49*this.random()**9)*speedY
   g.life=.48+this.random()*1.18
   g.drag=.933+.046*this.random()
   g.y=floor+.012
   g.rolling=1
   return true
  }
  const x=g.x+step*g.vx,z=g.z+step*g.vz
  const h=this.ground(x,z)
  g.x=x;g.z=z
  const time=g.rolling++*step
  if(g.lift){
   g.y+=step*(g.lift-.5*gravity*step)
   g.lift-=gravity*step
   if(g.y>h+.012)return true
   g.lift=0
  }
  g.y=h+.012
  if(time>g.life||this.random()<.008)return false
  const c=this.cell
  const ax=(this.ground(x-c,z)-this.ground(x+c,z))/c
  const az=(this.ground(x,z-c)-this.ground(x,z+c))/c
  const drag=ax*ax+az*az<.05 ? .84 : g.drag
  g.vx=drag*g.vx+.31*ax
  g.vz=drag*g.vz+.31*az
  const speed=g.vx*g.vx+g.vz*g.vz
  if(speed>30){const f=Math.sqrt(30/speed);g.vx*=f;g.vz*=f}
  return speed>.56
 }

 advance(dt,ports){
  if(dt<=0||!this.busy)return false
  this.clock+=dt
  const target=Math.floor(this.clock/step+1e-8)
  if(target===this.tick)return false
  while(this.tick<target){
   this.tick++
   for(const [m,list] of this.grains.entries()){
    this.impacts[m]*=.91
    this.advanceFlights(m,ports)
    for(let i=list.length-1;i>=0;i--){
     const g=list[i]
     if(this.move(g,m))continue
     this.ground(g.x,g.z,this.mass[m],g.weight)
     this.pool.push(g)
     list[i]=list[list.length-1]
     list.pop()
     this.settle=72
    }
   }
   if(this.settle){
    this.relax(this.tick)
    this.settle--
   }
  }
  this.pack()
  return true
 }

 pack(){
  // Color represents each provider's share of all settled tokens. Local
  // mixing alone would tint every ridge green when one provider dominates.
  const amounts=this.mass.map(channel=>{
   let total=0
   for(let i=0;i<size;i++)total+=channel[i]
   return total
  })
  const total=sum(amounts)
  if(!total){this.field.fill(0);return}
  const first=amounts.find(n=>n>0)/total
  let start=-tau*first-.40*tau*(1-first)
  const bands=[]
  for(const [m,n] of amounts.entries()){
   if(!n)continue
   const arc=tau*n/total
   bands.push({center:start+arc/2,arc,color:providers[m].sand})
   start+=arc
  }
  for(let i=0;i<size;i++){
   const k=i*4,h=this.depth[i]
   let r=0,g=0,b=0
   if(h>0)for(const {center,arc,color} of bands){
    const d=Math.abs((turns[i]-center+7*Math.PI)%tau-Math.PI)
    const f=bands.length===1?1:Math.min(1,arc/softness[i],Math.max(0,.5+(.5*arc-d)/softness[i]))
    r+=color[0]*f;g+=color[1]*f;b+=color[2]*f
   }
   this.field[k]=r/255;this.field[k+1]=g/255;this.field[k+2]=b/255;this.field[k+3]=h
  }
 }
}
