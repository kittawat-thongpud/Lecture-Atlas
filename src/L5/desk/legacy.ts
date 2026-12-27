import {ZERO,ONE,TWO,defaults as cfg} from '../../L1/generated/registry.js'
import {entry,page,clock,add,each,uuid,type Shelf,type Kind,type Entry} from '../../L4/library/catalog.js'
import {demand} from '../../L1/storage/db.js'
import {wakeDeadline} from '../../L1/scheduler.js'
import type {Package} from '../../L1/package.js'
import {make} from './art.js'

import {translate,type Sheet} from './migrate.js'
import {seed} from './lines.js'
import type {Ports} from './ports.js'
import type {Page} from '../../L4/library/catalog.js'
import {Bound} from '../../L1/bounds.js'
import {raster,asBlob} from './raster.js'
import {DEFAULT_WIDTH} from '../../L1/generated/registry.js'
export async function legacy(lib:Shelf,file:File,ports:Ports){
 const w=new Worker('/import.mjs',{type:'module'})
 const pkg=await new Promise<Package>((ok,no)=>{
  const stop=wakeDeadline(cfg['workers.ai.ocrTimeoutMs'],()=>no(Error('Import timeout')))
  w.onerror=e=>{stop();no(Error(e.message))}
  w.onmessage=e=>{stop();if(e.data.error)no(Error(e.data.error));else ok(e.data.value)}
  w.postMessage({file,v:cfg})
 }).finally(()=>w.terminate())
 const files=new Map<string,Blob>(),docs:Entry[]=[],types:Record<string,Kind>={canvas:'Canvas',folder:'Folder',board:'Board',html:'HTML',note:'Note',pdf:'PDF'}
 each(pkg.resources,b=>files.set(b.id,new Blob([b.bytes],{type:b.type})))
 const work:{p:Page;row:Sheet}[]=[]
 each(pkg.entities,x=>{
  demand(!lib.doc(x.id),'Already imported')
  const d=entry(types[x.kind]!,x.title,x.parent)
  d.id=x.id;d.body=x.source??'';d.tags=x.tags;d.trash=x.trashed?d.id:''
  d.pages=Array.from({length:x.pages??ONE},(_,i)=>x.asset?{...page(),source:x.asset,number:i+ONE}:page())
  if(x.created)d.date=x.created
  const rows=new Map<number,Sheet>()
  if(Array.isArray(x.content))each(x.content,(row,i)=>rows.set(row.page?Number(row.page)-ONE:i,row as Sheet))
  each(d.pages,(p,i)=>{if(rows.has(i)||p.source)add(work,{p,row:rows.get(i)??{objects:[]}},cfg['storage.import.maxPages'])})
  each(x.cards??[],c=>{
   const o=make(files.has(c.target)?'Image':'Card',c.target,c.x,c.y)
   if(o.kind==='Image')o.url=c.target
   o.id=c.id;o.w=c.width;o.h=c.height;add(d.pages[ZERO]!.items,o);if(o.kind==='Card')add(d.slides,o.id)
  })
  d.edges=x.links??[]
  add(docs,d)
 })
 const g=new Bound(cfg['storage.import.maxPages'],clock()+cfg['workers.ai.ink2TexTimeoutMs'],clock)
 let i:number=ZERO
 for(;i<work.length&&g.take();i++){
  const {p,row}=work[i]!
  if(p.source){
   const file=files.get(p.source)!
   let viewport:Parameters<typeof translate>[typeof TWO]
   const img=await raster(ports.openPdf,file,p.number!,DEFAULT_WIDTH,p,view=>{viewport=view})
   files.set('preview/'+p.id,await asBlob(img))
   const lines=translate(row,p,viewport)
   files.set('pdf-ink/'+p.id,new Blob([JSON.stringify(lines)]))
   await seed(lib,p,lines)
  }else await seed(lib,p,translate(row,p))
 }
 demand(i===work.length,'Import deadline')
 const before=lib.s.docs
 lib.s.docs=[...before,...docs]
 try{await lib.save(files)}catch(e){lib.s.docs=before;throw e}

}
