import {type Values,ZERO,ONE,TWO,RGBA,HALF} from '../../L1/generated/registry.js'
import {type Clock,Bound,validationSlice,visit} from '../../L1/bounds.js'
import type {Coords,Mark,Placement} from '../../L2/document.js'
interface Viewport {width:number;height:number}
interface Render {promise:Promise<void>;cancel():void}
interface Page {
  getViewport:(config:{scale:number})=>Viewport
  render:(opts:{canvasContext:CanvasRenderingContext2D;viewport:Viewport;transform:number[];background:string})=>Render
  cleanup:()=>void
}
export interface PdfSource {
  numPages:number
  getPage:(n:number)=>Promise<Page>
  getOutline:()=>Promise<unknown>
  destroy:()=>Promise<void>
}
interface ExportPage {
  getWidth():number;getHeight():number
  drawLine(opts:{start:Coords;end:Coords;thickness:number;opacity:number;color:unknown}):void
}
export interface Encoder {
  PDFDocument:{load:(data:Uint8Array)=>Promise<{getPage:(n:number)=>ExportPage;save:()=>Promise<Uint8Array<ArrayBuffer>>}>}
  rgb:(r:number,g:number,b:number)=>unknown
}
export interface Tile extends Placement {bitmap:HTMLCanvasElement;page:number;scale:number}
export function point(p:Coords,box:Placement){
  return {x:box.x+p.x*box.width,y:box.y+p.y*box.height}
}
export function local(p:Coords,box:Placement){
  return {x:(p.x-box.x)/box.width,y:(p.y-box.y)/box.height}
}
export class PdfModule {
  private cache=new Map<string,Tile>()
  private task:Render|undefined
  private thumb:Render|undefined
  private generation:number=ZERO
  private thumbnailEpoch:number=ZERO
  private closed=false
  private size:number=ZERO
  readonly marks=new Map<number,Mark[]>()
  readonly bookmarks=new Set<number>()
  current:number=ONE
  rendered:number=ZERO
  peak:number=ZERO
  evictions:number=ZERO
  constructor(readonly source:PdfSource,private readonly make:()=>HTMLCanvasElement,private readonly v:Values,private readonly now:Clock){
    this.valid(source.numPages)
  }
  get bytes(){return this.size}
  private valid(n:number){
    if(this.closed||!Number.isSafeInteger(n)||n<ONE||n>this.source.numPages||n>this.v['storage.import.maxPages'])throw Error('Invalid page')
  }
  bookmark(n:number){this.valid(n);if(!this.bookmarks.delete(n))this.bookmarks.add(n)}
  outline(){return this.source.getOutline()}
  annotate(n:number,mark:Mark){
    this.valid(n)
    const list=this.marks.get(n)??[]
    if(list.length>=this.v['runtime.limits.maxIterations']||mark.points.length>this.v['runtime.limits.maxPointsPerStroke'])throw Error('Annotation capacity')
    list[list.length]=mark;this.marks.set(n,list)
  }
  private remove(key:string,tile:Tile){
    this.size-=tile.width*tile.height*RGBA
    this.cache.delete(key);tile.bitmap.width=ZERO;this.evictions++
  }
  private reserve(n:number,bytes:number){
    const cap=this.v['runtime.limits.maxCacheBytes'],max=this.v['runtime.limits.maxQueueDepth']
    visit(Array.from(this.cache.entries()),validationSlice(this.now),([k,t])=>{
      if(Math.abs(n-t.page)>this.v['documents.pdf.nearbyPages']||this.size+bytes>cap||this.cache.size>=max)this.remove(k,t)
    })
    if(this.size+bytes>cap||this.cache.size>=max)throw Error('PDF tile budget')
    this.peak=Math.max(this.peak,this.size+bytes)
  }
  async render(n:number,scale:number,clip:Placement,draw:(tile:Tile,viewport:Viewport)=>void){
    this.valid(n)
    if(!Number.isFinite(scale)||scale<=ZERO)throw Error('Invalid zoom')
    const epoch=++this.generation
    this.task?.cancel()
    const page=await this.source.getPage(n)
    if(epoch!==this.generation)return false
    const viewport=page.getViewport({scale})
    // Merge a fully visible, bounded page into one power-of-two tile. A clipped
    // page always uses the fine grid so zoom never expands into a full raster.
    const base=this.v['render.pipeline.tileSizePx']
    const extent=Math.max(viewport.width,viewport.height)
    const pageStep=Math.max(base,TWO**Math.ceil(Math.log2(extent)))
    const pixels=Math.ceil(viewport.width)*Math.ceil(viewport.height)
    const cap=Math.min(this.v['runtime.limits.maxCacheBytes'],this.v['render.media.maxDecodedBytes'])
    const fit=Number.isSafeInteger(pixels)&&pixels>ZERO&&pixels*RGBA<=cap&&
      pageStep*pageStep<=this.v['documents.pdf.maxPagePixels']&&
      clip.x<=ZERO&&clip.y<=ZERO&&viewport.width<=clip.width+clip.x&&viewport.height<=clip.height+clip.y
    const step=fit?pageStep:base
    const left=Math.floor(Math.max(ZERO,clip.x)/step),top=Math.floor(Math.max(ZERO,clip.y)/step)
    const cols=Math.max(ZERO,Math.ceil(Math.min(viewport.width,clip.x+clip.width)/step)-left)
    const rows=Math.max(ZERO,Math.ceil(Math.min(viewport.height,clip.y+clip.height)/step)-top)
    const count=rows*cols
    if(count*step*step>this.v['documents.pdf.maxPagePixels'])throw Error('PDF raster cap')
    let i:number=ZERO
    const limit=this.v['runtime.limits.maxIterations'],g=new Bound(limit,this.now()+this.v['runtime.limits.hostTimeoutMs'],this.now)
    try{
      for(;i<count&&g.take();i++){
        const x=(left+i%cols)*step,y=(top+Math.floor(i/cols))*step
        const key=[n,scale,step,x,y].join('/')
        let tile=this.cache.get(key)
        if(tile){this.cache.delete(key);this.cache.set(key,tile)}
        else{
          const width=Math.min(step,Math.ceil(viewport.width)-x),height=Math.min(step,Math.ceil(viewport.height)-y)
          this.reserve(n,width*height*RGBA)
          const bitmap=this.make()
          bitmap.width=width;bitmap.height=height
          try{
            this.task=page.render({canvasContext:bitmap.getContext('2d',{willReadFrequently:true})!,viewport,transform:[ONE,ZERO,ZERO,ONE,-x,-y],background:'white'})
            await this.task.promise
          }catch(error){bitmap.width=ZERO;throw error}
          if(epoch!==this.generation){bitmap.width=ZERO;return false}
          this.task=undefined
          tile={page:n,scale,x,y,width,height,bitmap}
          this.cache.set(key,tile);this.size+=width*height*RGBA;this.rendered++
        }
        draw(tile,viewport)
      }
      if(i!==count)throw Error('Tile deadline')
      this.current=n
      return true
    }catch(e){if(epoch!==this.generation)return false;throw e}
    finally{if(epoch===this.generation)this.task=undefined;page.cleanup()}
  }
  cancelThumbnail(){this.thumbnailEpoch++;this.thumb?.cancel();this.thumb=undefined}
  async thumbnail(n:number,side:number){
    this.valid(n);this.cancelThumbnail()
    const epoch=this.thumbnailEpoch,page=await this.source.getPage(n)
    if(epoch!==this.thumbnailEpoch)return
    const normal=page.getViewport({scale:ONE})
    const viewport=page.getViewport({scale:side/Math.max(normal.width,normal.height)})
    const b=this.make()
    if(!Number.isFinite(side)||side<=ZERO||side*side>this.v['documents.pdf.maxPagePixels'])throw Error('Thumbnail limit')
    b.width=Math.ceil(viewport.width);b.height=Math.ceil(viewport.height)
    this.thumb=page.render({canvasContext:b.getContext('2d',{willReadFrequently:true})!,viewport,transform:[ONE,ZERO,ZERO,ONE,ZERO,ZERO],background:'white'})
    try{await this.thumb.promise;if(epoch===this.thumbnailEpoch)return b}
    catch(e){if(epoch===this.thumbnailEpoch)throw e}
    finally{page.cleanup();if(epoch===this.thumbnailEpoch)this.thumb=undefined}
    return
  }
  async export(input:Uint8Array,writer:Encoder){
    const pdf=await writer.PDFDocument.load(input)
    visit(Array.from(this.marks),validationSlice(this.now),([n,marks])=>{
      const page=pdf.getPage(n-ONE),width=page.getWidth(),height=page.getHeight()
      const box={x:ZERO,y:height,width,height:-height}
      visit(marks,validationSlice(this.now),m=>{
        let last:Coords|undefined
        visit(m.points,validationSlice(this.now),p=>{
          const end=point(p,box)
          page.drawLine({start:last??end,end,thickness:m.width*width,opacity:m.marker?HALF:ONE,
            color:m.marker?writer.rgb(ONE,ONE,ZERO):writer.rgb(ZERO,ZERO,ZERO)})
          last=end
        })
      })
    })
    return new Blob([await pdf.save()],{type:'application/pdf'})
  }
  async close(){
    this.closed=true;this.generation++;this.task?.cancel();this.cancelThumbnail()
    visit(Array.from(this.cache.entries()),validationSlice(this.now),([key,tile])=>this.remove(key,tile))
    this.marks.clear();this.bookmarks.clear()
    await this.source.destroy()
  }
}
