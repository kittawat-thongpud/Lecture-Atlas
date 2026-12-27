import {ONE,TWO,ZERO,STRIDE} from '../L1/generated/registry.js'
import {type Bound,visit} from '../L1/bounds.js'
import {distanceSquared,type Transform,type Sweep} from './geometry.js'
import type {Point} from './ink.js'
export type Cut=readonly [number,number]

// Centre-line cuts support hit tests and vector export. A point eraser
// additionally needs its actual swept disc to preserve partially erased edges.
export interface Mask {path:Sweep[];gaps:readonly Cut[]}
// A capsule is convex. Both endpoint discs being inside the old sweep
// guarantees that a repeated tap/drag cannot change the visible ink.
export function covers(s:Sweep,p:Point,r:number){
  const margin=s.r-r
  return margin>=ZERO&&distanceSquared(p,s.a,s.b)<=margin*margin
}
export function alreadyErased(mask:Mask,s:Sweep,g:Bound){
  let i:number=ZERO
  for(;i<mask.path.length&&g.take();i++){
    const old=mask.path[mask.path.length-ONE-i]!
    if(covers(old,s.a,s.r)&&covers(old,s.b,s.r))return true
  }
  if(i!==mask.path.length)throw Error('Point mask scan')
  return false
}
export function appendSweep(mask:Mask,s:Sweep,limit:number){
  const path=mask.path,last=path.at(-ONE)
  if(last===s||last&&covers(last,s.a,s.r)&&covers(last,s.b,s.r))return
  if(last&&last.r===s.r&&last.b.x===s.a.x&&last.b.y===s.a.y&&distanceSquared(s.a,last.a,s.b)===ZERO){
    // Straight runs, including the initial stationary contact, need one capsule.
    path[path.length-ONE]={a:last.a,b:s.b,r:s.r}
    return
  }
  if(path.length>=limit)throw Error('Point mask limit')
  path[path.length]=s
}
export function maskBytes(mask?:Mask){
  return mask?STRIDE*(mask.path.length*TWO+mask.gaps.length):ZERO
}
export function transformMask(mask:Mask,t:Transform,g:Bound):Mask{
  const cos=Math.cos(t.angle)*t.scale,sin=Math.sin(t.angle)*t.scale
  const move=(p:Point)=>({
    x:t.cx+t.dx+(p.x-t.cx)*cos-(p.y-t.cy)*sin,
    y:t.cy+t.dy+(p.x-t.cx)*sin+(p.y-t.cy)*cos
  })
  const path:Sweep[]=[]
  visit(mask.path,g,s=>{path[path.length]={a:move(s.a),b:move(s.b),r:s.r*t.scale}})
  return {path,gaps:mask.gaps}
}
