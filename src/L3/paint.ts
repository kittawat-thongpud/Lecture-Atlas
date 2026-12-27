import {type Values,ZERO,ONE,TWO,HALF,INK_CHUNK} from '../L1/generated/registry.js'
import {type Clock,Bound,visit} from '../L1/bounds.js'
import {type Stroke,type Point,footprint,point} from './ink.js'
import type {Cut,Shape} from './edit.js'
export type CanvasPort=CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D
function interpolate(p:Point,q:Point,t:number){return {x:p.x+(q.x-p.x)*t,y:p.y+(q.y-p.y)*t}}
function piece(c:CanvasPort,p:Point,q:Point,lo:number,hi:number){
  const a=interpolate(p,q,lo),b=interpolate(p,q,hi)
  c.moveTo(a.x,a.y);c.lineTo(b.x,b.y)
}
export function paint(c:CanvasPort,s:Stroke,cuts:readonly Cut[],v:Values,now:Clock,from:number=ZERO,until:number=s.count){
  if(!until||from>=until)return
  const constant=s.style.tool==='ball'||s.style.tool==='marker'
  const end=Math.min(until,s.count),limit=v['runtime.limits.maxIterations']
  const deadline=now()+v['runtime.limits.hostTimeoutMs']
  const groups=new Bound(v['runtime.limits.maxCursorsPerJob'],deadline,now)
  c.lineCap='round';c.lineJoin='round';c.strokeStyle=s.style.color
  c.lineWidth=s.style.width;c.globalAlpha=s.style.opacity
  c.beginPath()
  let first=point(s,from),cut:number=ZERO
  if(end===ONE&&!cuts.length){
    c.fillStyle=s.style.color;c.arc(first.x,first.y,footprint(s,ZERO,v).width*HALF,ZERO,TWO*Math.PI);c.fill()
  }
  if(constant)c.moveTo(first.x,first.y)
  let index=from+ONE,part:number=ZERO
  const parts=Math.ceil((end-index)/INK_CHUNK)
  for(;part<parts&&groups.take();part++){
    const stop=Math.min(end,index+INK_CHUNK),steps=new Bound(limit,deadline,now)
    for(;index<stop&&steps.take();index++){
      const next=point(s,index)
      if(!constant){
        const style=footprint(s,index,v)
        c.lineWidth=style.width;c.globalAlpha=style.alpha;c.beginPath()
      }
      if(!cuts.length){
        if(!constant)c.moveTo(first.x,first.y)
        c.lineTo(next.x,next.y)
      }else{
        const edge=index-ONE
        let start:number=ZERO
        for(;cut<cuts.length&&steps.take();cut++){
          const [a,b]=cuts[cut]!
          if(a>=index)break
          if(b<=edge)continue
          if(a>edge+start)piece(c,first,next,start,a-edge)
          start=Math.max(start,b-edge)
          if(b>index)break
        }
        if(start<ONE)piece(c,first,next,start,ONE)
      }
      if(!constant)c.stroke()
      first=next
    }
    if(index<stop)throw Error('Raster chunk deadline')
  }
  if(index!==end)throw Error('Raster overflow')
  if(constant)c.stroke()
  c.globalAlpha=ONE
}

// One lazy scratch tile per batch. Destination-out must never touch paper,
// other strokes (including newer ink), artwork, or the PDF underneath.
export class MaskPainter {
  private scratch:OffscreenCanvas|undefined
  constructor(private readonly target:CanvasPort,private readonly v:Values,private readonly now:Clock){}
  draw(shape:Shape){
    const {mask,source,cuts}=shape,c=this.target
    if(!mask){paint(c,source,cuts,this.v,this.now);return}
    const scratch=this.scratch??=new OffscreenCanvas(c.canvas.width,c.canvas.height)
    const ctx=scratch.getContext('2d')!
    ctx.resetTransform();ctx.clearRect(ZERO,ZERO,scratch.width,scratch.height)
    ctx.setTransform(c.getTransform())
    ctx.globalCompositeOperation='source-over'
    paint(ctx,source,mask.gaps,this.v,this.now)
    ctx.globalCompositeOperation='destination-out'
    ctx.strokeStyle=ctx.fillStyle='black'
    ctx.globalAlpha=ONE
    const g=new Bound(this.v['runtime.limits.maxIterations'],this.now()+this.v['runtime.limits.hostTimeoutMs'],this.now)
    let radius:number=ZERO
    ctx.beginPath()
    visit(mask.path,g,s=>{
      if(s.a.x===s.b.x&&s.a.y===s.b.y){
        if(radius)ctx.stroke()
        ctx.beginPath()
        ctx.arc(s.a.x,s.a.y,s.r,ZERO,TWO*Math.PI);ctx.fill()
        ctx.beginPath()
        return
      }
      if(s.r!==radius){
        if(radius){ctx.stroke();ctx.beginPath()}
        radius=s.r;ctx.lineWidth=TWO*radius
      }
      ctx.moveTo(s.a.x,s.a.y);ctx.lineTo(s.b.x,s.b.y)
    })
    ctx.stroke()
    c.save();c.resetTransform();c.drawImage(scratch,ZERO,ZERO);c.restore()
  }
  close(){
    if(this.scratch){this.scratch.width=ZERO;this.scratch.height=ZERO;this.scratch=undefined}
  }
}
