import {ONE,ZERO,TWO,type Values} from '../L1/generated/registry.js'
import type {ExtensionSettings} from '../L1/config.js'
import type {Point} from '../L3/ink.js'
import type {Camera} from '../L3/camera.js'
import type {ToolRoute,Tools} from './controls.js'
import {Covers,type Mask,style} from './covers.js'

export class MaskTool implements ToolRoute {
  private origin:Point|undefined
  private last:Point|undefined
  private readonly preview:HTMLElement
  private disposed=false
  constructor(private readonly covers:Covers,private readonly cam:Camera,private readonly tools:Tools,
    private readonly cfg:ExtensionSettings,private readonly v:Values,private readonly changed:(active:boolean)=>void){
    this.preview=covers.paper.ownerDocument.createElement('span')
    this.preview.hidden=true
    covers.paper.append(this.preview)
  }
  toggle(){
    if(this.disposed)return
    if(this.tools.route===this){this.deselect();return}
    this.tools.route?.deselect();this.tools.route=this;this.changed(true)
  }
  deselect(){
    this.cancel();this.covers.reset()
    if(this.tools.route===this){this.tools.route=undefined;this.changed(false)}
  }
  private point(e:PointerEvent){
    const p=this.cam.doc({x:e.clientX,y:e.clientY}),s=this.covers.size
    return {x:Math.max(ZERO,Math.min(s.width,p.x)),y:Math.max(ZERO,Math.min(s.height,p.y))}
  }
  private mask(b:Point):Mask{
    const {x,y}=this.origin!,settings=this.cfg.active.details
    const dx=b.x-x,dy=settings.get('straightTape')!.effective?ZERO:b.y-y
    return {x,y,angle:Math.atan2(dy,dx),length:Math.hypot(dx,dy),height:Math.min(this.covers.size.height,this.v['tools.ink.markerWidth']*TWO),
      color:String(settings.get('color')!.effective),pattern:String(settings.get('pattern')!.effective)}
  }
  begin(e:PointerEvent){
    if(this.disposed)return
    this.origin=this.point(e)
    style(this.preview,{...this.mask(this.origin),length:ONE,pattern:'solid'})
  }
  move(e:PointerEvent){if(this.origin)this.last=this.point(e)}
  present(){
    if(!this.origin||!this.last)return
    const m=this.mask(this.last)
    this.preview.style.transform='translate3d('+m.x+'px,'+(m.y-m.height/TWO)+'px,0) rotate('+m.angle+'rad) scaleX('+m.length+')'
    this.preview.hidden=false;this.last=undefined
  }
  finish(e:PointerEvent){
    if(!this.origin)return
    const start=this.origin,b=this.point(e),m=this.mask(b)
    this.cancel()
    if(Math.hypot(b.x-start.x,b.y-start.y)*this.cam.zoom<=this.v['input.gestures.dragSlopPx'])this.covers.toggle(start)
    else if(m.length>ZERO)this.covers.commit(m)
  }
  cancel(){this.origin=undefined;this.last=undefined;this.preview.hidden=true}
  close(){this.deselect();this.disposed=true;this.preview.remove()}
}
