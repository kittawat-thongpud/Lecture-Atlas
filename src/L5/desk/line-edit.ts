import {ZERO,ONE,TWO,HALF,PCT,type Values} from '../../L1/generated/registry.js'
import {each,transform} from '../../L4/library/catalog.js'
import {type Shape,type Transform} from '../../L3/edit.js'
import {type Point,point} from '../../L3/ink.js'
import {distanceSquared} from '../../L3/geometry.js'

// Only expose endpoints on intact, straight, constant-width strokes.
// Keep the samples and the ink identity so the eraser and history still work.
export function lineControls(el:HTMLElement,s:Shape,v:Values){
 const {source,bounds:b}=s,n=source.count
 if(s.cuts.length||s.mask||!['ball','marker'].includes(source.style.tool)||
    n<TWO||n>v['runtime.limits.maxIterations'])return
 const a=point(source,ZERO),z=point(source,n-ONE),length=Math.hypot(z.x-a.x,z.y-a.y)
 if(length<=Math.max(v['tools.shape.snapDistancePx'],source.style.width*TWO))return
 const limit=Math.min(length*(ONE-v['tools.shape.lineSimilarity']),source.style.width*HALF)
 const points=Array.from({length:n},(_,i)=>point(source,i))
 let straight=true
 each(points,p=>{if(distanceSquared(p,a,z)>limit*limit)straight=false})
 if(!straight)return
 each([a,z],(p,i)=>{
  const h=document.createElement('span')
  h.dataset.handle=i?'line-end':'line-start';h.className='joint'
  h.title=i?'End point':'Start point'
  h.style.left=(p.x-b.left)*PCT/(b.right-b.left)+'%'
  h.style.top=(p.y-b.top)*PCT/(b.bottom-b.top)+'%'
  el.append(h)
 })
 return (start:boolean,center:Point,dx:number,dy:number)=>{
  const f=start?z:a,p=start?a:z,x=p.x-f.x,y=p.y-f.y
  const scale=Math.max(ONE,Math.hypot(x+dx,y+dy))/length
  const angle=Math.atan2(y+dy,x+dx)-Math.atan2(y,x)
  const u=center.x-f.x,r=center.y-f.y,cos=scale*Math.cos(angle),sin=scale*Math.sin(angle)
  return {scale,angle,dx:u*cos-r*sin-u,dy:r*cos+u*sin-r}
 }
}
export function lineLayer(s:Shape,c:Point){
 const {source}=s
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
 const line=document.createElementNS(svg.namespaceURI,'polyline')
 const pts=Array.from({length:source.count},(_,i)=>point(source,i))
 line.setAttribute('points',transform(pts,p=>(p.x-c.x)+','+(p.y-c.y)).join(' '))
 line.setAttribute('stroke',source.style.color)
 line.setAttribute('stroke-opacity',String(source.style.opacity))
 svg.append(line);svg.classList.add('line-preview')
 return {node:svg,position:(d:Transform)=>{
  svg.style.transform='translate('+(c.x+d.dx)+'px,'+(c.y+d.dy)+'px) rotate('+d.angle+'rad) scale('+d.scale+')'
  line.setAttribute('stroke-width',String(source.style.width/d.scale))
 }}
}
