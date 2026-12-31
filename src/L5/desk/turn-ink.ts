import {ZERO,ONE,HALF,RGBA,defaults} from '../../L1/generated/registry.js'
import {Camera} from '../../L3/camera.js'
import {InkPool,LiveInk} from '../../L3/ink.js'
import {union,type Box} from '../../L3/rtree.js'
import {paint} from '../../L3/paint.js'
import {clock,each,add,type Page} from '../../L4/library/catalog.js'
import {inkInput} from '../ink-input.js'
import type {Studio} from './ports.js'
export interface Location {x:number;y:number;zoom:number}

// Paint only the visible part of the destination while the editor changes
// ownership. No history, persistence, prediction commits or worker commands.
// On handoff the real gesture pipeline consumes the original events once.
export function turnInk(parent:HTMLElement,view:Studio,page:Page,where:Location){
 const {tools,ledger,services}=view,v=view.snapshot.effective
 if(tools.route||tools.selected==='erase'||tools.guide||view.root.matches('.readingOnly,.selecting,.board'))return
 const {x,y,zoom}=where,left=Math.max(ZERO,x),top=Math.max(ZERO,y)
 const w=Math.min(innerWidth,x+page.w*zoom)-left,h=Math.min(innerHeight,y+page.h*zoom)-top
 if(w<=ZERO||h<=ZERO)return
 const fit=Math.min(innerWidth/page.w,innerHeight/page.h)
 const style=tools.style(ZERO,fit),cam=new Camera(v)
 cam.x=x;cam.y=y;cam.zoom=zoom
 const feed=inkInput(v,cam,tools,clock)
 const free=v['runtime.limits.maxCacheBytes']-ledger.total
 const ratio=Math.min(devicePixelRatio,v['render.pipeline.dprCeiling'],Math.sqrt(free/(RGBA*w*h)))
 if(!(ratio>ZERO))return
 const canvas=document.createElement('canvas')
 canvas.width=Math.floor(w*ratio);canvas.height=Math.floor(h*ratio)
 if(!canvas.width||!canvas.height)return
 const ctx=canvas.getContext('2d')
 if(!ctx)return
 const ticket=ledger.reserve('turn-ink',ZERO,canvas.width*canvas.height*RGBA,'staging','continuous',ZERO)
 canvas.dataset.layer='live-turn'
 Object.assign(canvas.style,{position:'absolute',left:left+'px',top:top+'px',width:w+'px',height:h+'px'})
 const sx=canvas.width/w,sy=canvas.height/h
 ctx.setTransform(sx*zoom,ZERO,ZERO,sy*zoom,(x-left)*sx,(y-top)*sy)
 const pool=new InkPool(v['runtime.limits.maxCacheBytes'])
 const lines:LiveInk[]=[]
 let active:number|undefined,dirty=false,closed=false,stop:(()=>void)|undefined
 const close=()=>{
  if(closed)return
  closed=true;stop?.()
  canvas.remove();canvas.width=ZERO;ledger.release(ticket)
  each(lines,line=>line.cancel());lines.length=ZERO
 }
 let previous:Box|undefined
 const pad=style.width*(ONE+v['render.inkVisuals.tiltGain'])+ONE/(ratio*zoom)
 const present=()=>{
  if(!dirty||closed)return
  dirty=false
  if(previous)ctx.clearRect(previous.left,previous.top,previous.right-previous.left,previous.bottom-previous.top)
  previous=undefined
  each(lines,(line,i)=>{
   const area=line.extent(pad)
   previous=previous?union(previous,area):area
   paint(ctx,line.live('turn',i,style),[],v,clock)
  })
 }
 try{
  parent.append(canvas)
  stop=services.frames.observe(services.root,()=>{try{present()}catch{close()}})
 }catch{close();return}
 return {close,feed:(e:PointerEvent)=>{
  if(closed||e.pointerType!=='pen')return
  try{
   if(e.type==='pointerdown'&&active===undefined){
    add(lines,new LiveInk(pool,v,{min:ZERO,max:ONE},clock),v['runtime.limits.maxQueueDepth'])
    active=e.pointerId
   }
   if(active!==e.pointerId)return
   if(e.type==='pointercancel'){
    lines.pop()?.cancel();active=undefined;dirty=true;present();return
   }
   feed(lines.at(-ONE)!,e);dirty=true
   // Submit the contact point before the outgoing sheet starts a snapshot.
   if(e.type==='pointerdown')present()
   else services.frames.request()
   if(e.type==='pointerup')active=undefined
  }catch{close()} // The buffered input remains authoritative even under memory pressure.
 }}
}

