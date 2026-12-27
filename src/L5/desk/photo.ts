import {ZERO,ONE,TWO,HALF,defaults as cfg} from '../../L1/generated/registry.js'
import {each,transform} from '../../L4/library/catalog.js'
import {demand} from '../../L1/storage/db.js'
import {image} from './art.js'
import {asBlob} from './imports.js'
import type {Form} from './ports.js'
import {$} from './icons.js'
import {modal} from './ui.js'
import {browserFrames} from '../../L1/scheduler.js'
import {Bound} from '../../L1/bounds.js'

export async function editImage(blob:Blob,form:Form,apply:(result:Blob)=>Promise<void>){
 const img=await image(blob)
 const square=()=>[{x:ZERO as number,y:ZERO as number},{x:ONE as number,y:ZERO as number},{x:ONE as number,y:ONE as number},{x:ZERO as number,y:ONE as number}]
 const crop=square(),quad=square()
 let points=crop
 const section=()=>{
  const left=crop[ZERO]!,right=crop[TWO]!
  const w=Math.round(img.width*(right.x-left.x)),h=Math.round(img.height*(right.y-left.y))
  demand(w>ZERO&&h>ZERO,'Drag opposite corners apart')
  return {x:left.x*img.width,y:left.y*img.height,w,h}
 }
 const now=()=>performance.now()
 const render=(canvas:HTMLCanvasElement,correct:boolean,full=false)=>{
  const src=section()
  const k=full?ONE:Math.min(ONE,cfg['render.pipeline.tileSizePx']*TWO/Math.max(src.w,src.h))
  const w=canvas.width=Math.max(ONE,Math.round(src.w*k)),h=canvas.height=Math.max(ONE,Math.round(src.h*k))
  const ctx=canvas.getContext('2d',{willReadFrequently:true})!
  ctx.drawImage(img,src.x,src.y,src.w,src.h,ZERO,ZERO,w,h)
  if(!correct)return
  // Inverse projective map from the unit rectangle into the four selected corners.
  const [a,b,c,d]=quad as [typeof quad[number],typeof quad[number],typeof quad[number],typeof quad[number]]
  const ux=b.x-c.x,uy=b.y-c.y,vx=d.x-c.x,vy=d.y-c.y
  const dx=a.x-b.x+c.x-d.x,dy=a.y-b.y+c.y-d.y,det=ux*vy-uy*vx
  const g=(dx*vy-dy*vx)/det,f=(ux*dy-uy*dx)/det
  demand(det<ZERO&&ONE+g>ZERO&&ONE+f>ZERO&&ONE+g+f>ZERO,'Avoid crossing corners')
  const ax=(ONE+g)*b.x-a.x,bx=(ONE+f)*d.x-a.x,ay=(ONE+g)*b.y-a.y,by=(ONE+f)*d.y-a.y
  const source=new Uint32Array(ctx.getImageData(ZERO,ZERO,w,h).data.buffer)
  const result=ctx.createImageData(w,h),dest=new Uint32Array(result.data.buffer)
  const deadline=now()+cfg['runtime.limits.hostTimeoutMs'],rows=new Bound(h,deadline,now)
  let y:number=ZERO
  for(;y<h&&rows.take();y++){
   const v=(y+HALF)/h,row=new Bound(w,deadline,now)
   let x:number=ZERO
   for(;x<w&&row.take();x++){
    const u=(x+HALF)/w,z=ONE+u*g+v*f
    const ix=Math.min(w-ONE,Math.floor(w*(a.x+u*ax+v*bx)/z))
    const iy=Math.min(h-ONE,Math.floor(h*(a.y+u*ay+v*by)/z))
    dest[y*w+x]=source[iy*w+ix]!
   }
   demand(x===w,'Image processing time limit')
  }
  demand(y===h,'Image processing time limit')
  ctx.putImageData(result,ZERO,ZERO)
 }
 const view=document.createElement('canvas'),out=document.createElement('canvas')
 const factor=Math.min(ONE,cfg['render.pipeline.tileSizePx']*TWO/Math.max(img.width,img.height))
 view.width=out.width=Math.round(img.width*factor);view.height=out.height=Math.round(img.height*factor)
 let perspective=false,selected=ZERO as number,dirty=false
 const draw=()=>{
  dirty=false
  const c=view.getContext('2d',{willReadFrequently:true})!
  if(perspective)render(view,false)
  else{view.width=Math.round(img.width*factor);view.height=Math.round(img.height*factor);c.drawImage(img,ZERO,ZERO,view.width,view.height)}
  const {width:w,height:h}=view
  c.strokeStyle='#4189ff';c.lineWidth=TWO;c.beginPath()
  each(points,p=>c.lineTo(p.x*w,p.y*h));c.closePath();c.stroke()
  each(points,p=>{c.beginPath();c.arc(p.x*w,p.y*h,cfg['ui.ux.spacingPx'],ZERO,TWO*Math.PI);c.fillStyle='white';c.fill();c.stroke()})
  if(perspective)try{render(out,true)}catch{out.width=w}
 }
 form('Edit image','<label><input type="checkbox" id="perspective"> Perspective</label><p>Drag a corner to adjust the crop.</p><div class="photo" id="photo"></div>','Apply',async()=>{
  const result=document.createElement('canvas');render(result,perspective,true);await apply(await asBlob(result))
 })
 $('photo').append(out,view);out.hidden=true
 $('perspective').onchange=()=>{try{section()}catch{($('perspective') as HTMLInputElement).checked=false;return}
  perspective=!perspective;out.hidden=!perspective;points=perspective?quad:crop;draw()}
 const pos=(ev:PointerEvent)=>{const r=view.getBoundingClientRect();return {x:Math.max(ZERO,Math.min(ONE,(ev.clientX-r.left)/r.width)),y:Math.max(ZERO,Math.min(ONE,(ev.clientY-r.top)/r.height))}}
 view.onpointerdown=ev=>{
  view.setPointerCapture(ev.pointerId)
  const q=pos(ev),ds=transform(points,p=>Math.hypot(q.x-p.x,q.y-p.y))
  selected=ds.indexOf(Math.min(...ds))
 }
 view.onpointermove=ev=>{
  if(!view.hasPointerCapture(ev.pointerId))return
  const old=points[selected]!,q=pos(ev)
  if(!perspective){
   const other=points[selected^TWO]!
   if((old.x-other.x)*(q.x-other.x)<=ZERO||(old.y-other.y)*(q.y-other.y)<=ZERO)return
  }
  points[selected]=q
  if(!perspective){
   points[selected^ONE]!.y=q.y
   points[selected^(TWO+ONE)]!.x=q.x
  }
  if(!dirty){dirty=true;browserFrames(window).reserve(draw)}
 }
 draw()
}
