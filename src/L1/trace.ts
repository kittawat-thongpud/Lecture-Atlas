import {ONE,ZERO,TWO,MS,defaults} from './generated/registry.js'
import {limits,wire} from './generated/extensions.js'
import {type Clock,Bound,validationSlice,visit} from './bounds.js'

export type AttributionTag={frameId:number;segmentId:number;epoch:number;sourceId:number;sourceKind:number;hookId:number;lane:number;triggerOpId:number}
const optional=(n:number)=>n<ZERO?null:n
// Intern table: sources Core=0, Storage=1, guests>=2. Clock zero is main.
// Columnar, single writer. Negative samples are absent. Sequence is published last.
export class Partition {
  // Certification-only host capture. The observer preallocates fixed columns before warm-up.
  private capture:Float64Array|undefined
  private frameColumns:Float64Array[]|undefined
  private hasOtherTags=false
  private readonly columns:Float64Array[]
  private serial:number=ZERO
  private readonly seq:Float64Array
  private readThrough:number=ZERO
  loss:number=ZERO
  private readonly frameId:Float64Array
  private readonly segmentId:Float64Array
  private readonly epoch:Float64Array
  private readonly sourceId:Float64Array
  private readonly sourceKind:Float64Array
  private readonly hookId:Float64Array
  private readonly lane:Float64Array
  private readonly triggerOpId:Float64Array
  private readonly parentSpanId:Float64Array
  private readonly ownerId:Float64Array
  private readonly threadId:Float64Array
  private readonly clockDomain:Float64Array
  private readonly startUs:Float64Array
  private readonly endUs:Float64Array
  private readonly queueWaitMs:Float64Array
  private readonly cpuMs:Float64Array
  private readonly ipcRoundTripMs:Float64Array
  private readonly bytesIn:Float64Array
  private readonly bytesOut:Float64Array
  private readonly allocEstimateBytes:Float64Array
  private readonly overrunReason:Float64Array
  private readonly droppedCause:Float64Array
  constructor(readonly capacity:number){
    if(capacity<ONE||capacity>limits.maxTraceRecords||!Number.isInteger(capacity))throw Error('Trace capacity')
    this.seq=new Float64Array(capacity)
    this.frameId=new Float64Array(capacity)
    this.segmentId=new Float64Array(capacity)
    this.epoch=new Float64Array(capacity)
    this.sourceId=new Float64Array(capacity)
    this.sourceKind=new Float64Array(capacity)
    this.hookId=new Float64Array(capacity)
    this.lane=new Float64Array(capacity)
    this.triggerOpId=new Float64Array(capacity)
    this.parentSpanId=new Float64Array(capacity)
    this.ownerId=new Float64Array(capacity)
    this.threadId=new Float64Array(capacity)
    this.clockDomain=new Float64Array(capacity)
    this.startUs=new Float64Array(capacity)
    this.endUs=new Float64Array(capacity)
    this.queueWaitMs=new Float64Array(capacity)
    this.cpuMs=new Float64Array(capacity)
    this.ipcRoundTripMs=new Float64Array(capacity)
    this.bytesIn=new Float64Array(capacity)
    this.bytesOut=new Float64Array(capacity)
    this.allocEstimateBytes=new Float64Array(capacity)
    this.overrunReason=new Float64Array(capacity)
    this.droppedCause=new Float64Array(capacity)
    this.columns=[this.seq,this.frameId,this.segmentId,this.epoch,this.sourceId,this.sourceKind,this.hookId,this.lane,
      this.triggerOpId,this.parentSpanId,this.ownerId,this.threadId,this.clockDomain,this.startUs,this.endUs,
      this.queueWaitMs,this.cpuMs,this.ipcRoundTripMs,this.bytesIn,this.bytesOut,this.allocEstimateBytes,this.overrunReason,this.droppedCause]
  }
  reserve(records:number,frameStream=false){
    if(this.serial>this.capacity||this.capture||!Number.isInteger(records)||records<this.capacity||
      records*this.columns.length*Float64Array.BYTES_PER_ELEMENT>limits.maxPluginPoolBytes)throw Error('Host capture')
    if(frameStream){
      if(this.hasOtherTags)throw Error('Mixed stream')
      this.frameColumns=[this.seq,this.frameId,this.segmentId,this.epoch,this.startUs,this.endUs,this.overrunReason]
    }
    this.capture=new Float64Array(records*(this.frameColumns??this.columns).length)
  }
  private drain(){
    const tape=this.capture
    const width=(this.frameColumns??this.columns).length
    if(!tape||this.serial*width>tape.length)return
    const offset=(this.serial-this.capacity)*width
    tape.set(this.seq,offset)
    let cursor=offset+this.capacity
    tape.set(this.frameId,cursor);cursor+=this.capacity
    tape.set(this.segmentId,cursor);cursor+=this.capacity
    tape.set(this.epoch,cursor);cursor+=this.capacity
    if(this.frameColumns){
      tape.set(this.startUs,cursor);cursor+=this.capacity
      tape.set(this.endUs,cursor);cursor+=this.capacity
      tape.set(this.overrunReason,cursor)
      this.readThrough=this.serial
      return
    }
    tape.set(this.sourceId,cursor);cursor+=this.capacity
    tape.set(this.sourceKind,cursor);cursor+=this.capacity
    tape.set(this.hookId,cursor);cursor+=this.capacity
    tape.set(this.lane,cursor);cursor+=this.capacity
    tape.set(this.triggerOpId,cursor);cursor+=this.capacity
    tape.set(this.parentSpanId,cursor);cursor+=this.capacity
    tape.set(this.ownerId,cursor);cursor+=this.capacity
    tape.set(this.threadId,cursor);cursor+=this.capacity
    tape.set(this.clockDomain,cursor);cursor+=this.capacity
    tape.set(this.startUs,cursor);cursor+=this.capacity
    tape.set(this.endUs,cursor);cursor+=this.capacity
    tape.set(this.queueWaitMs,cursor);cursor+=this.capacity
    tape.set(this.cpuMs,cursor);cursor+=this.capacity
    tape.set(this.ipcRoundTripMs,cursor);cursor+=this.capacity
    tape.set(this.bytesIn,cursor);cursor+=this.capacity
    tape.set(this.bytesOut,cursor);cursor+=this.capacity
    tape.set(this.allocEstimateBytes,cursor);cursor+=this.capacity
    tape.set(this.overrunReason,cursor);cursor+=this.capacity
    tape.set(this.droppedCause,cursor)
    this.readThrough=this.serial
  }
  captured(now:Clock){
    const rows=this.snapshot(now)
    const done=this.serial-this.serial%this.capacity
    const tape=this.capture,varying=this.frameColumns
    let completed:Float64Array|undefined
    if(tape&&varying){
      // Cold export expands the frame stream to the same wire layout as the general recorder.
      // A changed constant invalidates the capture, even if it would have rolled off the ring.
      if(this.hasOtherTags||done*varying.length>tape.length)throw Error('Frame capture invalid')
      const full=new Float64Array(done*this.columns.length)
      const g=validationSlice(now),blocks=done/this.capacity
      let pos:number=ZERO
      for(let b:number=ZERO;b<blocks&&g.take();b++){
        visit(this.columns,g,column=>{
          const index=varying.indexOf(column)
          if(index===-ONE)full.fill(column[ZERO]!,pos,pos+this.capacity)
          else{
            const src=(b*varying.length+index)*this.capacity
            full.set(tape.subarray(src,src+this.capacity),pos)
          }
          pos+=this.capacity
        })
      }
      if(pos!==full.length)throw Error('Incomplete capture')
      completed=full
    }else completed=tape?.slice(ZERO,done*this.columns.length)
    return {capacity:this.capacity,total:this.serial,loss:this.loss,completed,
      tail:rows.rows.slice(rows.rows.length-(this.serial-done))}
  }
  write(frameId:number,segmentId:number,epoch:number,sourceId:number,sourceKind:number,hookId:number,lane:number,
    triggerOpId:number,ownerId:number,startMs:number,endMs:number,parentSpanId:number=-ONE,
    threadId:number=ZERO,clockDomain:number=ZERO,queueWaitMs:number=ZERO,cpuMs:number=-ONE,ipcRoundTripMs:number=-ONE,
    bytesIn:number=ZERO,bytesOut:number=ZERO,allocEstimateBytes:number=-ONE,overrunReason:number=ZERO,droppedCause:number=-ONE){
    if(sourceId!==ZERO||sourceKind!==ZERO||hookId!==ZERO||lane!==ZERO||triggerOpId!==ZERO||
      parentSpanId!==-ONE||ownerId!==ZERO||threadId!==ZERO||clockDomain!==ZERO||queueWaitMs!==ZERO||
      cpuMs!==-ONE||ipcRoundTripMs!==-ONE||bytesIn!==ZERO||bytesOut!==ZERO||allocEstimateBytes!==-ONE||
      droppedCause!==-ONE)this.hasOtherTags=true
    const i=this.serial%this.capacity
    if(this.seq[i]!>this.readThrough)this.loss++
    this.seq[i]=ZERO
    this.frameId[i]=frameId
    this.segmentId[i]=segmentId
    this.epoch[i]=epoch
    this.sourceId[i]=sourceId
    this.sourceKind[i]=sourceKind
    this.hookId[i]=hookId
    this.lane[i]=lane
    this.triggerOpId[i]=triggerOpId
    this.parentSpanId[i]=parentSpanId
    this.ownerId[i]=ownerId
    this.threadId[i]=threadId
    this.clockDomain[i]=clockDomain
    this.startUs[i]=startMs*MS
    this.endUs[i]=endMs*MS
    this.queueWaitMs[i]=queueWaitMs
    this.cpuMs[i]=cpuMs
    this.ipcRoundTripMs[i]=ipcRoundTripMs
    this.bytesIn[i]=bytesIn
    this.bytesOut[i]=bytesOut
    this.allocEstimateBytes[i]=allocEstimateBytes
    this.overrunReason[i]=overrunReason
    this.droppedCause[i]=droppedCause
    this.seq[i]=++this.serial
    if(this.capture&&this.serial%this.capacity===ZERO)this.drain()
    return this.serial
  }
  snapshot(now:Clock){
    const end=this.serial,n=Math.min(end,this.capacity),rows=[]
    const g=new Bound(n,now()+defaults['runtime.limits.hostTimeoutMs'],now)
    for(let j:number=ZERO;j<n&&g.take();j++){
      const spanId=end-n+j+ONE,i=(spanId-ONE)%this.capacity
      if(this.seq[i]!==spanId)continue
      const row={spanId,elapsedMs:(this.endUs[i]!-this.startUs[i]!)/MS,
        frameId:this.frameId[i]!,
        segmentId:this.segmentId[i]!,
        epoch:this.epoch[i]!,
        sourceId:this.sourceId[i]!,
        sourceKind:this.sourceKind[i]!,
        hookId:this.hookId[i]!,
        lane:this.lane[i]!,
        triggerOpId:this.triggerOpId[i]!,
        parentSpanId:optional(this.parentSpanId[i]!),
        ownerId:this.ownerId[i]!,
        threadId:this.threadId[i]!,
        clockDomain:this.clockDomain[i]!,
        startUs:this.startUs[i]!,
        endUs:this.endUs[i]!,
        queueWaitMs:this.queueWaitMs[i]!,
        cpuMs:optional(this.cpuMs[i]!),
        ipcRoundTripMs:optional(this.ipcRoundTripMs[i]!),
        bytesIn:this.bytesIn[i]!,
        bytesOut:this.bytesOut[i]!,
        allocEstimateBytes:optional(this.allocEstimateBytes[i]!),
        overrunReason:this.overrunReason[i]!,
        droppedCause:optional(this.droppedCause[i]!)}
      if(this.seq[i]===spanId)rows[rows.length]=row
    }
    this.readThrough=end
    return {loss:this.loss,incomplete:rows.length!==n||this.loss>ZERO,rows}
  }
}
// Budget every slot up front, but allocate its fixed columns only on cold admission.
// The ring survives detach so a reader still sees disposal events and overflow.
class GuestPartition {
  private ring:Partition|undefined
  constructor(readonly capacity:number){}
  activate(){return this.ring??=new Partition(this.capacity)}
  get active(){
    if(!this.ring)throw Error('Guest trace not admitted')
    return this.ring
  }
  reserve(records:number){this.activate().reserve(records)}
  snapshot(now:Clock){
    return this.ring?.snapshot(now)??{loss:ZERO,incomplete:false,rows:[]}
  }
  captured(now:Clock){
    return this.ring?.captured(now)??{capacity:this.capacity,total:ZERO,loss:ZERO,completed:undefined,tail:[]}
  }
}
export class Sidecar {
  readonly core:Partition
  readonly storage:Partition
  readonly guests:GuestPartition[]=[]
  readonly bytes:number
  frameId:number=ZERO
  segment:number=ONE
  constructor(now:Clock,n:number=limits.maxTraceRecords){
    const count=limits.maxActivePlugins+limits.maxHtmlRpcSessions,share=Math.floor(n/(TWO+count))
    const bytes=n*(wire.traceFields+ONE)*Float64Array.BYTES_PER_ELEMENT
    if(!Number.isInteger(n)||bytes>defaults['runtime.limits.maxCacheBytes']||n>limits.maxTraceRecords)throw Error('Trace memory')
    this.bytes=bytes
    this.core=new Partition(n-(count+ONE)*share)
    this.storage=new Partition(share)
    visit(Array.from({length:count}),validationSlice(now),()=>{this.guests[this.guests.length]=new GuestPartition(share)})
  }
  frame(epoch:number,start:number,end:number,discontinuity:boolean,pressure:boolean){
    if(discontinuity)this.segment++
    this.core.write(++this.frameId,this.segment,epoch,ZERO,ZERO,ZERO,ZERO,ZERO,ZERO,start,end,
      -ONE,ZERO,ZERO,ZERO,-ONE,-ONE,ZERO,ZERO,-ONE,Number(pressure))
  }
  // RTT spans live off the execution timeline. An asynchronous reply has no blocking edge.
  ack(id:number,queued:number,start:number,end:number,size:number,source:number=ZERO){
    this.storage.write(this.frameId,this.segment,ONE,source,source>=TWO?ONE:ZERO,ONE,wire.storageLane,id,
      ONE,start,end,-ONE,ONE,ZERO,start-queued,-ONE,end-start,size)
  }
  rpc(slot:number,epoch:number,html:boolean,trigger:number,start:number,end:number,input:number,output:number,denied:boolean){
    const source=slot+TWO
    this.guests[slot]!.active.write(this.frameId,this.segment,epoch,source,html?wire.traceSourceHtml:ONE,
      TWO,TWO,trigger,ZERO,start,end,-ONE,TWO,ZERO,ZERO,-ONE,end-start,input,output,-ONE,ZERO,denied?ONE:-ONE)
  }
}
export type Span=ReturnType<Partition['snapshot']>['rows'][number]
