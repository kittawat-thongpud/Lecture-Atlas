import {ZERO,ONE,TWO,HALF,defaults as cfg} from '../../L1/generated/registry.js'
import {validationSlice} from '../../L1/bounds.js'
import {add,each,clock,transform,type Page,type Shelf} from '../../L4/library/catalog.js'
import {wakeDeadline} from '../../L1/scheduler.js'
import {type Studio,type Report} from './ports.js'
import {$} from './icons.js'
import {turnInk,type Location} from './turn-ink.js'

interface Row {page:Page;top:number;bottom:number}
export type {Location} from './turn-ink.js'
type Turn=(page:Page,where:Location)=>Promise<void>
type Run=(task:()=>Promise<void>)=>Promise<void>

// The editor still owns one real page, its input pipeline and its history.
// Only visible neighbouring pages need a saved image. Coordinates are in
// paper units, with a common centre line, even for mixed-size PDFs.
export class Continuous {
 private readonly app=$('app')
 private readonly layer=document.createElement('div')
 private readonly scope=new AbortController()
 private readonly rows:Row[]
 private readonly images=new Map<Row,HTMLElement>()
 private readonly contacts=new Set<number>()
 private current:Row
 private view:Studio|undefined
 private x:number=ZERO
 private y:number=ZERO
 private scale:number=ZERO
 private pending:(()=>void)|undefined
 private turning=false
 private replaying=false
 private input:(PointerEvent|WheelEvent)[]=[]
 private chrome:HTMLElement|undefined
 private overlay:ReturnType<typeof turnInk>
 private destination:Row|undefined
 private resume:(()=>void)|undefined
 constructor(private lib:Shelf,private turn:Turn,private run:Run,private fail:Report){
  const {d,p}=lib.current()
  const gap=cfg['ui.ux.spacingPx']*TWO/Math.min(innerWidth/p.w,innerHeight/p.h)
  let top:number=ZERO
  this.rows=transform(d.pages,page=>{
   const row={page,top,bottom:top+page.h}
   top=row.bottom+gap
   return row
  })
  this.current=this.rows[d.pages.indexOf(p)]!
  this.layer.className='continuous'
  this.layer.setAttribute('aria-hidden','true')
  this.app.before(this.layer)
  this.app.classList.add('stacked')
  const options={capture:true,signal:this.scope.signal}
  this.app.addEventListener('pointerdown',this.down,options)
  this.app.addEventListener('pointerup',this.end,options)
  this.app.addEventListener('pointercancel',this.end,options)
  this.app.addEventListener('contextmenu',this.context,options)
  window.addEventListener('blur',()=>this.discard(),{signal:this.signal})
 }
 private discard(){
  this.resume?.();this.contacts.clear();this.input=[]
  this.overlay?.close();this.overlay=undefined
 }
 private get signal(){return this.scope.signal}
 attach(view:Studio,where?:Location){
  this.view=view
  const {d,p:page}=this.lib.current()
  this.current=this.rows[d.pages.indexOf(page)]!
  const cam=view.cam
  if(where){
   cam.set(where.zoom,{x:ZERO,y:ZERO},false)
   cam.x=where.x;cam.y=where.y;view.invalidate()
  }
  const row=this.current,extent=this.rows.at(-ONE)!.bottom
  view.viewport.constrain=()=>{
   // Keep an end sheet in reach even after a fast fling past either end.
   const center=innerHeight*HALF
   const lo=center-(extent-row.top)*cam.zoom,hi=center+row.top*cam.zoom
   const y=Math.max(lo,Math.min(hi,cam.y))
   if(y!==cam.y){cam.y=y;cam.fling(ZERO,ZERO)}
   cam.x=Math.min(innerWidth*HALF,Math.max(innerWidth*HALF-row.page.w*cam.zoom,cam.x))
  }
  view.viewport.constrain();view.invalidate()
  this.layer.style.backgroundColor='color-mix(in srgb,var(--ink) 7%,var(--sheet))'
  this.layer.style.setProperty('--ink',view.root.style.getPropertyValue('--ink'))
  this.layer.style.setProperty('--sheet',view.root.style.getPropertyValue('--sheet'))
  view.root.dataset.page=page.id
  this.scale=ZERO
  this.move(true)
  view.viewport.moved=()=>this.move()
 }
 close(){
  this.scope.abort();this.discard();this.pending?.()
  if(this.view){delete this.view.viewport.constrain;delete this.view.viewport.moved}
  this.chrome?.remove()
  this.app.classList.remove('stacked','switching-page','solo-sheet')
  this.layer.remove()
  each(Array.from(this.images.values()),el=>this.clearPoster(el))
  this.images.clear()
 }
 private move(initial=false){
  const v=this.view
  if(!v||this.turning&&!initial||this.signal.aborted)return
  const c=v.cam,p=this.current
  const x=c.x+p.page.w*c.zoom*HALF,y=c.y-p.top*c.zoom
  if(this.x===x&&this.y===y&&this.scale===c.zoom)return
  this.x=x;this.y=y;this.scale=c.zoom
  this.paint()
  if(!initial)this.schedule()
 }
 private position(row:Row):Location{
  return {x:this.x-row.page.w*this.scale*HALF,y:this.y+row.top*this.scale,zoom:this.scale}
 }
 private at(y:number){
  const yDoc=(y-this.y)/this.scale
  // Lower bound on the bottom edges. Do not scan an entire book per frame.
  let left:number=ZERO,right=this.rows.length-ONE
  const bound=validationSlice(clock)
  for(let n=ZERO;n<this.rows.length&&bound.take();n++){
   if(left>=right)break
   const mid=Math.floor((left+right)*HALF)
   if(this.rows[mid]!.bottom<yDoc)left=mid+ONE
   else right=mid
  }
  return left
 }
 private async poster(row:Row,el:HTMLElement){
  const file=await this.lib.blob('preview/'+row.page.id)
  if(!file||!el.isConnected||this.signal.aborted)return
  const img=new Image(),url=URL.createObjectURL(file)
  try{
   img.src=url;await img.decode()
   if(el.isConnected&&el.firstElementChild?.tagName!=='CANVAS')el.replaceChildren(img)
  }finally{URL.revokeObjectURL(url)}
 }
 private solo(only:boolean){
  this.app.classList.toggle('solo-sheet',only);this.layer.hidden=only
 }
 private paint(){
  const first=this.at(ZERO),last=this.at(innerHeight)
  const live=new Set(this.rows.slice(first,last+ONE))
  const end=this.rows[last]!
  if(this.position(end).y>=innerHeight)live.delete(end)
  // Fully centred pages use the same opaque backdrop as single-page mode.
  this.solo(!this.turning&&live.size===ONE&&live.has(this.current))
  each(Array.from(this.images),([row,el])=>{
   if(!live.has(row)){this.clearPoster(el);el.remove();this.images.delete(row)}
  })
  each(Array.from(live),row=>{
   const {page}=row
   let el=this.images.get(row)
   if(!el){
    el=document.createElement('div')
    el.className='sheet-preview'
    el.dataset.sheet=page.id
    Object.assign(el.style,{width:page.w+'px',height:page.h+'px',backgroundColor:page.paper})
    this.images.set(row,el);this.layer.append(el)
    if(row!==this.current)void this.poster(row,el).catch(this.fail)
   }
   el.hidden=row===this.current&&!this.turning
   const {x,y,zoom}=this.position(row)
   el.style.transform='translate3d('+x+'px,'+y+'px,0) scale('+zoom+')'
  })
 }
 private schedule(){
  this.pending?.();this.pending=undefined
  if(this.contacts.size||this.turning||this.signal.aborted)return
  const row=this.rows[this.at(innerHeight*HALF)]!
  if(row===this.current)return
  this.pending=wakeDeadline(this.view?.snapshot.effective['ui.motion.durationMs']??cfg['ui.motion.durationMs'],()=>{
   if(!this.contacts.size&&!this.view?.active()&&!document.querySelector('dialog:modal')&&!this.app.inert)this.activate(row)
  })
 }
 private wheel=(e:WheelEvent)=>{
  if(!this.turning||this.replaying)return
  e.preventDefault()
  this.buffer(e)
 }
 private hit(e:MouseEvent){
  const row=this.rows[this.at(e.clientY)]!,pos=this.position(row)
  return e.clientY>=pos.y&&e.clientY<=pos.y+row.page.h*this.scale&&
   e.clientX>=pos.x&&e.clientX<=pos.x+row.page.w*this.scale?row:undefined
 }
 private down=(e:PointerEvent)=>{
  if(this.replaying||!this.view||!this.turning&&!(e.target as Element).closest('.lui-ink'))return
  if(e.button!==ZERO)return
  this.pending?.()
  if(e.pointerType==='touch'&&Math.min(e.width,e.height)*HALF>=this.view.snapshot.effective['input.stylus.palmRadiusPx'])return
  this.contacts.add(e.pointerId)
  if(this.turning){this.buffer(e);return}
  const pen=this.view.snapshot.effective['input.stylus.penOnly']
  if(e.pointerType==='touch'&&(pen==='on'||pen==='auto'&&document.documentElement.dataset.stylus==='seen'))return
  if(this.view.active()||this.contacts.size>ONE||this.view.root.classList.contains('readingOnly'))return
  if(this.layer.hidden)return
  const row=this.hit(e)
  if(row&&row!==this.current)this.activate(row,e)
 }
 private context=(e:MouseEvent)=>{
  if(this.replaying||!(e.target as Element).closest('.lui-ink'))return
  const row=this.hit(e)
  if(row&&row!==this.current){
   e.preventDefault();e.stopPropagation()
   this.activate(row,new PointerEvent('contextmenu',e))
  }
 }
 private end=(e:PointerEvent)=>{
  if(this.replaying)return
  if(!this.contacts.delete(e.pointerId))return
  this.buffer(e)
  if(e.pointerType==='pen')this.resume?.()
  // A pen can intentionally edit the less visible sheet. Do not switch
  // back to the centred sheet until the next navigation gesture.
  if(e.pointerType==='touch'&&!this.view?.active())this.schedule()
 }
 private buffer=(e:PointerEvent|WheelEvent)=>{
  if(!this.turning||this.replaying)return
  e.stopPropagation()
  if(e instanceof PointerEvent){
   if(e.type==='pointerdown'&&e.isTrusted)this.app.setPointerCapture(e.pointerId)
   if(e.type==='pointermove'&&!this.contacts.has(e.pointerId))return
  }
  if(this.input.length>=cfg['runtime.limits.maxIterations']){
   this.discard();this.fail(Error('Input limit while opening page'));return
  }
  add(this.input,e)
  if(e instanceof PointerEvent){
   if(e.type==='pointerdown'&&e.pointerType==='pen'&&this.view&&this.destination&&!this.overlay){
    try{this.overlay=turnInk(this.layer,this.view,this.destination.page,this.position(this.destination))}
    catch{return} // Resource limits disable only the temporary preview.
   }
   this.overlay?.feed(e)
  }
 }
 private replay(){
  const target=this.view?.root.querySelector<HTMLElement>('.lui-ink')
  if(!target||this.signal.aborted)return
  this.replaying=true
  try{
   each(this.input,event=>{
    const e=event instanceof WheelEvent?new WheelEvent(event.type,event):new PointerEvent(event.type,event)
    Object.defineProperty(e,'timeStamp',{value:event.timeStamp})
    if(event instanceof PointerEvent&&event.getCoalescedEvents){
     Object.defineProperty(e,'getCoalescedEvents',{value:()=>event.getCoalescedEvents()})
    }
    target.dispatchEvent(e)
   })
   each(Array.from(this.contacts),id=>{
    if(this.app.hasPointerCapture(id))target.setPointerCapture(id)
   })
  }finally{this.replaying=false;this.input=[]}
 }
 private activate(row:Row,first?:PointerEvent){
  if(this.turning||this.signal.aborted)return
  void this.run(async()=>{
   this.turning=true;this.pending?.();this.destination=row
   this.solo(false)
   const options={capture:true,signal:this.signal}
   this.app.addEventListener('pointermove',this.buffer,options)
   this.app.addEventListener('wheel',this.wheel,{...options,passive:false})
   try{
    if(first)this.buffer(first)
    this.view?.cam.fling(ZERO,ZERO)
    this.app.classList.add('switching-page')
    await this.turn(row.page,this.position(row))
    if(this.signal.aborted)return
    this.replay()
    this.view?.present()
   }finally{
    this.app.removeEventListener('pointermove',this.buffer,true)
    this.app.removeEventListener('wheel',this.wheel,true)
    this.overlay?.close();this.overlay=undefined;this.destination=undefined
    const el=this.images.get(this.current)
    if(el){el.hidden=true;this.clearPoster(el)}
    this.chrome?.remove();this.chrome=undefined
    this.app.classList.remove('switching-page')
    this.input=[];this.turning=false
    this.solo(this.images.size===ONE&&!!el)
    this.view?.invalidate()
   }
  })
 }
 // Flush the previous writer immediately. Only the expensive poster and
 // remount yield to the pen, bounded by the configured preview delay.
 waitForPreview(){
  const v=this.view!.snapshot.effective
  if(!this.overlay?.active()||!v['render.pipeline.preemptBackgroundOnStylusDown'])return
  return new Promise<void>(done=>{
   const wake=()=>{stop();this.resume=undefined;done()}
   const stop=wakeDeadline(Math.min(v['storage.persistence.previewDelayMs'],v['storage.persistence.journalMaxWaitMs']),wake)
   this.resume=wake
  })
 }
 private clearPoster(el:HTMLElement){
  const old=el.firstElementChild
  if(old instanceof HTMLCanvasElement)old.width=ZERO
  el.replaceChildren()
 }
 capture(snapshot:HTMLCanvasElement){
  const el=this.images.get(this.current)
  if(!this.turning||!el)return false
  this.clearPoster(el);el.append(snapshot)
  return true
 }
 async freeze(){
  const el=this.images.get(this.current)
  if(el){
   if(!(el.firstElementChild instanceof HTMLCanvasElement))await this.poster(this.current,el)
   el.hidden=false
  }
  // Preserve the exact dock and zoom layout while the next worker attaches.
  const root=this.view!.root,chrome=document.createElement('div')
  chrome.className=root.className+' frozen-rails'
  chrome.style.cssText=root.style.cssText;chrome.inert=true
  each(Array.from(root.querySelectorAll(':scope > .rail,:scope > .dock,:scope > .zoom')),rail=>chrome.append(rail.cloneNode(true)))
  this.chrome=chrome;this.app.append(chrome)
 }
}
