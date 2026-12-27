import {ZERO,ONE,TWO,RIGHT_DEG,TURN_DEG,PDF_PRECISION,PDF_PRINT,MAX_CHANNEL,HEX_RADIX,defaults as cfg} from '../../L1/generated/registry.js'
import {each,add,clock,transform,type Shelf,type Page} from '../../L4/library/catalog.js'
import {demand} from '../../L1/storage/db.js'
import {Bound} from '../../L1/bounds.js'
import type {Encoder,PdfDoc} from './ports.js'
import type {Line} from './lines.js'

export async function preservePdf(lib:Shelf,engine:Encoder,doc:PdfDoc,pages:Page[]){
 const first=pages[ZERO]!,file=await lib.blob(first.source!)
 demand(file,'Original PDF unavailable')
 const src=await engine.PDFDocument.load(await file.arrayBuffer())
 const sheets=await doc.copyPages(src,transform(pages,p=>p.number!-ONE))
 const g=new Bound(cfg['storage.import.maxPages'],clock()+cfg['workers.ai.ocrTimeoutMs'],clock)
 let i:number=ZERO
 for(;i<pages.length&&g.take();i++){
  const p=pages[i]!,sheet=doc.addPage(sheets[i]!),box=sheet.getCropBox()
  const angle=(sheet.getRotation().angle+TURN_DEG)%TURN_DEG,side=angle% (TWO*RIGHT_DEG)!==ZERO
  const w=side?box.height:box.width,h=side?box.width:box.height
  const xy=(x:number,y:number)=>{
   const u=x*w/p.w,v=y*h/p.h
   const [dx,dy]=angle===RIGHT_DEG?[v,u]:angle===TWO*RIGHT_DEG?[w-u,v]:angle===TURN_DEG-RIGHT_DEG?[h-v,w-u]:[u,h-v]
   return {x:box.x+dx!,y:box.y+dy!}
  }
  const ink=await lib.blob('pdf-ink/'+p.id)
  if(!ink&&await lib.db.read('heads',p.id))throw Error('Open page '+(i+ONE)+' to refresh its ink before export')
  const ctx=doc.context
  if(ink)each(JSON.parse(await ink.text()) as Line[],({samples,style})=>{
   const rgb=transform(style.color.match(/[a-f0-9]{2}/ig)??[],s=>parseInt(s,HEX_RADIX)/MAX_CHANNEL)
   const weight=style.width*w/p.w,pts:number[]=[]
   let left=Infinity,bottom=Infinity,right=-Infinity,top=-Infinity
   const commands=['q /GS gs',rgb.join(' ')+' RG',weight+' w 1 J 1 j']
   each(samples,(s,j)=>{
    const {x,y}=xy(s.x,s.y)
    add(pts,x);add(pts,y)
    left=Math.min(left,x-weight);bottom=Math.min(bottom,y-weight)
    right=Math.max(right,x+weight);top=Math.max(top,y+weight)
    const pt=x.toFixed(PDF_PRECISION)+' '+y.toFixed(PDF_PRECISION)
    add(commands,pt+(j?' l':' m'))
    if(samples.length===ONE)add(commands,pt+' l')
   })
   add(commands,'S Q')
   const rect=[left,bottom,right,top]
   const ap=ctx.flateStream(commands.join('\n'),{Type:'XObject',Subtype:'Form',BBox:rect,Resources:{ExtGState:{GS:{Type:'ExtGState',CA:style.opacity}}}})
   sheet.node.addAnnot(ctx.register(ctx.obj({Type:'Annot',Subtype:'Ink',Rect:rect,InkList:[pts],C:rgb,CA:style.opacity,BS:{W:weight},F:PDF_PRINT,AP:{N:ctx.register(ap)}})))
  })
  if(p.items.length){
   const pic=await lib.blob('pdf-art/'+p.id)
   demand(pic,'Open this page to refresh the object layer before export')
   sheet.drawImage(await doc.embedPng(await pic.arrayBuffer()),{...xy(ZERO,p.h),width:w,height:h,rotate:engine.degrees(angle)})
  }
 }
 demand(i===pages.length,'PDF export deadline')
}
