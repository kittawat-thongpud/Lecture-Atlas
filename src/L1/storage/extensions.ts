import {limits} from '../generated/extensions.js'
import {ONE,ZERO,type Values} from '../generated/registry.js'
import {type Clock,validationSlice,visit,Bound} from '../bounds.js'
import {safeKey,strictJson} from '../data.js'
import {answer,type Workspace,demand,encode,type Session,natural} from './db.js'

export interface Extension {
  provider:string
  id:string
  before:string|null
  after:string|null
  fallback:string
  alt:string
}
export interface Material extends Extension {rev:number;doc:string}
export function identifier(id:unknown):asserts id is string{
  demand(typeof id==='string'&&id.length<=limits.maxIdentifierBytes&&/^[\w.-]+$/.test(id)&&safeKey(id),'INVALID_PAYLOAD')
}
export function extension(text:string,now:Clock){
  demand(typeof text==='string'&&encode(text).length<=limits.maxPluginDocBytes,'QUOTA_EXCEEDED')
  const o=strictJson(text,now,limits.maxPayloadDepth,limits.maxPayloadNodes,limits.maxPluginDocBytes,limits.portTimeoutMs)
  identifier(o.provider);identifier(o.id)
  demand(Object.keys(o).length===Object.keys({provider:null,id:null,before:null,after:null,fallback:null,alt:null}).length&&
    (typeof o.before==='string'||o.before===null)&&(typeof o.after==='string'||o.after===null)&&
    o.before!==o.after&&typeof o.fallback==='string'&&o.fallback&&typeof o.alt==='string'&&o.alt,'INVALID_PAYLOAD')
  return o as unknown as Extension
}
type Usage={kv:number;docs:number;keys:number}
const account=(id:string)=>['ext-usage',id]
async function usage(s:Session,id:string){
  return await s.get<Usage>('projections',account(id))??{kv:ZERO,docs:ZERO,keys:ZERO}
}
export async function materialize(s:Session,doc:string,rev:number,e:Extension){
  const key=[doc,e.provider,e.id],opaque={...e,doc,rev},balance=await usage(s,e.provider)
  const prev=await s.get<Material>('doc_ext_data',key)
  demand((prev?.after??null)===e.before,'CONFLICT')
  const summary=[e.provider,doc],old=await s.get<{bytes:number}>('plugin_docs',summary)
  const delta=encode(JSON.stringify(opaque)).length-(prev?encode(JSON.stringify(prev)).length:ZERO)
  const bytes=(old?.bytes??ZERO)+delta
  balance.docs+=delta
  demand(natural(bytes)&&bytes<=limits.maxPluginDocBytes&&balance.docs+balance.kv<=limits.maxPluginTotalBytes,'QUOTA_EXCEEDED')
  await s.set('doc_ext_data',key,opaque)
  await s.set('plugin_docs',summary,{rev,bytes})
  await s.set('projections',account(e.provider),balance)
}
export async function verifyExtensions(db:Workspace,doc:string,rows:readonly {op:{meta:string;kind:string};rev:number}[]){
  const expected=new Map<string,Material>(),g=validationSlice(db.now)
  const blockLimit=Math.min(limits.maxRecoveryOps,db.v['storage.persistence.maxJournalRecoveryOps'])
  let block=new Bound(blockLimit,g.deadline,db.now)
  const bound=new Bound(db.v['storage.import.maxRows'],g.deadline,db.now)
  let i:number=ZERO
  for(;i<rows.length&&bound.take();i++){
    const {op,rev}=rows[i]!
    if(op.kind!=='extension')continue
    const e=extension(op.meta,db.now),key=JSON.stringify([e.provider,e.id])
    demand((expected.get(key)?.after??null)===e.before,'Extension history')
    if(!block.take()){
      await Promise.resolve()
      block=new Bound(blockLimit,g.deadline,db.now)
      demand(block.take(),'Extension recovery blocked')
    }
    expected.set(key,{...e,doc,rev})
  }
  demand(i===rows.length,'Extension replay bound')
  const values=Array.from(expected.values())
  let n:number=ZERO
  const b=new Bound(db.v['storage.import.maxRows'],g.deadline,db.now)
  for(;n<values.length&&b.take();n++){
    const e=values[n]!,stored=await db.read<Material>('doc_ext_data',[doc,e.provider,e.id])
    demand(JSON.stringify(e)===JSON.stringify(stored),'Extension digest')
  }
  demand(n===values.length,'Extension materialization bound')
}
type Kv={rev:number;value:string|null}
export type Mutation={key:string;base:number;value:string|null;identity:string}
export class Vault {
  constructor(readonly db:Workspace,readonly principal:string,private readonly domain:string){
    identifier(principal);identifier(domain)
  }
  get(key:string){
    identifier(key)
    return this.db.read<Kv>('plugin_kv',[this.principal,this.domain,key])
  }
  async cas(m:Mutation,valid:()=>boolean=()=>true){
    const {principal:id,domain,db}=this
    identifier(m.key);identifier(m.identity)
    demand(natural(m.base)&&natural(m.base+ONE)&&(m.value===null||typeof m.value==='string'),'INVALID_PAYLOAD')
    const hash=await db.hash(encode(JSON.stringify([m.key,m.base,m.value])))
    return db.transaction(['plugin_kv','receipts','projections'],async s=>{
      const key=[id,domain,m.key],once=['kv',id,domain,m.identity]
      const replay=await s.get<{hash:string;rev:number}>('receipts',once)
      if(replay){demand(hash===replay.hash,'CONFLICT');return replay.rev}
      const old=await s.get<Kv>('plugin_kv',key)
      demand(m.base===(old?.rev??ZERO),'CONFLICT')
      const u=await usage(s,id),rev=m.base+ONE
      if(!old)u.keys++
      u.kv+=encode(m.value??'').length-encode(old?.value??'').length+encode(m.identity+hash).length
      demand(u.kv<=limits.maxPluginKvBytes&&u.keys<=limits.maxPluginKeys&&u.kv+u.docs<=limits.maxPluginTotalBytes,'QUOTA_EXCEEDED')
      await s.set('plugin_kv',key,{rev,value:m.value})
      await s.set('projections',account(id),u)
      await s.append('receipts',once,{hash,rev})
      demand(valid(),'STALE_EPOCH')
      return rev
    })
  }
}
export async function linkSticker(db:Workspace,collection:string,id:string,data:ArrayBuffer,mime:string){
  identifier(collection);identifier(id)
  demand(['image/png','image/webp'].includes(mime)&&data.byteLength>ZERO&&data.byteLength<=limits.maxAssetTransferBytes,'INVALID_PAYLOAD')
  const owned=data.slice(ZERO),hash=await db.hash(owned)
  return db.transaction(['assets','assets.stickers','projections'],async s=>{
    const key=[collection,id,hash],tag=['sticker',hash]
    const bytes=await s.get<ArrayBuffer>('assets',tag)
    if(bytes){
      demand(bytes.byteLength===owned.byteLength,'Hash collision')
      const a=new Uint8Array(owned),b=new Uint8Array(bytes)
      const budget=new Bound(limits.maxAssetTransferBytes,db.now()+limits.portTimeoutMs,db.now)
      let i:number=ZERO
      for(;i<a.length&&budget.take();i++)demand(a[i]===b[i],'Hash collision')
      demand(i===a.length,'Asset verify timeout')
    }else{
      const used=(await s.get<number>('projections','sticker-bytes')??ZERO)+owned.byteLength
      demand(used<=limits.maxStickerStoreBytes,'QUOTA_EXCEEDED')
      await s.set('projections','sticker-bytes',used)
      await s.append('assets',tag,owned)
    }
    if(!await s.get('assets.stickers',key)){
      const count=await answer(s.table('assets.stickers').count(IDBKeyRange.bound([collection],[collection,[]])))
      demand(count<limits.maxStickersPerCollection,'QUOTA_EXCEEDED')
      await s.append('assets.stickers',key,{mime,hash})
      await s.set('projections',tag,(await s.get<number>('projections',tag)??ZERO)+ONE)
    }
    return hash
  })
}
