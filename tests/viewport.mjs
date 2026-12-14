import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

// Exercise the real canvas handlers without loading a browser or Firebase.
const read=name=>readFileSync(new URL('../docs/'+name,import.meta.url),'utf8')
const html=read('index.html')
assert.match(html,/<button id="fit"[^>]* hidden>/)
assert.doesNotMatch(html,/aria-label="Zoom (in|out)"/)
assert.equal(html.match(/<a [^>]*href="#orbit"[^>]*>Token<\/a>/g)?.length,2)
assert.doesNotMatch(html,/Token Orbit/)
const element=()=>({
 hidden:true,style:{},classList:{toggle(){}},clientWidth:800,clientHeight:500,
 append(){},after(){},replaceChildren(){},setAttribute(){},focus(){},
 handlers:{},addEventListener(type,fn){(this.handlers[type]??=[]).push(fn)},
 setPointerCapture(id){this.pointer=id},hasPointerCapture(id){return this.pointer===id},
 releasePointerCapture(){this.pointer=null},getBoundingClientRect(){return {left:0,width:1000}}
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

// The data cursor stops at the last event. Only animation time advances after it.
get('modelsPage').hidden=false
ctx.renderModelUsage=()=>{}
ctx.timeline=()=>{}
const readState=expr=>vm.runInContext(expr,ctx)
readState("guestView=true;state.window=0;all=[[1000,'a','tool',''],[66536,'a','dispatch','c']]")
const speed=get('speed')
const choices=html.match(/<select id="speed"[^>]*>([\s\S]*?)<\/select>/)[1]
let tick=0
for(const rate of [1024,4096,16384]){
 assert(choices.includes('<option>'+rate+'×</option>'))
 get('history').onclick()
 get('play').onclick()
 speed.value=rate+'×'
 speed.onchange()
 ctx.frame(tick+=10)
 assert.equal(readState('state.time'),1000)
 assert.equal(readState('state.playing'),false)
 get('play').onclick()
 ctx.frame(tick+=3)
 assert.equal(readState('state.time'),1000+3*rate)
 ctx.frame(tick+=100)
 assert.equal(readState('state.playing'),false)
 assert.equal(readState('cursor'),2)
 assert.equal(ctx.pulseAge(66536),0)
 ctx.frame(tick+=50)
 assert.equal(ctx.pulseAge(66536),50*rate)
 assert.equal(readState('state.time'),66536)
 assert.equal(readState('end'),66536)
 get('play').onclick()
 ctx.frame(tick+=1)
 assert.equal(ctx.objectClock(),1000+rate)
}

// Busy frames can thin the lights, but must keep both kinds of activity and all events.
readState("all=Array.from({length:500},(_,i)=>i%2?[1000,'a','dispatch','c']:[1000,'a','tool','']);mode(false)")
ctx.frame(tick+=1)
assert.equal(readState('cursor'),500)
assert.equal(readState('rows.filter(visiblePulses()).map(row=>row[2]).join()'),'tool,dispatch')

// A slow click or drag at the end of a fast replay must not turn into a pause.
const seeks=[]
ctx.mockOrbit={seek(from){seeks.push(from)},frame(){}}
readState("tokenOrbit=mockOrbit; all=[[1000,'a','tool',''],[21601000,'a','tool','']];mode(false)")
function scrub(type,x){
 const target=get(type==='pointermove'?'track':'seek')
 for(const fn of target.handlers[type])fn({...pointer(x,0),type,preventDefault(){}})
}
scrub('pointerdown',995)
const held=readState('state.time')
ctx.frame(tick+=90)
assert.equal(readState('state.time'),held)
scrub('pointermove',500)
scrub('pointerup',500)
assert.equal(seeks.length,2)
assert(seeks.every(from=>from!==null))
assert.equal(readState('state.time'),10801000)
ctx.frame(tick+=10)
assert(readState('state.time')>10801000)
assert(readState('state.playing'))

// Natural completion keeps the replay intent. An explicit pause overrides it.
scrub('pointerdown',995)
scrub('pointerup',995)
ctx.frame(tick+=90)
assert(readState('state.time===end&&!state.playing'))
scrub('pointerdown',400)
scrub('pointerup',400)
assert(readState('state.playing'))
get('play').onclick()
for(const finish of ['pointerup','pointercancel','lostpointercapture']){
 scrub('pointerdown',300)
 scrub(finish,300)
 ctx.frame(tick+=90)
 assert(readState('!scrubbing&&!state.playing'))
 assert.equal(readState('state.time'),6481000)
 assert.equal(seeks.at(-1),null)
}
