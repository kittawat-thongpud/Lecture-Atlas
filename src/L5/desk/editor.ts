import {textLayer} from './pdftext.js'
import {htmlPreview} from './ui.js'
import {ZERO,ONE,HALF,defaults as cfg} from '../../L1/generated/registry.js'
import {demand} from '../../L1/storage/db.js'
import {Shelf,page,add,clock,uuid,choose,transform,each,type Entry,type Link,type Page} from '../../L4/library/catalog.js'
import {wakeDeadline} from '../../L1/scheduler.js'
import {boot} from '../composer.js'
import type {native} from '../native.js'
import type {Bundle} from '../pilots.js'
import {outline,type OpenPdf} from '../reader.js'
import {upload,range,raster,asBlob} from './imports.js'
import {Objects} from './objects.js'
import {output} from './output.js'
import {list,cmd,button,input,item,field,show,modal} from './ui.js'
import {$,I,E,kind} from './icons.js'
import {appendPdf,duplicate} from './pages.js'
import type {Ports,Studio,Form,Change,Report} from './ports.js'
import {pagePicker,pager,menuButtons,optionsMenu,insertMenu} from './menus.js'
import {pageSettings} from './page-setup.js'
import {freezeRails,PageWindow} from './page-window.js'
import {openingPen} from './turn-ink.js'
import {Continuous,type Location} from './continuous.js'
export class Editor{
 private readonly cache:PageWindow
 private flow:Continuous|undefined
 private memory:{key:string;tools:ReturnType<Studio['tools']['snapshot']>;select:boolean;zoom:number;reading:boolean;guide:Studio['tools']['guide']}|undefined
 private studio:Awaited<ReturnType<typeof boot>>|undefined
 private objects:Objects|undefined
 private cleanup:(()=>void)|undefined
 private later:(()=>void)|undefined
 private undo=new Map<string,Page[][]>()
 private update:(()=>void)|undefined
 private resumeSlide=''
 private invalidate=false
 constructor(readonly lib:Shelf,readonly setup:ReturnType<typeof native>,readonly ports:Ports,readonly form:Form,readonly editName:(doc:Entry)=>void,readonly warn:Report,readonly tell:(s:string)=>void,private run:(task:()=>Promise<void>)=>Promise<void>){this.cache=new PageWindow(lib,ports.openPdf,warn)}
 interaction(active:boolean){this.cache.interaction(active)}
 get view(){return this.studio?.view}
 hasPaper(){return !!this.studio}
 private strip(){
  return new Continuous(this.lib,this.cache,(p,where)=>this.turn(p,where),this.run,this.warn)
 }
 async layout(long:boolean){
  const {lib,studio}=this
  if(!studio||!!this.flow===long)return
  const {t}=lib.current()
  if(long){
   this.flow=this.strip()
   this.flow.attach(studio.view)
  }else{
   this.flow?.close();this.flow=undefined
   this.neighbours(studio.view)
   if(studio.view.cam.y>innerHeight||studio.view.cam.y+lib.current().p.h*studio.view.cam.zoom<ZERO)studio.view.reset()
  }
  lib.s.mode=long?'long':'read';t.continuous=long
  await lib.save()
 }
 private remember(){
  const view=this.studio?.view
  if(!view)return
  this.memory={key:this.lib.current().t.key,tools:view.tools.snapshot(),select:view.root.classList.contains('selecting'),
   zoom:view.cam.zoom,reading:view.root.classList.contains('readingOnly'),guide:view.tools.guide}
 }
 private async turn(p:Page,where:Location){
  const {lib}=this,{p:prior}=lib.current()
  if(!this.flow||prior===p)return
  await this.flush(true)
  await this.flow.freeze()
  const base=await this.base(p)
  this.cache.park(await this.studio!.view.parkInk())
  this.cache.focus(p)
  const services=this.studio!.view.services
  await services.pageTurn(()=>this.remount(p,where,base,services))
  await lib.save()
 }
 async refreshSettings(){
  if(!this.studio){this.cache.close();return}
  const {p}=this.lib.current(),{x,y,zoom}=this.studio.view.cam
  await this.remount(p,{x,y,zoom},await this.base(p))
 }
 private async remount(p:Page,where:Location|undefined,base:Awaited<ReturnType<Editor['base']>>,application?:Studio['services']){
  const {t,d}=this.lib.current()
  this.remember()
  await this.studio?.dispose()
  this.studio=undefined;this.objects=undefined
  t.page=p.id
  const bar=$('main').querySelector('.pageBar')!
  bar.outerHTML=pager(d,p)
  $('context').replaceChildren()
  await this.sheet(base,where,application)
 }

