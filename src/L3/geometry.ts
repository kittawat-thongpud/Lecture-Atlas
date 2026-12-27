import {type Point,point,footprint} from './ink.js'
import {type Chunk} from './rtree.js'
import {type Values,ZERO,ONE,HALF} from '../L1/generated/registry.js'
import {type Bound} from '../L1/bounds.js'
export interface Transform {ids:string[];dx:number;dy:number;cx:number;cy:number;scale:number;angle:number;remove?:boolean;color?:string;width?:number;opacity?:number}
export function distanceSquared(p:Point,a:Point,b:Point){
  const x=b.x-a.x,y=b.y-a.y,n=x*x+y*y
  const t=n?Math.max(ZERO,Math.min(ONE,((p.x-a.x)*x+(p.y-a.y)*y)/n)):ZERO
  const dx=a.x+t*x-p.x,dy=a.y+t*y-p.y
  return dx*dx+dy*dy
}
export function crossing(a:Point,b:Point,c:Point,d:Point){
  const x=b.x-a.x,y=b.y-a.y,u=d.x-c.x,v=d.y-c.y
  const delta=x*v-y*u
  if(delta===ZERO)return null
  const ta=((c.x-a.x)*v-(c.y-a.y)*u)/delta
  const tb=((c.x-a.x)*y-(c.y-a.y)*x)/delta
  return ta>=ZERO&&ta<=ONE&&tb>=ZERO&&tb<=ONE?ta:null
}
export function touches(a:Point,b:Point,c:Point,d:Point,r:number){
  return crossing(a,b,c,d)!==null||Math.min(distanceSquared(c,a,b),distanceSquared(d,a,b),distanceSquared(a,c,d),distanceSquared(b,c,d))<=r*r
}
export interface Sweep {a:Point;b:Point;r:number}
export function narrow(run:Chunk,s:Sweep,v:Values,g:Bound,accept:(index:number)=>boolean){
  const {stroke,start,end}=run
  const stop=Math.max(start+ONE,end)
  let a=point(stroke,start),i=start
  for(;i<stop&&g.take();i++){
    const j=Math.min(i+ONE,end),b=point(stroke,j)
    const r=s.r+footprint(stroke,j,v).width*HALF
    if(touches(a,b,s.a,s.b,r)&&accept(i))return true
    a=b
  }
  if(i!==stop)throw Error('Geometry slice')
  return false
}
