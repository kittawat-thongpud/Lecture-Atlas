import {ZERO,ONE,TWO,HALF,SIDES_PENTAGON,SIDES_HEXAGON,SIDES_OCTAGON,SIDES_TRIANGLE as THREE,type Values} from '../L1/generated/registry.js'
import {validationSlice,visit,type Clock} from '../L1/bounds.js'
import type {Point} from './ink.js'

const distance=(a:Point,b:Point)=>Math.hypot(b.x-a.x,b.y-a.y)
// Bounded split at the worst point on each span. Distance to the segment also detects a reversing arrow head.
export function corners(points:Point[],extent:number,v:Values,now:Clock,put:(i:number,x:number,y:number)=>void){
 const end=points.length-ONE,first=points[ZERO]!,last=points[end]!
 const minimum=v['tools.shape.minSideRatio'],closed=distance(first,last)<=extent*minimum
 if(extent<v['tools.shape.snapDistancePx']||points.length<THREE)return
 const edges=[ZERO,end],limit=SIDES_OCTAGON+ONE,guard=validationSlice(now)
 for(let pass:number=ZERO;pass<limit&&guard.take();pass++){
  let span:number=ONE,split:number=ZERO,max:number=ZERO
  visit(points,validationSlice(now),(p,i)=>{
   if(i>edges[span]!)span++
   const a=points[edges[span-ONE]!]!,b=points[edges[span]!]!,dx=b.x-a.x,dy=b.y-a.y
   const fraction=Math.max(ZERO,Math.min(ONE,((p.x-a.x)*dx+(p.y-a.y)*dy)/Math.max(ONE,dx*dx+dy*dy)))
   const dist=Math.hypot(p.x-a.x-dx*fraction,p.y-a.y-dy*fraction)
   if(dist>max){split=i;max=dist}
  })
  const sides=edges.length-ONE
  const required=!closed?v['tools.shape.arrowSimilarity']:sides===THREE?v['tools.shape.triangleSimilarity']:
   sides===SIDES_PENTAGON?v['tools.shape.pentagonSimilarity']:sides===SIDES_HEXAGON?v['tools.shape.hexagonSimilarity']:v['tools.shape.polygonSimilarity']
  if(max<=extent*(ONE-required)*HALF*HALF)break
  if(!split||edges.includes(split)||sides>=SIDES_OCTAGON)return
  let j=edges.length
  visit(edges.slice().reverse(),validationSlice(now),(index)=>{if(index>split){edges[j]=index;j-=ONE}})
  edges[j]=split
 }
 const n=edges.length-ONE
 if(closed){
  if(n<THREE||n>SIDES_OCTAGON)return
  let ok=true
  visit(edges,validationSlice(now),(id,i)=>{
   if(i&&distance(points[edges[i-ONE]!]!,points[id]!)<extent*minimum)ok=false
  })
  if(!ok)return
 }else{
  if(n<THREE||n>SIDES_PENTAGON)return
  const tip=points[edges[ONE]!]!,len=distance(first,tip)
  if(len<extent*(ONE-minimum))return
  let left=false,right=false,valid=true
  visit(edges.slice(TWO),validationSlice(now),id=>{
   const b=points[id]!,x=b.x-tip.x,y=b.y-tip.y,dx=tip.x-first.x,dy=tip.y-first.y
   if(Math.hypot(x,y)>len*HALF)valid=false
   if((dx*x+dy*y)<ZERO){const cross=dx*y-dy*x;left ||=cross>ZERO;right ||=cross<ZERO}
  })
  if(!valid||!left||!right)return
 }
 let j:number=ONE
 visit(points,validationSlice(now),(_,i)=>{
  if(i>edges[j]!)j++
  const from=edges[j-ONE]!,to=edges[j]!,a=points[from]!,b=closed&&to===end?first:points[to]!,u=(i-from)/(to-from)
  put(i,a.x+(b.x-a.x)*u,a.y+(b.y-a.y)*u)
 })
}
