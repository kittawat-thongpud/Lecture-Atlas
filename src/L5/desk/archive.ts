import {ZERO,ONE,TWO,U32,defaults as cfg} from '../../L1/generated/registry.js'
import {demand,tables,answer,encode,type Table} from '../../L1/storage/db.js'
import {Bound} from '../../L1/bounds.js'
import {release} from '../../L0/generated/release.js'
import {Shelf,shelfKey,clock,each,add,type Catalog} from '../../L4/library/catalog.js'
import {download} from './output.js'
import {upload} from './imports.js'
import {show,modal} from './ui.js'
import type {Ports,Report} from './ports.js'
interface Binary {index:number;length:number;mime:string;kind:string}
interface RecordRow {table:Table;key:IDBValidKey;value:unknown}
interface Backup {format:number;version:string;rows:RecordRow[]}

export async function archive(lib:Pick<Shelf,'db'>){
 const files:BlobPart[]=[],values:RecordRow[]=[]
 let total:number=ZERO
 const names=tables()
 await lib.db.transaction(names,async tx=>{
  const g=new Bound(names.length,clock()+cfg['workers.ai.ocrTimeoutMs'],clock)
  let index:number=ZERO
  for(;index<names.length&&g.take();index++){
   const name=names[index]!,table=tx.table(name)
   const keys=await answer(table.getAllKeys(undefined,cfg['storage.import.maxRows']+ONE))
   demand(keys.length+values.length<=cfg['storage.import.maxRows'],'Backup row limit')
   const rows=await answer(table.getAll())
   each(rows,(raw,i)=>{
    let value=raw
    if(raw instanceof ArrayBuffer||raw instanceof Blob||raw instanceof Uint8Array){
     const b=raw instanceof Blob?raw:new Blob([raw instanceof Uint8Array?raw.slice():raw])
     value={binary:{index:total,length:b.size,mime:b.type,kind:raw instanceof Blob?'blob':raw instanceof ArrayBuffer?'buffer':'bytes'}}
     files[files.length]=b;total+=b.size
    }
    add(values,{table:name,key:keys[i]!,value},cfg['storage.import.maxRows'])
   })
  }
  demand(index===names.length,'Backup time limit')
 },false)
 const meta=encode(JSON.stringify({format:release.formats.backup,version:release.version,rows:values}))
 demand(meta.length<=cfg['storage.import.maxManifestBytes']&&meta.length+total<cfg['storage.import.maxArchiveBytes'],'Backup too large')
 const header=new ArrayBuffer(U32)
 new DataView(header).setUint32(ZERO,meta.length)
 const payload=new Blob([header,meta,...files])
 const hash=await lib.db.hash(await payload.arrayBuffer())
 return new Blob([hash+'\n',payload],{type:'application/octet-stream'})
}
export async function restore(lib:Shelf,file:Blob,replace=false){
 demand((replace||!lib.s.docs.length)&&file.size<=cfg['storage.import.maxArchiveBytes'],'Restore requires an empty library and a valid backup')
 const data=await file.arrayBuffer(),end=new Uint8Array(data).indexOf('\n'.charCodeAt(ZERO))
 demand(end>ZERO&&end<cfg['runtime.limits.maxPatchEntries'],'Invalid file')
 const body=data.slice(end+ONE)
 demand(await lib.db.hash(body)===new TextDecoder().decode(data.slice(ZERO,end)),'Damaged backup')
 const size=new DataView(body).getUint32(ZERO)
 demand(size<=cfg['storage.import.maxManifestBytes']&&size+U32<=body.byteLength,'Manifest limit')
 const meta=JSON.parse(new TextDecoder().decode(body.slice(U32,size+U32))) as Backup
 demand(meta.format===release.formats.backup&&Array.isArray(meta.rows)&&meta.rows.length<=cfg['storage.import.maxRows'],'Incompatible backup')
 const names=tables()
 let catalog:Catalog|undefined
 const g=new Bound(meta.rows.length,clock()+cfg['workers.ai.ocrTimeoutMs'],clock)
 let i:number=ZERO
 for(;i<meta.rows.length&&g.take();i++){
  const r=meta.rows[i]!
  demand(names.includes(r.table),'Unexpected table')
  const b=(r.value as {binary?:Binary})?.binary
  if(b){
   const start=b.index+size+U32
   demand(b.index>=ZERO&&b.length>=ZERO&&start+b.length<=body.byteLength,'Asset bounds')
   const bytes=body.slice(start,start+b.length)
   r.value=b.kind==='blob'?new Blob([bytes],{type:b.mime}):b.kind==='buffer'?bytes:new Uint8Array(bytes)
  }
  if(r.table==='projections'&&r.key===shelfKey)catalog=r.value as Catalog
 }
 demand(catalog&&catalog.groups.length&&Array.isArray(catalog.docs)&&i===meta.rows.length,'Missing library')
 const ids=new Set<string>()
 each(catalog.docs,d=>{
  demand(d.pages.length&&['Canvas','Note','PDF','HTML','Board','Folder'].includes(d.type)&&!ids.has(d.id),'Invalid document')
  ids.add(d.id)
  each(d.pages,p=>demand(/^[a-zA-Z0-9-]+$/.test(p.id)&&p.w>ZERO&&p.h>ZERO&&p.w*p.h<=cfg['render.media.maxDecodePixels'],'Invalid page'))
 })
 await lib.db.transaction(names,async tx=>{
  const current=await tx.get<Catalog>('projections',shelfKey)
  demand(current&&(replace||!current.docs.length)&&current.version===lib.s.version,'Library changed')
  each(names,name=>tx.table(name).clear())
  catalog!.version=current.version+ONE
  const budget=new Bound(meta.rows.length,clock()+cfg['workers.ai.ocrTimeoutMs'],clock)
  let k:number=ZERO
  for(;k<meta.rows.length&&budget.take();k++){
   const row=meta.rows[k]!
   tx.table(row.table).add(row.value,row.key)
  }
  demand(k===meta.rows.length,'Restore time limit')
 })
}
import type {native} from '../native.js'
export async function backup(setup:ReturnType<typeof native>,lib:Shelf,tell:(s:string)=>void,fail:Report,ports:Ports){
 show('Backup and restore','<p>Save the entire local library, including folders, ink, attachments and Trash. Restoring a nonempty library requires confirmation and a safety backup.</p><div class="actions"><button type="button" class="secondary" id="restoreLib">Restore</button><button type="button" class="primary" id="backupLib">Backup</button></div>')
 const root=modal()
 root.querySelector<HTMLButtonElement>('#backupLib')!.onclick=()=>{
  root.close()
  void archive(lib).then(blob=>download(setup,'Lecture Atlas.prometheus',blob)).catch(fail)
 }
 root.querySelector<HTMLButtonElement>('#restoreLib')!.onclick=()=>{
  root.close()
  upload('.prometheus',async files=>{const replace=!!lib.s.docs.length
   if(replace){
    if(!window.confirm('Replace this entire library, including Trash? A safety backup will be downloaded first.'))return
    await download(setup,'Before restore.prometheus',await archive(lib))
   }
   await restore(lib,files[ZERO]!,replace);location.reload()},fail)
 }
}
