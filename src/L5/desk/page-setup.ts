import {ONE,ZERO,defaults as cfg,paperSizes} from '../../L1/generated/registry.js'
import {each,type Page} from '../../L4/library/catalog.js'
import {input,select,modal,list,onPanelClose} from './ui.js'
import type {Form} from './ports.js'

export function pageSettings(p:Page,form:Form,save:()=>Promise<void>){
 const colors=['#ffffff','#fbf3df','#f9e7ee','#e6f2e8','#e5efff','#eee9f8',cfg['ui.theme.paperDark']]
 const layout=select('Paper size','profile',['Custom',...Object.keys(paperSizes)],'Custom')+
  select('Orientation','orientation',['Portrait','Landscape'],p.w>p.h?'Landscape':'Portrait')+
  '<div class="dimensions">'+input('Width',String(p.w),'w','number')+input('Height',String(p.h),'h','number')+'</div>'+
  select('Pattern','rule',['Plain','Grid','Lines','Dots'],p.rule)
 const bg='<details '+(p.background?'open':'')+'><summary>Background image</summary><input type="file" accept="image/*" aria-label="Choose background" name="image">'+
  (p.background?'<label><input type="checkbox" name="removeBg"> Remove image</label>':'')+
  '<div class="dimensions">'+select('Fit','fit',['contain','cover','repeat','stretch'],p.fit??'contain')+
  select('Anchor','anchor',['top left','top center','top right','center left','center','center right','bottom left','bottom center','bottom right'],p.anchor??'center')+'</div></details>'
 const swatches=list(colors,c=>'<button type="button" style="--sample:'+c+'" data-tone="'+c+'" aria-label="Paper '+c+'"></button>')
 form('Page settings','<div class="paper-form"><div>'+layout+'</div><div><div class="paper-demo"><div></div></div><h3>Paper color</h3><div class="paper-colors">'+swatches+
  '<input type="color" aria-label="Custom paper color" name="paper"></div></div></div>'+bg,'Apply',save)
 const el=modal();el.className='page-setup'
 const control=(name:string)=>el.querySelector<HTMLInputElement>('[name="'+name+'"]')!
 const w=control('w'),h=control('h'),profile=control('profile'),direction=control('orientation'),color=control('paper')
 const demo=el.querySelector<HTMLElement>('.paper-demo div')!
 color.value=p.paper
 let uri=''
 const refresh=()=>{
  const ratio=Math.max(ONE,+w.value)/Math.max(ONE,+h.value)
  demo.style.aspectRatio=String(ratio)
  demo.style.width='min(100%, '+ratio+' * var(--height))'
  demo.style.backgroundColor=color.value
  demo.dataset.rule=control('rule').value
  const fit=control('fit').value
  demo.style.backgroundSize=fit==='stretch'?'100% 100%':fit==='repeat'?'auto':fit
  demo.style.backgroundRepeat=fit==='repeat'?'repeat':'no-repeat'
  demo.style.backgroundPosition=control('anchor').value
  control('anchor').disabled=fit==='stretch'||fit==='repeat'
  each(Array.from(el.querySelectorAll<HTMLButtonElement>('button[data-tone]')),b=>b.ariaPressed=String(color.value===b.dataset.tone))
 }
 each(Array.from(el.querySelectorAll<HTMLButtonElement>('button[data-tone]')),b=>b.onclick=()=>{color.value=b.dataset.tone!;color.dataset.chosen='true';refresh()})
 control('image').onchange=()=>{
  if(uri)URL.revokeObjectURL(uri)
  const file=control('image').files?.[ZERO]
  uri=file?URL.createObjectURL(file):''
  demo.style.backgroundImage=uri?'url('+uri+')':''
 }
 onPanelClose(()=>{if(uri)URL.revokeObjectURL(uri)})
 profile.onchange=direction.onchange=()=>{
  const dimensions=paperSizes[profile.value as keyof typeof paperSizes]??[Math.min(+w.value,+h.value),Math.max(+w.value,+h.value)]
  const [x,y]=dimensions,scale=Math.min(ONE,Math.sqrt(cfg['documents.pdf.maxPagePixels']/(x!*y!)))
  const wide=direction.value==='Landscape'
  w.value=String(Math.floor((wide?y!:x!)*scale));h.value=String(Math.floor((wide?x!:y!)*scale))
  refresh()
 }
 w.oninput=h.oninput=()=>{profile.value='Custom';direction.value=+w.value>+h.value?'Landscape':'Portrait'}
 el.querySelector('form')!.oninput=refresh
 refresh()
}
