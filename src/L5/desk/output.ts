import {boardHtml} from './cards.js'
import {ZERO,ONE,defaults as cfg} from '../../L1/generated/registry.js'
import {Shelf,clock} from '../../L4/library/catalog.js'
import {Bound} from '../../L1/bounds.js'
import {demand} from '../../L1/storage/db.js'
import {range,asBlob} from './imports.js'
import {input,select,field} from './ui.js'
import type {Form,Report,Ports} from './ports.js'
import type {native} from '../native.js'
import {E} from './icons.js'

import {preservePdf} from './annotate.js'
export function url(blob:Blob){
 return new Promise<string>((ok,no)=>{
  const reader=new FileReader()
  reader.onload=()=>ok(String(reader.result))
  reader.onerror=()=>no(reader.error)
  reader.readAsDataURL(blob)
 })
}
export async function download(setup:ReturnType<typeof native>,name:string,blob:Blob){
 const file=new File([blob],name,{type:blob.type})
 if(await setup.saveFile(file))return
 if(/Android/.test(navigator.userAgent)&&navigator.canShare?.({files:[file]})){
  await navigator.share({files:[file]});return
 }
 const link=document.createElement('a')
 link.href=URL.createObjectURL(blob);link.download=name;link.click()
 const {wakeDeadline}=await import('../../L1/scheduler.js')
 wakeDeadline(cfg['runtime.limits.hostTimeoutMs'],()=>URL.revokeObjectURL(link.href))
}
export function output(lib:Shelf,form:Form,ports:Ports,setup:ReturnType<typeof native>,fail:Report){
 const {d,p}=lib.current(),text=d.type==='Note'||d.type==='HTML'
 const formats=d.type==='Note'?['TXT']:d.type==='HTML'?['HTML']:d.type==='Board'?['HTML','PNG','PDF']:['PDF','PNG']
 form('Export and print',select('Format','format',[...formats,'Print'],formats[ZERO]!)+(text?'':input('PDF or print range','1-'+d.pages.length)),'Continue',async()=>{
  const format=field('format'),name=d.title.replace(/[\\/:*?"<>|]/g,'_')
  const get=async(id:string)=>{
   const file=await lib.blob('preview/'+id)
   if(file)return file
   const o=lib.pageOf(d,id),c=document.createElement('canvas')
   c.width=o.w;c.height=o.h
   const ctx=c.getContext('2d')!;ctx.fillStyle=o.paper;ctx.fillRect(ZERO,ZERO,o.w,o.h)
   return asBlob(c)
  }
  if(format==='Print'){
   const root=document.createElement('div')
   root.className='printing';document.querySelector('.printing')?.remove();document.body.append(root)
   if(text)root.textContent=d.body
   else{
    const [lo,hi]=range(field('name'),d.pages.length),g=new Bound(hi,clock()+cfg['workers.ai.ocrTimeoutMs'],clock)
    let i=lo-ONE
    for(;i<hi&&g.take();i++){const pic=new Image();pic.src=await url(await get(d.pages[i]!.id));await pic.decode();root.append(pic)}
    demand(i===hi,'Print time limit')
   }
   if(!await setup.print())window.print()
   return
  }
  if(text)return download(setup,name+(d.type==='Note'?'.txt':'.html'),new Blob([d.body],{type:d.type==='Note'?'text/plain':'text/html'}))
  if(format==='PNG')return download(setup,name+'.png',await get(p.id))
  if(format==='HTML')return download(setup,name+'.html',new Blob([boardHtml(lib,p,await url(await get(p.id)))],{type:'text/html'}))
  const [first,last]=range(field('name'),d.pages.length),engine=await ports.encoder(),doc=await engine.PDFDocument.create()
  if(d.type==='PDF'){
   await preservePdf(lib,engine,doc,d.pages.slice(first-ONE,last))
   return download(setup,name+'.pdf',new Blob([await doc.save()],{type:'application/pdf'}))
  }
  const g=new Bound(last,clock()+cfg['workers.ai.ocrTimeoutMs'],clock)
  let i=first-ONE
  for(;i<last&&g.take();i++){
   const o=d.pages[i]!,img=await doc.embedPng(await (await get(o.id)).arrayBuffer())
   doc.addPage([o.w,o.h]).drawImage(img,{x:ZERO,y:ZERO,width:o.w,height:o.h})
  }
  demand(i===last,'Export time limit')
  await download(setup,name+'.pdf',new Blob([await doc.save()],{type:'application/pdf'}))
 })
}
