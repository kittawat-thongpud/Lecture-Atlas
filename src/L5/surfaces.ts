import {ZERO,ONE,TWO,PCT,RGBA,MEGAPIXEL,INFLATE_WINDOW,type Values} from '../L1/generated/registry.js'
import {type Clock,Bound,visit,validationSlice} from '../L1/bounds.js'
import {type Scope} from '../L1/scope.js'
import {type Plane} from '../L3/renderer.js'
import {type Box} from '../L3/rtree.js'
import {Ledger,type Ticket,decodePlan} from '../L3/ledger.js'
import {plan,TileAtlas} from '../L3/tiles.js'
import {FrameRing} from '../L3/media.js'
import {limits} from '../L1/generated/extensions.js'
import {Client} from './transport.js'
export interface Sheet {width:number;height:number}
export interface Asset extends Sheet {id:string;data:ArrayBuffer;mime:'image/png'|'image/gif';box:Box}
export interface FrozenInk {lo:number;hi:number;ratio:number;el:HTMLCanvasElement}
export interface InkBacking {runs?:FrozenInk[];resume?:import('./history.js').Resume;under:HTMLCanvasElement;retained:HTMLCanvasElement;ratio:number;revision:number;settings:string}
export interface Surface {el:HTMLCanvasElement;c:CanvasRenderingContext2D;ratio:number}
interface Stream {id:string;ring:FrameRing;surface:Surface;bounds:Box;staging:ImageData;direct:boolean}
export class Surfaces {
  private streams:Stream[]=[]
  private held=new Set<Ticket>()
  private readonly canvases=new Set<HTMLCanvasElement>()
  private presented:number=ZERO
  private waiting:number=ZERO
  private generation:number=ZERO
  private closed=false
  private rect:Box
  private ratio:number
  private layers:number=ZERO
  private atlas:TileAtlas<ImageBitmap>
  constructor(private readonly v:Values,private readonly now:Clock,private readonly parent:HTMLElement,
    readonly sheet:Sheet,readonly ledger:Ledger,scope:Scope,private readonly ink:Client,private readonly media:Client,
    scale:number,private readonly fail:(e:unknown)=>void){
    this.atlas=new TileAtlas(ledger,now)
    this.rect={left:ZERO,right:sheet.width,top:ZERO,bottom:sheet.height}
    const maxPixels=Math.min(v['render.pipeline.rasterMegapixels']*MEGAPIXEL,
      v['runtime.limits.maxCacheBytes']/RGBA/(v['render.pipeline.maxStaticInkRuns']+v['render.media.maxMediaPlanes']))
    this.ratio=Math.min(scale,Math.sqrt(maxPixels/(sheet.width*sheet.height)))
    scope.own(()=>this.dispose())
  }
  private transient:Surface|undefined
  clearOverlay(){
    const s=this.transient
    if(s){s.c.clearRect(ZERO,ZERO,this.sheet.width,this.sheet.height);s.el.hidden=true}
  }
  overlay(commands:number,bytes:number,paint:(c:CanvasRenderingContext2D)=>void){
    if(this.closed||!Number.isSafeInteger(commands)||commands<ZERO||commands>limits.maxOverlayPrimitives||
       !Number.isSafeInteger(bytes)||bytes<ZERO||bytes>limits.maxOverlayBytes)throw Error('Overlay budget')
    const layer=this.transient??=this.layer('transient')
    this.clearOverlay()
    layer.el.style.pointerEvents='none'
    const c=layer.c
    c.save()
    try{
      c.beginPath();c.rect(ZERO,ZERO,this.sheet.width,this.sheet.height);c.clip()
      paint(c);layer.el.hidden=false
    }finally{c.restore()}
  }
  private focused:string|null|undefined
  focus(id:string|null|undefined){this.focused=id}
  plane(id:string){
    const g=validationSlice(this.now)
    let el:HTMLCanvasElement|undefined
    visit(this.streams,g,s=>{if(s.id===id)el=s.surface.el})
    return el
  }
  get activeLeases(){return this.focused===undefined?this.leases:Number(!!this.focused&&!!this.plane(this.focused))}
  get frames(){return this.presented}
  get leases(){return this.streams.length}
  get busy(){return this.waiting>ZERO}
  get resolution(){return this.ratio}
  detachInk(under:Surface,retained:Surface,revision:number):InkBacking{
    this.canvases.delete(under.el);this.canvases.delete(retained.el)
    under.el.remove();retained.el.remove()
    return {under:under.el,retained:retained.el,ratio:this.ratio,revision,settings:JSON.stringify(this.v)}
  }
  private canvas(id:string,width:number,height:number,backing?:HTMLCanvasElement):Surface{
    const el=backing??this.parent.ownerDocument.createElement('canvas')
    const ticket=this.ledger.reserve(id,++this.layers,width*height*RGBA,'gpu','surface',this.layers)
    this.held.add(ticket)
    if(!backing){el.width=width;el.height=height;el.dataset.layer=id}
    this.canvases.add(el)
    this.parent.append(el)
    const c=el.getContext('2d',{alpha:true})!
    return {el,c,ratio:this.ratio}
  }
  layer(id:string,backing?:HTMLCanvasElement):Surface{
    const s=this.canvas(id,Math.ceil(this.sheet.width*this.ratio),Math.ceil(this.sheet.height*this.ratio),backing)
    s.c.setTransform(this.ratio,ZERO,ZERO,this.ratio,ZERO,ZERO)
    return s
  }
  scratch(full:Surface,role:'scratch'|'run'='scratch'){
    const edge=this.v['render.pipeline.tileSizePx']*(full.el.dataset.layer==='live'?ONE:TWO)
    // One extra tile along the long axis coalesces fast sweeps without
    // reserving a second full sheet. Fall back to one tile under pressure.
    const landscape=full.el.width>=full.el.height
    let w=Math.min(edge*(role==='run'&&landscape?TWO:ONE),full.el.width)
    let h=Math.min(edge*(role==='run'&&!landscape?TWO:ONE),full.el.height)
    // Leave headroom for a complete replacement atlas and decoder grants.
    const reserve=this.v['render.media.maxDecodedBytes']+full.el.width*full.el.height*RGBA*TWO
    const budget=this.v['runtime.limits.maxCacheBytes']-this.ledger.total-reserve
    if(w*h*RGBA>budget||w===full.el.width&&h===full.el.height){
      w=Math.min(edge,w);h=Math.min(edge,h)
    }
    if(w===full.el.width&&h===full.el.height||w*h*RGBA>budget||
      this.ledger.count+ONE>=this.v['runtime.limits.maxCursorsPerJob'])return
    return this.canvas(full.el.dataset.layer+'-'+role,w,h)
  }
  async tiles(dest:Surface,plane:Plane,dirty?:Box,valid=()=>true){
    const stamp={doc:'active',page:'current',layer:dest.el.dataset.layer!,dpr:ONE,scale:dest.ratio,theme:ONE,content:++this.generation}
    const list=plan(stamp,this.rect,this.v,this.now,dirty)
    if(!list.length)return
    const atlas=this.atlas
    let epoch=atlas.begin(list,true)
    const attempts=this.v['runtime.limits.maxRetries']+ONE
    const retry=new Bound(attempts,this.now()+this.v['runtime.limits.hostTimeoutMs']*list.length,this.now)
    let attempt:number=ZERO
    for(;attempt<attempts&&retry.take();attempt++){
      const g=new Bound(list.length,retry.deadline,this.now)
      let i:number=ZERO
      for(;i<list.length&&g.take();i++){
        const tile=list[i]!
        const t=this.ledger.reserve(tile.stamp,epoch,tile.size*tile.size*RGBA,'decodedCPU','tile-worker',epoch)
        let b:ImageBitmap|undefined
        try{b=(await this.ink.send({kind:'tile',tile,epoch,plane})).bitmap}
        catch(e){this.ledger.release(t);throw e}
        if(!b||this.closed){b?.close();this.ledger.release(t);break}
        atlas.accept(epoch,tile,b,this.ledger.move(t,'transfer','main',epoch))
      }
      if(this.closed)return
      if(!valid()){atlas.close();return}
      if(i===list.length&&atlas.publish(batch=>{
        const c=dest.c
        c.save();c.resetTransform()
        visit(batch,validationSlice(this.now),s=>{
          const {x,y,size}=s.tile
          c.clearRect(x*size,y*size,size,size);c.drawImage(s.image,x*size,y*size)
        })
        c.restore()
      })){atlas.close();return}
      epoch=atlas.contextLost(list)
    }
    throw Error('Context recovery exhausted')
  }
  async image(asset:Asset,animate:boolean){
    const {id,data,mime,box:b}=asset
    const source=this.ledger.reserve(id,ZERO,data.byteLength,'source','input',ZERO)
    this.held.add(source)
    const motion=mime==='image/gif',v=this.v
    const max=motion?v['render.media.maxDecodedBytes']:v['render.pipeline.tileSizePx']**TWO*RGBA*TWO**TWO
    const p=decodePlan(asset.width,asset.height,max,v)
    const opts={data,type:mime,desiredWidth:p.width,desiredHeight:p.height,preferAnimation:motion}
    const size=data.byteLength
    const {count}=motion?await this.media.send({kind:'open',id,options:opts},[data],size):{count:ONE}
    if(this.closed)return
    const surface=this.canvas(id,p.width,p.height)
    const el=surface.el
    const pct=(n:number,total:number)=>'calc(100% * '+n/total+')'
    el.style.left=pct(b.left,this.sheet.width);el.style.top=pct(b.top,this.sheet.height)
    el.style.width=pct(b.right-b.left,this.sheet.width);el.style.height=pct(b.bottom-b.top,this.sheet.height)
    if(animate&&motion&&this.leases<v['render.media.maxConcurrentAnimatedGifsInViewport']){
      // Each decoded GIF image already contains a complete composited frame.
      surface.c.globalCompositeOperation='copy'
      const ring=new FrameRing(this.ledger,v,id,p.bytes,count!)
      // One fenced RGBA destination per lease. Never upload the backing of a new
      // VideoFrame on every tick when pixel conversion is supported.
      this.held.add(this.ledger.reserve(id,ONE,p.bytes,'staging','gif-rgba',ONE))
      const staging=surface.c.createImageData(p.width,p.height)
      this.streams[this.streams.length]={id,ring,surface,bounds:b,staging,direct:false}
    }else{
      const scratch=motion?ZERO:INFLATE_WINDOW+TWO*(asset.width*RGBA+ONE)+size*(ONE+TWO)+p.bytes
      const ticket=this.ledger.reserve(id,ONE,p.bytes+scratch,'decodedCPU','still',ONE)
      try{
        if(!motion){
          const src={data,width:asset.width,height:asset.height,targetW:p.width,targetH:p.height}
          const {bitmap}=await this.media.send({kind:'png',src},[data],size)
          if(!bitmap)throw Error('Missing PNG')
          try{surface.c.drawImage(bitmap,ZERO,ZERO)}finally{bitmap.close()}
        }else{
        const {frame}=await this.media.send({kind:'decode',id,frameIndex:ZERO})
        if(!frame)throw Error('Missing poster')
        try{
          if(frame.displayWidth!==p.width||frame.displayHeight!==p.height)throw Error('Unexpected decode dimensions')
          surface.c.drawImage(frame,ZERO,ZERO)
        }finally{frame.close()}
        }
      }finally{this.ledger.release(ticket)}
      if(motion)await this.media.send({kind:'close',id})
      if(!this.closed){this.held.delete(source);this.ledger.release(source)}
    }
    return {id,width:p.width,height:p.height,reduced:p.reduced}
  }
  private paused=false
  motion(fps:number){
    const paused=fps===ZERO
    if(!this.streams.length||this.paused===paused)return
    this.paused=paused
    if(!paused&&this.v['ui.motion.enabled']&&this.v['ui.motion.effectsEnabled']&&
      this.v['ui.motion.reducedMotion']!=='reduce'&&!this.parent.ownerDocument.defaultView?.matchMedia('(prefers-reduced-motion:reduce)').matches){
      visit(this.streams,validationSlice(this.now),s=>{
        s.surface.el.animate([{opacity:ONE-this.v['ui.theme.textureOpacity']/PCT},{opacity:ONE}],
          {duration:this.v['ui.motion.durationMs']*this.v['ui.motion.durationMultiplier'],easing:'ease-out'})
      })
    }
  }
  present(time:number,visible:Box){
    visit(this.streams,validationSlice(this.now),s=>{
      if(this.focused!==undefined&&s.id!==this.focused)return
      const b=s.bounds
      if(visible.right<=b.left||visible.left>=b.right||visible.bottom<=b.top||visible.top>=b.bottom)return
      const req=s.ring.request(time)
      if(!req)return
      this.waiting++
      this.media.send({kind:'decode',id:s.id,frameIndex:req.frameIndex}).then(async({frame})=>{
        if(!frame)throw Error('Missing frame')
        try{
          if(this.closed)return
          if(frame.displayWidth!==s.staging.width||frame.displayHeight!==s.staging.height)throw Error('Unexpected GIF dimensions')
          if(!s.direct){
            try{
              await frame.copyTo(s.staging.data,{format:'RGBA'})
            }catch(error){
              if(!(error instanceof TypeError||error instanceof DOMException&&error.name==='NotSupportedError'))throw error
              s.direct=true
            }
          }
          if(this.closed)return
          s.ring.ready(req.fence,time,frame.duration??ZERO,()=>{
            if(s.direct)s.surface.c.drawImage(frame,ZERO,ZERO)
            else s.surface.c.putImageData(s.staging,ZERO,ZERO)
            this.presented++
          })
        }finally{frame.close()}
      }).catch(this.fail).finally(()=>{this.waiting--})
    })
  }
  private dispose(){
    this.closed=true;this.atlas.close()
    visit(this.streams,validationSlice(this.now),s=>s.ring.close())
    visit(Array.from(this.held),validationSlice(this.now),t=>this.ledger.release(t))
    // Board may have moved a GIF to a different parent.
    visit(Array.from(this.canvases),validationSlice(this.now),el=>{
      el.remove()
      visit(el.getAnimations(),validationSlice(this.now),a=>a.cancel())
      el.width=ZERO;el.height=ZERO
    })
    this.canvases.clear()
    this.held.clear();this.streams=[];this.parent.replaceChildren()
  }
}
