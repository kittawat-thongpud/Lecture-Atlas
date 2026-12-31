import type {FramePort} from '../L0/host.js'
import {type Values, ZERO, ONE} from './generated/registry.js'
import {Bound,validationSlice,type Clock} from './bounds.js'
import {budget,type PolicyState} from './policy.js'
import type {Scope} from './scope.js'
export type Lane='Hot'|'Warm'|'Cold'
export interface Work {
  readonly id:string
  readonly lane:Lane
  readonly generation:number
  readonly owner:Scope
  readonly bytes:number
  readonly deadline:number
  readonly created:number
  step(grant:number,cursor:number):'yield'|'done'
  release(reason:'cancelled'|'expired'|'complete'|'cursor-limit'):void
}
interface Ticket {job:Work,cursor:number,order:number}
export class Scheduler {
  private pending=new Map<string,Ticket>()
  private bytes:number=ZERO
  private order:number=ZERO
  private frame:number|undefined
  private detach:(()=>void)|undefined
  private serving=false
  private lastStart:number|undefined
  constructor(private readonly v:Values,private readonly now:Clock,
    private readonly generation:()=>number,private readonly urgentWal:(now:number)=>void){}
  get depth(){return this.pending.size}
  get usedBytes(){return this.bytes}
  /** A continuous view keeps one cancellation resource for its entire lifetime. */
  subscribe(port:FramePort,scope:Scope,tick:(start:number)=>void){
    if(this.frame!==undefined||scope.signal.aborted)throw Error('Frame already owned')
    let stopped=false
    const cancel=scope.own(()=>{
      stopped=true
      if(this.frame!==undefined)port.release(this.frame)
      this.frame=undefined
    })
    const frame=(start:number)=>{
      if(stopped)return
      try{
        tick(start)
        if(!stopped)this.frame=port.reserve(frame)
      }catch(err){cancel();throw err}
    }
    try{this.frame=port.reserve(frame)}catch(err){cancel();throw err}
    return cancel
  }
  wake(port:FramePort,scope:Scope,tick:(start:number)=>void){
    if(this.frame!==undefined)return false
    const release=scope.own(()=>{
      if(this.frame!==undefined)port.release(this.frame)
      this.frame=undefined
      this.detach=undefined
    })
    this.detach=release
    try{
      this.frame=port.reserve(start=>{
        this.frame=undefined
        this.detach?.()
        if(!scope.signal.aborted)tick(start)
      })
    }catch(err){release();throw err}
    return true
  }
  enqueue(job:Work){
    if(this.pending.has(job.id)||job.owner.signal.aborted||job.generation!==this.generation()||
      !Number.isSafeInteger(job.bytes)||job.bytes<ZERO||!Number.isFinite(job.deadline)||!Number.isFinite(job.created)||
      job.deadline<=this.now()||this.depth>=this.v['runtime.limits.maxQueueDepth']||
      this.bytes+job.bytes>this.v['runtime.limits.maxQueueBytes'])return 'busy'
    this.bytes+=job.bytes
    this.pending.set(job.id,{job,cursor:ZERO,order:this.order++})
    return 'accepted'
  }
  private finish(job:Work,why:Parameters<Work['release']>[number]){
    this.pending.delete(job.id)
    this.bytes-=job.bytes
    job.release(why)
  }
  private oldest(lane:Lane,guard:Bound){
    let best:Ticket|undefined
    const iter=this.pending.values(),count=this.depth
    let i:number=ZERO
    for(;i<count && guard.take();i++){
      const item=iter.next().value
      if(!item)break
      const {job}=item
      if(job.owner.signal.aborted||job.generation!==this.generation())this.finish(job,'cancelled')
      else if(job.deadline<=this.now())this.finish(job,'expired')
      else if(job.lane===lane&&(!best||(lane==='Hot'?job.deadline<best.job.deadline:item.order<best.order)))best=item
    }
    return i===count?best:undefined
  }
  run(start:number,hz:number,phase:PolicyState,preempt=false){
    if(this.serving||!Number.isFinite(start)||start>this.now()||this.lastStart!==undefined&&start<=this.lastStart)throw Error('Frame epoch')
    const v=this.v,{B,H,W}=budget(v,hz),end=start+B
    const guard=new Bound(v['runtime.limits.maxIterations'],end,this.now)
    this.serving=true
    this.lastStart=start
    let hot:number=ZERO,warm:number=ZERO,cold:number=ZERO,delayed=false,borrowed=false
    try{
      this.urgentWal(this.now())
      const lanes:readonly Lane[]=['Hot','Warm','Cold']
      let i:number=ZERO
      for(;i<lanes.length && guard.take();i++){
        const lane=lanes[i]!
        if(lane!=='Hot'&&(phase!=='normal'||preempt))break
        const depth=this.depth
        let j:number=ZERO
        for(;j<depth && guard.take();j++){
          const entry=this.oldest(lane,guard)
          if(!entry)break
          const {job}=entry
          const age=this.now()-job.created
          const starving=age>=v['runtime.limits.starvationMs']
          delayed=delayed||starving
          let available=lane==='Hot'?H-hot:lane==='Warm'?W-warm:v['runtime.limits.workerChunkMs']-cold
          if(lane==='Warm'&&available<=ZERO&&(starving||W===ZERO)&&!this.oldest('Hot',guard)){
            available=Math.min(H-hot-Math.max(ZERO,warm-W),v['runtime.limits.warmSliceMs']-warm)
            borrowed=available>ZERO
          }
          const before=this.now(),grant=Math.min(available,end-before,job.deadline-before)
          if(grant<=ZERO)break
          const result=job.step(grant,entry.cursor)
          const cost=Math.max(ZERO,this.now()-before)
          if(lane==='Hot')hot+=cost
          else if(lane==='Warm')warm+=cost
          else cold+=cost
          if(result==='done')this.finish(job,'complete')
          else if(++entry.cursor>=v['runtime.limits.maxCursorsPerJob'])this.finish(job,'cursor-limit')
          else entry.order=this.order++
        }
      }
      return {hot,warm,cold,borrowed,delayed,remaining:Math.max(ZERO,end-this.now()),pending:this.depth}
    }finally{this.serving=false}
  }
}

