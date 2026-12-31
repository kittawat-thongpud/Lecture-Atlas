import {Shelf,entry,page,add,each,choose,transform,clock,type Entry,type Page} from '../../L4/library/catalog.js'
import {ZERO,ONE,defaults as cfg,DEFAULT_WIDTH,MS} from '../../L1/generated/registry.js'
import {Bound} from '../../L1/bounds.js'
import {demand} from '../../L1/storage/db.js'
import {show,modal,list,button,cmd} from './ui.js'
import {$,E,I,kind} from './icons.js'
import type {Ports} from './ports.js'
import type {OpenPdf} from '../reader.js'
export function asBlob(c:HTMLCanvasElement){
 return new Promise<Blob>((ok,no)=>c.toBlob(b=>b?ok(b):no(Error('Image encoding failed'))))
}
export async function raster(open:OpenPdf,file:Blob,n:number,width:number,target?:Page,ready?:(v:{convertToViewportPoint(x:number,y:number):number[];scale:number})=>void){
 const src=await open(new Uint8Array(await file.arrayBuffer()))
 try{return await rasterPage(src,n,width,target,ready)}finally{await src.destroy()}
}
export async function rasterPage(src:Awaited<ReturnType<OpenPdf>>,n:number,width:number,target?:Page,ready?:(v:{convertToViewportPoint(x:number,y:number):number[];scale:number})=>void){
  const p=await src.getPage(n),base=p.getViewport({scale:ONE})
  const scale=Math.min(width/base.width,Math.sqrt(cfg['documents.pdf.maxPagePixels']/(base.width*base.height)))
  const viewport=p.getViewport({scale}),c=document.createElement('canvas')
  ready?.(viewport as unknown as Parameters<NonNullable<typeof ready>>[typeof ZERO])
  c.width=Math.ceil(viewport.width);c.height=Math.ceil(viewport.height)
  await p.render({viewport,canvasContext:c.getContext('2d')!,transform:[ONE,ZERO,ZERO,ONE,ZERO,ZERO],background:'#ffffff'}).promise
  if(target){
   target.w=c.width;target.h=c.height
   const text=await (p as unknown as {getTextContent:()=>Promise<{items:{str?:string}[]}>}).getTextContent()
   target.text=transform(text.items,x=>x.str??'').join(' ')
  }
  return c
}
export async function image(blob:Blob){
 const img=new Image(),url=URL.createObjectURL(blob)
 try{img.src=url;await img.decode();return img}finally{URL.revokeObjectURL(url)}
}
