import {release} from '../../L0/generated/release.js'
import {ONE,ZERO,TWO,U32,type Values} from '../generated/registry.js'
import {wire,limits} from '../generated/extensions.js'
import {visit,validationSlice,Bound,type Clock} from '../bounds.js'
import {strictJson,object} from '../data.js'
import {demand,encode,digest} from './db.js'
import {extension,identifier,type Extension} from './extensions.js'

export interface BackupBody {doc:string;records:readonly string[];extensions:readonly Extension[]}
function records(items:unknown,v:Values,now:Clock){
  demand(Array.isArray(items)&&items.length<=v['storage.import.maxRows'],'Backup row cap')
  visit(items,validationSlice(now),s=>demand(typeof s==='string'&&encode(s).length<=v['storage.import.maxStringBytes'],'Record cap'))
  return items as string[]
}
/** Archived data is inert. Validate all objects before returning anything for publication. */
function validate(o:Record<string,unknown>,v:Values,now:Clock,legacy:boolean):BackupBody{
  identifier(o.doc)
  const expected=legacy?['doc','records']:['doc','records','extensions']
  demand(Object.keys(o).length===expected.length,'Backup fields')
  visit(expected,validationSlice(now),k=>demand(Object.hasOwn(o,k),'Backup missing field'))
  const list=legacy?[]:o.extensions
  demand(Array.isArray(list)&&list.length<=limits.maxRecoveryOps,'Extension recovery cap')
  const extensions:Extension[]=[],ids=new Set<string>(),balances=new Map<string,number>()
  visit(list,validationSlice(now),(raw,index)=>{
    const json=JSON.stringify(object(raw)),e=extension(json,now)
    const key=JSON.stringify([e.provider,e.id]),n=(balances.get(e.provider)??ZERO)+encode(json).length
    demand(!ids.has(key)&&n<=limits.maxPluginDocBytes,'Extension record')
    ids.add(key);balances.set(e.provider,n);extensions[index]=e
  })
  return {doc:o.doc,records:records(o.records,v,now),extensions}
}
export async function packDocument(data:BackupBody,v:Values,now:Clock,crypto:SubtleCrypto){
  const checked=validate(object(data),v,now,false)
  const bytes=encode(JSON.stringify(checked))
  demand(bytes.length<=v['storage.import.maxManifestBytes'],'Backup size')
  const header=encode(JSON.stringify({format:release.formats.backup,hash:await digest(bytes,crypto,now),size:bytes.length}))
  const out=new Uint8Array(U32+header.length+bytes.length)
  demand(out.length<=v['storage.import.maxArchiveBytes'],'Backup cap')
  new DataView(out.buffer).setUint32(ZERO,header.length)
  out.set(header,U32);out.set(bytes,U32+header.length)
  return out.buffer
}
export async function unpackDocument(buffer:ArrayBuffer,v:Values,now:Clock,crypto:SubtleCrypto){
  demand(buffer.byteLength>U32&&buffer.byteLength<=v['storage.import.maxArchiveBytes'],'Backup framing')
  const size=new DataView(buffer).getUint32(ZERO),at=U32+size
  demand(size>ZERO&&size<=limits.maxFieldBytes&&at<buffer.byteLength,'Header size')
  const parse=(b:ArrayBuffer)=>strictJson(new TextDecoder('utf-8',{fatal:true}).decode(b),now,
    v['runtime.limits.maxRecursionDepth'],v['storage.import.maxNodes'],v['storage.import.maxStringBytes'],v['runtime.limits.hostTimeoutMs'])
  const h=parse(buffer.slice(U32,at))
  demand(Object.keys(h).length===TWO+ONE&&(h.format===wire.baseBackup||h.format===release.formats.backup)&&
    h.size===buffer.byteLength-at&&h.size<=v['storage.import.maxManifestBytes'],'Backup header')
  const body=buffer.slice(at)
  demand(await digest(body,crypto,now)===h.hash,'Backup checksum')
  return validate(parse(body),v,now,h.format===wire.baseBackup)
}
