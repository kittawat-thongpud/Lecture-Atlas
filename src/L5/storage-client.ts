import {type Job} from '../L1/storage/worker.js'
import {type Values,ONE,ZERO,HEADER_BYTES,U32} from '../L1/generated/registry.js'
import {type Clock,validationSlice,visit} from '../L1/bounds.js'
import {demand} from '../L1/storage/db.js'
import {wakeDeadline} from '../L1/scheduler.js'
import type {Sidecar} from '../L1/trace.js'
interface Pending {queued:number;began:number;start:()=>void;resolve:(x:unknown)=>void;reject:(e:unknown)=>void;bytes:number}
export class StorageClient {
  private pending=new Map<number,Pending>()
  private serial:number=ZERO
  private total:number=ZERO
  private disposed=false
  private clear:(()=>void)|undefined
  constructor(readonly worker:Worker,readonly v:Values,private readonly now:Clock,private readonly release=()=>{},private readonly trace?:Sidecar,
    private readonly park?:(worker:Worker)=>boolean){
    demand(v['runtime.limits.reservedStorageWorkers']===ONE,'Storage reservation')
    worker.onerror=e=>this.stop(Error(e.message))
    worker.onmessageerror=()=>this.stop(Error('Storage transport'))
    worker.onmessage=({data})=>{
      const item=this.pending.get(data.id)
      if(!item)return
      this.clear?.()
      this.pending.delete(data.id);this.total-=item.bytes
      this.trace?.ack(data.id,item.queued,item.began,this.now(),item.bytes)
      if(data.error)item.reject(Error(data.error))
      else item.resolve(data.value)
      this.pending.values().next().value?.start()
    }
  }
  stop(e=Error('Storage closed'),closed=false){
    if(this.disposed)return
    this.clear?.();this.disposed=true
    this.worker.onmessage=null;this.worker.onerror=null;this.worker.onmessageerror=null
    if(!closed||this.pending.size||!this.park?.(this.worker))this.worker.terminate()
    this.release()
    visit(Array.from(this.pending.values()),validationSlice(this.now),item=>item.reject(e))
    this.pending.clear();this.total=ZERO
  }
  send<T>(job:Job):Promise<T>{
    const charge=HEADER_BYTES+(job.kind==='stage'?job.data.byteLength:job.kind==='publish'?job.op.meta.length*U32+job.op.chunks.length*HEADER_BYTES*U32:ZERO)
    const v=this.v
    return new Promise<T>((resolve,reject)=>{
      demand(!this.disposed&&this.pending.size<v['runtime.limits.maxQueueDepth']&&
        charge<=v['runtime.limits.maxIpcBytes']&&charge+this.total<=v['runtime.limits.maxQueueBytes'],'Storage backpressure')
      const id=++this.serial
      const start=()=>{
        this.pending.get(id)!.began=this.now()
        this.clear=wakeDeadline(v['runtime.limits.hostTimeoutMs']+(job.kind==='open'||job.kind==='compact'?v['storage.persistence.closeAckTimeoutMs']:ZERO),()=>this.stop(Error('Storage deadline')))
        try{this.worker.postMessage({job,id},job.kind==='stage'?[job.data]:[])}
        catch(e){this.stop(Error(String(e)))}
      }
      this.total+=charge
      this.pending.set(id,{queued:this.now(),began:ZERO,start,resolve:x=>resolve(x as T),reject,bytes:charge})
      if(this.pending.size===ONE)start()
    })
  }
}
