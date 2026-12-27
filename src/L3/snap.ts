import {ZERO,ONE,TWO,HALF,INK_CHUNK,type Values} from '../L1/generated/registry.js'
import {type Clock,validationSlice,visit} from '../L1/bounds.js'
import {type Stroke,point,type Point} from './ink.js'

import {corners} from './corners.js'
// Refine only sealed strokes. A failed match keeps every input sample.
export function snap(s:Stroke,v:Values,now:Clock){
 const n=s.count
 if(n<TWO||n>v['runtime.limits.maxIterations'])return
 const points=Array.from({length:n},(_,i)=>point(s,i))
 const a=points[ZERO]!,b=points[n-ONE]!,dx=b.x-a.x,dy=b.y-a.y
 const length=Math.hypot(dx,dy),min=v['tools.shape.snapDistancePx']
 let error:number=ZERO,l=a.x,t=a.y,r=a.x,bottom=a.y
 const walk=(f:(p:Point,i:number)=>void)=>visit(points,validationSlice(now),f)
 walk(p=>{
  error=Math.max(error,Math.abs(dx*(p.y-a.y)-dy*(p.x-a.x)))
  l=Math.min(l,p.x);r=Math.max(r,p.x);t=Math.min(t,p.y);bottom=Math.max(bottom,p.y)
 })
 function put(i:number,x:number,y:number){
  const chunk=s.chunks[Math.floor(i/INK_CHUNK)]!
  chunk.x[i%INK_CHUNK]=x;chunk.y[i%INK_CHUNK]=y
 }
 if(length>min&&error<length*length*(ONE-v['tools.shape.lineSimilarity'])){
  walk((_,i)=>put(i,a.x+dx*i/(n-ONE),a.y+dy*i/(n-ONE)));return
 }
 const w=r-l,h=bottom-t,short=Math.min(w,h),ratio=v['tools.shape.minSideRatio']
 if(short<min||length>short*ratio)return corners(points,Math.max(w,h),v,now,put)
 let radial:number=ZERO,box:number=ZERO,triangle:number=ZERO
 const mid=(r+l)*HALF,center=(t+bottom)*HALF
 walk(p=>{
  const x=(p.x-mid)*TWO/w,y=(p.y-t)/h
  radial+=Math.abs(Math.hypot(x,TWO*y-ONE)-ONE)
  box+=Math.min(ONE-Math.abs(x),y,ONE-y)
  triangle+=Math.min(Math.abs(Math.abs(x)-y),ONE-y)
 })
 if(triangle/n<(ONE-v['tools.shape.triangleSimilarity'])*HALF&&triangle<box){
  walk((p,i)=>{
   const y=(p.y-t)/h,x=(p.x-mid)*TWO/w
   if(ONE-y<Math.abs(Math.abs(x)-y))put(i,p.x,bottom)
   else put(i,mid+(x<ZERO?-ONE:ONE)*w*HALF*y,p.y)
  })
 }else if(radial/n<ONE-v['tools.shape.ellipseSimilarity']){
  walk((p,i)=>{
   const angle=Math.atan2((p.y-center)/h,(p.x-mid)/w)
   put(i,mid+w*HALF*Math.cos(angle),center+h*HALF*Math.sin(angle))
  })
 }else if(box/n<(ONE-v['tools.shape.rectangleSimilarity'])*HALF){
  walk((p,i)=>{
   const side=Math.min(p.x-l,r-p.x),base=Math.min(p.y-t,bottom-p.y)
   if(side<base)put(i,p.x<mid?l:r,p.y)
   else put(i,p.x,p.y<center?t:bottom)
  })
 }else corners(points,Math.max(w,h),v,now,put)
}
