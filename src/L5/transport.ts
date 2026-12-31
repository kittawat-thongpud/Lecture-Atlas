import {ZERO,ONE,STRIDE,INK_CHUNK,HEADER_BYTES,type Values} from '../L1/generated/registry.js'
import {type Clock,visit,validationSlice} from '../L1/bounds.js'
import type {Job,Result} from '../L3/service.js'
import type {Scope} from '../L1/scope.js'
// Only seed transfers ownership. A committed append remains available to WAL, undo and live UI.
function seedTransfer(job:Extract<Job,{kind:'seed'}>,now:Clock,cap:number){
  const buffers:Transferable[]=[],seen=new Set<ArrayBuffer>(),g=validationSlice(now)
  let bytes:number=ZERO
  visit(job.batch,g,s=>{
    if(!Number.isSafeInteger(s.count)||s.count<ONE||Math.ceil(s.count/INK_CHUNK)!==s.chunks.length)throw Error('Seed length')
    visit(s.chunks,g,c=>{
      const block=c.x.buffer
      if(!(block instanceof ArrayBuffer)||block.byteLength!==INK_CHUNK*STRIDE||seen.has(block))throw Error('Seed slab')
      let offset:number=ZERO
      visit([c.x,c.y,c.dt,c.pressure,c.tiltX,c.tiltY],g,a=>{
        if(!(a instanceof Float32Array)||a.buffer!==block||a.length!==INK_CHUNK||a.byteOffset!==offset)throw Error('Seed layout')
        offset+=a.byteLength
      })
      bytes+=block.byteLength
      if(bytes>cap)throw Error('Seed size')
      seen.add(block);buffers[buffers.length]=block
    })
  })
  return {buffers,bytes}
}
interface Request {post:()=>void;ok:(r:Result)=>void;bad:(e:Error)=>void;bytes:number}
export class Client {
  private waiting=new Map<number,Request>()
  private seq:number=ZERO
  private bytes:number=ZERO
  private disposed=false
  constructor(private readonly worker:Worker,private readonly v:Values,scope:Scope,private readonly now:Clock,
    private warm=false,park?:(worker:Worker)=>boolean){
    const stop=(e:Error,clean=false)=>{
      if(this.disposed)return
      worker.onmessage=null;worker.onerror=null
      this.disposed=true
      if(!clean||this.waiting.size||!park?.(worker))worker.terminate()
      visit(Array.from(this.waiting.values()),validationSlice(now),r=>r.bad(e))
      this.waiting.clear();this.bytes=ZERO
    }
    scope.own(()=>stop(Error('View closed'),true))
    worker.onerror=e=>stop(Error(e.message))
    worker.onmessage=({data}:{data:{id:number;value:Result}})=>{
      const {id,value}=data,entry=this.waiting.get(id)
      if(!entry){value.bitmap?.close();value.frame?.close();return}
      this.waiting.delete(id);this.bytes-=entry.bytes
      this.waiting.values().next().value?.post()
      if(value.error)entry.bad(Error(value.error))
      else entry.ok(value)
    }
  }
  // URLs belong to the underlying worker, which can outlive a page client.
  get sourceOwner():object{return this.worker}
  get depth(){return this.waiting.size}
  send(job:Job,transfer:Transferable[]=[],bytes:number=HEADER_BYTES):Promise<Result>{
    const cap=this.v['runtime.limits.maxIpcBytes']
    if(job.kind==='append'){
      if(transfer.length)return Promise.reject(Error('Shared stroke'))
      bytes+=job.stroke.count*STRIDE
    }
    if(job.kind==='seed'){
      if(transfer.length)return Promise.reject(Error('Duplicate transfer'))
      try{
        const seed=seedTransfer(job,this.now,cap)
        transfer=seed.buffers;bytes=Math.max(bytes,seed.bytes)
      }catch(e){return Promise.reject(e)}
    }
    if(this.disposed||this.depth>=this.v['runtime.limits.maxQueueDepth']||bytes>cap||
      this.bytes+bytes>this.v['runtime.limits.maxQueueBytes'])return Promise.reject(Error('Worker backpressure'))
    if(this.warm&&job.kind==='start'){job={...job,restart:true};this.warm=false}
    const id=++this.seq
    return new Promise((ok,bad)=>{
      const post=()=>this.worker.postMessage({id,job},transfer)
      if(!this.depth)post()
      this.waiting.set(id,{ok,bad,bytes,post});this.bytes+=bytes
    })
  }
}
