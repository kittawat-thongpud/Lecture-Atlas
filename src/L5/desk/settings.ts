import {ZERO,ONE,defs,defaults as cfg,type Id,type Primitive} from '../../L1/generated/registry.js'
import {ConfigResolver} from '../../L1/config.js'
import {edit,preferenceStore} from '../../L1/preferences.js'
import {clock,each,choose,defaultAccent,type Shelf} from '../../L4/library/catalog.js'
import {settingsContext} from '../view.js'
import type {Form} from './ports.js'
import type {Editor} from './editor.js'
import {bindingPanel,readBindings} from './bindings.js'
import {field,modal,list,theme} from './ui.js'
import {E,I} from './icons.js'

const section=(icon:string,title:string,body:string)=>'<section><h3>'+I(icon)+title+'</h3><div class="pref-list">'+body+'</div></section>'
const label=(name:string,hint='')=>'<span>'+name+(hint?'<small>'+hint+'</small>':'')+'</span>'
const presets=()=>[cfg['ui.theme.swatch2'],defaultAccent,'#007868',cfg['ui.theme.swatch4'],cfg['ui.theme.swatch5']]
function appearance(lib:Shelf){
 const {s}=lib
 const cards=list(['system','light','dark'],value=>'<label class="theme-card"><input type="radio" name="theme" value="'+value+'" '+(s.theme===value?'checked':'')+'><span class="sample-'+value+'"><i></i></span><b>'+value+I('check')+'</b></label>')
 const chips=list(presets(),c=>'<button type="button" data-accent="'+c+'" style="--chip:'+c+'" aria-label="Accent '+c+'"></button>')
 return '<section><h3>'+I('palette')+'Appearance</h3><div class="theme-grid">'+cards+'</div>'+
  '<div class="pref-list"><div class="pref-accent">Accent color<div>'+chips+'<input type="color" name="accent" aria-label="Custom accent" value="'+E(s.accent)+'"></div></div></div></section>'
}
export async function userSettings(lib:Shelf,editor:Editor,form:Form){
 // Library and editor edit the same user layer. Keep finer overrides intact.
 const key=editor.hasPaper()?lib.current().p.inkKey??lib.current().p.id:'canvas'
 const db=preferenceStore(indexedDB,'local',key)
 const data=await db.load().finally(()=>db.close())
 const android=/Android/.test(navigator.userAgent)
 const resolver=new ConfigResolver(clock)
 const profile=settingsContext(android,data.layers)
 const current=resolver.resolve({...profile,layers:choose(data.layers,p=>p.scope==='UserGlobal')},ONE)
 const values=current.requested
 const prefs=new Map<Id,Primitive>()
 const choice=(id:Id,name:string,names:Record<string,string>,hint='')=>{
  prefs.set(id,values[id])
  return '<label>'+label(name,hint)+'<select name="'+id+'">'+list(Object.entries(names),([key,title])=>'<option value="'+key+'" '+(values[id]===key?'selected':'')+'>'+title+'</option>')+'</select></label>'
 }
 const toggle=(id:Id,name:string,hint='')=>{
  const checked=current.effective[id]===true||current.effective[id]==='on'
  prefs.set(id,checked)
  return '<label>'+label(name,hint)+'<input type="checkbox" role="switch" name="'+id+'" '+(checked?'checked':'')+'></label>'
 }
 const slider=(id:Id,name:string,unit:string)=>{
  prefs.set(id,values[id])
  const d=defs[id]
  return '<label class="pref-slider">'+label(name)+'<span><input type="range" name="'+id+'" min="'+d.min+'" max="'+d.max+'" step="'+d.step+'" value="'+values[id]+'"><output data-unit="'+unit+'">'+values[id]+unit+'</output></span></label>'
 }
 const ink=section('pen','Writing',
  toggle('input.stylus.penOnly','Draw with pen only','Use your fingers to pan and zoom.')+
  choice('tools.ink.defaultTool','Starting tool',{ball:'Pen',pencil:'Pencil',fountain:'Fountain pen',brush:'Brush',marker:'Highlighter'},'Used when you open a canvas or PDF.')+
  slider('render.inkVisuals.highlightOpacity','Highlighter opacity','%')+
  toggle('tools.eraser.highlighterOnly','Erase highlights only','Keep pen and pencil strokes intact.'))
 const shape=section('shapes','Shapes',
  toggle('tools.shape.recognition','Draw and hold','Pause at the end of a stroke to straighten a shape.')+
  slider('tools.shape.holdToShapeMs','Hold time',' ms'))
 const nav=section('touch','Gestures',
  toggle('input.gestures.twoFingerUndo','Two-finger tap to undo')+
  toggle('input.gestures.inertia','Smooth scrolling','Keep moving briefly after a swipe.')+
  slider('input.gestures.zoomStepPct','Zoom button step','%'))
 const layout=section('settings','Workspace',
  choice('ui.ux.toolbarLayout','Drawing toolbar',{left:'Left',centered:'Center',right:'Right',compact:'Compact'})+
  choice('ui.motion.reducedMotion','Reduce motion',{system:'Follow device',reduce:'On',off:'Off'}))
 const shortcuts='<section><h3>'+I('edit')+'Pen shortcuts</h3><p>Actions depend on the buttons and gestures your pen supports.</p>'+bindingPanel(lib)+'</section>'
 form('App settings','<div class="pref-scroll">'+appearance(lib)+ink+shape+nav+layout+shortcuts+'</div>','Apply',async()=>{
  const shortcuts=readBindings()
  const themeChoice=panel.querySelector<HTMLInputElement>('[name=theme]:checked')!.value as typeof lib.s.theme
  const accent=field('accent')
  let layers=data.layers
  function assign(id:Id,value:Primitive){layers=edit(layers,{scope:'UserGlobal',id,value},clock)}
  each(Array.from(prefs),([id,initial])=>{
   const el=control(id)
   const value=typeof initial==='boolean'?el.checked:typeof initial==='number'?Number(el.value):el.value
   if(value!==initial)assign(id,id==='input.stylus.penOnly'?(value?'on':'off'):value)
  })
  if(themeChoice!==values['ui.theme.mode'])assign('ui.theme.mode',themeChoice)
  if(accent.toLowerCase()!==values['ui.theme.accent'].toLowerCase())assign('ui.theme.accent',accent)
  const updated=layers!==data.layers
  const shortcutsChanged=choose(Object.keys(shortcuts),key=>shortcuts[key]!==lib.s.shortcuts?.[key]).length>ZERO
  // Validate the whole batch before draining the writer or publishing a revision.
  if(updated)resolver.resolve({...profile,layers},ONE)
  if(updated||shortcutsChanged)await editor.flush()
  if(updated){
   const store=preferenceStore(indexedDB,'local',key)
   const saved=await store.commit({revision:data.revision+ONE,layers}).finally(()=>store.close())
   if(!saved)throw Error('Settings changed in another window. Reopen settings to try again.')
  }
  Object.assign(lib.s,{shortcuts,theme:themeChoice,accent})
  theme(lib);await lib.save()
  if(updated||shortcutsChanged)await editor.refreshSettings()
 })
 const panel=modal()
 panel.className='preferences'
 const control=(id:string)=>panel.querySelector<HTMLInputElement>('[name="'+id+'"]')!
 const highlight=()=>{
  const input=control('accent')
  let matched=false
  each(Array.from(panel.querySelectorAll<HTMLButtonElement>('[data-accent]')),b=>{
   const selected=b.dataset.accent!.toLowerCase()===input.value
   b.ariaPressed=String(selected);matched||=selected
  })
  input.classList.toggle('custom',!matched)
 }
 each(Array.from(panel.querySelectorAll<HTMLButtonElement>('[data-accent]')),b=>{
  b.onclick=()=>{const input=control('accent');input.value=b.dataset.accent!;input.dataset.chosen='true';highlight()}
 })
 control('accent').oninput=highlight;highlight()
 const recognition=control('tools.shape.recognition')
 const shapes=()=>{control('tools.shape.holdToShapeMs').closest('label')!.hidden=!recognition.checked}
 recognition.onchange=shapes;shapes()
 each(Array.from(panel.querySelectorAll<HTMLInputElement>('[type=range]')),el=>{
  const output=el.nextElementSibling as HTMLOutputElement
  el.oninput=()=>{output.value=el.value+output.dataset.unit}
 })
}
