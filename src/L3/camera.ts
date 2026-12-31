import {ZERO,ONE,PCT,MS,HALF,TWO,type Values,PIXEL_EPSILON} from '../L1/generated/registry.js'
import type {Point} from './ink.js'
export class Camera {
  x:number=ZERO
  y:number=ZERO
  zoom:number=ONE
  private goal:number=ONE
  private vx:number=ZERO
  private vy:number=ZERO
  private pivot:Point={x:ZERO,y:ZERO}
  private last:number=ZERO
  constructor(private readonly v:Values){}
  doc(p:Point){return {x:(p.x-this.x)/this.zoom,y:(p.y-this.y)/this.zoom}}
  private scale(n:number,p:Point){
    const ratio=n/this.zoom
    this.x=p.x-(p.x-this.x)*ratio;this.y=p.y-(p.y-this.y)*ratio
    this.zoom=n
  }
  private clamp(n:number){return Math.max(this.v['input.gestures.zoomMinPct']/PCT,Math.min(n,this.v['input.gestures.zoomMaxPct']/PCT))}
  set(n:number,p:Point,ease=true){
    this.goal=this.clamp(n);this.pivot=p
    if(!ease||this.v['ui.motion.reducedMotion']==='reduce')this.scale(this.goal,p)
  }
  pan(dx:number,dy:number){
    this.x+=dx*this.v['input.gestures.panSensitivity'];this.y+=dy*this.v['input.gestures.panSensitivity']
  }
  pinch(a:Point,b:Point,from:Point,to:Point){
    const gap=Math.hypot(a.x-b.x,a.y-b.y)
    if(gap<this.v['input.gestures.pinchSlopPx'])return
    const p={x:(from.x+to.x)*HALF,y:(from.y+to.y)*HALF}
    this.pan(p.x-(a.x+b.x)*HALF,p.y-(a.y+b.y)*HALF)
    this.set(this.zoom*(Math.hypot(from.x-to.x,from.y-to.y)/gap)**this.v['input.gestures.pinchSensitivity'],p,false)
  }
  wheel(dx:number,dy:number,ctrl:boolean,p:Point){
    const factor=this.v['input.gestures.scrollSpeedMultiplier']
    if(ctrl)this.set(this.goal*Math.exp(-dy*this.v['input.gestures.wheelSensitivity']*factor),p)
    else this.pan(-dx*factor,-dy*factor)
  }
  fling(vx:number,vy:number){
    this.vx=this.v['input.gestures.inertia']?vx:ZERO;this.vy=this.v['input.gestures.inertia']?vy:ZERO
  }
  resume(now:number){this.last=now}
  step(now:number){
    const elapsed=Math.max(ZERO,now-this.last);this.last=now
    const d=Math.max(ONE,this.v['ui.motion.durationMs']*this.v['ui.motion.durationMultiplier'])
    const dt=Math.min(elapsed,d)
    let changed=false
    if(this.goal!==this.zoom){
      const ratio=dt/d,mode=this.v['input.gestures.zoomEasing']
      const alpha=mode==='ease-out'?ONE-(ONE-ratio)**TWO:mode==='linear'?ratio:ONE
      const next=this.zoom+(this.goal-this.zoom)*alpha
      this.scale(Math.abs(this.goal-next)<PIXEL_EPSILON?this.goal:next,this.pivot)
      changed=true
    }
    if(Math.hypot(this.vx,this.vy)>this.v['input.gestures.stopVelocity']){
      this.pan(this.vx*dt/MS,this.vy*dt/MS)
      const decay=this.v['input.gestures.deceleration']
      const factor=this.v['input.gestures.inertiaCurve']==='exponential'?Math.exp(-decay*dt):Math.max(ZERO,ONE-decay*dt)
      this.vx*=factor;this.vy*=factor;changed=true
    }
    return changed
  }
}
