import {ZERO,ONE,DEFAULT_WIDTH,defaults as cfg} from '../../L1/generated/registry.js'
import {Bound} from '../../L1/bounds.js'
import {Shelf,add,clock,uuid,page,type Page} from '../../L4/library/catalog.js'
import {Wal,type Head,type Ref,type Op} from '../../L1/storage/wal.js'
import {recover,asset,compact} from '../../L1/storage/recover.js'
import {demand} from '../../L1/storage/db.js'
import type {Change,Form,Ports,Report} from './ports.js'
import {upload,range,raster,asBlob} from './imports.js'
import {input,field,modal} from './ui.js'

export async function duplicate(lib:Shelf,src:Page,out:Page){
 const db=lib.db,h=await db.read<Head>('heads',src.inkKey??src.id)
 if(h){
  const {rows,head}=await recover(db,h)
  demand(!head.quarantine,'Cannot duplicate damaged ink')
  await copyRows(lib,out.id,rows,ref=>asset(db,ref))
 }
 const preview=await lib.blob('preview/'+src.id)
 if(preview)await lib.save(new Map([['preview/'+out.id,preview]]))
}
export async function copyRows(lib:Shelf,key:string,rows:{op:Op}[],load:(ref:Ref)=>Promise<ArrayBuffer>){
  const db=lib.db,w=new Wal(db),target=await w.acquire(key)
  demand(!target.rev,'Ink destination in use')
  const g=new Bound(cfg['storage.import.maxRows'],clock()+cfg['workers.ai.ocrTimeoutMs'],clock)
  let i:number=ZERO,prev=''
  for(;i<rows.length&&g.take();i++){
   const old=rows[i]!.op,token={doc:key,opId:uuid(),generation:i+ONE,fence:target.fence}
   const refs:Ref[]=[]
   let j:number=ZERO
   for(;j<old.chunks.length&&g.take();j++){
    const ref=old.chunks[j]!
    add(refs,await w.stage(token,j,ref.offset,await load(ref)))
   }
   demand(j===old.chunks.length,'Asset copy limit')
   const ack=await w.publish({...old,...token,chunks:refs,prev})
   prev=token.opId
   if(ack.revision%cfg['storage.persistence.compactionThresholdOps']===ZERO)await compact(db,(await db.read<Head>('heads',key))!)
  }
  demand(i===rows.length,'Copy time limit')
}
export function appendPdf(lib:Shelf,ports:Ports,form:Form,fail:Report,change:Change,place?:(img:Blob)=>Promise<void>){
 upload('.pdf',async files=>{
  const file=files[ZERO]!
  demand(file.size<=cfg['storage.import.maxArchiveBytes'],'File too large')
  const src=await ports.openPdf(new Uint8Array(await file.arrayBuffer())),n=src.numPages
  await src.destroy()
  if(place){
   form('Insert PDF page',input('Page','1','name','number'),'Insert',async()=>{
    const [nPage]=range(field('name'),n)
    const image=await raster(ports.openPdf,file,nPage,DEFAULT_WIDTH)
    if(modal().open)await place(await asBlob(image))
   })
   return
  }
  form('Append PDF pages',input('Pages','1-'+n),'Append',async()=>{
   const {d,t}=lib.current(),[lo,hi]=range(field('name'),n),source=uuid(),files=new Map<string,Blob>([[source,file as Blob]])
   const pages:Page[]=[],limit=cfg['storage.import.maxPages'],g=new Bound(limit,clock()+cfg['workers.ai.ocrTimeoutMs'],clock)
   demand(hi-lo+ONE+d.pages.length<=limit,'Page limit')
   const end=hi+ONE
   let i:number=lo
   for(;i<end&&g.take();i++){
    if(!modal().open)return
    const o={...page(),source,number:i}
    const bitmap=await raster(ports.openPdf,file,i,DEFAULT_WIDTH,o)
    files.set('preview/'+o.id,await asBlob(bitmap));bitmap.width=ZERO
    add(pages,o)
   }
   demand(i===end,'Append deadline')
   if(!modal().open)return
   await lib.save(files)
   await change(()=>{d.pages=[...d.pages,...pages];t.page=pages[ZERO]!.id})
  })
 },fail)
}
