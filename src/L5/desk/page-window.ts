import {ZERO,ONE,TWO,RGBA,defaults,type Values} from '../../L1/generated/registry.js'
import {wakeDeadline} from '../../L1/scheduler.js'
import type {InkBacking} from '../surfaces.js'
import {validationSlice} from '../../L1/bounds.js'
import {add,each,clock,type Page,type Shelf} from '../../L4/library/catalog.js'
import type {OpenPdf} from '../reader.js'
import {asBlob,rasterPage,image} from './raster.js'

export function freezeRails(root:HTMLElement,app:HTMLElement){
 const chrome=document.createElement('div')
 chrome.className=root.className+' frozen-rails'
 chrome.style.cssText=root.style.cssText;chrome.inert=true
 each(Array.from(root.querySelectorAll(':scope > .rail,:scope > .dock,:scope > .zoom')),rail=>chrome.append(rail.cloneNode(true)))
 app.append(chrome);return chrome
}

type Poster=HTMLImageElement|HTMLCanvasElement
type Picture={img:HTMLImageElement|ImageBitmap;blob:Blob}
type Slot={
 target?:HTMLElement;ink?:InkBacking;poster?:Poster;read?:Promise<void>;base?:Promise<HTMLCanvasElement>
 urls:Map<string,string>;media:Map<string,Promise<Picture|undefined>>;bytes:number;mediaBytes:number
}
type Source={id:string;pdf:ReturnType<OpenPdf>}
const pixels=(p:{width:number;height:number})=>p.width*p.height*RGBA

