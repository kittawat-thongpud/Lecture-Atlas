import {ZERO,ONE,TWO,HALF,RIGHT_DEG,defaults as cfg} from '../../L1/generated/registry.js'
import {each,type Page,type Shelf} from '../../L4/library/catalog.js'
import {demand} from '../../L1/storage/db.js'
import type {Ports,Studio} from './ports.js'

interface TextPage{
 getTextContent():Promise<{items:{str?:string;transform:number[];width:number;dir:string;fontName:string}[];styles:Record<string,{ascent?:number;fontFamily?:string}>}>
 getViewport(q:{scale:number}):{width:number;rotation:number;convertToViewportPoint(x:number,y:number):number[]}
}
export async function textLayer(lib:Shelf,p:Page,v:Studio,ports:Ports){
 const root=v.root
 if(!root.classList.toggle('readingOnly')||root.querySelector('.pdf-text'))return
 const blob=await lib.blob(p.source!)
 demand(blob,'Missing source')
 const pdf=await ports.openPdf(new Uint8Array(await blob.arrayBuffer()))
 try{
  const page=await pdf.getPage(p.number!) as unknown as TextPage
  const scale=p.w/page.getViewport({scale:ONE}).width,view=page.getViewport({scale})
  const content=await page.getTextContent(),layer=document.createElement('div')
  layer.className='pdf-text'
  const ctx=document.createElement('canvas').getContext('2d')!
  each(content.items,row=>{
   if(!row.str)return
   const [a,b,c,d,x,y]=row.transform,meta=content.styles[row.fontName]
   const angle=view.rotation*Math.PI/(TWO*RIGHT_DEG)-Math.atan2(b!,a!)
   const [left,base]=view.convertToViewportPoint(x!,y!)
   const height=Math.hypot(c!,d!)*scale,offset=height*(meta?.ascent??ONE)
   const span=document.createElement('span')
   span.textContent=row.str;span.dir=row.dir
   ctx.font=height+'px '+(meta?.fontFamily??'sans-serif')
   const sx=row.width*scale/Math.max(ONE,ctx.measureText(row.str).width)
   Object.assign(span.style,{left:(left!+offset*Math.sin(angle))+'px',top:(base!-offset*Math.cos(angle))+'px',
     font:ctx.font,lineHeight:'1',transform:'rotate('+angle+'rad) scaleX('+sx+')'})
   layer.append(span)
  })
  root.querySelector('.paper')!.append(layer)
 }catch(e){root.classList.remove('readingOnly');throw e}
 finally{await pdf.destroy()}
}