 rename(){
  const {d}=this.lib.current()
  const label=document.querySelector('#app header strong,#main .docTitle')
  if(label)label.textContent=d.title
 }
 async flush(turn=false){
  this.later?.();this.later=undefined
  await this.studio?.drain()
  if(this.update){this.update();await this.lib.save()}
  await this.cache.barrier(turn)
  if(this.objects)await this.objects.flush(turn)
 }
 async leave(library=false){
  await this.flush()
  this.remember()
  this.flow?.close();this.flow=undefined
  const studio=this.studio
  if(studio&&library&&this.lib.current().d.type==='Canvas'){
   const {view}=studio
   this.cache.park(await view.parkInk())
   await view.services.pageTurn(()=>studio.dispose(),true)
   this.cache.suspend(this.lib.current().d,view.services)
  }else if(studio){
   await studio.dispose()
   this.cache.close()
  }
  this.objects=undefined;this.studio=undefined
  this.cleanup?.();this.cleanup=undefined;this.update=undefined
 }
 private linkLabel(link:Link){
  const target=this.lib.doc(link.doc)
  if(!target||target.trash)return link.label+' (unavailable)'
  const page=pageByTarget(target,link.page)
  return target.title+(page?' · '+(target.pages.indexOf(page)+ONE):' (page removed)')
 }
 private async links(d:Entry){
  show('Links and backlinks',`<p>Linked from</p>${list(this.lib.s.docs,x=>(choose(x.links,r=>r.doc===d.id).length||choose(x.pages,p=>choose(p.items,o=>o.kind==='Card'&&o.value===d.id).length>ZERO).length)&&!x.trash?item('open','link',x.title,x.id):'')}<p>Open a reference</p>${list(d.links,l=>item('jump','open',l.label,l.doc+'|'+l.page))}`)
 }
 private writing(d:Entry){
  const html=d.type==='HTML',t=this.lib.active!
  $('main').innerHTML=`<div class="writing"><div class="toolbar">${kind(d)}${button('edit','',d.title,d.id,'docTitle clip')}${button('textUndo','restore','Undo')}${button('textRedo','right','Redo')}<span class="flex"></span>${html?button('source','list','Show or hide source')+button('reload','restore','Reload preview'):''}${menuButtons()}</div>
   <div class="references"></div><div class="compose"><textarea id="body" placeholder="${html?'Write HTML here…':'Start writing…'}" aria-label="Document content"></textarea>${html?'<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" title="HTML preview"></iframe>':''}</div></div>`
  const area=$('body') as HTMLTextAreaElement,frame=$('main').querySelector('iframe')
  area.value=d.body;area.scrollTop=t.scroll
  const render=()=>{
   if(frame)frame.srcdoc=htmlPreview(d.body,frame.dataset.origin)
  }
  const populate=()=>{
   $('main').querySelector('.references')!.innerHTML=list(d.links,l=>cmd('jump','link',this.linkLabel(l),l.doc+'|'+l.page,'btn'))
  }
  populate();render()
  this.update=()=>{d.body=area.value;t.scroll=area.scrollTop}
  const save=()=>{this.later?.();this.update?.();void this.lib.save().catch(this.warn)}
  const hide=()=>{if(document.hidden)save()}
  document.addEventListener('visibilitychange',hide);window.addEventListener('pagehide',save)
  this.cleanup=()=>{document.removeEventListener('visibilitychange',hide);window.removeEventListener('pagehide',save)}
  area.maxLength=cfg[html?'documents.html.maxSourceBytes':'documents.note.maxTextBytes']
  area.oninput=()=>{
   d.body=area.value;d.modified=Date.now()
   this.later?.();this.later=wakeDeadline(cfg['documents.html.previewDelayMs'],()=>{render();save()})
  }
 }
 private base(p:Page){return this.cache.base(p)}
 private neighbours(view:Studio){
  const {d,p}=this.lib.current(),index=d.pages.indexOf(p)
  this.cache.range(index,index,view.snapshot.effective)
 }
 private async covered(p:Page,open:()=>Promise<void>){
  const app=$('app'),cover=document.createElement('div'),root=this.studio?.view.root
  cover.className='continuous page-curtain';cover.style.backgroundColor=p.paper
  cover.inert=true;app.before(cover)
  const rails=root?freezeRails(root,app):undefined
  app.classList.add('stacked','switching-page','opening-page')
  const handoff=this.lib.current().d.type==='Canvas'?openingPen(app,p,this.studio?.view,rails):undefined
  void this.cache.show(p,cover).catch(this.warn)
  let ready:Studio|undefined
  try{await open();ready=this.studio?.view;ready?.present()}
  finally{
   cover.remove();rails?.remove();app.classList.remove('switching-page','opening-page')
   if(!this.flow)app.classList.remove('stacked')
   handoff?.(ready)
  }
 }
 private async go(p:Page,single:boolean,insertAfter?:Page){
  const {lib,studio}=this
  if(!studio)return
  if(single&&this.flow)await this.layout(false)
  if(p===lib.current().p)return
  const services=studio.view.services
  await this.covered(p,async()=>{
   await this.flush(true)
   const base=await this.base(p)
   if(insertAfter){
    const {d}=lib.current(),n=d.pages.indexOf(insertAfter)+ONE
    this.snapshot(d)
    d.pages=[...d.pages.slice(ZERO,n),p,...d.pages.slice(n)]
   }
   if(this.flow&&insertAfter){
    this.flow.close()
    lib.current().t.page=p.id
    this.flow=this.strip()
    $('app').classList.add('switching-page')
   }
   this.cache.park(await studio.view.parkInk())
   this.cache.focus(p)
   await services.pageTurn(()=>this.remount(p,undefined,base,services))
   await lib.save()
  })
 }
 async show(){
  const {lib}=this,{d,p,t}=lib.current()
  const app=this.cache.resume(d)
  if(d.type==='HTML'||d.type==='Note'){this.writing(d);return}
  $('main').innerHTML=`<div class="editBar">${menuButtons()}</div>${pager(d,p)}<div id="context"></div>`
  if(lib.s.mode==='long'&&d.type!=='Board'){this.flow=this.strip();t.continuous=true}
  this.cache.focus(p)
  const load=async()=>this.sheet(await this.base(p),undefined,app)
  const open=()=>app?app.pageTurn(load):load()
  if(d.type!=='Board')await this.covered(p,open)
  else await open()
 }
 private async sheet(base:Awaited<ReturnType<Editor['base']>>,where?:Location,application?:Studio['services']){
  const {lib}=this,{d,p,t}=lib.current(),board=d.type==='Board'
  let memory=this.memory?.key===t.key?this.memory:undefined
  this.memory=undefined
  const ready=(view:Studio)=>{
   view.root.classList.toggle('board',board)
   const label=view.root.querySelector('strong')!
   label.textContent=d.title;label.onclick=()=>this.editName(d)
   label.tabIndex=ZERO;label.setAttribute('role','button');label.title='Rename and edit tags'
   label.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();this.editName(d)}}
   const paper=view.root.querySelector<HTMLElement>('.paper')!
   paper.style.backgroundColor=p.paper;paper.dataset.rule=p.rule
   if(base){base.className='pdfBase';paper.prepend(base)}
   if(view.writer&&lib.saved){
    const observer=view.writer.observation
    view.writer.observation=(id,step,rev)=>{observer?.(id,step,rev);if(step==='ack')lib.saved?.()}
   }
   this.objects=new Objects(lib,view,this.form,this.warn,this.tell,this.cache)
   this.objects.mount()
   if(memory){
    view.tools.restore(memory.tools)
    if(memory.select&&!board)view.root.querySelector<HTMLButtonElement>('[data-do=select]')?.click()
    if(memory.guide&&$('straightedge')){
     view.tools.guide=memory.guide
     view.root.querySelector('[data-do=ruler]')!.ariaPressed='true'
    }
    if(this.flow&&!where){
     view.cam.set(memory.zoom,{x:innerWidth*HALF,y:innerHeight*HALF},false)
     view.cam.x=(innerWidth-p.w*view.cam.zoom)*HALF
     view.cam.y=(innerHeight-p.h*view.cam.zoom)*HALF
     view.invalidate()
    }
   }
   if(this.flow)this.flow.attach(view,where)
   else if(!board)this.neighbours(view)
  }
  this.studio=await boot(document,window,this.ports.openPdf,this.ports.bundles,{backing:this.cache.take(p),...(application?{application}:{}),page:p.inkKey??p.id,key:p.id==='canvas'&&lib.s.groups[ZERO]===lib.g?'local/canvas':'view/'+t.key+'/'+p.id,size:{width:p.w,height:p.h},ready,setup:this.setup,fail:this.warn})
  if(memory?.reading&&d.type==='PDF')await textLayer(lib,p,this.studio.view,this.ports)
  // The writer and input pipeline are ready. Never gate canvas interaction
  // on a GIF decode or tile publication. Export still waits for both.
  if(d.type==='Canvas')this.cache.backdrop(p,this.studio.view)
  else await this.objects?.loaded()
  // A later settings remount restores its own camera and configuration.
  memory=undefined;where=undefined
 }
 private snapshot(d:Entry){
  const past=this.undo.get(d.id)??[]
  if(past.length>=cfg['runtime.limits.maxHistoryOps'])past.shift()
  add(past,d.pages.slice());this.undo.set(d.id,past)
 }
 async action(a:string,id:string,change:Change){
  const lib=this.lib
  if(a==='references'){await this.links(lib.doc(id)!);return}
  const {d,p,t}=lib.current(),index=d.pages.indexOf(p),pageBy=(key:string)=>lib.pageOf(d,key)
  const goto=(o:Page,single=false)=>this.go(o,single)
  const pages=()=>pagePicker(lib,!!this.undo.get(d.id)?.length)
  const back=async()=>{
   await change(()=>{
   const x=lib.s.trail.pop()
   if(x&&lib.doc(x.id)&&!lib.doc(x.id)!.trash){
    if(lib.group(x.g))lib.s.group=x.g
    lib.openTab(lib.doc(x.id)!,x.page)
   }else lib.s.mode='library'
   })
   if(this.resumeSlide&&lib.active?.id===this.resumeSlide){
    this.resumeSlide=''
    await this.objects?.action('resumeSlide','',change)
   }
  }
  switch(a){
   case 'back':return back()
   case 'source':$('body').hidden=!$('body').hidden;return
   case 'reload':case 'allowHost':{
    const frame=$('main').querySelector('iframe')!
    const reload=()=>{frame.srcdoc=htmlPreview(d.body,frame.dataset.origin)}
    if(a==='reload')return reload()
    this.form('Lesson resources','<p>Only allow a site you trust. Its scripts can read this lesson and send data to the site. Permission ends when you leave this tab. Clear the address to work offline.</p>'+input('One HTTPS site',frame.dataset.origin??'','origin','url'),'Reload lesson',async()=>{
     const address=field('origin').trim(),host=address?new URL(address):null
     demand(!host||(host.protocol==='https:'&&!host.username&&!host.password&&host.origin!==location.origin&&/^https:\/\/[a-z\d.-]+(:\d+)?$/i.test(host.origin)),'Enter an HTTPS site')
     frame.dataset.origin=host?.origin??'';reload()
    });return
   }
   case 'textUndo':case 'textRedo':$('body').focus();document.execCommand(a==='textUndo'?'undo':'redo');return
   case 'link':case 'reference':show('Choose a document',`<input id="refSearch" type="text" placeholder="Search documents">${list(lib.s.docs,x=>x!==d&&!x.trash&&x.type!=='Folder'&&(a==='link'||x.type!=='Board')?item(a==='link'?'linkPage':'card','link',x.title+(x.tags.length?' · #'+x.tags.join(' #'):''),x.id):'')}`)
    $('refSearch').oninput=e=>each(Array.from(modal().querySelectorAll<HTMLElement>('.item')),el=>el.hidden=!el.textContent?.toLowerCase().includes((e.target as HTMLInputElement).value.toLowerCase()))
    return
   case 'linkPage':{
    const x=lib.doc(id)!
    show('Choose a page',list(x.pages,(o,i)=>item('linkHere','link',x.title+' · '+(i+ONE),id+'|'+o.id)))
    return
   }
   case 'linkHere':{
    const [doc,key]=id.split('|'),x=lib.doc(doc!)!
    const label=x.title+' · '+(x.pages.indexOf(pageByTarget(x,key!))+ONE)
    if(d.type==='Note'){
     const area=$('body') as HTMLTextAreaElement
     area.setRangeText('['+label+'](atlas:'+x.id+'/'+key+')',area.selectionStart,area.selectionEnd,'end')
    }
    return change(()=>add(d.links,{doc:x.id,page:key!,label}))
   }
   case 'jump':{
    const [doc,key]=id.split('|'),x=lib.doc(doc!)
    demand(x&&!x.trash,'Reference is in Trash or unavailable')
    if(d.type==='Board'&&modal().querySelector('#slide'))this.resumeSlide=d.id
    return change(()=>{
     const trail=lib.s.trail
     if(trail.length>=cfg['documents.board.maxBackStack'])trail.shift()
     add(trail,{...t,g:lib.g.id});lib.openTab(x,key)
    })
   }
   case 'pages':await this.flush();pages();return
   case 'openSheet':return goto(pageBy(id),true)
   case 'page':return goto(pageBy(id))
   case 'prev':case 'next':{const o=d.pages[index+(a==='next'?ONE:-ONE)];if(o)return goto(o);return}
   case 'pageMenu':show('Page options',item('openSheet','open','Open single page',id)+item('bookmark','edit','Name page',id)+(d.type==='Canvas'?item('duplicate','group','Duplicate',id)+(d.pages.length>ONE?item('pageRemove','trash','Delete page',id):''):''));return
   case 'bookmark':this.form('Name page',input('Title',pageBy(id).mark??'Page '+(d.pages.indexOf(pageBy(id))+ONE)),'Save',()=>change(()=>{pageBy(id).mark=field('name')}));return
   case 'pageRemove':demand(d.pages.length>ONE,'Keep at least one page');this.form('Delete page?','<p>You can undo this from the page grid.</p>','Delete',()=>change(()=>{
    this.snapshot(d);const i=d.pages.indexOf(pageBy(id));d.pages=choose(d.pages,o=>o.id!==id)
    each(lib.s.groups,g=>each(g.tabs,x=>{if(x.page===id)x.page=(d.pages[i]??d.pages.at(-ONE)!).id}))
   }));return
   case 'reorder':await change(()=>{
    const [from,to]=id.split('|'),src=pageBy(from!),n=d.pages.indexOf(pageBy(to!))
    this.snapshot(d);const other=choose(d.pages,x=>x!==src)
    d.pages=[...other.slice(ZERO,n),src,...other.slice(n)]
   });pages();return
   case 'undoPage':await change(()=>{d.pages=this.undo.get(d.id)?.pop()??d.pages;t.page=pageBy(t.page).id});pages();return
   case 'pageAdd':case 'duplicate':{
    demand(d.pages.length<cfg['storage.import.maxPages'],'Page limit')
    const src=pageBy(id||p.id),o=a==='duplicate'?structuredClone(src):{...page(),w:src.w,h:src.h,paper:src.paper,rule:src.rule}
    if(a==='duplicate'){
     await this.flush()
     o.id=uuid();delete o.inkKey
     await duplicate(lib,src,o)
    }
    return this.go(o,false,src)
   }
   case 'insert':insertMenu(lib);return
   case 'options':optionsMenu(lib);return
   case 'extensions':this.studio?.extensions();return
   case 'toolbar':case 'views':case 'elements':this.studio?.openTools(a);return
   case 'focus':document.body.classList.toggle('focusPage');return
   case 'readOnly':await textLayer(lib,p,this.studio!.view,this.ports);return
   case 'toc':{
    const blob=(await lib.blob(p.source!))!,pdf=await this.ports.openPdf(new Uint8Array(await blob.arrayBuffer()))
    try{
     const rows=await outline(pdf,cfg,clock)
     show('Contents',`<input type="text" id="pdfSearch" placeholder="Search in PDF">${list(d.pages,(o,i)=>item('page','pdf',o.mark??choose(rows,r=>r.page===o.number)[ZERO]?.title??'Page '+(i+ONE),o.id))}`)
     $('pdfSearch').oninput=e=>each(Array.from(modal().querySelectorAll<HTMLElement>('.item')),(el,i)=>el.hidden=!(el.textContent+' '+d.pages[i]?.text+' '+(d.pages[i]?.ocr??'')).toLowerCase().includes((e.target as HTMLInputElement).value.toLowerCase()))
    }finally{await pdf.destroy()}
    return
   }
   case 'paper':{
    pageSettings(p,this.form,async()=>{
    const props={paper:field('paper'),rule:field('rule'),w:Number(field('w')),h:Number(field('h'))}
    demand(Number.isSafeInteger(props.w)&&Number.isSafeInteger(props.h)&&props.w>ZERO&&props.h>ZERO&&props.w*props.h<=cfg['documents.pdf.maxPagePixels'],'Page size outside budget')
    const file=modal().querySelector<HTMLInputElement>('[name=image]')!.files?.[ZERO]
    const bg=file?uuid():modal().querySelector<HTMLInputElement>('[name=removeBg]')?.checked?undefined:p.background
    if(file&&bg)await lib.save(new Map([[bg,file]]))
    await change(()=>{Object.assign(p,props,{fit:field('fit'),anchor:field('anchor')});if(bg)p.background=bg;else delete p.background;lib.s.paper=props})
   })
    return
   }
   case 'placePdf':appendPdf(lib,this.ports,this.form,this.warn,change,async file=>{await this.objects!.photo(file)});return
   case 'attach':appendPdf(lib,this.ports,this.form,this.warn,change);return
   case 'output':await this.flush();output(lib,this.form,this.ports,this.setup,this.warn);return
   default:await this.objects?.action(a,id,change)
  }
 }
}
function pageByTarget(x:Entry,key:string){return choose(x.pages,o=>o.id===key)[ZERO]!}
