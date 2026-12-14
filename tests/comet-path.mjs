import {test} from 'node:test'
import assert from 'node:assert/strict'
import {belt,outletOffset,sourcePosition,revolutionSeconds} from '../docs/provider-orbit.mjs'
import {flightPath,diskHeight} from '../docs/comet-path.mjs'
import {createComets} from '../docs/orbit-comets.mjs'
import {createBelt} from '../docs/asteroid-belt.mjs'
import {Group} from '../docs/vendor/three-r180/three.module.min.js'

function cubic([a,b,c,d],t){
 const u=1-t
 return a.map((v,i)=>v*u**3+3*t*u**2*b[i]+3*t*t*u*c[i]+d[i]*t**3)
}
const close=(a,b)=>assert(Math.abs(a-b)<1e-9)

test('flybys begin in the inclined belt, graze a moving planet and join the disk',()=>{
 for(const n of [1,2,3,4,5])for(let i=0;i<n;i++){
  for(let s=0;s<revolutionSeconds;s++){
   const ports=(m,t)=>sourcePosition(m,n,s+t,[])
   const f=flightPath(i,s,ports,0)
   const {approach:a,depart:b,pass,duration}=f
   const [x,y,z]=a[0]
   close((x/belt.rx)**2+(z/belt.rz)**2,1)
   close(y,belt.height+belt.tiltX*x/belt.rx+belt.tiltZ*z/belt.rz)
   assert(Math.abs(x)>Math.abs(a[1][0]))
   assert.deepEqual(a[3],b[0])
   for(let k=0;k<3;k++)close((a[3][k]-a[2][k])/pass,(b[1][k]-b[0][k])/(duration-pass))
   // Even at the narrowest viewport the comet must stay outside the sphere.
   for(let j=0;j<=48;j++){
    const t=j*duration/48
    const p=ports(i,t)
    p[1]+=outletOffset
    const c=t<pass?cubic(a,t/pass):cubic(b,(t-pass)/(duration-pass))
    assert(Math.hypot((c[0]-p[0])*.54,c[1]-p[1],(c[2]-p[2])*.54)>.40)
   }
   const [dx,dy,dz]=b[3]
   close(dx,Math.cos(f.azimuth)*f.rim)
   close(dz,Math.sin(f.azimuth)*f.rim)
   close(dy,diskHeight(dx,dz))
  }
 }
})

test('the belt uses display time, each token burst has one head and lights only its own planet at the pass',()=>{
 const drum=new Group()
 const rocks=createBelt(drum)
 rocks.frame(1.25,70)
 for(const obj of drum.children)assert.equal(obj.material.uniforms.seconds.value,1.25)
 const comets=createComets(drum,{value:70})
 const cloud=drum.children.at(-1)
 const f=flightPath(1,0,(m,t)=>sourcePosition(m,2,t,[]),0)
 f.weight=2000
 const data={flights:[[],[f]],capacity:40000}
 comets.sync(data)
 assert.equal(cloud.geometry.instanceCount,1)
 assert(comets.pulse[1]<.01)
 f.age=f.pass
 comets.sync(data)
 assert.equal(comets.pulse[1],1)
 assert.equal(comets.pulse[0],0)
 comets.sync({flights:[[],[]],capacity:40000})
 assert.equal(cloud.visible,false)
 assert.equal(cloud.geometry.instanceCount,0)
 assert(comets.pulse.every(v=>!v))
})
