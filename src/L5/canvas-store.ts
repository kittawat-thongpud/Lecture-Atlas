import {ONE,ZERO,TWO,HALF,STRIDE,INK_CHUNK,HEADER_BYTES,U32,type Values} from '../L1/generated/registry.js'
import {Bound,validationSlice,visit,type Clock} from '../L1/bounds.js'
import {wakeDeadline} from '../L1/scheduler.js'
import {demand} from '../L1/storage/db.js'
import {type Token,type Head,type Ack,type Op,type Ref} from '../L1/storage/wal.js'
import {Checkpoints,Journal,layout,streamPoints,validateSize,type Trigger} from '../L1/storage/persistence.js'
import {channels,type Channels,type Stroke} from '../L3/ink.js'
import type {ReplayPacket} from '../L1/storage/recover.js'
import type {Sweep} from '../L3/geometry.js'
import type {Client} from './transport.js'
import {Scope} from '../L1/scope.js'
import {Sequencer} from '../L2/bus.js'
import {StorageClient} from './storage-client.js'

import {packSweep,readSweep,stagedSweeps} from './erase-path.js'
import {EditOrder,type Resume} from './history.js'
import {extension,type Extension} from '../L1/storage/extensions.js'
type Dirty=Token&{base:number;prev:string;bytes:number;kind:Op['kind'];mode?:Values['tools.eraser.mode'];payload?:string;stroke?:Stroke;path?:Sweep[]}
interface Active {token:Token;checkpoints:Checkpoints;ordinal:number}
export interface Address {workspace:string;doc:string}
function pack(s:Stroke,start:number,length:number,now:Clock){
  const data=new Float32Array(length*STRIDE/U32)
  const g=validationSlice(now)
  let i:number=ZERO,p:number=ZERO
  for(;i<length&&g.take();i++){
    const cursor=start+i,k=cursor%INK_CHUNK,c=s.chunks[Math.floor(cursor/INK_CHUNK)]!
    data[p++]=c.x[k]!;data[p++]=c.y[k]!;data[p++]=c.dt[k]!
    data[p++]=c.pressure[k]!;data[p++]=c.tiltX[k]!;data[p++]=c.tiltY[k]!
  }
  demand(i===length,'Pack deadline')
  return data.buffer
}
function unpack(chunks:Channels[],offset:number,bytes:ArrayBuffer,now:Clock){
  const data=new Float32Array(bytes),n=bytes.byteLength/STRIDE,g=validationSlice(now)
  let i:number=ZERO,p:number=ZERO
  for(;i<n&&g.take();i++){
    const j=i+offset,k=j%INK_CHUNK,index=Math.floor(j/INK_CHUNK)
    const c=chunks[index]??=channels(INK_CHUNK)
    c.x[k]=data[p++]!;c.y[k]=data[p++]!;c.dt[k]=data[p++]!
    c.pressure[k]=data[p++]!;c.tiltX[k]=data[p++]!;c.tiltY[k]=data[p++]!
  }
  demand(i===n,'Decode deadline')
}
/** Continuous input can defer a wake across both the original and renewed debounce.
 * Budget both, plus the queue and a frame, without reserving more than half the
 * original hard window. The first-dirty clock and the final deadline never move. */
