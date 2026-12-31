import {type Clock,Bound,visit} from '../L1/bounds.js'
import {type Values,ZERO,ONE,TWO,HALF,EDGE_CELL,SEGMENT_RUN,STRIDE,INK_CHUNK,HEADER_BYTES} from '../L1/generated/registry.js'
import {type Stroke,type Point,point,footprint} from './ink.js'
import {type Box,type Chunk,RTree,box,union,margin} from './rtree.js'
import {type Sweep,narrow,crossing} from './geometry.js'
import {type Mask,type Cut,transformMask,maskBytes,alreadyErased,appendSweep,covers,cut,removed,contacts} from './point-mask.js'
import type {Transform} from './geometry.js'
export {type Cut,cut,removed} from './point-mask.js'
export interface Shape {readonly source:Stroke;readonly cuts:readonly Cut[];readonly bounds:Box;readonly mask?:Mask}
export type Change={id:string;before:Shape|undefined;after:Shape|undefined}
export interface Delta {changes:Change[];dirty:Box;bytes:number}
type Mode=Values['tools.eraser.mode']
function dot(a:Point,b:Point){return a.x*b.x+a.y*b.y}
function sub(a:Point,b:Point){return {x:a.x-b.x,y:a.y-b.y}}
function disk(x:Point,d:Point,r:number):Cut|undefined{
  const len=dot(d,d),inner=dot(x,d),c=dot(x,x)-r*r
  if(!len)return c<=ZERO?[ZERO,ONE]:undefined
  const discriminant=inner*inner-len*c
  if(discriminant<ZERO)return
  const q=Math.sqrt(discriminant)
  return [(-inner-q)/len,(-inner+q)/len]
}
function band(x:number,v:number,lo:number,hi:number):Cut|undefined{
  if(!v)return x<lo||x>hi?undefined:[ZERO,ONE]
  return v>ZERO?[(lo-x)/v,(hi-x)/v]:[(hi-x)/v,(lo-x)/v]
}
// Intersect a stroke edge with both end disks and the central strip of the swept nib.
export function capsule(a:Point,b:Point,s:Sweep,r:number):Cut|undefined {
  const d=sub(b,a),e=sub(s.b,s.a),x=sub(a,s.a),len=dot(e,e),normal={x:-e.y,y:e.x}
  let start:number=ONE,end:number=ZERO
  const join=(p:Cut|undefined)=>{
    if(p&&p[ONE]>=ZERO&&p[ZERO]<=ONE&&p[ZERO]<=p[ONE]){
      start=Math.min(start,Math.max(p[ZERO],ZERO));end=Math.max(end,Math.min(p[ONE],ONE))
    }
  }
  join(disk(x,d,r));join(disk(sub(a,s.b),d,r))
  if(len){
    const h=r*Math.sqrt(len)
    const across=band(dot(x,normal),dot(d,normal),-h,h),along=band(dot(x,e),dot(d,e),ZERO,len)
    if(across&&along)join([Math.max(across[ZERO],along[ZERO]),Math.min(across[ONE],along[ONE])])
  }
  if(end>=start)return [start,end]
  return
}
interface Edge {stroke:Stroke;edge:number;p:Point;q:Point}
type Cells=Map<string,Edge[]>
export type {Transform} from './geometry.js'
export class Scene {
  readonly objects:LayerStack
  readonly tree:RTree
  private visible=new Map<string,Shape>()
  private readonly past:Delta[]=[]
  private readonly future:Delta[]=[]
  private historyBytes:number=ZERO
  private latest:number=-ONE
  constructor(private readonly v:Values,private readonly now:Clock){
    this.tree=new RTree(v,now)
    this.objects=new LayerStack(v,now)
  }
  // Conservative parking charge. Include padded slabs, tree entries and edit
  // history, even after undo. Never walk a whole scene during a page turn.
  private allocated:number=ZERO
  get cacheCharge(){return this.allocated}
  get count(){return this.visible.size}
  get nextZ(){return this.latest+ONE}
  get(id:string){return this.visible.get(id)}
  private slice(){return new Bound(this.v['runtime.limits.maxIterations'],this.now()+this.v['runtime.limits.hostTimeoutMs'],this.now)}
  private changeSet(delta:Delta,forward:boolean){
    const deadline=this.now()+this.v['runtime.limits.hostTimeoutMs']
    const next=delta.changes.length===ONE?this.visible:new Map(this.visible)
    const patches=delta.changes
    const size=this.v['runtime.limits.maxIterations'],pages=Math.ceil(patches.length/size)
    const max=this.v['runtime.limits.maxCursorsPerJob']
    if(pages>max)throw Error('Patch limit')
    const pagesGuard=new Bound(max,deadline,this.now)
    let p:number=ZERO
    for(;p<pages&&pagesGuard.take();p++){
      const stop=Math.min((p+ONE)*size,patches.length)
      const batch=new Bound(size,deadline,this.now)
      let i=p*size
      for(;i<stop&&batch.take();i++){
        const c=patches[i]!,value=forward?c.after:c.before
        if(forward&&value&&value.source!==c.before?.source)this.allocated+=value.source.chunks.length*INK_CHUNK*STRIDE+HEADER_BYTES
        if(value)next.set(c.id,value)
        else next.delete(c.id)
      }
      if(i!==stop)throw Error('Patch timeout')
    }
    if(p!==pages)throw Error('Patch timeout')
    this.visible=next
    return delta.dirty
  }
  private commit(d:Delta){
    const v=this.v,max=v['runtime.limits.maxHistoryBytes']
    if(d.bytes>max)throw Error('Edit exceeds history')
    this.allocated+=d.bytes+d.changes.length*HEADER_BYTES
    this.changeSet(d,true)
    this.future.length=ZERO
    const limit=this.past.length,g=new Bound(limit,this.now()+v['runtime.limits.hostTimeoutMs'],this.now)
    let i:number=ZERO
    for(;i<limit&&g.take();i++){
      if(this.past.length<v['runtime.limits.maxHistoryOps']&&this.historyBytes+d.bytes<=max)break
      this.historyBytes-=this.past.shift()!.bytes
    }
    this.past[this.past.length]=d;this.historyBytes+=d.bytes
    return d
  }
  adjust(t:Transform){
    if(!Number.isFinite(t.dx+t.dy+t.cx+t.cy+t.scale+t.angle)||t.scale<=ZERO||!t.ids.length||
       t.ids.length>this.v['runtime.limits.maxQueryCandidates']||new Set(t.ids).size!==t.ids.length)throw Error('Invalid selection')
    const changes:Change[]=[]
    let dirty:Box|undefined,bytes:number=ZERO
    const cos=Math.cos(t.angle)*t.scale,sin=Math.sin(t.angle)*t.scale
    visit(t.ids,this.slice(),id=>{
      const before=this.get(id)
      if(!before)throw Error('Stroke unavailable')
      let after:Shape|undefined
      bytes+=STRIDE*before.source.count+maskBytes(before.mask)
      if(bytes>this.v['runtime.limits.maxHistoryBytes'])throw Error('Selection too large')
      dirty=dirty?union(dirty,before.bounds):before.bounds
      if(!t.remove){
        const source=structuredClone(before.source)
        source.style.width*=t.scale
        if(t.color)source.style.color=t.color
        if(t.width!==undefined){
          if(!Number.isFinite(t.width)||t.width<=ZERO)throw Error('Invalid width')
          source.style.width=t.width
        }
        if(t.opacity!==undefined){
          if(!(t.opacity>=ZERO&&t.opacity<=ONE))throw Error('Invalid opacity')
          source.style.opacity=t.opacity
        }
        visit(source.chunks,this.slice(),c=>{
          const guard=new Bound(this.v['runtime.limits.maxIterations'],this.now()+this.v['runtime.limits.hostTimeoutMs'],this.now)
          let j:number=ZERO
          for(;j<c.x.length&&guard.take();j++){
            const x=c.x[j]!-t.cx,y=c.y[j]!-t.cy
            c.x[j]=t.cx+t.dx+x*cos-y*sin;c.y[j]=t.cy+t.dy+x*sin+y*cos
          }
          if(j!==c.x.length)throw Error('Selection budget')
        })
        const bounds=this.tree.add(source)
        after={source,cuts:before.cuts,bounds,...(before.mask?{mask:transformMask(before.mask,t,this.slice())}:{})}
        dirty=union(dirty,bounds)
      }
      changes[changes.length]={id,before,after}
    })
    return this.commit({changes,dirty:dirty!,bytes})
  }
  undo(){
    const d=this.past.at(-ONE)
    if(!d)return
    this.changeSet(d,false);this.past.pop();this.future[this.future.length]=d;this.historyBytes-=d.bytes
    return d
  }
  redo(){
    const d=this.future.at(-ONE)
    if(!d)return
    this.changeSet(d,true);this.future.pop();this.past[this.past.length]=d;this.historyBytes+=d.bytes
    return d
  }
  add(source:Stroke,track=true){
    const {id,z}=source
    if(!id||this.visible.has(id)||z<=this.latest||!Number.isSafeInteger(z))throw Error('Invalid scene order')
    const bounds=this.tree.add(source),after={source,cuts:[],bounds}
    this.latest=z
    if(track)this.commit({changes:[{id,before:undefined,after}],dirty:margin(bounds,this.v['render.pipeline.dirtyRectMarginPx']),bytes:STRIDE*source.count})
    else this.visible.set(id,after)
    return bounds
  }
  *scan(region:Box){
    const cursor=this.tree.query(region),limit=this.v['runtime.limits.maxCursorsPerJob']
    const g=new Bound(limit,this.now()+this.v['runtime.limits.hostTimeoutMs'],this.now)
    let i:number=ZERO
    for(;i<limit&&g.take();i++){
      if(cursor.done)return
      const list=cursor.next(),guard=new Bound(list.length,g.deadline,this.now)
      let k:number=ZERO
      for(;k<list.length&&guard.take();k++){
        const run=list[k]!,shape=this.visible.get(run.stroke.id)
        if(shape?.source===run.stroke)yield run
      }
      if(k!==list.length)throw Error('Cursor timeout')
    }
    if(!cursor.done)throw Error('Cursor incomplete')
  }
  search(region:Box,call:(r:Chunk)=>void){
    const items=this.scan(region),max=this.v['runtime.limits.maxCursorsPerJob'],size=this.v['runtime.limits.maxIterations']
    const slices=new Bound(max,this.now()+this.v['runtime.limits.hostTimeoutMs'],this.now)
    let i:number=ZERO
    for(;i<max&&slices.take();i++){
      const g=new Bound(size,slices.deadline,this.now)
      let k:number=ZERO
      for(;k<size&&g.take();k++){
        const item=items.next()
        if(item.done)return
        call(item.value)
      }
    }
    throw Error('Query budget')
  }
  // Per-operation narrow-phase index. Cache only cells touched by the swept capsule.
  private edges(cells:Cells,a:Point,b:Point,accept:(edge:Edge)=>void){
    const region=box(a,b,ZERO),unit=EDGE_CELL
    const x=Math.floor(region.left/unit),y=Math.floor(region.top/unit)
    const large=region.right>(x+TWO)*unit||region.bottom>(y+TWO)*unit
    const bucket=large?region:{left:x*unit,right:(x+TWO)*unit,top:y*unit,bottom:(y+TWO)*unit}
    const key=x+','+y
    const cached=large?undefined:cells.get(key)
    if(cached){visit(cached,this.slice(),accept);return}
    const list:Edge[]=[]
    let cacheable=!large
    this.search(bucket,r=>{
      const g=new Bound(SEGMENT_RUN,this.now()+this.v['runtime.limits.hostTimeoutMs'],this.now)
      let p=point(r.stroke,r.start),index=r.start
      for(;index<r.end&&g.take();index++){
        const q=point(r.stroke,index+ONE)
        if(Math.max(p.x,q.x)>=bucket.left&&Math.min(p.x,q.x)<=bucket.right&&
          Math.max(p.y,q.y)>=bucket.top&&Math.min(p.y,q.y)<=bucket.bottom){
          const edge={stroke:r.stroke,p,q,edge:index}
          if(list.length>=this.v['runtime.limits.maxQueryCandidates'])cacheable=false
          if(cacheable)list[list.length]=edge
          accept(edge)
        }
        p=q
      }
      if(index!==r.end)throw Error('Edge timeout')
    })
    if(cacheable){
      if(cells.size>=this.v['runtime.limits.maxQueueDepth'])cells.delete(cells.keys().next().value!)
      cells.set(key,list)
    }
  }
  // Extend from the contact edge to the next visible crossing on either side.
  private segment(stroke:Stroke,at:number,cells:Cells,left:number,right:number,legacy:boolean):Cut{
    if(this.visible.size===ONE)return [left,right]
    let initial=true,forward:number|undefined
    const limit=stroke.count-ONE,step=(direction:number)=>{
      let i=Math.min(Math.floor(at),limit-ONE)
      const max=Math.min(stroke.count,this.v['runtime.limits.maxPointsPerStroke']),guard=new Bound(max,this.now()+this.v['runtime.limits.hostTimeoutMs'],this.now)
      let j:number=ZERO
      for(;j<max&&guard.take();j++){
        if(i<ZERO||i+ONE<=left)return left
        if(i>=right||i>=limit)return right
        const a=point(stroke,i),b=point(stroke,i+ONE)
        let nearest:number|undefined
        if(direction>ZERO&&j===ZERO){
          if(forward!==undefined)return forward
          i+=direction
          continue
        }
        this.edges(cells,a,b,r=>{
          if(r.stroke===stroke)return
          const t=crossing(a,b,r.p,r.q)
          if(t===null||i+t<=left||i+t>=right||i+t===at||!initial&&(i+t-at)*direction<=ZERO)return
          const other=this.get(r.stroke.id)!
          const gaps=legacy?other.cuts:other.mask?.gaps??other.cuts
          if(gaps.length){
            const u=legacy?t:crossing(r.p,r.q,a,b)
            if(u===null||removed(gaps,r.edge+u,this.slice()))return
          }
          if(initial&&i+t>at){forward=Math.min(forward??limit,i+t);return}
          if(nearest===undefined||(i+t-nearest)*direction<ZERO)nearest=i+t
        })
        initial=false
        if(nearest!==undefined)return nearest
        i+=direction
      }
      throw Error('Segment limit')
    }
    return [step(-ONE),step(ONE)]
  }
  prepareErase(mode:Mode,legacySegments=false){
    const patches=new Map<string,Change>(),cells:Cells=new Map()
    let dirty:Box|undefined,pending:Box|undefined
    const changed=(bounds:Box)=>{
      pending=pending?union(pending,bounds):bounds
      dirty=dirty?union(dirty,bounds):bounds
    }
    const padded=(b:Box)=>margin(b,this.v['render.pipeline.dirtyRectMarginPx'])
    const sweepStep=(s:Sweep)=>{
      this.search(box(s.a,s.b,s.r),run=>{
        const {stroke}=run,{id}=stroke
        if(this.v['tools.eraser.highlighterOnly']&&stroke.style.tool!=='marker')return
        const before=this.get(id)!,patch=patches.get(id)
        if(patch&&!patch.after)return
        if((!legacySegments||mode==='point')&&!patch&&before.mask&&alreadyErased(before.mask,s,this.slice()))return
        let cuts=patch?.after?.cuts??before.cuts,mask=patch?.after?.mask??before.mask
        let recorded=false
        const guard=this.slice()
        narrow(run,s,this.v,guard,i=>{
          const end=stroke.count-ONE,j=Math.min(i+ONE,end)
          const r=s.r+footprint(stroke,j,this.v).width*HALF
          const range=capsule(point(stroke,i),point(stroke,j),s,r)
          if(!range)return false
          const a=i+range[ZERO],b=i+range[ONE]
          let full=false
          if(mode==='point'){
            if(removed(mask?.gaps??before.cuts,a,guard,b))return false
            if(!mask||mask===before.mask)mask={path:mask?.path.slice()??[],gaps:mask?.gaps??before.cuts}
            if(!recorded){appendSweep(mask,s,this.v['runtime.limits.maxIterations']);recorded=true}
            // Only split where a full nib disc fits inside the point eraser.
            // The wider vector-export cut would leave a small cap on screen.
            const nib=r-s.r
            if(end&&s.r>=nib){
              const gap=capsule(point(stroke,i),point(stroke,j),s,s.r-nib)
              if(gap){
                const lo=i+gap[ZERO],hi=i+gap[ONE]
                if(!removed(mask.gaps,lo,guard,hi))mask.gaps=cut(lo,hi,mask.gaps,guard)
              }
              if(capsule(point(stroke,i),point(stroke,j),s,s.r)&&!removed(cuts,a,guard,b))
                cuts=cut(a,b,cuts,guard)
            }
            full=!end&&covers(s,point(stroke,ZERO),nib)
          }else if(mode==='segment'&&end){
            let hit=false
            const apply=(at:number,left:number,right:number)=>{
              const [lo,hi]=this.segment(stroke,at,cells,left,right,legacySegments)
              full=lo===ZERO&&hi===end
              cuts=cut(lo,hi,cuts,guard)
              if(mask)mask={path:mask.path,gaps:cut(lo,hi,mask.gaps,guard)}
              hit=true
            }
            if(legacySegments){
              const mid=(a+b)*HALF
              if(!removed(cuts,mid,guard))apply(mid,ZERO,end)
            }else contacts(mask?.gaps??cuts,a,b,end,guard,apply)
            if(!hit)return false
            if(!legacySegments)full=removed(mask?.gaps??cuts,ZERO,guard,end)
          }else{
            if(removed(mask?.gaps??cuts,(a+b)*HALF,guard))return false
            full=true
          }
          const after=full?undefined:{...before,cuts,...(mask?{mask}:{})}
          patches.set(id,{id,before,after})
          changed(mode==='point'?box(s.a,s.b,r+stroke.style.width*(ONE+this.v['render.inkVisuals.tiltGain'])):before.bounds)
          return full
        })
      })
    }
    const publish=()=>{
      if(!dirty)return
      const changes=Array.from(patches.values())
      let bytes:number=ZERO
      const g=new Bound(changes.length,this.now()+this.v['runtime.limits.hostTimeoutMs'],this.now)
      visit(changes,g,c=>{bytes+=STRIDE*(TWO+c.before!.cuts.length+(c.after?.cuts.length??ZERO))+maskBytes(c.before?.mask)+maskBytes(c.after?.mask)})
      return this.commit({dirty:padded(dirty),changes,bytes})
    }
    return {sweepStep,publish,mode,
      // Only the rasterizer sees provisional changes. Selection, crossing
      // queries and the undo stack keep reading the original scene.
      lookup:(id:string)=>patches.has(id)?patches.get(id)!.after:this.get(id),
      takeDirty:()=>{const b=pending;pending=undefined;return b&&padded(b)},
      restore:()=>dirty&&padded(dirty)}
  }
  erase(sweeps:readonly Sweep[],mode:Mode){
    const edit=this.prepareErase(mode)
    visit(sweeps,this.slice(),edit.sweepStep)
    return edit.publish()
  }
}
import {validationSlice} from '../L1/bounds.js'
export interface ObjectPlan {
  id:string;provider:string;layer:string;order:number;bounds:Box;payload:string;fallback:string;alt:string
}
export interface Layer {id:string;visible:boolean;locked:boolean;order:number}
export class LayerStack {
  private readonly layers=new Map<string,Layer>()
  private readonly objects=new Map<string,Readonly<ObjectPlan>>()
  constructor(private readonly values:Values,private readonly clock:Clock){}
  configure(layer:Layer){
    if(!layer.id||!Number.isSafeInteger(layer.order)||!this.layers.has(layer.id)&&this.layers.size>=this.values['runtime.limits.maxPatchEntries'])throw Error('Layer bounds')
    this.layers.set(layer.id,{...layer})
  }
  replace(id:string,after:ObjectPlan|undefined){
    const old=this.objects.get(id)
    if(old&&this.layers.get(old.layer)?.locked)throw Error('Locked layer')
    if(!after){this.objects.delete(id);return old}
    const layer=this.layers.get(after.layer),b=after.bounds
    if(after.id!==id||!layer||layer.locked||!after.alt||!after.fallback||!after.provider||
       !Number.isSafeInteger(after.order)||!Number.isFinite(b.left+b.top+b.right+b.bottom)||
       b.left>=b.right||b.top>=b.bottom||after.payload.length>this.values['runtime.limits.maxIpcBytes']||
       !old&&this.objects.size>=this.values['runtime.limits.maxQueryCandidates'])throw Error('Object rejected')
    this.objects.set(id,Object.freeze({...after,bounds:Object.freeze({...b})}))
    return old
  }
  hit(x:number,y:number){
    let selected:ObjectPlan|undefined,order=-Infinity
    visit(Array.from(this.objects.values()),validationSlice(this.clock),item=>{
      const layer=this.layers.get(item.layer)!,b=item.bounds
      if(layer.visible&&x>=b.left&&x<=b.right&&y>=b.top&&y<=b.bottom&&
        (layer.order>order||layer.order===order&&item.order>(selected?.order??-Infinity))){
        order=layer.order;selected=item
      }
    })
    return selected
  }
}
