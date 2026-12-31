import {ArtPlanes} from './art-planes.js'
import {union,type Box} from '../../L3/rtree.js'
import type {Shape} from '../../L3/edit.js'
import {MaskPainter} from '../../L3/paint.js'
import {cutOf,cutsFor,inOrder} from './stack.js'
import {poster,strip} from './cards.js'
import type {PageWindow} from './page-window.js'
import {ONE,ZERO,TWO,HALF,TURN_DEG,RIGHT_DEG,defaults as cfg} from '../../L1/generated/registry.js'
import {Shelf,each,clock,uuid,type Item,type Page} from '../../L4/library/catalog.js'
import {demand} from '../../L1/storage/db.js'
import type {Studio} from './ports.js'

export const rad=(angle:number)=>angle*Math.PI/(TWO*RIGHT_DEG)
export const deg=(r:number)=>r*(TWO*RIGHT_DEG)/Math.PI
export function make(kind:string,value='',x=ZERO as number,y=ZERO as number):Item{
 const w=cfg['render.pipeline.tileSizePx']
 return {id:uuid(),kind,value,x,y,w,h:kind==='Text'||kind==='Equation'?cfg['ui.ux.touchTargetPx']*TWO:w*HALF,
  angle:ZERO,color:cfg['ui.theme.swatch2'],size:kind==='Text'||kind==='Equation'?cfg['tools.text.sizePt']*TWO:cfg['tools.ink.width']*TWO}
}
import {image} from './raster.js'
export {image} from './raster.js'
function text(ctx:CanvasRenderingContext2D,o:Item){
 const align=o.align==='right'?'right':o.align==='center'?'center':'left',x=align==='center'?o.w*HALF:align==='left'?ZERO:o.w
 ctx.fillStyle=o.color;ctx.textAlign=align;ctx.textBaseline='top'
 const line=o.size+cfg['ui.ux.spacingPx']
 const font=(bold:boolean)=>ctx.font=(o.italic?'italic ':'')+(bold?'bold ':'')+o.size+'px '+(o.font||'system-ui')
 each(o.value.split('\n'),(row,i)=>{
  font(false)
  if(o.underline){
   const len=Math.min(o.w,ctx.measureText(row.replaceAll('**','')).width)
   ctx.fillRect((o.w-len)*x/o.w,i*line+o.size,len,Math.max(ONE,o.size/cfg['tools.text.sizePt']))
  }
  if(!row.includes('**')){ctx.fillText(row,x,i*line,o.w);return}
  const parts=row.split('**')
  let length:number=ZERO
  each(parts,(s,j)=>{font(!!(j%TWO));length+=ctx.measureText(s).width})
  const scale=Math.min(ONE,o.w/Math.max(ONE,length))
  let offset=(o.w-length*scale)*x/o.w
  ctx.textAlign='left'
  each(parts,(s,j)=>{font(!!(j%TWO));const w=ctx.measureText(s).width*scale;ctx.fillText(s,offset,i*line,w);offset+=w})
  ctx.textAlign=align
 })
}
import {drawPolygon,extent} from './geometry.js'
export function shape(c:CanvasRenderingContext2D,o:Item){
 const {w,h}=o,mid=h*HALF
 c.beginPath();c.strokeStyle=o.color;c.lineWidth=o.size;c.lineJoin='round';c.lineCap='round'
 if(drawPolygon(c,o)){c.stroke();return}
 if(o.kind==='Path'&&o.path){
  if(o.sourceWidth&&o.sourceHeight)c.scale(w/o.sourceWidth,h/o.sourceHeight)
  c.globalAlpha=o.opacity??ONE;c.stroke(new Path2D(o.path));return
 }else c.rect(ZERO,ZERO,w,h)
 c.stroke()
}
type MathHost=Window&{MathJax?:{svg?:{fontCache:string};tex2svgPromise?:(s:string)=>Promise<HTMLElement>}}
async function formula(value:string){
 const host=window as MathHost
 if(!host.MathJax?.tex2svgPromise){
  host.MathJax={svg:{fontCache:'none'}}
  await new Promise<void>((ok,no)=>{
   const el=document.createElement('script')
   el.src='/models/ink2tex/tex-svg.js';el.onload=()=>ok();el.onerror=no;document.head.append(el)
  })
 }
 const container=await host.MathJax!.tex2svgPromise!(value)
 const svg=container.querySelector('svg')!
 each(Array.from(svg.querySelectorAll('a')),a=>a.replaceWith(...Array.from(a.childNodes)))
 const xml=new XMLSerializer().serializeToString(svg)
 return image(new Blob([xml],{type:'image/svg+xml'}))
}
export class Artwork{
 readonly layer=document.createElement('canvas')
 readonly bg=document.createElement('canvas')
 private images=new Map<string,HTMLImageElement|ImageBitmap>()
 private live=new Map<string,HTMLImageElement>()
 private displayed:Item[]=[]
 private playing=new Set<HTMLImageElement>()
 private observer=new IntersectionObserver(rows=>each(rows,r=>{
  const img=r.target as HTMLImageElement
  if(!img.isConnected)return
  if(r.isIntersecting&&!img.hidden){
   if(!img.hasAttribute('src'))img.src=img.dataset.src!
  }else if(img.hasAttribute('src')){
   img.removeAttribute('src')
   this.play(img,false)
  }
 }))
 // Only one surface owns a GIF's pixels at a time. Pending and failed
 // animations retain their own still without showing other GIFs' stills.
 private play(el:HTMLImageElement,ready:boolean){
  if(this.view.scope.signal.aborted||!el.isConnected||this.playing.has(el)===ready)return
  if(ready)this.playing.add(el)
  else this.playing.delete(el)
  el.style.visibility=ready?'':'hidden'
  // Preserve the live drag geometry if a decode finishes mid-transform.
  this.paint(undefined,this.displayed)
 }
 private split=false
 private planes:ArtPlanes
 arrange(){
  const next=this.view.nextInk()
  this.view.stack.arrange(cutsFor(this.p.items,next),next)
 }
 crop(items:Item[],ink:Shape[]){
  let b:Box|undefined
  each(items,o=>{
   const rect=extent(o,o.size*HALF)
   b=b?union(b,rect):rect
  })
  each(ink,o=>b=b?union(b,o.bounds):o.bounds)
  demand(b,'Select objects first')
  const result=document.createElement('canvas')
  demand((b.right-b.left)*(b.bottom-b.top)<=cfg['render.media.maxDecodePixels'],'Selection too large')
  result.width=Math.ceil(b.right-b.left);result.height=Math.ceil(b.bottom-b.top)
  const ctx=result.getContext('2d')!
  ctx.translate(-b.left,-b.top)
  const painter=new MaskPainter(ctx,this.view.snapshot.effective,clock)
  try{
   inOrder(items,ink,o=>this.paint(ctx,[o]),s=>painter.draw(s))
  }finally{painter.close()}
  return result
 }
 snapshot(){
  if(!this.split&&!this.view.stack.start)return this.layer
  const page=document.createElement('canvas')
  page.width=this.p.w;page.height=this.p.h
  this.paint(page.getContext('2d')!)
  return page
 }
 constructor(readonly lib:Shelf,readonly view:Studio,readonly p:Page,private cache:PageWindow){
  const paper=view.root.querySelector('.paper')!
  each([this.bg,this.layer],c=>{c.width=p.w;c.height=p.h})
  this.bg.className='stationery';paper.prepend(this.bg)
  this.layer.className='artwork'
  this.planes=new ArtPlanes(this.layer,paper.querySelector('[data-layer=highlight]')!,view.snapshot.effective,view.stack)
  this.arrange()
  // Exports use the frozen image in document order, including on mixed pages.
  view.covers.artwork={layer:this.layer,draw:ctx=>{
   if(!this.split&&!view.stack.start)return false
   this.paint(ctx);return true
  }}
  view.scope.own(()=>{
   this.observer.disconnect();this.planes.close()
   each(Array.from(this.live.values()),el=>el.removeAttribute('src'))
   this.live.clear();this.images.clear();this.playing.clear();this.displayed=[];delete view.covers.artwork
  })
 }
 async background(){
  const p=this.p
  if(!p.background&&p.rule==='Plain'){this.bg.style.visibility='hidden';return}
  const ctx=this.bg.getContext('2d')!
  if(p.background){
   const picture=await this.cache.picture(p,p.background)
   if(this.view.scope.signal.aborted)return
   const img=picture!.img
   const scale=p.fit==='cover'?Math.max(p.w/img.width,p.h/img.height):Math.min(p.w/img.width,p.h/img.height)
   const w=img.width*scale,h=img.height*scale,ax=p.anchor?.includes('left')?ZERO:p.anchor?.includes('right')?ONE:HALF,ay=p.anchor?.includes('top')?ZERO:p.anchor?.includes('bottom')?ONE:HALF
   if(p.fit==='repeat'){ctx.fillStyle=ctx.createPattern(img,'repeat')!;ctx.fillRect(ZERO,ZERO,p.w,p.h)}
   else if(p.fit==='stretch')ctx.drawImage(img,ZERO,ZERO,p.w,p.h)
   else ctx.drawImage(img,(p.w-w)*ax,(p.h-h)*ay,w,h)
  }
  if(p.rule!=='Plain'){
   const step=cfg['tools.text.sizePt']*TWO
   const pattern=document.createElement('canvas');pattern.width=pattern.height=step
   const c=pattern.getContext('2d')!
   c.fillStyle='#8492ad66';c.fillRect(ZERO,ZERO,p.rule==='Dots'?TWO:step,ONE)
   if(p.rule==='Grid'||p.rule==='Dots')c.fillRect(ZERO,ZERO,ONE,p.rule==='Dots'?TWO:step)
   ctx.fillStyle=ctx.createPattern(pattern,'repeat')!;ctx.fillRect(ZERO,ZERO,p.w,p.h)
  }
 }
 async load(o:Item){
  this.images.delete(o.id)
  const old=this.live.get(o.id)
  if(old){
   old.remove();this.observer.unobserve(old);this.live.delete(o.id);this.playing.delete(old)
   old.removeAttribute('src')
  }
  if(o.kind==='Equation'){
   try{this.images.set(o.id,await formula(o.value))}catch{/* Invalid formula remains editable as text. */}
  }else{
   const ref=o.kind==='Card'?this.lib.doc(o.value):undefined
   if(ref&&!ref.trash&&ref.type==='HTML'){
    try{this.images.set(o.id,await poster(ref.body))}catch{/* Fall back to document text. */}
    return
   }
   if(ref&&!ref.trash&&ref.pages.length>ONE&&(o.display==='Horizontal'||o.display==='Continuous')){
    this.images.set(o.id,await strip(this.lib,o,image));return
   }
   const src=ref&&!ref.trash?'preview/'+this.lib.pageOf(ref,o.page).id:o.url
   const original=o.url
   const picture=src&&(ref?await this.lib.blob(src).then(async blob=>blob&&{blob,img:await image(blob)}):await this.cache.picture(this.p,src))
   if(picture&&!this.view.scope.signal.aborted&&o.url===original&&this.p.items.includes(o)){
    const {blob,img}=picture
    this.images.set(o.id,img)
    if(blob.type==='image/gif'&&o.kind==='Image'&&o.url){
     if(this.live.has(o.id))return
     const el=new Image()
     el.decoding='async'
     this.live.set(o.id,el)
     el.style.visibility='hidden'
     el.onload=()=>this.play(el,!!el.naturalWidth&&el.hasAttribute('src'))
     el.onerror=()=>this.play(el,false)
     el.className='animated';this.planes.anchor.before(el)
     // A still is already available for input, printing and saving. Never
     // hold any of those operations on the animation URL.
     void this.cache.motion(this.p,o.url,blob,this.view.media).then(url=>{
      if(this.view.scope.signal.aborted||this.live.get(o.id)!==el)return
      el.dataset.src=url
      this.observer.observe(el)
     },()=>this.play(el,false))
    }
   }
  }
 }
 paint(target?:CanvasRenderingContext2D,items=this.p.items,region?:Box){
  const c=target??this.layer.getContext('2d')!,d=this.lib.current().d,objects=new Map<string,Item>()
  // Edges, text overflow and imported paths can extend past the object box.
  let clip=!!region&&!d.edges.length
  if(region)each(items,o=>{if(o.kind==='Text'||o.kind==='Path')clip=false})
  each(items,o=>objects.set(o.id,o))
  if(!target){
   this.displayed=items
   const moving=new Map<string,HTMLImageElement>()
   each(Array.from(this.live),([id,node])=>{
    node.hidden=!objects.has(id)
    if(!node.hidden&&this.playing.has(node))moving.set(id,node)
   })
   const hidden=!d.edges.length&&moving.size===items.length
   this.split=!hidden&&moving.size>ZERO
   this.layer.style.visibility=hidden?'hidden':''
   if(!region)this.planes.arrange(items,moving,!!d.edges.length)
   this.planes.begin(clip?region:undefined)
  }
  each(d.edges,([a,b])=>{
   const left=objects.get(a!),right=objects.get(b!)
   if(!left||!right)return
   c.beginPath();c.strokeStyle=this.lib.s.accent;c.lineWidth=cfg['tools.ink.width']*TWO
   c.moveTo(left.x+left.w*HALF,left.y+left.h*HALF);c.lineTo(right.x+right.w*HALF,right.y+right.h*HALF);c.stroke()
  })
  let previous:number=ZERO
  each(items,o=>{
   const c=target??this.planes.context(o.id),cut=cutOf(o)
   if(target&&items===this.p.items&&cut>previous)this.view.stack.draw(c,cut)
   previous=cut
   const img=this.images.get(o.id),live=this.live.get(o.id)
   if(clip&&region&&!live){
    const b=extent(o,o.size+TWO)
    if(b.right<region.left||b.left>region.right||b.bottom<region.top||b.top>region.bottom)return
   }
   c.save();c.translate(o.x+o.w*HALF,o.y+o.h*HALF);c.rotate(rad(o.angle));c.translate(-o.w*HALF,-o.h*HALF)
   if(o.kind==='Card'){
    const target=this.lib.doc(o.value),h=cfg['ui.ux.touchTargetPx']
    c.fillStyle='#fff';c.strokeStyle='#aab9da';c.lineWidth=TWO;c.beginPath();c.roundRect(ZERO,ZERO,o.w,o.h,cfg['ui.ux.spacingPx']);c.fill();c.stroke()
    c.fillStyle='#263759';c.font='bold '+cfg['tools.text.sizePt']+'px system-ui'
    c.fillText(target&&!target.trash?target.type+'   '+target.title:'Unavailable reference',cfg['ui.ux.spacingPx'],h*HALF+cfg['ui.ux.spacingPx'],o.w-cfg['ui.ux.spacingPx']*TWO)
    if(img&&o.h>h){
     const k=Math.min(o.w/img.width,(o.h-h)/img.height)
     c.drawImage(img,(o.w-img.width*k)*HALF,h+(o.h-h-img.height*k)*HALF,img.width*k,img.height*k)
    }
    else if(target&&!target.trash){
     c.beginPath();c.rect(ZERO,h,o.w,o.h-h);c.clip()
     c.translate(cfg['ui.ux.spacingPx'],h)
     text(c,{...o,color:'#243044',value:target.body.slice(ZERO,cfg['runtime.limits.maxPatchEntries']),size:cfg['tools.text.sizePt']})
    }
   }else if(o.kind==='Equation'&&img){
    const scale=Math.min(o.w/img.width,o.h/img.height),w=img.width*scale
    c.drawImage(img,o.align==='left'?ZERO:o.align==='right'?o.w-w:(o.w-w)*HALF,ZERO,w,img.height*scale)
   }else if(img){
    if(target||!live||!this.split||!this.playing.has(live))c.drawImage(img,ZERO,ZERO,o.w,o.h)
    if(live&&!target)Object.assign(live.style,{width:o.w+'px',height:o.h+'px',transform:'translate('+o.x+'px,'+o.y+'px) rotate('+o.angle+'deg)'})
   }else if(o.kind==='Text'||o.kind==='Equation')text(c,o)
   else if(o.kind!=='Image')shape(c,o)
   c.restore()
  })
  if(clip&&!target)this.planes.end()
 }
}
