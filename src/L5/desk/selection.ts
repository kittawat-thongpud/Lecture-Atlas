import {ZERO,ONE,TWO,HALF,PCT,defaults as cfg} from '../../L1/generated/registry.js'
import {type Item,each,add,choose,transform} from '../../L4/library/catalog.js'
import {capsule,type Shape,type Transform} from '../../L3/edit.js'
import {point,type Point} from '../../L3/ink.js'
import {union,box,type Box} from '../../L3/rtree.js'
import type {ToolRoute} from '../controls.js'
import {button,cmd} from './ui.js'
import {$} from './icons.js'
import {rad,deg} from './art.js'
import type {Studio,Report} from './ports.js'

export const area=(o:Item)=>({left:o.x,top:o.y,right:o.x+o.w,bottom:o.y+o.h})
const center=(b:Box)=>({x:(b.left+b.right)*HALF,y:(b.top+b.bottom)*HALF})
function hit(o:Item,p:Point){
 const c=center(area(o)),a=rad(o.angle),x=p.x-c.x,y=p.y-c.y
 return Math.abs(x*Math.cos(a)+y*Math.sin(a))<=o.w*HALF&&Math.abs(y*Math.cos(a)-x*Math.sin(a))<=o.h*HALF
}
function bounds(items:Item[],ink:Shape[]){
 let out:Box|undefined
 each(items,o=>out=out?union(out,area(o)):area(o))
 each(ink,s=>out=out?union(out,s.bounds):s.bounds)
 return out
}
import {handles} from './geometry.js'
export class Selection implements ToolRoute {
 items:Item[]=[]
 ink:Shape[]=[]
 private path:Point[]=[]
 private mode=''
 private started:number=ZERO
 private initial:Box|undefined
 private drag:Transform|undefined
 private x=ONE as number
 private y=ONE as number
 private handle=''
 private generation:number=ZERO
 constructor(readonly v:Studio,private source:()=>Item[],readonly finishEdit:(edit:Transform,w:number,h:number)=>Promise<void>,readonly fail:Report,readonly reshape:(o:Item,next:Item)=>void){
  const input=v.root.querySelector<HTMLElement>('.lui-ink')!
  const signal=v.scope.signal
  input.addEventListener('contextmenu',e=>{
   e.preventDefault()
   const p=this.pos(e),b=this.initial
   if(b&&b.left<=p.x&&p.x<=b.right&&b.top<=p.y&&p.y<=b.bottom){this.menu();return}
   this.activate()
   void this.pick([p]).then(()=>this.menu()).catch(fail)
  },{signal})
  v.services.frames.listen(v.scope,()=>{
   const r=this.initial
   if(r&&!this.path.length&&v.tools.route===this)this.draw(r)
  })
 }
 pos(e:MouseEvent){return this.v.cam.doc({x:e.clientX,y:e.clientY})}
 activate(){
  this.v.tools.route?.deselect()
  this.v.tools.route=this
  $('desk').querySelector('[data-do=select]')?.classList.add('hot')
  this.v.root.classList.add('selecting')
 }
 deselect(){
  this.v.tools.route=undefined;this.clear()
  this.v.root.classList.remove('selecting')
  $('desk').querySelector('[data-do=select]')?.classList.remove('hot')
 }
 clear(){
  this.generation++;this.items=[];this.ink=[];this.path=[];this.initial=undefined
  $('context')?.replaceChildren()
 }
 cancel(){this.drag=undefined;this.path=[];this.update()}
 selected(){return !!this.initial}
 menu(){
  if(this.initial)$('context').querySelector<HTMLButtonElement>('[data-do=properties]')?.click()
  else $('desk').querySelector<HTMLButtonElement>('[data-do=insert]')?.click()
 }
 select(items:Item[],ink:Shape[]=[]){
  this.items=items;this.ink=ink;this.update()
 }
 update(){
  this.initial=bounds(this.items,this.ink)
  if(!this.initial){this.clear();return}
  $('context').innerHTML=`<span class="lineX" hidden></span><span class="lineY" hidden></span><div class="selection" id="selection"><div class="quick"><button hidden data-do="quickEdit"></button>${button('properties','more','Selection properties')}${button('delete','trash','Delete selection')}</div><span class="rotate" data-handle="rotate">↻</span><span data-handle="size" class="resize">↘</span><small></small></div>`
  this.draw(this.initial)
  const only=this.items[ZERO]
  if(only&&this.items.length===ONE&&!this.ink.length)handles($('selection'),only,()=>this.v.cam.zoom,next=>this.reshape(only,next))
  each(Array.from($('context').querySelectorAll<HTMLElement>('[data-handle]')),el=>{
   el.onpointerdown=e=>{el.setPointerCapture(e.pointerId);this.handle=el.dataset.handle!;this.begin(e)}
   el.onpointermove=e=>{if(el.hasPointerCapture(e.pointerId))this.move(e)}
   el.onpointerup=()=>{
    const d=this.drag
    this.path=[];this.handle='';this.drag=undefined
    if(d)void this.finishEdit(d,this.x,this.y).catch(this.fail)
   }
   el.onpointercancel=()=>{this.handle='';this.drag=undefined;this.path=[];this.clear()}
  })
 }
 private draw(b:Box,angle=ZERO as number,info=''){
  const el=$('selection')
  if(!el)return
  const cam=this.v.cam
  const dx=b.left*cam.zoom+cam.x,dy=b.top*cam.zoom+cam.y
  const transform='translate('+dx+'px,'+dy+'px) rotate('+(angle+(this.items.length===ONE&&!this.ink.length?this.items[ZERO]!.angle:ZERO))+'deg)'
  if(el.style.transform===transform&&el.dataset.zoom===String(cam.zoom)&&!this.path.length)return
  el.dataset.zoom=String(cam.zoom)
  Object.assign(el.style,{width:Math.max(ONE,(b.right-b.left)*cam.zoom)+'px',height:Math.max(ONE,(b.bottom-b.top)*cam.zoom)+'px',transform})
  el.querySelector('small')!.textContent=info
 }
 begin(e:PointerEvent){
  const p=this.pos(e),b=this.initial
  this.started=e.timeStamp;this.generation++;this.path=[p];this.drag=undefined;this.x=this.y=ONE
  this.mode=this.handle||(b&&b.left<=p.x&&p.x<=b.right&&b.top<=p.y&&p.y<=b.bottom?'move':'lasso')
 }
 move(e:PointerEvent){
  const p=this.pos(e),q=this.path[ZERO]
  if(!q)return
  if(this.path.length<cfg['runtime.limits.maxIterations'])add(this.path,p)
  const b=this.initial
  if(this.mode==='lasso'||!b){
   const cam=this.v.cam
   if(this.path.length>TWO)$('context').innerHTML=`<svg class="lasso"><polygon points="${transform(this.path,z=>(z.x*cam.zoom+cam.x)+','+(z.y*cam.zoom+cam.y)).join(' ')}"/></svg>`
   return
  }
  const c=center(b),w=b.right-b.left,h=b.bottom-b.top
  let dx=p.x-q.x,dy=p.y-q.y,angle:number=ZERO,info='',scale:number=ONE
  if(this.mode==='rotate'){
   angle=Math.atan2(p.y-c.y,p.x-c.x)-Math.atan2(q.y-c.y,q.x-c.x)
   dx=dy=ZERO;info=Math.round((this.items[ZERO]?.angle??ZERO)+deg(angle))+'°'
  }else if(this.mode==='size'){
   const min=cfg['ui.ux.spacingPx']
   this.x=Math.max(min,w+dx)/w;this.y=Math.max(min,h+dy)/h
   if(this.ink.length||this.items[ZERO]?.kind==='Card'||this.items[ZERO]?.kind==='Image'&&!e.shiftKey)this.y=this.x
   dx=w*(this.x-ONE)*HALF;dy=h*(this.y-ONE)*HALF;scale=this.x
   info=Math.round(w*this.x)+' × '+Math.round(h*this.y)
  }else{
   const cam=this.v.cam,slop=cfg['tools.lasso.snapDistancePx']/cam.zoom
   let gx:number|undefined,gy:number|undefined,nx=slop,ny=slop
   const startX=dx,startY=dy
   each(this.source(),o=>{
    if(this.items.includes(o))return
    each([ZERO,HALF,ONE],f=>{
     const tx=o.x+o.w*f,ty=o.y+o.h*f
     const check=(u:number)=>{
      const x=tx-(b.left+w*u),y=ty-(b.top+h*u)
      if(Math.abs(x-startX)<nx){dx=x;gx=tx;nx=Math.abs(x-startX)}
      if(Math.abs(y-startY)<ny){dy=y;gy=ty;ny=Math.abs(y-startY)}
     }
     check(f);if(f!==HALF)check(ONE-f)
    })
   })
   const x=$('context').querySelector<HTMLElement>('.lineX'),y=$('context').querySelector<HTMLElement>('.lineY')
   if(x&&y){
    x.hidden=gx===undefined;y.hidden=gy===undefined
    if(gx!==undefined)x.style.transform='translateX('+(cam.x+gx*cam.zoom)+'px)'
    if(gy!==undefined)y.style.transform='translateY('+(cam.y+gy*cam.zoom)+'px)'
   }
  }
  this.drag={ids:transform(this.ink,i=>i.source.id),cx:c.x,cy:c.y,dx,dy,angle,scale}
  this.draw({left:c.x+dx-w*this.x*HALF,right:c.x+dx+w*this.x*HALF,top:c.y+dy-h*this.y*HALF,bottom:c.y+dy+h*this.y*HALF},deg(angle),info)
 }
 finish(e:PointerEvent){
  const path=this.path,q=path[ZERO]
  this.path=[]
  if(!q)return
  if(this.drag){const d=this.drag;this.drag=undefined;void this.finishEdit(d,this.x,this.y).catch(this.fail)}
  else{
   const hold=e.pointerType!=='mouse'&&e.timeStamp-this.started>=this.v.snapshot.effective['input.gestures.holdMs']&&
    Math.hypot(this.pos(e).x-q.x,this.pos(e).y-q.y)*this.v.cam.zoom<=cfg['input.gestures.dragSlopPx']
   if(this.mode==='lasso')void this.pick(path).then(()=>{if(hold)this.menu()}).catch(this.fail)
   else if(hold)this.menu()
   else if(this.items.length===ONE&&['Text','Equation'].includes(this.items[ZERO]!.kind))$('context').querySelector<HTMLButtonElement>('[data-do=quickEdit]')?.click()
  }
 }
 async pick(path:Point[]){
  const g=++this.generation,q=path[ZERO]!,ctx=document.createElement('canvas').getContext('2d')!,loop=new Path2D()
  let b=box(q,q,ZERO)
  each(path,p=>{b=union(b,box(p,p,ZERO));loop.lineTo(p.x,p.y)})
  const tolerance=cfg['input.gestures.dragSlopPx']/this.v.cam.zoom
  const tap=Math.hypot(b.right-b.left,b.bottom-b.top)<tolerance
  const inside=(p:Point)=>tap?Math.hypot(p.x-q.x,p.y-q.y)<=tolerance:ctx.isPointInPath(loop,p.x,p.y)
  const items=choose(this.source(),o=>tap?hit(o,q):inside(center(area(o))))
  if(tap&&items.length){this.select([items.at(-ONE)!]);return}
  const ink=(await this.v.ink.send({kind:'region',box:tap?box(q,q,tolerance):b})).shapes??[]
  const matches=choose(ink,s=>{
   const n=s.source.count
   const step=Math.max(ONE,Math.ceil(n/cfg['runtime.limits.maxQueryCandidates']))
   let yes=false
   each(Array.from({length:Math.ceil(n/step)},(_,i)=>i*step),i=>{
    if(yes||choose(s.cuts,c=>c[ZERO]<=i&&i<=c[ONE]).length)return
    const a=point(s.source,i)
    yes=inside(a)||tap&&i>ZERO&&!!capsule(point(s.source,i-step),a,{a:q,b:q,r:tolerance},tolerance)
   })
   return yes
  })
  if(g===this.generation)this.select(items,tap?matches.slice(-ONE):matches)
 }
}