// One window per open document. A page owns its backing, not the transient
// element displaying it. The only writer remains the active editor.
export class PageWindow{
 private slots=new Map<Page,Slot>()
 private saved=new WeakMap<Page,number>()
 private active:Page|undefined
 private source:Source|undefined
 private queue:Page[]=[]
 private warming=false
 private epoch:number=ZERO
 private generation:number=ZERO
 private v:Values=defaults
 constructor(private lib:Shelf,private open:OpenPdf){}
 private get(p:Page){
  const s:Slot=this.slots.get(p)??{bytes:ZERO,mediaBytes:ZERO,urls:new Map(),media:new Map()}
  this.slots.delete(p);this.slots.set(p,s)
  return s
 }
 private releaseSlot(s:Slot){
  each(Array.from(s.urls.values()),url=>URL.revokeObjectURL(url))
  s.urls.clear()
  if(s.ink){s.ink.under.width=ZERO;s.ink.retained.width=ZERO}
 }
 motion(p:Page,key:string,blob:Blob){
  const {urls}=this.get(p)
  const url=urls.get(key)??URL.createObjectURL(blob)
  urls.set(key,url)
  return url
 }
 private trim(){
  let bytes:number=ZERO,media:number=ZERO
  each(Array.from(this.slots.values()),s=>{bytes+=s.bytes+s.mediaBytes;media+=s.mediaBytes})
  const limit=this.v['runtime.limits.maxCacheBytes']
  const capacity=ONE+TWO*(ONE+this.v['documents.pdf.nearbyPages'])
  each(Array.from(this.slots),([p,s])=>{
   if(bytes<=limit&&media<=this.v['render.media.maxDecodedBytes']&&this.slots.size<=capacity)return
   if(p===this.active||this.dirty.has(p)||s.poster?.isConnected||s.target?.isConnected)return
   bytes-=s.bytes+s.mediaBytes;media-=s.mediaBytes;this.releaseSlot(s);this.slots.delete(p)
  })
 }
 park(ink?:InkBacking){
  if(!ink||!this.active)return
  const s=this.get(this.active)
  s.ink=ink;s.bytes+=pixels(ink.under)+pixels(ink.retained)
 }
 take(p:Page){
  const s=this.get(p),b=s.ink
  if(b){delete s.ink;s.bytes-=pixels(b.under)+pixels(b.retained)}
  return b
 }
 private stop:(()=>void)|undefined
 private dirty=new Map<Page,HTMLCanvasElement>()
 private pending:Promise<void>|undefined
 private since:number=ZERO
 defer(p:Page,rev:number,snapshot:HTMLCanvasElement,fail:(e:unknown)=>void){
  // Only a replaceable projection is deferred. The stroke journal is
  // already durable. Back-and-forth edits supersede unfinished previews.
  this.stored(p,rev,snapshot)
  if(!this.dirty.size)this.since=clock()
  this.dirty.set(p,snapshot)
  this.stop?.()
  const remaining=this.since+this.v['storage.persistence.journalMaxWaitMs']-clock()
  const delay=Math.max(ZERO,Math.min(remaining,this.v['storage.persistence.previewDelayMs']))
  this.stop=wakeDeadline(delay,()=>{void this.settle().catch(fail)})
 }
 async barrier(turn:boolean){
  if(!turn||this.dirty.size>=TWO*(ONE+this.v['documents.pdf.nearbyPages']))return this.settle()
  let bytes:number=ZERO
  each(Array.from(this.dirty.values()),c=>bytes+=pixels(c))
  if(bytes>=this.v['render.media.maxDecodedBytes'])await this.settle()
 }
 private async write(){
  const batch=Array.from(this.dirty),files=new Map<string,Blob>()
  const guard=validationSlice(clock)
  let i:number=ZERO
  for(;i<batch.length&&guard.take();i++){
   const [p,c]=batch[i]!
   files.set('preview/'+p.id,await asBlob(c))
  }
  if(i!==batch.length)throw Error('Page preview deadline exceeded')
  await this.lib.save(files)
  each(batch,([p,c])=>{if(this.dirty.get(p)===c)this.dirty.delete(p)})
  this.trim()
 }
 async settle(){
  this.stop?.();this.stop=undefined
  if(this.pending)await this.pending
  if(this.dirty.size){
   this.pending??=this.write().finally(()=>{this.pending=undefined})
   await this.pending
  }
 }
 private async read(p:Page,s:Slot){
  const file=await this.lib.blob('preview/'+p.id)
  if(!file||this.slots.get(p)!==s||s.poster)return
  const poster=await image(file)
  if(this.slots.get(p)!==s)return
  if(!s.poster){s.poster=poster;s.bytes+=pixels(poster)}
 }
 async show(p:Page,el?:HTMLElement){
  const s=this.get(p)
  if(el)s.target=el
  if(!s.poster){
   try{await(s.read??=this.read(p,s))}catch(e){delete s.read;throw e}
   finally{if(el===s.target)delete s.target}
  }else if(el)delete s.target
  if(s.poster&&el?.isConnected&&this.slots.get(p)===s)el.replaceChildren(s.poster)
  this.trim()
 }
 clean(p:Page,revision:number){return this.saved.get(p)===revision}
 stored(p:Page,revision:number,poster:HTMLCanvasElement){
  const s=this.get(p)
  this.saved.set(p,revision)
  s.bytes+=pixels(poster)-(s.poster?pixels(s.poster):ZERO)
  s.poster=poster
  this.trim()
 }
 // Decode only a still frame for a neighbouring GIF. Live URLs are created
 // exclusively by Artwork on the active sheet and gated by intersection.
 picture(p:Page,key:string){
  const s=this.get(p)
  const existing=s.media.get(key)
  if(existing)return existing
  const pending=this.lib.blob(key).then(async blob=>{
   if(!blob||this.slots.get(p)!==s)return
   const img=typeof createImageBitmap==='function'&&blob.type==='image/gif'
    ?await createImageBitmap(blob).catch(()=>image(blob)):await image(blob)
   if(this.slots.get(p)!==s)return
   s.mediaBytes+=pixels(img)+blob.size
   this.trim()
   return {blob,img}
  })
  s.media.set(key,pending)
  void pending.catch(()=>s.media.delete(key))
  return pending
 }
 private async pdf(id:string){
  const file=await this.lib.blob(id)
  if(!file)throw Error('Missing PDF')
  return this.open(new Uint8Array(await file.arrayBuffer()))
 }
 private release(){
  const src=this.source
  this.source=undefined
  if(src)void src.pdf.then(pdf=>pdf.destroy()).catch(()=>{})
 }
 async base(p:Page){
  if(!p.source)return
  const s=this.get(p)
  if(!s.base){
   if(this.source?.id!==p.source){
    this.release()
    this.source={id:p.source,pdf:this.pdf(p.source)}
   }
   const src=this.source
   s.base=src.pdf.then(pdf=>rasterPage(pdf,p.number!,p.w)).then(c=>{
    s.bytes+=pixels(c);this.trim();return c
   })
   void s.base.catch(()=>{delete s.base;if(this.source===src)this.release()})
  }
  return s.base
 }
 private mediaKeys(p:Page){
  const limit=this.v['render.media.maxConcurrentAnimatedGifsInViewport'],keys:string[]=[]
  if(p.background)add(keys,p.background)
  const g=validationSlice(clock)
  for(let i:number=ZERO;i<p.items.length&&g.take();i++){
   if(keys.length>=limit)break
   const o=p.items[i]!
   if(o.kind==='Image'&&o.url)add(keys,o.url)
  }
  return keys
 }
 focus(p:Page){
  this.active=p;this.get(p)
  this.generation++;this.queue=[]
  // Hide the cost of cold image reads behind editor and writer startup.
  each(this.mediaKeys(p),key=>{void this.picture(p,key).catch(()=>{})})
 }
 // Replace obsolete work on a boundary crossing. No scroll polling, idle
 // timer or frame subscription. Foreground requests join in-flight reads.
 range(first:number,last:number,v:Values){
  this.v=v
  const {d}=this.lib.current(),pages=d.pages,radius=v['documents.pdf.nearbyPages']
  const next:Page[]=[]
  const include=(p?:Page)=>{
   if(p&&p!==this.active&&next.length<v['runtime.limits.maxQueueDepth'])add(next,p)
  }
  each(pages.slice(first,last+ONE),include)
  const guard=validationSlice(clock)
  for(let i:number=ZERO;i<radius&&guard.take();i++){
   include(pages[first-i-ONE]);include(pages[last+i+ONE])
  }
  this.generation++;this.queue=next
  if(!this.warming&&next.length)void this.warm(this.epoch)
  this.trim()
 }
 private async warm(epoch:number){
  this.warming=true
  try{
   const max=this.v['runtime.limits.maxQueueDepth']
   const guard=validationSlice(clock)
   for(let i:number=ZERO;i<max&&guard.take();i++){
    if(!this.queue.length||this.epoch!==epoch)break
    const p=this.queue.shift()!,request=this.generation
    const stale=()=>!this.slots.has(p)||epoch!==this.epoch||request!==this.generation
    try{
     await this.show(p)
     if(stale())continue
     if(p.source&&p.source===this.active?.source){
      const pages=this.lib.current().d.pages
      if(Math.abs(pages.indexOf(p)-pages.indexOf(this.active))===ONE)await this.base(p)
     }
     if(stale())continue
     const keys=this.mediaKeys(p),media=validationSlice(clock)
     for(let j:number=ZERO;j<keys.length&&media.take();j++){
      if(stale())break
      await this.picture(p,keys[j]!)
     }
    }catch{/* A demanded load retries and surfaces failures to the user. */}
   }
  }finally{if(epoch===this.epoch)this.warming=false}
 }
 close(){
  this.stop?.();this.stop=undefined
  this.epoch++;this.queue=[];this.warming=false
  each(Array.from(this.slots.values()),s=>this.releaseSlot(s))
  this.active=undefined;this.release();this.slots.clear();this.saved=new WeakMap()
 }
}
