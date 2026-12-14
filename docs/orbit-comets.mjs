import * as T from './vendor/three-r180/three.module.min.js'
import {providers} from './orbit-plan.mjs'
import {releaseSteps,step} from './sand-bed.mjs?v=flyby1'

// A single instanced point cloud. The head carries the token balance;
// its luminous wake just samples earlier positions on the same two arcs.
export function createComets(drum,pixelScale){
 const geometry=new T.InstancedBufferGeometry()
 const points=[],styles=[]
 function point(lag,x,y,z,size,opacity,core=0){
  points.push(lag,x,y)
  styles.push(z,size,opacity,core)
 }
 let seed=749
 const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
 // A white nucleus, a colored coma, and a hairline inside a spray of dust.
 point(0,0,0,0,1.03,.21)
 for(let i=0;i<22;i++){
  const t=i/22
  point(.060*t,0,0,0,.29-.17*t,.31*(1-t))
  point(.047*t,0,0,0,.132-.109*t,.80-.65*t,.72)
 }
 for(let i=1;i<360;i++){
  const t=i/360
  point(t,0,0,0,.052-.023*t,.57-.37*t)
 }
 for(let i=0;i<1540;i++){
  const t=rand()**1.45
  const r=(.025+.22*t)*rand()**1.42
  const a=rand()*Math.PI*2
  point(t,r*Math.cos(a),r*Math.sin(a),(rand()-.5)*r,.015+rand()**3*.048,.29+.64*rand())
 }
 geometry.setAttribute('position',new T.Float32BufferAttribute(points,3))
 geometry.setAttribute('style',new T.Float32BufferAttribute(styles,4))
 const attrs=['start','bendIn','nearPass','bendOut','entry','tip','finish','pigment'].map(name=>{
  // A head accepts at least .41 s of usage; its full lifetime is under 2.4 s.
  const attr=new T.InstancedBufferAttribute(new Float32Array(4*7*providers.length),4)
  geometry.setAttribute(name,attr.setUsage(T.DynamicDrawUsage))
  return attr
 })
 const material=new T.ShaderMaterial({
  uniforms:{pixelScale},transparent:true,blending:T.AdditiveBlending,depthWrite:false,
  vertexShader:`
   attribute vec4 style,start,bendIn,nearPass,bendOut,entry,tip,finish,pigment;
   uniform float pixelScale;
   varying vec4 tint;
   vec3 cubic(vec3 a,vec3 b,vec3 c,vec3 d,float t){
    float u=1.-t;
    return u*u*u*a+3.*u*u*t*b+3.*u*t*t*c+t*t*t*d;
   }
   void main(){
    float age=start.w, passTime=nearPass.w, duration=finish.w;
    float strength=pigment.w, fade=bendIn.w;
    float lag=position.x;
    float time=min(age,duration)-lag*(1.01+.42*strength)*fade;
    if(time<0.){gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=1.;tint=vec4(0.);return;}
    vec3 center=time<passTime
     ?cubic(start.xyz,bendIn.xyz,entry.xyz,nearPass.xyz,time/passTime)
     :cubic(nearPass.xyz,bendOut.xyz,tip.xyz,finish.xyz,(time-passTime)/(duration-passTime));
    float transfer=smoothstep(passTime-.11,passTime+.11,time);
    vec3 hue=mix(vec3(.83,.91,1.),pow(pigment.rgb,vec3(1.26)),transfer);
    float density=mix(.70,1.,transfer)*(.89+.44*strength);
    vec3 jitter=vec3(position.yz,style.x)*density;
    gl_Position=projectionMatrix*modelViewMatrix*vec4(center+jitter,1.);
    float size=style.y*max(36.,pixelScale)*density;
    gl_PointSize=max(1.25,size);
    float alpha=style.z*fade*(1.-smoothstep(.15,1.,lag))*smoothstep(0.,.10,age);
    alpha*=mix(.63,1.,transfer)*min(1.,size*.85+.32);
    tint=vec4(mix(hue,vec3(1.),style.w),alpha);
   }`,
  fragmentShader:`
   varying vec4 tint;
   void main(){
    vec2 uv=gl_PointCoord*2.-1.;
    float f=max(0.,1.-dot(uv,uv));
    gl_FragColor=vec4(tint.rgb,tint.a*f*f);
   }`
 })
 const swarm=new T.Points(geometry,material)
 swarm.frustumCulled=false
 swarm.renderOrder=2
 drum.add(swarm)
 const pulse=providers.map(()=>0)
 function sync(sim){
  let n=0
  pulse.fill(0)
  for(const [m,flights] of sim.flights.entries()){
   const [r,g,b]=providers[m].sand
   for(const f of flights){
    const {age,pass,duration,approach:a,depart:d}=f
    const fade=Math.min(1,(duration-age)/(step*releaseSteps)+1)
    const strength=Math.min(1,(f.weight*190/sim.capacity)**.27)
    const peak=Math.exp(-(((age-pass)/.17)**2))
    pulse[m]=Math.max(pulse[m],peak)
    attrs[0].setXYZW(n,...a[0],age)
    attrs[1].setXYZW(n,...a[1],fade)
    attrs[2].setXYZW(n,...a[3],pass)
    attrs[3].setXYZW(n,...d[1],0)
    attrs[4].setXYZW(n,...a[2],0)
    attrs[5].setXYZW(n,...d[2],0)
    attrs[6].setXYZW(n,...d[3],duration)
    attrs[7].setXYZW(n,r/255,g/255,b/255,strength)
    n++
   }
  }
  swarm.visible=n>0
  geometry.instanceCount=n
  if(n)for(const attr of attrs)attr.needsUpdate=true
 }
 return {sync,pulse}
}
