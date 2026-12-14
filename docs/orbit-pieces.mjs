import * as T from './vendor/three-r180/three.module.min.js'
import {RoundedBoxGeometry} from './vendor/three-r180/RoundedBoxGeometry.js'
import {providers,pieceSize,pieceCapacity} from './orbit-plan.mjs'

export function createPieces(drum,rand,radialTexture,failOrbit,draw){
 const {edge,radius}=pieceSize
 const cube=new RoundedBoxGeometry(edge,edge,edge,1,.026)
 const balls=providers.map(({color},m)=>{
  const g=m===1?new T.SphereGeometry(radius,12,9):cube
  const mat=new T.MeshPhongMaterial({color:0xffffff,shininess:m===1?42:23,specular:m===1?0x99826a:0x556e85})
  const inst=new T.InstancedMesh(g,mat,pieceCapacity)
  inst.frustumCulled=false;inst.count=0;inst.castShadow=true;inst.receiveShadow=true
  inst.instanceMatrix.setUsage(T.DynamicDrawUsage)
  const shade=new T.Color()
  for(let i=0;i<pieceCapacity;i++)inst.setColorAt(i,shade.setHex(color).offsetHSL((rand()-.5)*.014,0,rand()*.16-.08))
  drum.add(inst);return inst
 })
 const shadeTex=radialTexture(1.15)
 const shadows=new T.InstancedMesh(new T.PlaneGeometry(1,1),new T.MeshBasicMaterial({map:shadeTex,color:0x020b17,transparent:true,opacity:.86,depthWrite:false}),pieceCapacity)
 shadows.frustumCulled=false;shadows.count=0;drum.add(shadows)
 const pose=new T.Object3D(),shade=new T.Object3D()
 shade.rotation.x=-Math.PI/2
 function upload({pose:buffer,sizes}){
  let index=0,shadeIndex=0
  for(const [m,inst] of balls.entries()){
   inst.count=sizes[m]
   for(let i=0;i<inst.count;i++){
    pose.position.fromArray(buffer,index)
    pose.quaternion.fromArray(buffer,index+3)
    index+=7
    pose.updateMatrix()
    inst.setMatrixAt(i,pose.matrix)
    if(pose.position.y<.49){
     shade.position.copy(pose.position);shade.position.y=.012
     const size=Math.max(.035,.54-.9*pose.position.y)
     shade.scale.set(size,size,1)
     shade.updateMatrix()
     shadows.setMatrixAt(shadeIndex++,shade.matrix)
    }
   }
   inst.instanceMatrix.needsUpdate=true
  }
  shadows.count=shadeIndex
  shadows.instanceMatrix.needsUpdate=true
 }

 // Each worker response releases the next step. Slow devices skip draws,
 // without building up a queue of obsolete simulation frames.
 const worker=new Worker(new URL('./orbit-worker.js',import.meta.url))
 let ready=false,pending=false,active=false,disposed=false
 let version=0,rebuild=false,pour=false,counts
 let acc=0
 const failed=()=>{if(!disposed)failOrbit()}
 worker.onerror=failed
 worker.onmessage=({data})=>{
  if(disposed)return
  if(data.error)return failed()
  if(data.ready){ready=true;draw();return}
  pending=false
  if(data.version!==version)return
  upload(data)
  active=data.busy||data.sizes.some((n,m)=>n!==counts[m])
  draw()
 }

 function set(next,reset,animate){
  counts=next
  active=true
  if(reset){
   version++
   acc=0
   rebuild=true
   pour=animate
  }
 }
 function frame(dt,angle,locationsNow,moving){
  if(active)acc=Math.min(.1,acc+dt)
  if(rebuild&&pending)return false
  if(!pending&&(rebuild||active&&acc>=1/90)){
   worker.postMessage({counts,pieceSize,ports:locationsNow,dt:acc,angle,rebuild,pour:pour&&moving,version})
   const waitForPose=rebuild
   pending=true;rebuild=false;pour=false;acc=0
   if(waitForPose)return false
  }
  return true
 }
 function dispose(){
  disposed=true
  worker.terminate()
  shadeTex.dispose()
 }
 return {set,frame,dispose,get ready(){return ready}}
}
