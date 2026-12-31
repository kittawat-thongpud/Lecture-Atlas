import {type Values,defaults,ZERO,ONE,TWO,PCT,HALF,MS,DEFAULT_WIDTH,DEFAULT_HEIGHT,DEFAULT_HZ,HEADER_BYTES} from '../L1/generated/registry.js'
import {ConfigResolver,type Patch} from '../L1/config.js'
import {application,type Application} from './application.js'
import {validationSlice,visit,Bound} from '../L1/bounds.js'
import {Ledger,type Observe} from '../L3/ledger.js'
import {MediaTimeline} from '../L3/media.js'
import {Camera} from '../L3/camera.js'
import {type Stroke} from '../L3/ink.js'
import {paint} from '../L3/paint.js'
import {Sequencer} from '../L2/bus.js'
import {Client} from './transport.js'
import {CanvasStore,type Address} from './canvas-store.js'
import {Covers} from './covers.js'
import {Surfaces,type Surface,type Sheet} from './surfaces.js'
import {Tools} from './controls.js'
import {InkStack,runsIntact} from './ink-stack.js'
import {LivePlane} from './live-plane.js'
import {LiveEraser} from './live-eraser.js'
import {connect} from './input.js'
import type {Result} from '../L3/service.js'
import type {Plane} from '../L3/renderer.js'
import {union,type Box} from '../L3/rtree.js'

