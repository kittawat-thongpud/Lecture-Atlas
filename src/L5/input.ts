import {RIGHT_DEG,TWO,ZERO,ONE,MS,HALF,INK_CHUNK,SEGMENT_RUN,type Values} from '../L1/generated/registry.js'
import {type Clock,Bound,visit,validationSlice} from '../L1/bounds.js'
import {type Scope} from '../L1/scope.js'
import {type Sample,type Style,type Stroke,InkPool,LiveInk,point,type Point} from '../L3/ink.js'
import {snap} from '../L3/snap.js'
import {paint} from '../L3/paint.js'
import type {Camera} from '../L3/camera.js'
import type {Sweep} from '../L3/geometry.js'
import type {LivePlane} from './live-plane.js'
import {Gesture,type Contact} from '../L2/gesture.js'
import type {Snapshot} from '../L1/config.js'
import type {Tools,ToolRoute} from './controls.js'
import type {LiveEraser} from './live-eraser.js'
import {ToolTip} from './tool-tip.js'
export interface InputSink {
  draft?:(stroke:Stroke)=>void
  revoke?:()=>void
  add(s:Stroke,settled?:LivePlane):void
  eraser:Pick<LiveEraser,'preview'|'cancel'|'finish'>
  undo():void
  move():void
  hot(time:number):void
}
export function connect(root:HTMLElement,v:Values,cam:Camera,scope:Scope,tools:Tools,now:Clock,
  paper:LivePlane,ink:LivePlane,sink:InputSink,base:number,snapshot:Snapshot){
  const target=root.querySelector<HTMLElement>('.lui-ink')!,signal=scope.signal
  const tip=new ToolTip(target,tools,cam,signal)
  const pool=new InkPool(v['runtime.limits.maxCacheBytes'])
  let active:number|undefined,serial=base,style:Style|undefined,stroke:LiveInk|undefined
  let sweeps:Sweep[]=[],previous:Point|undefined
  let mode=tools.eraseMode,diameter=tools.documentSize
  let touches=new Map<number,Point>(),last:number=ZERO,dx:number=ZERO,dy:number=ZERO
  const surface=()=>style?.tool==='marker'?paper:ink
  let lastMoved:number=ZERO,anchor:Point|undefined
  const sample=(e:PointerEvent):Sample=>{
    const barrel=tools.selected==='fountain'&&e.twist?e.twist*Math.PI/(RIGHT_DEG*TWO):ZERO
    const magnitude=barrel?Math.max(ONE,Math.hypot(e.tiltX,e.tiltY)):ZERO
    return {...cam.doc(tools.guide&&stroke?tools.guide({x:e.clientX,y:e.clientY}):{x:e.clientX,y:e.clientY}),tiltX:barrel?magnitude*Math.cos(barrel):e.tiltX,tiltY:barrel?magnitude*Math.sin(barrel):e.tiltY,
    pressure:e.pressure,time:e.timeStamp}}
  let route:ToolRoute|undefined
  let dirty=false,reusable:number=ZERO
  const clear=()=>{reusable=ZERO;surface().clear()}
  const present=()=>{
    tip.present()
    if(sweeps.length)sink.eraser.preview(sweeps,mode)
    if(!dirty||!stroke||!style)return
    const start=now()
    dirty=false
    const layer=surface(),live=stroke.live('ink-'+serial,serial,style)
    // Stable segments are independent of later input. Never seal a prediction.
    const stable=(style.tool==='fountain'||style.tool==='pencil')&&!stroke.previewCount&&live.count>ONE
    const pad=style.width*(ONE+v['render.inkVisuals.tiltGain'])+ONE/layer.ratio
    const prediction=stroke.previewCount?stroke.preview(stroke.previewCount-ONE):undefined
    if(style.tool==='brush'){
      const startTail=live.count-Math.ceil(Math.max(ONE,v['render.inkVisuals.taperLength']))
      if(startTail>=SEGMENT_RUN&&layer.taper(stroke.extent(pad),live,startTail,pad,v,now,prediction)){
        reusable=ZERO;sink.hot(now()-start);return
      }
    }
    const {c,prefix}=layer.begin(stroke.extent(pad),stable?reusable:ZERO)
    paint(c,live,[],v,now,prefix)
    reusable=stable?live.count-ONE:ZERO
    if(prediction){
      const a=point(live,live.count-ONE),b=prediction
      c.beginPath();c.moveTo(a.x,a.y);c.lineTo(b.x,b.y);c.stroke()
    }
    sink.hot(now()-start)
  }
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
  const cancel=()=>{
    tip.hide()
    if(sweeps.length)sink.eraser.cancel()
    route?.cancel();route=undefined
    clear();dirty=false;stroke?.cancel()
    if(stroke)sink.revoke?.()
    previous=undefined;active=undefined;stroke=undefined;sweeps=[];style=undefined
  }
  const draw=(e:PointerEvent)=>{
    if(!stroke){
      const p=cam.doc({x:e.clientX,y:e.clientY})
      if(previous&&previous.x===p.x&&previous.y===p.y)return
      if(sweeps.length>=v['runtime.limits.maxIterations'])throw Error('Eraser path full')
      sweeps[sweeps.length]={a:previous??p,b:p,r:diameter*HALF}
      previous=p;return
    }
    const p=sample(e)
    if(e.type==='pointerdown'||!anchor||Math.hypot(e.clientX-anchor.x,e.clientY-anchor.y)>v['input.gestures.dragSlopPx']){
      lastMoved=e.timeStamp;anchor={x:e.clientX,y:e.clientY}
    }
    const group=v['input.stylus.coalescing']?collect(e.getCoalescedEvents?.()):empty
    const future=v['input.stylus.predictionEnabled']?collect(e.getPredictedEvents?.()):empty
    if(!group.length&&!future.length)stroke.real(p)
    else stroke.feed(p,group,future)
    if(e.type==='pointerup'){
      dirty=false
      const sealed=stroke.finish('ink-'+serial,serial++,style!)
      const reshape=!tools.guide&&v['tools.shape.recognition']&&e.timeStamp-lastMoved>=v['tools.shape.holdToShapeMs']
      if(reshape)snap(sealed,v,now)
      stroke=undefined
      sink.add(sealed,reshape?undefined:surface())
    }else{
      sink.draft?.(stroke.live('ink-'+serial,serial,style!))
      dirty=true
    }
  }
  const touch=(e:PointerEvent,navigate:boolean)=>{
    const id=e.pointerId,p={x:e.clientX,y:e.clientY}
    if(e.type==='pointerdown'){
      if(touches.size>=v['input.stylus.maxSamplesPerTick'])return
      touches.set(id,p);cam.fling(ZERO,ZERO);last=now();dx=dy=ZERO
      return
    }
    const prior=touches.get(id)
    if(!prior)return
    if(e.type!=='pointermove'){
      touches.delete(id)
      if(navigate&&!touches.size&&e.type==='pointerup')cam.fling(dx,dy)
      return
    }
    if(!navigate)return
    if(touches.size===ONE){
      const at=now(),dt=Math.max(ONE,at-last)
      dx=(p.x-prior.x)*MS/dt;dy=(p.y-prior.y)*MS/dt;last=at
      cam.pan(p.x-prior.x,p.y-prior.y)
    }else{
      const pair=Array.from(touches.entries())
      const other=pair[pair[ZERO]![ZERO]===id?ONE:ZERO]![ONE]
      cam.pinch(prior,other,p,other);dx=dy=ZERO
    }
    touches.set(id,p);sink.move()
  }
  const arbiter=new Gesture(effect=>{
    if(effect==='undo')sink.undo()
    if(effect==='cancel'||effect==='discard-draft'){if(active!==undefined)cancel()}
  })
  let penSeen=root.ownerDocument.documentElement.dataset.stylus==='seen',composing=false
  root.ownerDocument.addEventListener('compositionstart',()=>{composing=true;arbiter.cancel();touches.clear()},{signal})
  root.ownerDocument.addEventListener('compositionend',()=>{composing=false},{signal})
  function handle(e:PointerEvent){
    const start=now(),down=e.type==='pointerdown',id=e.pointerId
    const device=e.pointerType==='pen'?'pen':e.pointerType==='touch'?'touch':'mouse'
    const p:Contact={id,device,time:e.timeStamp,x:e.clientX,y:e.clientY,
      palm:device==='touch'&&Math.min(e.width,e.height)*HALF>=v['input.stylus.palmRadiusPx']}
    if(root.classList.contains('readingOnly')||root.classList.contains('board')&&!tools.route){
      if(down&&e.isTrusted)target.setPointerCapture(id)
      touch(e,true);return
    }
    if(down){
      tools.dismissSize()
      if(e.button!==ZERO)return
      const modal=root.ownerDocument.querySelector('dialog:modal')
      if(device==='pen'){penSeen=true;root.ownerDocument.documentElement.dataset.stylus='seen'}
      penSeen=root.ownerDocument.documentElement.dataset.stylus==='seen'
      arbiter.down(p,root.classList.contains('selecting')?'select':!tools.route&&tools.selected==='erase'?'eraser':'pen',snapshot,modal?'modal':composing?'editor':'canvas',penSeen)
    }
    if(!arbiter.owns(id)){
      if(active===undefined&&device!=='touch'&&e.type==='pointermove'&&!e.buttons&&!tools.route)tip.track(e)
      return
    }
    if(down&&e.isTrusted)target.setPointerCapture(id)
    const terminal=e.type==='pointerup'
    if(e.type==='pointercancel'||p.palm){arbiter.cancel(id);touches.clear();return}
    if(!down&&!terminal)arbiter.move(p)
    if(device==='touch'){
      touch(e,arbiter.state==='Navigating')
      if(arbiter.state==='Navigating'){
        if(terminal){arbiter.up(p);touches.clear()}
        return
      }
    }
    if(down){
      if(device!=='touch')touches.clear()
      cam.fling(ZERO,ZERO);active=id
      route=tools.route
      if(!route&&tools.selected==='erase'){mode=tools.eraseMode;diameter=tools.documentSize}
      if(!route&&tools.selected!=='erase'){
        style=tools.style(serial)
        stroke=new LiveInk(pool,v,{min:ZERO,max:ONE},now)
      }
    }
    if(e.pointerId!==active)return
    try{
      if(terminal)arbiter.up(p)
      if(route){
        if(terminal){route.finish(e);route=undefined;active=undefined}
        else if(down)route.begin(e)
        else route.move(e)
        return
      }
      if(!terminal)tip.track(e)
      draw(e)
      if(e.type==='pointerup'){
        if(sweeps.length){sink.eraser.finish(sweeps,mode);sweeps=[]}
        cancel()
      }
    }catch(err){arbiter.cancel();cancel();throw err}
    finally{sink.hot(now()-start)}
  }
  target.addEventListener('pointerdown',handle,{signal})
  target.addEventListener('pointermove',handle,{signal})
  target.addEventListener('pointercancel',handle,{signal})
  target.addEventListener('pointerup',handle,{signal})
  target.addEventListener('lostpointercapture',e=>{
    if(active===e.pointerId){arbiter.cancel(e.pointerId);touches.clear()}
  },{signal})
  root.ownerDocument.defaultView?.addEventListener('blur',()=>{arbiter.cancel();touches.clear()},{signal})
  root.querySelector<HTMLElement>('.lui-surface')!.addEventListener('wheel',e=>{
    e.preventDefault();cam.wheel(e.deltaX,e.deltaY,e.ctrlKey,{x:e.clientX,y:e.clientY});sink.move()
  },{signal,passive:false})
  scope.own(()=>{
    if(active!==undefined&&target.hasPointerCapture(active))target.releasePointerCapture(active)
    visit(Array.from(touches.keys()),validationSlice(now),id=>{
      if(target.hasPointerCapture(id))target.releasePointerCapture(id)
    })
    arbiter.cancel();touches.clear();cancel()
  })
  const insert=(points:readonly Point[])=>{
    if(active!==undefined||!points.length||points.length>v['runtime.limits.maxPointsPerStroke'])throw Error('Element unavailable')
    const nowAt=now(),item=new LiveInk(pool,v,{min:ZERO,max:ONE},now)
    visit(points,validationSlice(now),p=>item.real({...p,time:nowAt,tiltX:ZERO,tiltY:ZERO,pressure:HALF}))
    const s=tools.style(serial)
    s.tool='ball'
    const added=item.finish('ink-'+serial,serial++,s)
    visit(points,validationSlice(now),(p,i)=>{
      const c=added.chunks[Math.floor(i/INK_CHUNK)]!
      c.x[i%INK_CHUNK]=p.x;c.y[i%INK_CHUNK]=p.y
    })
    sink.add(added)
  }
  return {present,insert,active:()=>active!==undefined}
}
