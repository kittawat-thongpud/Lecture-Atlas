import {type Values,ONE,ZERO,RGBA} from '../L1/generated/registry.js'
import {type Clock,Bound,visit,validationSlice} from '../L1/bounds.js'
import {Ledger,type Ticket} from './ledger.js'
import {type Box,margin,overlap,union} from './rtree.js'

export interface Stamp {doc:string;page:string;layer:string;scale:number;dpr:number;theme:number;content:number}
export interface Tile {key:string;stamp:string;x:number;y:number;size:number;ratio:number;region:Box}
export function dirty(previous:Box,next:Box,v:Values){
  return margin(union(previous,next),v['render.pipeline.dirtyRectMarginPx'])
}
export function plan(stamp:Stamp,viewport:Box,v:Values,now:Clock,invalid?:Box){
  const size=v['render.pipeline.tileSizePx'],dpr=Math.min(v['render.pipeline.dprCeiling'],stamp.dpr)
  if(size<=ZERO||(size&(size-ONE))||dpr<=ZERO||stamp.scale<=ZERO)throw Error('Tile config')
  const ratio=dpr*stamp.scale,side=size/ratio
  const left=Math.floor(viewport.left/side),top=Math.floor(viewport.top/side)
  const cols=Math.ceil(viewport.right/side)-left,rows=Math.ceil(viewport.bottom/side)-top,n=cols*rows
  if(!Number.isSafeInteger(n)||n>v['runtime.limits.maxIterations']||cols<=ZERO||rows<=ZERO)throw Error('Tile count')
  const list:Tile[]=[],g=validationSlice(now)
  let i:number=ZERO
  for(;i<n&&g.take();i++){
    const x=i%cols+left,y=Math.floor(i/cols)+top
    const region={left:x*side,right:(x+ONE)*side,top:y*side,bottom:(y+ONE)*side}
    if(invalid&&!overlap(region,invalid))continue
    const key=JSON.stringify([stamp.doc,stamp.page,stamp.layer,x,y])
    list[list.length]={key,stamp:JSON.stringify([key,stamp.scale,dpr,stamp.theme,stamp.content]),x,y,size,ratio,region}
  }
  if(i!==n)throw Error('Planning deadline')
  return list
}
export interface Bitmap {close():void}
type Surface<B extends Bitmap>={tile:Tile;image:B;staging:Ticket;gpu:Ticket}
export class TileAtlas<B extends Bitmap> {
  private front=new Map<string,Surface<B>>()
  private staged=new Map<string,Surface<B>>()
  private pending=new Map<string,string>()
  private fence:number=ZERO
  private replace=false
  constructor(private readonly ledger:Ledger,private readonly now:Clock){}
  get visible(){return this.front.size}
  peek(key:string){return this.front.get(key)?.image}
  private drop(s:Surface<B>){
    s.image.close();this.ledger.release(s.staging);this.ledger.release(s.gpu)
  }
  invalidate(){
    this.fence++
    visit(Array.from(this.staged.values()),validationSlice(this.now),s=>this.drop(s))
    this.staged.clear();this.pending.clear()
    return this.fence
  }
  begin(tiles:readonly Tile[],replace:boolean){
    const epoch=this.invalidate();this.replace=replace
    visit(tiles,validationSlice(this.now),t=>this.pending.set(t.key,t.stamp))
    if(this.pending.size!==tiles.length||!tiles.length)throw Error('Tile plan')
    return epoch
  }
  accept(epoch:number,t:Tile,image:B,transfer:Ticket){
    if(epoch!==this.fence||t.stamp!==this.pending.get(t.key)||transfer.stage!=='transfer'||
      t.size*t.size*RGBA!==transfer.backingBytes||transfer.fence!==epoch||transfer.assetId!==t.stamp){
      image.close();this.ledger.release(transfer);return false
    }
    const staging=this.ledger.move(transfer,'staging','compositor',epoch)
    let gpu:Ticket
    try{gpu=this.ledger.reserve(t.stamp,epoch,staging.backingBytes,'gpu','compositor',epoch)}
    catch(err){this.ledger.release(staging);image.close();this.invalidate();throw err}
    this.staged.set(t.key,{image,staging,gpu,tile:t});this.pending.delete(t.key)
    return true
  }
  publish(paint:(batch:readonly Surface<B>[])=>void){
    if(this.pending.size||!this.staged.size)return false
    const batch=Array.from(this.staged.values())
    paint(batch)
    const previous=this.front
    this.front=this.replace?new Map():new Map(previous)
    visit(batch,validationSlice(this.now),s=>this.front.set(s.tile.key,s))
    visit(Array.from(previous.values()),validationSlice(this.now),s=>{
      if(this.front.get(s.tile.key)!==s)this.drop(s)
    })
    this.staged.clear()
    return true
  }
  contextLost(visible:readonly Tile[]){return this.begin(visible,true)}
  close(){
    this.invalidate()
    visit(Array.from(this.front.values()),validationSlice(this.now),s=>this.drop(s))
    this.front.clear()
  }
}
export interface RasterPort {
  scratch?:OffscreenCanvas
  make(width:number,height:number):OffscreenCanvas
  output(tile:Tile,epoch:number,bitmap:ImageBitmap):void
  lost(epoch:number):void
}
export function raster(port:RasterPort,tile:Tile,epoch:number,paint:(c:OffscreenCanvasRenderingContext2D)=>void){
  // A port is serial. Transfer immutable output, never the next job's scratch.
  const surface=port.scratch??port.make(tile.size,tile.size)
  port.scratch=surface
  if(surface.width!==tile.size)surface.width=tile.size
  if(surface.height!==tile.size)surface.height=tile.size
  try{
    const c=surface.getContext('2d',{alpha:true,willReadFrequently:true})
    if(!c||c.isContextLost()){delete port.scratch;port.lost(epoch);return}
    c.setTransform(tile.ratio,ZERO,ZERO,tile.ratio,-tile.x*tile.size,-tile.y*tile.size)
    paint(c)
    if(c.isContextLost()){delete port.scratch;port.lost(epoch);return}
    const bitmap=surface.transferToImageBitmap()
    try{port.output(tile,epoch,bitmap)}catch(error){bitmap.close();throw error}
  }finally{
    // Reset paint state and release the replacement backing between jobs.
    surface.width=ZERO;surface.height=ZERO
  }
}
