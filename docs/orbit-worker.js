'use strict'
// Bullet only receives piece sizes, target counts, emitter locations and a clock.
// Never pass event rows or session identifiers to the rendering worker.
importScripts('./vendor/three-r180/ammo.js')
Ammo({locateFile:()=>new URL('./vendor/three-r180/ammo.wasm',location.href).href})
 .then(startPhysics).catch(()=>postMessage({error:true}))

function startPhysics(A){
 const config=new A.btDefaultCollisionConfiguration()
 const world=new A.btDiscreteDynamicsWorld(new A.btCollisionDispatcher(config),
  new A.btDbvtBroadphase(),new A.btSequentialImpulseConstraintSolver(),config)
 const v=new A.btVector3(),rot=new A.btQuaternion(0,0,0,1),tr=new A.btTransform(),inertia=new A.btVector3()
 const vec=(x,y,z)=>{v.setValue(x,y,z);return v}
 world.setGravity(vec(0,-9.81,0))
 function box(x,y,z){
  const shape=new A.btBoxShape(vec(x/2,y/2,z/2))
  shape.setMargin(.009)
  return shape
 }
 function make(shape,mass,round=false){
  inertia.setValue(0,0,0)
  if(mass)shape.calculateLocalInertia(mass,inertia)
  const info=new A.btRigidBodyConstructionInfo(mass,null,shape,inertia)
  const body=new A.btRigidBody(info)
  A.destroy(info)
  body.setFriction(!mass ? .68 : round ? .38 : .51)
  body.setRestitution(!mass ? .74 : round ? .55 : .32)
  body.setRollingFriction(.015)
  body.setDamping(.035,.075)
  body.setSleepingThresholds(.11,.13)
  return body
 }
 function place(b,x,y,z,yaw){
  tr.setIdentity()
  tr.setOrigin(vec(x,y,z))
  rot.setRotation(vec(0,1,0),yaw)
  tr.setRotation(rot)
  b.setWorldTransform(tr)
  world.addRigidBody(b)
 }
 place(make(box(10,.28,10),0),0,-.14,0,0)
 place(make(new A.btCylinderShape(vec(2.28,.86,2.28)),0),0,.83,0,0)
 const tau=Math.PI*2,n=72,rail=box(.105,1.66,2*4.4*Math.tan(Math.PI/n)+.02)
 for(let i=0;i<n;i++){
  const a=i*tau/n
  place(make(rail,0),4.3525*Math.cos(a),.81,4.3525*Math.sin(a),-a)
 }

 let shapes
 const phase=[],lanes=[],pool=[[],[]],cooldown=[]
 let seed=0,acc=0,awake=0
 function rand(){seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296}
 function add(m,x,y,z,yaw){
  const k=m===1?1:0
  const body=pool[k].pop()||make(shapes[k],1,k===1)
  place(body,x,y,z,yaw)
  body.setLinearVelocity(vec(0,0,0))
  body.setAngularVelocity(vec(0,0,0))
  body.clearForces()
  body.activate(true)
  lanes[m].push(body)
  return body
 }
 function shrink(m,size){
  while(lanes[m].length>size){
   const body=lanes[m].pop()
   world.removeRigidBody(body)
   pool[m===1?1:0].push(body)
  }
 }
 // Seek directly, even over years of history. Distribute the accumulated
 // pieces over non-intersecting concentric rows, then let Bullet settle them.
 function reset(counts,pour){
  seed=49716;acc=0;awake=2
  for(let m=0;m<counts.length;m++){shrink(m,0);cooldown[m]=phase[m]=0}
  const pieces=[]
  for(let m=0;m<counts.length;m++){
   const drop=pour?Math.min(90,Math.ceil(counts[m]*.34)):0
   for(let j=drop;j<counts[m];j++)pieces.push(m)
  }
  const slots=[]
  for(let r=2.45;r<4.16;r+=.28){
   const size=Math.floor(tau*r/.28)
   for(let i=0;i<size;i++)slots.push([r,tau*(i+.5)/size])
  }
  slots.sort((a,b)=>a[1]-b[1])
  // Shuffle within small arcs to keep local clusters of each provider.
  for(let i=0;i<pieces.length;i++){
   const j=Math.min(pieces.length-1,i+Math.floor(rand()*18))
   ;[pieces[i],pieces[j]]=[pieces[j],pieces[i]]
  }
  for(let i=0;i<pieces.length;i++){
   const layer=Math.floor(i/slots.length),part=i%slots.length
   const size=Math.min(slots.length,pieces.length-layer*slots.length)
   const [r,a]=slots[Math.floor(part*slots.length/size)]
   const m=pieces[i],angle=a+layer*2.4
   add(m,r*Math.cos(angle),.126+layer*.255,r*Math.sin(angle),-angle+rand()*.22)
  }
 }
 function launch(m,port,angle,size){
  const [px,py,pz]=port,C=Math.cos(angle),S=Math.sin(angle)
  // Cycle through three diagonals of a 3×3 grid. Each spawn position
  // gets twelve physics ticks to clear even during a sustained burst.
  const row=phase[m]++%3
  for(let i=0;i<size;i++){
   const x=px+((i+row)%3-1)*.31,z=pz+((i+2*row)%3-1)*.31
   const b=add(m,C*x-S*z,py-.38,S*x+C*z,rand()*tau)
   const dx=-px*.14-pz*.42+rand()-.5,dz=px*.42-pz*.14+rand()-.5
   b.setLinearVelocity(vec(C*dx-S*dz,-2.3+rand()*.5,S*dx+C*dz))
   b.setAngularVelocity(vec(rand()*12-6,rand()*14-7,rand()*10-5))
  }
  awake=3
 }
 const step=1/90
 self.onmessage=({data})=>{
  const {counts,pieceSize,ports,dt,angle,rebuild,pour,version}=data
  if(!shapes){
   const {edge,radius}=pieceSize
   shapes=[box(edge,edge,edge),new A.btSphereShape(radius)]
  }
  // Remove retired providers' bodies from Bullet before discarding their lanes.
  while(lanes.length>counts.length){
   shrink(lanes.length-1,0)
   lanes.pop();phase.pop();cooldown.pop();awake=2
  }
  while(lanes.length<counts.length){
   lanes.push([]);phase.push(0);cooldown.push(0)
  }
  if(rebuild)reset(counts,pour)
  for(let m=0;m<counts.length;m++){
   if(lanes[m].length>counts[m]){shrink(m,counts[m]);awake=2}
  }
  acc+=dt
  while(acc>=step){
   for(let m=0;m<counts.length;m++){
    cooldown[m]-=step
    const remaining=counts[m]-lanes[m].length
    if(remaining>0&&cooldown[m]<=0){
     launch(m,ports[m],angle,Math.min(3,remaining))
     cooldown[m]=4*step
    }
   }
   if(awake>0){world.stepSimulation(step,0);awake-=step}
   acc-=step
  }
  const sizes=lanes.map(items=>items.length)
  const pose=new Float32Array(sizes.reduce((sum,n)=>sum+n,0)*7)
  let i=0
  for(const lane of lanes)for(const b of lane){
   const t=b.getWorldTransform(),p=t.getOrigin(),q=t.getRotation()
   pose[i++]=p.x();pose[i++]=p.y();pose[i++]=p.z()
   pose[i++]=q.x();pose[i++]=q.y();pose[i++]=q.z();pose[i++]=q.w()
  }
  const busy=awake>0||sizes.some((n,m)=>n!==counts[m])
  postMessage({version,pose,sizes,busy},[pose.buffer])
 }
 postMessage({ready:true})
}
