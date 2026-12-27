import {ZERO,ONE,HALF,INK_CHUNK,type Values} from '../L1/generated/registry.js'
import {Bound,type Clock} from '../L1/bounds.js'
import {point,type Stroke} from '../L3/ink.js'
import {paint} from '../L3/paint.js'
import type {Box} from '../L3/rtree.js'
import type {Surface} from './surfaces.js'

// All regions below are integer backing pixels. Never read pixels back to JS.
export function copyInk(src:Surface,dest:Surface,b:Box,x:number=ZERO,y:number=ZERO){
  const left=Math.max(ZERO,b.left),top=Math.max(ZERO,b.top)
  const w=Math.min(dest.el.width,b.right)-left,h=Math.min(dest.el.height,b.bottom)-top
  if(w<=ZERO||h<=ZERO)return
  const c=dest.c
  c.save();c.resetTransform()
  c.drawImage(src.el,left-x,top-y,w,h,left,top,w,h)
  c.restore()
}

// Leave the free space ahead of a moving stroke. Keep a nib margin for
// reversals and center a stationary axis. All arguments are backing pixels.
export function brushOrigin(lo:number,hi:number,size:number,delta:number,margin:number){
  const spare=size-(hi-lo)
  const slack=Math.min(Math.ceil(margin),Math.floor(spare*HALF))
  if(Math.abs(delta)<=margin)return Math.floor((lo+hi-size)*HALF)
  return delta>ZERO?lo-slack:hi-size+slack
}

// An in-flight run consists only of settled segments. It has no predictions,
// no document revision, and no ownership of retained ink until pointerup.
export class BrushRun {
  private x:number=ZERO
  private y:number=ZERO
  private bounds:Box|undefined
  constructor(readonly tile:Surface,private readonly sx:number,private readonly sy:number){
    const {el}=tile
    el.style.opacity=String(ZERO)
    el.style.width=sx*el.width+'px'
    el.style.height=sy*el.height+'px'
  }
  copy(dest:Surface){
    if(this.bounds)copyInk(this.tile,dest,this.bounds,this.x,this.y)
  }
  clear(hide=true){
    const b=this.bounds
    if(!b)return
    const {c,el}=this.tile
    c.resetTransform()
    c.clearRect(b.left-this.x,b.top-this.y,b.right-b.left,b.bottom-b.top)
    if(hide)el.style.opacity=String(ZERO)
    this.bounds=undefined
  }
  // A discontinuity or a long batch goes directly to the sheet, after any
  // preceding segment has been drained. No resampling or clipping at joins.
  append(sheet:Surface,s:Stroke,first:number,end:number,pad:number,v:Values,now:Clock){
    const {el,c,ratio:r}=this.tile
    let i=first,left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity
    const g=new Bound(INK_CHUNK+ONE,now()+v['runtime.limits.hotSliceMs'],now)
    const stop=end+ONE
    for(;i<stop&&g.take();i++){
      const p=point(s,i)
      left=Math.min(left,p.x);right=Math.max(right,p.x)
      top=Math.min(top,p.y);bottom=Math.max(bottom,p.y)
    }
    left=Math.floor((left-pad)*r);top=Math.floor((top-pad)*r)
    right=Math.ceil((right+pad)*r);bottom=Math.ceil((bottom+pad)*r)
    const wide=i<=end||right-left>el.width||bottom-top>el.height
    let spilled=false
    if(this.bounds&&(wide||left<this.x||right>this.x+el.width||top<this.y||bottom>this.y+el.height)){
      this.copy(sheet);this.clear(wide);spilled=true
    }
    if(wide){
      paint(sheet.c,s,[],v,now,first,end+ONE)
      return true
    }
    const b=this.bounds
    if(!b){
      const a=point(s,first),b=point(s,end)
      this.x=brushOrigin(left,right,el.width,(b.x-a.x)*r,pad*r)
      this.y=brushOrigin(top,bottom,el.height,(b.y-a.y)*r,pad*r)
      el.style.transform='translate3d('+this.x*this.sx+'px,'+this.y*this.sy+'px,0)'
      if(!spilled)el.style.opacity=String(ONE)
      c.setTransform(r,ZERO,ZERO,r,-this.x,-this.y)
      this.bounds={left,top,right,bottom}
    }else{
      b.left=Math.min(left,b.left);b.right=Math.max(right,b.right)
      b.top=Math.min(top,b.top);b.bottom=Math.max(bottom,b.bottom)
    }
    paint(c,s,[],v,now,first,end+ONE)
    return spilled
  }
}
