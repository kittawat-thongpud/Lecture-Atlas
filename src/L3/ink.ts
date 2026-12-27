import {type Values,ZERO,ONE,TWO,HALF,MS,REFERENCE_HZ,RIGHT_DEG,TURN_DEG,INK_CHUNK,STRIDE,PCT,
  NIB_MIN,BRUSH_MIN,SPEED_SCALE,GRAIN_STEP,GRAIN_BIAS,UINT_LEVELS,LEAD_DENSITY} from '../L1/generated/registry.js'
import {type Clock,Bound} from '../L1/bounds.js'

export type Tool='ball'|'pencil'|'marker'|'brush'|'fountain'
export interface Style {tool:Tool; width:number; color:string; opacity:number; seed:number}
export interface Point {x:number;y:number}
export interface Sample extends Point {pressure:number;tiltX:number;tiltY:number;time:number}
export interface Calibration {min:number;max:number}
export interface Channels {
  x:Float32Array; y:Float32Array; dt:Float32Array; pressure:Float32Array; tiltX:Float32Array; tiltY:Float32Array
}
export interface Stroke {
 readonly id:string;readonly z:number;readonly style:Style;readonly start:number
 readonly count:number;readonly chunks:readonly Channels[]
}
export function channels(n:number):Channels {
  const slab=new ArrayBuffer(n*STRIDE)
  let offset:number=ZERO
  const component=()=>{
    const a=new Float32Array(slab,offset,n)
    offset+=a.byteLength
    return a
  }
  return {x:component(),y:component(),dt:component(),pressure:component(),tiltX:component(),tiltY:component()}
}
export function widthKey(tool:Tool|'erase'){
  return tool==='erase'?'tools.eraser.diameter':tool==='marker'?'tools.ink.markerWidth':
    tool==='pencil'?'tools.ink.pencilWidth':tool==='brush'?'tools.ink.brushWidth':
    tool==='fountain'?'tools.ink.fountainWidth':'tools.ink.width'
}
export function inkStyle(v:Values,tool:Tool,color:string,seed:number):Style {
  const width=v[widthKey(tool)]
  const opacity=tool==='marker'?v['render.inkVisuals.highlightOpacity']:v['tools.ink.opacity']
  return {width,opacity:opacity/PCT,color,seed,tool}
}
export function point(stroke:Stroke,i:number):Point {
  const c=stroke.chunks[Math.floor(i/INK_CHUNK)]!,k=i%INK_CHUNK
  return {x:c.x[k]!,y:c.y[k]!}
}
function unit(x:number){return Math.min(ONE,Math.max(ZERO,x))}
function tilt(d:number,v:Values){return Math.sign(d)*unit(Math.abs(d)/RIGHT_DEG)**v['input.stylus.tiltCurve']*RIGHT_DEG}
export class InkPool {
  private readonly free:Channels[]=[]
  // At most one retired prediction strip per pool. Never share it between live strokes.
  private prediction:Float32Array|undefined
  takePrediction(points:number){
    const size=points*TWO,last=this.prediction
    if(size*Float32Array.BYTES_PER_ELEMENT>this.cap)throw Error('Prediction capacity')
    this.prediction=undefined
    return last?.length===size?last:new Float32Array(size)
  }
  retirePrediction(strip:Float32Array){this.prediction=strip}
  private bytes:number=ZERO
  constructor(private readonly cap:number){}
  take(){
    const reused=this.free.pop()
    if(reused)return reused
    if(this.bytes+STRIDE*INK_CHUNK>this.cap)throw Error('Ink pool exhausted')
    this.bytes+=STRIDE*INK_CHUNK
    return channels(INK_CHUNK)
  }
  recycle(c:Channels){
    if(this.free.length*STRIDE*INK_CHUNK>=this.bytes)throw Error('Pool accounting')
    this.free[this.free.length]=c
  }
  get used(){return this.bytes-this.free.length*STRIDE*INK_CHUNK}
}
export class LiveInk {
  private chunks:Channels[]=[]
  private length:number=ZERO
  private left=Infinity
  private right=-Infinity
  private top=Infinity
  private bottom=-Infinity
  extent(pad:number){
    const end=this.predicted?this.preview(this.predicted-ONE):this.last
    return {left:Math.min(this.left,end.x)-pad,right:Math.max(this.right,end.x)+pad,
      top:Math.min(this.top,end.y)-pad,bottom:Math.max(this.bottom,end.y)+pad}
  }
  private started:number=ZERO
  private time:number=ZERO
  private last={x:ZERO as number,y:ZERO as number,pressure:ZERO as number}
  private tail:Float32Array|undefined
  private predicted:number=ZERO
  private sealed=false
  constructor(private readonly pool:InkPool,private readonly v:Values,private readonly cal:Calibration,private readonly now:Clock){
    if(v['input.stylus.predictionEnabled'])this.tail=pool.takePrediction(v['input.stylus.maxSamplesPerTick'])
  }
  get count(){return this.length}
  get previewCount(){return this.predicted}
  preview(i:number){
    if(i<ZERO||i>=this.predicted)throw Error('Prediction expired')
    return {x:this.tail![i*TWO]!,y:this.tail![i*TWO+ONE]!}
  }
  private retire(){
    if(this.tail)this.pool.retirePrediction(this.tail)
    this.tail=undefined
    this.predicted=ZERO
    this.sealed=true
  }
  real(p:Sample){
    this.predicted=ZERO
    if(this.sealed||this.length>=this.v['runtime.limits.maxPointsPerStroke'])throw Error('Stroke full')
    if(!Number.isFinite(p.x+p.y+p.time+p.tiltX+p.tiltY))throw Error('Bad position')
    const v=this.v,initial=!this.length,t=initial?p.time:Math.max(p.time,this.time)
    if(initial)this.started=t
    const alpha=initial?ONE:ONE-(ONE-v['input.stylus.smoothingAlpha'])**(Math.max(Number.EPSILON,t-this.time)*REFERENCE_HZ/MS)
    const span=this.cal.max-this.cal.min
    const pressure=span>ZERO&&Number.isFinite(p.pressure)&&p.pressure>ZERO?
      unit((p.pressure-this.cal.min)/span)**v['input.stylus.pressureCurve']:v['input.stylus.fallbackPressure']
    const j=this.length%INK_CHUNK
    if(!j)this.chunks[this.chunks.length]=this.pool.take()
    const c=this.chunks[this.chunks.length-ONE]!,s=this.last
    c.x[j]=s.x+=(p.x-s.x)*alpha
    c.y[j]=s.y+=(p.y-s.y)*alpha
    this.left=Math.min(this.left,c.x[j]!);this.top=Math.min(this.top,c.y[j]!)
    this.right=Math.max(this.right,c.x[j]!);this.bottom=Math.max(this.bottom,c.y[j]!)
    c.pressure[j]=s.pressure+=(pressure-s.pressure)*alpha
    c.tiltX[j]=tilt(p.tiltX,v);c.tiltY[j]=tilt(p.tiltY,v)
    c.dt[j]=t-this.started;this.time=t;this.length++
  }
  feed(p:Sample,group:readonly Sample[],future:readonly Sample[]){
    const v=this.v,max=v['input.stylus.maxSamplesPerTick']
    const guard=new Bound(max,this.now()+v['runtime.limits.hotSliceMs'],this.now)
    const n=v['input.stylus.coalescing']?group.length:ZERO
    const end=group[n-ONE],same=end&&end.time===p.time&&end.x===p.x&&end.y===p.y&&end.pressure===p.pressure
    if(n+(same?ZERO:ONE)>max)throw Error('Split coalesced batch')
    let i:number=ZERO
    for(;i<n&&guard.take();i++)this.real(group[i]!)
    if(i<n)throw Error('Coalesced slice')
    if(!same)this.real(p)
    if(v['input.stylus.predictionEnabled']){
      let k:number=ZERO
      for(;k<future.length&&guard.take();k++){
        const f=future[k]!
        if(f.time<=this.time||f.time>this.time+v['input.stylus.predictionHorizonMs'])continue
        this.tail![this.predicted*TWO]=f.x;this.tail![this.predicted*TWO+ONE]=f.y;this.predicted++
      }
    }
  }
  live(id:string,z:number,style:Style):Stroke{return {id,z,style,start:this.started,chunks:this.chunks,count:this.length}}
  finish(id:string,z:number,style:Style):Stroke{
    if(this.sealed||!this.length)throw Error('No active stroke')
    this.retire()
    const result=this.live(id,z,style)
    this.chunks=[]
    return result
  }
  cancel(){
    this.retire()
    const guard=new Bound(this.v['runtime.limits.maxIterations'],this.now()+this.v['runtime.limits.hostTimeoutMs'],this.now)
    let i:number=ZERO
    for(;i<this.chunks.length&&guard.take();i++)this.pool.recycle(this.chunks[i]!)
    this.chunks=[];this.length=ZERO
  }
}

