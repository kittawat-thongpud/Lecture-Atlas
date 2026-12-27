import {TWO,HALF,ZERO,defaults as cfg} from '../../L1/generated/registry.js'
import type {Studio} from './ports.js'
import {deg} from './art.js'
import {$} from './icons.js'
import {button} from './ui.js'
export function ruler(v:Studio){
 const old=$('straightedge')
 const buttonState=v.root.querySelector<HTMLButtonElement>('[data-do=ruler]')
 if(buttonState)buttonState.ariaPressed=String(!old)
 if(old){old.remove();v.tools.guide=undefined;return}
 v.tools.route?.deselect()
 const r=document.createElement('div')
 r.id='straightedge'
 r.innerHTML='<span>0°</span>'+button('ruler','close','Remove ruler')+'<b aria-label="Drag to rotate and resize">↗</b>'
 $('main').append(r)
 let x=innerWidth*HALF*HALF,y=innerHeight*HALF,w=innerWidth*HALF,a:number=ZERO
 let dx:number=ZERO,dy:number=ZERO,rotating=false
 function paint(){
  r.style.width=w+'px';r.style.transform='translate('+x+'px,'+y+'px) rotate('+deg(a)+'deg)'
  r.firstElementChild!.textContent=Math.round(deg(a))+'°'
 }
 r.onpointerdown=e=>{
  if((e.target as Element).closest('button'))return
  r.setPointerCapture(e.pointerId);rotating=e.target===r.lastElementChild
  dx=e.clientX-x;dy=e.clientY-y
 }
 r.onpointermove=e=>{
  if(!r.hasPointerCapture(e.pointerId))return
  if(rotating){w=Math.max(cfg['ui.ux.touchTargetPx']*TWO*TWO,Math.hypot(e.clientX-x,e.clientY-y));a=Math.atan2(e.clientY-y,e.clientX-x)}
  else{x=e.clientX-dx;y=e.clientY-dy}
  paint()
 }
 v.tools.guide=p=>{
  const cos=Math.cos(a),sin=Math.sin(a)
  const d=Math.min(w,Math.max(ZERO,(p.x-x)*cos+(p.y-y)*sin))
  return {x:x+d*cos,y:y+d*sin}
 }
 paint()
}
