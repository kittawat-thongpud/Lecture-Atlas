import {ZERO,ONE,TWO,RGBA,type Values} from '../L1/generated/registry.js'
import {Bound,visit,validationSlice,type Clock} from '../L1/bounds.js'
import type {Scope} from '../L1/scope.js'
import type {Ticket} from '../L3/ledger.js'
import type {Box} from '../L3/rtree.js'
import type {Surface,Surfaces,FrozenInk} from './surfaces.js'

export function runsIntact(cache:FrozenInk[]|undefined,now:Clock){
 let valid=true
 if(cache)visit(cache,validationSlice(now),r=>{
  const c=r.el.getContext('2d')
  if(!r.el.width||!r.el.height||!c||c.isContextLost?.())valid=false
 })
 return valid
}

interface Run extends FrozenInk {surface:Surface;ticket:Ticket}

// Stroke z values never change, including across erase/undo. An object at
// cut N follows strokes [0,N) and precedes stroke N. Only the open interval
// receives pointer samples. Closed intervals are immutable between edits.
export class InkStack {
 private runs=new Map<number,Run>()
 private scale:number
 private parked=false
 private epoch:number=ZERO
 get generation(){return this.epoch}
 get start(){return this.tail}
 private tail:number=ZERO
 layer(cut:number){return this.runs.get(cut)?.el}
 constructor(private v:Values,private now:Clock,scope:Scope,private surfaces:Surfaces,
  private marker:Surface,private pen:Surface,private invalidate:()=>void,
  private clean:()=>boolean,cache?:FrozenInk[]){
  this.scale=pen.ratio
  if(cache)visit(cache,validationSlice(now),r=>{
   this.scale=r.ratio
   this.runs.set(r.hi,this.allocate(r.lo,r.hi,r.el));this.tail=r.hi
  })
  scope.own(()=>this.clear())
 }
 private allocate(lo:number,hi:number,backing?:HTMLCanvasElement):Run{
  const {width,height}=this.surfaces.sheet,ratio=this.scale
  const el=backing??this.pen.el.ownerDocument.createElement('canvas')
  const w=Math.ceil(width*ratio),h=Math.ceil(height*ratio)
  const ticket=this.surfaces.ledger.reserve('ink-run',this.epoch,w*h*RGBA,'gpu','stack',hi)
  if(!backing){el.width=w;el.height=h;el.dataset.layer='ink-run-'+hi}
  return {el,lo,hi,ratio,ticket,surface:{el,ratio,c:el.getContext('2d')!}}
 }
 private clear(){
  visit(Array.from(this.runs.values()),validationSlice(this.now),run=>{
   this.surfaces.ledger.release(run.ticket)
   if(!this.parked){run.el.remove();run.el.width=ZERO}
  })
  this.runs.clear()
 }
 park(){
  this.parked=true
  const saved:FrozenInk[]=[]
  visit(Array.from(this.runs.values()),validationSlice(this.now),({lo,hi,ratio,el})=>{
   el.remove();saved[saved.length]={lo,hi,ratio,el}
  })
  return saved
 }
 arrange(cuts:number[],next:number){
  const append=cuts.length===this.runs.size+ONE&&cuts.at(-ONE)===next
  let matches=true
  visit(cuts,validationSlice(this.now),(cut,i)=>{
   if((!append||i!==cuts.length-ONE)&&!this.runs.has(cut))matches=false
  })
  if(matches&&cuts.length===this.runs.size)return
  this.epoch++
  // Share a bounded backing budget across older intervals. The open
  // pen and marker retain their full resolution regardless of layer count.
  const budget=Math.max(ONE,this.v['render.pipeline.maxStaticInkRuns']-TWO)
  const ratio=this.pen.ratio*Math.min(ONE,Math.sqrt(budget/Math.max(ONE,cuts.length)))
  if(append&&matches&&this.clean()&&ratio===this.scale){
   // The common insert case needs no worker replay, even on a dense page.
   const run=this.allocate(this.tail,next)
   visit([this.marker,this.pen],validationSlice(this.now),s=>{
    run.surface.c.drawImage(s.el,ZERO,ZERO)
    s.c.save();s.c.resetTransform();s.c.clearRect(ZERO,ZERO,s.el.width,s.el.height);s.c.restore()
   })
   this.runs.set(next,run);this.tail=next
   return
  }
  this.clear();this.tail=ZERO;this.scale=ratio
  visit(cuts,validationSlice(this.now),cut=>{
   this.runs.set(cut,this.allocate(this.tail,cut));this.tail=cut
  })
  this.invalidate()
 }
 draw(c:CanvasRenderingContext2D,cut:number){
  const run=this.runs.get(cut)
  if(run)c.drawImage(run.el,ZERO,ZERO,run.el.width/run.ratio,run.el.height/run.ratio)
 }
 async refresh(region:Box|undefined,valid:()=>boolean){
  if(!this.runs.size)return
  const list=Array.from(this.runs.values())
  const g=new Bound(list.length,this.now()+this.v['runtime.limits.hostTimeoutMs'],this.now)
  let i:number=ZERO
  for(;i<list.length&&g.take();i++){
   if(!valid())return
   const {lo,hi,surface}=list[i]!
   await this.surfaces.tiles(surface,{lo,hi,marker:'both'},region,valid)
  }
  if(i!==list.length)throw Error('Ink layer deadline')
 }
}
