import {area,extent,shiftLayer} from './geometry.js'
import {PCT,ZERO,ONE,TWO,HALF,defaults as cfg} from '../../L1/generated/registry.js'
import {Bound} from '../../L1/bounds.js'
import {wakeDeadline} from '../../L1/scheduler.js'
import {demand} from '../../L1/storage/db.js'
import {Shelf,choose,transform,each,clock,add,uuid,type Item} from '../../L4/library/catalog.js'
import {MaskPainter} from '../../L3/paint.js'
import {union,type Box} from '../../L3/rtree.js'
import type {ToolRoute} from '../controls.js'
import type {Transform} from '../../L3/edit.js'
import type {Studio,Form,Report,Change} from './ports.js'
import {asBlob,upload} from './imports.js'
import {shapePicker} from './menus.js'
import {Artwork,image,make} from './art.js'
import {project,TransformPreview} from './transform.js'
import {colorPicker,rememberColor} from './palette.js'
import {Selection} from './selection.js'
import {ruler} from './ruler.js'
import {editImage} from './photo.js'
import {recognize} from './recognize.js'
import {onPanelClose,htmlPreview,assets,cover,list,cmd,button,input,item,select,field,show,modal} from './ui.js'
import {$,I,E} from './icons.js'
import {splitLines} from './lines.js'
import {bindEditor} from './bindings.js'
import {textbar} from './textbar.js'
export class Objects{
 private readonly art:Artwork
 private readonly sel:Selection
 private ready:Promise<void>=Promise.resolve()
 private connecting=''
 private index:number=ZERO
 private readonly p
 private readonly d
 private changed=false
 private readonly mountedRev
 constructor(private lib:Shelf,private v:Studio,private form:Form,private fail:Report,private tell:(s:string)=>void,private cache:import('./page-window.js').PageWindow){
  const {d,p}=lib.current();this.p=p;this.d=d
  this.mountedRev=v.writer?.header.rev
  this.art=new Artwork(lib,v,p,cache)
  this.sel=new Selection(v,()=>p.items,new TransformPreview(v,this.art,fail),(e,x,y)=>this.adjust(e,x,y),fail,(o,next)=>{this.remember();Object.assign(o,next);this.sel.update();void this.save().catch(fail)})
 }
 private async load(){
  const g=new Bound(cfg['runtime.limits.maxIterations'],clock()+cfg['workers.ai.ink2TexTimeoutMs'],clock)
  let i:number=ZERO
  const items=this.p.items.slice()
  for(;i<items.length&&g.take();i++){
   if(this.v.scope.signal.aborted)return
   await this.art.load(items[i]!)
  }
  if(this.v.scope.signal.aborted)return
  demand(i===items.length,'Object limit')
  this.art.paint()
 }
 private remember(paired=false){
  let before=structuredClone({items:this.p.items,edges:this.d.edges,slides:this.d.slides})
  this.v.covers.object(()=>{
   const next={items:this.p.items,edges:this.d.edges,slides:this.d.slides}
   this.p.items=before.items;this.d.edges=before.edges;this.d.slides=before.slides
   before=structuredClone(next)
   this.sel.clear()
   this.ready=this.ready.then(()=>this.load()).then(()=>this.save())
   void this.ready.catch(this.fail)
  },paired)
  this.changed=true
 }
 private async save(){
  this.changed=true
  this.art.paint()
  this.d.modified=Date.now()
  await this.lib.save()
 }
 private async history(back:boolean){
  if(this.changed)await this.ready
  this.sel.clear()
  this.v.history(back?'undo':'redo')
  await this.ready
 }
 async loaded(inkOnly=false){
  if(!inkOnly)await this.ready
  await this.v.finishTiles()
 }
 async flush(turn=false){
  const {v}=this
  this.sel.cancelActive()
  const initial=v.metrics(),rev=v.writer?.header.rev??initial.revision
  const unchanged=turn&&this.d.type==='Canvas'&&rev===this.mountedRev&&!initial.commits&&!initial.edits&&this.cache.hasPoster(this.p)
  if(!this.changed&&(this.cache.clean(this.p,rev)||unchanged)){
   await this.loaded(true)
   return
  }
  await this.loaded()
  if(v.scope.signal.aborted)return
  const m=v.metrics(),revision=v.writer?.header.rev??m.revision
  const snapshot=v.covers.exportPage()
  if(m.commits||m.edits||this.changed)this.d.modified=Date.now()
  if(turn&&this.d.type==='Canvas'){
   this.cache.defer(this.p,revision,snapshot);this.changed=false;return
  }
  const media=new Map([['preview/'+this.p.id,await asBlob(snapshot)]])
  if(this.d.type==='PDF'){
   const result=await v.ink.send({kind:'region',box:{left:ZERO,top:ZERO,right:this.p.w,bottom:this.p.h}})
   media.set('pdf-ink/'+this.p.id,new Blob([JSON.stringify(splitLines(result.shapes!))]))
   if(this.p.items.length)media.set('pdf-art/'+this.p.id,await asBlob(this.art.snapshot()))
  }
  await this.lib.save(media)
  this.cache.stored(this.p,revision,snapshot);this.changed=false
 }
 mount(){
  const v=this.v,signal=v.scope.signal
  if(this.d.type==='Canvas'&&this.p.items.length)this.art.paint()
  this.ready=this.art.background().then(()=>this.load())
  void this.ready.catch(e=>{if(!signal.aborted)this.fail(e)})
  if(this.d.type==='Board')this.sel.activate()
  const act=(a:string)=>{void this.action(a,'',async()=>{}).catch(this.fail)}
  if(this.d.type!=='Board'){
   const extras=document.createElement('div')
   extras.className='tool-extras'
   extras.innerHTML=button('select','wand','Select and arrange')+button('ruler','ruler','Ruler')
   each(Array.from(extras.querySelectorAll('button')),b=>{
    b.ariaPressed='false';b.onclick=()=>act(b.dataset.do!)
   })
   v.root.querySelector('.wells')!.before(extras)
  }
  bindEditor(this.lib,v,a=>{
   if(a==='undo'||a==='redo')void this.history(a==='undo').catch(this.fail)
   else if(a==='next'||a==='prev')document.querySelector<HTMLButtonElement>('.pageBar [data-do='+a+']')?.click()
   else if(a!=='delete'||this.sel.selected())act(a)
  })
  document.addEventListener('keydown',e=>{
   if(document.querySelector('dialog:modal')||e.isComposing||(e.target as HTMLElement)?.closest?.('input,textarea,[contenteditable]'))return
   const key=e.key.toLowerCase()
   if(key==='backspace'){
    if(this.sel.selected()){e.preventDefault();act('delete')}
   }else if((e.ctrlKey||e.metaKey)&&key==='c'&&this.sel.selected()){
    e.preventDefault();act('copy')
   }
  },{signal,capture:true})
  v.root.addEventListener('click',e=>{
   const op=(e.target as HTMLElement).closest<HTMLElement>('[data-action]')?.dataset.action
   if(op==='undo'||op==='redo'){e.stopPropagation();void this.history(op==='undo').catch(this.fail)}
  },{capture:true,signal})
  document.addEventListener('paste',e=>{
   if(document.querySelector('dialog:modal'))return
   const file=e.clipboardData?.files[ZERO],text=e.clipboardData?.getData('text/plain')
   if(this.lib.clipboardId&&e.clipboardData?.getData('text/html').includes(this.lib.clipboardId)){e.preventDefault();act('pasteObjects');return}
   if(file?.type.startsWith('image/')){e.preventDefault();void this.photo(file).catch(this.fail)}
   else if(text){e.preventDefault();void this.insert(make('Text',text)).catch(this.fail)}
  },{signal})
  const wells=Array.from(v.root.querySelectorAll<HTMLElement>('.wells button'))
  const prefs=this.lib.s
  prefs.wells??=transform(wells,b=>b.style.getPropertyValue('--tone'))
  each(wells,(b,i)=>{
   const tone=prefs.wells?.[i]
   if(tone)b.style.setProperty('--tone',tone)
   if((prefs.inkSlot??ZERO)===i)b.click()
   b.addEventListener('click',()=>{prefs.inkSlot=i},{signal})
   b.addEventListener('click',()=>{
    if(b.ariaPressed!=='true')return
    colorPicker(this.lib,v,'Ink color',b.style.getPropertyValue('--tone'),tone=>{
     v.tools.setColor(tone);b.style.setProperty('--tone',tone);prefs.wells![i]=tone
     rememberColor(this.lib,tone)
     void this.lib.save().catch(this.fail)
    })
   },{signal,capture:true})
  })
 }
 private async adjust(edit:Transform,x:number,y:number){
  const {items,ink}=this.sel
  const updated=ink.length?await this.v.adjust(edit,true):undefined
  if(items.length)this.remember(!!ink.length)
  if(edit.remove)this.p.items=choose(this.p.items,o=>!items.includes(o))
  else each(items,o=>Object.assign(o,project(o,edit,x,y)))
  this.sel.preview.committed()
  if(this.sel.items===items){
   if(edit.remove)this.sel.clear()
   else this.sel.select(items,updated??ink)
  }
  await this.save()
 }
 private async insert(o:Item,replace:string[]=[]){
  demand(!this.v.scope.signal.aborted,'Document changed')
  const c=this.v.cam.doc({x:innerWidth*HALF,y:innerHeight*HALF})
  const place=(x:number,size:number,max:number)=>this.lib.s.mode==='long'
   ?Math.max(ZERO,Math.min(x-size*HALF,max-size)):x-size*HALF
  o.x=place(c.x,o.w,this.p.w);o.y=place(c.y,o.h,this.p.h)
  if(replace.length)await this.v.adjust({ids:replace,remove:true,angle:ZERO,cx:ZERO,cy:ZERO,dx:ZERO,dy:ZERO,scale:ONE})
  this.remember(!!replace.length);add(this.p.items,o)
  if(o.kind==='Card')add(this.d.slides,o.id)
  await this.art.load(o);this.sel.activate();this.sel.select([o]);await this.save()
 }
 async photo(file:Blob){
  const img=await image(file)
  demand(img.width*img.height<=cfg['render.media.maxDecodePixels'],'Image too large')
  const o=make('Image')
  o.url=uuid();o.w=Math.min(img.width,this.p.w*HALF);o.h=o.w*img.height/img.width
  await this.lib.save(new Map([[o.url,file]]))
  await this.insert(o)
 }
 private properties(o?:Item){
  const n=this.sel.ink.length+this.sel.items.length
  show('Selection · '+n,(o?item('modify','edit','Edit '+o.kind)+(o.angle?item('resetAngle','restore','Reset rotation'):''):'')+
   (o?.kind==='Image'?item('photoEdit','pen','Crop and perspective'):'')+
   (o?.kind==='Card'?item('inline','edit','Edit in Board',o.value+'|'+(o.page??''))+item('jump','open','Open original',o.value+'|'+(o.page??''))+(o.display==='Slides'?item('cardPrev','left','Previous reference page')+item('cardNext','right','Next reference page'):'')+item('connect','link',this.connecting?'Connect here':'Start connection'):'')+
   item('copy','group','Copy selection')+item('flatten','open','Create image from selection')+
   (this.sel.ink.length?item('convert','pen','Convert handwriting')+item('recolor','edit','Ink properties'):'')+
   (o?'<hr>'+item('front','layers','Bring to front')+item('raise','up','Bring forward')+item('lower','down','Send backward')+item('backward','layers','Send to back')+'<hr>':'')+item('delete','trash','Delete selection'))
 }
 private edit(o:Item,fresh=false,original:string[]=[]){
  const text=o.kind==='Text'||o.kind==='Equation',target=o.kind==='Card'?this.lib.doc(o.value):undefined
  this.form((fresh?'Insert ':'Edit ')+o.kind,(original.length?'<label><input type="checkbox" id="replaceInk" checked> Replace the original handwriting</label>':'')+(text?`<textarea id="words" name="words" autofocus required placeholder="${o.kind==='Equation'?'LaTeX':'Type here'}">${E(o.value)}</textarea>${select('Font','font',['system-ui','Georgia','monospace','Arial'],o.font||'system-ui')}${select('Align','align',['left','center','right'],o.align||'left')}${o.kind==='Text'?' <label><input type="checkbox" id="italic" '+(o.italic?'checked':'')+'> Italic</label><label><input type="checkbox" id="underline" '+(o.underline?'checked':'')+'> Underline</label>':''}`:'')+
   (o.kind==='Text'?'<label>Tag this text<input name="texttag" value="'+E(o.tag??'')+'"></label>':'')+
   (target?select('Page','page',transform(target.pages,(_,i)=>String(i+ONE)),String(target.pages.indexOf(this.lib.pageOf(target,o.page))+ONE))+select('Display','display',['Single','Slides','Continuous','Horizontal'],o.display??'Single'):'')+
   '<div class="dims">'+input('Width',''+Math.round(o.w),'w','number')+input('Height',''+Math.round(o.h),'h','number')+input('Angle',''+Math.round(o.angle),'angle','number')+input('Size',''+Math.round(o.size),'size','number')+input('Color',o.color,'color','color')+'</div>','Apply',async()=>{
    const w=Number(field('w')),h=Number(field('h')),size=Number(field('size'))
    demand(w>ZERO&&h>ZERO&&size>ZERO&&w*h<=cfg['render.media.maxDecodePixels'],'Check dimensions')
    if(!fresh)this.remember()
    Object.assign(o,{w,h,angle:Number(field('angle')),size,color:field('color')})
    if(text){o.value=field('words');o.font=field('font');o.align=field('align')}
    if(o.kind==='Text'){o.tag=field('texttag').trim();o.italic=($('italic') as HTMLInputElement).checked;o.underline=($('underline') as HTMLInputElement).checked}
    if(target){o.page=target.pages[Number(field('page'))-ONE]!.id;o.display=field('display')}
    if(fresh)await this.insert(o,modal().querySelector<HTMLInputElement>('#replaceInk')?.checked?original:[])
    else{await this.art.load(o);this.sel.update();await this.save()}
   })
  if(text)textbar(o,this.v,this.lib,fresh)
 }
 private copyObjects(){
  const items=structuredClone(this.sel.items)
  each(this.sel.ink,shape=>{
   const {bounds:b,source}=shape
   const o=make('Path','',b.left,b.top)
   o.w=o.sourceWidth=Math.max(ONE,b.right-b.left)
   o.h=o.sourceHeight=Math.max(ONE,b.bottom-b.top)
   o.color=source.style.color;o.size=source.style.width
   o.opacity=source.style.opacity
   let path=''
   each(splitLines([shape]),line=>each(line.samples,(p,i)=>{
    path+=(i?'L':'M')+(p.x-b.left)+' '+(p.y-b.top)
    if(line.samples.length===ONE)path+='L'+(p.x-b.left)+' '+(p.y-b.top)
   }))
   if(path){o.path=path;add(items,o)}
  })
  this.lib.copied=items;this.lib.clipboardId=uuid()
 }
 private async pasteObjects(){
  const copies=structuredClone(this.lib.copied)
  demand(copies.length,'Copy a selection first')
  let b=area(copies[ZERO]!)
  each(copies,o=>b=union(b,area(o)))
  const c=this.v.cam.doc({x:innerWidth*HALF,y:innerHeight*HALF})
  const dx=c.x-(b.left+b.right)*HALF,dy=c.y-(b.top+b.bottom)*HALF
  demand(this.p.items.length+copies.length<=cfg['runtime.limits.maxIterations'],'Page is full')
  this.remember()
  each(copies,o=>{
   o.id=uuid();o.x+=dx;o.y+=dy
   if(o.kind==='Card')add(this.d.slides,o.id)
   add(this.p.items,o)
  })
  await this.load();this.sel.activate();this.sel.select(copies);await this.save()
 }
 private async crop(){
  await this.ready
  let b:Box|undefined
  each(this.sel.items,o=>{
   const rect=extent(o,o.size*HALF)
   b=b?union(b,rect):rect
  })
  each(this.sel.ink,o=>b=b?union(b,o.bounds):o.bounds)
  demand(b,'Select objects first')
  const result=document.createElement('canvas')
  demand((b.right-b.left)*(b.bottom-b.top)<=cfg['render.media.maxDecodePixels'],'Selection too large')
  result.width=Math.ceil(b.right-b.left);result.height=Math.ceil(b.bottom-b.top)
  const ctx=result.getContext('2d')!
  ctx.translate(-b.left,-b.top)
  const painter=new MaskPainter(ctx,this.v.snapshot.effective,clock)
  try{each(this.sel.ink,s=>painter.draw(s))}finally{painter.close()}
  this.art.paint(ctx,choose(this.p.items,o=>this.sel.items.includes(o)))
  return asBlob(result)
 }
 async action(a:string,id:string,change:Change){
  const {sel,lib,p,d}=this,o=sel.items[ZERO]
  const edit={ids:transform(sel.ink,s=>s.source.id),cx:ZERO,cy:ZERO,scale:ONE,angle:ZERO,dx:ZERO,dy:ZERO}
  switch(a){
   case 'select':if(sel.selected())sel.clear();sel.activate();return
   case 'ruler':ruler(this.v);return
   case 'shape':shapePicker();return
   case 'shapeAdd':{
    const obj=make(id)
    if(['Square','Circle','Star'].includes(id))obj.h=obj.w
    return this.insert(obj)
   }
   case 'addText':case 'equation':this.edit(make(a==='equation'?'Equation':'Text'),true);return
   case 'image':show('Insert image',item('device','photo','From device')+item('camera','camera','From camera'));return
   case 'device':case 'camera':upload('image/*',async files=>this.photo(files[ZERO]!),this.fail,false,a==='camera');return
   case 'properties':this.properties(o);return
   case 'resetAngle':if(o){this.remember();o.angle=ZERO;sel.update();await this.save()}return
   case 'quickEdit':case 'modify':if(o)this.edit(o);return
   case 'recolor':{
    const style=sel.ink[ZERO]!.source.style
    this.form('Ink properties',input('Ink color',style.color,'color','color')+input('W',String(style.width),'width','number').replace('type="number"','type="number" step="any"')+input('Opa%',String(Math.round(style.opacity*PCT)),'opacity','number'),'Apply',async()=>{
     const width=Number(field('width')),opacity=Number(field('opacity'))/PCT
     demand(width>ZERO&&width<=cfg['render.pipeline.tileSizePx']&&opacity>=ZERO&&opacity<=ONE,'Invalid ink properties')
     await this.adjust({...edit,width,opacity,color:field('color')},ONE,ONE)
    });return
   }
   case 'raise':case 'lower':this.remember();p.items=shiftLayer(p.items,sel.items,a==='raise');await this.save();return
   case 'delete':return this.adjust({...edit,remove:true},ONE,ONE)
   case 'front':case 'backward':{
    this.remember();const others=choose(p.items,x=>!sel.items.includes(x))
    p.items=a==='front'?[...others,...sel.items]:[...sel.items,...others];await this.save();return
   }
   case 'pasteObjects':return this.pasteObjects()
   case 'copy':{
    this.copyObjects()
    try{
    const text=o?.kind==='Text'&&sel.items.length===ONE&&!sel.ink.length
    const markup=new Blob(['<span data-atlas="'+lib.clipboardId+'">'+(text?E(o!.value):'')+'</span>'],{type:'text/html'})
    const payload:Record<string,Blob>={'text/html':markup}
    if(text)payload['text/plain']=new Blob([o!.value],{type:'text/plain'})
    else payload['image/png']=await this.crop()
    await navigator.clipboard.write([new ClipboardItem(payload)])
    this.tell('Copied')
    }catch{this.tell('Copied within Atlas. Use Insert → Paste editable copy.')}
    return
   }
   case 'paste':{
    const clip=(await navigator.clipboard.read())[ZERO]!
    if(lib.clipboardId&&clip.types.includes('text/html')&&(await (await clip.getType('text/html')).text()).includes(lib.clipboardId))return this.pasteObjects()
    if(clip.types.includes('image/png'))return this.photo(await clip.getType('image/png'))
    return this.insert(make('Text',await navigator.clipboard.readText()))
   }
   case 'flatten':return this.photo(await this.crop())
   case 'photoEdit':if(o?.url)await editImage((await lib.blob(o.url))!,this.form,async blob=>{
    this.remember();const pic=await image(blob);o.h=o.w*pic.height/pic.width;o.url=uuid();await lib.save(new Map([[o.url,blob]]));await this.art.load(o);await this.save()
   });return
   case 'cardNext':case 'cardPrev':{
    const ref=o&&lib.doc(o.value)
    demand(o&&ref&&!ref.trash,'Source missing')
    const n=ref.pages.indexOf(lib.pageOf(ref,o.page))
    this.remember()
    o.page=ref.pages[(n+ref.pages.length+(a==='cardNext'?ONE:-ONE))%ref.pages.length]!.id
    await this.art.load(o);await this.save();return
   }
   case 'card':{const x=make('Card',id);x.w*=TWO;x.h*=TWO;return this.insert(x)}
   case 'connect':if(o){
    if(!this.connecting){this.connecting=o.id;this.tell('Select another card and choose Connect here')}
    else{if(o.id!==this.connecting){this.remember();add(d.edges,[this.connecting,o.id])};this.connecting='';await this.save()}
   }return
   case 'slides':show('Presentation order',list(d.slides,(key,i)=>{
    const x=choose(p.items,r=>r.id===key)[ZERO]
    return x?item('firstSlide','open',(i+ONE)+' · '+(lib.doc(x.value)?.title||'Missing')+' · Move first',key):''
   }));return
   case 'firstSlide':this.remember();d.slides=lib.recent(d.slides,id);await this.save();return
   case 'resumeSlide':case 'present':case 'advance':case 'prior':{
    const cards=choose(p.items,x=>x.kind==='Card')
    const order=choose(d.slides,k=>!!choose(cards,x=>x.id===k).length)
    demand(order.length,'Add a document reference to present')
    this.index=a==='resumeSlide'?Math.min(lib.active!.scroll,order.length-ONE):a==='present'?ZERO:(this.index+(a==='prior'?-ONE:ONE)+order.length)%order.length
    lib.active!.scroll=this.index
    const x=choose(cards,x=>x.id===order[this.index])[ZERO]!
    const target=lib.doc(x.value);demand(target&&!target.trash,'Missing reference')
    const file=await lib.blob('preview/'+lib.pageOf(target,x.page).id)
    show(target.title,'<div id="slide"></div><div class="actions">'+cmd('prior','left','Previous')+cmd('jump','open','Open',target.id+'|'+(x.page??''))+cmd('advance','right','Next')+'</div>','','importer')
    const slide=$('slide')
    if(target.type==='HTML'){
     const frame=document.createElement('iframe')
     frame.referrerPolicy='no-referrer';frame.sandbox.add('allow-scripts');frame.title=target.title
     frame.srcdoc=htmlPreview(target.body);slide.append(frame)
    }else if(x.display==='Continuous'||x.display==='Horizontal'){
     if(x.display==='Horizontal')slide.classList.add('horizontal')
     slide.classList.add('continuous');slide.innerHTML=list(target.pages,o=>cover(target,o))
     onPanelClose(assets(lib,slide))
    }else if(file)slide.append(await image(file))
    else slide.textContent=target.body
    return
   }
   case 'ocrPage':case 'convert':{
    const pageScan=a==='ocrPage',languages=pageScan?['en','th','ch']:['en','th','ch','tex']
    const labels:Record<string,string>={en:'English',th:'ไทย',ch:'简体中文',tex:'LaTeX'}
    const order=lib.s.language&&languages.includes(lib.s.language)?lib.recent(languages,lib.s.language):languages
    show(pageScan?'Read scanned page':'Convert handwriting',list(order,lang=>item(pageScan?'scan':'recognize','pen',labels[lang]!,lang)));return
   }
   case 'scan':{
    lib.s.language=id
    const text=await recognize(id,[],this.v,this.v.root.querySelector<HTMLCanvasElement>('.pdfBase')!)
    if(text)this.form('Review scanned text','<textarea name="ocr" id="scanText">'+E(text)+'</textarea>','Index page',async()=>{
     p.ocr=field('ocr');await this.save()
    })
    return
   }
   case 'recognize':{
    if(id!=='tex')lib.s.language=id
    const ink=sel.ink.length?sel.ink:(await this.v.ink.send({kind:'region',box:{left:ZERO,top:ZERO,right:p.w,bottom:p.h}})).shapes!
    const result=await recognize(id,ink,this.v)
    if(result)this.edit(make(id==='tex'?'Equation':'Text',result),true,transform(ink,s=>s.source.id))
    return
   }
  }
 }
}
