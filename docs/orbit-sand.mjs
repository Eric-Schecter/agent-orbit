import * as T from './vendor/three-r180/three.module.min.js'
import {createBelt} from './asteroid-belt.mjs?v=flyby1'
import {createComets} from './orbit-comets.mjs?v=flyby1'
import {providers} from './orbit-plan.mjs'
import {SandBed,side,diskHeight} from './sand-bed.mjs?v=flyby1'

// The light follows the same curved sheet as the particles. It has no
// token weight. Spiral filaments fade into space away from the throat.
function accretionDisk(drum){
 const geometry=new T.PlaneGeometry(7.8,7.8,140,140)
 const pos=geometry.getAttribute('position')
 for(let i=0;i<pos.count;i++){
  const x=pos.getX(i),z=-pos.getY(i)
  pos.setXYZ(i,x,diskHeight(x,z),z)
 }
 const uniforms={seconds:{value:0},energy:{value:0}}
 const material=new T.ShaderMaterial({
  uniforms,side:T.DoubleSide,transparent:true,depthWrite:false,blending:T.AdditiveBlending,
  vertexShader:`
   varying vec2 p;
   void main(){
    p=position.xz;
    gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
   }`,
  fragmentShader:`
   varying vec2 p;
   uniform float seconds,energy;
   float strand(float x,float width){
    float d=abs(sin(x));
    return 1.-smoothstep(0.,width+min(.65,fwidth(d)),d);
   }
   void main(){
    float r=length(p);
    if(r>3.88||r<.12)discard;
    float a=atan(p.y,p.x);
    float spin=a-seconds*.72;
    float twist=spin+3.9*log(r+.26);
    float arm=.5+.5*cos(3.*twist+sin(5.*spin+6.*r)*.36);
    float wave=r+.085*sin(3.*twist)+.026*sin(5.*spin+4.*r);
    float detail=sin(71.*wave+4.*spin)*sin(33.*wave+2.*spin);
    float veil=pow(arm,2.)*(.52+.27*sin(23.*wave)+.21*detail);
    float light=strand(wave*10.+2.*spin,.077)*(.5+.5*sin(3.*spin+wave*6.));
    light+=.50*strand(wave*24.+4.*spin+.49*detail,.075)*arm;
    float inner=exp(-abs(r-.39)*7.);
    float edge=1.-smoothstep(1.38,3.85,r);
    vec3 cool=mix(vec3(.34,.34,.95),vec3(.18,.76,1.),.5+.5*cos(2.*twist+wave*2.));
    vec3 color=cool*(.075+.41*veil+.44*light+.13*arm)*edge;
    color+=vec3(.63,.88,1.)*inner*(.57+.32*arm+.24*detail);
    color+=vec3(.90,.97,1.)*exp(-abs(r-.305)*38.);
    // A transparent canvas needs the alpha of the light itself, including
    // at the outer fade where none of the page background should be hidden.
    float peak=max(.001,max(max(color.r,color.g),color.b));
    gl_FragColor=vec4(color/peak,clamp(peak*(.55+.45*energy)*smoothstep(.14,.27,r),0.,1.));
   }`
 })
 const field=new T.Mesh(geometry,material)
 field.renderOrder=-1
 field.visible=false
 drum.add(field)
 return {field,uniforms}
}

