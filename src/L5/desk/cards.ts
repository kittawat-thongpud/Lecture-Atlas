import {ONE,ZERO,TWO,defaults as cfg} from '../../L1/generated/registry.js'
import {Shelf,each,choose,type Item,type Page} from '../../L4/library/catalog.js'
import {E} from './icons.js'
import {list} from './ui.js'

// Only the inert SVG image decoder sees the markup. No live HTML on the Board.
export async function poster(source:string){
 const box=document.createElement('template')
 box.innerHTML=source
 const div=document.createElement('div')
 div.append(box.content)
 each(Array.from(div.querySelectorAll('script,iframe,object,embed,link,base,meta')),node=>node.remove())
 const markup=new XMLSerializer().serializeToString(div)
 const img=new Image(),width=cfg['render.pipeline.tileSizePx']*TWO
 const height=width/TWO
 img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'"><foreignObject width="100%" height="100%">'+markup+'</foreignObject></svg>')
 await img.decode()
 return img
}
export async function strip(lib:Shelf,o:Item,decode:(b:Blob)=>Promise<HTMLImageElement>){
 const doc=lib.doc(o.value)!
 const i=doc.pages.indexOf(lib.pageOf(doc,o.page))
 const pages=doc.pages.slice(i,i+TWO)
 const horizontal=o.display==='Horizontal',canvas=document.createElement('canvas')
 canvas.width=cfg['render.pipeline.tileSizePx']*TWO;canvas.height=canvas.width/TWO
 const c=canvas.getContext('2d')!,w=canvas.width/(horizontal?pages.length:ONE),h=canvas.height/(horizontal?ONE:pages.length)
 const render=async(p:Page,index:number)=>{
  const blob=await lib.blob('preview/'+p.id)
  const img=blob?await decode(blob):undefined
  const k=Math.min((w-TWO)/(img?.width??p.w),(h-TWO)/(img?.height??p.h))
  const width=(img?.width??p.w)*k,height=(img?.height??p.h)*k
  const x=(horizontal?index*w:ZERO)+(w-width)/TWO,y=(horizontal?ZERO:index*h)+(h-height)/TWO
  c.fillStyle=p.paper;c.fillRect(x,y,width,height)
  if(img)c.drawImage(img,x,y,width,height)
  c.strokeStyle='#c0c8dd';c.strokeRect(x,y,width,height)
 }
 await render(pages[ZERO]!,ZERO)
 if(pages[ONE])await render(pages[ONE],ONE)
 const img=new Image();img.src=canvas.toDataURL();await img.decode();return img
}
export function boardHtml(lib:Shelf,p:Page,src:string){
 const title=E(lib.current().d.title)
 const parts=choose(p.items,x=>['Text','Equation','Card'].includes(x.kind))
 const markup=list(parts,(x,i)=>{
  const ref=x.kind==='Card'?lib.doc(x.value):undefined
  const label=x.kind==='Card'?ref&&!ref.trash?ref.title:'Unavailable reference':x.value
  const style='left:calc(100% * '+x.x/p.w+');top:calc(100% * '+x.y/p.h+');width:calc(100% * '+x.w/p.w+');height:calc(100% * '+x.h/p.h+');transform:rotate('+x.angle+'deg)'
  return '<a href="#ref'+i+'" style="'+E(style)+'" aria-label="'+E(label)+'"></a>'
 })
 const notes=list(parts,(x,i)=>{
  const ref=x.kind==='Card'?lib.doc(x.value):undefined
  const label=x.kind==='Card'?ref&&!ref.trash?ref.title+' · '+ref.type+' · '+(ref.pages.indexOf(lib.pageOf(ref,x.page))+ONE):'Unavailable reference':x.value
  return '<li id="ref'+i+'"><strong>'+E(x.kind)+'</strong> '+E(label)+'</li>'
 })
 return '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>'+title+'</title><style>body{font:1rem system-ui;max-width:80rem;margin:auto;padding:1rem}figure{position:relative;margin:0}img{display:block;width:100%}a{position:absolute}a:hover,a:focus,li:target{outline:2px solid #315fd6}li{padding:1rem;white-space:pre-wrap}</style><h1>'+title+'</h1><figure><img alt="'+title+'" src="'+src+'">'+markup+'</figure><ol>'+notes+'</ol>'
}
