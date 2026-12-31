import {ONE,ZERO,STRIDE,INK_CHUNK,U32,HEADER_BYTES} from '../generated/registry.js'
import {Bound,validationSlice,visit} from '../bounds.js'
import {answer,Workspace,demand,natural,encode} from './db.js'
import {type Row,type Head,type Draft,type Ack,type Ref,key,check,same} from './wal.js'

interface Block {hash:string;size:number}
interface Snapshot {doc:string;rev:number;last:string;blocks:Block[];checksum:string}
// One-use handoff of already verified bytes to the ink replay cursor.
type Handoff=Map<number,ArrayBuffer>
export interface Recovery {head:Head;rows:Row[];proposal?:Draft}
export async function asset(store:Workspace,ref:Ref){
  const data=await store.read<ArrayBuffer>('assets',key(ref))
  return verifiedAsset(store,ref,data)
}
async function verifiedAsset(store:Workspace,ref:Ref,data?:ArrayBuffer){
  demand(data&&data.byteLength===ref.bytes&&await store.hash(data)===ref.hash,'Asset corruption')
  return data
}
async function readBlocks(store:Workspace,h:Head){
  const rev=h.snapshotRev
  if(!rev)return []
  const manifest=await store.read<Snapshot>('manifests',[h.doc,rev])
  demand(manifest&&manifest.rev===rev&&manifest.doc===h.doc,'Missing snapshot')
  const blocks=manifest.blocks,rows:Row[]=[]
  demand(await store.hash(encode(JSON.stringify(blocks)))===manifest.checksum,'Manifest integrity')
  let i:number=ZERO,total:number=ZERO
  const g=validationSlice(store.now)
  for(;i<blocks.length&&g.take();i++){
    const b=blocks[i]!
    const bytes=await store.read<Uint8Array<ArrayBuffer>>('snapshots',[h.doc,rev,i])
    total+=b.size
    demand(bytes&&bytes.byteLength===b.size&&b.size<=store.v['storage.persistence.snapshotBlockBytes']&&
      total<=store.v['storage.persistence.cacheBytes']&&await store.hash(bytes)===b.hash,'Snapshot corruption')
    const page:Row[]=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
    demand(Array.isArray(page)&&page.length+rows.length<=rev,'Snapshot bounds')
    visit(page,validationSlice(store.now),entry=>{rows[rows.length]=entry})
  }
  demand(i===blocks.length&&rows.length===rev&&rows[rev-ONE]?.op.opId===manifest.last,'Snapshot incomplete')
  return rows
}
class ReplayBudget extends Error {}
// Queue all reads in one bounded transaction. Completion guarantees that every
// request has a result. No async hashing keeps an IDB transaction open.
async function readBatch(store:Workspace,doc:string,rows:Row[],start:number,end:number,verify:boolean){
  const requests:IDBRequest<Ack|undefined>[]=[],assets:IDBRequest<ArrayBuffer|undefined>[]=[]
  let budgetBytes=store.v['runtime.limits.maxIpcBytes']
  await store.transaction(['receipts','assets'],async s=>{
    const table=s.table('receipts'),budget=validationSlice(store.now)
    let i=start
    for(;i<end&&budget.take();i++){
      const row=rows[i]
      demand(row&&row.rev===i+ONE&&row.op.doc===doc,'Revision gap')
      if(verify)requests[i-start]=table.get([doc,row.op.opId])
      const ref=row.op.chunks[ZERO]
      if(ref&&row.op.chunks.length===ONE&&natural(ref.bytes)&&ref.bytes<=budgetBytes){
        budgetBytes-=ref.bytes
        assets[i-start]=s.table('assets').get(key(ref))
      }
    }
    if(i!==end)throw new ReplayBudget('Receipt read budget')
  },false)
  return {requests,assets}
}
interface StrokePacket {meta:string;points:number;data:ArrayBuffer}
export type ReplayPacket={single:Row}|{strokes:StrokePacket[]}
// Bound the wire size and the padded channels allocated on the receiving side.
// Edits and multipart strokes retain their original order on the single command path.
export async function replayPacket(store:Workspace,doc:string,rows:Row[],start:number,transfer?:Handoff):Promise<ReplayPacket>{
  demand(natural(start)&&start<rows.length,'Replay cursor')
  const v=store.v,limit=Math.min(rows.length,start+v['storage.persistence.journalMaxDirtyOps'],start+v['runtime.limits.maxQueueDepth'])
  const budget=validationSlice(store.now)
  let end=start,bytes:number=HEADER_BYTES
  for(;end<limit&&budget.take();end++){
    const op=rows[end]!.op
    if(op.kind!=='stroke'||op.chunks.length!==ONE||!!transfer?.has(start)!==!!transfer?.has(end))break
    bytes+=Math.ceil(op.points/INK_CHUNK)*INK_CHUNK*STRIDE+op.meta.length*U32+HEADER_BYTES
    if(bytes>v['runtime.limits.maxIpcBytes'])break
  }
  if(end===start)return {single:rows[start]!}
  const assets=transfer?.has(start)?undefined:(await readBatch(store,doc,rows,start,end,false)).assets
  const strokes:StrokePacket[]=[]
  const slice=validationSlice(store.now)
  let i=start
  for(;i<end&&slice.take();i++){
    const {meta,points,chunks}=rows[i]!.op
    const data=transfer?.get(i)??await verifiedAsset(store,chunks[ZERO]!,assets?.[i-start]?.result)
    transfer?.delete(i)
    strokes[i-start]={meta,points,data}
  }
  demand(i===end,'Replay transfer deadline')
  return {strokes}
}
async function verifyRow(store:Workspace,row:Row,doc:string,rev:number,prev:string,receipt:Ack|undefined,cached?:IDBRequest<ArrayBuffer|undefined>){
  demand(row&&row.rev===rev&&row.op.base===rev-ONE&&row.op.prev===prev&&row.op.doc===doc,'Revision gap')
  const op=row.op
  demand(await store.hash(check(store,op))===row.digest,'WAL integrity')
  demand(receipt?.revision===rev&&receipt.doc===doc&&receipt.opId===op.opId&&receipt.digest===row.digest,'Receipt mismatch')
  let i:number=ZERO
  const g=validationSlice(store.now)
  for(;i<op.chunks.length&&g.take();i++){
    if(cached)await verifiedAsset(store,op.chunks[i]!,cached.result)
    else await asset(store,op.chunks[i]!)
  }
  demand(i===op.chunks.length,'Asset budget')
}
async function restore(store:Workspace,h:Head,transfer?:Handoff){
  let room=store.v['runtime.limits.maxIpcBytes']
  const v=store.v,max=v['storage.persistence.maxJournalRecoveryOps'],diff=h.rev-h.snapshotRev
  demand(natural(h.rev)&&natural(h.snapshotRev)&&natural(diff)&&diff<=max&&h.rev<=v['storage.import.maxRows'],'Replay overflow')
  const rows=await readBlocks(store,h)
  const g=new Bound(v['runtime.limits.maxCursorsPerJob'],store.now()+v['storage.persistence.closeAckTimeoutMs']+v['runtime.limits.hostTimeoutMs'],store.now)
  const cap=Math.min(v['runtime.limits.maxIterations'],v['runtime.limits.maxQueueDepth'],v['storage.persistence.journalMaxDirtyOps'])
  let n:number=ZERO,prev='',bytes:number=ZERO
  const batches=Math.ceil(h.rev/cap)
  for(;n<batches&&g.take();n++){
    const start=n*cap,end=Math.min(h.rev,start+cap)
    if(end>h.snapshotRev){
      const range=IDBKeyRange.bound([h.doc,Math.max(start,h.snapshotRev)+ONE],[h.doc,end])
      const list=await store.transaction(['operations'],s=>answer<Row[]>(s.table('operations').getAll(range,cap)),false)
      visit(list,validationSlice(store.now),e=>{rows[rows.length]=e})
    }
    const batch=await readBatch(store,h.doc,rows,start,end,true)
    // Bound in-flight checks by the same receipt batch. Observe all failures,
    // then consume in revision order. Multipart reads remain serial.
    const checks:Promise<unknown>[]=[],chunk=validationSlice(store.now)
    let i=start
    for(;i<end&&chunk.take();i++){
      const row=rows[i]!,at=i-start,asset=batch.assets[at]
      const checked=verifyRow(store,row,h.doc,i+ONE,prev,batch.requests[at]!.result,asset)
      if(asset||!row.op.chunks.length)checks[at]=checked.catch(error=>({error}))
      else await checked
      bytes+=encode(JSON.stringify(row)).length
      demand(bytes<=v['storage.persistence.cacheBytes'],'Recovery capacity')
      prev=row.op.opId
    }
    const consume=validationSlice(store.now)
    let j=start
    for(;j<i&&consume.take();j++){
      const failure=await checks[j-start] as {error:unknown}|undefined
      if(failure)throw failure.error
      const data=batch.assets[j-start]?.result
      if(transfer&&data&&rows[j]!.op.kind==='stroke'&&data.byteLength<=room&&transfer.size<v['runtime.limits.maxIterations']){
        transfer.set(j,data);room-=data.byteLength
      }
    }
    if(j!==i)throw new ReplayBudget('Handoff budget')
    if(i!==end)throw new ReplayBudget('Verification budget')
  }
  if(n!==batches||store.now()>=g.deadline)throw new ReplayBudget('Replay budget exhausted')
  demand(rows.length===h.rev&&prev===h.last,'WAL tail mismatch')
  return rows
}
import {verifyExtensions} from './extensions.js'
export async function recover(store:Workspace,h:Head,transfer?:Handoff):Promise<Recovery>{
  if(h.quarantine)return {head:h,rows:[]}
  let rows:Row[]
  try{rows=await restore(store,h,transfer);await verifyExtensions(store,h.doc,rows)}
  catch(e){
    // A deadline failure rejects the open. Never mark intact data as corrupt.
    if(e instanceof ReplayBudget)throw e
    const quarantine=String(e)
    const head=await store.transaction(['heads'],async s=>{
      const actual=await s.get<Head>('heads',h.doc)
      demand(actual?.fence===h.fence&&actual.rev===h.rev,'Recovery superseded')
      actual.quarantine=quarantine;await s.set('heads',h.doc,actual)
      return actual
    })
    return {head,rows:[]}
  }
  const result:Recovery={head:h,rows}
  const d=await store.read<Draft>('drafts',h.doc)
  if(d&&!await store.read('receipts',[h.doc,d.opId])){
    const mark=await store.read<Draft>('projections',['draft-tombstone',h.doc])
    if(mark&&(mark.fence>d.fence||mark.fence===d.fence&&mark.generation>=d.generation))return result
    const g=validationSlice(store.now)
    let i:number=ZERO,points:number=ZERO
    for(;i<d.chunks.length&&g.take();i++){
      const ref=d.chunks[i]!
      if(ref.ordinal!==i||ref.offset!==points||ref.slot!=='draft'||!same(d,ref))return result
      try{points+=(await asset(store,ref)).byteLength/STRIDE}catch{return result}
    }
    if(points===d.points&&i===d.chunks.length&&points>ZERO)result.proposal=d
  }
  return result
}
// Snapshot immutable command blocks at R. The outbox and receipts still own the retained WAL.
export async function compact(store:Workspace,h:Head){
  if(h.quarantine||h.rev-h.snapshotRev<store.v['storage.persistence.compactionThresholdOps'])return false
  const rows=await restore(store,h),blocks:Block[]=[],data:Uint8Array<ArrayBuffer>[]=[]
  const cap=store.v['storage.persistence.snapshotBlockBytes']
  const g=new Bound(store.v['storage.import.maxRows'],store.now()+store.v['runtime.limits.hostTimeoutMs'],store.now)
  let index:number=ZERO,body=''
  const seal=async()=>{
    const bytes=encode('['+body+']')
    demand(blocks.length<store.v['runtime.limits.maxIterations']&&bytes.length<=cap,'Snapshot capacity')
    blocks[blocks.length]={hash:await store.hash(bytes),size:bytes.length}
    data[data.length]=bytes;body=''
  }
  let size:number=ZERO
  for(;index<rows.length&&g.take();index++){
    const text=JSON.stringify(rows[index]),length=encode(text).length
    if(body&&size+length+ONE>cap){await seal();size=ZERO}
    if(!body)size=ONE+ONE
    else{body+=',';size++}
    body+=text;size+=length
  }
  demand(index===rows.length,'Snapshot budget')
  if(body)await seal()
  const manifest:Snapshot={doc:h.doc,rev:h.rev,last:h.last,blocks,checksum:await store.hash(encode(JSON.stringify(blocks)))}
  return store.transaction(['heads','snapshots','manifests'],async s=>{
    const current=await s.get<Head>('heads',h.doc)
    demand(current&&!current.quarantine&&current.fence===h.fence&&current.rev>=h.rev,'Compaction superseded')
    if(current.snapshotRev>=h.rev)return false
    visit(data,validationSlice(store.now),(item,i)=>{s.table('snapshots').add(item,[h.doc,h.rev,i])})
    await s.append('manifests',[h.doc,h.rev],manifest)
    current.snapshotRev=h.rev
    await s.set('heads',h.doc,current)
    return true
  })
}
