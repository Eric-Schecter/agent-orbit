import * as T from './vendor/three-r180/three.module.min.js'
import {belt} from './provider-orbit.mjs?v=flyby1'

const {rx,rz,height,tiltX,tiltZ}=belt
const orbit=`
 uniform float seconds,pixelScale;
 varying float visibility;
 vec3 orbit(vec3 track){
  // Slightly faster inner orbits shear the pockets of dust over time.
  float a=track.x+seconds*(.043-.007*track.y);
  float c=cos(a),s=sin(a);
  vec3 p=vec3(${rx.toFixed(1)}*c,${height}+${tiltX}*c+${tiltZ}*s,${rz}*s);
  // The near arc recedes behind the main action in the default camera.
  visibility=(.46+.54*c*c*c*c)*(1.-smoothstep(.07,.76,s));
  return p+vec3(c*track.y,track.z,s*track.y);
 }
`

export function createBelt(drum){
 const uniforms={seconds:{value:0},pixelScale:{value:60}}
 let seed=8391
 const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296)
 function scatter(geometry,count,rocks){
  const tracks=new Float32Array(count*3),sizes=new Float32Array(count)
  for(let i=0;i<count;i++){
   const a=2*Math.PI*rand()
   const spread=.42+.21*Math.cos(11*a)+.61*rand()
   tracks[3*i]=a
   tracks[3*i+1]=(rand()-rand())*.88*spread
   tracks[3*i+2]=(rand()-rand())*.29*spread
   sizes[i]=rand()
  }
  const Attr=rocks?T.InstancedBufferAttribute:T.BufferAttribute
  geometry.setAttribute(rocks?'track':'position',new Attr(tracks,3))
  geometry.setAttribute('grain',new Attr(sizes,1))
 }

 const dust=new T.BufferGeometry()
 scatter(dust,6800,false)
 const specks=new T.Points(dust,new T.ShaderMaterial({
  uniforms,transparent:true,depthWrite:false,
  vertexShader:orbit+`
   attribute float grain;
   void main(){
    gl_Position=projectionMatrix*modelViewMatrix*vec4(orbit(position),1.);
    float size=pixelScale*(.008+.011*grain+.018*pow(grain,8.));
    gl_PointSize=clamp(size,1.,4.);
    visibility*=(.29+.72*grain)*min(1.,size);
   }`,
  fragmentShader:`
   varying float visibility;
   void main(){
    vec2 q=gl_PointCoord*2.-1.;
    float opacity=visibility*(1.-smoothstep(.1,1.,dot(q,q)));
    gl_FragColor=vec4(.67,.81,.98,opacity);
   }`
 }))

 // One instanced draw for all facets. Keep each asteroid's proportions
 // independent of the aspect-ratio stretch applied to the entire orbit.
 const rocks=new T.InstancedBufferGeometry()
 rocks.setAttribute('position',new T.IcosahedronGeometry(1,1).getAttribute('position'))
 rocks.instanceCount=312
 scatter(rocks,rocks.instanceCount,true)
 const debris=new T.Mesh(rocks,new T.ShaderMaterial({
  uniforms,transparent:true,depthWrite:false,
  vertexShader:orbit+`
   attribute vec3 track;
   attribute float grain;
   varying vec3 eye;
   mat2 turn(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
   void main(){
    float seed=track.x*27.;
    vec3 p=position;
    p*=.92+.15*sin(seed+6.2*p.x+3.1*p.z)*cos(7.6*p.y+seed)+.075*sin(13.*p.z+seed);
    p.xy*=vec2(1.18,.83+.19*cos(seed));
    p.xz=turn(seed+seconds*.14)*p.xz;
    p.xy=turn(seed*.56+seconds*(.22-.38*grain))*p.xy;
    p*=.025+.123*pow(grain,5.);
    p.xz/=length(modelViewMatrix[0].xyz);
    eye=(modelViewMatrix*vec4(orbit(track)+p,1.)).xyz;
    gl_Position=projectionMatrix*vec4(eye,1.);
   }`,
  fragmentShader:`
   varying float visibility;
   varying vec3 eye;
   void main(){
    vec3 n=normalize(cross(dFdx(eye),dFdy(eye)));
    float sun=max(0.,dot(n,normalize(vec3(-.4,.85,-.47))));
    float rim=pow(1.-abs(n.z),3.);
    vec3 color=vec3(.042,.068,.108)+vec3(.65,.80,1.)*(.19*sun+.75*sun*sun+.25*rim);
    color+=vec3(.83,.9,1.)*pow(sun,6.);
    gl_FragColor=vec4(color,visibility);
   }`
 }))
 for(const obj of [specks,debris]){
  obj.frustumCulled=false
  obj.renderOrder=-2
  drum.add(obj)
 }
 return {frame(seconds,pixelScale){
  uniforms.seconds.value=seconds
  uniforms.pixelScale.value=pixelScale
 }}
}
