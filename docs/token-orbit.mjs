import * as T from './vendor/three-r180/three.module.min.js'
import {planOrbit,orbitUsage,providers} from './orbit-plan.mjs'
import {orbitPoint,orbitRadius,orbitHeight,orbitDepth,orbitTilt,outletOffset,PlanetLayout} from './provider-orbit.mjs?v=arrival1'

const $=id=>document.getElementById(id)
const TAU=2*Math.PI
const fmt=new Intl.NumberFormat('en-US')
const compact=new Intl.NumberFormat('en-US',{notation:'compact',maximumSignificantDigits:3})
const white=new T.Color(0xffffff)

// A grazing highlight and a thin rim keep the source planets readable even
// when the camera turns and the lit face is nearly edge-on.
function planetSurface(color){
 return new T.ShaderMaterial({
  uniforms:{pigment:{value:new T.Color(color).convertLinearToSRGB()},pulse:{value:0},birth:{value:0}},
  vertexShader:`
   varying vec3 viewNormal,local;
   void main(){
    viewNormal=normalMatrix*normal;
    local=position;
    gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
   }`,
  fragmentShader:`
   varying vec3 viewNormal,local;
   uniform vec3 pigment;
   uniform float pulse,birth;
   void main(){
    vec3 n=normalize(viewNormal);
    float light=max(0.,dot(n,normalize(vec3(-.62,.75,.06))));
    float rim=pow(1.-max(0.,n.z),2.4);
    float salt=fract(sin(dot(floor(local*147.),vec3(4.6,61.2,1.39)))*2585.3);
    vec3 col=pigment*(.09+1.25*light*(.8+.38*salt)+rim+(.18*pulse));
    col+=vec3(.75,.91,1.)*(.6*pow(light,8.)+.52*rim);
    gl_FragColor=vec4(mix(col,pigment+vec3(.72),birth),1.);
   }`
 })
}