interface Sources {ink:Client;surfaces:Surfaces;under:Surface;v:Values}
interface Options {
  application?:Application
  address?:Address
  size?:Sheet
  backing?:import('./surfaces.js').InkBacking
  refresh?:number
  android?:boolean
  config?:Patch[]
  initialize?:(x:Sources)=>Promise<number>
  record?:Observe
  sample?:(time:number,tick:number,state:ReturnType<MediaTimeline['tick']>,elapsed:number)=>void
  event?:(kind:string,result:Result)=>void
  fail?:(e:unknown)=>void
  moved?:(cam:Camera)=>void
  commit?:(s:Stroke)=>void
}
export function settingsContext(android:boolean,layers:readonly Patch[]=[]){
  return {platform:android?'android':'windows',performance:'balanced',layers,
    capabilities:{pen:true,barrel:false,backend:'worker-2d',leaseLimit:defaults['render.media.maxConcurrentAnimatedGifsInViewport'],
      ipcBytes:defaults['runtime.limits.maxIpcBytes'],headerBytes:HEADER_BYTES,workers:defaults['runtime.limits.maxWorkers']}} as const
}
export async function mount(doc:Document,host:Window,options:Options={}){
  const now=()=>host.performance.now(),size=options.size??{width:DEFAULT_WIDTH,height:DEFAULT_HEIGHT}
  const android=options.android??/Android/.test(host.navigator.userAgent)
  const context=settingsContext(android,options.config)
  const snapshot=new ConfigResolver(now).resolve(context,ONE)
  const v=snapshot.effective,services=options.application??application(host,v,now),{scope,close}=services.view(),signal=scope.signal
  const app=doc.getElementById('app')!,tpl=doc.querySelector<HTMLTemplateElement>('#canvas')!
  const frozen=app.querySelector('.frozen-rails')
  app.replaceChildren(tpl.content.cloneNode(true))
  if(frozen)app.append(frozen)
  const root=app.querySelector<HTMLElement>('.studio')!,paper=root.querySelector<HTMLElement>('.paper')!
  scope.own(()=>{
    const focus=doc.activeElement
    if(focus instanceof HTMLElement&&root.contains(focus))focus.blur()
    root.querySelector<HTMLDialogElement>('dialog[open]')?.close()
    root.remove()
    visit(root.getAnimations({subtree:true}),validationSlice(now),animation=>animation.cancel())
    root.replaceChildren()
  })
  const fail=(e:unknown)=>{
    if(!signal.aborted){
      if(options.fail)options.fail(e)
      else host.reportError(e)
    }
  }
  try{
    const worker=()=>services.render(v,scope)
    const ink=worker(),media=worker()
    const b=options.backing
    const candidate=b?.settings===JSON.stringify(v)?b.resume:undefined
    const starting=media.send({kind:'start',values:v})
    void starting.catch(fail)
    const initialization=ink.send({kind:'start',values:v,...(candidate?{resume:candidate.ticket}:{})})
    void initialization.catch(fail)
    const cam=new Camera(v)
    const ledger=new Ledger(v,now,options.record)
    const width=size.width,height=size.height
    let screen={x:host.innerWidth,y:host.innerHeight}
    const fit=()=>Math.min(screen.x/width,screen.y/height)
    const tools=new Tools(v,doc,host,root,scope,now,android,fit)
    const center=()=>({x:screen.x*HALF,y:screen.y*HALF})
    const hz=options.refresh??DEFAULT_HZ
    const surfaces=new Surfaces(v,now,paper,size,ledger,scope,ink,media,
      fit()*Math.min(host.devicePixelRatio,v['render.pipeline.dprCeiling']),fail)
    // Load storage alongside the two renderer modules on a fresh document.
    const initialized=candidate?await initialization:undefined
    const attaching=options.address?CanvasStore.attach(options.address,v,now,host,ink,signal,fail,services.storage(v),initialized?.resumed?candidate:undefined,initialized?.serial):undefined
    const recovered=await attaching
    await initialization;await starting
    const writer=recovered?.store
    // Never trust pixels for history. Reopen the authoritative writer first.
    const reuse=b&&(!b.resume||recovered?.resumed)&&b.revision===writer?.header.rev&&b.ratio===surfaces.resolution&&
      b.under.width===Math.ceil(width*b.ratio)&&b.under.height===Math.ceil(height*b.ratio)&&
      b.settings===JSON.stringify(v)&&runsIntact(b.runs,now)&&!b.under.getContext('2d')?.isContextLost?.()&&!b.retained.getContext('2d')?.isContextLost?.()?b:undefined
    const under=surfaces.layer('highlight',reuse?.under),liveMarker=surfaces.layer('live-highlight')
    const base=options.initialize?await options.initialize({ink,surfaces,under,v}):recovered?.serial??ZERO
    const retained=surfaces.layer('committed',reuse?.retained),live=surfaces.layer('live')
    const covers=new Covers(paper,size,writer,v,now)
    const undo=root.querySelector<HTMLButtonElement>('[data-action=undo]')!
    const redo=root.querySelector<HTMLButtonElement>('[data-action=redo]')!
    undo.title='Undo (Ctrl+Z)';redo.title='Redo (Ctrl+Shift+Z)'
    covers.observe((back,forward)=>{undo.disabled=!back;redo.disabled=!forward})
    const label=root.querySelector<HTMLElement>('[data-scale=reset]')!
    paper.style.width=width+'px';paper.style.height=height+'px'
    let changed=true,visible:Box={left:ZERO,top:ZERO,right:width,bottom:height}
    const viewport:{constrain?:()=>void;moved?:()=>void}={}
    let previous=now(),resumed=true
    const wake=()=>{
      if(signal.aborted)return
      if(services.frames.idle){
        const time=now()
        if(time-previous>TWO*MS/hz){previous=time;cam.resume(time);resumed=true}
      }
      services.frames.request()
    }
    const move=()=>{changed=true;wake()}
    const drawView=()=>{
      changed=false
      viewport.constrain?.()
      paper.style.transform='translate3d('+cam.x+'px,'+cam.y+'px,0) scale('+cam.zoom+')'
      viewport.moved?.()
      options.moved?.(cam)
      const a=cam.doc({x:ZERO,y:ZERO}),b=cam.doc(screen)
      visible={left:a.x,top:a.y,right:b.x,bottom:b.y}
      const text=Math.round(cam.zoom/fit()*PCT)+'%'
      if(label.textContent!==text)label.textContent=text
    }
    const reset=()=>{
      screen={x:host.innerWidth,y:host.innerHeight}
      cam.set(fit(),center(),false)
      cam.x=(screen.x-width*cam.zoom)*HALF;cam.y=(screen.y-height*cam.zoom)*HALF
      drawView()
    }
    reset()
    host.addEventListener('resize',reset,{signal})
    visit(Array.from(root.querySelectorAll<HTMLElement>('[data-scale]')),validationSlice(now),b=>b.addEventListener('click',()=>{
      if(b===label)reset()
      else cam.set(cam.zoom+(b.dataset.scale==='in'?ONE:-ONE)*v['input.gestures.zoomStepPct']*fit()/PCT,center())
      move()
    },{signal}))
    let revision:number=writer?.header.rev??ZERO,tiling=false,redraw=revision>ZERO&&!reuse,invalid:Box|undefined
    let commits:number=ZERO,hot:number=ZERO,edits:number=ZERO,undos:number=ZERO
    let nextInk=base
    const stack=new InkStack(v,now,scope,surfaces,under,retained,()=>{
      invalid=undefined;redraw=true;wake()
    },()=>!tiling&&!redraw,reuse?.runs)
    const plane=(marker:boolean):Plane=>({lo:stack.start,hi:Number.MAX_SAFE_INTEGER,marker})
    let rendering:Promise<void>|undefined
    const rebuild=()=>{
      if(tiling||!redraw||signal.aborted)return rendering
      return rendering=publishTiles()
    }
    const publishTiles=async()=>{
      tiling=true;redraw=false
      const region=invalid;invalid=undefined
      // A newer live stroke must never be overwritten by an older tile.
      const began=commits,stackEpoch=stack.generation,valid=()=>!signal.aborted&&began===commits&&stackEpoch===stack.generation
      try{
        if(stack.start)await stack.refresh(region,valid)
        if(valid())await surfaces.tiles(under,plane(true),region,valid)
        if(valid())await surfaces.tiles(retained,plane(false),region,valid)
      }catch(e){fail(e)}finally{tiling=false;wake()}
    }
    // A save is a barrier, not a frame subscription. Drain worker commands
    // already in flight and await the outstanding tile publication directly.
    const finishTiles=async()=>{
      const bound=new Bound(v['runtime.limits.maxQueueDepth'],now()+v['runtime.limits.hostTimeoutMs'],now)
      const cap=v['runtime.limits.maxQueueDepth']
      for(let i:number=ZERO;i<cap&&bound.take();i++){
        if(signal.aborted||!tiling&&!redraw&&!ink.depth)return
        if(!tiling&&ink.depth)await ink.send({kind:'stats'})
        await rebuild()
      }
      if(tiling||redraw||ink.depth)throw Error('Preview still rendering. Retry save.')
    }
    const invalidate=(box:Box)=>{
      invalid=redraw?(invalid?union(invalid,box):undefined):box
      redraw=true;wake()
    }
    const edited=(kind:string,r:Result)=>{
      if(signal.aborted)return
      options.event?.(kind,r)
      if(!r.dirty)return
      edits++;if(kind==='undo')undos++
      invalidate(r.dirty)
    }
    const volatile=writer?undefined:new Sequencer<{opId:string;bytes:number;kind:string}>('scratch',scope,ONE,ZERO,v,now,()=>{})
    const command=(...args:Parameters<CanvasStore['record']>)=>{
      if(writer)return writer.record(...args)
      const opId=String(volatile!.bus.projected)
      const rev=volatile!.issue({kind:args[ZERO]!,opId,bytes:HEADER_BYTES})
      volatile!.acknowledge(opId,rev)
      return opId
    }
    const eraser=new LiveEraser(ink,signal,v,{
      invalidate:box=>{
        invalidate(box)
        if(!ink.depth)void rebuild()
      },fail,commit:(path,mode,result)=>{
        command('erase',undefined,path,undefined,mode);covers.ink()
        revision++;edited('erase',result)
      }
    })
    const selectionMask=async(ids:string[],box:Box)=>{
      await ink.send({kind:'selectionMask',ids})
      invalidate(box)
      void rebuild()
    }
    const adjust=async(edit:import('../L3/edit.js').Transform,refreshSelection=false)=>{
      if(!edit.ids.length)return
      if(eraser.busy)await eraser.drain()
      const result=await ink.send({kind:'adjust',edit,refreshSelection})
      try{command('adjust',undefined,undefined,JSON.stringify(edit))}
      catch(e){await ink.send({kind:'undo'});throw e}
      covers.ink();revision++;edited('adjust',result)
      return result.shapes
    }
    const history=(kind:'undo'|'redo')=>{
      if(active())return
      eraser.after(()=>covers.step(kind,()=>{
        command(kind)
        void ink.send({kind}).then(r=>edited(kind,r)).catch(fail)
      }))
    }
    const planeFor=(layer:Surface)=>{
      const scratch=surfaces.scratch(layer)
      return new LivePlane(layer,scratch,size,scratch&&layer===live?surfaces.scratch(layer,'run'):undefined)
    }
    const drafts=writer&&v['storage.persistence.activeStrokeJournalMode']==='long-stroke-draft'?writer:undefined
    const {active,present,insert}=connect(root,v,cam,scope,tools,now,planeFor(liveMarker),planeFor(live),{
      move,undo:()=>{void history('undo')},hot:ms=>{hot+=ms},
      eraser:{
        preview:(path,mode)=>{if(!tiling&&!redraw)eraser.preview(path,mode)},
        finish:(path,mode)=>eraser.finish(path,mode),
        cancel:()=>eraser.cancel()
      },
      ...(drafts?{draft:(s:Stroke)=>drafts.draft(s),revoke:()=>drafts.cancel()}:{}),
      add:(s,settled)=>{
        nextInk=s.z+ONE
        eraser.after(()=>{
          command('stroke',s);covers.ink()
          ink.send({kind:'append',stroke:s}).catch(fail)
        })
        const layer=s.style.tool==='marker'?under:retained
        paint(layer.c,s,[],v,now,settled?.copyPrefix(layer)??ZERO)
        commits++;revision++
        if(tiling){redraw=true;invalid=undefined}
        options.commit?.(s)
      }
    },base,snapshot)
    const dialog=root.querySelector('dialog')!
    doc.addEventListener('keydown',e=>{
      const key=e.key.toLowerCase()
      if(!e.defaultPrevented&&!e.isComposing&&!(e.target instanceof HTMLElement&&e.target.closest('textarea,input,[contenteditable]'))&&!dialog.open&&!doc.querySelector('dialog:modal')&&(e.ctrlKey||e.metaKey)&&!e.altKey&&(key==='z'||key==='y')){
        e.preventDefault()
        void history(key==='y'||e.shiftKey?'redo':'undo')
      }
    },{signal})
    visit(Array.from(root.querySelectorAll<HTMLElement>('[data-action]')),validationSlice(now),b=>{
      b.addEventListener('click',()=>{void history(b.dataset.action==='undo'?'undo':'redo')},{signal})
    })
    const timeline=new MediaTimeline(v,hz,snapshot.epoch,t=>surfaces.present(t,visible))
    const render=(tick:number)=>{
      const time=now(),dt=time-previous;previous=time
      const moving=cam.step(time)
      if(moving||changed)drawView()
      present()
      const down=active(),elapsed=hot;hot=ZERO
      if(redraw&&!ink.depth)void rebuild()
      const state=timeline.tick({now:time,durationMs:dt,down,active:!doc.hidden,frameSource:'callbackProxy',
        outstanding:down,mainCpuMs:null,proxyMs:elapsed,gpuMs:null,callbackIntervalMs:dt,presentIntervalMs:null,
        missedSlots:null,onTimeUnfinished:false,activeLeaseCount:surfaces.activeLeases,nativeFps:MS})
      surfaces.motion(state.fps)
      if(writer)writer.overrun=state.policyState==='soft'||state.policyState==='hard'
      services.trace.frame(snapshot.epoch,time,now(),resumed||doc.hidden||dt<=ZERO,state.callbackLate)
      resumed=false
      if(moving||redraw&&!tiling||surfaces.activeLeases)services.frames.request()
      options.sample?.(time,tick,state,elapsed)
    }
    if(options.sample||options.initialize)services.frames.listen(scope,render)
    else{
      services.frames.observe(scope,render)
      visit(['pointerdown','pointermove','pointerup','pointercancel','wheel','click','keydown'],validationSlice(now),
        event=>root.addEventListener(event,wake,{capture:true,passive:true,signal}))
      host.addEventListener('resize',wake,{signal})
      wake()
    }
    const parkInk=async()=>{
      if(!writer?.header.rev||tiling||redraw||signal.aborted)return
      const resume=await writer.park(ink)
      const backing=surfaces.detachInk(under,retained,writer.header.rev)
      backing.runs=stack.park()
      if(resume)backing.resume=resume
      return backing
    }
    return {stack,nextInk:()=>nextInk,parkInk,finishTiles,viewport,present:()=>{if(changed)drawView();present()},adjust,selectionMask,renderPending:()=>redraw||tiling,history,context,covers,insert,invalidate:move,active,scope,root,ink,media,cam,ledger,surfaces,tools,reset,snapshot,writer,proposal:recovered?.proposal,services,close,settle:()=>eraser.drain(),
      metrics:()=>({commits,edits,undos,revision,leases:surfaces.leases,frames:surfaces.frames,peak:ledger.peak,
        queue:ink.depth+Number(tiling)+Number(redraw)+Number(eraser.busy),resources:scope.count,closed:signal.aborted})}
  }catch(e){close();throw e}
}
