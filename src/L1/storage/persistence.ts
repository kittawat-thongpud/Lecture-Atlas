import {ONE,ZERO,STRIDE,type Values} from '../generated/registry.js'
import {Bound,type Clock,validationSlice,visit} from '../bounds.js'
import {demand,natural} from './db.js'

export function validateSize(points:number,metadata:number,v:Values){
  const limit=v['storage.persistence.maxStrokePayloadBytes']
  demand(natural(points)&&points<=v['runtime.limits.maxPointsPerStroke']&&natural(metadata)&&
    points<=Math.floor((limit-metadata)/STRIDE),'Stroke payload cap')
  return metadata+points*STRIDE
}
export function layout(v:Values,points:number){
  validateSize(points,ZERO,v)
  const capacity=Math.floor(v['storage.persistence.strokeChunkBytes']/STRIDE)
  demand(capacity>=ONE,'Chunk capacity')
  const count=Math.ceil(points/capacity)
  demand(count<=v['runtime.limits.maxCursorsPerJob'],'Chunk count')
  return {capacity,count}
}
export interface Queued {opId:string;bytes:number}
export type Trigger='hidden'|'pagehide'|'switch'|'close'|'capacity'|'deadline'|'stroke'|'retry'
/** Dispatch is independent of ACK. The queue retains every unacknowledged reference. */
export class Journal<T extends Queued>{
  private pending:T[]=[]
  private flight=new Map<string,{row:T;ok:boolean;attempts:number}>()
  private dirty:number=ZERO
  private bytes:number=ZERO
  private first:number=ZERO
  private last:number=ZERO
  private blocked=false
  constructor(readonly v:Values,readonly clock:Clock,private readonly send:(rows:readonly T[],cause:Trigger)=>void){}
  get depth(){return this.flight.size+this.pending.length}
  get dirtyBytes(){return this.dirty}
  get saved(){return this.depth===ZERO&&!this.blocked}
  get deadline(){
    if(!this.pending.length)return undefined
    return Math.min(this.last+this.v['storage.persistence.journalFlushDebounceMs'],this.hard)
  }
  get hard(){return this.first+this.v['storage.persistence.journalMaxWaitMs']}
  add(entry:T){
    const v=this.v,n=entry.bytes,time=this.clock()
    demand(natural(n)&&n>ZERO&&n<=v['storage.persistence.maxStrokePayloadBytes'],'Invalid payload size')
    demand(!this.blocked&&this.depth<v['runtime.limits.maxQueueDepth']&&this.bytes+n<=v['runtime.limits.maxQueueBytes'],'Writer busy')
    demand(entry.opId&&!this.flight.has(entry.opId),'Duplicate opId')
    visit(this.pending,validationSlice(this.clock),row=>demand(entry.opId!==row.opId,'Duplicate opId'))
    const cap=v['storage.persistence.journalMaxDirtyBytes']
    if(this.dirty+n>cap)this.flush('capacity')
    if(!this.pending.length)this.first=time
    this.last=time;this.bytes+=n
    if(n>cap){this.issue([entry],'capacity');return}
    this.pending[this.pending.length]=entry;this.dirty+=n
    if(this.dirty>=cap||this.pending.length>=v['storage.persistence.journalMaxDirtyOps'])this.flush('capacity')
    else if(v['storage.persistence.persistenceMode']==='every-stroke')this.flush('stroke')
    else this.tick(false)
  }
  tick(overrun:boolean){
    const due=this.deadline,time=this.clock()
    if(due===undefined||time<due)return
    if(overrun&&this.v['storage.persistence.persistenceMode']==='defer-on-overrun'&&time<this.hard)return
    this.flush('deadline')
  }
  private issue(rows:T[],cause:Trigger){
    visit(rows,validationSlice(this.clock),row=>this.flight.set(row.opId,{row,ok:false,attempts:ZERO}))
    this.send(rows,cause)
  }
  flush(cause:Trigger){
    if(!this.pending.length)return
    const rows=this.pending
    this.pending=[];this.dirty=ZERO
    this.issue(rows,cause)
  }
  ack(opId:string,ok:boolean){
    const flight=this.flight.get(opId)
    if(!flight||flight.ok)return false
    if(!ok){this.blocked=true;return false}
    flight.ok=true
    const g=validationSlice(this.clock),n=this.flight.size
    for(let i:number=ZERO;i<n&&g.take();i++){
      const first=this.flight.values().next().value
      if(!first?.ok)break
      this.flight.delete(first.row.opId);this.bytes-=first.row.bytes
    }
    return true
  }
  retry(){
    const rows:T[]=[]
    visit(Array.from(this.flight.values()),validationSlice(this.clock),item=>{
      if(!item.ok){
        demand(item.attempts<this.v['runtime.limits.maxRetries'],'Retry cap')
        item.attempts++;rows[rows.length]=item.row
      }
    })
    this.blocked=false
    if(rows.length)this.send(rows,'retry')
  }
  exportPending(){
    const out:T[]=[]
    visit(Array.from(this.flight.values()),validationSlice(this.clock),e=>{out[out.length]=e.row})
    return out.concat(this.pending)
  }
}
export class Checkpoints {
  private since:number
  private sent:number=ZERO
  private invalid=false
  constructor(readonly v:Values,readonly now:Clock){this.since=now()}
  revoke(){this.invalid=true}
  next(points:number){
    if(this.invalid||this.v['storage.persistence.activeStrokeJournalMode']==='completed-only')return
    const time=this.now()
    if(time-this.since<this.v['storage.persistence.longStrokeCheckpointMs']||points<=this.sent)return
    const from=this.sent,cap=Math.min(this.v['storage.persistence.longStrokeCheckpointMaxPoints'],layout(this.v,points).capacity)
    const length=Math.min(points-from,cap)
    this.sent+=length;this.since=time
    return {from,length,cutoff:this.sent}
  }
}
export async function streamPoints(points:number,v:Values,now:Clock,write:(ordinal:number,start:number,length:number)=>Promise<void>){
  const {capacity,count}=layout(v,points)
  const g=new Bound(v['runtime.limits.maxCursorsPerJob'],now()+v['runtime.limits.hostTimeoutMs'],now)
  let i:number=ZERO
  for(;i<count&&g.take();i++){
    const start=i*capacity
    await write(i,start,Math.min(points-start,capacity))
  }
  demand(i===count,'Chunk deadline')
}