// A stationary relief map adds finer ridges than the simulation grid. Warp
// the radial channels at several scales, once, so they stay put on pause,
// camera moves and seeks. Empty cells never acquire any relief or pigment.
function reliefMap(){
 const n=448,data=new Uint8Array(n*n*2)
 let seed=196
 const grid=Float32Array.from({length:65536},()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2147483648)-1)
 function noise(x,z){
  let i=Math.floor(x),j=Math.floor(z),u=x-i,v=z-j
  u=u*u*(3-2*u);v=v*v*(3-2*v)
  const k=i+j*256
  return (1-v)*((1-u)*grid[k&65535]+u*grid[k+1&65535])+
   v*((1-u)*grid[k+256&65535]+u*grid[k+257&65535])
 }
 for(let j=0,k=0;j<n;j++)for(let i=0;i<n;i++){
  const x=((i+.5)/n-.5)*18,z=((j+.5)/n-.5)*18
  const r=Math.sqrt(x*x+z*z+.08)
  const a=Math.atan2(z,x)+.16*noise(x*.8,z*.8)+.05*noise(x*2.2,z*2.2)+.012*noise(x*8,z*8)
  const u=Math.cos(a)*(5+.66*r),v=Math.sin(a)*(5+.66*r)
  const ridge=1-Math.abs(noise(u+r*.42,v))
  const spur=1-Math.abs(noise(u*2.3,v*2.3+r*.81))
  const grit=noise(x*6,z*6)*.5+.5
  data[k++]=255*(.52*ridge**2+.22*spur**2+.16*(.5+.5*noise(x*1.4,z*1.4))+.10*grit)
  data[k++]=255*(.65*ridge**10+.35*spur**9)
 }
 const map=new T.DataTexture(data,n,n,T.RGFormat)
 map.minFilter=map.magFilter=T.LinearFilter
 map.needsUpdate=true
 return map
}

const bedGLSL=`
 uniform sampler2D bed,relief;
 uniform float cell,impact;
 uniform vec3 flash;
 const float side=${side.toFixed(1)};
 vec4 sampleBed(vec2 p){return texture2D(bed,.5+p/(cell*side));}
 vec2 ridge(vec2 p){return texture2D(relief,.5+p/18.).rg;}
 float hash(vec3 p){
  p=fract(p*vec3(.1031,.103,.0973));
  p+=dot(p,p.yxz+33.33);
  return fract((p.x+p.y)*p.z);
 }
 // Project heights, airborne particles and rolling grains onto the same
 // curved patch, leaving the physical volume and per-provider totals intact.
 float shape(vec2 p,float h){
  float r2=dot(p,p);
  float detail=(ridge(p).x-.41)*.74*smoothstep(.012,.52,h)*smoothstep(.03,1.9,r2);
  return detail-.019*r2;
 }
 float ground(vec2 p){
  float h=sampleBed(p).a;
  return h+shape(p,h);
 }
 vec3 dye(vec3 c){
  float peak=max(max(c.r,c.g),c.b);
  return pow(max(c/max(.001,peak),vec3(0.)),vec3(1.27));
 }
`
const surfaceVertex=bedGLSL+`
 varying vec3 local,normalView;
 varying float height;
 void main(){
  vec2 p=position.xy*cell*(side-1.);
  height=sampleBed(p).a;
  vec2 d=vec2(.066,0.);
  vec3 normalLocal=vec3(ground(p-d.xy)-ground(p+d.xy),2.*d.x,ground(p-d.yx)-ground(p+d.yx));
  normalView=normalMatrix*normalLocal;
  local=vec3(p.x,height+shape(p,height),p.y);
  gl_Position=projectionMatrix*modelViewMatrix*vec4(local,1.);
 }
`
const surfaceFragment=bedGLSL+`
 varying vec3 local,normalView;
 varying float height;
 void main(){
  if(height<.0001)discard;
  vec2 p=local.xz;
  float grit=hash(floor(local*90.));
  float silt=hash(floor(local*174.));
  float edge=smoothstep(0.,.39,height);
  if(edge<.001+.11*grit*grit)discard;
  vec3 n=normalize(normalView);
  vec2 reliefValue=ridge(p);
  float crest=reliefValue.y;
  float key=max(0.,dot(n,normalize(vec3(-.77,.31,-.56))));
  float rim=pow(1.-abs(n.z),4.);
  float strata=sin(local.y*36.+sin(p.y*6.)*2.+sin(p.x*3.)*2.);
  float sun=.032+.47*key*key+.41*rim+.11*reliefValue.x;
  float fleck=.39+.62*grit+.32*silt+.10*strata;
  vec3 paint=dye(sampleBed(p).rgb);
  float hotspot=exp(-dot(p,p)*2.);
  float vein=pow(crest,2.)*(1.25+key+rim);
  vec3 color=paint*(sun+vein)*fleck;
  color+=paint*paint*(.07+crest)*(.8*key+rim);
  color+=vec3(.53,.81,1.)*pow(grit,18.)*(.035+sun*.5+vein*.47);
  color+=flash*impact*hotspot*(.52+grit);
  gl_FragColor=vec4(mix(vec3(.015,.035,.067),color,.18+.82*edge),1.);
 }
`

