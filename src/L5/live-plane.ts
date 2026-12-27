import {point,type Stroke,type Point} from '../L3/ink.js'
import {paint} from '../L3/paint.js'
import {Bound,type Clock} from '../L1/bounds.js'
import {ZERO,ONE,HALF,SEGMENT_RUN,type Values} from '../L1/generated/registry.js'
import type {Box} from '../L3/rtree.js'
import {BrushRun,brushOrigin,copyInk} from './brush-run.js'
import type {Surface,Sheet} from './surfaces.js'

// One scratch window for a short stroke, at the exact pixel pitch of the full
// plane. Once a stroke escapes the window it stays on the full plane until up.
export class LivePlane {
  private active:Surface|undefined
  private x:number=ZERO
  private y:number=ZERO
  private last:Box|undefined
  private readonly sx:number
  private readonly sy:number
  private readonly run:BrushRun|undefined
  private onSheet=false
  constructor(private readonly full:Surface,private readonly small:Surface|undefined,sheet:Sheet,run?:Surface){
    this.sx=sheet.width/full.el.width
    this.sy=sheet.height/full.el.height
    full.el.style.opacity=String(ZERO)
    if(small){
      const style=small.el.style
      style.opacity=String(ZERO)
      style.width=this.sx*small.el.width+'px'
      style.height=this.sy*small.el.height+'px'
      if(run){
        this.run=new BrushRun(run,this.sx,this.sy)
        full.el.after(run.el,small.el)
      }else full.el.before(small.el)
    }
  }
  get ratio(){return this.full.ratio}
  private origin(a:number,b:number,size:number,limit:number){
    return Math.max(ZERO,Math.min(limit-size,Math.round(((a+b)*this.ratio-size)*HALF)))
  }
  private erase(){
    if(!this.last||!this.active)return
    if(this.painted&&!this.onSheet){this.last=undefined;return}
    const {c,ratio}=this.active,b=this.last
    const l=Math.floor(b.left*ratio),t=Math.floor(b.top*ratio)
    c.save();c.resetTransform()
    c.clearRect(l-this.x,t-this.y,Math.ceil(b.right*ratio)-l,Math.ceil(b.bottom*ratio)-t)
    c.restore();this.last=undefined
  }
  private painted:number=ZERO
  private tip:Box|undefined
  private tailX:number=ZERO
  private tailY:number=ZERO
  private eraseTip(){
    const box=this.tip,c=this.small?.c
    if(!box||!c)return
    c.resetTransform()
    c.clearRect(box.left-this.tailX,box.top-this.tailY,box.right-box.left,box.bottom-box.top)
    this.tip=undefined
  }
  private retireTail(){
    if(this.painted&&this.small){
      this.eraseTip()
      this.run?.clear()
      this.small.el.style.opacity=String(ZERO)
      this.painted=ZERO
    }
  }
  // Long brush mode uses the existing scratch plane for the changing tip only.
  // All previous samples beyond the taper are independent of the next sample.
  taper(box:Box,s:Stroke,from:number,pad:number,v:Values,now:Clock,prediction?:Point){
    // Submit complete segment runs to the large surface. Between boundaries
    // only the small window updates, still displaying every incoming sample.
    if(from<this.painted)return false
    const start=this.painted?Math.max(this.painted,Math.floor(from/SEGMENT_RUN)*SEGMENT_RUN):from
    if(this.window(box,s,start,pad,v,now,prediction))return true
    // A fast sweep can span more than one window. Settle up to the taper.
    return start!==from&&this.window(box,s,from,pad,v,now,prediction)
  }
  private window(box:Box,s:Stroke,from:number,pad:number,v:Values,now:Clock,prediction?:Point){
    const tail=this.small,r=this.ratio
    if(!tail)return false
    let left=prediction?.x??Infinity,right=prediction?.x??-Infinity
    let topY=prediction?.y??Infinity,bottom=prediction?.y??-Infinity,i=from
    const steps=new Bound(v['runtime.limits.maxPointsPerStroke'],now()+v['runtime.limits.hotSliceMs'],now)
    for(;i<s.count&&steps.take();i++){
      const p=point(s,i)
      left=Math.min(left,p.x);right=Math.max(right,p.x)
      topY=Math.min(topY,p.y);bottom=Math.max(bottom,p.y)
    }
    const x=Math.floor((left-pad)*r),y=Math.floor((topY-pad)*r)
    const endX=Math.ceil((right+pad)*r),endY=Math.ceil((bottom+pad)*r)
    const {c,el}=tail
    if(i!==s.count||endX-x>el.width||endY-y>el.height)return false
    if(!this.painted){
      this.clear();this.active=this.full
    }
    this.last=box
    if(from>this.painted){
      const wrote=this.run?.append(this.full,s,this.painted,from,pad,v,now)
      if(!this.run)paint(this.full.c,s,[],v,now,this.painted,from+ONE)
      if(!this.onSheet&&(!this.run||wrote)){
        this.full.el.style.opacity=String(ONE);this.onSheet=true
      }
    }
    // Keep the compositor transform stable until the tip leaves this window.
    // Only erase the previous tip (including any speculative extension).
    this.eraseTip()
    if(!this.painted||x<this.tailX||endX>this.tailX+el.width||y<this.tailY||endY>this.tailY+el.height){
      const a=point(s,from),b=point(s,s.count-ONE)
      this.tailX=brushOrigin(x,endX,el.width,(b.x-a.x)*r,pad*r)
      this.tailY=brushOrigin(y,endY,el.height,(b.y-a.y)*r,pad*r)
      el.style.transform='translate3d('+this.tailX*this.sx+'px,'+this.tailY*this.sy+'px,0)'
    }
    if(!this.painted)el.style.opacity=String(ONE)
    this.painted=from
    this.tip={left:x,top:y,right:endX,bottom:endY}
    c.setTransform(r,ZERO,ZERO,r,-this.tailX,-this.tailY)
    paint(c,s,[],v,now,from)
    if(prediction){
      const last=point(s,s.count-ONE)
      c.beginPath();c.moveTo(last.x,last.y);c.lineTo(prediction.x,prediction.y);c.stroke()
    }
    return true
  }
  // The full layer contains only settled samples. The scratch layer, including
  // predictions, never reaches retained ink, the undo stack or the journal.
  copyPrefix(dest:Surface){
    const b=this.last,r=this.ratio
    if(!this.painted||!b||r!==dest.ratio||this.active!==this.full)return ZERO
    if(this.onSheet)copyInk(this.full,dest,{
      left:Math.floor(b.left*r),top:Math.floor(b.top*r),
      right:Math.ceil(b.right*r),bottom:Math.ceil(b.bottom*r)
    })
    this.run?.copy(dest)
    return this.painted
  }
  clear(){
    this.erase()
    this.retireTail()
    this.onSheet=false
    if(this.active)this.active.el.style.opacity=String(ZERO)
    this.active=undefined;this.x=this.y=ZERO
  }
  begin(box:Box,prefix:number){
    if(this.painted)this.clear()
    const small=this.small,r=this.ratio
    if(!this.active&&small){
      this.x=this.origin(box.left,box.right,small.el.width,this.full.el.width)
      this.y=this.origin(box.top,box.bottom,small.el.height,this.full.el.height)
    }
    const fits=small&&this.active!==this.full&&
      (this.x===ZERO||box.left*r>=this.x)&&(this.y===ZERO||box.top*r>=this.y)&&
      Math.min(this.full.el.width,box.right*r)<=this.x+small.el.width&&
      Math.min(this.full.el.height,box.bottom*r)<=this.y+small.el.height
    const next=fits?small:this.full
    if(this.active!==next){
      if(this.active)this.clear()
      prefix=ZERO
      if(fits){
        next.c.setTransform(r,ZERO,ZERO,r,-this.x,-this.y)
        next.el.style.transform='translate3d('+this.x*this.sx+'px,'+this.y*this.sy+'px,0)'
      }else this.x=this.y=ZERO
      this.active=next;next.el.style.opacity=String(ONE)
    }else if(!prefix)this.erase()
    this.last=box
    return {c:next.c,prefix}
  }
}
