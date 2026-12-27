import {ZERO,ONE,TWO,HALF,defaults as cfg} from '../../L1/generated/registry.js'
import {type Shelf,type Entry,type Page,each} from '../../L4/library/catalog.js'
import {shapeKinds,drawPolygon} from './geometry.js'
import {make} from './art.js'
import {assets,button,cmd,item,list,modal,onPanelClose,show} from './ui.js'
import {$,E} from './icons.js'

export const menuButtons=()=>cmd('insert','plus','Insert')+button('options','more','Document menu')
function menu(label:string,body:string,action:string){
 const anchor=$('main').querySelector('[data-do="'+action+'"]')?.getBoundingClientRect()
 show(label,body,'','document-menu')
 if(anchor){
  modal().style.setProperty('--anchor-y',anchor.bottom+'px')
  modal().style.setProperty('--anchor-right',Math.max(ZERO,innerWidth-anchor.right)+'px')
 }
}
export function shapePicker(){
 const kinds=shapeKinds()
 show('Shape',list(kinds,k=>button('shapeAdd','',k,k,'item','<canvas aria-hidden="true"></canvas>'+E(k))),'','shape-picker')
 const accent=getComputedStyle(modal()).getPropertyValue('--blue')
 each(Array.from(modal().querySelectorAll('canvas')),(canvas,i)=>{
  const ctx=canvas.getContext('2d')!,o=make(kinds[i]!)
  const size=cfg['ui.ux.touchTargetPx'],pad=cfg['ui.ux.spacingPx']
  canvas.width=canvas.height=size*TWO
  o.size=cfg['tools.ink.width'];o.w=canvas.width-pad*TWO;o.h=o.w
  if(['Rectangle','Ellipse','Semicircle','Arrow','Double arrow','Quadrilateral'].includes(o.kind))o.h*=HALF
  ctx.translate(pad,(canvas.height-o.h)*HALF)
  ctx.strokeStyle=accent
  ctx.lineWidth=o.size+ONE;ctx.lineJoin='round';ctx.lineCap='round'
  drawPolygon(ctx,o);ctx.stroke()
 })
}
export function insertMenu(lib:Shelf){
 const {d}=lib.current(),writing=d.type==='Note'||d.type==='HTML'
 if(writing){menu('Insert',item('link','link','Document link'),'insert');return}
 menu('Insert',(d.type==='Board'?item('reference','board','Document card'):'')+
  item('addText','text','Text')+item('equation','math','Equation')+item('image','photo','Image or GIF')+item('shape','shapes','Shape')+
  (d.type==='Canvas'?item('elements','star','Elements'):'')+item('link','link','Document link')+
  (d.type==='Canvas'?'<hr>'+item('placePdf','pdf','Insert PDF page')+item('attach','layers','Append PDF pages'):'')+
  '<hr>'+(lib.copied.length?item('pasteObjects','group','Paste editable copy'):'')+item('paste','clipboard','Paste from clipboard'),'insert')
}
export function optionsMenu(lib:Shelf){
 const {d}=lib.current(),writing=d.type==='Note'||d.type==='HTML',drawing=!writing&&d.type!=='Board'
 const settings=writing?'':item('paper','paper','Page settings')+(drawing?item('toolbar','pen','Toolbar order'):'')+item('configure','settings','Advanced settings')+'<hr>'
 const specific=d.type==='PDF'?item('toc','list','Contents and search')+item('readOnly','open','Toggle reading mode')+item('ocrPage','search','Recognize scanned text'):
  d.type==='Board'?item('slides','list','Presentation order'):d.type==='HTML'?item('allowHost','link','Lesson resources'):''
 menu('Document menu',settings+item('edit','edit','Rename and tags',d.id)+item('details','info','File details',d.id)+item('references','link','Links and backlinks',d.id)+specific+
  (drawing?item('convert','wand','Convert handwriting'):'')+'<hr>'+item('output','import','Export and print')+
  (!writing?item('focus','focus','Toggle full screen'):'')+(lib.s.trail.length?item('back','back','Return to previous document'):''),'options')
}
export function pager(d:Entry,p:Page){
 const i=d.pages.indexOf(p)
 return '<div class="pageBar">'+(d.type==='Board'?cmd('present','open','Present'):
  button('prev','left','Previous page').replace('<button',i?'<button':'<button disabled')+
  cmd('go','grid',(i+ONE)+' / '+d.pages.length,'pages')+
  button('next','right','Next page').replace('<button',i+ONE<d.pages.length?'<button':'<button disabled')+
  (d.type==='Canvas'?button('pageAdd','plus','Blank page'):''))+'</div>'
}
export function slides(d:Entry,p:Page,flow=false){
 return list(d.pages,(o,i)=>{
  const label='Page '+(i+ONE)
  const poster=`<span class="poster" style="background-color:${E(o.paper)}"><img alt="" loading="lazy" ${flow?'':'data-ratio="'+(o.w/o.h)+'"'} data-asset="preview/${E(o.id)}"></span>`
  return `<article class="card" data-page="${E(o.id)}" draggable="${!flow&&d.type==='Canvas'}">
   ${button(flow?'openSheet':'page','',label,o.id,'thumb '+(p===o?'selected':''),poster)}
   <div class="pageName"><span class="clip">${o.mark?(i+ONE)+' · '+E(o.mark):label}</span>${button('pageMenu','more','Page options',o.id)}</div></article>`
 })
}
export function pagePicker(lib:Shelf,undo:boolean){
 const {d,p}=lib.current(),flow=lib.s.mode==='long'
 const mode=(long:boolean)=>cmd('go',long?'flow':'single',long?'Continuous':'Single page',long?'long':'read','viewMode').replace('<button','<button aria-pressed="'+(flow===long)+'"')
 show('Pages','<div class="layoutSwitch">'+mode(false)+mode(true)+'</div><div class="slides">'+slides(d,p)+'</div>'+
  '<div class="slideActions">'+(d.type==='Canvas'?(undo?button('undoPage','restore','Undo page change'):'')+cmd('pageAdd','plus','Blank page','','primary'):'')+
  (!flow?cmd('views','bookmark','Saved views','','btn'):'')+'</div>','','page-picker')
 const el=modal()
 onPanelClose(assets(lib,el))
 el.querySelector('.selected')?.scrollIntoView({block:'nearest'})
}
export function flowLayout(lib:Shelf){
 const {d,p,t}=lib.current()
 const main=$('main')
 main.innerHTML='<div class="flow-stack"><div class="continuous">'+slides(d,p,true)+'</div></div>'+pager(d,p)
 const root=main.querySelector<HTMLElement>('.continuous')!
 const thumbs=Array.from(root.querySelectorAll<HTMLElement>('.thumb'))
 each(thumbs,(el,i)=>{const o=d.pages[i]!;el.style.aspectRatio=String(o.w/o.h)})
 const stop=assets(lib,main)
 let observer:IntersectionObserver|undefined
 const layout=new ResizeObserver(()=>{
  observer?.disconnect()
  // A narrow band at the viewport center chooses the current slide even
  // when a page is taller than the viewport or the tablet rotates.
  const margin=Math.max(ZERO,Math.floor(main.clientHeight*HALF)-ONE)
  observer=new IntersectionObserver(rows=>each(rows,r=>{
   if(!r.isIntersecting)return
   const el=r.target as HTMLElement,i=thumbs.indexOf(el)
   root.querySelector('.selected')?.classList.remove('selected')
   el.classList.add('selected')
   t.page=d.pages[i]!.id
   main.querySelector('.pageBar')!.outerHTML=pager(d,d.pages[i]!)
  }),{root:main,rootMargin:'-'+margin+'px 0px'})
  each(thumbs,el=>observer!.observe(el))
 })
 layout.observe(main)
 return {root,cleanup:()=>{layout.disconnect();observer?.disconnect();stop()}}
}
