import {ZERO,ONE,TWO,HALF,defaults as cfg} from '../../L1/generated/registry.js'
import type {Studio} from './ports.js'
import {colorHex} from './pigment.js'

type NativePicker=new()=>{open():Promise<{sRGBHex:string}>}
const nativePicker=()=>(window as Window & {EyeDropper?:NativePicker}).EyeDropper
export const dropperHint=(view?:Studio)=>view?'Pick from page':nativePicker()?'Pick from screen':'Pick from image'

// Android WebView has no system pipette. Sample the editor's actual composite,
// including the paper, PDF, pictures and ink, without requesting screen access.
export async function sampleColor(view:Studio|undefined,owner:HTMLDialogElement,choose:(tone:string)=>void,fail:()=>void){
 const Picker=nativePicker()
 if(!view&&Picker){
  try{choose((await new Picker().open()).sRGBHex)}
  catch(e){if(!(e instanceof DOMException&&e.name==='AbortError'))fail()}
  return
 }
 let bitmap:HTMLCanvasElement
 if(view)bitmap=view.covers.exportPage()
 else{
  const input=document.createElement('input')
  input.type='file';input.accept='image/*'
  const file=await new Promise<File|undefined>(ok=>{
   input.onchange=()=>ok(input.files?.[ZERO]);input.oncancel=()=>ok(undefined);input.click()
  })
  if(!file||!owner.open)return
  const image=await createImageBitmap(file)
  try{
   const ratio=Math.min(ONE,Math.sqrt(cfg['render.media.maxDecodePixels']/(image.width*image.height)))
   bitmap=document.createElement('canvas')
   bitmap.width=Math.max(ONE,Math.round(image.width*ratio));bitmap.height=Math.max(ONE,Math.round(image.height*ratio))
   const ctx=bitmap.getContext('2d')!
   ctx.fillStyle='white';ctx.fillRect(ZERO,ZERO,bitmap.width,bitmap.height)
   ctx.drawImage(image,ZERO,ZERO,bitmap.width,bitmap.height)
  }finally{image.close()}
 }
 if(!owner.open){bitmap.width=ZERO;return}
 const overlay=document.createElement('dialog')
 overlay.className='atlas-sample';overlay.ariaLabel='Pick a color'
 overlay.innerHTML='<div class="pick-guide">Touch a color or drag to sample <button type="button">Cancel</button></div><output hidden></output>'
 const label=overlay.querySelector('output')!,guide=overlay.querySelector('div')!
 overlay.prepend(bitmap);owner.after(overlay)
 const context=bitmap.getContext('2d')!
 let id:number|undefined,box:DOMRect
 const finish=()=>{bitmap.width=ZERO;overlay.remove()}
 overlay.onclose=finish
 overlay.querySelector('button')!.onclick=()=>overlay.close()
 const point=(e:PointerEvent)=>{
  const x=Math.floor((e.clientX-box.left)*bitmap.width/box.width),y=Math.floor((e.clientY-box.top)*bitmap.height/box.height)
  if(x<ZERO||y<ZERO||x>=bitmap.width||y>=bitmap.height)return
  const bytes=context.getImageData(x,y,ONE,ONE).data
  return colorHex(bytes[ZERO]!,bytes[ONE]!,bytes[TWO]!)
 }
 const move=(e:PointerEvent)=>{
  if(e.pointerId!==id)return
  const hex=point(e)
  label.hidden=!hex
  if(!hex)return
  label.style.left=e.clientX+'px';label.style.top=e.clientY+'px'
  label.classList.toggle('below',e.clientY<innerHeight*HALF)
  label.style.setProperty('--chip',hex);label.value=hex.toUpperCase()
 }
 const cancel=()=>{id=undefined;label.hidden=true;guide.hidden=false}
 bitmap.onpointerdown=e=>{
  if(id!==undefined)return
  id=e.pointerId;box=bitmap.getBoundingClientRect()
  bitmap.setPointerCapture(id);guide.hidden=true;move(e)
 }
 bitmap.onpointermove=move;bitmap.onpointercancel=cancel
 bitmap.onpointerup=e=>{
  if(e.pointerId!==id)return
  const hex=point(e)
  if(!hex){cancel();return}
  overlay.close();choose(hex)
 }
 overlay.onclick=e=>{if(e.target===overlay)overlay.close()}
 overlay.showModal()
}
