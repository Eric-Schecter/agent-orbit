import {test} from 'node:test'
import assert from 'node:assert/strict'
import {SandBed,step,side,diskHeight} from '../docs/sand-bed.mjs'
import {PlanetLayout,sourcePosition,revolutionSeconds,orbitHeight,orbitDepth,orbitRadius,outletOffset} from '../docs/provider-orbit.mjs'

const ports=[-4.5,-2.25,0,2.25,4.5].map(x=>[x,4.9,0])
const sum=a=>a.reduce((s,x)=>s+x,0)
const weight=list=>list.reduce((s,g)=>s+g.weight,0)
function conserved(bed){
 for(let m=0;m<bed.targets.length;m++){
  const amount=sum(bed.mass[m])+weight(bed.flights[m])+weight(bed.grains[m])+bed.waiting[m]
  const error=Math.abs(amount-bed.targets[m])
  assert(error<=1e-9*Math.max(1,bed.targets[m]),'Token volume drift '+error)
  assert(bed.mass[m].every(x=>x>=0))
 }
}
function advanceUntil(bed,sources,done){
 for(let i=0;i<8/step&&bed.busy&&!done();i++)bed.advance(step,sources)
 assert(done(),'Expected phase of flight or settlement was never reached')
}
function settle(bed){
 // Include the flyby, disk, free fall, rolling and the final avalanches.
 for(let i=0;i<200&&bed.busy;i++)bed.advance(.05,ports)
 assert.equal(bed.busy,false)
 for(let m=0;m<bed.targets.length;m++){
  assert.equal(bed.waiting[m],0)
  assert.equal(bed.flights[m].length,0)
  assert.equal(bed.grains[m].length,0)
 }
 conserved(bed)
}
test('a new planet lights up, grows rings and reveals its label without restarting older arrivals',()=>{
 const layout=new PlanetLayout()
 function sample(id,t){
  const out={}
  layout.entrance(id,t,out)
  return out
 }
 const full={light:1,flash:0,size:1,rings:1,label:1}
 layout.arrange([2],0,false)
 layout.arrange([0,2,4],4,true)
 assert.deepEqual(sample(2,4),full)
 assert.deepEqual(sample(0,4),{light:0,flash:0,size:0,rings:0,label:0})
 const early=sample(0,4.15)
 assert(early.light>early.size&&early.size>0&&early.rings===0&&early.label===0)
 assert(sample(4,4.15).light<early.light)
 const halfway=sample(0,4.45)
 assert(halfway.size>halfway.rings&&halfway.rings>0&&halfway.label>0&&halfway.label<1)
 layout.arrange([0,1,2,4],4.45,true)
 assert.deepEqual(sample(0,4.45),halfway)
 assert.deepEqual(sample(0,4.95),full)
 assert(sample(1,4.95).size<1)
 // A seek or reduced-motion change settles even when the IDs are unchanged.
 layout.arrange([0,1,2,4],4.95,false)
 assert.deepEqual(sample(1,4.95),full)
 assert(layout.end<4.95)
})
test('successive arrivals keep orbital positions continuous and preserve the final revolution',()=>{
 const layout=new PlanetLayout()
 layout.arrange([1,3,4],0,false)
 const before=layout.position(3,2,[])
 layout.arrange([0,1,3,4],2,true)
 assert.deepEqual(layout.position(3,2,[]),before)
 const ids=[0,1,3,4],mid=ids.map(m=>layout.position(m,2.3,[]))
 assert(layout.radius(2.3)>orbitRadius(3)&&layout.radius(2.3)<orbitRadius(4))
 const all=[0,1,2,3,4]
 layout.arrange(all,2.3,true)
 assert.deepEqual(ids.map(m=>layout.position(m,2.3,[])),mid)
 for(const m of all){
  const end=layout.position(m,4,[])
  const next=layout.position(m,4+revolutionSeconds,[])
  const expected=sourcePosition(m,5,4,[])
  assert(end.every((x,i)=>Math.abs(x-expected[i])<1e-12&&Math.abs(x-next[i])<1e-12))
 }
 // Looking ahead to a comet encounter must not move the present.
 assert.deepEqual(ids.map(m=>layout.position(m,2.3,[])),mid)
})
test('comets target the moving planet at the time of the pass and retain that encounter',()=>{
 for(const n of [1,2,3,5])for(let i=0;i<n;i++){
  const [x,y,z]=sourcePosition(i,n,0,[])
  const end=sourcePosition(i,n,revolutionSeconds,[])
  assert(Math.hypot(end[0]-x,end[1]-y,end[2]-z)<1e-12)
  assert(Math.abs((x/orbitRadius(n))**2+(z/orbitDepth)**2-1)<1e-12)
  assert(y+outletOffset>orbitHeight-1&&y+outletOffset<orbitHeight+1)
 }
 const bed=new SandBed()
 bed.reset([0],1e6,false)
 bed.update([10000],1e6)
 let elapsed=.1
 const scratch=[]
 const source=(m,offset)=>sourcePosition(m,1,elapsed+offset,scratch)
 bed.advance(elapsed,source)
 const first=bed.flights[0][0],target=sourcePosition(0,1,step+first.pass,[])
 target[1]+=outletOffset
 const check=()=>assert(first.planet.every((p,i)=>Math.abs(p-target[i])<1e-12))
 check()
 for(let i=0;i<9;i++){
  elapsed+=.1
  bed.update([20000+i*10000],1e6)
  bed.advance(.1,source)
 }
 check()
 assert(bed.flights[0].length>=2)
 assert(first.planet[0]<bed.flights[0].at(-1).planet[0])
 conserved(bed)
})

