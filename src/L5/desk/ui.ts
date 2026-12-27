import {ZERO,ONE,defaults as cfg} from '../../L1/generated/registry.js'
import {wakeDeadline} from '../../L1/scheduler.js'
import {choose,each,transform,type Shelf,type Group,type Entry,type Tab,type Page,type Mode} from '../../L4/library/catalog.js'
import {$,E,I,kind,logo} from './icons.js'

export const button=(a:string,k:string,label:string,id='',cls='icon',inside?:string)=>
 `<button type="button" class="${cls}" title="${E(label)}" aria-label="${E(label)}" data-do="${a}" data-id="${E(id)}">${inside??(k?I(k):E(label))}</button>`
export const cmd=(a:string,k:string,label:string,id='',cls='secondary')=>button(a,k,label,id,cls,(k?I(k):'')+E(label))
export const item=(a:string,k:string,label:string,id='')=>cmd(a,k,label,id,'item')
export const glyph=(g:Group)=>`<span class="groupIcon" style="--g:${E(g.color)}">${I('group')}</span>`
export const input=(label:string,value='',name='name',type='text')=>`<label>${E(label)}<input type="${type}" name="${name}" value="${E(value)}" ${type==='text'?'autofocus required':''}></label>`
export const select=(label:string,name:string,values:string[],value:string)=>`<label>${label}<select name="${name}">${transform(values,x=>`<option ${x===value?'selected':''}>${E(x)}</option>`).join('')}</select></label>`
export const list=<T>(xs:readonly T[],f:(x:T,i:number)=>string)=>transform(xs,f).join('')
export const field=(name:string)=>($('panel').querySelector<HTMLInputElement>('[name="'+name+'"]')!).value
export const modal=()=>$('panel') as HTMLDialogElement
export function show(title:string,html:string,apply='',cls=''){
 const el=modal()
 el.className=cls
 el.innerHTML=`<div class="frame"><header><h2 id="panelTitle">${E(title)}</h2>${button('dismiss','close','Dismiss')}</header><form>${html}${apply?`<div class="actions">${cmd('dismiss','','Cancel','','btn')}<button class="primary">${E(apply)}</button></div>`:''}</form></div>`
 if(!el.open)el.showModal()
 el.scrollTop=ZERO
 el.querySelector<HTMLInputElement>('input[autofocus]')?.select()
}
// A close event is queued. The same dialog may already host the next panel.
export function onPanelClose(fn:()=>void){
 const el=modal(),frame=el.firstElementChild
 const off=()=>el.removeEventListener('close',closed)
 function closed(){
  if(el.open&&el.firstElementChild===frame)return
  off();fn()
 }
 el.addEventListener('close',closed)
 return off
}
export function notice(){
 let stop:(()=>void)|undefined
 return (text:string)=>{
  stop?.()
  $('toast').textContent=text;$('toast').hidden=false
  stop=wakeDeadline(cfg['runtime.limits.hostTimeoutMs'],()=>$('toast').hidden=true)
 }
}
export function theme(lib:Shelf){
 const s=lib.s
 $('desk').classList.toggle('dark',s.theme==='dark'||s.theme==='system'&&matchMedia('(prefers-color-scheme:dark)').matches)
 $('desk').style.setProperty('--blue',s.accent)
}
export function frame(lib:Shelf){
 const {s,g}=lib
 const nav=(m:Mode,k:string,label:string)=>cmd('go',k,label,m,s.mode===m?'on':'')
 theme(lib)
 $('side').innerHTML=`<div class="brand">${logo}Lecture Atlas</div><nav>${nav('library','library','Library')}${nav('recent','clock','Recent')}${nav('fav','star','Favorites')}${nav('closed','restore','Recently closed')}${nav('trash','trash','Trash')}<hr>
 <div class="caption">Tab groups ${button('groupEdit','plus','New tab group')}</div>
 ${list(s.groups,o=>`<div class="groupRow" data-group="${E(o.id)}">${button('group','',o.title,o.id,g===o?'on':'',glyph(o)+`<span class="clip">${E(o.title)}</span>`)}${button('groupEdit','more','Edit group '+o.title,o.id,'',`<span>${o.tabs.length}</span>${I('more')}`)}</div>`)}</nav>
 <div class="sidefoot">${cmd('settings','side','Settings','','btn')}<span class="flex"></span>${button('sync','restore','Sync workspace')}${button('backup','import','Backup and restore')}</div>`
 $('strip').innerHTML=button('side','side','Toggle sidebar','','square')+button('go','library','Library','library','shelf '+(s.mode==='library'?'current':''),I('library')+'<span>Library</span>')+
 `<span class="sep"></span><div class="tabs">${list(g.tabs,t=>{
 const d=lib.doc(t.id)
 if(!d)return ''
 const active=d.id===g.last&&['read','long','pages'].includes(s.mode)
 return `<div class="tab ${active?'current':''}" draggable="true" data-tab="${E(d.id)}">${button('open','',d.title,d.id,'',kind(d,true)+`<span class="clip">${E(d.title)}</span>`)}${button('close','close','Close '+d.title,d.id)}</div>`
 })}</div>`+button('browse','plus','Open a document','','square')+button('go','','Tab overview','overview','square '+(s.mode==='overview'?'hot':''),`<span class="num">${g.tabs.length}</span>`)
 $('strip').querySelector('.current')?.scrollIntoView({block:'nearest',inline:'nearest'})
}
export function cover(d:Entry,p=d.pages[ZERO]!){
 const id=d.cover||'preview/'+p.id
 const label=d.type==='Note'||d.type==='HTML'?`<span class="excerpt">${E(d.body.slice(ZERO,cfg['runtime.limits.maxPatchEntries']))}</span>`:''
 return `<span class="poster" style="background-color:${E(d.color||p.paper)}">${label||kind(d)}<img alt="" loading="lazy" data-asset="${E(id)}"></span>`
}
// Some Android WebViews drop thin strokes when sampling a page directly
// into a small tile. Downsample each visible thumbnail once at decode time.
async function thumbnail(img:HTMLImageElement,blob:Blob){
 const ratio=Number(img.dataset.ratio)
 const edge=cfg['render.pipeline.tileSizePx']
 const resizeWidth=Math.max(ONE,Math.round(edge*Math.min(ONE,ratio)))
 const resizeHeight=Math.max(ONE,Math.round(edge/Math.max(ONE,ratio)))
 const bitmap=await createImageBitmap(blob,{resizeWidth,resizeHeight,resizeQuality:'high'})
 try{
  if(!img.isConnected)return
  const canvas=document.createElement('canvas')
  canvas.width=resizeWidth;canvas.height=resizeHeight
  const c=canvas.getContext('2d')!
  c.imageSmoothingQuality='high'
  c.drawImage(bitmap,ZERO,ZERO,resizeWidth,resizeHeight)
  canvas.setAttribute('aria-hidden','true');img.replaceWith(canvas)
 }finally{bitmap.close()}
}
export function assets(lib:Shelf,parent:HTMLElement){
 const obs=new IntersectionObserver(entries=>each(entries,({target,isIntersecting})=>{
  const img=target as HTMLImageElement
  if(!isIntersecting)return
  obs.unobserve(img)
  void lib.blob(img.dataset.asset!).then(async blob=>{
   if(!blob||!img.isConnected)return
   if(img.dataset.ratio){
    try{await thumbnail(img,blob);return}catch{/* Keep the ordinary poster on limited WebViews. */}
   }
   img.onload=img.onerror=()=>URL.revokeObjectURL(img.src)
   img.src=URL.createObjectURL(blob)
  })
 }))
 each(Array.from(parent.querySelectorAll('img[data-asset]')),el=>obs.observe(el))
 return ()=>obs.disconnect()
}
export class LibraryView {
 query=''
 type='All'
 private stop:(()=>void)|undefined
 constructor(readonly lib:Shelf){}
 private background=''
 stopGrid(){this.stop?.();if(this.background)URL.revokeObjectURL(this.background);this.background=''}
 clear(){this.query='';this.type='All';this.stop?.()}
 private card(d:Entry,t?:Tab,closed?:number){
  const lib=this.lib,live=t&&closed===undefined,p=lib.pageOf(d,t?.page)
  const restore=closed!==undefined,cmdName=d.trash?'details':restore?'reopen':'open',id=restore&&!d.trash?String(closed):d.id
  const caption=d.type+' · '+(t&&d.pages.length>ONE?'p. '+(d.pages.indexOf(p)+ONE):new Date(d.date).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'}))
  return `<article class="card" data-entry="${E(d.id)}" draggable="${!t&&!d.trash}" ${d.type==='Folder'?'data-folder="'+E(d.id)+'"':''}>
  ${button(cmdName,'','Open '+d.title,id,'thumb',cover(d,p))}${live?button('close','close','Close '+d.title,d.id,'cardX'):''}
  <div class="meta">${kind(d)}${button(cmdName,'',d.title,id,'names',`<div class="clip">${E(d.title)}</div><small class="clip">${d.fav?I('star'):''}${E(caption)}</small>`)}${button('details','more','Details for '+d.title,d.id)}</div></article>`
 }
 results(){
  const {lib}=this,{s,g}=lib,m=s.mode,q=this.query.toLowerCase().trim()
  const ok=(d:Entry|undefined):d is Entry=>!!d&&(this.type==='All'||this.type===d.type)&&(!q||[d.title,...d.tags,d.body,...transform(d.pages,p=>[p.text,p.ocr,...transform(p.items,x=>x.value+' '+(x.tag??''))].join(' '))].join(' ').toLowerCase().includes(q))
  const group=(title:string,body:string)=>body?(title?' <div class="subhead"><h2>'+title+'</h2></div>':'')+'<div class="grid '+s.layout+'">'+body+'</div>':''
  let body=''
  if(m==='overview'||m==='closed')body=group('',list(m==='closed'?s.closed:g.tabs,(t,i)=>{
   const d=lib.doc(t.id);return ok(d)&&(!d.trash||m==='closed')?this.card(d,t,m==='closed'?i:undefined):''
  }))
  else if(m==='recent'){
   const recent=list(s.recentGroups,id=>{
    const o=lib.group(id),d=o&&lib.doc(o.last)
    if(!o||!d||d.trash||q)return ''
    return button('resume','',o.title,o.id,'resume',cover(d)+`<span class="clip"><b>${glyph(o)}<span class="clip">${E(o.title)}</span></b><small class="clip">${o.tabs.length} tabs · ${E(d.title)}</small></span>`)
   })
   body=(recent?'<h2>Resume a group</h2><div class="resumes">'+recent+'</div>':'')+group('Recent documents',list(s.hist,id=>{const d=lib.doc(id);return ok(d)&&!d.trash?this.card(d):''}))
  }else{
   const entries=choose(s.docs,d=>ok(d)&&(m==='trash'?d.trash===d.id:!d.trash&&(m==='fav'?d.fav:!!q||s.folder===d.parent)))
   body=group('',list(entries,d=>d.type==='Folder'?'':this.card(d)))+group('Folders',list(entries,d=>d.type==='Folder'?this.card(d):''))
  }
  $('results').innerHTML=body||`<div class="empty">${I(q?'search':'library')}<h2>${q||this.type!=='All'?'No matches':m==='library'?'Start your first lecture':'Nothing here yet'}</h2><p>${m==='library'&&!q?'Create a canvas or import your lecture notes.':''}</p>${m==='library'&&!q?cmd('create','pen','New Canvas','Canvas','primary'):cmd('go','library','Library','library')}</div>`
  this.stop?.();this.stop=assets(lib,$('results'))
 }
 draw(){
  const {s,g}=this.lib,folder=this.lib.doc(s.folder)
  const ov=s.mode==='overview',title=ov?g.title:s.mode==='library'?folder?.title??'Library':s.mode==='fav'?'Favorites':s.mode==='closed'?'Recently closed':s.mode==='trash'?'Trash':'Recent'
  const chips=ov?list(s.groups,o=>button('group','',o.title,o.id,g===o?'active':'',E(o.title)+' · '+o.tabs.length))+button('groupEdit','plus','New tab group'):
   list(['All','Canvas','PDF','Note','Board','HTML'],type=>button('type','',type,type,type===this.type?'active':''))
  $('main').innerHTML=`<div class="library"><div class="top"><div class="groupHead">${ov?glyph(g):folder&&s.mode==='library'?button('parent','back','Parent folder',folder.parent):''}<h1>${E(title)}</h1></div>
  <div class="row">${ov?cmd('groupEdit','edit','Edit group',g.id)+cmd('browse','plus','Open tab','','primary'):cmd('new','plus','New')+cmd('import','import','Import','','primary')}</div></div>
  ${folder&&s.mode==='library'?'<div class="crumbs">'+list([undefined,...this.lib.parents(folder).reverse()],x=>`<span data-folder="${E(x?.id??'')}">${cmd('parent','folder',x?.title??'Library',x?.id??'','btn')}</span>`)+'</div>':''}
  <div class="controls"><label class="search">${I('search')}<input id="lookup" type="search" placeholder="Search name, tag or text" value="${E(this.query)}"></label><div class="series">${chips}</div><div class="switch">${list(['grid','list'],v=>button('layout',v,v+' view',v,s.layout===v?'active':''))}</div></div><div id="results"></div></div>`
  const surface=$('main').querySelector<HTMLElement>('.library')!
  if(folder?.wallpaper&&s.mode==='library')void this.lib.blob(folder.wallpaper).then(b=>{
   if(!b||!surface.isConnected)return
   if(this.background)URL.revokeObjectURL(this.background)
   this.background=URL.createObjectURL(b);surface.classList.add('wallpaper')
   surface.style.backgroundImage='url("'+this.background+'")'
  })
  $('lookup').oninput=e=>{this.query=(e.target as HTMLInputElement).value;this.results()}
  this.results()
 }
}

export const htmlPreview=(source:string,origin='')=>`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob: ${origin}; style-src 'unsafe-inline' ${origin}; script-src 'unsafe-inline' ${origin}; base-uri 'none'; form-action 'none'"><meta charset="utf-8">`+source
