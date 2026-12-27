import {ZERO,ONE,HEX_OCTET,HEX_RADIX,DIGEST_HEX} from '../generated/registry.js'
import {type Clock,validationSlice,visit,Bound} from '../bounds.js'
import {Workspace,encode,demand,tables} from './db.js'
import type {Package,Entity,Resource} from '../package.js'
import type {Head} from './wal.js'
export async function hex(bytes:BufferSource,subtle:SubtleCrypto,now:Clock){
  let value=''
  visit(Array.from(new Uint8Array(await subtle.digest('SHA-256',bytes))),validationSlice(now),b=>{
    value+=b.toString(HEX_RADIX).padStart(HEX_OCTET,'0')
  })
  return value
}
export interface Ticket {doc:string;rev:number;hash:string;source:string;entities:number;resources:number}
export const catalogDoc='@imports'
const slot=(doc:string,src:string)=>['package',doc,src]
export async function stageData(pkg:Package,db:Workspace){
  demand(pkg.digest.length===DIGEST_HEX&&/^[a-f0-9]+$/.test(pkg.digest),'Source digest')
  const v=db.v,names=new Set<string>()
  const meta:{id:string;type:string;digest:string}[]=[]
  let total:number=ZERO,i:number=ZERO
  const g=new Bound(v['storage.import.maxBinaries'],db.now()+v['runtime.limits.hostTimeoutMs'],db.now)
  for(;i<pkg.resources.length&&g.take();i++){
    const a=pkg.resources[i]!
    total+=a.bytes.byteLength
    demand(!names.has(a.id)&&total<=v['storage.import.maxArchiveBytes']&&
      await hex(a.bytes,db.crypto,db.now)===a.digest,'Staged asset')
    names.add(a.id);meta[i]={id:a.id,type:a.type,digest:a.digest}
  }
  demand(i===pkg.resources.length,'Staging capacity')
  const guard=()=>new Bound(v['storage.import.maxRows'],db.now()+v['runtime.limits.hostTimeoutMs'],db.now)
  visit(pkg.entities,guard(),e=>{
    demand(!names.has(e.id)&&e.title!==undefined,'Staged identity')
    names.add(e.id)
  })
  visit(pkg.entities,guard(),e=>{
    demand((!e.parent||names.has(e.parent))&&(!e.asset||names.has(e.asset)),'Staged reference')
    if(e.cards)visit(e.cards,guard(),card=>demand(names.has(card.target),'Staged card'))
  })
  const encoded=encode(JSON.stringify([pkg.entities,meta]))
  demand(encoded.byteLength<=v['storage.import.maxManifestBytes'],'Staged metadata')
  return {meta,hash:await hex(encoded,db.crypto,db.now)}
}
// Staging is private to this worker. No database row exists before the atomic publish.
export async function publishPackage(db:Workspace,h:Head,pkg:Package,expected:string,signal:AbortSignal){
  demand(h.doc===catalogDoc,'Reserved namespace')
  const {meta,hash}=await stageData(pkg,db)
  demand(hash===expected&&!signal.aborted,'Cancelled or staging mismatch')
  return db.transaction(tables(),async s=>{
    const cancel=()=>s.tx.abort()
    signal.addEventListener('abort',cancel,{once:true})
    s.tx.addEventListener('complete',()=>signal.removeEventListener('abort',cancel),{once:true})
    s.tx.addEventListener('abort',()=>signal.removeEventListener('abort',cancel),{once:true})
    const doc=h.doc,source=pkg.digest,token='import/'+source
    const saved=await s.get<Ticket>('receipts',[doc,token])
    if(saved){demand(saved.hash===hash,'Import replay conflict');return saved}
    const live=await s.get<Head>('heads',doc)
    demand(!signal.aborted&&live&&!live.quarantine&&live.fence===h.fence&&live.rev===h.rev,'Superseded import')
    const rev=h.rev+ONE
    const ticket:Ticket={rev,doc,hash,source,entities:pkg.entities.length,resources:meta.length}
    const cap=db.v['storage.persistence.snapshotBlockBytes'],guard=validationSlice(db.now)
    visit(pkg.resources,guard,item=>{
      const blocks=Math.ceil(item.bytes.byteLength/cap),part=validationSlice(db.now)
      let i:number=ZERO
      for(;i<blocks&&part.take();i++)
        s.table('assets').add(item.bytes.slice(i*cap,(i+ONE)*cap),['package',doc,item.id,i])
      demand(i===blocks,'Import chunk limit')
    })
    await s.append('projections',slot(doc,source),{entities:pkg.entities,meta})
    await s.append('manifests',[doc,rev],ticket)
    await s.append('receipts',[doc,token],ticket)
    await s.set('heads',doc,{...live,rev,last:token,snapshotRev:rev})
    await s.append('outbox',[doc,rev],{doc,rev,base:h.rev,opId:token,source})
    return ticket
  })
}
export async function readPackage(db:Workspace,doc:string,source:string):Promise<Package|undefined>{
  const ticket=await db.read<Ticket>('receipts',[doc,'import/'+source])
  if(!ticket)return
  const bundle=await db.read<{entities:Entity[];meta:Omit<Resource,'bytes'>[]}>('projections',slot(doc,source))
  demand(bundle&&bundle.entities.length===ticket.entities&&bundle.meta.length===ticket.resources,'Incomplete import')
  const pkg:Package={digest:source,entities:bundle.entities,resources:[]}
  const g=validationSlice(db.now)
  let i:number=ZERO
  for(;i<bundle.meta.length&&g.take();i++){
    const meta=bundle.meta[i]!,parts:ArrayBuffer[]=[]
    const max=db.v['runtime.limits.maxCursorsPerJob'],part=new Bound(max,db.now()+db.v['runtime.limits.hostTimeoutMs'],db.now)
    let n:number=ZERO
    for(;n<max&&part.take();n++){
      const chunk=await db.read<ArrayBuffer>('assets',['package',doc,meta.id,n])
      if(!chunk)break
      parts[n]=chunk
    }
    pkg.resources[i]={...meta,bytes:await new Blob(parts).arrayBuffer()}
  }
  demand(i===bundle.meta.length&&(await stageData(pkg,db)).hash===ticket.hash,'Readback mismatch')
  return pkg
}