test('continuous replay and a jump show the same provider bands even at 89% OpenAI',()=>{
 const live=new SandBed(),jump=new SandBed(),values=[890,60,50]
 live.reset([0,0,0],1000,false)
 live.update(values,1000)
 settle(live)
 jump.reset(values,1000,false)
 const dominant=new Set()
 for(let i=0;i<live.depth.length;i++){
  if(live.depth[i]<.02||jump.depth[i]<.02)continue
  const rgb=live.field.subarray(i*4,i*4+3)
  assert(rgb.every((v,c)=>Math.abs(v-jump.field[i*4+c])<1e-5))
  dominant.add(rgb.indexOf(Math.max(...rgb)))
 }
 assert.equal(dominant.size,3)
})

test('grains from all quadrants wind in the same direction before falling through the core',()=>{
 const bed=new SandBed()
 const sources=Array.from({length:4},(_,i)=>sourcePosition(i,4,0,[]))
 bed.reset([0,0,0,0],1e6,false)
 bed.update([100,100,100,100],1e6)
 // Providers can reach the disk at different times. Follow the first
 // grain to emerge from each comet until it exits the spiral.
 const tracks=sources.map(()=>({turn:0,radii:[]}))
 for(let i=0;i<5/step&&!tracks.every(p=>p.exited);i++){
  bed.advance(step,sources)
  for(const [m,path] of tracks.entries()){
   if(path.exited)continue
   path.g??=bed.grains[m][0]
   const {g,radii}=path
   if(!g)continue
   const r=Math.hypot(g.x,g.z)
   if(g.y<3.35){
    assert(r<.45)
    path.exited=true
    continue
   }
   const a=Math.atan2(g.z,g.x),d=a-(path.angle??a)
   path.turn+=Math.atan2(Math.sin(d),Math.cos(d))
   path.angle=a
   if(Math.abs(g.y-diskHeight(g.x,g.z))<.15)radii.push(r)
  }
 }
 for(const {turn,radii,exited} of tracks){
  assert(turn>Math.PI*2)
  assert(radii.length>30)
  assert(radii.at(-1)<radii[0]*.25)
  assert(exited)
 }
 assert.equal(sum(bed.depth),0)
 conserved(bed)
 settle(bed)
})

