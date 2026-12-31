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
type MotionSource={owner:object;ready:Promise<string>}
const revoke=(entry:MotionSource)=>{void entry.ready.then(url=>URL.revokeObjectURL(url),()=>{})}
type Slot={
 target?:HTMLElement;ink?:InkBacking;poster?:Poster;read?:Promise<void>;base?:Promise<HTMLCanvasElement>
 urls:Map<string,MotionSource>;media:Map<string,Promise<Picture|undefined>>;bytes:number;mediaBytes:number
}
type Source={id:string;pdf:ReturnType<OpenPdf>}
const pixels=(p:{width:number;height:number})=>p.width*p.height*RGBA

function inkBytes(b:InkBacking){
 let bytes=pixels(b.under)+pixels(b.retained)
 each(b.runs??[],r=>{bytes+=pixels(r.el)})
 return bytes
}

// One window per open document. A page owns its backing, not the transient
// element displaying it. The only writer remains the active editor.
export class PageWindow{
 private slots=new Map<Page,Slot>()
 private suspended:{doc:import('../../L4/library/catalog.js').Entry;app:import('../application.js').Application}|undefined
 private releaseIdle=()=>{if(this.suspended)this.close()}
 // Returning to Library releases media, URLs, input listeners, databases and
 // the writer. Keep only bounded, inactive ink for the last foreground file.
 suspend(doc:import('../../L4/library/catalog.js').Entry,app:import('../application.js').Application){
  const kept=new Map<Page,InkBacking>()
  each(Array.from(this.slots),([p,s])=>{
   if(s.ink?.resume){kept.set(p,s.ink);delete s.ink}
  })
  this.close()
  if(!kept.size||document.hidden){
   app.discardIdle();return
  }
  each(Array.from(kept),([p,b])=>{
   const s=this.get(p);s.ink=b;s.bytes=inkBytes(b)
  })
  this.trim()
  this.suspended={doc,app}
  document.addEventListener('visibilitychange',this.releaseIdle)
  window.addEventListener('pagehide',this.releaseIdle)
 }
 resume(doc:import('../../L4/library/catalog.js').Entry){
  const held=this.suspended
  if(!held)return
  if(held.doc!==doc){this.close();return}
  this.detach()
  return held.app
 }
 private detach(){
  document.removeEventListener('visibilitychange',this.releaseIdle)
  window.removeEventListener('pagehide',this.releaseIdle)
  this.suspended=undefined
 }
 private saved=new WeakMap<Page,number>()
 private active:Page|undefined
 private source:Source|undefined
 private queue:Page[]=[]
 private warming=false
 private epoch:number=ZERO
 private generation:number=ZERO
 private v:Values=defaults
 constructor(private lib:Shelf,private open:OpenPdf,private warn:(e:unknown)=>void){}
 private get(p:Page){
  const s:Slot=this.slots.get(p)??{bytes:ZERO,mediaBytes:ZERO,urls:new Map(),media:new Map()}
  this.slots.delete(p);this.slots.set(p,s)
  return s
 }
 private releaseSlot(s:Slot){
  each(Array.from(s.urls.values()),revoke)
  s.urls.clear()
  if(s.ink){s.ink.under.width=ZERO;s.ink.retained.width=ZERO;each(s.ink.runs??[],r=>{r.el.width=ZERO})}
 }
 motion(p:Page,key:string,blob:Blob,media:import('../transport.js').Client){
  const {urls}=this.get(p),last=urls.get(key),owner=media.sourceOwner
  if(last?.owner===owner)return last.ready
  if(last)revoke(last)
  const ready=media.send({kind:'gif-url',blob}).then(result=>{
   if(!result.url)throw Error('Missing GIF source')
   return result.url
  })
  urls.set(key,{owner,ready})
  void ready.catch(()=>{if(urls.get(key)?.ready===ready)urls.delete(key)})
  return ready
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
  s.ink=ink;s.bytes+=inkBytes(ink)
 }
 take(p:Page){
  const s=this.get(p),b=s.ink
  if(b){delete s.ink;s.bytes-=inkBytes(b)}
  return b
 }
 private stop:(()=>void)|undefined
 private dirty=new Map<Page,HTMLCanvasElement>()
 private pending:Promise<void>|undefined
 private busy=false
 interaction(active:boolean){
  this.busy=active
  this.stop?.();this.stop=undefined
  if(active||!this.dirty.size)return
  // One quiet interval after input or navigation. The WAL max wait does
  // not apply to replaceable posters. Space limits and exit still drain.
  const delay=Math.max(this.v['storage.persistence.previewDelayMs'],this.v['storage.persistence.journalFlushDebounceMs'])
  this.stop=wakeDeadline(delay,()=>{void this.settle().catch(this.warn)})
 }
 defer(p:Page,rev:number,snapshot:HTMLCanvasElement){
  this.stored(p,rev,snapshot)
  this.dirty.set(p,snapshot)
  this.interaction(this.busy)
 }
 async barrier(turn:boolean){
  if(!turn||this.dirty.size>=TWO*(ONE+this.v['documents.pdf.nearbyPages']))return this.settle()
  let bytes:number=ZERO
  each(Array.from(this.dirty.values()),c=>bytes+=pixels(c))
  if(bytes>=this.v['render.media.maxDecodedBytes'])await this.settle()
 }
 private async write(){
  const batch=Array.from(this.dirty),files=new Map<string,Blob>()
  // Bound the synchronous traversal. A slow GPU readback on one page
  // must not spend the next page's traversal budget. Encode one at a time.
  let job=Promise.resolve()
  each(batch,([p,c])=>{
   job=job.then(async()=>{
    if(this.dirty.get(p)!==c)return
    const blob=await asBlob(c)
    if(this.dirty.get(p)===c)files.set('preview/'+p.id,blob)
   })
  })
  await job
  if(files.size)await this.lib.save(files)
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
 private async poster(file:Blob):Promise<Poster>{
  if(typeof createImageBitmap!=='function')return image(file)
  const canvas=document.createElement('canvas')
  const frame=await createImageBitmap(file)
  try{
   canvas.width=frame.width;canvas.height=frame.height
   canvas.getContext('2d')!.drawImage(frame,ZERO,ZERO)
  }finally{frame.close()}
  return canvas
 }
 private async read(p:Page,s:Slot){
  const file=await this.lib.blob('preview/'+p.id)
  if(!file||this.slots.get(p)!==s||s.poster)return
  const poster=await this.poster(file)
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
 // The bitmap is a temporary backdrop, never the source for edits or export.
 // Drop it on the first completed render, without requesting idle frames.
 backdrop(p:Page,view:import('./ports.js').Studio){
  if(!view.renderPending())return
  const holder=document.createElement('div')
  holder.className='loading-ink';holder.inert=true
  view.root.querySelector('.paper')!.prepend(holder)
  void this.show(p,holder).catch(()=>holder.remove())
  const stop=view.services.frames.observe(view.scope,()=>{
   if(view.renderPending())return
   holder.remove();stop()
  })
 }
 hasPoster(p:Page){return !!this.slots.get(p)?.poster}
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
  this.suspended?.app.discardIdle();this.detach()
  this.stop?.();this.stop=undefined
  this.epoch++;this.queue=[];this.warming=false
  each(Array.from(this.slots.values()),s=>this.releaseSlot(s))
  this.active=undefined;this.release();this.slots.clear();this.saved=new WeakMap()
 }
}
