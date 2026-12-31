import {ONE,ZERO,STRIDE} from '../generated/registry.js'
import {validationSlice,visit} from '../bounds.js'
import {answer,Workspace,Session,demand,natural,encode,tables} from './db.js'
import {extension,materialize} from './extensions.js'
import {validateSize,layout} from './persistence.js'

export interface Head {doc:string;fence:number;rev:number;last:string;snapshotRev:number;epoch:number;quarantine?:string}
export interface Token {doc:string;fence:number;opId:string;generation:number}
export interface Ref extends Token {hash:string;ordinal:number;bytes:number;offset:number;slot:'draft'|'asset'}
export interface Draft extends Token {points:number;chunks:Ref[]}
export interface Op extends Token {kind:'adjust'|'stroke'|'erase'|'undo'|'redo'|'note'|'library'|'import'|'board'|'html'|'pdf'|'extension'
  base:number;prev:string;meta:string;points:number;chunks:Ref[]}
export interface Row {op:Op;rev:number;digest:string}
export interface Ack {doc:string;opId:string;revision:number;digest:string;durability:IDBTransactionDurability}
export const same=(a:Token,b:Token)=>a.doc===b.doc&&a.opId===b.opId&&a.generation===b.generation&&a.fence===b.fence
export const key=(ref:Ref)=>[ref.slot,ref.doc,ref.fence,ref.opId,ref.generation,ref.hash,ref.ordinal]
const dead=(doc:string)=>['draft-tombstone',doc]
export const known=(op:Op)=>['adjust','stroke','erase','undo','redo','note','library','import','board','html','pdf','extension'].includes(op.kind)
export async function head(s:Session,t:Token){
  const h=await s.get<Head>('heads',t.doc)
  demand(h&&!h.quarantine&&h.fence===t.fence&&natural(t.generation)&&t.opId,'Read-only or stale fence')
  return h
}
export function check(v:Workspace,op:Op){
  const cfg=v.v
  demand(known(op)&&natural(op.base)&&natural(op.fence)&&natural(op.generation)&&op.doc&&op.opId&&typeof op.meta==='string','Malformed op')
  if(op.kind==='erase'&&op.points){
    const meta=JSON.parse(op.meta)
    demand(op.points<=cfg['runtime.limits.maxIterations']&&meta?.fragments===true&&meta.path===undefined&&
      Number.isFinite(meta.from?.x)&&Number.isFinite(meta.from?.y)&&['point','stroke','segment'].includes(meta.mode),'Eraser payload')
  }else demand(op.kind==='stroke'?op.points>ZERO:op.points===ZERO,'Point kind')
  const {capacity,count}=layout(cfg,op.points)
  demand(count===op.chunks.length,'Chunk count')
  let points:number=ZERO
  visit(op.chunks,validationSlice(v.now),(c,i)=>{
    const length=Math.min(op.points-points,capacity)
    demand(c.slot==='asset'&&same(op,c)&&c.offset===points&&c.bytes===length*STRIDE&&c.ordinal===i&&c.hash,'Chunk chain')
    points+=length
  })
  const bytes=encode(JSON.stringify(op))
  validateSize(op.points,bytes.length,cfg)
  return bytes
}
export class Wal {
  constructor(readonly store:Workspace){}
  acquire(doc:string){
    demand(doc&&doc.length<=this.store.v['runtime.limits.maxPatchEntries'],'Invalid document')
    return this.store.transaction(['heads'],async s=>{
      const h=await s.get<Head>('heads',doc)??{doc,rev:ZERO,last:'',snapshotRev:ZERO,fence:ZERO,epoch:ONE}
      if(!h.quarantine){
        demand(natural(h.fence+ONE),'Fence overflow')
        h.fence++
        await s.set('heads',doc,h)
      }
      return h
    })
  }
  async stage(t:Token,ordinal:number,offset:number,data:ArrayBuffer,slot:Ref['slot']='asset'){
    const {v}=this.store
    demand(natural(ordinal)&&ordinal<v['runtime.limits.maxCursorsPerJob']&&natural(offset)&&
      data.byteLength>ZERO&&data.byteLength<=v['storage.persistence.strokeChunkBytes']&&
      data.byteLength%STRIDE===ZERO&&offset+data.byteLength/STRIDE<=v['runtime.limits.maxPointsPerStroke'],'Chunk shape')
    if(slot==='draft')demand(v['storage.persistence.activeStrokeJournalMode']==='long-stroke-draft'&&
      data.byteLength/STRIDE<=v['storage.persistence.longStrokeCheckpointMaxPoints'],'Draft disabled or excessive')
    const ref:Ref={doc:t.doc,opId:t.opId,generation:t.generation,fence:t.fence,slot,ordinal,offset,bytes:data.byteLength,hash:await this.store.hash(data)}
    return this.store.transaction(['heads','assets','projections','drafts','receipts'],async s=>{
      await head(s,t)
      if(slot==='draft'){
        const d=await s.get<Draft>('drafts',t.doc)
        const mark=await s.get<Token>('projections',dead(t.doc))
        demand(!mark||mark.fence<t.fence||mark.generation<t.generation,'Revoked draft')
        demand(!await s.get<Ack>('receipts',[t.doc,t.opId]),'Already committed')
        demand(!d||same(d,t)||d.fence<t.fence||d.generation<t.generation,'Late draft')
        const prefix:Draft=d&&same(d,t)?d:{...t,chunks:[],points:ZERO}
        demand(offset===prefix.points&&ordinal===prefix.chunks.length,'Draft gap')
        prefix.chunks[ordinal]=ref;prefix.points+=data.byteLength/STRIDE
        await s.set('drafts',t.doc,prefix)
      }
      const k=key(ref)
      if(!await answerKey(s,k))await s.append('assets',k,data)
      return ref
    })
  }
  async purge(s:Session,t:Token){
    const d=await s.get<Draft>('drafts',t.doc)
    const mark=await s.get<Token>('projections',dead(t.doc))
    if(!mark||mark.fence<t.fence||mark.generation<t.generation)
      await s.set('projections',dead(t.doc),{doc:t.doc,opId:t.opId,fence:t.fence,generation:t.generation})
    if(d&&same(d,t))await s.remove('drafts',t.doc)
  }
  cancel(t:Token){
    return this.store.transaction(['heads','projections','drafts'],async s=>{await head(s,t);await this.purge(s,t)})
  }
  // Bounded sweep. Never collect a chunk owned by a receipt, current writer or surviving draft.
  async collect(h:Head){
    if(h.quarantine)return ZERO
    const store=this.store
    return store.transaction(['heads','receipts','assets','projections','drafts'],async s=>{
      demand((await s.get<Head>('heads',h.doc))?.fence===h.fence,'Stale collector')
      const d=await s.get<Draft>('drafts',h.doc)
      let removed:number=ZERO
      const slots=['asset','draft'],scan=validationSlice(store.now)
      const limit=store.v['runtime.limits.maxQueueDepth']
      for(let n:number=ZERO;n<slots.length&&scan.take();n++){
        const slot=slots[n]!,position=['collect',slot,h.doc]
        const prior=await s.get<IDBValidKey>('projections',position)
        const range=IDBKeyRange.bound(prior??[slot,h.doc],[slot,h.doc,h.fence],true,true)
        const keys=await answer(s.table('assets').getAllKeys(range,limit))
        // Fire receipt lookups in the same bounded transaction. Serial
        // round trips per committed stroke stall WebView page activation.
        const receipts:IDBRequest<Ack|undefined>[]=[]
        if(slot==='asset'&&keys.length){
          visit(keys,validationSlice(store.now),k=>{
            const [,,,id]=k as IDBValidKey[]
            receipts[receipts.length]=s.table('receipts').get([h.doc,id!])
          })
          await answer(receipts[receipts.length-ONE]!)
        }
        const cursor=validationSlice(store.now)
        let i:number=ZERO
        for(;i<keys.length&&cursor.take();i++){
          const k=keys[i] as IDBValidKey[]
          const [,,fence,id,generation]=k
          if(slot==='asset'?receipts[i]!.result:d&&d.fence===fence&&d.opId===id&&d.generation===generation)continue
          await s.remove('assets',k);removed++
        }
        if(i&&i===limit)await s.set('projections',position,keys[i-ONE])
        else await s.remove('projections',position)
      }
      return removed
    })
  }
  async publish(op:Op){
    const store=this.store,v=store.v
    const record=op.kind==='extension'?extension(op.meta,store.now):undefined
    const hash=await store.hash(check(store,op))
    return store.transaction(tables(),async s=>{
      const k=[op.doc,op.opId]
      const old=await s.get<Ack>('receipts',k)
      if(old){demand(old.digest===hash,'Conflicting replay');return old}
      const h=await head(s,op)
      demand(h.rev===op.base&&h.last===op.prev&&natural(h.rev+ONE),'Predecessor conflict')
      demand(h.rev-h.snapshotRev<v['storage.persistence.maxJournalRecoveryOps'],'Compaction required')
      const g=validationSlice(store.now)
      let i:number=ZERO
      for(;i<op.chunks.length&&g.take();i++){
        const ref=op.chunks[i]!,data=await s.get<ArrayBuffer>('assets',key(ref))
        demand(data&&data.byteLength===ref.bytes,'Missing staged chunk')
      }
      demand(i===op.chunks.length,'Publish budget')
      const depth=await countOutbox(s)
      demand(depth<v['storage.import.maxRows'],'Outbox full')
      const rev=h.rev+ONE
      const ack:Ack={doc:op.doc,opId:op.opId,revision:rev,digest:hash,durability:s.tx.durability}
      const row:Row={op,rev,digest:hash}
      if(record)await materialize(s,h.doc,rev,record)
      await s.append('operations',[h.doc,rev],row)
      await s.append('receipts',k,ack)
      await s.append('outbox',[h.doc,rev],{opId:op.opId,base:op.base,doc:op.doc,rev})
      await s.set('heads',h.doc,{...h,last:op.opId,rev})
      if(op.kind==='stroke')await this.purge(s,op)
      return ack
    })
  }
}
const answerKey=(s:Session,k:IDBValidKey)=>answer(s.table('assets').getKey(k))
const countOutbox=(s:Session)=>answer(s.table('outbox').count())