test('a single token triggers a visible pulse even in a multi-billion token range',()=>{
 const b=new SandBed()
 b.reset([0,0,0],4e9,false)
 b.update([1,0,0],4e9)
 b.advance(step,ports)
 assert(b.flights[0].length>0)
 assert.equal(b.grains[0].length,0)
 assert.equal(sum(b.mass[0]),0)
 const clock=b.clock,air=structuredClone(b.flights)
 b.advance(0,ports)
 assert.equal(clock,b.clock)
 assert.deepEqual(b.flights,air)
 advanceUntil(b,ports,()=>b.grains[0].length>0)
 conserved(b)
 settle(b)
 assert(b.field.some((h,i)=>i%4===3&&h>0))
})
test('five providers conserve their own sand and emit independently',()=>{
 const bed=new SandBed()
 bed.reset([7e8,2e7,1,0,0],1e9,false)
 bed.update([7e8,2e7,1,3e7,35],1e9)
 bed.advance(.05,ports)
 const emitting=()=>bed.flights.map(list=>list.length>0)
 assert.deepEqual(emitting(),[false,false,false,true,true])
 conserved(bed)
 bed.update([7e8,2e7,1,0,35],1e9)
 assert.deepEqual(emitting(),[false,false,false,false,true])
 settle(bed)
 bed.reset([1,2,3,4,5],16,true)
 settle(bed)
})
test('live additions, expiry and merged high-speed bursts preserve each color',()=>{
 const b=new SandBed()
 b.reset([1e9,4e8,3e8],4e9,true)
 for(let i=0;i<80;i++){
  if(i===20)b.update([1e9,0,0],4e9)
  if(i>20)b.update([1e9+i*3e7,i*1e6,1],4e9)
  b.advance(.05,ports)
  conserved(b)
 }
 settle(b)
 assert(b.field.some((h,i)=>i%4===3&&h>0))
})
test('dense replay batches usage into a bounded number of concurrent comets',()=>{
 const b=new SandBed()
 b.reset([0,0],1e9,false)
 let peak=0
 for(let i=1;i<=360;i++){
  b.update([i*30000,i*17],1e9)
  b.advance(step,ports)
  for(const flights of b.flights)peak=Math.max(peak,flights.length)
  if(i%30===0)conserved(b)
 }
 assert(peak>=2&&peak<=8,'Concurrent comets per provider: '+peak)
 // Expire one provider while the belt, disk and pile all carry tokens.
 assert(b.flights[0].length&&b.grains[0].length&&sum(b.mass[0])>0)
 b.update([0,360*17],1e9)
 assert.equal(b.flights[0].length,0)
 assert.equal(b.grains[0].length,0)
 assert(b.flights[1].length)
 conserved(b)
 settle(b)
})
test('seek clears in-flight sand, and small selections leave the floor visible',()=>{
 const b=new SandBed()
 b.reset([3,2,1],240,false)
 const sparse=b.field.slice()
 const footprint=field=>field.filter((n,i)=>i%4===3&&n>0).length
 b.reset([100,90,50],240,false)
 assert(footprint(b.field)>footprint(sparse))
 b.reset([100,90,50],240,true)
 advanceUntil(b,ports,()=>b.grains.some(g=>g.length)&&b.flights.some(f=>f.length))
 assert(b.busy)
 assert.equal(footprint(b.field),0)
 b.reset([3,2,1],240,false)
 assert.deepEqual(b.field,sparse)
 assert(b.flights.every(f=>f.length===0))
 assert(b.grains.every(g=>g.length===0))
 settle(b)
 b.reset([0,0,0],1,false)
 assert.equal(sum(b.field),0)
})

