import {type Values,ONE,ZERO,HALF,TWO} from '../L1/generated/registry.js'
import {type Clock,validationSlice,visit} from '../L1/bounds.js'
import {type Coords,type Mark,type Placement} from '../L2/document.js'
import {PdfModule,local,point,type Tile} from '../L4/pdf/pdf.js'
import {Camera} from '../L3/camera.js'
import {wakeDeadline} from '../L1/scheduler.js'
export class PdfPanel {
  readonly root:HTMLElement
  readonly overlay:HTMLCanvasElement
  readonly paper:HTMLCanvasElement
  readonly camera:Camera
  private sequence:number=ZERO
  private rendering=false
  private staging:HTMLCanvasElement|undefined
  private clear:(()=>void)|undefined
  private readonly stop=new AbortController()
  private size={width:ONE as number,height:ONE as number}
  private screen:Placement
  private ratio:number
  private pageNumber:number=ONE
  private label:HTMLElement
  private line:Coords[]=[]
  private marker=false
  commits:number=ZERO
  positionChanged:(()=>void)|undefined
  shown:number=ZERO
  constructor(readonly pdf:PdfModule,doc:Document,width:number,height:number,dpr:number,private readonly v:Values,private readonly now:Clock,
    private readonly fail:(err:unknown)=>void,private readonly save?:(page:number,mark:Mark)=>void){
    this.screen={x:ZERO,y:ZERO,width,height}
    this.ratio=Math.min(dpr,v['render.pipeline.dprCeiling'],Math.sqrt(v['documents.pdf.maxPagePixels']/(width*height)))
    this.root=doc.createElement('section');this.root.className='lm-pdf'
    this.paper=doc.createElement('canvas');this.overlay=doc.createElement('canvas')
    this.overlay.className='atlas-pdf-ink'
    const pager=doc.createElement('nav');pager.className='lm-pager'
    const label=this.label=doc.createElement('span')
    const tool=doc.createElement('select');tool.setAttribute('aria-label','PDF tool')
    visit(['Pen','Highlighter'],validationSlice(now),name=>{
      const item=doc.createElement('option');item.value=item.textContent=name;tool.append(item)
    })
    const {signal}=this.stop
    tool.addEventListener('change',()=>{this.marker=tool.value==='Highlighter'},{signal})
    this.camera=new Camera(v)
    const step=(label:string,by:number)=>{
      const b=doc.createElement('button');b.textContent=label
      b.addEventListener('click',()=>{void this.show(Math.min(pdf.source.numPages,Math.max(ONE,this.pageNumber+by))).catch(fail)},{signal})
      return b
    }
    pager.append(step('−',-ONE),label,step('+',ONE),tool)
    this.root.append(this.paper,this.overlay,pager)
    visit([this.paper,this.overlay],validationSlice(now),c=>{
      c.width=Math.ceil(width*this.ratio);c.height=Math.ceil(height*this.ratio)
    })
    this.root.addEventListener('wheel',e=>{
      e.preventDefault()
      this.camera.wheel(e.deltaX,e.deltaY,e.ctrlKey,{x:e.clientX,y:e.clientY})
      this.clear?.()
      this.clear=wakeDeadline(v['storage.persistence.previewDelayMs'],()=>{
        this.clear=undefined
        void this.show(this.pageNumber).catch(fail)
      })
    },{signal,passive:false})
    visit(['pointerdown','pointermove','pointerup','pointercancel'],validationSlice(now),name=>{
      this.overlay.addEventListener(name,ev=>this.draw(ev as PointerEvent),{signal})
    })
  }
  get pending(){return this.rendering||!!this.clear}
  get frame(){
    const z=this.camera.zoom*this.ratio
    return {x:this.camera.x*this.ratio,y:this.camera.y*this.ratio,width:this.size.width*z,height:this.size.height*z}
  }
  get page(){return this.pageNumber}
  private draw(e:PointerEvent){
    if(e.type==='pointercancel'){this.line=[];return}
    if(e.type==='pointerdown'){
      if(e.isTrusted)this.overlay.setPointerCapture(e.pointerId)
      this.line=[]
    }else if(!this.line.length)return
    if(this.line.length>=this.v['runtime.limits.maxPointsPerStroke'])throw Error('PDF stroke limit')
    const box=this.frame,a={x:e.offsetX*this.ratio,y:e.offsetY*this.ratio}
    this.line[this.line.length]=local(a,box)
    const mark:Mark={points:this.line,marker:this.marker,width:(this.marker?this.v['tools.ink.markerWidth']:this.v['tools.ink.width'])*this.ratio/box.width}
    this.paint({...mark,points:this.line.slice(-TWO)})
    if(e.type==='pointerup'){
      this.pdf.annotate(this.pageNumber,mark);this.save?.(this.pageNumber,mark);this.commits++;this.line=[]
    }
  }
  paint(mark:Mark){
    const box=this.frame,c=this.overlay.getContext('2d')!
    c.beginPath();c.strokeStyle=mark.marker?'gold':'midnightblue';c.globalAlpha=mark.marker?HALF:ONE
    c.lineWidth=mark.width*box.width;c.lineCap='round';c.lineJoin='round'
    visit(mark.points,validationSlice(this.now),p=>{const q=point(p,box);c.lineTo(q.x,q.y)})
    c.stroke()
  }
  zoom(scale:number){
    const p={x:this.screen.width*HALF,y:this.screen.height*HALF}
    this.camera.set(scale*Math.min(this.screen.width/this.size.width,this.screen.height/this.size.height),p,false)
    this.camera.x=p.x-this.size.width*this.camera.zoom*HALF
    this.camera.y=p.y-this.size.height*this.camera.zoom*HALF
  }
  tick(time:number){this.camera.step(time)}
  async show(n:number){
    const ticket=++this.sequence
    this.rendering=true
    try{
      const page=await this.pdf.source.getPage(n)
      if(ticket!==this.sequence)return
      const {width,height}=page.getViewport({scale:ONE})
      const reset=!this.shown||width!==this.size.width||height!==this.size.height
      this.size={width,height};this.pageNumber=n
      if(reset)this.zoom(ONE)
      const frame=this.frame,clip={x:-frame.x,y:-frame.y,width:this.paper.width,height:this.paper.height}
      const ready:{single?:Tile;back?:HTMLCanvasElement}={}
      const ok=await this.pdf.render(n,this.camera.zoom*this.ratio,clip,(t,viewport)=>{
        if(ticket!==this.sequence)return
        if(t.width===Math.ceil(viewport.width)&&t.height===Math.ceil(viewport.height)){
          ready.single=t
          return
        }
        if(!ready.back){
          const layer=this.staging??=this.paper.ownerDocument.createElement('canvas')
          if(layer.width!==clip.width||layer.height!==clip.height){
            layer.width=clip.width;layer.height=clip.height
          }else layer.getContext('2d',{willReadFrequently:true})!.clearRect(ZERO,ZERO,clip.width,clip.height)
          ready.back=layer
        }
        ready.back.getContext('2d',{willReadFrequently:true})!.drawImage(t.bitmap,frame.x+t.x,frame.y+t.y)
      })
      if(ticket!==this.sequence||!ok)return
      this.shown++
      const p=this.paper.getContext('2d')!
      p.globalCompositeOperation='copy'
      if(ready.single)p.drawImage(ready.single.bitmap,frame.x,frame.y)
      else if(ready.back)p.drawImage(ready.back,ZERO,ZERO)
      else p.clearRect(ZERO,ZERO,clip.width,clip.height)
      this.overlay.getContext('2d')!.clearRect(ZERO,ZERO,clip.width,clip.height)
      visit(this.pdf.marks.get(n)??[],validationSlice(this.now),mark=>this.paint(mark))
      this.positionChanged?.()
      this.label.textContent=n+' / '+this.pdf.source.numPages
    }finally{if(ticket===this.sequence)this.rendering=false}
  }
  async close(){
    this.sequence++;this.clear?.();this.stop.abort();this.root.remove()
    if(this.staging)this.staging.width=ZERO
    this.paper.width=ZERO;this.overlay.width=ZERO;await this.pdf.close()
  }
}
