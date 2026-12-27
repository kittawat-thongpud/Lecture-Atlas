import {ONE,ZERO,type Values} from '../L1/generated/registry.js'
import {type Clock,Bound,visit,validationSlice} from '../L1/bounds.js'
import type {Scope} from '../L1/scope.js'
export type Command<T>=Readonly<{doc:string,opId:string,base:number,actor:string,type:string,payload:T,
  undoGroup:string,causation:string,hops:number,bytes:number,generation:number,deadline:number}>
export type Fact=Readonly<{doc:string,opId:string,revision:number,kind:'projected'|'durable'|'conflict',
  sourceEpoch:number,changed:string,causation:string,hops:number}>
export type Receipt=Readonly<{opId:string,doc:string,revision:number,generation:number,ok:boolean,
  durability:'transaction'|'disk'|'none'}>
type Delivery<T>={command:Command<T>,receipt?:Receipt}
type Watch=(fact:Fact)=>void
/** One document, one projection per accepted operation. Receipts retire a prefix only. */
export class Bus<T> {
  private readonly journal=new Map<string,Delivery<T>>()
  private readonly views=new Set<Watch>()
  private readonly recent=new Set<string>()
  private readonly deferred=new Map<string,Command<T>>()
  private revision:number
  private bytes:number=ZERO
  private sending=false
  private source:Fact|undefined
  private failed=false
  private started=false
  constructor(private readonly doc:string,private readonly owner:Scope,private readonly generation:number,
    initialRev:number,private readonly v:Values,private readonly now:Clock,private readonly project:(cmd:Command<T>)=>void){
    this.revision=initialRev
  }
  get saved(){return this.started&&!this.failed&&!this.journal.size&&!this.deferred.size}
  get durable(){return this.revision}
  get projected(){return this.revision+this.journal.size}
  get conflict(){return this.failed}
  observe(scope:Scope,watch:Watch){
    if(this.views.size>=this.v['runtime.limits.maxQueueDepth'])throw Error('Subscriber limit')
    const off=scope.own(()=>this.views.delete(watch))
    this.views.add(watch)
    return off
  }
  private emit(cmd:Command<T>,kind:Fact['kind']){
    const f:Fact=Object.freeze({doc:this.doc,opId:cmd.opId,revision:cmd.base+ONE,sourceEpoch:cmd.generation,
      kind,changed:cmd.type,causation:cmd.causation,hops:cmd.hops+ONE})
    this.sending=true
    this.source=f
    try{visit(Array.from(this.views),validationSlice(this.now),handler=>handler(f))}
    finally{this.sending=false;this.source=undefined}
  }
  dispatch(cmd:Command<T>){
    if(this.failed||this.owner.signal.aborted||cmd.generation!==this.generation||cmd.doc!==this.doc||
      !Number.isFinite(cmd.deadline)||cmd.deadline<=this.now())return 'halt'
    if(this.sending&&(!this.source||cmd.causation!==this.source.causation||cmd.hops!==this.source.hops))return 'hop-limit'
    if(!Number.isSafeInteger(cmd.hops)||cmd.hops<ZERO||cmd.hops>=this.v['runtime.limits.maxEventHops'])return 'hop-limit'
    if(this.recent.has(cmd.opId)||this.journal.has(cmd.opId)||this.deferred.has(cmd.opId))return 'duplicate'
    if(cmd.base!==this.projected+this.deferred.size)return 'conflict'
    if(!Number.isSafeInteger(cmd.bytes)||cmd.bytes<ZERO||this.bytes+cmd.bytes>this.v['runtime.limits.maxQueueBytes']||
      this.journal.size+this.deferred.size>=this.v['runtime.limits.maxQueueDepth'])return 'busy'
    cmd=Object.freeze({...cmd})
    this.bytes+=cmd.bytes
    if(this.sending||this.deferred.size){
      this.deferred.set(cmd.opId,cmd)
      return 'queued'
    }
    this.accept(cmd)
    return 'projected'
  }
  private accept(cmd:Command<T>){
    this.started=true
    this.journal.set(cmd.opId,{command:cmd})
    try{
      this.sending=true
      this.project(cmd)
      this.emit(cmd,'projected')
    }catch(err){this.failed=true;throw err}
    finally{this.sending=false}
  }
  tick(){
    if(this.sending||this.failed||this.owner.signal.aborted)return
    const scheduled=Array.from(this.deferred.values())
    visit(scheduled,validationSlice(this.now),cmd=>{
      if(this.failed)return
      if(cmd.deadline<=this.now()){this.failed=true;this.emit(cmd,'conflict');return}
      this.deferred.delete(cmd.opId)
      this.accept(cmd)
    })
    this.drain()
  }
  acknowledge(r:Receipt){
    const d=this.journal.get(r.opId)
    if(this.sending||this.failed||this.owner.signal.aborted||!d||d.receipt||r.doc!==this.doc||r.generation!==this.generation)return false
    if(!r.ok||r.revision!==d.command.base+ONE||r.durability==='none'){
      this.failed=true
      this.emit(d.command,'conflict')
      return false
    }
    d.receipt=Object.freeze({...r})
    this.drain()
    return true
  }
  private drain(){
    const limit=this.journal.size
    const guard=new Bound(this.v['runtime.limits.maxIterations'],this.now()+this.v['runtime.limits.workerChunkMs'],this.now)
    let i:number=ZERO
    for(;i<limit && guard.take();i++){
      const d=this.journal.values().next().value
      if(!d?.receipt)break
      const cmd=d.command
      this.journal.delete(cmd.opId)
      this.bytes-=cmd.bytes
      this.revision=d.receipt.revision
      if(this.recent.size>=this.v['runtime.limits.maxHistoryOps'])this.recent.delete(this.recent.values().next().value!)
      this.recent.add(cmd.opId)
      this.emit(cmd,'durable')
    }
  }
}

/** Single source of operation ordering, both transient and journaled. */
export class Sequencer<T extends {opId:string;kind:string;bytes:number}> {
  readonly bus:Bus<T>
  constructor(private readonly doc:string,owner:Scope,private readonly generation:number,
    initial:number,private readonly values:Values,private readonly clock:Clock,project:(payload:T)=>void){
    this.bus=new Bus(doc,owner,generation,initial,values,clock,cmd=>project(cmd.payload))
  }
  issue(payload:T){
    const {opId,kind,bytes}=payload
    const base=this.bus.projected
    const result=this.bus.dispatch({doc:this.doc,generation:this.generation,base,opId,type:kind,payload,
      bytes,undoGroup:opId,actor:'local',causation:opId,hops:ZERO,deadline:this.clock()+this.values['runtime.limits.hostTimeoutMs']})
    if(result!=='projected')throw Error('Command '+result)
    return base+ONE
  }
  acknowledge(opId:string,revision:number){
    if(!this.bus.acknowledge({doc:this.doc,opId,revision,generation:this.generation,ok:true,durability:'transaction'}))throw Error('Receipt rejected')
  }
}
