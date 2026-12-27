import {ZERO,ONE} from '../../L1/generated/registry.js'
import {demand} from '../../L1/storage/db.js'
import {each,choose,type Shelf} from '../../L4/library/catalog.js'
import {list,field,select} from './ui.js'
import {E} from './icons.js'
import type {Studio} from './ports.js'

const defaults=()=>({doubleTap:'Toggle eraser',squeeze:'Toggle eraser',slideUp:'Increase width',slideDown:'Decrease width',primary:'Next pen',secondary:'Next color'})
const keys=()=>({'Toggle eraser':'E','Pen':'P','Select':'V','Undo':'Ctrl+Z','Redo':'Ctrl+Shift+Z','Delete':'Delete','Next page':'PageDown','Previous page':'PageUp','Next color':'C','Next pen':'B'})
export function bindingPanel(lib:Shelf){
 const gestures=['Off',...Object.keys(keys()),'Increase width','Decrease width']
 const names:Record<string,string>={doubleTap:'Double tap',squeeze:'Squeeze',slideUp:'Slide up',slideDown:'Slide down',primary:'First button',secondary:'Second button'}
 return '<div class="pref-list">'+
 list(Object.entries(defaults()),([k,v])=>select(names[k]!, 'pen-'+k,gestures,lib.s.shortcuts?.[k]??v))+
 list(['slideUp','slideDown'],(k,i)=>select('PDF · '+names[k],'pen-pdf'+k,gestures,lib.s.shortcuts?.['pdf'+k]??(i?'Next page':'Previous page')))+
 '</div><h3>Keyboard shortcuts</h3><p>Select an action and press a key. Escape clears the shortcut.</p><div class="pref-list">'+
 list(Object.entries(keys()),([k,v])=>'<label>'+k+'<input readonly data-hotkey name="key-'+k+'" value="'+E(lib.s.shortcuts?.[k]??v)+'"></label>')+'</div>'
}
export function readBindings(){
 const result:Record<string,string>={},used=new Set<string>(['Ctrl+C','Ctrl+V','Ctrl+X','Ctrl+K','Ctrl+Shift+T','Backspace'])
 each(Object.keys(keys()),k=>{
  const v=field('key-'+k)
  demand(!v||!used.has(v),'Shortcut already assigned: '+v)
  if(v)used.add(v)
  result[k]=v
 })
 each([...Object.keys(defaults()),'pdfslideUp','pdfslideDown'],k=>result[k]=field('pen-'+k))
 return result
}
function chord(e:KeyboardEvent){
 const key=e.code.startsWith('Key')?e.code.slice('Key'.length):e.code
 return (e.ctrlKey||e.metaKey?'Ctrl+':'')+(e.altKey?'Alt+':'')+(e.shiftKey?'Shift+':'')+key
}
export function listenDevices(){
 window.addEventListener('atlas-pen',e=>{
  const id=(e as CustomEvent<string>).detail
  if(id==='attached'||id==='detached')document.documentElement.dataset.stylus=id==='attached'?'seen':''
 })
 document.addEventListener('keydown',e=>{
  if(!(e.target instanceof HTMLInputElement)||!e.target.hasAttribute('data-hotkey')||e.key==='Tab')return
  e.preventDefault();e.stopImmediatePropagation()
  if(!['Shift','Control','Alt','Meta'].includes(e.key))e.target.value=e.key==='Escape'?'':chord(e)
 },true)
}
export function bindEditor(lib:Shelf,v:Studio,run:(cmd:string)=>void){
 const {signal}=v.scope,pen:Record<string,string>=defaults(),keyMap=Object.entries(keys()),saved=lib.s.shortcuts
 let lastPen='pen'
 const enabled=()=>!v.active()&&!document.querySelector('dialog:modal,input:focus,textarea:focus,select:focus,[contenteditable]:focus')&&!document.hidden
 const fire=(cmd:string)=>{
  const tool=(id:string)=>v.root.querySelector<HTMLButtonElement>('[data-tool="'+id+'"]')?.click()
  const now=v.tools.selected==='ball'?'pen':v.tools.selected
  if(cmd==='Toggle eraser'){
   if(now!=='erase'){lastPen=now;tool('erase')}else tool(lastPen)
  }else if(cmd==='Next pen'||cmd==='Next color'){
   const buttons=Array.from(v.root.querySelectorAll<HTMLButtonElement>(cmd==='Next pen'?'.dock [data-tool]:not([data-tool=erase])':'.wells button'))
   const index=buttons.indexOf(choose(buttons,b=>b.ariaPressed==='true')[ZERO]!)
   buttons[(index+ONE)%buttons.length]?.click()
  }else if(cmd==='Pen'){if(now!=='pen'||v.tools.route)tool('pen')}
  else if(cmd==='Increase width'||cmd==='Decrease width')v.tools.nudge(cmd==='Increase width'?ONE:-ONE)
  else if(cmd==='Select')run('select')
  else if(cmd==='Next page'||cmd==='Previous page')run(cmd==='Next page'?'next':'prev')
  else if(['Undo','Redo','Delete'].includes(cmd))run(cmd.toLowerCase())
 }
 window.addEventListener('atlas-pen',e=>{
  const id=(e as CustomEvent<string>).detail
  if(!enabled()||!Object.hasOwn(pen,id))return
  const pdf=lib.current().d.type==='PDF'&&id.startsWith('slide')
  fire(pdf?saved?.['pdf'+id]??(id==='slideUp'?'Previous page':'Next page'):saved?.[id]??pen[id]!)
 },{signal})
 document.addEventListener('keydown',e=>{
  if(!enabled()||e.isComposing)return
  const pressed=chord(e)
  const cmd=choose(keyMap,([k,def])=>(saved?.[k]??def)===pressed)[ZERO]
  const alias=pressed==='Ctrl+Y'&&(!saved||saved.Redo===undefined||saved.Redo===keys().Redo)
  if(cmd||alias){e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)fire(cmd?.[ZERO]??'Redo')}
 },{capture:true,signal})
}
