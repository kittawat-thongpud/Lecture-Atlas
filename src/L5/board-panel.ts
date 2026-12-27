import {type Values,ONE,ZERO,HALF} from '../L1/generated/registry.js'
import {type Clock,validationSlice,visit} from '../L1/bounds.js'
import {studyPoster,studyId} from './study.js'
import {Camera} from '../L3/camera.js'
import type {Card,Kind} from '../L1/package.js'
import type {SessionPort} from '../L2/document.js'
import {BoardModule} from '../L4/board/board.js'
import type {Surfaces} from './surfaces.js'
export class BoardPanel {
  readonly root:HTMLElement
  private stage:HTMLElement
  private readonly cam:Camera
  private bindings=new Map<string,HTMLElement>()
  private parked=new Map<string,{el:HTMLElement;poster?:string|undefined}>()
  private changed=true
  private controller=new AbortController()
  private direct:string|undefined
  private editing=false
  private wires:HTMLCanvasElement
  private centers=new Map<string,Card>()
  private last=''
  readonly graph:BoardModule
  peakDOM:number=ZERO
  constructor(private readonly doc:Document,readonly width:number,readonly height:number,v:Values,
    private readonly now:Clock,private readonly media:Surfaces,private readonly nav:SessionPort){
    this.cam=new Camera(v)
    this.root=doc.createElement('section');this.root.className='lb-viewport'
    this.stage=doc.createElement('div');this.stage.className='lb-stage'
    this.wires=doc.createElement('canvas')
    this.wires.width=width;this.wires.height=height
    this.wires.style.position='absolute'
    this.root.append(this.wires,this.stage)
    this.graph=new BoardModule(v,now,{assign:name=>{this.direct=name;media.focus(name??null)}})
    const signal=this.controller.signal
    this.root.addEventListener('wheel',e=>{
      if(this.editing)return
      e.preventDefault();this.cam.wheel(e.deltaX,e.deltaY,e.ctrlKey,{x:e.clientX,y:e.clientY})
      this.changed=true
    },{signal,passive:false})
  }
  get count(){return this.bindings.size}
  private restore(){
    const {camera}=this.graph.state
    this.cam.set(camera.scale,{x:ZERO,y:ZERO},false)
    this.cam.x=camera.x;this.cam.y=camera.y
    this.editing=false;this.changed=true;this.last=''
    this.stage.replaceChildren();this.bindings.clear();this.parked.clear();this.centers.clear()
    visit(this.graph.graph.cards,validationSlice(this.now),c=>this.centers.set(c.id,c))
    this.tick(this.now())
  }
  enter(id:string){this.graph.enter(id);this.restore()}
  edit(id:string,asset?:string){this.graph.select(id);this.graph.edit(asset);this.editing=true}
  back(){if(this.graph.back())this.restore()}
  private card(c:Card){
    const parked=this.parked.get(c.id)
    this.parked.delete(c.id)
    if(parked&&parked.poster===this.graph.still(c.target)?.token)return parked.el
    const b=this.doc.createElement('button')
    b.className='lb-card';b.textContent=c.kind+' · '+c.id
    Object.assign(b.style,{width:c.width+'px',height:c.height+'px',left:c.x+'px',top:c.y+'px'})
    const poster=this.graph.still(c.target)
    if(c.kind==='html'&&c.target===studyId)b.replaceChildren(studyPoster(this.doc))
    else if(poster){
      const img=this.doc.createElement('img')
      img.alt='';img.src=poster.token;b.append(img)
    }
    if(c.kind==='gif'){
      const el=this.media.plane(c.target)
      if(el){
        Object.assign(el.style,{width:'100%',height:'100%',position:'static'})
        b.append(el)
      }
    }else b.onclick=()=>{void this.nav.open(c.kind as Kind,c.target)}
    return b
  }
  tick(time:number){
    if(this.editing||(!this.cam.step(time)&&!this.changed))return
    this.changed=false
    const {x,y,zoom}=this.cam
    this.graph.camera(x,y,zoom)
    const box={x:-x/zoom,y:-y/zoom,width:this.width/zoom,height:this.height/zoom}
    const cards=this.graph.visible(box),visible=new Set<string>()
    let identity='',direct=false
    visit(cards,validationSlice(this.now),c=>{
      identity+=c.id+'/'
      visible.add(c.id)
      if(!this.bindings.has(c.id)){
        const el=this.card(c);this.stage.append(el);this.bindings.set(c.id,el)
      }
      if(c.kind==='gif'&&c.target===this.direct)direct=true
    })
    this.media.focus(direct?this.direct:null)
    visit(Array.from(this.bindings),validationSlice(this.now),([id,el])=>{
      if(!visible.has(id)){
        const card=this.centers.get(id)!
        if(card.kind!=='gif'&&this.parked.size<this.graph.v['documents.board.maxVisibleCards']){
          this.parked.set(id,{el,poster:el.querySelector('img')?.getAttribute('src')??undefined})
        }
        this.bindings.delete(id);el.remove()
      }
    })
    this.peakDOM=Math.max(this.peakDOM,this.bindings.size)
    this.stage.style.transform='translate3d('+x+'px,'+y+'px,0) scale('+zoom+')'
    if(identity!==this.last){
      this.last=identity
      const ctx=this.wires.getContext('2d')!
      ctx.resetTransform();ctx.clearRect(ZERO,ZERO,this.width,this.height)
      ctx.setTransform(zoom,ZERO,ZERO,zoom,x,y);ctx.beginPath()
      visit(this.graph.graph.links,validationSlice(this.now),edge=>{
        const a=this.centers.get(edge[ZERO]!)!,b=this.centers.get(edge[ONE]!)!
        if(visible.has(a.id)||visible.has(b.id)){
          ctx.moveTo(a.x+a.width*HALF,a.y+a.height*HALF);ctx.lineTo(b.x+b.width*HALF,b.y+b.height*HALF)
        }
      })
      ctx.strokeStyle='slategray';ctx.stroke()
      this.wires.style.transformOrigin='0 0'
      this.base={x,y,zoom}
    }
    const ratio=zoom/this.base.zoom
    this.wires.style.transform='translate3d('+(x-this.base.x*ratio)+'px,'+(y-this.base.y*ratio)+'px,0) scale('+ratio+')'
  }
  private base={x:ZERO as number,y:ZERO as number,zoom:ONE as number}
  close(){
    this.controller.abort();this.graph.close();this.bindings.clear();this.parked.clear();this.centers.clear()
    this.wires.width=ZERO;this.root.remove()
  }
}
