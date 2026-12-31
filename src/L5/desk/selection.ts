import {ZERO,ONE,TWO,HALF,defaults as cfg} from '../../L1/generated/registry.js'
import {type Item,each,add,choose,transform} from '../../L4/library/catalog.js'
import {capsule,type Shape,type Transform} from '../../L3/edit.js'
import {point,type Point} from '../../L3/ink.js'
import {union,box,type Box} from '../../L3/rtree.js'
import type {ToolRoute} from '../controls.js'
import {button} from './ui.js'
import {$} from './icons.js'
import {rad,deg} from './art.js'
import type {Studio,Report} from './ports.js'

import {project,type TransformPreview} from './transform.js'
import {lineControls} from './line-edit.js'
import {cutOf,inOrder} from './stack.js'
import {area,center,extent,nodes,reshape,joints,drawPolygon} from './geometry.js'

function hit(o:Item,p:Point,tolerance:number,ctx?:CanvasRenderingContext2D){
 const c=center(area(o)),a=rad(o.angle),x=p.x-c.x,y=p.y-c.y
 const u=x*Math.cos(a)+y*Math.sin(a),v=y*Math.cos(a)-x*Math.sin(a)
 if(Math.abs(u)>o.w*HALF+tolerance||Math.abs(v)>o.h*HALF+tolerance)return false
 if(!ctx||['Text','Equation','Image','Card'].includes(o.kind))return true
 const path=new Path2D()
 if(!drawPolygon(path,o))return true
 ctx.lineWidth=o.size+tolerance*TWO
 ctx.lineCap='round';ctx.lineJoin='round'
 return ctx.isPointInPath(path,u+o.w*HALF,v+o.h*HALF)||ctx.isPointInStroke(path,u+o.w*HALF,v+o.h*HALF)
}

