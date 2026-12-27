import {ONE,TWO,ZERO,RGBA,type Values} from '../L1/generated/registry.js'
import {limits} from '../L1/generated/extensions.js'
import {type Clock,validationSlice} from '../L1/bounds.js'
import type {Tools,ToolRoute} from './controls.js'
import type {ExtensionSettings} from '../L1/config.js'

// Screen-space overlay. No operation in this kernel can reach a document writer.
export class LaserPath implements ToolRoute {
  private readonly el:HTMLCanvasElement
  private readonly ctx:CanvasRenderingContext2D
  private readonly xy:Float32Array
  private pos:number=ZERO
  private count:number=ZERO
  private dirty=false
  private disposed=false
  private fade:Animation|undefined
  private readonly window:Window
  constructor(root:HTMLElement,private readonly v:Values,private readonly tools:Tools,
    private readonly cfg:ExtensionSettings,private readonly countLimit:number,private readonly now:Clock,
    private readonly changed:(active:boolean)=>void){
    this.window=root.ownerDocument.defaultView!
    this.el=root.ownerDocument.createElement('canvas')
    this.el.className='presentation-laser'
    this.el.setAttribute('aria-hidden','true')
    this.ctx=this.el.getContext('2d')!
    if(countLimit<ONE||countLimit>limits.maxOverlayPrimitives)throw Error('Path bounds')
    this.xy=new Float32Array(countLimit*TWO)
    this.resize()
    this.window.addEventListener('resize',this.resize)
    root.append(this.el)
  }
  private readonly resize=()=>{
    this.cancel()
    const host=this.window,w=Math.max(ONE,host.innerWidth),h=Math.max(ONE,host.innerHeight)
    const scale=Math.min(host.devicePixelRatio,this.v['render.pipeline.dprCeiling'],
      Math.sqrt(limits.maxMemoryBytes/(w*h*RGBA)))
    this.el.width=Math.max(ONE,Math.floor(w*scale));this.el.height=Math.max(ONE,Math.floor(h*scale))
    this.ctx.setTransform(scale,ZERO,ZERO,scale,ZERO,ZERO)
  }
  toggle(){
    if(this.disposed)return
    if(this.tools.route===this){this.deselect();return}
    this.tools.route?.deselect()
    this.tools.route=this
    this.changed(true)
  }
  deselect(){
    this.cancel()
    if(this.tools.route===this){this.tools.route=undefined;this.changed(false)}
  }
  cancel(){
    this.fade?.cancel();this.fade=undefined
    this.pos=this.count=ZERO;this.dirty=false
    this.ctx.clearRect(ZERO,ZERO,this.window.innerWidth,this.window.innerHeight)
  }
  begin(e:PointerEvent){
    if(this.disposed)return
    this.cancel()
    this.ctx.strokeStyle=String(this.cfg.active.details.get('color')!.effective)
    this.ctx.fillStyle=this.ctx.strokeStyle
    this.ctx.lineWidth=this.v['tools.ink.width']
    this.ctx.lineCap=this.ctx.lineJoin='round'
    this.move(e)
  }
  move(e:PointerEvent){
    if(this.disposed||this.tools.route!==this)return
    this.xy[this.pos*TWO]=e.clientX;this.xy[this.pos*TWO+ONE]=e.clientY
    this.pos=(this.pos+ONE)%this.countLimit
    this.count=Math.min(this.countLimit,this.count+ONE)
    this.dirty=true
  }
  present(){
    if(!this.dirty||this.disposed)return
    const c=this.ctx
    c.clearRect(ZERO,ZERO,this.window.innerWidth,this.window.innerHeight)
    const g=validationSlice(this.now)
    let i=(this.pos+this.countLimit-this.count)%this.countLimit
    c.beginPath()
    c.moveTo(this.xy[i*TWO]!,this.xy[i*TWO+ONE]!)
    for(let k:number=ONE;k<this.count&&g.take();k++){
      i=(i+ONE)%this.countLimit
      c.lineTo(this.xy[i*TWO]!,this.xy[i*TWO+ONE]!)
    }
    c.stroke()
    c.beginPath()
    c.arc(this.xy[i*TWO]!,this.xy[i*TWO+ONE]!,c.lineWidth*TWO,ZERO,TWO*Math.PI)
    c.fill();this.dirty=false
  }
  finish(e:PointerEvent){
    if(this.disposed||this.tools.route!==this)return
    this.move(e);this.present()
    if(!this.v['ui.motion.enabled']||this.v['ui.motion.reducedMotion']==='reduce'){this.cancel();return}
    const duration=Number(this.cfg.active.details.get('trailLifetimeMs')!.effective)
    const fade=this.el.animate([{opacity:ONE},{opacity:ZERO}],{duration,fill:'forwards',easing:'ease-out'})
    this.fade=fade
    fade.onfinish=()=>{if(this.fade===fade)this.cancel()}
  }
  close(){
    if(this.disposed)return
    this.deselect();this.disposed=true
    this.window.removeEventListener('resize',this.resize)
    this.el.remove();this.el.width=this.el.height=ZERO
  }
}