test('each grain deposits once, in the cells touching its final position',()=>{
 const b=new SandBed()
 b.reset([0],4e9,false)
 b.update([1],4e9)
 // Wait for the entire comet to clear the disk, before first contact.
 advanceUntil(b,ports,()=>!b.waiting[0]&&!b.flights[0].length&&
  b.grains[0].length>0&&b.grains[0].every(g=>g.y<3.35))
 const drops=[...b.grains[0]]
 assert(drops.length>0&&drops.every(g=>Math.abs(g.x)<.7&&g.y>0))
 assert.equal(b.waiting[0],0)
 assert.equal(sum(b.mass[0]),0)
 settle(b)
 const center=(side-1)/2,expected=new Float64Array(side*side)
 for(const g of drops){
  const u=g.x/b.cell+center,v=g.z/b.cell+center
  for(const i of [Math.floor(u),Math.floor(u)+1])for(const j of [Math.floor(v),Math.floor(v)+1])
   expected[j*side+i]+=g.weight*(1-Math.abs(u-i))*(1-Math.abs(v-j))
 }
 assert(b.mass[0].every((n,i)=>Math.abs(n-expected[i])<1e-12))
})

test('a heavy central pour spreads outwards without an instant outer ring',()=>{
 const b=new SandBed()
 b.reset([0],1e9,false)
 b.update([1e9],1e9)
 const center=(side-1)/2
 const radius=()=>b.depth.reduce((r,h,i)=>h>.001?Math.max(r,b.cell*Math.hypot(i%side-center,Math.floor(i/side)-center)):r,0)
 // The pile cannot grow before the first contact.
 advanceUntil(b,ports,()=>sum(b.mass[0])>0)
 assert(radius()>0&&radius()<3)
 for(let i=0;i<80;i++){
  b.advance(.05,ports)
  assert(Math.max(...b.depth)<3.5)
 }
 settle(b)
 assert(radius()>5)
 // The sampling domain can expand without dropping or reflecting material.
 const before=b.cell
 b.ground(12,0)
 assert(b.cell>before)
 conserved(b)
})

test('fixed simulation steps produce the same landing field at different display rates',()=>{
 const a=new SandBed(),b=new SandBed()
 for(const bed of [a,b]){
  bed.reset([1000,2000],1e5,false)
  bed.update([6100,2700],1e5)
 }
 for(let i=0;i<24;i++)a.advance(step,ports)
 for(let i=0;i<4;i++)b.advance(.1,ports)
 assert(a.flights.every(list=>list.length))
 assert.deepEqual(a.flights,b.flights)
 for(let i=0;i<216;i++)a.advance(step,ports)
 for(let i=0;i<36;i++)b.advance(.1,ports)
 assert(sum(a.depth)>0)
 assert.deepEqual(a.field,b.field)
 assert.deepEqual(a.grains,b.grains)
 assert.deepEqual(a.impacts,b.impacts)
})

test('the flare follows actual contact, ignores idle providers and clears on seek',()=>{
 const bed=new SandBed()
 const sources=[[-2.68,5.59,-.79],[0,5.59,-1.75],[2.68,5.59,-.79]]
 bed.reset([0,0,0],1e9,false)
 bed.update([2e7,0,3e7],1e9)
 advanceUntil(bed,sources,()=>[0,2].every(m=>bed.grains[m].some(g=>g.y<3.4)))
 assert.equal(sum(bed.impacts),0)
 assert.equal(sum(bed.depth),0)
 // Only the part that has cleared the vortex should be in the central stream.
 for(const i of [0,2]){
  const near=bed.grains[i].filter(g=>g.y<3.4)
  assert(near.length>0&&near.every(g=>Math.hypot(g.x,g.z)<.6))
 }
 advanceUntil(bed,sources,()=>bed.impacts[0]>0&&bed.impacts[2]>0)
 assert(bed.impacts[0]>0&&bed.impacts[2]>0)
 assert.equal(bed.impacts[1],0)
 const paused=bed.impacts.slice()
 bed.advance(0,sources)
 assert.deepEqual(bed.impacts,paused)
 conserved(bed)
 bed.reset([2e7,0,3e7],1e9,false)
 assert.equal(sum(bed.impacts),0)
 conserved(bed)
})