export function footprint(s:Stroke,i:number,v:Values){
  const {tool,width,seed,opacity}=s.style
  const c=s.chunks[Math.floor(i/INK_CHUNK)]!,j=i%INK_CHUNK
  const k=Math.max(ZERO,i-ONE),p=point(s,k),prev=s.chunks[Math.floor(k/INK_CHUNK)]!
  const dx=c.x[j]!-p.x,dy=c.y[j]!-p.y
  const speed=Math.hypot(dx,dy)/Math.max(ONE,c.dt[j]!-prev.dt[k%INK_CHUNK]!)
  const load=ONE-v['render.inkVisuals.velocityThinning']*speed/(speed+SPEED_SCALE)
  const pressure=c.pressure[j]!,tx=c.tiltX[j]!,ty=c.tiltY[j]!
  const gain=ONE+v['render.inkVisuals.tiltGain']*unit(Math.hypot(tx,ty)/RIGHT_DEG)
  if(tool==='pencil'){
    const grain=((Math.imul(seed+i,GRAIN_STEP)+GRAIN_BIAS)>>>ZERO)/UINT_LEVELS
    return {width:width*gain*load,alpha:opacity*LEAD_DENSITY*(HALF+pressure*HALF)*
      (ONE-v['render.inkVisuals.pencilGrain']*grain)}
  }
  if(tool==='fountain'){
    const nibAngle=v['render.inkVisuals.nibAngle']*TWO*Math.PI/TURN_DEG+Math.atan2(ty,tx)
    const contrast=Math.abs(Math.sin(Math.atan2(dy,dx)-nibAngle))
    return {width:width*gain*load*(HALF+HALF*pressure)*(NIB_MIN+(ONE-NIB_MIN)*contrast),alpha:opacity}
  }
  if(tool==='brush'){
    const tip=Math.min(i+ONE,s.count-i),taper=unit(tip/Math.max(ONE,v['render.inkVisuals.taperLength']))
    return {width:width*gain*load*(BRUSH_MIN+(ONE-BRUSH_MIN)*pressure*taper),alpha:opacity}
  }
  return {width,alpha:opacity}
}
