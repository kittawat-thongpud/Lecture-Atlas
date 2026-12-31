import {type Values,ONE} from '../generated/registry.js'
import {type Clock,validationSlice,visit} from '../bounds.js'
import {Workspace,demand,natural,type Table,answer,tables} from './db.js'
import {Wal,type Head,type Token,type Op,type Ref} from './wal.js'
import type {Package} from '../package.js'
import {catalogDoc,publishPackage,stageData,readPackage} from './import-store.js'
import {recover,compact,asset,replayPacket,type ReplayPacket,type Recovery} from './recover.js'

import {Vault,linkSticker,type Mutation} from './extensions.js'
export type Job=
  |{kind:'private-read';id:string;key:string}
  |{kind:'private-write';id:string;mutation:Mutation}
  |{kind:'sticker';collection:string;id:string;bytes:ArrayBuffer;mime:string}
  |{kind:'open';workspace:string;doc:string;v:Values;resume?:string}
  |{kind:'import';pkg:Package}
  |{kind:'package';source:string}
  |{kind:'stage';token:Token;ordinal:number;offset:number;data:ArrayBuffer;slot:Ref['slot']}
  |{kind:'publish';op:Op}
  |{kind:'cancel';token:Token}
  |{kind:'receipt';opId:string}
  |{kind:'catalog'}
  |{kind:'preview';id:string;revision:number;image:Blob}
  |{kind:'asset';ref:Ref}
  |{kind:'row'|'replay';index:number}
  |{kind:'export';table:Table;after?:IDBValidKey}
  |{kind:'close';ticket?:string}
  |{kind:'status'|'compact'}
