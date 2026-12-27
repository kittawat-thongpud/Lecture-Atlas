import {ZERO,ONE,TWO,HALF,defaults as cfg} from '../../L1/generated/registry.js'
import {each,type Item,type Shelf} from '../../L4/library/catalog.js'
import {field,modal} from './ui.js'
import type {Studio} from './ports.js'
export function textbar(o:Item,v:Studio,lib:Shelf,fresh:boolean){
 const dialog=modal(),area=dialog.querySelector<HTMLTextAreaElement>('#words')!
 dialog.classList.add('textbar')
 const strip=document.createElement('div')
 strip.className='formatbar'
 area.before(strip)
 const get=(id:string)=>dialog.querySelector<HTMLInputElement>('[name="'+id+'"]')!
 each(['font','size','align','color'],k=>strip.append(get(k).closest('label')!))
 const toggle=()=>{
  const a=area.selectionStart,b=area.selectionEnd,raw=area.value
  if(a===b)return
  const off=a>=TWO&&raw.slice(a-TWO,a)==='**'&&raw.slice(b,b+TWO)==='**'
  const start=off?a-TWO:a+TWO
  area.setRangeText(off?raw.slice(a,b):'**'+raw.slice(a,b)+'**',off?a-TWO:a,off?b+TWO:b,'end')
  area.focus();area.setSelectionRange(start,start+b-a)
 }
 const control=(name:string,fn:()=>void)=>{
  const b=document.createElement('button');b.type='button';b.textContent=name
  b.onpointerdown=e=>e.preventDefault();b.onclick=fn;strip.append(b);return b
 }
 if(o.kind==='Text'){
  control('B',toggle).title='Bold selection · Ctrl+B'
  area.onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='b'){e.preventDefault();toggle()}}
  each(['italic','underline'],name=>strip.append(dialog.querySelector('#'+name)!.closest('label')!))
 }
 const preview=()=>{
  area.style.fontFamily=field('font');area.style.fontSize=field('size')+'px';area.style.color=field('color')
  area.style.textAlign=field('align');area.style.background=lib.current().p.paper
  area.style.fontStyle=dialog.querySelector('#italic:checked')?'italic':'normal'
  area.style.textDecoration=dialog.querySelector('#underline:checked')?'underline':'none'
 }
 strip.oninput=preview
 each(lib.s.wells??[],(tone,i)=>{
  const b=control('',()=>{get('color').value=tone;get('color').dataset.chosen='true';preview()});b.ariaLabel='Ink '+(i+ONE);b.style.background=tone;b.className='well'
 })
 const size=dialog.getBoundingClientRect(),gap=cfg['ui.ux.spacingPx']
 const cx=fresh?innerWidth*HALF:(o.x+o.w*HALF)*v.cam.zoom+v.cam.x,cy=fresh?innerHeight*HALF:(o.y+o.h*HALF)*v.cam.zoom+v.cam.y
 dialog.style.setProperty('--x',Math.max(gap,Math.min(innerWidth-size.width-gap,cx-size.width*HALF))+'px')
 dialog.style.setProperty('--y',Math.max(gap,Math.min(innerHeight-size.height-gap,cy-size.height*HALF))+'px')
 preview();area.focus()
}