export function browserFrames(host:Window):FramePort {
  return {reserve:f=>host.requestAnimationFrame(f),release:id=>host.cancelAnimationFrame(id)}
}

export function wakeDeadline(ms:number,wake:()=>void){
  const ticket=setTimeout(wake,ms)
  return ()=>clearTimeout(ticket)
}

export function yieldWorker(){
  return new Promise<void>(resolve=>setTimeout(resolve,ZERO))
}

/** One native frame ticket and shared admission clock across view subscriptions. */
export class Frames {
  private readonly jobs=new Set<(t:number)=>void>()
  private release:(()=>void)|undefined
  private list:readonly ((t:number)=>void)[]=[]
  constructor(readonly service:Scheduler,private readonly port:FramePort,private readonly root:Scope,private readonly v:Values,private readonly clock:Clock){}
  private recurring:number=ZERO
  private requested=false
  get idle(){return !this.release}
  request(){
    if(!this.jobs.size||this.root.signal.aborted)return
    this.requested=true
    this.release??=this.service.subscribe(this.port,this.root,this.tick)
  }
  // Observers share the scheduled tick but never keep the clock running.
  observe(scope:Scope,cb:(t:number)=>void){return this.listen(scope,cb,true)}
  listen(scope:Scope,cb:(t:number)=>void,demand=false){
    if(this.jobs.size>=this.v['runtime.limits.maxQueueDepth']||scope.signal.aborted)throw Error('Frame clients full')
    const call=(t:number)=>{if(!scope.signal.aborted&&this.jobs.has(call))cb(t)}
    this.jobs.add(call);this.list=Array.from(this.jobs)
    if(!demand){this.recurring++;this.request()}
    return scope.own(()=>{
      if(!demand)this.recurring--
      this.jobs.delete(call);this.list=Array.from(this.jobs)
      if(!this.jobs.size){this.release?.();this.release=undefined}
    })
  }
  private readonly tick=(t:number)=>{
    this.requested=false
    const current=this.list
    const guard=validationSlice(this.clock)
    for(let i:number=ZERO;i<current.length&&guard.take();i++)current[i]!(t)
    if(!this.recurring&&!this.requested){this.release?.();this.release=undefined}
  }
}

/** Serialized only into the nonce-protected, reviewed bootstrap. */
export function widgetPorts(){return new MessageChannel()}