export function dispatchTarget(v:Values,hard:number){
  const backlog=v['storage.persistence.journalMaxDirtyOps']*v['runtime.limits.workerChunkMs']
  const renewals=TWO*v['storage.persistence.journalFlushDebounceMs']
  const reserve=Math.min(v['storage.persistence.journalMaxWaitMs']*HALF,renewals+backlog+v['runtime.limits.maxFrameBudgetMs'])
  return hard-reserve
}
export class CanvasStore {
  readonly order:EditOrder
  readonly objects:Map<string,Extension>
  private ticket:string|undefined
  private readonly owner:Scope
  readonly sequencer:Sequencer<Dirty>
  closed:Promise<void>|undefined
  private active:Active|undefined
  private generation:number=ZERO
  private journal:Journal<Dirty>
  private scheduled:number|undefined
  private clear:(()=>void)|undefined
  private pending:Promise<void>=Promise.resolve()
  private snapshotRev:number
  private failed=false
  private constructor(readonly channel:StorageClient,readonly header:Head,private readonly clock:Clock,
    private readonly fail:(err:unknown)=>void,private readonly identity:()=>string,resume?:Resume){
    this.objects=resume?.objects??new Map()
    this.order=resume?.order??new EditOrder(channel.v['runtime.limits.maxHistoryOps'])
    this.snapshotRev=header.snapshotRev
    this.owner=Scope.root(channel.v,clock)
    this.sequencer=new Sequencer(header.doc,this.owner,header.fence,header.rev,channel.v,clock,row=>{
      this.journal.add(row)
      this.header.rev++;this.header.last=row.opId
    })
    this.journal=new Journal(channel.v,clock,batch=>{
      visit(batch,validationSlice(clock),e=>{
        this.pending=this.pending.then(async()=>{
          if(this.failed)return
          try{
            await this.write(e)
            this.journal.ack(e.opId,true)
          }catch(error){
            this.failed=true;this.journal.ack(e.opId,false);fail(error)
          }
        })
      })
    })
  }
  static async attach(address:Address,v:Values,now:Clock,host:Window,ink:Client,signal:AbortSignal,fail:(e:unknown)=>void,channel:StorageClient,resume?:Resume,serialHint?:number){
    try{
      const info=await channel.send<{head:Head;count:number;proposal?:unknown;resumed?:boolean}>({kind:'open',...address,v,...(resume?{resume:resume.ticket}:{})})
      demand(!info.head.quarantine,'Read-only quarantine '+info.head.quarantine)
      if(resume&&!info.resumed)await ink.send({kind:'start',values:v,restart:true})
      const store=new CanvasStore(channel,info.head,now,fail,()=>host.crypto.randomUUID(),info.resumed?resume:undefined)
      const serial=info.resumed?serialHint!:await store.replay(ink,info.count)
      const doc=host.document
      doc.addEventListener('visibilitychange',()=>{if(doc.hidden)store.flush('hidden')},{signal})
      host.addEventListener('pagehide',()=>store.flush('pagehide'),{signal})
      signal.addEventListener('abort',()=>{store.closed=store.close();void store.closed.catch(fail)},{once:true})
      return {store,serial,proposal:info.proposal,resumed:info.resumed}
    }catch(e){channel.stop();throw e}
  }
  async park(ink:Client):Promise<Resume|undefined>{
    if(this.active||this.failed||!this.saved||ink.depth||!this.header.rev)return
    const ticket=this.identity()
    const order=this.order.detached(this.clock)
    if(!(await ink.send({kind:'park',ticket})).parked)return
    this.ticket=ticket
    return {ticket,order,objects:this.objects}
  }
  private async replay(ink:Client,count:number){
    const ch=this.channel,v=ch.v
    const g=new Bound(v['storage.import.maxRows'],this.clock()+v['runtime.limits.hostTimeoutMs']+v['storage.persistence.closeAckTimeoutMs'],this.clock)
    let i:number=ZERO,serial:number=ZERO
    for(;i<count&&g.take();i++){
      const packet=await ch.send<ReplayPacket>({kind:'replay',index:i})
      if('strokes' in packet){
        const batch:Stroke[]=[]
        visit(packet.strokes,validationSlice(this.clock),item=>{
          const chunks:Channels[]=[],meta=JSON.parse(item.meta)
          unpack(chunks,ZERO,item.data,this.clock)
          batch[batch.length]={...meta,count:item.points,chunks}
          this.order.note('ink')
          serial=Math.max(serial,meta.z+ONE)
        })
        demand(batch.length>ZERO&&batch.length<=count-i,'Invalid replay batch')
        await ink.send({kind:'seed',batch,replay:true})
        i+=batch.length-ONE
        continue
      }
      const {op}=packet.single
      const meta=JSON.parse(op.meta)
      if(op.kind==='stroke'||op.kind==='adjust')this.order.note('ink')
      if(op.kind==='undo'||op.kind==='redo')this.order.step(op.kind,()=>{})
      switch(op.kind){
        case 'stroke':{
          const chunks:Channels[]=[],guard=validationSlice(this.clock)
          let j:number=ZERO
          for(;j<op.chunks.length&&guard.take();j++){
            const ref=op.chunks[j]!
            unpack(chunks,ref.offset,await ch.send<ArrayBuffer>({kind:'asset',ref}),this.clock)
          }
          demand(j===op.chunks.length,'Replay limit')
          await ink.send({kind:'append',stroke:{...meta,count:op.points,chunks}})
          serial=Math.max(serial,meta.z+ONE)
          break
        }
        case 'extension':{
          const e=extension(op.meta,this.clock)
          this.order.replay(e)
          if(e.after===null)this.objects.delete(e.id)
          else this.objects.set(e.id,e)
          break
        }
        case 'adjust':await ink.send({kind:'adjust',edit:meta});break
        case 'erase':{
          const path=op.points?await readSweep(op,meta.from,ch,this.clock):meta.path
          const result=await ink.send({kind:'erase',path,mode:meta.mode,legacySegments:!meta.fragments})
          if(result.affected)this.order.note('ink')
          break
        }
        case 'undo':case 'redo':await ink.send({kind:op.kind});break
        default:throw Error('Incorrect document kind')
      }
    }
    demand(i===count,'Replay timed out')
    return serial
  }
  private token():Token{
    return {doc:this.header.doc,fence:this.header.fence,generation:++this.generation,opId:this.identity()}
  }
  draft(s:Stroke){
    if(this.channel.v['storage.persistence.activeStrokeJournalMode']==='completed-only')return
    const a=this.active??={token:this.token(),checkpoints:new Checkpoints(this.channel.v,this.clock),ordinal:ZERO}
    const slice=a.checkpoints.next(s.count)
    if(slice){
      const data=pack(s,slice.from,slice.length,this.clock)
      this.channel.send({kind:'stage',token:a.token,offset:slice.from,ordinal:a.ordinal++,data,slot:'draft'}).catch(e=>{
        a.checkpoints.revoke();this.fail(e)
      })
    }
  }
  cancel(){
    if(!this.active)return
    const {checkpoints,token}=this.active
    this.active=undefined;checkpoints.revoke()
    this.channel.send({kind:'cancel',token}).catch(this.fail)
  }
  record(kind:Dirty['kind'],stroke?:Stroke,path?:Sweep[],payload?:string,mode?:Values['tools.eraser.mode']){
    demand(!this.failed,'Unsaved changes')
    const t=stroke&&this.active?this.active.token:this.token()
    if(stroke){this.active?.checkpoints.revoke();this.active=undefined}
    const points=stroke?.count??stagedSweeps(path),v=this.channel.v
    const estimated=(payload?.length??ZERO)*U32+(ONE+layout(v,points).count+(path?.length??ZERO))*HEADER_BYTES*U32
    const bytes=validateSize(points,estimated,v)
    const row:Dirty={...t,kind,base:this.header.rev,prev:this.header.last,bytes}
    if(stroke)row.stroke=stroke
    if(path)row.path=path
    if(mode)row.mode=mode
    if(payload)row.payload=payload
    this.sequencer.issue(row)
    this.arm()
    return t.opId
  }
  overrun=false
  observation?: (opId:string,step:'dispatch'|'ack',revision:number)=>void
  private disarm(){
    this.clear?.()
    this.scheduled=undefined;this.clear=undefined
  }
  private arm(){
    const due=this.journal.deadline
    if(due===undefined){this.disarm();return}
    const v=this.channel.v,target=dispatchTarget(v,this.journal.hard),at=Math.min(due,target)
    const delay=(time:number)=>Math.max(ZERO,Math.floor(time-this.clock()))
    const send=()=>{this.disarm();this.journal.flush('deadline')}
    const wake=()=>{
      if(this.overrun&&v['storage.persistence.persistenceMode']==='defer-on-overrun'&&this.clock()<target){
        this.scheduled=target
        this.clear=wakeDeadline(delay(target),send)
      }else send()
    }
    if(this.clock()>=target)send()
    else if(at!==this.scheduled){
      this.disarm()
      this.scheduled=at
      this.clear=wakeDeadline(delay(at),wake)
    }
  }
  private async publish(e:Dirty){
    const ch=this.channel,v=ch.v
    const {kind,base,prev,opId,generation,fence,doc,stroke}=e
    const token={doc,opId,generation,fence},refs:Ref[]=[]
    const points=stroke?.count??stagedSweeps(e.path)
    if(points)await streamPoints(points,v,this.clock,async(ordinal,offset,length)=>{
      const data=stroke?pack(stroke,offset,length,this.clock):packSweep(e.path!,offset,length,this.clock,v)
      refs[ordinal]=await ch.send<Ref>({kind:'stage',token,ordinal,offset,data,slot:'asset'})
    })
    const meta=e.payload??JSON.stringify(stroke?{id:stroke.id,z:stroke.z,start:stroke.start,style:stroke.style}:
      e.path?{mode:e.mode??v['tools.eraser.mode'],fragments:true,...(points?{from:e.path[ZERO]!.a}:{path:e.path})}:{})
    const op:Op={...token,kind,base,prev,meta,points,chunks:refs}
    return ch.send<Ack>({kind:'publish',op})
  }
  private async write(e:Dirty){
    const {doc,opId,base}=e,ch=this.channel,v=ch.v
    this.observation?.(opId,'dispatch',base+ONE)
    // A busy worker refused the request before starting it. Retain the queue
    // position and the opId, and repack any transferred (detached) buffers.
    const limit=ONE+v['runtime.limits.maxRetries']
    const guard=new Bound(limit,this.clock()+v['runtime.limits.hostTimeoutMs'],this.clock)
    let ack:Ack|undefined
    for(let i:number=ZERO;i<limit&&guard.take();i++){
      try{ack=await this.publish(e);break}
      catch(error){
        if(!(error instanceof Error)||error.message!=='Writer busy'||i+ONE===limit)throw error
        await new Promise<void>(ok=>wakeDeadline(v['runtime.limits.workerChunkMs']*(i+ONE),ok))
      }
    }
    demand(ack,'Writer busy')
    demand(ack.doc===doc&&ack.opId===opId&&ack.revision===base+ONE,'ACK mismatch')
    this.sequencer.acknowledge(opId,ack.revision)
    this.observation?.(opId,'ack',ack.revision)
    if(ack.revision-this.snapshotRev>=v['storage.persistence.compactionThresholdOps']){
      if(await ch.send<boolean>({kind:'compact'}))this.snapshotRev=ack.revision
    }
  }
  flush(reason:Trigger){this.disarm();this.journal.flush(reason);return this.pending}
  get outstanding(){return this.journal.depth}
  get blocked(){return this.failed}
  get saved(){return this.journal.saved}
  exportPending(){return this.journal.exportPending()}
  retry(){
    // Exhausting the retry budget must leave admission closed in both layers.
    this.journal.retry()
    this.failed=false
    return this.pending
  }
  async close(){
    this.cancel()
    await this.flush('close')
    demand(this.saved,'Unsaved operations retained')
    let closed=false
    try{await this.channel.send({kind:'close',...(this.ticket?{ticket:this.ticket}:{})});closed=true}
    finally{this.channel.stop(undefined,closed);this.owner.close()}
  }
}