const surfaceGrains=bedGLSL+`
 uniform float pixelScale;
 varying vec4 tint;
 void main(){
  vec2 xz=(position.xy-.5)*18.;
  vec4 w=sampleBed(xz);
  float salt=hash(position);
  vec3 p=vec3(xz.x,w.a+shape(xz,w.a)+.009+.033*salt,xz.y);
  float crest=ridge(xz).y;
  float scatter=smoothstep(.0001,.23,w.a);
  float energy=.17+.77*crest+.68*pow(salt,5.);
  tint=vec4(dye(w.rgb)*energy+vec3(.8,.93,1.)*pow(salt,31.)*.6,.29+.64*scatter);
  gl_PointSize=clamp(pixelScale*(.010+.022*position.z),1.,4.);
  gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
  if(w.a<.0001||salt>scatter+.06)gl_Position=vec4(2.,2.,2.,1.);
 }
`
const dotFragment=`
 varying vec4 tint;
 void main(){
  vec2 q=gl_PointCoord*2.-1.;
  float rr=dot(q,q);
  if(rr>1.)discard;
  gl_FragColor=vec4(tint.rgb,tint.a*(1.-smoothstep(.26,1.,rr)));
 }
`
const pourVertex=bedGLSL+`
 uniform float pixelScale;
 uniform vec3 paint;
 attribute float salt;
 varying vec4 tint;
 void main(){
  vec3 p=position;
  float h=sampleBed(p.xz).a;
  float alt=max(0.,p.y-h);
  p.y+=shape(p.xz,h)*(1.-smoothstep(.04,1.15,alt));
  float heat=impact*exp(-dot(p.xz,p.xz)*2.1-alt*2.9);
  vec3 col=dye(paint)*(.52+.89*salt)+vec3(.025,.05,.07)+.50*pow(salt,10.)+flash*heat*.73;
  tint=vec4(col,.75+.25*salt);
  gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
  gl_PointSize=clamp(pixelScale*(.013+.022*salt+.014*pow(salt,16.)+.008*heat),1.28,5.);
 }
`

