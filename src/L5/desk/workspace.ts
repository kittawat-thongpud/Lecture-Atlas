import {transform,Shelf,choose,makeGroup,entry,each,tab,add,clock,uuid,type Entry,type Kind,type Mode,type Tab} from '../../L4/library/catalog.js'
import {ZERO,ONE,defaults as cfg} from '../../L1/generated/registry.js'
import {demand} from '../../L1/storage/db.js'
import {wakeDeadline} from '../../L1/scheduler.js'
import {native} from '../native.js'
import type {Ports} from './ports.js'
import {colorPicker,rememberColor} from './palette.js'
import {Editor} from './editor.js'
import {Imports} from './imports.js'
import {protect} from './checkpoint.js'
import {Pairing} from './pairing.js'
import {backup} from './archive.js'
import {$,E,I,kind} from './icons.js'
import {LibraryView,frame,show,modal,assets,cover,field,input,select,button,cmd,item,list,notice,glyph} from './ui.js'

import {listenDevices} from './bindings.js'
import {userSettings} from './settings.js'
export async function workspace(ports:Ports){
 listenDevices()
 const setup=native(window,clock)
 const lib=await Shelf.open(),{s}=lib,ui=new LibraryView(lib),tell=notice()
 if(await protect(lib,setup,tell))return
 const desk=$('desk'),panel=modal()
 let locked=false,cancelCards:(()=>void)|undefined,apply:(()=>Promise<void>)|undefined
 panel.addEventListener('close',()=>{
  if(!panel.open){apply=undefined;panel.replaceChildren();cancelCards?.()}
 })
 function warn(e:unknown){
  tell(String(e))
  if(panel.open){
   const label=document.createElement('p');label.className='danger';label.textContent=String(e);panel.querySelector('form')?.append(label)
  }else{
   $('toast').hidden=true
   show('Action could not finish','<p>'+E(e)+'</p>'+cmd('retry','restore','Retry save'))
  }
 }
 async function run(task:()=>Promise<void>){
  if(locked)return
  locked=true;activity();desk.setAttribute('aria-busy','true')
  try{await task()}catch(e){warn(e)}finally{locked=false;activity();desk.setAttribute('aria-busy','false')}
 }
 function form(title:string,body:string,caption:string,fn:()=>Promise<void>){
  show(title,body,caption);apply=fn
 }
 const editor=new Editor(lib,setup,ports,form,rename,warn,tell,async task=>{if(!locked)await execute(task)})
 // Page turns, pen strokes and gestures share one busy signal. Postpone
 // projections and the optional device copy, never the journal.
 const contacts=new Set<number>()
 function activity(){
  const active=locked||contacts.size>ZERO
  editor.interaction(active)
  lib.interaction?.(active)
 }
 document.addEventListener('pointerdown',e=>{contacts.add(e.pointerId);activity()},{capture:true,passive:true})
 const up=(e:PointerEvent)=>{contacts.delete(e.pointerId);activity()}
 document.addEventListener('pointerup',up,true)
 document.addEventListener('pointercancel',up,true)
 document.addEventListener('wheel',activity,{capture:true,passive:true})
 window.addEventListener('blur',()=>{contacts.clear();activity()})
 document.addEventListener('applied-color',e=>{
  if(!(e.target instanceof HTMLDialogElement)||!e.target.matches('.plugin-settings'))return
  rememberColor(lib,(e as CustomEvent<string>).detail)
  void lib.save().catch(warn)
 })
 document.addEventListener('click',e=>{
  const target=e.target
  if(!(target instanceof HTMLInputElement)||target.type!=='color'||target.disabled||!target.closest('#panel,.plugin-settings'))return
  e.preventDefault()
  const title=target.getAttribute('aria-label')||target.closest('label')?.textContent?.trim()||'Choose color'
  colorPicker(lib,editor.view,title,target.value,tone=>{
   target.value=tone;target.dataset.chosen='true'
   target.dispatchEvent(new Event('input',{bubbles:true}));target.dispatchEvent(new Event('change',{bubbles:true}))
  })
 })
 const pair=new Pairing(lib,form,draw,tell)
 const imports=new Imports(lib,ports,warn,async()=>{await draw()})
 async function draw(){
  cancelCards?.();ui.stopGrid()
  if(s.mode==='pages')s.mode='read'
  frame(lib)
  drawInlineName()
  $('main').replaceChildren();$('main').scrollTop=ZERO
  const ink=(s.mode==='read'||s.mode==='long')&&!!lib.active&&!['Note','HTML'].includes(lib.current().d.type)
  desk.classList.toggle('drawing',ink);$('app').hidden=!ink
  if(s.mode==='read'||s.mode==='long'){
   if(!lib.active||!lib.doc(lib.active.id)){s.mode='library';ui.draw();return}
   await editor.show()
  }else ui.draw()
 }
 async function change(fn:()=>void,browse=false,library=false){
  await editor.leave(library)
  fn();document.body.classList.remove('focusPage');ui.clear()
  await lib.save()
  await draw()
  if(browse)$('lookup')?.focus()
 }
 function groupEdit(id:string){
  const o=id?lib.group(id):undefined
  form(o?'Edit tab group':'New tab group',input('Group name',o?.title??'')+input('Color',o?.color??s.accent,'color','color')+
   (o&&s.groups.length>ONE?item('deleteGroup','trash','Delete group',id):''),o?'Save':'Create group',async()=>{
    const name=field('name').trim(),color=field('color')
    demand(name,'Enter a name')
    await change(()=>{
     if(o){o.title=name;o.color=color}
     else{const group=makeGroup(name,color);add(s.groups,group);s.group=group.id;s.mode='overview'}
    })
   })
 }
 function drawInlineName(){
  if(lib.inline)$('strip').innerHTML=cmd('exitCard','back','Return to Board')+'<span class="sep"></span>'+kind(lib.current().d,true)+'<strong class="clip">'+E(lib.current().d.title)+'</strong>'
 }
 function details(d:Entry){
  const folder=d.type==='Folder'
  const actions=d.trash?item('recover','restore','Restore',d.id)+item('purge','trash','Delete permanently',d.id):
   item('edit','edit',folder?'Folder appearance':'Rename and tags',d.id)+
   item('fav','star',d.fav?'Remove favorite':'Add favorite',d.id)+
   (folder?'':item('share','group','Add to tab group',d.id)+item('references','link','Links and backlinks',d.id)+item('collaborate','link','Share and comment',d.id))+
   item('move','folder','Move to folder',d.id)+item('trash','trash','Move to Trash',d.id)+cmd('open','open','Open',d.id,'primary')
  show(d.title,`<div class="detailCover">${cover(d)}</div><p>${E(d.type)} ${folder?'':' · '+d.pages.length+' page(s)'} · ${new Date(d.modified).toLocaleString()}<br>Library ${list(lib.parents(d).reverse(),x=>' / '+E(x.title))}<br>${list(d.tags,t=>' #'+E(t))}</p>${actions}`)
  cancelCards?.();cancelCards=assets(lib,panel)
 }
 function rename(d:Entry){
  const folder=d.type==='Folder'
  const tags=new Set<string>()
  each(s.docs,x=>each(x.tags,t=>tags.add(t)))
  form(folder?'Folder appearance':'Document details',input('Name',d.title)+
   `<label>Tags · separate with commas<input type="text" name="tags" list="tags" value="${E(d.tags.join(', '))}"></label><datalist id="tags">${list(Array.from(tags),t=>'<option>'+E(t)+'</option>')}</datalist>`+
   (folder?input('Color',d.color||'#faedce','color','color')+'<label>Cover image<input name="cover" type="file" accept="image/*"></label><label>Folder background<input name="wallpaper" type="file" accept="image/*"></label><label><input name="reset" type="checkbox"> Use default appearance</label>':''),'Save',async()=>{
    const name=field('name').trim();demand(name,'Enter a name')
    const f=panel.querySelector<HTMLInputElement>('[name=cover]')?.files?.[ZERO]
    const files=new Map<string,Blob>()
    if(folder){
     const reset=panel.querySelector<HTMLInputElement>('[name=reset]')!.checked
     d.color=reset?'':field('color')
     const wallpaper=panel.querySelector<HTMLInputElement>('[name=wallpaper]')!.files?.[ZERO]
     if(reset){d.cover='';d.wallpaper=''}
     else if(wallpaper){d.wallpaper=uuid();files.set(d.wallpaper,wallpaper)}
     if(reset)d.cover=''
     else if(f){d.cover='cover/'+d.id;files.set(d.cover,f)}
    }
    d.title=name;d.tags=Array.from(new Set(choose(field('tags').split(/\s*,\s*/),v=>!!v.trim())))
    await lib.save(files);frame(lib)
    if(s.mode==='read'||s.mode==='long'){editor.rename();if(lib.inline)drawInlineName()}
    else await draw()
   })
 }
 async function create(type:Kind,name:string){
  demand(name.trim(),'Enter a name')
  const d=entry(type,name.trim(),s.folder)
  if(type==='Canvas')Object.assign(d.pages[ZERO]!,s.paper)
  await change(()=>{add(s.docs,d);if(type!=='Folder')lib.openTab(d);else s.mode='library'})
 }
 async function share(id:string,groupId:string){
  const d=lib.doc(id)!,g=lib.group(groupId)!
  if(!choose(g.tabs,t=>t.id===id).length){
   add(g.tabs,tab(d,choose(lib.g.tabs,t=>t.id===id)[ZERO]?.page),cfg['runtime.limits.maxQueueDepth'])
   g.last ||= id
   await lib.save();frame(lib);tell('Added to '+g.title)
  }else tell('Already open in '+g.title)
 }
 async function action(a:string,id:string){
  const d=lib.doc(id)!
  if(a==='side'){drawer();return}
  if(a==='go'&&id==='pages')return editor.action('pages','',change)
  if(a==='dismiss'){panel.close();return}
  if(a==='retry'){panel.close();await editor.flush();await lib.save();tell('Saved');return}
  if(a==='submit'&&apply){
   const fn=apply;apply=undefined
   const changed=Array.from(panel.querySelectorAll<HTMLInputElement>('input[type=color][data-chosen]'))
   try{await fn()}catch(e){apply=fn;throw e}
   if(!apply)panel.close()
   if(changed.length){
    each(changed,c=>rememberColor(lib,c.value))
    await lib.save()
   }
   return
  }
  if(a==='pick'||a==='inspect'||a==='batch'||a==='returnGrid'||a==='loadFiles'){await imports.action(a,id);return}
  panel.close();apply=undefined
  if(desk.classList.contains('drawer'))drawer(false)
  if(lib.inline&&(a==='exitCard'||a==='back'||a==='go'&&id==='library'))return change(()=>{lib.inline=undefined;s.mode='read'})
  if((lib.inline&&['jump','open'].includes(a))||(a==='jump'&&s.mode!=='read'&&s.mode!=='long'))return change(()=>{const [key,page]=id.split('|'),doc=lib.doc(key!);demand(doc&&!doc.trash,'Unavailable reference');lib.inline=undefined;lib.openTab(doc,page)})
  if(a==='inline'){
   const [key,p]=id.split('|'),doc=lib.doc(key!)
   demand(doc&&!doc.trash&&doc.type!=='Board','Source unavailable')
   return change(()=>{lib.inline={...tab(doc,lib.pageOf(doc,p).id),key:'inline-'+doc.id};s.mode='read'})
  }
  if(a==='go'&&(id==='long'||id==='read')&&editor.hasPaper())return editor.layout(id==='long')
  switch(a){
   case 'go':case 'browse':case 'parent':return change(()=>{
    s.mode=a==='go'?id as Mode:'library'
    if(a==='parent'||a==='go'&&id==='library')s.folder=id==='library'?'':id
   },a==='browse',a==='go'&&id==='library')
   case 'open':return change(()=>{
    if(d.type==='Folder'){s.folder=d.id;s.mode='library'}
    else{
     const term=ui.query.trim().toLowerCase()
     const match=term?choose(d.pages,o=>[o.text,o.ocr,...transform(o.items,x=>x.value+' '+(x.tag??''))].join(' ').toLowerCase().includes(term))[ZERO]:undefined
     lib.openTab(d,match?.id)
    }
   })
   case 'close':return change(()=>lib.closeTab(id))
   case 'reopen':return change(()=>{
    const t=s.closed[Number(id)]!,owner=lib.doc(t.id)
    demand(owner&&!owner.trash,'Restore the document from Trash first')
    s.closed=choose(s.closed,o=>o!==t)
    if(lib.group(t.g))s.group=t.g
    else tell('Original group deleted. Opened in '+lib.g.title)
    lib.openTab(owner,t.page);Object.assign(lib.active!,t);s.mode=t.continuous?'long':'read'
   })
   case 'group':case 'resume':return change(()=>{
    s.group=id
    if(a==='resume'&&lib.active)lib.openTab(lib.doc(lib.active.id)!)
    else s.mode='overview'
   })
   case 'type':ui.type=id;ui.draw();return
   case 'layout':s.layout=id;ui.draw();await lib.save();return
   case 'new':show('New',list(['Note','HTML','Canvas','Board','Folder'],type=>button('create','','New '+type,type,'item',kind({type})+'New '+type))+item('import','import','Import PDF or files'));return
   case 'create':form('New '+id,input('Name','Untitled '+id),'Create',()=>create(id as Kind,field('name')));return
   case 'groupEdit':groupEdit(id);return
   case 'deleteGroup':form('Delete group?','<p>Tabs will close. Your files stay in Library.</p>','Delete group',()=>change(()=>{
    s.groups=choose(s.groups,g=>g.id!==id);if(s.group===id)s.group=s.groups[ZERO]!.id;s.mode='overview'
   }));return
   case 'details':details(d);return
   case 'edit':rename(d);return
   case 'move':show('Move to folder',item('put','folder','Library',id+'|')+list(s.docs,o=>o.type==='Folder'&&!o.trash&&o!==d&&!lib.parents(o).includes(d)?item('put','folder',o.title,id+'|'+o.id):''));return
   case 'put':{const [from,to]=id.split('|');return change(()=>lib.move(lib.doc(from!)!,to!))}
   case 'share':show('Add to tab group',list(s.groups,g=>button('addTab','',g.title,id+'|'+g.id,'item',glyph(g)+E(g.title))));return
   case 'addTab':{const [from,to]=id.split('|');return share(from!,to!)}
   case 'fav':d.fav=!d.fav;await lib.save();if(document.getElementById('results'))ui.results();else tell(d.fav?'Added to favorites':'Removed from favorites');return
   case 'trash':case 'purge':form(a==='trash'?'Move to Trash?':'Delete permanently?',`<p>${E(d.title)}${d.type==='Folder'?' and everything inside':''}</p>`,a==='trash'?'Move to Trash':'Delete permanently',async()=>{
    if(a==='trash')return change(()=>lib.trash(d,false))
    await lib.purge(id);await draw()
   });return
   case 'recover':return change(()=>lib.trash(d,true))
   case 'settings':case 'configure':return userSettings(lib,editor,form)
   case 'import':await change(()=>{s.mode='library'});imports.openPicker();return
   case 'sync':case 'collaborate':
    if(s.mode!=='library')await change(()=>{s.mode='library'})
    return a==='sync'?pair.connect():pair.sharing(d)
   case 'revoke':return pair.revoke(d)
   case 'disconnect':return pair.disconnect()
   case 'comment':return pair.comment(d)
   case 'copyLink':await navigator.clipboard.writeText(id);tell('Link copied');return
   case 'backup':await editor.flush();return backup(setup,lib,tell,warn,ports)
   default:await editor.action(a,id,change)
  }
 }
 function drawer(show?:boolean){
  if(matchMedia('(max-width:900px)').matches||desk.classList.contains('drawing')){
   const open=show??!desk.classList.contains('drawer')
   desk.classList.toggle('drawer',open);desk.querySelector<HTMLElement>('.work')!.inert=open;$('app').inert=open
  }else desk.classList.toggle('fold',show===undefined?!desk.classList.contains('fold'):!show)
 }
 let pending:(()=>Promise<void>)|undefined
 async function execute(task:()=>Promise<void>){
  if(locked){pending=task;return}
  await run(task)
  if(pending){const next=pending;pending=undefined;await run(next);pending=undefined}
 }
 function dispatch(a:string,id=''){if(a==='dismiss'){panel.close();apply=undefined;return}if(!locked||['open','go','back','browse','page'].includes(a))void execute(()=>action(a,id))}
 desk.addEventListener('click',e=>{
  const b=(e.target as HTMLElement).closest<HTMLElement>('[data-do]')
  if(!b||b.matches(':disabled'))return
  dispatch(b.dataset.do!,b.dataset.id)
 })
 panel.onsubmit=e=>{e.preventDefault();dispatch('submit')}
 panel.onclick=e=>{if(e.target===panel)panel.close()}
 desk.oncontextmenu=e=>{
  const el=(e.target as HTMLElement).closest<HTMLElement>('[data-entry],[data-tab],[data-page]')
  if(!el)return
  e.preventDefault()
  dispatch(el.dataset.page?'pageMenu':'details',el.dataset.entry??el.dataset.tab??el.dataset.page)
 }
 const back=()=>{
  if(desk.classList.contains('drawer'))drawer(false)
  else if(lib.inline&&(s.mode==='read'||s.mode==='long'))dispatch('exitCard')
  else if((s.mode==='read'||s.mode==='long')&&s.trail.length)dispatch('back')
  else if(s.mode==='pages')dispatch('go','read')
  else if(s.mode==='library'&&s.folder)dispatch('parent',lib.doc(s.folder)?.parent)
  else dispatch('go','library')
 }
 let cut=''
 document.addEventListener('keydown',e=>{
  if(document.querySelector('dialog:modal')||e.isComposing)return
  if(e.key==='Escape'){cut='';back();return}
  if((s.mode==='library'||s.mode==='fav'||s.mode==='recent')&&(e.ctrlKey||e.metaKey)&&!(e.target as HTMLElement).closest('input,textarea,[contenteditable]')){
   const id=(e.target as HTMLElement).closest<HTMLElement>('[data-entry]')?.dataset.entry
   if(id&&e.key.toLowerCase()==='x'){e.preventDefault();cut=id;tell('Cut · Open a folder and paste');return}
   if(cut&&e.key.toLowerCase()==='v'){
    e.preventDefault();const doc=lib.doc(cut);cut=''
    if(doc&&!doc.trash)dispatch('put',doc.id+'|'+s.folder)
    return
   }
  }
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();dispatch('browse')}
  if(e.ctrlKey&&e.shiftKey&&e.key.toLowerCase()==='t'&&s.closed.length){e.preventDefault();dispatch('reopen',String(ZERO))}
 })
 window.addEventListener('atlas-back',()=>{const top=document.querySelector<HTMLDialogElement>('dialog:modal');if(top)top.requestClose();else back()})
 gestures(lib,drawer,dispatch,change)
 await draw()
}
function gestures(lib:Shelf,drawer:(show:boolean)=>void,dispatch:(a:string,id:string)=>void,change:(f:()=>void)=>Promise<void>){
 const desk=$('desk')
 let source:HTMLElement|undefined,start:PointerEvent|undefined,ghost:HTMLElement|undefined,target:HTMLElement|undefined,stop:(()=>void)|undefined
 function reset(){
  stop?.();ghost?.remove();target?.classList.remove('drop')
  source=target=ghost=start=undefined
 }
 function aim(x:number,y:number){
  target?.classList.remove('drop')
  target=document.elementFromPoint(x,y)?.closest<HTMLElement>('[data-group],[data-tab],[data-folder],[data-page]')??undefined
  target?.classList.add('drop')
  if(ghost)ghost.style.transform='translate('+x+'px,'+y+'px) translate(-50%,-50%)'
 }
 function drop(){
  const a=source?.dataset,b=target?.dataset
  reset()
  if(!a||!b)return
  if(a.entry&&b.folder!==undefined)dispatch('put',a.entry+'|'+b.folder)
  if(a.tab&&b.group)dispatch('addTab',a.tab+'|'+b.group)
  if(a.page&&b.page&&a.page!==b.page)dispatch('reorder',a.page+'|'+b.page)
  if(a.tab&&b.tab)void change(()=>{
   const g=lib.g,from=choose(g.tabs,t=>t.id===a.tab)[ZERO]!,to=choose(g.tabs,t=>t.id===b.tab)[ZERO]!
   const i=g.tabs.indexOf(to),other=choose(g.tabs,t=>t!==from)
   g.tabs=[...other.slice(ZERO,i),from,...other.slice(i)]
  })
 }
 desk.ondragstart=e=>{
  source=(e.target as HTMLElement).closest<HTMLElement>('[draggable=true]')??undefined
  if(!source){e.preventDefault();return}
  e.dataTransfer?.setData('text/plain',source.textContent??'')
 }
 desk.ondragover=e=>{if(source){e.preventDefault();aim(e.clientX,e.clientY)}}
 desk.ondrop=e=>{e.preventDefault();drop()};desk.ondragend=reset
 desk.onpointerdown=e=>{
  if(e.pointerType!=='touch'||modal().open&&!modal().classList.contains('page-picker'))return
  start=e
  const el=(e.target as HTMLElement).closest<HTMLElement>('[draggable=true]')
  if(!el)return
  stop=wakeDeadline(cfg['input.gestures.holdMs'],()=>{
   source=el;el.setPointerCapture(e.pointerId)
   ghost=document.createElement('span');ghost.className='ghost';ghost.textContent=el.textContent;(el.closest('dialog')??desk).append(ghost);aim(e.clientX,e.clientY)
  })
 }
 desk.onpointermove=e=>{
  if(ghost)aim(e.clientX,e.clientY)
  else if(start&&Math.abs(start.clientY-e.clientY)>cfg['input.gestures.dragSlopPx'])stop?.()
 }
 desk.onpointercancel=reset
 desk.onpointerup=e=>{
  if(ghost){
   e.preventDefault()
   if(target===source&&source?.dataset.page)dispatch('pageMenu',source.dataset.page)
   else if(target===source&&source?.dataset.entry)dispatch('details',source.dataset.entry)
   else drop()
  }
  else if(start&&!modal().open){
   const dx=e.clientX-start.clientX,limit=cfg['input.gestures.sidebarSwipePx']
   if(Math.abs(dx)>limit&&Math.abs(dx)>Math.abs(e.clientY-start.clientY)&&(start.clientX<limit||$('side').contains(start.target as Node)))drawer(dx>ZERO)
  }
  reset()
 }
}
