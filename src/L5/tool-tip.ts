import {ZERO,ONE,TIP_MIN_PX,NIB_TIP_RATIO,MARKER_TIP_RATIO,MARKER_TIP_DEG} from '../L1/generated/registry.js'
import type {Tools} from './controls.js'
import type {Camera} from '../L3/camera.js'

// A screen-space overlay, never composited into a saved page. Keep the
// centre at the contact and the inner diameter in document coordinates.
export class ToolTip {
  private readonly ring:HTMLElement
  private x:number=ZERO
  private y:number=ZERO
  private width:number=ZERO
  private tool=''
  private color=''
  private twist:number=ZERO
  private changed=false
  constructor(private readonly target:HTMLElement,private readonly tools:Tools,private readonly cam:Camera,signal:AbortSignal){
    const ring=this.ring=target.ownerDocument.createElement('span')
    ring.className='tool-tip';ring.hidden=true;ring.ariaHidden='true'
    target.append(ring)
    target.addEventListener('pointerleave',e=>{if(!target.hasPointerCapture(e.pointerId))this.hide()},{signal})
    target.ownerDocument.defaultView?.addEventListener('blur',()=>this.hide(),{signal})
  }
  hide(){
    this.changed=false
    if(this.ring.hidden)return
    this.ring.hidden=true
    this.target.classList.remove('tracking-tip')
  }
  track(e:PointerEvent){
    this.x=e.clientX;this.y=e.clientY;this.twist=e.twist||ZERO;this.changed=true
  }
  present(){
    const ring=this.ring
    if(!this.changed&&ring.hidden)return
    if(this.tools.route){this.hide();return}
    const tool=this.tools.selected,color=tool==='erase'?'var(--ink)':this.tools.color
    const width=Math.max(TIP_MIN_PX,this.tools.documentSize*this.cam.zoom)
    const same=this.tool===tool&&this.width===width&&this.color===color
    if(!this.changed&&same)return
    this.changed=false
    if(ring.hidden){
      this.target.classList.add('tracking-tip')
      ring.hidden=false
    }
    if(!same){
      this.width=width;this.tool=tool;this.color=color
      const ratio=tool==='marker'?MARKER_TIP_RATIO:tool==='fountain'?NIB_TIP_RATIO:ONE
      ring.dataset.tip=tool
      ring.style.color=color
      ring.style.width=String(width)+'px'
      ring.style.height=String(Math.max(TIP_MIN_PX,width*ratio))+'px'
    }
    const angle=tool==='marker'?MARKER_TIP_DEG+this.twist:tool==='fountain'?this.tools.nibAngle+this.twist:ZERO
    ring.style.transform='translate3d('+this.x+'px,'+this.y+'px,0) translate(-50%,-50%) rotate('+angle+'deg)'
  }
}
