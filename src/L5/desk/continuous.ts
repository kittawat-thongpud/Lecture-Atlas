import {ZERO,ONE,TWO,HALF,PCT,defaults as cfg} from '../../L1/generated/registry.js'
import {each,add,type Shelf} from '../../L4/library/catalog.js'
import type {Sample} from '../../L3/ink.js'
import {inkStyle} from '../../L3/ink.js'
import {seed} from './lines.js'
import {asBlob} from './raster.js'
import {image} from './art.js'
import type {Report} from './ports.js'

export function continuous(lib:Shelf,root:HTMLElement,fail:Report){
 const {d,t}=lib.current()
 const controls=document.createElement('div')
 controls.className='flow-controls'
 controls.innerHTML='<strong>Pen</strong><input type="color" aria-label="Flow ink"><label>Zoom <input type="range" aria-label="Flow zoom"></label>'
 root.before(controls)
 const tint=controls.querySelector<HTMLInputElement>('input[type=color]')!
 tint.value=lib.s.wells?.[lib.s.inkSlot??ZERO]??cfg['ui.theme.inkLight']
 const slider=controls.querySelector<HTMLInputElement>('input[type=range]')!
 slider.min=String(PCT*HALF);slider.max=String(PCT*TWO);slider.value=String(lib.s.flowWidth??PCT)
 const resize=()=>{root.style.width=slider.value+'%';root.style.maxWidth='none';lib.s.flowWidth=slider.valueAsNumber}
 slider.oninput=resize;resize()
 let pending=Promise.resolve(),busy=false
 each(Array.from(root.querySelectorAll<HTMLElement>('.thumb')),(el,i)=>{
  const p=d.pages[i]!,poster=el.querySelector<HTMLElement>('.poster')!
  el.closest('article')!.draggable=false
  const canvas=document.createElement('canvas')
  canvas.className='flow-ink';poster.append(canvas)
  let active:PointerEvent|undefined,pts:Sample[]=[],rect:DOMRect
  const store=(e:PointerEvent)=>{
   const s={x:(e.clientX-rect.left)*p.w/rect.width,y:(e.clientY-rect.top)*p.h/rect.height,
     pressure:e.pressure||HALF,time:e.timeStamp-active!.timeStamp,tiltX:e.tiltX,tiltY:e.tiltY}
   const prev=pts.at(-ONE)??s,ctx=canvas.getContext('2d')!
   ctx.lineWidth=cfg['tools.ink.width'];ctx.strokeStyle=tint.value;ctx.lineCap='round'
   ctx.beginPath();ctx.moveTo(prev.x,prev.y);ctx.lineTo(s.x,s.y);ctx.stroke()
   add(pts,s,cfg['runtime.limits.maxPointsPerStroke'])
  }
  canvas.onpointerdown=e=>{
   if(busy||e.pointerType==='touch'||e.button!==ZERO)return
   busy=true;active=e;pts=[];rect=canvas.getBoundingClientRect()
   canvas.width=p.w;canvas.height=p.h;canvas.setPointerCapture(e.pointerId);store(e)
  }
  canvas.onpointermove=e=>{if(active?.pointerId===e.pointerId&&pts.length<cfg['runtime.limits.maxPointsPerStroke']-ONE)store(e)}
  canvas.onpointercancel=e=>{if(e.pointerId===active?.pointerId){active=undefined;canvas.width=ZERO;busy=false}}
  canvas.onpointerup=e=>{
   if(e.pointerId!==active?.pointerId)return
   store(e);active=undefined;busy=false
   if(Math.hypot(pts[ZERO]!.x-pts.at(-ONE)!.x,pts[ZERO]!.y-pts.at(-ONE)!.y)<ONE&&pts.length<=TWO){canvas.width=ZERO;return}
   el.onclick=ev=>{ev.stopPropagation();el.onclick=null}
   const copy=canvas,ink=pts,style=inkStyle(cfg,'ball',tint.value,i)
   const layer=document.createElement('canvas')
   layer.width=copy.width;layer.height=copy.height;layer.getContext('2d')!.drawImage(copy,ZERO,ZERO)
   t.page=p.id;root.querySelector('.selected')?.classList.remove('selected');el.classList.add('selected')
   pending=pending.then(async()=>{
    await seed(lib,p,[{style,samples:ink}],true)
    const key='preview/'+p.id,source=await lib.blob(key),pic=document.createElement('canvas')
    pic.width=p.w;pic.height=p.h
    const ctx=pic.getContext('2d')!
    ctx.fillStyle=p.paper;ctx.fillRect(ZERO,ZERO,p.w,p.h)
    if(source)ctx.drawImage(await image(source),ZERO,ZERO,p.w,p.h)
    ctx.drawImage(layer,ZERO,ZERO)
    const file=await asBlob(pic)
    d.modified=Date.now();await lib.save(new Map([[key,file]]))
    const preview=poster.querySelector('img')!
    const uri=URL.createObjectURL(file)
    try{preview.src=uri;await preview.decode()}finally{URL.revokeObjectURL(uri)}
    if(pts===ink)canvas.width=ZERO
    layer.width=pic.width=ZERO
   })
   void pending.catch(fail)
  }
 })
 return ()=>pending
}
