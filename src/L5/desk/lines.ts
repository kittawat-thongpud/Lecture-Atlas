import {ZERO,ONE,TWO,HALF,STRIDE,U32,defaults as cfg,INK_CHUNK} from '../../L1/generated/registry.js'
import {Bound} from '../../L1/bounds.js'
import {demand} from '../../L1/storage/db.js'
import {Wal,type Ref,type Head} from '../../L1/storage/wal.js'
import {compact} from '../../L1/storage/recover.js'
import {streamPoints} from '../../L1/storage/persistence.js'
import {add,clock,each,uuid,type Page,type Shelf} from '../../L4/library/catalog.js'
import type {Cut,Shape} from '../../L3/edit.js'
import type {Style,Sample} from '../../L3/ink.js'

export interface Line {style:Style; samples:Sample[]}
// Cut endpoints may lie between samples. Preserve the exact gap during migration,
 // clipboard copy and PDF export, including a cut inside a two-point stroke.
export function pieces(line:Line,cuts:readonly Cut[]){
 if(!cuts.length)return [line]
 const out:Line[]=[],pts=line.samples
 const at=(u:number)=>{
  const i=Math.floor(u),a=pts[i]!,b=pts[i+ONE]??a,t=u-i
  const lerp=(x:number,y:number)=>x+(y-x)*t
  return {x:lerp(a.x,b.x),y:lerp(a.y,b.y),time:lerp(a.time,b.time),pressure:lerp(a.pressure,b.pressure),tiltX:lerp(a.tiltX,b.tiltX),tiltY:lerp(a.tiltY,b.tiltY)}
 }
 let start:number=ZERO
 const emit=(end:number)=>{
  if(end<=start)return
  const samples=[at(start),...pts.slice(Math.floor(start)+ONE,Math.ceil(end)),at(end)]
  add(out,{style:line.style,samples})
 }
 each(cuts,([a,b])=>{emit(Math.min(a,pts.length-ONE));start=Math.max(start,b)})
 emit(pts.length-ONE)
 return out
}
export function splitLines(shapes:readonly Shape[]){
 const lines:Line[]=[]
 each(shapes,({source:s,cuts})=>{
  const part:Line={style:s.style,samples:[]}
  let i:number=ZERO
  const g=new Bound(cfg['runtime.limits.maxPointsPerStroke'],clock()+cfg['runtime.limits.hostTimeoutMs'],clock)
  for(;i<s.count&&g.take();i++){
   const c=s.chunks[Math.floor(i/INK_CHUNK)]!,k=i%INK_CHUNK
   add(part.samples,{x:c.x[k]!,y:c.y[k]!,pressure:c.pressure[k]!,time:c.dt[k]!,tiltX:c.tiltX[k]!,tiltY:c.tiltY[k]!},cfg['runtime.limits.maxPointsPerStroke'])
  }
  demand(i===s.count,'Stroke exceeds point budget')
  each(pieces(part,cuts),l=>add(lines,l))
 })
 return lines
}
// Imported pages have fresh UUIDs. Publish the catalog only after the complete history is durable.
export async function seed(lib:Shelf,p:Page,lines:Line[],append=false){
 if(!lines.length)return
 const w=new Wal(lib.db),head=await w.acquire(p.inkKey??p.id)
 demand(!head.quarantine&&(append||!head.rev),'Page unavailable')
 const g=new Bound(cfg['storage.import.maxRows'],clock()+cfg['workers.ai.ink2TexTimeoutMs'],clock)
 let i:number=ZERO,prev=head.last
 for(;i<lines.length&&g.take();i++){
  const {samples,style}=lines[i]!,token={doc:p.inkKey??p.id,opId:uuid(),generation:i+ONE,fence:head.fence},chunks:Ref[]=[]
  await streamPoints(samples.length,cfg,clock,async(j,start,count)=>{
   const data=new Float32Array(count*STRIDE/U32)
   each(samples.slice(start,start+count),(s,k)=>data.set([s.x,s.y,s.time,s.pressure,s.tiltX,s.tiltY],k*STRIDE/U32))
   add(chunks,await w.stage(token,j,start,data.buffer))
  })
  const meta=JSON.stringify({id:append?token.opId:'ink-'+i,z:head.rev+i,start:ZERO,style})
  const ack=await w.publish({...token,chunks,prev,base:head.rev+i,meta,points:samples.length,kind:'stroke'})
  prev=token.opId
  if(ack.revision%cfg['storage.persistence.compactionThresholdOps']===ZERO)await compact(lib.db,(await lib.db.read<Head>('heads',p.inkKey??p.id))!)
 }
 demand(i===lines.length,'Ink import deadline')
}
