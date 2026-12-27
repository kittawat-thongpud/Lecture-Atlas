import {ZERO,ONE,defaults as cfg} from '../../L1/generated/registry.js'
import {release} from '../../L0/generated/release.js'
import {demand,encode} from '../../L1/storage/db.js'
import {type Head,type Row} from '../../L1/storage/wal.js'
import {recover,asset} from '../../L1/storage/recover.js'
import {Bound} from '../../L1/bounds.js'
import {Shelf,each,add,uuid,clock,choose,type Entry,type Page} from '../../L4/library/catalog.js'
import {url} from './output.js'
import {copyRows} from './pages.js'

export const reference=(d:Entry)=>({kind:d.type==='Board'?'map':d.type.toLowerCase(),id:d.id})
export type Packet={kind:string;id:string;format:number;title:string;data:Entry;media:Record<string,string>;log:Record<string,Row[]>}
async function walk<T>(rows:T[],go:(x:T)=>Promise<void>){
 const g=new Bound(cfg['storage.import.maxRows'],clock()+cfg['workers.ai.ink2TexTimeoutMs'],clock)
 let i:number=ZERO
 for(;i<rows.length&&g.take();i++)await go(rows[i]!)
 demand(i===rows.length,'Sync batch limit. Try a smaller document.')
}
export async function signature(lib:Shelf,d:Entry){
 const revisions:number[]=[]
 await walk(d.pages,async p=>{add(revisions,(await lib.db.read<Head>('heads',p.inkKey??p.id))?.rev??ZERO)})
 return lib.db.hash(encode(JSON.stringify([d,revisions])))
}
const mediaKeys=(p:Page)=>['preview/','pdf-ink/','pdf-art/']
export async function pack(lib:Shelf,d:Entry){
 const data=structuredClone(d)
 const packet:Packet={...reference(d),title:d.title,format:release.formats.sync,data,media:{},log:{}}
 let size:number=ZERO
 const store=async(key:string,b:Blob)=>{
  size+=b.size
  demand(size<=cfg['storage.import.maxArchiveBytes'],'Sync document too large')
  packet.media[key]=await url(b)
 }
 const keys=new Set<string>()
 if(d.cover)keys.add(d.cover)
 if(d.wallpaper)keys.add(d.wallpaper)
 await walk(data.pages,async p=>{
  const h=await lib.db.read<Head>('heads',p.inkKey??p.id)
  delete p.inkKey
  each(mediaKeys(p),prefix=>keys.add(prefix+p.id))
  each([p.source,p.background],key=>{if(key)keys.add(key)})
  each(p.items,o=>{if(o.url)keys.add(o.url)})
  if(h?.rev){
   const r=await recover(lib.db,h)
   demand(!r.head.quarantine,'Page recovery required before sync')
   packet.log[p.id]=r.rows
   await walk(r.rows,async row=>walk(row.op.chunks,async ref=>{
    const key='blob/'+ref.hash
    if(!packet.media[key])await store(key,new Blob([await asset(lib.db,ref)]))
   }))
  }
 })
 await walk(Array.from(keys),async key=>{const file=await lib.blob(key);if(file)await store(key,file)})
 return packet
}
const valid=(id:string)=>typeof id==='string'&&/^[a-zA-Z0-9-]+$/.test(id)&&id!=='constructor'&&id.length<=cfg['runtime.limits.maxPatchEntries']
async function file(src:string){
 demand(/^data:[^,]*;base64,/.test(src),'Invalid transfer')
 return (await fetch(src)).blob()
}
export async function receive(lib:Shelf,packet:Packet,remoteId:string,files:Map<string,Blob>){
 const d=packet.data,keys=new Map<string,string>(),used=new Set<string>()
 demand(packet.format===release.formats.sync&&packet.id===remoteId&&valid(remoteId)&&valid(d.id)&&
  ['Canvas','PDF','HTML','Board','Note','Folder'].includes(d.type)&&packet.kind===reference(d).kind&&
  typeof packet.title==='string'&&typeof d.body==='string'&&Array.isArray(d.pages)&&d.pages.length>=ONE&&d.pages.length<=cfg['storage.import.maxPages'],'Unsupported sync document')
 const copy=packet.id!==d.id
 d.id=remoteId;d.title=packet.title
 const restore=async(key:string,target?:string)=>{
  if(keys.has(key))return keys.get(key)!
  const src=packet.media[key]
  demand(src,'Missing remote asset')
  const name=target??uuid()
  files.set(name,await file(src));keys.set(key,name)
  return name
 }
 if(d.cover)d.cover=await restore(d.cover)
 if(d.wallpaper)d.wallpaper=await restore(d.wallpaper)
 await walk(d.pages,async p=>{
  const original=p.id
  demand(valid(original)&&!used.has(original)&&p.w>ZERO&&p.h>ZERO&&p.w*p.h<=cfg['render.media.maxDecodePixels']&&Array.isArray(p.items),'Invalid remote page')
  used.add(original)
  if(copy)p.id=uuid()
  delete p.inkKey
  if(p.background)p.background=await restore(p.background)
  if(p.source)p.source=await restore(p.source)
  await walk(choose(p.items,o=>!!o.url),async o=>{o.url=await restore(o.url!)})
  await walk(mediaKeys(p),async prefix=>{if(packet.media[prefix+original])await restore(prefix+original,prefix+p.id)})
  const rows=packet.log[original]
  if(rows?.length){
   p.inkKey=uuid()
   await copyRows(lib,p.inkKey,rows,async ref=>{
    const bytes=await (await file(packet.media['blob/'+ref.hash]!)).arrayBuffer()
    demand(await lib.db.hash(bytes)===ref.hash,'Damaged remote ink')
    return bytes
   })
  }else p.inkKey=uuid()
 })
 return d
}
export {walk}
