import {Shelf,entry,page,add,each,choose,transform,clock,type Entry,type Page} from '../../L4/library/catalog.js'
import {ZERO,ONE,defaults as cfg,DEFAULT_WIDTH,MS} from '../../L1/generated/registry.js'
import {Bound} from '../../L1/bounds.js'
import {demand} from '../../L1/storage/db.js'
import {show,modal,list,button,cmd} from './ui.js'
import {$,E,I,kind} from './icons.js'
import type {Ports} from './ports.js'
import type {OpenPdf} from '../reader.js'
import {legacy} from './legacy.js'

export function upload(accept:string,handler:(files:File[])=>Promise<void>,fail:(e:unknown)=>void,multiple=false,camera=false){
 const el=document.createElement('input')
 el.type='file';el.accept=accept;el.multiple=multiple
 if(camera)el.capture='environment'
 el.onchange=()=>{if(el.files?.length)void handler(Array.from(el.files)).catch(fail)}
 el.click()
}
import {raster,asBlob} from './raster.js'
export {raster,asBlob}
interface Batch {d:Entry;file:File;selected:boolean;first:number;last:number;preview:string;error:string}
export class Imports {
 private rows:Batch[]=[]
 private active=false
 constructor(private lib:Shelf,private ports:Ports,private fail:(e:unknown)=>void,private done:()=>Promise<void>){}
 openPicker(){
  upload('.pdf,.txt,.html,.htm,.md,.atlas',async files=>{
   demand(files.length<=cfg['runtime.limits.maxQueueDepth'],'Too many files')
   if(files.length===ONE&&/\.atlas$/i.test(files[ZERO]!.name)){
    await legacy(this.lib,files[ZERO]!,this.ports);await this.done();return
   }
   this.rows=[]
   show('Checking documents','<p>Preparing previews…</p>')
   const guard=new Bound(files.length,clock()+cfg['workers.ai.ocrTimeoutMs'],clock)
   let total:number=ZERO
   let i:number=ZERO
   for(;i<files.length&&guard.take();i++){
    if(!modal().open)return
    const f=files[i]!,name=f.name,ext=name.split('.').pop()!.toLowerCase()
    const d=entry(ext==='pdf'?'PDF':ext==='html'||ext==='htm'?'HTML':'Note',name,this.lib.s.folder)
    const row:Batch={d,file:f,selected:true,first:ONE,last:ONE,preview:'',error:''}
    add(this.rows,row)
    try{
     total+=f.size
     demand(total<=cfg['storage.import.maxArchiveBytes'],'Import size limit')
     if(d.type==='PDF'){
      const src=await this.ports.openPdf(new Uint8Array(await f.arrayBuffer()))
      row.last=src.numPages;await src.destroy()
      demand(row.last<=cfg['storage.import.maxPages'],'Page limit')
      row.preview=(await raster(this.ports.openPdf,f,ONE,cfg['render.pipeline.tileSizePx'])).toDataURL()
     }else{
      demand(['md','txt','html','htm'].includes(ext)&&f.size<=cfg['documents.html.maxSourceBytes'],'Unsupported file or too large')
      d.body=await f.text()
     }
    }catch{row.selected=false;row.error='Cannot open file'}
   }
   demand(i===files.length,'Import deadline')
   if(modal().open)this.grid()
  },this.fail,true)
 }
 private grid(){
  const folder=this.lib.s.folder,folders=choose(this.lib.s.docs,d=>d.type==='Folder'&&!d.trash)
  show('Import documents',`<label>Destination<select id="importTarget"><option value="">Library</option>${list(folders,d=>'<option value="'+E(d.id)+'" '+(folder===d.id?'selected':'')+'>'+E([...transform(this.lib.parents(d).reverse(),o=>o.title),d.title].join(' / '))+'</option>')}</select></label><p>Select files. A duplicate name creates a separate document.</p><div class="grid">${list(this.rows,({d,selected,preview,error,file,last},i)=>
   `<article class="card">${button('pick','',d.title,String(i),'thumb '+(selected?'selected':''),(preview?'<img class="art" src="'+preview+'">':kind(d))+`<span class="pick ${selected?'mark':''}">${selected?I('check'):''}</span>`)}
   <div class="meta"><div class="names"><div class="clip">${E(d.title)}</div><small>${error||d.type+' · '+Math.ceil(file.size/MS)+' KB'}</small></div>${error?'':button('inspect','info','Preview '+d.title,String(i))}</div>
   ${d.type==='PDF'&&!error?`<label>Pages <input class="range" value="1-${last}" data-range="${i}"></label>`:''}</article>`)}</div>
   <p id="problem" role="status"></p><div class="actions">${cmd('dismiss','','Cancel','','btn')}${cmd('batch','import','Import selected','','primary')}</div>`,'','importer')
 }
 async action(a:string,id:string){
  if(a==='pick'){
   const row=this.rows[Number(id)]!;if(row.error)return
   row.selected=!row.selected
   const b=modal().querySelector<HTMLElement>('[data-do=pick][data-id="'+id+'"]')!
   b.classList.toggle('selected',row.selected)
   const tick=b.querySelector('.pick')!;tick.classList.toggle('mark',row.selected);tick.innerHTML=row.selected?I('check'):''
  }else if(a==='inspect'){
   const [index,n]=id.split('|'),row=this.rows[Number(index)]!,num=Number(n||ONE)
   const prev=modal().querySelector('.frame')!
   prev.setAttribute('hidden','')
   modal().querySelector('.fileDetail')?.remove()
   const detail=document.createElement('div');detail.className='frame fileDetail'
   detail.innerHTML=cmd('returnGrid','back','All files')+'<h2>'+E(row.d.title)+'</h2>'
   modal().append(detail)
   if(row.d.type==='PDF'){
    const canvas=await raster(this.ports.openPdf,row.file,num,DEFAULT_WIDTH)
    canvas.className='art'
    detail.insertAdjacentHTML('beforeend',`<div class="row">${num>ONE?button('inspect','left','Previous',index+'|'+(num-ONE)):''}${num} / ${row.last} ${num<row.last?button('inspect','right','Next',index+'|'+(num+ONE)):''}</div>`)
    detail.append(canvas)
   }else detail.insertAdjacentHTML('beforeend','<pre>'+E(row.d.body)+'</pre>')
  }else if(a==='returnGrid'){
   modal().querySelector('.fileDetail')?.remove();modal().querySelector('.frame')?.removeAttribute('hidden')
  }else await this.publish()
 }
 private async publish(){
  const destination=($('importTarget') as HTMLSelectElement).value
  const files=new Map<string,Blob>(),docs:Entry[]=[]
  each(this.rows,({file,d,first,last,selected},i)=>{
   if(!selected)return
   d.parent=destination;add(docs,d)
   if(d.type!=='PDF')return
   const text=modal().querySelector<HTMLInputElement>('[data-range="'+i+'"]')!.value
   const [lo,hi]=range(text,last)
   files.set(d.id,file)
   d.pages=Array.from({length:hi-lo+ONE},(_,index)=>({...page(),number:lo+index,source:d.id}))
  })
  demand(docs.length,'Select at least one file')
  const goal=cfg['storage.import.maxPages']
  let count:number=ZERO
  each(docs,d=>count+=d.pages.length)
  demand(count<=goal,'Page limit')
  const g=new Bound(goal,clock()+cfg['workers.ai.ocrTimeoutMs'],clock)
  const todo:Page[]=[]
  each(docs,d=>each(d.pages,p=>{if(p.source)add(todo,p,goal)}))
  let i:number=ZERO
  for(;i<todo.length&&g.take();i++){
   const p=todo[i]!
   if(!modal().open)return
   $('problem').textContent='Preparing '+(i+ONE)+' / '+todo.length
   const image=await raster(this.ports.openPdf,files.get(p.source!)!,p.number!,DEFAULT_WIDTH,p)
   files.set('preview/'+p.id,await asBlob(image))
   image.width=ZERO
  }
  demand(i===todo.length,'Import exceeded time limit. Select fewer pages.')
  if(!modal().open)return
  const before=this.lib.s.docs
  const previous=this.lib.s.folder
  this.lib.s.folder=destination
  this.lib.s.docs=[...docs,...before]
  try{await this.lib.save(files)}catch(err){this.lib.s.docs=before;this.lib.s.folder=previous;throw err}
  this.rows=[];modal().close();await this.done()
 }
}
export function range(text:string,last:number){
 demand(/^\s*\d+(\s*-\s*\d+)?\s*$/.test(text),'Enter a page or range such as 2-5')
 const [a,b]=text.split('-'),lo=Number(a),hi=Number(b??a)
 demand(lo>=ONE&&hi>=lo&&hi<=last,'Page range outside document')
 return [lo,hi] as const
}
