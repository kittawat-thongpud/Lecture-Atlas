import {type Values,ONE,ZERO,TWO,MS,RGBA,FPS_GIF} from '../L1/generated/registry.js'
import {type Clock,validationSlice,visit} from '../L1/bounds.js'
import {Adaptive,type Sample} from '../L1/policy.js'
import {type Ticket,Ledger} from './ledger.js'
export interface MediaItem {id:string;z:number;visible:boolean;leased:boolean}
export function layers(items:readonly MediaItem[],v:Values,now:Clock){
  let previous=-ONE,leases:number=ZERO
  const planes:MediaItem[]=[],posters:MediaItem[]=[]
  visit(items,validationSlice(now),asset=>{
    if(!Number.isSafeInteger(asset.z)||asset.z<previous)throw Error('Media order')
    previous=asset.z
    if(!asset.visible)return
    if(!asset.leased||planes.length>=v['render.media.maxMediaPlanes']||
      planes.length+TWO>v['render.pipeline.maxStaticInkRuns']||leases>=v['render.media.maxConcurrentAnimatedGifsInViewport']){
      posters[posters.length]=asset;return
    }
    planes[planes.length]=asset;leases++
  })
  return {planes,posters,staticRuns:planes.length+ONE,leases}
}
export class MediaTimeline {
  private due:number=ZERO
  private readonly adaptive:Adaptive
  constructor(v:Values,hz:number,epoch:number,private readonly present:(now:number)=>void){
    this.adaptive=new Adaptive(v,hz,epoch)
  }
  tick(sample:Sample){
    const state=this.adaptive.observe(sample)
    if(state.fps>ZERO&&sample.now>=this.due){
      this.present(sample.now)
      this.due=sample.now+MS/state.fps
    }
    return state
  }
}
/** At most one outstanding decode per lease. The current composited frame stays visible
 * across pauses. Decoder disposal dependencies advance in frame order. */
export class FrameRing {
  private current:Ticket|undefined
  private prior:Ticket|undefined
  private pending:Ticket|undefined
  private due:number=ZERO
  private nextIndex:number=ZERO
  private frame:number=ZERO
  constructor(private readonly ledger:Ledger,private readonly v:Values,readonly id:string,
    readonly bytes:number,private readonly count:number){
    if(!Number.isSafeInteger(count)||count<=ZERO||count>v['render.media.maxFramesPerClip']||
      bytes>v['render.media.maxDecodePixels']*RGBA||v['render.media.gifFrameSlotsPerLease']<TWO+ONE)throw Error('Frame slots')
  }
  get size(){return Number(!!this.current)+Number(!!this.prior)+Number(!!this.pending)}
  request(now:number){
    if(this.pending||now<this.due)return
    if(!this.prior)this.prior=this.ledger.reserve(this.id,this.frame,this.bytes,'decodedCPU','decoder-disposal',this.frame)
    const ticket=this.ledger.reserve(this.id,++this.frame,this.bytes,'decodedCPU','decoder',this.frame)
    this.pending=ticket
    return {frameIndex:this.nextIndex,fence:ticket.fence}
  }
  ready(fence:number,time:number,durationUs:number,draw:()=>void){
    const t=this.pending
    if(t?.fence!==fence)return false
    const moved=this.ledger.move(t,'transfer','port',fence)
    const staged=this.ledger.move(moved,'staging','presenter',fence)
    this.pending=staged
    let texture:Ticket
    try{
      texture=this.ledger.reserve(this.id,fence,this.bytes,'gpu','media',fence)
      try{draw()}catch(err){this.ledger.release(texture);throw err}
    }finally{this.ledger.release(staged);this.pending=undefined}
    if(this.current)this.ledger.release(this.current)
    this.current=texture
    this.nextIndex=(this.nextIndex+ONE)%this.count
    this.due=time+(durationUs>ZERO?durationUs/MS:MS/FPS_GIF)
    return true
  }
  close(){
    if(this.pending)this.ledger.release(this.pending)
    if(this.prior)this.ledger.release(this.prior)
    if(this.current)this.ledger.release(this.current)
    this.current=undefined;this.prior=undefined;this.pending=undefined
  }
}
export type DecoderFactory=(options:ImageDecoderInit)=>ImageDecoder
export class DecoderWorker {
  private readonly decoders=new Map<string,ImageDecoder>()
  private readonly active=new Set<string>()
  constructor(private readonly v:Values,private readonly create:DecoderFactory,private readonly now:Clock){}
  async open(id:string,options:ImageDecoderInit){
    if(this.decoders.size>=this.v['render.media.maxMediaPlanes']||this.decoders.has(id))throw Error('Decoder limit')
    const decoder=this.create(options)
    this.decoders.set(id,decoder)
    try{
      await decoder.tracks.ready
      const count=decoder.tracks.selectedTrack?.frameCount
      if(!count||count>this.v['render.media.maxFramesPerClip'])throw Error('Invalid track')
      return count
    }catch(err){this.close(id);throw err}
  }
  async decode(id:string,frameIndex:number,emit:(image:VideoFrame)=>void){
    const dec=this.decoders.get(id)
    if(!dec||this.active.has(id)||frameIndex<ZERO||frameIndex>=this.v['render.media.maxFramesPerClip'])throw Error('Decoder unavailable')
    this.active.add(id)
    try{
      const frame=await dec.decode({frameIndex,completeFramesOnly:true})
      const image=frame.image
      if(!frame.complete||this.decoders.get(id)!==dec){image.close();return}
      try{emit(image)}catch(err){image.close();throw err}
    }finally{this.active.delete(id)}
  }
  close(id:string){this.decoders.get(id)?.close();this.decoders.delete(id)}
  dispose(){visit(Array.from(this.decoders.keys()),validationSlice(this.now),id=>this.close(id))}
}