export function replayPageInput(app:HTMLElement,target:HTMLElement,events:(PointerEvent|WheelEvent)[],contacts:Set<number>){
 each(events,event=>{
  const e=event instanceof WheelEvent?new WheelEvent(event.type,event):new PointerEvent(event.type,event)
  Object.defineProperty(e,'timeStamp',{value:event.timeStamp})
  if(event instanceof PointerEvent&&event.getCoalescedEvents){
   Object.defineProperty(e,'getCoalescedEvents',{value:()=>event.getCoalescedEvents()})
  }
  target.dispatchEvent(e)
 })
 each(Array.from(contacts),id=>{
  if(app.hasPointerCapture(id))target.setPointerCapture(id)
 })
}

// A click on a page thumbnail or opening a file bypasses Continuous.down.
// Keep contacts on the stable app root until the destination owns the pen.
export function openingPen(app:HTMLElement,page:Page,prior:Studio|undefined,rails:HTMLElement|undefined){
 const life=new AbortController(),options={capture:true,signal:life.signal}
 const layer=document.createElement('div')
 layer.className='continuous'
 const events:PointerEvent[]=[],contacts=new Set<number>()
 const limit=(prior?.snapshot.effective??defaults)['runtime.limits.maxIterations']
 let overlay:ReturnType<typeof turnInk>
 const reset=()=>{layer.remove();events.length=ZERO;contacts.clear();overlay?.close();overlay=undefined}
 const capture=(e:PointerEvent)=>{
  if(e.pointerType!=='pen')return
  if(e.type==='pointerdown'){
   if(e.button!==ZERO||document.querySelector('dialog:modal')||app.inert)return
   if(e.target!==app&&!(e.target as Element).matches('.lui-ink'))return
   let hit=false
   if(rails)each(Array.from(rails.children),el=>{
    const b=el.getBoundingClientRect()
    if(e.clientX>=b.left&&e.clientX<=b.right&&e.clientY>=b.top&&e.clientY<=b.bottom)hit=true
   })
   if(hit)return
   contacts.add(e.pointerId)
   if(e.isTrusted)app.setPointerCapture(e.pointerId)
   if(prior&&!overlay){
    const zoom=Math.min(innerWidth/page.w,innerHeight/page.h)
    app.before(layer)
    try{overlay=turnInk(layer,prior,page,{zoom,x:(innerWidth-page.w*zoom)*HALF,y:(innerHeight-page.h*zoom)*HALF})}
    catch{/* Recording remains available if the transient surface cannot fit. */}
   }
  }
  if(!contacts.has(e.pointerId))return
  e.stopImmediatePropagation()
  if(events.length>=limit){reset();life.abort();return}
  add(events,e,limit)
  overlay?.feed(e)
  if(e.type==='pointerup'||e.type==='pointercancel')contacts.delete(e.pointerId)
 }
 each(['pointerdown','pointermove','pointerup','pointercancel'] as const,k=>app.addEventListener(k,capture,options))
 window.addEventListener('blur',reset,options)
 return (view?:Studio)=>{
  life.abort()
  const target=view?.root.querySelector<HTMLElement>('.lui-ink')
  try{
   if(target&&events.length&&!document.querySelector('dialog:modal')){
    replayPageInput(app,target,events,contacts);view?.present()
   }
  }finally{reset()}
 }
}
