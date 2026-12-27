import {ZERO,ONE,TWO,PCT,TURN_DEG,MAX_CHANNEL,RECENT_COLOR_LIMIT,defaults as cfg} from '../../L1/generated/registry.js'
import {each,choose,type Shelf} from '../../L4/library/catalog.js'
import {E,I,$} from './icons.js'
import {list} from './ui.js'
import type {Studio} from './ports.js'
import {sampleColor,dropperHint} from './sample-color.js'
import {channels,colorHex,toHex,toHsv,validColor} from './pigment.js'

export function colorPicker(lib:Shelf,view:Studio|undefined,title:string,color:string,accept:(hex:string)=>void){
 const initial=validColor(color)?color.toLowerCase():cfg['ui.theme.swatch1'].toLowerCase()
 const dialog=document.createElement('dialog')
 dialog.className='atlas-colors'
 dialog.setAttribute('aria-labelledby','palette-title')
 const get=<T extends HTMLElement=HTMLElement>(s:string)=>dialog.querySelector<T>(s)!
 const wells=lib.s.wells??[cfg['ui.theme.swatch1'],cfg['ui.theme.swatch2'],cfg['ui.theme.swatch3'],cfg['ui.theme.swatch4'],cfg['ui.theme.swatch5']]
 const history=choose((lib.s.recentColors??[]).slice(ZERO,RECENT_COLOR_LIMIT),validColor)
 const chips=(colors:string[],kind:string)=>list(colors,(tone,i)=>validColor(tone)?
  '<button type="button" class="chip" data-hex="'+tone.toLowerCase()+'" aria-label="'+kind+' '+(i+ONE)+' '+tone+'" style="--chip:'+tone+'"></button>':'')
 dialog.innerHTML='<div class="frame"><header><h2 id="palette-title">'+E(title)+'</h2><button type="button" class="icon" aria-label="Close color picker">'+I('close')+'</button></header>'+
  '<form><div class="sv" tabindex="0" aria-label="Saturation and brightness. Use the arrow keys to adjust." role="group"><i></i></div>'+
  '<input class="hue" type="range" aria-label="Hue" min="0" max="'+TURN_DEG+'" step="any">'+
  '<div class="color-values"><button type="button" class="original" aria-label="Restore original color"></button>'+
  '<button type="button" class="pipette" aria-label="Eyedropper" title="'+dropperHint(view)+'">'+I('dropper')+'</button>'+
  '<div class="hexbox"><span>#</span><input aria-label="Hex color" name="tone" maxlength="7" spellcheck="false" autocomplete="off"></div>'+
  '<div class="rgbbox" hidden>'+list(['Red','Green','Blue'],key=>'<input type="number" aria-label="'+key+'" min="0" max="'+MAX_CHANNEL+'" required>')+'</div>'+
  '<button type="button" class="format" aria-label="Switch color format">HEX</button></div>'+
  '<div class="color-row"><h3>Pen colors</h3><div>'+chips(wells,'Pen color')+'</div></div>'+
  '<div class="color-row recent-row"><h3>Recent colors</h3><div class="recent">'+(history.length?chips(history,'Recent color'):'<small>Colors you apply appear here.</small>')+'</div></div>'+
  '<output role="status"></output><div class="actions"><button type="button" class="btn">Cancel</button><button type="submit" class="primary">Use color</button></div></form></div>'
 const sv=get('.sv'),hue=get<HTMLInputElement>('.hue'),hex=get<HTMLInputElement>('[name=tone]')
 const rgb=Array.from(dialog.querySelectorAll<HTMLInputElement>('.rgbbox input'))
 const use=get<HTMLButtonElement>('.primary'),status=get<HTMLOutputElement>('output')
 const chipsAll=Array.from(dialog.querySelectorAll<HTMLButtonElement>('[data-hex]'))
 let tone=initial,hsv=toHsv(initial)
 function render(from=''){
  tone=toHex(hsv)
  dialog.style.setProperty('--before',initial);dialog.style.setProperty('--now',tone)
  sv.style.setProperty('--rainbow','hsl('+hsv.h+' 100% 50%)')
  const cursor=get('.sv i')
  cursor.style.left=hsv.s*PCT+'%';cursor.style.top=(ONE-hsv.v)*PCT+'%'
  hue.value=String(hsv.h)
  if(from!=='hex')hex.value=tone.slice(ONE).toUpperCase()
  const values=channels(tone)
  if(from!=='rgb')each(rgb,(input,i)=>input.value=String(values[i]))
  each(chipsAll,b=>b.ariaPressed=String(b.dataset.hex===tone))
  status.value='';use.disabled=false;hex.ariaInvalid='false'
 }
 function pick(value:string){
  if(!validColor(value))return
  hsv=toHsv(value,hsv.h);render()
 }
 const enter=(e:PointerEvent)=>{
  const box=sv.getBoundingClientRect()
  const unit=(v:number)=>Math.max(ZERO,Math.min(ONE,v))
  hsv.s=unit((e.clientX-box.left)/box.width);hsv.v=ONE-unit((e.clientY-box.top)/box.height)
  render()
 }
 sv.onpointerdown=e=>{if(e.isPrimary){sv.setPointerCapture(e.pointerId);enter(e)}}
 sv.onpointermove=e=>{if(sv.hasPointerCapture(e.pointerId))enter(e)}
 sv.onkeydown=e=>{
  if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key))return
  e.preventDefault()
  const step=ONE/PCT
  hsv.s=Math.min(ONE,Math.max(ZERO,hsv.s+(e.key==='ArrowRight'?step:e.key==='ArrowLeft'?-step:ZERO)))
  hsv.v=Math.min(ONE,Math.max(ZERO,hsv.v+(e.key==='ArrowUp'?step:e.key==='ArrowDown'?-step:ZERO)))
  render()
 }
 hue.oninput=()=>{hsv.h=hue.valueAsNumber;render()}
 get('.original').onclick=()=>pick(initial)
 each(chipsAll,b=>b.onclick=()=>pick(b.dataset.hex!))
 hex.onfocus=()=>hex.select()
 hex.oninput=()=>{
  const value='#'+hex.value.trim().replace(/^#/,'')
  if(!validColor(value)){use.disabled=true;hex.ariaInvalid='true';status.value='Enter six digits, for example 4065DB.';return}
  hsv=toHsv(value,hsv.h);render('hex')
 }
 each(rgb,input=>input.oninput=()=>{
  if(choose(rgb,item=>!item.validity.valid).length){use.disabled=true;status.value='Enter values from 0 to '+MAX_CHANNEL+'.';return}
  hsv=toHsv(colorHex(+rgb[ZERO]!.value,+rgb[ONE]!.value,+rgb[TWO]!.value),hsv.h);render('rgb')
 })
 const format=get('.format'),hexbox=get('.hexbox'),rgbbox=get('.rgbbox')
 format.onclick=()=>{
  hexbox.hidden=!hexbox.hidden;rgbbox.hidden=!hexbox.hidden
  format.textContent=hexbox.hidden?'RGB':'HEX';render()
 }
 const fail=()=>{status.value='Could not sample this color. Try another spot.'}
 get('.pipette').onclick=()=>{void sampleColor(view,dialog,pick,fail).catch(fail)}
 get('header button').onclick=get('.btn').onclick=()=>dialog.close()
 dialog.onclick=e=>{
  if(e.target!==dialog)return
  const r=dialog.getBoundingClientRect()
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close()
 }
 dialog.onclose=()=>dialog.remove()
 get<HTMLFormElement>('form').onsubmit=e=>{
  e.preventDefault()
  if(use.disabled)return
  dialog.close()
  accept(tone)
 }
 $('desk').append(dialog);render();dialog.showModal()
}

// Only committed colors enter the queue. Reusing a swatch refreshes its position.
export function rememberColor(lib:Shelf,hex:string){
 if(!validColor(hex))return
 const tone=hex.toLowerCase()
 lib.s.recentColors=[tone,...choose(lib.s.recentColors??[],c=>validColor(c)&&c.toLowerCase()!==tone)].slice(ZERO,RECENT_COLOR_LIMIT)
}
