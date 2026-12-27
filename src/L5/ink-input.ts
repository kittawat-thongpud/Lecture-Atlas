import {RIGHT_DEG,TWO,ZERO,ONE,type Values} from '../L1/generated/registry.js'
import {type Clock,Bound} from '../L1/bounds.js'
import type {Sample,LiveInk} from '../L3/ink.js'
import type {Camera} from '../L3/camera.js'
import type {Tools} from './controls.js'

// The brief page-turn overlay must sample the same pressure, tilt and batches as the editor.
export function inkInput(v:Values,cam:Camera,tools:Tools,now:Clock){
  const sample=(e:PointerEvent):Sample=>{
    const barrel=tools.selected==='fountain'&&e.twist?e.twist*Math.PI/(RIGHT_DEG*TWO):ZERO
    const magnitude=barrel?Math.max(ONE,Math.hypot(e.tiltX,e.tiltY)):ZERO
    return {...cam.doc(tools.guide?tools.guide({x:e.clientX,y:e.clientY}):{x:e.clientX,y:e.clientY}),tiltX:barrel?magnitude*Math.cos(barrel):e.tiltX,tiltY:barrel?magnitude*Math.sin(barrel):e.tiltY,
    pressure:e.pressure,time:e.timeStamp}}
  const empty:readonly Sample[]=[]
  const collect=(events:readonly PointerEvent[]|undefined)=>{
    if(!events?.length)return empty
    const list:Sample[]=[],limit=v['input.stylus.maxSamplesPerTick']
    if(events.length>limit)throw Error('Input batch overflow')
    const g=new Bound(limit,now()+v['runtime.limits.hotSliceMs'],now)
    let i:number=ZERO
    for(;i<events.length&&g.take();i++)list[i]=sample(events[i]!)
    if(i!==events.length)throw Error('Sample deadline')
    return list
  }
  return (stroke:LiveInk,e:PointerEvent)=>{
    const p=sample(e)
    const group=v['input.stylus.coalescing']?collect(e.getCoalescedEvents?.()):empty
    const future=v['input.stylus.predictionEnabled']?collect(e.getPredictedEvents?.()):empty
    if(!group.length&&!future.length)stroke.real(p)
    else stroke.feed(p,group,future)
  }
}
