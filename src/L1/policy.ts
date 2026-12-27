import {type Values,ZERO,ONE,TWO,MS,HALF} from './generated/registry.js'
export type PolicyState='normal'|'soft'|'hard'|'recover'
export interface Sample {
  now:number
  durationMs:number
  down:boolean
  active:boolean
  frameSource:'present'|'callbackProxy'
  outstanding:boolean
  mainCpuMs:number|null
  proxyMs:number
  gpuMs:number|null
  callbackIntervalMs:number
  presentIntervalMs:number|null
  missedSlots:number|null
  onTimeUnfinished:boolean
  activeLeaseCount:number
  nativeFps:number
}
export function budget(v:Values,hz:number){
  if(!Number.isFinite(hz)||hz<=ZERO)throw Error('Refresh rate')
  const T=MS/hz,B=Math.max(ZERO,Math.min(v['runtime.limits.maxFrameBudgetMs'],T-v['runtime.limits.compositorReserveMs']))
  const H=Math.min(B,v['runtime.limits.hotSliceMs']),W=Math.min(Math.max(ZERO,B-H),v['runtime.limits.warmSliceMs'])
  if(B===ZERO)throw Error('Degraded clock')
  return {T,B,H,W}
}
export class Adaptive {
  private pressure:number=ZERO
  private good:number=ZERO
  private state:PolicyState='normal'
  private pen=false
  private hold=false
  private resume:number=ZERO
  private frame:number=ZERO
  private readonly b
  constructor(private readonly v:Values,private readonly hz:number,private readonly epoch:number){
    this.b=budget(v,hz)
  }
  observe(s:Sample){
    const v=this.v,{T,B}=this.b
    if(s.activeLeaseCount>v['render.media.maxConcurrentAnimatedGifsInViewport']||
       !Number.isSafeInteger(s.activeLeaseCount)||s.activeLeaseCount<ZERO||s.durationMs<ZERO)throw Error('Invalid sample')
    const tolerance=v['render.pipeline.clockToleranceMs']
    const callbackLate=s.callbackIntervalMs>T+tolerance
    const gap=s.frameSource==='present'?s.presentIntervalMs:null
    const miss=s.active&&s.outstanding&&s.frameSource==='present'&&(s.missedSlots!==null?s.missedSlots>ZERO:
      gap!==null&&gap>T+tolerance&&Math.floor(gap/T+HALF)>=TWO)
    const cpu=(s.mainCpuMs??s.proxyMs)/B,gpu=(s.gpuMs??ZERO)/T,load=Math.max(cpu,gpu)
    const overrun=miss?'missed-present':s.active&&s.onTimeUnfinished?'frame-deadline':
      s.active&&s.mainCpuMs!==null&&s.mainCpuMs>B?'cpu-budget':null
    const initial=!this.pen&&s.down
    if(this.pen&&!s.down)this.resume=s.now+v['render.pipeline.resumeCooldownMsAfterPenUp']
    if(initial)this.resume=ZERO
    this.pen=s.down
    this.pressure=s.active&&load>=v['render.pipeline.softRatio']?Math.min(this.pressure+ONE,v['render.pipeline.softFrames']):ZERO
    this.good=s.active&&!overrun&&load<v['render.pipeline.recoveryRatio']?Math.min(this.good+ONE,v['render.pipeline.recoveryFrames']):ZERO
    const soft=this.pressure>=v['render.pipeline.softFrames']
    const healthy=this.good>=v['render.pipeline.recoveryFrames']
    if(overrun){
      this.state='hard'
      this.hold=s.down||this.hold
    }else if(soft){
      if(this.state!=='hard')this.state='soft'
    }else if(this.state!=='normal'){
      if(!s.down){
        if(healthy&&s.now>=this.resume){this.state='normal';this.hold=false}
        else this.state='recover'
      }else if(healthy)this.state=this.hold?'soft':'normal'
      else if(initial&&this.state==='recover')this.state=this.hold?'hard':'soft'
    }
    const mode=v['render.media.gifInkingPolicy'],action=v['render.pipeline.frameBudgetOverrunAction']
    const hard=this.hold||this.state==='hard'&&s.down
    const paused=mode==='always-pause'&&s.down||hard&&(mode==='pause-on-overrun'||mode==='adaptive'&&action==='pause')
    const slow=mode==='adaptive'&&!paused&&this.state!=='normal'
    const playing=s.active&&s.activeLeaseCount>ZERO
    const fps=!playing||paused?ZERO:slow?Math.min(s.nativeFps,v['render.media.gifThrottleFps']):s.nativeFps
    const frameId=this.frame
    this.frame+=ONE
    return {epoch:this.epoch,frameId,refreshHz:this.hz,policyState:this.state,callbackLate,frameSource:s.frameSource,
      overrunReason:overrun??(soft?gpu>cpu?'soft-gpu':'soft-cpu':'none'),activeLeaseCount:s.activeLeaseCount,
      throttleMs:playing&&slow?s.durationMs:ZERO,pauseMs:playing&&paused?s.durationMs:ZERO,
      mainCpuMs:s.mainCpuMs,presentIntervalMs:gap,callbackIntervalMs:s.callbackIntervalMs,fps,
      preempt:initial&&v['render.pipeline.preemptBackgroundOnStylusDown'],
      pauseMotion:hard&&v['ui.motion.pauseNonEssentialAnimationsWhileInking'],
      deferBackground:this.state!=='normal',paused,slow}
  }
}
/** Timing contract only. Storage ownership remains outside this kernel. */
export function journalDue(v:Values,first:number,last:number,ops:number,bytes:number,overrun:boolean,emergency:boolean){
  if(emergency||ops>=v['storage.persistence.journalMaxDirtyOps']||bytes>=v['storage.persistence.journalMaxDirtyBytes']||
    v['storage.persistence.persistenceMode']==='every-stroke')return last
  const ceiling=first+v['storage.persistence.journalMaxWaitMs']
  return overrun&&v['storage.persistence.persistenceMode']==='defer-on-overrun'?ceiling:
    Math.min(ceiling,last+v['storage.persistence.journalFlushDebounceMs'])
}
