import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

// Exercise the real canvas handlers without loading a browser or Firebase.
const read=name=>readFileSync(new URL('../docs/'+name,import.meta.url),'utf8')
const html=read('index.html')
assert.match(html,/<button id="fit"[^>]* hidden>/)
assert.doesNotMatch(html,/aria-label="Zoom (in|out)"/)
const element=()=>({
 hidden:true,style:{},classList:{toggle(){}},clientWidth:800,clientHeight:500,
 append(){},after(){},replaceChildren(){},setAttribute(){},addEventListener(){},setPointerCapture(){}
})
const elements=new Map()
const get=id=>{
 if(!elements.has(id))elements.set(id,element())
 return elements.get(id)
}
const ctx=vm.createContext({
 window:element(),document:{getElementById:get,createElement:element,querySelector:get},
 URLSearchParams,location:{protocol:'file:'},Path2D:class{},ResizeObserver:class{observe(){}},
 requestAnimationFrame(){},mountSources(){}
})
for(const name of ['devices','branches','network'])vm.runInContext(read(name+'.js'),ctx)
const graph=get('graph'),fit=get('fit')
const transform=()=>vm.runInContext('[state.zoom,state.x,state.y].join(",")',ctx)
function wheel(deltaY){
 let consumed=false
 graph.onwheel({deltaY,offsetX:300,offsetY:200,preventDefault(){consumed=true}})
 return consumed
}
const pointer=(x,y)=>({pointerId:1,button:0,isPrimary:true,clientX:x,clientY:y,offsetX:x,offsetY:y})
function pan(x,y){
 graph.onpointerdown(pointer(100,100))
 graph.onpointermove(pointer(100+x,100+y))
 graph.onpointerup(pointer(100+x,100+y))
}
assert.equal(wheel(-1),false)
pan(50,20)
assert.equal(transform(),'1,0,0')
assert.equal(fit.hidden,true)
ctx.changeView(false)
pan(2,1)
assert.equal(fit.hidden,true)
assert.equal(wheel(-1),true)
assert.equal(fit.hidden,false)
wheel(1)
assert.equal(transform(),'1,0,0')
assert.equal(fit.hidden,true)
pan(45,-10)
assert.equal(transform(),'1,45,-10')
assert.equal(fit.hidden,false)
fit.onclick()
assert.equal(transform(),'1,0,0')
assert.equal(fit.hidden,true)
wheel(-1)
ctx.changeView(true)
assert.equal(transform(),'1,0,0')
assert.equal(fit.hidden,true)

// Dense graphs keep an idle curve and use the same path during a transfer.
const strokes=[]
const pen={save(){},restore(){},beginPath(){},moveTo(){},quadraticCurveTo(){},stroke(){strokes.push(this.globalAlpha)}}
const curve=active=>ctx.route(pen,{x:0,y:0,r:10},{x:180,y:80,r:10},'#ffffff',active,false,true,.64)
assert.deepEqual(curve(false)(.5),curve(true)(.5))
assert(strokes[0]>0&&strokes[0]<strokes[1])

ctx.changeView(false)
const open=id=>vm.runInContext('isExpanded('+JSON.stringify(id)+')',ctx)
assert(open('Codex')&&open('Claude'))
vm.runInContext("collapsed.add('Claude')",ctx)
ctx.resetMap()
assert(!open('Claude')&&open('Antigravity'))
ctx.changeView(true)
ctx.changeView(false)
assert(open('Claude'))

for(const playing of [true,false]){
 vm.runInContext('state.live=false;state.playing='+playing+';start=100;end=300',ctx)
 get('seek').oninput({target:{value:25000}})
 assert.equal(vm.runInContext('state.time',ctx),150)
 assert.equal(vm.runInContext('state.playing',ctx),playing)
}
ctx.seek(200)
assert.equal(vm.runInContext('state.playing',ctx),false)

vm.runInContext("agents={a:['Codex'],b:['Codex'],c:['Gemini']}",ctx)
const match=(kind,dest,scope)=>ctx.matchesActivity([0,'a',kind,dest],scope)
assert(match('dispatch','c','cross'))
assert(!match('spawn','b','cross'))
assert(match('spawn','b','subagents'))
assert(match('message','b','messages'))
assert(!match('reply','','messages'))
assert(!match('tool','','interactions'))
assert(match('stop','b','interactions'))