interface Channel{
  onmessage:((e:MessageEvent<{id:number;job:Job}>)=>void)|null
  postMessage(data:unknown,transfer:Transferable[]):void
}
export class Authority {
  private parked=new Map<string,{name:string;head:Head}>()
  private writer:Wal|undefined
  private transfer=new Map<number,ArrayBuffer>()
  private snapshot:Recovery|undefined
  private current:Head|undefined
  constructor(private readonly factory:IDBFactory,private readonly subtle:SubtleCrypto,private readonly now:Clock){}
  async request(job:Job):Promise<unknown>{
    if(job.kind==='open'){
      demand(!this.writer&&job.v['runtime.limits.reservedStorageWorkers']===ONE,'Writer already owned')
      const db=await Workspace.open(this.factory,job.workspace,job.v,this.now,this.subtle)
      const writer=new Wal(db)
      this.writer=writer
      const header=await writer.acquire(job.doc)
      // A ticket exists only after a successful close in this same worker.
      // Always reacquire the fence. Another writer, a changed head, quarantine,
      // or an evicted ticket must go through the full integrity/replay path.
      const saved=job.resume?this.parked.get(job.resume):undefined,b=saved?.head
      if(job.resume)this.parked.delete(job.resume)
      const resumed=!!b&&saved?.name===db.db.name&&!header.quarantine&&b.doc===header.doc&&b.epoch===header.epoch&&
        b.rev===header.rev&&b.last===header.last&&b.snapshotRev===header.snapshotRev&&b.fence+ONE===header.fence
      const snap:Recovery=resumed||job.doc===catalogDoc?{head:header,rows:[]}:await recover(db,header,this.transfer)
      this.current=snap.head;this.snapshot=snap
      if(!resumed&&!snap.head.quarantine)await writer.collect(snap.head)
      return {head:snap.head,count:snap.rows.length,proposal:snap.proposal,resumed}
    }
    const w=this.writer,h=this.current
    demand(w&&h,'Writer unavailable')
    const db=w.store
    demand(h.doc!==catalogDoc||['import','package','close','status','export'].includes(job.kind),'Reserved namespace')
    switch(job.kind){
      case 'import':{
        const plan=await stageData(job.pkg,db)
        const t=await publishPackage(db,h,job.pkg,plan.hash,new AbortController().signal)
        if(t.rev>h.rev){h.rev=t.rev;h.snapshotRev=t.rev;h.last='import/'+t.source}
        return t
      }
      case 'package':return readPackage(db,h.doc,job.source)
      case 'private-read':return new Vault(db,job.id,h.doc).get(job.key)
      case 'private-write':return new Vault(db,job.id,h.doc).cas(job.mutation)
      case 'sticker':return linkSticker(db,job.collection,job.id,job.bytes,job.mime)
      case 'stage':
        demand(job.token.doc===h.doc&&job.token.fence===h.fence,'Stale lease')
        return w.stage(job.token,job.ordinal,job.offset,job.data,job.slot)
      case 'publish':{
        demand(job.op.doc===h.doc&&job.op.fence===h.fence,'Stale lease')
        const ack=await w.publish(job.op)
        if(ack.revision>h.rev){h.rev=ack.revision;h.last=job.op.opId}
        return ack
      }
      case 'compact':{
        const ok=await compact(db,{...h})
        if(ok)h.snapshotRev=h.rev
        return ok
      }
      case 'cancel':
        demand(job.token.doc===h.doc&&job.token.fence===h.fence,'Stale lease')
        return w.cancel(job.token)
      case 'catalog':return db.transaction(['heads'],s=>answer(s.table('heads').getAll(undefined,db.v['runtime.limits.maxQueueDepth'])),false)
      case 'preview':{
        demand(job.image.size<=db.v['runtime.limits.maxIpcBytes']&&natural(job.revision),'Preview bounds')
        return db.transaction(['projections'],async s=>{
          const k=['preview',h.doc,job.id],old=await s.get<{revision:number}>('projections',k)
          if(old&&old.revision>=job.revision)return false
          await s.set('projections',k,{revision:job.revision,image:job.image})
          return true
        })
      }
      case 'receipt':return db.read('receipts',[h.doc,job.opId])
      case 'status':return h
      case 'replay':return replayPacket(db,h.doc,this.snapshot!.rows,job.index,this.transfer)
      case 'row':
        demand(natural(job.index)&&job.index<this.snapshot!.rows.length,'Replay cursor')
        return this.snapshot!.rows[job.index]
      case 'asset':demand(job.ref.doc===h.doc,'Document mismatch');return asset(db,job.ref)
      case 'export':{
        demand(tables().includes(job.table),'Unknown table')
        return db.transaction([job.table],async s=>{
          const cursor=await answer(s.table(job.table).openCursor(job.after===undefined?undefined:IDBKeyRange.lowerBound(job.after,true)))
          return cursor?{key:cursor.key,value:cursor.value}:null
        },false)
      }
      case 'close':
        if(job.ticket&&!h.quarantine&&!this.snapshot?.proposal&&h.doc!==catalogDoc){
          if(this.parked.size>=db.v['runtime.limits.maxQueueDepth'])this.parked.delete(this.parked.keys().next().value!)
          this.parked.set(job.ticket,{name:db.db.name,head:{...h}})
        }
        this.transfer.clear();db.close();this.writer=undefined;this.current=undefined;this.snapshot=undefined;return
    }
  }
}
export function serveStorage(port:Channel,factory:IDBFactory,subtle:SubtleCrypto,now:Clock){
  const instance=new Authority(factory,subtle,now)
  let busy=false
  port.onmessage=async({data:{id,job}})=>{
    if(busy){port.postMessage({id,error:'Writer busy'},[]);return}
    busy=true
    try{
      const value=await instance.request(job)
      const transfer:Transferable[]=value instanceof ArrayBuffer?[value]:[]
      if(job.kind==='replay'){
        const packet=value as ReplayPacket
        if('strokes' in packet)visit(packet.strokes,validationSlice(now),s=>{transfer[transfer.length]=s.data})
      }
      port.postMessage({id,value},transfer)
    }catch(e){port.postMessage({id,error:String(e)},[])}
    finally{busy=false}
  }
}
