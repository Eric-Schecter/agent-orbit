import {beltPoint,outletOffset} from './provider-orbit.mjs?v=flyby1'

// Both the flight and the disk mesh use this same inclined surface.
export function diskHeight(x,z){
 return 4.04-.055*z-.54/(1+5*(x*x+z*z))
}

// Store the encounter in world space at launch. A new provider, a later
// playhead or a different camera must never tow a comet by its tail.
export function flightPath(provider,serial,ports,offset){
 const seed=serial*.61803398875+provider*.38196601125
 const lane=seed%1
 const spread=Math.sin(seed*17.37+1)
 const pass=.76+.25*lane
 const duration=pass+.78+.13*spread
 const source=typeof ports==='function'?ports(provider,offset+pass):ports[provider]
 const planet=[source[0],source[1]+outletOffset,source[2]]
 const [x,y,z]=planet
 const side=Math.abs(x)<.55?(lane<.5?-1:1):Math.sign(x)
 const startAngle=-.62+.98*lane
 const start=beltPoint(side===1?startAngle:Math.PI-startAngle,[])
 const rim=2.42+.32*spread
 const azimuth=(side===1?0:Math.PI)+.35+.46*lane+.55*Math.max(0,1-Math.abs(x)/2)
 const dx=rim*Math.cos(azimuth),dz=rim*Math.sin(azimuth)
 const end=[dx,diskHeight(dx,dz),dz]
 // Two cubic arcs meet with a common velocity on the OUTSIDE of the
 // planet. The approach comes from the belt, then hooks into the disk.
 const near=[x+side*(1.04+.27*lane),y+.12*spread,z+.52+.33*lane]
 const tangent=[side*(.65+.69*lane),-2.4,2.1]
 const control=t=>near.map((p,i)=>p+t*tangent[i]/3)
 const approach=[start,[
  .61*start[0]+.39*near[0],.55*start[1]+.45*y-.46-.31*spread,.68*start[2]+.32*z
 ],control(-pass),near]
 const depart=[near,control(duration-pass),
  [dx+.90*dz+side*(.86+.56*lane+Math.abs(x)*.21),end[1]+.07,dz*1.16-.76*dx],end]
 return {age:0,weight:0,pass,duration,planet,approach,depart,rim,azimuth}
}