function bounds(items:Item[],ink:Shape[]){
 if(items.length===ONE&&!ink.length)return area(items[ZERO]!)
 let out:Box|undefined
 each(items,o=>out=out?union(out,extent(o)):extent(o))
 each(ink,s=>out=out?union(out,s.bounds):s.bounds)
 return out
}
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
 private pointer:number|undefined
 private pending:PointerEvent|undefined
 private vertex:Item|undefined
 private direct=false
 private generation:number=ZERO
 private chromeBottom:number=ZERO
 private drawn=''
 private line:ReturnType<typeof lineControls>
 private hitCanvas=document.createElement('canvas').getContext('2d')!
 private get single(){return this.items.length===ONE&&!this.ink.length?this.items[ZERO]:undefined}
 private get tolerance(){return this.v.snapshot.effective['input.gestures.dragSlopPx']/this.v.cam.zoom}
 private contains(p:Point){
  const b=this.initial
  return this.single?hit(this.single,p,ZERO):!!b&&b.left<=p.x&&p.x<=b.right&&b.top<=p.y&&p.y<=b.bottom
 }
 constructor(readonly v:Studio,private source:()=>Item[],readonly preview:TransformPreview,readonly finishEdit:(edit:Transform,w:number,h:number)=>Promise<void>,readonly fail:Report,readonly reshape:(o:Item,next:Item)=>void){
  const input=v.root.querySelector<HTMLElement>('.lui-ink')!
  const signal=v.scope.signal
  // Measure only on layout changes. Pointer frames use the cached clearance.
  const dock=v.root.querySelector('.dock'),rail=v.root.querySelector('header.rail')
  const measure=()=>{
   this.chromeBottom=Math.max(dock?.getBoundingClientRect().bottom??ZERO,rail?.getBoundingClientRect().bottom??ZERO)
   this.drawn=''
  }
  const layout=new ResizeObserver(measure)
  layout.observe(v.root)
  if(dock)layout.observe(dock)
  if(rail)layout.observe(rail)
  const focus=new MutationObserver(measure)
  focus.observe(document.body,{attributes:true,attributeFilter:['class']})
  v.scope.own(()=>{layout.disconnect();focus.disconnect()})
  input.addEventListener('contextmenu',e=>{
   e.preventDefault()
   if(this.pointer!==undefined)return
   const p=this.pos(e)
   if(this.contains(p)){this.menu();return}
   this.activate()
   void this.pick([p]).then(()=>this.menu()).catch(fail)
  },{signal})
  const context=$('context')
  context.addEventListener('pointerdown',e=>{
   const el=(e.target as HTMLElement).closest<HTMLElement>('[data-handle]')
   if(!el||e.button!==ZERO||this.pointer!==undefined)return
   const pen=this.v.snapshot.effective['input.stylus.penOnly']
   if(e.pointerType==='touch'&&(pen==='on'||pen==='auto'&&document.documentElement.dataset.stylus==='seen'))return
   e.preventDefault();el.setPointerCapture(e.pointerId);this.begin(e,el.dataset.handle)
  },{signal})
  context.addEventListener('pointermove',e=>this.move(e),{signal})
  context.addEventListener('pointerup',e=>this.finish(e),{signal})
  const lost=(e:PointerEvent)=>{if(this.pointer===e.pointerId)this.cancel()}
  context.addEventListener('pointercancel',lost,{signal})
  context.addEventListener('lostpointercapture',lost,{signal})
  document.addEventListener('keydown',e=>{
   if(e.key!=='Escape'||v.tools.route!==this||document.querySelector('dialog:modal'))return
   if(!this.initial&&!this.path.length)return
   e.preventDefault();e.stopImmediatePropagation()
   if(this.path.length)this.cancel();else this.clear()
  },{signal,capture:true})
  window.addEventListener('blur',()=>{if(this.path.length)this.cancel()},{signal})
  v.services.frames.observe(v.scope,()=>{
   if(v.tools.route!==this)return
   if(this.pending){
    const e=this.pending;this.pending=undefined
    try{this.render(e)}catch(err){this.cancel();this.fail(err)}
   }else if(this.initial&&!this.path.length)this.draw(this.initial)
  })
 }
 pos(e:MouseEvent){return this.v.cam.doc({x:e.clientX,y:e.clientY})}
 private highlight(on:boolean){
  const b=this.v.root.querySelector<HTMLButtonElement>('[data-do=select]')
  if(b)b.ariaPressed=String(on)
  const tool=this.v.tools.selected
  const pen=this.v.root.querySelector<HTMLButtonElement>('[data-tool="'+(tool==='ball'?'pen':tool)+'"]')
  if(pen)pen.ariaPressed=String(!on)
  this.v.root.classList.toggle('selecting',on)
 }
 activate(){
  if(this.v.tools.route===this)return
  this.v.tools.route?.deselect()
  this.v.tools.dismissSize()
  this.v.tools.route=this
  this.highlight(true)
 }
 deselect(){
  this.v.tools.route=undefined;this.clear();this.highlight(false)
 }
 private reset(){
  this.pointer=undefined;this.pending=undefined;this.drag=undefined;this.path=[];this.vertex=undefined
 }
 clear(){
  this.preview.restore();this.reset()
  this.generation++;this.items=[];this.ink=[];this.initial=undefined
  $('context')?.replaceChildren()
 }
 cancelActive(){if(this.pointer!==undefined)this.cancel()}
 cancel(){this.preview.restore();this.reset();this.update()}
 selected(){return !!this.initial}
 menu(){
  if(this.initial)$('context').querySelector<HTMLButtonElement>('[data-do=properties]')?.click()
  else $('desk').querySelector<HTMLButtonElement>('[data-do=insert]')?.click()
 }
 select(items:Item[],ink:Shape[]=[]){
  this.generation++;this.items=items;this.ink=ink;this.update()
 }
 update(){
  this.initial=bounds(this.items,this.ink);this.drawn=''
  if(!this.initial){this.clear();return}
  $('context').innerHTML=`<span class="lineX" hidden></span><span class="lineY" hidden></span><div class="quick"><button hidden data-do="quickEdit"></button>${button('properties','more','Selection properties')}${button('delete','trash','Delete selection')}</div><div class="selection" id="selection"><span class="rotate" data-handle="rotate" title="Rotate">↻</span><span data-handle="size" class="resize" title="Resize">↘</span><small></small></div>`
  this.draw(this.initial)
  this.line=this.ink.length===ONE&&!this.items.length?lineControls($('selection'),this.ink[ZERO]!,this.v.snapshot.effective):undefined
  if(this.single)joints($('selection'),this.single,true)
 }
 private draw(b:Box,angle=ZERO as number,info=''){
  const cam=this.v.cam,turn=angle+(this.single?.angle??ZERO)
  const dx=b.left*cam.zoom+cam.x,dy=b.top*cam.zoom+cam.y
  const w=Math.max(ONE,(b.right-b.left)*cam.zoom),h=Math.max(ONE,(b.bottom-b.top)*cam.zoom)
  const transform='translate('+dx+'px,'+dy+'px) rotate('+turn+'deg)'
  const key=transform+w+'x'+h+info
  if(this.drawn===key)return
  const el=$('selection')
  if(!el)return
  this.drawn=key
  Object.assign(el.style,{width:w+'px',height:h+'px',transform})
  el.style.setProperty('--counter',-turn+'deg')
  // The menu stays upright and on screen, independent of the object frame.
  const quick=$('context').querySelector<HTMLElement>('.quick')!
  const pad=cfg['ui.ux.spacingPx'],button=cfg['ui.ux.touchTargetPx'],safe=button+pad
  const a=rad(turn),cx=dx+w*HALF,cy=dy+h*HALF
  const top=cy-(Math.abs(w*Math.sin(a))+Math.abs(h*Math.cos(a)))*HALF
  const bottom=cy+(cy-top),side=cx+Math.abs(w*Math.cos(a))*HALF+Math.abs(h*Math.sin(a))*HALF
  const x=Math.max(pad,Math.min(innerWidth-TWO*safe,side))
  const floor=this.chromeBottom+pad,limit=innerHeight-safe*TWO
  const y=top-safe<floor&&bottom+pad<=limit?Math.min(limit,bottom+safe):top-safe
  quick.style.transform='translate('+x+'px,'+Math.min(limit,Math.max(floor,y))+'px)'
  el.classList.toggle('inner-rotate',cy-(h*HALF+safe)*Math.cos(a)<floor&&h>safe*TWO)
  el.querySelector('small')!.textContent=info
 }
 begin(e:PointerEvent,handle=''){
  if(this.pointer!==undefined)return
  const p=this.pos(e)
  this.v.cam.fling(ZERO,ZERO)
  this.started=e.timeStamp;this.generation++;this.path=[p];this.x=this.y=ONE;this.pointer=e.pointerId
  this.direct=false
  this.mode=handle||(this.contains(p)?'move':'lasso')
  if(this.mode==='lasso'){
   const top=choose(this.source(),o=>hit(o,p,this.tolerance,this.hitCanvas)).at(-ONE)
   if(top){this.direct=true;this.select([top]);this.mode='move'}
   else $('context').replaceChildren()
  }
 }
 move(e:PointerEvent){
  if(e.pointerId!==this.pointer)return
  if(this.mode==='lasso'&&this.path.length<cfg['runtime.limits.maxIterations'])add(this.path,this.pos(e))
  this.pending=e;this.v.services.frames.request()
 }
 private render(e:PointerEvent){
  const p=this.pos(e),q=this.path[ZERO]!,b=this.initial
  if(!this.drag&&!this.vertex&&Math.hypot(p.x-q.x,p.y-q.y)<(this.mode==='move'||this.mode==='lasso'?this.tolerance:ONE/this.v.cam.zoom))return
  if(this.mode==='lasso'||!b){
   const cam=this.v.cam
   if(!$('context').querySelector('.lasso'))$('context').innerHTML='<svg class="lasso"><polygon/></svg>'
   $('context').querySelector('polygon')!.setAttribute('points',transform(this.path,z=>(z.x*cam.zoom+cam.x)+','+(z.y*cam.zoom+cam.y)).join(' '))
   return
  }
  const c=center(b),w=Math.max(ONE,b.right-b.left),h=Math.max(ONE,b.bottom-b.top)
  let dx=p.x-q.x,dy=p.y-q.y,angle:number=ZERO,info='',scale:number=ONE
  $('selection').classList.add('transforming')
  if(this.mode.startsWith('joint-')&&this.single){
   const next={...this.single}
   reshape(next,nodes(next),Number(this.mode.split('-')[ONE]),dx,dy)
   this.vertex=next
   this.preview.objects(this.items,[next])
   joints($('selection'),next)
   this.draw(area(next),next.angle-this.single.angle,Math.round(next.w)+' × '+Math.round(next.h))
   return
  }
  if(this.line&&this.mode.startsWith('line-')){
   const next=this.line(this.mode==='line-start',c,dx,dy)
   angle=next.angle;dx=next.dx;dy=next.dy
   scale=this.x=this.y=next.scale
   info=Math.round(w*scale)+' × '+Math.round(h*scale)
  }else if(this.mode==='rotate'){
   angle=Math.atan2(p.y-c.y,p.x-c.x)-Math.atan2(q.y-c.y,q.x-c.x)
   dx=dy=ZERO;info=Math.round((this.single?.angle??ZERO)+deg(angle))+'°'
  }else if(this.mode==='size'){
   const min=cfg['ui.ux.spacingPx'],a=rad(this.single?.angle??ZERO),cos=Math.cos(a),sin=Math.sin(a)
   const u=dx*cos+dy*sin,v=dy*cos-dx*sin
   this.x=Math.max(min,w+u)/w;this.y=Math.max(min,h+v)/h
   const kind=this.single?.kind
   const proportional=kind==='Image'?!e.shiftKey:e.shiftKey||kind==='Square'||kind==='Circle'||kind==='Card'
   if(this.ink.length||this.items.length>ONE||proportional){
    this.x=this.y=Math.max(min/Math.max(w,h),ONE+(w*u+h*v)/(w*w+h*h))
   }
   const ex=w*(this.x-ONE)*HALF,ey=h*(this.y-ONE)*HALF
   dx=ex*cos-ey*sin;dy=ex*sin+ey*cos;scale=this.x
   info=Math.round(w*this.x)+' × '+Math.round(h*this.y)
  }else{
   const cam=this.v.cam,slop=this.v.snapshot.effective['tools.lasso.snapDistancePx']/cam.zoom
   const moving=this.single?extent(this.single):b
   let gx:number|undefined,gy:number|undefined,nx=slop,ny=slop
   const startX=dx,startY=dy
   const selected=new Set(this.items)
   each(this.source(),o=>{
    if(selected.has(o))return
    const target=extent(o)
    each([ZERO,HALF,ONE],f=>{
     const tx=target.left+(target.right-target.left)*f,ty=target.top+(target.bottom-target.top)*f
     const check=(u:number)=>{
      const x=tx-(moving.left+(moving.right-moving.left)*u),y=ty-(moving.top+(moving.bottom-moving.top)*u)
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
  this.drag={ids:this.drag?.ids??transform(this.ink,i=>i.source.id),cx:c.x,cy:c.y,dx,dy,angle,scale}
  const d=this.drag
  if(this.line&&this.mode.startsWith('line-'))d.width=this.ink[ZERO]!.source.style.width
  if(this.items.length)this.preview.objects(this.items,transform(this.items,o=>project(o,d,this.x,this.y)))
  this.preview.ink(this.ink,b,d)
  this.draw({left:c.x+dx-w*this.x*HALF,right:c.x+dx+w*this.x*HALF,top:c.y+dy-h*this.y*HALF,bottom:c.y+dy+h*this.y*HALF},deg(angle),info)
 }
 finish(e:PointerEvent){
  if(this.pointer!==e.pointerId)return
  const path=this.path,q=path[ZERO]!
  if(this.mode!=='lasso'){
   try{this.render(e)}catch(err){this.cancel();this.fail(err);return}
  }else if(path.length<cfg['runtime.limits.maxIterations'])add(path,this.pos(e))
  const vertex=this.vertex,d=this.drag
  this.reset()
  if(vertex&&this.single){
   this.preview.committed();this.reshape(this.single,vertex)
  }else if(d){
   void this.finishEdit(d,this.x,this.y).catch(err=>{this.cancel();this.fail(err)})
  }else{
   const hold=e.pointerType!=='mouse'&&e.timeStamp-this.started>=this.v.snapshot.effective['input.gestures.holdMs']&&
    Math.hypot(this.pos(e).x-q.x,this.pos(e).y-q.y)<=this.tolerance
   if(this.mode==='lasso'||this.direct&&this.single&&cutOf(this.single)<this.v.nextInk())void this.pick(path).then(()=>{if(hold)this.menu()}).catch(this.fail)
   else if(hold)this.menu()
   else if(!this.direct&&this.mode==='move'&&this.single&&['Text','Equation'].includes(this.single.kind))$('context').querySelector<HTMLButtonElement>('[data-do=quickEdit]')?.click()
  }
 }
 async pick(path:Point[]){
  const g=++this.generation,q=path[ZERO]!,ctx=this.hitCanvas,loop=new Path2D()
  let b=box(q,q,ZERO)
  each(path,p=>{b=union(b,box(p,p,ZERO));loop.lineTo(p.x,p.y)})
  const tolerance=this.tolerance
  const tap=Math.hypot(b.right-b.left,b.bottom-b.top)<tolerance
  const inside=(p:Point)=>tap?Math.hypot(p.x-q.x,p.y-q.y)<=tolerance:ctx.isPointInPath(loop,p.x,p.y)
  const items=choose(this.source(),o=>tap?hit(o,q,tolerance,this.hitCanvas):inside(center(area(o))))
  const front=tap?items.at(-ONE):undefined
  if(front&&cutOf(front)>=this.v.nextInk()){this.select([front]);return}
  const ink=(await this.v.ink.send({kind:'region',box:tap?box(q,q,tolerance):b})).shapes??[]
  if(g!==this.generation||this.v.scope.signal.aborted)return
  const matches=choose(ink,s=>{
   const n=s.source.count
   const step=Math.max(ONE,Math.ceil(n/cfg['runtime.limits.maxQueryCandidates']))
   let yes=false
   each(Array.from({length:Math.ceil(n/step)},(_,i)=>i*step),i=>{
    if(yes||choose(s.cuts,c=>c[ZERO]<=i&&i<=c[ONE]).length)return
    const a=point(s.source,i)
    const width=s.source.style.width*HALF
    yes=inside(a)||tap&&(Math.hypot(a.x-q.x,a.y-q.y)<=tolerance+width||
     i>ZERO&&!choose(s.cuts,c=>c[ZERO]<i&&c[ONE]>i-step).length&&!!capsule(point(s.source,i-step),a,{a:q,b:q,r:tolerance},tolerance+width))
   })
   return yes
  })
  if(g!==this.generation||this.v.scope.signal.aborted)return
  if(!tap){this.select(items,matches);return}
  let selected:Shape|undefined
  inOrder(items,matches,()=>{selected=undefined},s=>{selected=s})
  if(selected)this.select([],[selected])
  else this.select(front?[front]:[])
 }
}
