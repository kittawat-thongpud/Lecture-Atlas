import {ZERO,ONE,TWO,HALF,PCT,RIGHT_DEG,defaults as cfg,SIDES_PENTAGON,SIDES_HEXAGON,SIDES_HEPTAGON,SIDES_OCTAGON} from '../../L1/generated/registry.js'
import {each,transform,type Item} from '../../L4/library/catalog.js'
import type {Point} from '../../L3/ink.js'
export const shapeKinds=()=>['Line','Arrow','Double arrow','Rectangle','Square','Ellipse','Circle','Semicircle','Triangle','Trapezoid','Diamond','Parallelogram','Quadrilateral','Pentagon','Hexagon','Heptagon','Octagon','Star']
const axis=(o:Item)=>['Ellipse','Circle','Semicircle','Rectangle','Square'].includes(o.kind)
const arrow=(o:Item)=>['Line','Arrow','Double arrow'].includes(o.kind)
function nodes(o:Item):Point[]{
 if(o.nodes)return structuredClone(o.nodes)
 const a=cfg['tools.shape.minSideRatio']
 if(axis(o))return [{x:HALF,y:HALF},{x:ONE,y:HALF},{x:HALF,y:ONE}]
 if(arrow(o))return [{x:ZERO,y:HALF},{x:ONE,y:HALF}]
 if(o.kind==='Triangle')return [{x:HALF,y:ZERO},{x:ONE,y:ONE},{x:ZERO,y:ONE}]
 if(o.kind==='Trapezoid'||o.kind==='Parallelogram'||o.kind==='Quadrilateral'){
  const k=o.kind==='Quadrilateral'?ZERO:a
  return [{x:k,y:ZERO},{x:o.kind==='Trapezoid'?ONE-k:ONE,y:ZERO},{x:o.kind==='Parallelogram'?ONE-k:ONE,y:ONE},{x:ZERO,y:ONE}]
 }
 const sides:Record<string,number>={Pentagon:SIDES_PENTAGON,Hexagon:SIDES_HEXAGON,Heptagon:SIDES_HEPTAGON,Octagon:SIDES_OCTAGON,Diamond:TWO*TWO,Star:TWO*SIDES_PENTAGON}
 const count=sides[o.kind]??ZERO
 return Array.from({length:count},(_,i)=>{
  const t=TWO*Math.PI*i/count,r=o.kind==='Star'&&i%TWO?HALF*HALF:HALF
  return {x:HALF+r*Math.sin(t),y:HALF-r*Math.cos(t)}
 })
}
export function drawPolygon(c:CanvasRenderingContext2D,o:Item){
 if(!shapeKinds().includes(o.kind))return false
 const w=o.w,h=o.h
 if(['Ellipse','Circle','Semicircle'].includes(o.kind)){
  const semi=o.kind==='Semicircle'
  c.ellipse(w*HALF,semi?h:h*HALF,w*HALF,semi?h:h*HALF,ZERO,semi?Math.PI:ZERO,TWO*Math.PI)
  c.closePath()
 }else if(axis(o))c.rect(ZERO,ZERO,w,h)
 else if(arrow(o)){
  c.moveTo(ZERO,h*HALF);c.lineTo(w,h*HALF)
  const tip=(x:number,d:number)=>{
   const size=Math.min(w*HALF,h*HALF,Math.max(cfg['ui.ux.spacingPx'],o.size*SIDES_HEXAGON))
   c.moveTo(x+size*d,h*HALF-size);c.lineTo(x,h*HALF);c.lineTo(x+size*d,h*HALF+size)
  }
  if(o.kind!=='Line')tip(w,-ONE)
  if(o.kind==='Double arrow')tip(ZERO,ONE)
 }else{
  each(nodes(o),(p,i)=>i?c.lineTo(w*p.x,h*p.y):c.moveTo(w*p.x,h*p.y));c.closePath()
 }
 return true
}
function reshape(o:Item,pts:Point[],index:number,dx:number,dy:number){
 const t=o.angle*Math.PI/(TWO*RIGHT_DEG),cos=Math.cos(t),sin=Math.sin(t),x=dx*cos+dy*sin,y=dy*cos-dx*sin
 if(axis(o)){
  if(index===ZERO){o.x+=dx;o.y+=dy;return}
  const dw=index===ONE?TWO*x:ZERO,dh=index===TWO?TWO*y:ZERO
  if(o.w+dw<ONE||o.h+dh<ONE)return
  o.x-=dw*HALF;o.y-=dh*HALF;o.w+=dw;o.h+=dh
  if(o.kind==='Circle')o.kind='Ellipse'
  if(o.kind==='Square')o.kind='Rectangle'
 }else if(arrow(o)){
  const dir=index?ONE:-ONE,ax=o.w+dir*x,ay=dir*y
  const w=Math.max(ONE,Math.hypot(ax,ay))
  o.x+=(dx+o.w-w)*HALF;o.y+=dy*HALF;o.w=w
  o.angle+=Math.atan2(ay,ax)*TWO*RIGHT_DEG/Math.PI
 }else{
  const raw=transform(pts,(p,i)=>({x:p.x*o.w+(i===index?x:ZERO),y:p.y*o.h+(i===index?y:ZERO)}))
  const xs=transform(raw,p=>p.x),ys=transform(raw,p=>p.y)
  const l=Math.min(...xs),r=Math.max(...xs),top=Math.min(...ys),b=Math.max(...ys)
  const cx=(l+r-o.w)*HALF,cy=(top+b-o.h)*HALF
  o.x+=cx*cos-cy*sin+(o.w-r+l)*HALF;o.y+=cx*sin+cy*cos+(o.h-b+top)*HALF
  o.w=Math.max(ONE,r-l);o.h=Math.max(ONE,b-top)
  o.nodes=transform(raw,p=>({x:(p.x-l)/o.w,y:(p.y-top)/o.h}))
 }
}
export function handles(root:HTMLElement,o:Item,zoom:()=>number,apply:(next:Item)=>void){
 const pts=nodes(o)
 each(pts,(p,i)=>{
  const b=document.createElement('span')
  b.className='joint';b.title=axis(o)?['Move center','Horizontal radius','Vertical radius'][i]!:'Point '+(i+ONE)
  b.style.left=p.x*PCT+'%';b.style.top=p.y*PCT+'%'
  root.append(b)
  let origin:PointerEvent|undefined
  b.onpointerdown=e=>{e.stopPropagation();origin=e;b.setPointerCapture(e.pointerId)}
  b.onpointermove=e=>{
   if(origin)b.style.translate=(e.clientX-origin.clientX)+'px '+(e.clientY-origin.clientY)+'px'
  }
  b.onpointercancel=()=>{origin=undefined;b.style.translate=''}
  b.onpointerup=e=>{
   if(!origin)return
   const dx=e.clientX-origin.clientX,dy=e.clientY-origin.clientY
   b.style.translate='';origin=undefined
   if(!dx&&!dy)return
   const next=structuredClone(o)
   reshape(next,pts,i,dx/zoom(),dy/zoom())
   apply(next)
  }
 })
}
export function shiftLayer(items:Item[],selection:Item[],forward:boolean){
 const order=forward?items.slice().reverse():items.slice(),picked=new Set(selection)
 each(order,(item,i)=>{
  if(i&&picked.has(item)&&!picked.has(order[i-ONE]!)){order[i]=order[i-ONE]!;order[i-ONE]=item}
 })
 return forward?order.reverse():order
}