export function createOrbit({modelUsage,failOrbit,createSand,createPieces}){
 const host=$('orbitScene'),status=$('orbitStatus')
 const reduced=matchMedia('(prefers-reduced-motion: reduce)')
 function label(id,cls){
  const div=document.createElement('div')
  if(id)div.id=id
  div.className=cls
  div.append(document.createElement('strong'),document.createElement(cls?'output':'small'))
  host.append(div)
  return div
 }
 const sum=label('orbitSum','')
 const unitText=sum.lastChild,unattributed=document.createElement('span')
 sum.append(unattributed)
 const labels=providers.map(({color})=>{
  const el=label('','port')
  el.style.color=new T.Color(color).lerp(white,.14).getStyle()
  el.hidden=true
  return el
 })
 const scene=new T.Scene(),camera=new T.OrthographicCamera(-6,6,4,-4,.1,100)
 const gpu=new T.WebGLRenderer({alpha:true,antialias:true,powerPreference:'high-performance'})
 gpu.setPixelRatio(Math.min(1.75,devicePixelRatio));gpu.shadowMap.enabled=Boolean(createPieces)
 gpu.shadowMap.type=T.PCFSoftShadowMap
 host.append(gpu.domElement)
 const hemi=new T.HemisphereLight(0xe6f1ff,0x7289be,1.05)
 scene.add(hemi)
 function dir(x,y,z,color,intensity){
  const l=new T.DirectionalLight(color,intensity)
  l.position.set(x,y,z);scene.add(l);return l
 }
 const key=dir(-3.5,9,4,0xfff8ea,2.05)
 key.castShadow=Boolean(createPieces)
 key.shadow.mapSize.set(1024,1024)
 Object.assign(key.shadow.camera,{left:-5.8,right:5.8,bottom:-5.8,top:5.8,near:.3,far:22})
 key.shadow.camera.updateProjectionMatrix()
 key.shadow.normalBias=.008;key.shadow.bias=-.00022
 dir(3,3.8,-7,0x98d5ff,2.5)
 dir(5,2,3,0xffd1b0,.55)
 const basic=(color,opacity=1)=>new T.MeshBasicMaterial({color,opacity,transparent:opacity<1,depthWrite:opacity===1,side:T.DoubleSide})
 const solid=(color,shininess=50,specular=0x55667a)=>new T.MeshPhongMaterial({color,shininess,specular,side:T.DoubleSide})
 function mesh(parent,geo,mat,y=0){
  const m=new T.Mesh(geo,mat);m.position.y=y;parent.add(m);return m
 }
 function ring(parent,r,t,y,color,opacity=1,start=0,arc=TAU){
  const m=mesh(parent,new T.RingGeometry(r-t/2,r+t/2,180,1,start,arc),basic(color,opacity),y)
  m.rotation.x=-Math.PI/2;return m
 }
 function tube(parent,r,t,y,color,opacity=1){
  const m=mesh(parent,new T.TorusGeometry(r,t,7,180),basic(color,opacity),y)
  m.rotation.x=Math.PI/2;return m
 }
 function sleeve(parent,r,y,depth,mat){
  return mesh(parent,new T.CylinderGeometry(r,r,depth,128,1,true),mat,y)
 }
 function radialTexture(power){
  const can=document.createElement('canvas');can.width=can.height=128
  const g=can.getContext('2d'),gr=g.createRadialGradient(64,64,0,64,64,64)
  for(let i=0;i<=16;i++)gr.addColorStop(i/16,'rgba(255,255,255,'+Math.pow(1-i/16,power)+')')
  g.fillStyle=gr;g.fillRect(0,0,128,128)
  return new T.CanvasTexture(can)
 }
 const glowTex=radialTexture(2.5)
 function glow(parent,col,size,y,opacity){
  const sprite=new T.Sprite(new T.SpriteMaterial({map:glowTex,color:col,opacity,transparent:true,blending:T.AdditiveBlending,depthWrite:false}))
  sprite.scale.set(size,size,1);sprite.position.y=y;parent.add(sprite);return sprite
 }
 let seed=3188
 const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296)
 const dust=[]
 for(let i=0;i<2300;i++){
  const r=8+rand()*16,a=rand()*TAU
  dust.push(r*Math.cos(a),(rand()-.5)*25,r*Math.sin(a))
 }
 const space=new T.BufferGeometry()
 space.setAttribute('position',new T.Float32BufferAttribute(dust,3))
 scene.add(new T.Points(space,new T.PointsMaterial({size:1.45,sizeAttenuation:false,color:0xa6caff,opacity:createSand ? .19 : .43,transparent:true,depthWrite:false})))
 const drum=new T.Group();scene.add(drum)
 if(createPieces){
  const base=mesh(drum,new T.RingGeometry(2.22,4.37,160),solid(0x263d57,24,0x23304b),0)
  base.rotation.x=-Math.PI/2;base.receiveShadow=true
  for(const r of [2.25,4.34]){
   sleeve(drum,r,-.117,.235,solid(0x162c43))
   tube(drum,r,.029,-.198,0x436785)
   tube(drum,r,.018,.014,0x9cd5ed)
   tube(drum,r,.011,-.117,0x64b8d8,.6)
  }
  for(const r of [2.3,2.47,2.75,3.29,3.8,4.1,4.26])ring(drum,r,.013,.004,0x83a9c8,.35)
  for(const [r,t] of [[4.6,.008],[4.82,.009],[2.03,.01],[1.85,.007]])ring(drum,r,t,0,0x74a8ce,.37)
  const dashverts=[]
  function tick(a,r,l,y){
   for(const s of [r,r+l])dashverts.push(s*Math.cos(a),y,s*Math.sin(a))
  }
  for(let i=0;i<180;i++){
   tick(TAU*i/180,4.47,i%15===0?.26:i%5===0?.14:.058,0)
   if(i%3===0)tick(TAU*i/180,2.31,1.94,.008)
   if(i%2===0)tick(TAU*i/180,2.06,.073,0)
  }
  const tickGeo=new T.BufferGeometry()
  tickGeo.setAttribute('position',new T.Float32BufferAttribute(dashverts,3))
  drum.add(new T.LineSegments(tickGeo,new T.LineBasicMaterial({color:0x82bcdf,transparent:true,opacity:.33})))
  for(const r of [2.28,4.30]){
   const glass=sleeve(drum,r,.82,1.64,new T.ShaderMaterial({
    vertexShader:'varying vec3 N;varying float v;void main(){N=normalize(normalMatrix*normal);v=uv.y;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:'varying vec3 N;varying float v;void main(){float f=pow(1.-abs(N.z),4.);float edge=pow(abs(v*2.-1.),14.);gl_FragColor=vec4(.45,.78,1.,.025+.23*f+.07*edge);}',
    transparent:true,side:T.DoubleSide,depthWrite:false}))
   glass.renderOrder=2
   tube(drum,r,.009,1.645,0xaadaff,.34)
  }
  for(let i=0;i<3;i++){
   const a=i*TAU/3
   ring(drum,4.42,.034,-.115,0x79e3ff,.92,a,.53)
   ring(drum,4.47,.014,-.115,0x62b8fc,.54,a+.55,.15)
  }
  const core=mesh(scene,new T.CylinderGeometry(1.8,1.71,.27,128),solid(0x0a1b30),-.082)
  core.material.specular.set(0x000000)
  tube(scene,1.8,.014,.06,0x4885a9)
  ring(drum,1.72,.03,.067,0x5bcbff,.84,.15,1.16)
  ring(drum,1.72,.03,.067,0xf5af6c,.84,3.32,.75)
  ring(drum,1.69,.009,.075,0xa1c9ff,.38)
 }
 const dispensers=[]
 for(const [m,{color,accents}] of providers.entries()){
  const d=new T.Group()
  d.visible=false
  const highlight=new T.Color(color).lerp(white,.73)
  scene.add(d)
  if(createPieces){
   mesh(d,new T.CylinderGeometry(.62,.565,.135,64),solid(0x142639,60,0x6788a3))
   tube(d,.595,.02,.064,color);tube(d,.54,.016,-.072,highlight)
   ring(d,.49,.099,.075,color,.51)
   mesh(d,new T.CylinderGeometry(.42,.53,.093,64),solid(0x102639),.106)
  }
  const radius=createSand ? .36 : .338,cy=createSand ? outletOffset : .44
  const surface=createSand?planetSurface(color):new T.MeshPhongMaterial({color,specular:0xffffff,shininess:22,emissive:color,emissiveIntensity:.14})
  const planet=mesh(d,new T.SphereGeometry(radius,48,32),surface,cy)
  const halo=glow(d,color,2.3,cy,.78)
  const axis=new T.Group()
  axis.position.y=cy
  axis.rotation.z=createSand ? (m===1 ? .09 : .31) : (m ? -.26 : .26)
  axis.rotation.x=.13
  d.add(axis)
  tube(axis,createSand ? .53 : .49,createSand ? .013 : .011,0,highlight,.97)
  if(accents&&createPieces){
   const arc=TAU/accents.length
   for(const [i,tint] of accents.entries()){
    const segment=new T.TorusGeometry(.55,.021,8,48,arc-.04).rotateZ(i*arc+.38)
    mesh(axis,segment,basic(tint)).rotation.x=Math.PI/2
   }
  }else if(createSand){
   tube(axis,.6,.008,0,color,.94)
   ring(axis,.54,.078,0,color,.43)
  }else tube(axis,.55,.006,0,color,.87)
  const moon=mesh(axis,new T.SphereGeometry(.046,12,10),basic(highlight))
  const port=glow(d,color,1.95,createSand?cy:-.07,.62)
  const lamp=new T.PointLight(color,2.1,2.9);lamp.position.y=-.45;d.add(lamp)
  dispensers.push({d,axis,moon,planet,port,halo,lamp,pulse:0,arrival:{},caption:new T.Vector2()})
 }
 const beam=new T.Line(new T.BufferGeometry(),new T.LineBasicMaterial({color:0x87b4dc,transparent:true,opacity:createSand ? .14:.32}))
 beam.visible=false
 scene.add(beam)
 const initialPitch=createSand ? .18 : .46
 let width,height,azimuth=0,elevation=initialPitch,zoom=1
 let active=[],compactLabels=false,docked=false,elapsed=0
 const layout=new PlanetLayout()
 const locationsNow=providers.map(()=>[0,2.55,-3.15])
 const origin=[0,0,0]
 function sourceAt(m,offset){
  return layout.position(m,elapsed+offset,origin)
 }
 function movePlanets(){
  if(sand&&active.length)beam.scale.x=drum.scale.x*layout.radius(elapsed)/orbitRadius(active.length)
  for(const m of active){
   const {d,planet,axis,arrival}=dispensers[m]
   const lastLabel=arrival.label
   layout.entrance(m,elapsed,arrival)
   if(sand){
    d.position.fromArray(layout.position(m,elapsed,locationsNow[m])).multiply(drum.scale)
    planet.scale.setScalar(Math.max(.001,arrival.size))
    planet.material.uniforms.birth.value=(1-arrival.size)**2
    axis.scale.setScalar(Math.max(.001,arrival.rings))
   }else d.scale.setScalar(Math.max(.001,arrival.size))
   if(lastLabel!==arrival.label){
    const style=labels[m].style
    style.opacity=arrival.label
    style.translate=arrival.label<1?'0 '+(1-arrival.label)*7+'px':''
   }
  }
 }
 // Sand feeds a shared central stream. Pieces have individual drop points
 // over the rear of the rotating ring.
 function arrange(ports,animate,reset){
  const visible=ports.flatMap((port,m)=>port.label?[m]:[])
  if(visible.join()===active.join()){
   if(reset&&elapsed<layout.end){
    layout.arrange(active,elapsed,false)
    movePlanets()
    if(sand)followPlanets()
   }
   return
  }
  // When the fourth planet moves captions to the header, ease the old
  // captions up from their actual screen positions, even between arrivals.
  if(sand)for(const m of visible){
   const source=dispensers[m]
   source.anchor=animate&&active.includes(m)&&(docked||visible.length>3||source.anchor)
    ?source.caption.clone():null
  }
  layout.arrange(visible,elapsed,animate)
  active=visible
  const n=active.length,r=n>3?3.48:3.2,span=n>3?3.42:n===2?2.4:3.15
  const points=sand?[]:active.map((m,i)=>{
   const x=n===1?0:span*(2*i/(n-1)-1)
   const z=-Math.sqrt(r*r-x*x),y=4.1+z*Math.tan(.46)
   locationsNow[m]=[x,y,z]
   dispensers[m].d.position.set(x,y,z)
   return new T.Vector3(x,y,z)
  })
  beam.visible=sand?n>0:n>1
  if(beam.visible){
   beam.geometry.dispose()
   const path=sand?Array.from({length:181},(_,i)=>
    new T.Vector3().fromArray(orbitPoint(orbitRadius(n),i*TAU/180,[]))
   ):new T.CatmullRomCurve3(points).getPoints(96)
   beam.geometry=new T.BufferGeometry().setFromPoints(path)
  }
  if(!sand)movePlanets()
  frameCamera()
 }
 function numbers(usage){
  const format=compactLabels?compact:fmt
  for(const m of active){
   const {estimates,value}=usage.ports[m]
   labels[m].lastChild.textContent=(estimates.size?'≈':'')+format.format(value)
  }
  const missing=usage.unattributed
  unattributed.textContent=missing?(width<530||height<420?compact:fmt).format(missing)+' unattributed':''
  if(!sand)place(sum,0,missing ? .14 : .41,0,0)
 }
 const project=new T.Vector3()
 function place(el,x,y,z,dy){
  project.set(x,y,z).project(camera)
  el.style.left=(project.x+1)*.5*width+'px'
  el.style.top=((1-project.y)*.5*height+dy)+'px'
 }
 const screens=providers.map(()=>new T.Vector3())
 function followPlanets(){
  const scale=height/(camera.top-camera.bottom)
  if(!docked)for(const m of active){
   const p=screens[m].copy(dispensers[m].d.position)
   p.y+=outletOffset
   p.project(camera)
   p.x=(1+p.x)*width/2;p.y=(1-p.y)*height/2
  }
  for(const [i,m] of active.entries()){
   const p=screens[m]
   // As two planets pass in projection, swing the foreground caption
   // alongside its planet, clear of the rear planet and its caption.
   let shift=0
   if(!docked)for(const k of active)if(screens[k].y<p.y){
    const gap=Math.abs(screens[k].x-p.x)
    shift=Math.max(shift,dispensers[k].arrival.size*(1-T.MathUtils.smoothstep(gap,scale*.60+30,scale*.75+85)))
   }
   const side=active.length===2||p.x<width/2?1:-1
   let x=docked?width*(i+.5)/active.length:p.x+side*shift*(scale*.60+46)
   let y=docked?24:Math.max(23,p.y-(scale*.46+24)*(1-.70*shift))
   const label=dispensers[m]
   if(label.anchor){
    const t=layout.progress(elapsed)
    // Lift captions clear of the token total before sliding across it.
    x=T.MathUtils.lerp(label.anchor.x,x,docked&&label.anchor.y>35?t*t:t)
    y=T.MathUtils.lerp(label.anchor.y,y,docked?1-(1-t)**3:t)
    if(t===1)label.anchor=null
   }
   label.caption.set(x,y)
   labels[m].style.transform='translate('+x+'px,'+y+'px) translate(-50%,-50%)'
  }
 }
 function frameCamera(){
  width=host.clientWidth;height=host.clientHeight
  if(!width||!height)return
  gpu.setSize(width,height,false)
  const aspect=width/height
  const c=Math.cos(elevation),s=Math.sin(elevation)
  const stretch=sand?T.MathUtils.clamp(aspect*.59,.54,2):1
  if(sand){
   drum.scale.set(stretch,1,stretch)
   beam.scale.copy(drum.scale)
   movePlanets()
  }
  const center=sand?3.65*(1-T.MathUtils.smoothstep(elevation,.45,1.32)):
   1.52*(1-T.MathUtils.smoothstep(elevation,.52,1.35))
  const floorExtent=sand?7.2*stretch*s+center*c:4.82*s+center*c+.21
  const n=active.length
  // Fit the complete projected ellipse once, never zoom as a planet turns.
  const portExtent=sand?(orbitHeight-center+.52)*c+Math.hypot(
   orbitRadius(n)*stretch*s*Math.sin(azimuth),orbitTilt*c+orbitDepth*stretch*s*Math.cos(azimuth)
  )+.16:Math.max(0,...active.map(m=>dispensers[m].d.position).map(({x,y,z})=>
   (y+.84-center)*c-(x*Math.sin(azimuth)+z*Math.cos(azimuth))*s+.16))
  docked=zoom>1.06||Math.abs(azimuth)>(n>3 ? .07 : .2)||elevation>.68||height<392||width<575||sand&&(n>3||width<620||elevation>.23)
  const v=Math.max(sand?9.48:8.37,(sand?15.8*stretch:10.85)/aspect,2*floorExtent,2*portExtent)/(zoom*(docked&&height<392 ? .89 : 1))
  camera.top=v/2;camera.bottom=-v/2;camera.right=v*aspect/2;camera.left=-camera.right
  camera.position.set(16*Math.sin(azimuth)*Math.cos(elevation),center+16*Math.sin(elevation),16*Math.cos(azimuth)*Math.cos(elevation))
  camera.lookAt(0,center,0);camera.updateProjectionMatrix();camera.updateMatrixWorld()
  host.classList.toggle('docked',docked)
  host.classList.toggle('openSand',Boolean(sand))
  const spacing=sand?112:n>1?height/v*(locationsNow[active[1]][0]-locationsNow[active[0]][0]):width
  compactLabels=Boolean(sand)||(docked?width<116*n:spacing<Math.min(138,height*.23))
  host.style.setProperty('--ports',Math.max(1,n))
  for(const [i,m] of active.entries()){
   const el=labels[m]
   el.style.transform=''
   el.style.maxWidth=docked?'':Math.max(1,spacing-4)+'px'
   if(sand){
    el.style.left=el.style.top='0'
   }else if(docked){
    el.style.left=100*(i+.5)/n+'%'
    el.style.top='24px'
   }else{
    const {x,y,z}=dispensers[m].d.position
    place(el,x,y+.91,z,-22)
    el.style.left=Math.min(width*.84,Math.max(width*.16,parseFloat(el.style.left)))+'px'
    el.style.top=Math.max(23,parseFloat(el.style.top))+'px'
   }
  }
  if(sand)followPlanets()
  if(previous)numbers(previous)
  sum.style.visibility=!sand&&(elevation<.35||zoom<.93||Math.abs(Math.cos(azimuth))<.48)?'hidden':'visible'
 }
 let previous,plan,dataRef,cache,counts,limit=0,capacity=1
 let last=0,angle=0,seeked=false,seekFrom=null,redraw=true,settling=false
 gpu.domElement.addEventListener('webglcontextlost',failOrbit)
 const sand=createSand?.(drum,rand,glow)
 const pieces=createPieces?.(drum,rand,radialTexture,failOrbit,()=>{redraw=true})
 function update(data,cursor,familyOf,running,finished){
  const include=$('includeCache').checked
  const report=modelUsage(data,cursor,familyOf)
  const replaced=data!==dataRef
  const firstUsage=dataRef&&!previous&&!replaced
  let selection=false
  if(replaced){
   const next=planOrbit(cursor===data.length?report:modelUsage(data,data.length,familyOf))
   selection=!plan||(!sand&&next.unit!==plan.unit)
   plan=next
   // Give new live grains room to accumulate without shrinking the entire
   // surface on each incoming record.
   if(seeked||!previous||next.volume>capacity*1.5||next.volume<capacity*.5)
    capacity=Math.max(1,next.volume)
   dataRef=data
  }
  const usage=orbitUsage(plan,report,include)
  const empty=!report.requests
  const nextCounts=usage.ports.map(p=>sand?p.value:p.count)
  const jump=pieces&&counts&&nextCounts.some((n,m)=>n-counts[m]>180)
  // A rolling live window can lose rows. Retire only the excess pieces
  // unless the piece scale actually changed.
  const changed=!counts||nextCounts.some((n,m)=>n!==counts[m])
  const stationary=(!running&&!(sand&&finished&&previous))||reduced.matches
  const reset=seeked||selection||cache!==include||jump||(!replaced&&cursor<limit)||
   empty||!previous||(stationary&&changed)
  if(reset&&!sand)angle=elapsed=0
  host.hidden=empty
  const animate=!stationary&&!seeked&&!empty&&(!reset||!previous&&cache===include)
  arrange(usage.ports,animate,reset)
  // Opening a populated range restores its balance. Only new records pour.
  const pour=!seeked&&!empty&&!stationary&&(!sand||!reset||firstUsage)
  if(reset||changed||replaced){
   const earlier=sand&&seeked&&!empty&&!stationary&&seekFrom!=null&&seekFrom<cursor
    ?orbitUsage(plan,modelUsage(data,seekFrom,familyOf),include).ports.map(p=>p.value):null
   sand?.set(nextCounts,capacity,reset,pour,earlier,sourceAt)
   pieces?.set(nextCounts,reset,pour)
  }
  sum.firstChild.textContent=fmt.format(usage.total)
  unitText.textContent=include?'TOKENS':'UNCACHED'
  numbers(usage)
  $('orbitCaption').hidden=empty
  $('orbitUnit').textContent=sand||!active.length?'':'1 piece ≈ '+fmt.format(plan.unit)+' tokens'
  if(empty){
   status.textContent=cursor<data.length?'No token usage yet at this position.':'No recorded token usage for this selection.'
   status.hidden=false
  }else if(pieces&&!pieces.ready){
   status.textContent='Preparing Token view…'
   status.hidden=false
  }else status.hidden=true
  for(const [m,port] of usage.ports.entries()){
   const el=labels[m],source=dispensers[m]
   source.d.visible=Boolean(port.label)
   el.hidden=!source.d.visible
   el.firstChild.textContent=port.label
   el.title=[port.label+' · '+fmt.format(port.value)+' tokens',
    ...Array.from(port.estimates,([agent,value])=>'Estimated from '+agent+' · '+fmt.format(value)),
    ...port.models.map(({name,value})=>name+' · '+fmt.format(value))].join('\n')
   if(reset)source.pulse=0
   else if(!sand&&port.value>previous.ports[m].value)source.pulse=1
  }
  if(!empty&&!previous)frameCamera()
  counts=nextCounts;cache=include;limit=cursor;previous=empty?null:usage
  seeked=false;seekFrom=null;redraw=true
 }
 function frame(t,running,finished){
  const dt=last?Math.max(0,Math.min(.10,(t-last)/1000)):0
  last=t
  if(!previous||document.hidden||pieces&&!pieces.ready)return
  status.hidden=true
  const moving=running&&!reduced.matches
  // A new live snapshot can move the end of the replay while the last
  // grains are still in flight. Finish their motion at the held playhead.
  if(running)settling=false
  else if(finished&&sand)settling=true
  if(reduced.matches&&elapsed<layout.end){
   layout.arrange(active,elapsed,false)
   movePlanets()
   if(sand)followPlanets()
   redraw=true
  }
  if(moving||(finished||settling)&&elapsed<layout.end){
   elapsed+=dt
   movePlanets()
   if(sand)followPlanets()
   angle=(angle+dt*.19)%TAU
   redraw=true
  }
  const delta=moving||(finished||settling)&&!reduced.matches?dt:0
  if(pieces&&!pieces.frame(delta,angle,locationsNow,moving))return
  if(sand?.frame(delta,sourceAt,height*gpu.getPixelRatio()/(camera.top-camera.bottom),elapsed))redraw=true
  if(!redraw||!width||!height)return
  if(pieces)drum.rotation.y=angle
  for(const m of active){
   const source=dispensers[m]
   const {moon,port,planet,lamp,halo,arrival}=source
   const phase=elapsed*(m?1.3:-1.2)
   moon.position.set(.55*Math.cos(phase),0,.55*Math.sin(phase))
   if(sand)source.pulse=sand.pulse[m]
   else if(moving)source.pulse*=Math.exp(-dt*2.8)
   if(sand)planet.material.uniforms.pulse.value=source.pulse+.7*arrival.flash
   else planet.material.emissiveIntensity=.13+.25*source.pulse
   port.material.opacity=arrival.light*(.22+.66*source.pulse)+.45*arrival.flash
   lamp.intensity=arrival.light*(1.5+3*source.pulse)
   halo.material.opacity=arrival.light*(.32+.25*source.pulse)+.48*arrival.flash
  }
  gpu.render(scene,camera)
  redraw=false
 }

 let drag=null
 const events=new AbortController()
 const options={signal:events.signal}
 host.addEventListener('pointerdown',e=>{
  if(!e.isPrimary||e.button!==0)return
  host.setPointerCapture(e.pointerId)
  drag={x:e.clientX,y:e.clientY,a:azimuth,p:elevation}
 },options)
 host.addEventListener('pointermove',e=>{
  if(!drag||!e.isPrimary)return
  azimuth=drag.a-(e.clientX-drag.x)*.007
  elevation=T.MathUtils.clamp(drag.p+(e.clientY-drag.y)*.005,sand ? .08 : .17,1.35)
  frameCamera();redraw=true
 },options)
 host.addEventListener('lostpointercapture',()=>drag=null,options)
 host.addEventListener('wheel',e=>{
  e.preventDefault()
  zoom=T.MathUtils.clamp(zoom*Math.exp(-.001*e.deltaY),.75,2.3)
  frameCamera();redraw=true
 },{...options,passive:false})
 $('orbitReset').addEventListener('click',()=>{
  zoom=1;azimuth=0;elevation=initialPitch;frameCamera();redraw=true
 },options)
 const resize=new ResizeObserver(()=>{frameCamera();redraw=true})
 resize.observe(host)
 frameCamera()
 function dispose(){
  resize.disconnect()
  events.abort()
  pieces?.dispose()
  sand?.dispose()
  gpu.domElement.removeEventListener('webglcontextlost',failOrbit)
  scene.traverse(obj=>{
   obj.geometry?.dispose()
   obj.material?.dispose()
   if(obj.isInstancedMesh)obj.dispose()
  })
  key.shadow.dispose()
  glowTex.dispose()
  gpu.dispose();gpu.forceContextLoss()
 }
 return {update,frame,dispose,seek(from){seeked=true;seekFrom=from;settling=false}}
}
