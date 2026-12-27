import {textLayer} from './pdftext.js'
import {htmlPreview} from './ui.js'
import {ZERO,ONE,TWO,defaults as cfg,DEFAULT_WIDTH,paperSizes} from '../../L1/generated/registry.js'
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
import {assets,cover,list,cmd,button,input,item,select,field,show,modal} from './ui.js'
import {$,I,E,kind} from './icons.js'
import {appendPdf,duplicate} from './pages.js'
import type {Ports,Studio,Form,Change,Report} from './ports.js'
import {continuous} from './continuous.js'
export class Editor{
 private finishFlow:(()=>Promise<void>)|undefined
 private studio:Awaited<ReturnType<typeof boot>>|undefined
 private objects:Objects|undefined
 private cleanup:(()=>void)|undefined
 private later:(()=>void)|undefined
 private undo=new Map<string,Page[][]>()
 private update:(()=>void)|undefined
 private resumeSlide=''
 private invalidate=false
 constructor(readonly lib:Shelf,readonly setup:ReturnType<typeof native>,readonly ports:Ports,readonly form:Form,readonly editName:(doc:Entry)=>void,readonly warn:Report,readonly tell:(s:string)=>void){}
 rename(){
  const {d}=this.lib.current()
  const label=document.querySelector('#app header strong,#main .docTitle')
  if(label)label.textContent=d.title
 }
 async flush(){
  await this.finishFlow?.()
  this.later?.();this.later=undefined
  await this.studio?.drain()
  if(this.update){this.update();await this.lib.save()}
  if(this.objects)await this.objects.flush()
 }
 async leave(){
  await this.flush()
  if(this.studio)await this.studio.dispose()
  this.finishFlow=undefined;this.objects=undefined;this.studio=undefined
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
  $('main').innerHTML=`<div class="writing"><div class="toolbar">${button('back','back','Back')}${kind(d)}${button('edit','',d.title,d.id,'docTitle clip')}<span class="flex"></span>${html?button('source','list','Show or hide source')+button('reload','restore','Reload preview')+button('allowHost','link','Lesson resources'):''}${button('textUndo','restore','Undo')}${button('textRedo','right','Redo')}${button('link','link','Insert reference')}${button('references','group','Links and backlinks',d.id)}${button('output','import','Export')}${button('details','more','Details',d.id)}</div>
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
 async show(){
  const {lib}=this,{d,p,t}=lib.current(),m=lib.s.mode
  if(m==='pages'||m==='long'){
   const flow=m==='long'
   $('main').innerHTML=`<div class="library"><div class="top"><div class="groupHead">${button('go','back','Back to document','read')}<h1>${E(d.title)}</h1></div><div class="row">${cmd('go',flow?'grid':'list',flow?'Page grid':'Continuous',flow?'pages':'long')}${d.type==='Canvas'?cmd('pageAdd','plus','Blank page','','primary'):''}${button('undoPage','restore','Undo page change')}</div></div>
    <div class="subhead"><h2>${flow?'Continuous':'Page grid'}</h2><small>${d.pages.length} pages</small></div><div class="${flow?'continuous':'grid'}">${list(d.pages,(o,i)=>`<article class="card" data-page="${o.id}" draggable="${d.type==='Canvas'}">${button('page','','Page '+(i+ONE),o.id,'thumb '+(p===o?'selected':''),cover(d,o))}<div class="pageName">${o.mark?E(o.mark):'Page '+(i+ONE)}${button('pageMenu','more','Page options',o.id)}</div></article>`)}</div></div>`
   each(Array.from($('main').querySelectorAll<HTMLElement>('.thumb')),(el,i)=>{const o=d.pages[i]!;el.style.aspectRatio=String(o.w/o.h)})
   this.cleanup=assets(lib,$('main'))
   if(flow&&d.type==='Canvas')this.finishFlow=continuous(lib,$('main').querySelector<HTMLElement>('.continuous')!,this.warn)
   $('main').querySelector('.selected')?.scrollIntoView({block:'nearest'})
   return
  }
  if(d.type==='HTML'||d.type==='Note'){this.writing(d);return}
  const file=p.source?await lib.blob(p.source):undefined
  const base=file?await raster(this.ports.openPdf,file,p.number!,p.w):undefined
  const board=d.type==='Board'
  $('main').innerHTML=`<div class="editBar">${button('back','back','Back')}${button('select','group','Select and arrange')}${cmd('insert','plus','Insert')}${button('options','more','Document menu')}</div>
   <div class="pageBar">${board?cmd('present','open','Present'):button('prev','left','Previous page')+cmd('go','grid',(d.pages.indexOf(p)+ONE)+' / '+d.pages.length,'pages')+button('next','right','Next page')+(d.type==='Canvas'?button('pageAdd','plus','Blank page'):'')}</div><div id="context"></div>`
  const ready=(view:Studio)=>{
   view.root.classList.toggle('board',board)
   const label=view.root.querySelector('strong')!
   label.textContent=d.title;label.onclick=()=>this.editName(d)
   const paper=view.root.querySelector<HTMLElement>('.paper')!
   paper.style.backgroundColor=p.paper;paper.dataset.rule=p.rule
   if(base){base.className='pdfBase';paper.prepend(base)}
   if(view.writer&&lib.saved){
    const observer=view.writer.observation
    view.writer.observation=(id,step,rev)=>{observer?.(id,step,rev);if(step==='ack')lib.saved?.()}
   }
   this.objects=new Objects(lib,view,this.form,this.warn,this.tell)
   this.objects.mount()
  }
  this.studio=await boot(document,window,this.ports.openPdf,this.ports.bundles,{page:p.inkKey??p.id,key:p.id==='canvas'&&lib.s.groups[ZERO]===lib.g?'local/canvas':'view/'+t.key+'/'+p.id,size:{width:p.w,height:p.h},ready,setup:this.setup,fail:this.warn})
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
  const goto=(o:Page)=>change(()=>{t.page=o.id;lib.s.mode='read'})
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
   case 'page':return goto(pageBy(id))
   case 'prev':case 'next':{const o=d.pages[index+(a==='next'?ONE:-ONE)];if(o)return goto(o);return}
   case 'pageMenu':show('Page options',item('page','open','Open',id)+item('bookmark','star','Bookmark',id)+(d.type==='Canvas'?item('duplicate','group','Duplicate',id)+item('pageRemove','trash','Delete page',id):''));return
   case 'bookmark':this.form('Bookmark',input('Title',pageBy(id).mark??'Page '+(d.pages.indexOf(pageBy(id))+ONE)),'Save',()=>change(()=>{pageBy(id).mark=field('name')}));return
   case 'pageRemove':demand(d.pages.length>ONE,'Keep at least one page');this.form('Delete page?','<p>You can undo this from the page grid.</p>','Delete',()=>change(()=>{
    this.snapshot(d);const i=d.pages.indexOf(pageBy(id));d.pages=choose(d.pages,o=>o.id!==id)
    each(lib.s.groups,g=>each(g.tabs,x=>{if(x.page===id)x.page=(d.pages[i]??d.pages.at(-ONE)!).id}))
   }));return
   case 'reorder':return change(()=>{
    const [from,to]=id.split('|'),src=pageBy(from!),n=d.pages.indexOf(pageBy(to!))
    this.snapshot(d);const other=choose(d.pages,x=>x!==src)
    d.pages=[...other.slice(ZERO,n),src,...other.slice(n)]
   })
   case 'undoPage':return change(()=>{d.pages=this.undo.get(d.id)?.pop()??d.pages;t.page=pageBy(t.page).id})
   case 'pageAdd':case 'duplicate':{
    demand(d.pages.length<cfg['storage.import.maxPages'],'Page limit')
    const src=pageBy(id||p.id),o=a==='duplicate'?structuredClone(src):{...page(),w:src.w,h:src.h,paper:src.paper,rule:src.rule}
    if(a==='duplicate'){
     o.id=uuid();delete o.inkKey
     await duplicate(lib,src,o)
    }
    return change(()=>{
     this.snapshot(d);const n=d.pages.indexOf(src)+ONE
     d.pages=[...d.pages.slice(ZERO,n),o,...d.pages.slice(n)]
     t.page=o.id;lib.s.mode='read'
    })
   }
   case 'options':show(d.title,item('edit','edit','Rename and tags',d.id)+item('paper','grid','Page settings')+item('link','link','Add reference')+item('references','group','Links and backlinks',d.id)+item('output','import','Export and print')+item('convert','pen','Convert handwriting')+(d.type==='PDF'?item('toc','list','Contents and search')+item('readOnly','open','Toggle reading mode')+item('ocrPage','search','Read scanned page with OCR'):'')+(d.type==='Canvas'?item('attach','pdf','Append PDF pages'):'')+(d.type==='Board'?item('slides','list','Presentation order'):'')+item('focus','open','Toggle full screen'));return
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
    const profiles=Object.keys(paperSizes)
    this.form('Page settings',select('Paper profile','profile',['Custom',...profiles],'Custom')+select('Orientation','orientation',['Portrait','Landscape'],p.w>p.h?'Landscape':'Portrait')+input('Paper',p.paper,'paper','color')+select('Pattern','rule',['Plain','Grid','Lines','Dots'],p.rule)+input('Width',String(p.w),'w','number')+input('Height',String(p.h),'h','number')+select('Fit','fit',['contain','cover','repeat','stretch'],p.fit??'contain')+select('Anchor','anchor',['top left','top center','top right','center left','center','center right','bottom left','bottom center','bottom right'],p.anchor??'center')+'<label>Background image<input type="file" accept="image/*" name="image"></label>','Apply',async()=>{
    const props={paper:field('paper'),rule:field('rule'),w:Number(field('w')),h:Number(field('h'))}
    demand(Number.isSafeInteger(props.w)&&Number.isSafeInteger(props.h)&&props.w>ZERO&&props.h>ZERO&&props.w*props.h<=cfg['documents.pdf.maxPagePixels'],'Page size outside budget')
    const file=modal().querySelector<HTMLInputElement>('[name=image]')!.files?.[ZERO]
    const bg=file?uuid():p.background
    if(file&&bg)await lib.save(new Map([[bg,file]]))
    await change(()=>{Object.assign(p,props,{fit:field('fit'),anchor:field('anchor')});if(bg)p.background=bg;lib.s.paper=props})
   })
    const control=(name:string)=>modal().querySelector<HTMLInputElement>('[name="'+name+'"]')!
    const w=control('w'),h=control('h'),profile=control('profile'),direction=control('orientation')
    profile.onchange=direction.onchange=()=>{
     const dimensions=paperSizes[profile.value as keyof typeof paperSizes]??[Math.min(+w.value,+h.value),Math.max(+w.value,+h.value)]
     const [x,y]=dimensions,scale=Math.min(ONE,Math.sqrt(cfg['documents.pdf.maxPagePixels']/(x!*y!)))
     const wide=direction.value==='Landscape'
     w.value=String(Math.floor((wide?y!:x!)*scale));h.value=String(Math.floor((wide?x!:y!)*scale))
    }
    w.oninput=h.oninput=()=>{profile.value='Custom';direction.value=+w.value>+h.value?'Landscape':'Portrait'}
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