export function createSand(drum,rand,glow){
 const sim=new SandBed()
 const disk=accretionDisk(drum)
 // Half floats allow filtered sampling of tiny changes without 8-bit steps.
 const pixels=new Uint16Array(sim.field.length)
 const bed=new T.DataTexture(pixels,side,side,T.RGBAFormat,T.HalfFloatType)
 bed.minFilter=bed.magFilter=T.LinearFilter
 const relief=reliefMap()
 const flash=new T.Vector3()
 const uniforms={bed:{value:bed},relief:{value:relief},cell:{value:0},
  impact:{value:0},flash:{value:flash},pixelScale:{value:60}}
 const belt=createBelt(drum)
 const comets=createComets(drum,uniforms.pixelScale)
 const flare=glow(drum,0xffffff,3.3,0,0)
 flare.renderOrder=2
 const surface=new T.Mesh(new T.PlaneGeometry(1,1,3*(side-1),3*(side-1)),new T.ShaderMaterial({
  uniforms,side:T.DoubleSide,vertexShader:surfaceVertex,fragmentShader:surfaceFragment
 }))
 surface.frustumCulled=false
 drum.add(surface)

 function points(parent,shader,extra={}){
  const g=new T.BufferGeometry()
  const obj=new T.Points(g,new T.ShaderMaterial({uniforms:{...uniforms,...extra},
   vertexShader:shader,fragmentShader:dotFragment,transparent:true,depthWrite:false}))
  obj.frustumCulled=false
  obj.renderOrder=1
  parent.add(obj)
  return obj
 }
 points(drum,surfaceGrains).geometry.setAttribute('position',new T.BufferAttribute(Float32Array.from({length:201000*3},rand),3))
 const streams=providers.map(({sand})=>points(drum,pourVertex,{paint:{value:new T.Vector3(...sand).divideScalar(255)}}))
 function sync(){
  comets.sync(sim)
  for(let i=0;i<pixels.length;i++)pixels[i]=T.DataUtils.toHalfFloat(sim.field[i])
  bed.needsUpdate=true
  uniforms.cell.value=sim.cell
  // Light responds to grains reaching the surface, not the event clock.
  flash.set(0,0,0)
  let weight=0
  for(const [m,amt] of sim.impacts.entries()){
   const [r,g,b]=providers[m].sand
   flash.x+=r*amt;flash.y+=g*amt;flash.z+=b*amt
   weight+=amt
  }
  if(weight)flash.multiplyScalar(.79/(255*weight)).addScalar(.21)
  const energy=Math.min(1,Math.sqrt(280*weight))
  uniforms.impact.value=energy
  flare.material.color.setRGB(flash.x,flash.y,flash.z)
  flare.material.opacity=.86*energy
  flare.position.y=sim.ground(0,0)+.18
  let circulating=0
  for(const [m,obj] of streams.entries()){
   const list=sim.grains[m]
   obj.visible=list.length>0
   if(!obj.visible)continue
   let positions=obj.geometry.getAttribute('position')
   if(!positions||positions.count<list.length){
    const n=T.MathUtils.ceilPowerOfTwo(Math.max(512,list.length))
    obj.geometry.dispose()
    obj.geometry=new T.BufferGeometry()
    positions=new T.BufferAttribute(new Float32Array(3*n),3).setUsage(T.DynamicDrawUsage)
    obj.geometry.setAttribute('position',positions)
    obj.geometry.setAttribute('salt',new T.BufferAttribute(new Float32Array(n),1).setUsage(T.DynamicDrawUsage))
   }
   const salts=obj.geometry.getAttribute('salt')
   for(let i=0;i<list.length;i++){
    const g=list[i]
    if(g.age<=g.drain)circulating+=g.weight
    positions.setXYZ(i,g.x,g.y,g.z)
    salts.setX(i,g.salt)
   }
   obj.geometry.setDrawRange(0,list.length)
   for(const attr of [positions,salts]){
    attr.clearUpdateRanges()
    attr.addUpdateRange(0,attr.itemSize*list.length)
    attr.needsUpdate=true
   }
  }
  disk.field.visible=sim.targets.some(n=>n>0)
  disk.uniforms.energy.value=Math.min(1,Math.sqrt(450*circulating/sim.capacity))
 }
 let dirty=false
 function set(values,capacity,rebuild,pour,earlier,ports){
  if(earlier){
   // Split out recent usage before reconstructing the mound. Its grains
   // are already falling at the new playhead and are counted only once.
   sim.reset(values.map((n,m)=>Math.min(n,earlier[m])),capacity,false)
   sim.update(values,capacity)
   sim.advance(.55,ports)
  }else if(rebuild)sim.reset(values,capacity,pour)
  else sim.update(values,capacity)
  dirty=true
 }
 function frame(dt,ports,scale,seconds){
  belt.frame(seconds,scale)
  const changed=sim.advance(dt,ports)||dirty
  if(changed)sync()
  if(dt>0&&disk.field.visible)disk.uniforms.seconds.value+=dt
  dirty=false
  uniforms.pixelScale.value=scale
  return changed
 }
 return {set,frame,pulse:comets.pulse,dispose(){bed.dispose();relief.dispose()}}
}
