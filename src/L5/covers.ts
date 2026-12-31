import {EditOrder} from './history.js'
import {ZERO,ONE,HALF,TWO,PCT,type Values} from '../L1/generated/registry.js'
import {limits} from '../L1/generated/extensions.js'
import {validationSlice,visit,type Clock} from '../L1/bounds.js'
import {demand} from '../L1/storage/db.js'
import {extension,type Extension} from '../L1/storage/extensions.js'
import type {CanvasStore} from './canvas-store.js'
import type {Sheet} from './surfaces.js'
import type {Point} from '../L3/ink.js'

export const provider='atlas.plugin.tape-tool'
export interface Mask extends Point {angle:number;length:number;height:number;color:string;pattern:string}
interface Cover {mask:Mask;node:HTMLElement}
export function seal(id:string,mask:Mask):Extension{
  const fallback=JSON.stringify(mask)
  return Object.freeze({provider,id,alt:'Covered answer',fallback,before:null,after:JSON.stringify({version:ONE,cover:mask})})
}
export function decode(e:Extension,size:Sheet):Mask{
  demand(e.provider===provider&&e.fallback.length<=limits.maxFieldBytes,'Cover format')
  const m=JSON.parse(e.fallback) as Mask
  const span=Math.hypot(size.width,size.height)
  demand(m&&Number.isFinite(m.x)&&Number.isFinite(m.y)&&Math.abs(m.x)<=size.width&&Math.abs(m.y)<=size.height&&
    Number.isFinite(m.angle)&&Math.abs(m.angle)<=Math.PI&&m.height>ZERO&&Number.isFinite(m.height)&&m.height<=span&&
    Number.isFinite(m.length)&&m.length>ZERO&&m.length<=span&&typeof m.color==='string'&&/^#[a-fA-F0-9]{6}$/.test(m.color)&&
    (m.pattern==='solid'||m.pattern==='stripe'),'Invalid covered fallback')
  return m
}
export function style(el:HTMLElement,m:Mask){
  el.className='recall-mask '+m.pattern
  el.style.backgroundColor=m.color
  el.style.width=m.length+'px';el.style.height=m.height+'px'
  el.style.transform='translate3d('+m.x+'px,'+(m.y-m.height*HALF)+'px,0) rotate('+m.angle+'rad)'
}
export function contains(m:Mask,p:Point){
  const x=p.x-m.x,y=p.y-m.y,a=Math.cos(m.angle),b=Math.sin(m.angle),u=x*a+y*b
  return u>=ZERO&&u<=m.length&&Math.abs(y*a-x*b)<=m.height*HALF
}

// Inert Core fallback remains after the tool and its leases are gone.
export class Covers {
  private readonly visible=new Map<string,Cover>()
  private readonly order:EditOrder
  constructor(readonly paper:HTMLElement,readonly size:Sheet,private readonly writer:CanvasStore|undefined,
    v:Values,private readonly now:Clock){
    this.order=writer?.order??new EditOrder(v['runtime.limits.maxHistoryOps'])
    if(writer)visit(Array.from(writer.objects.values()),validationSlice(now),e=>{
      if(e.provider===provider)this.show(e,decode(e,size))
    })
  }
  private show(e:Extension,m:Mask){
    demand(this.visible.size<limits.maxRecoveryOps,'Cover capacity')
    const node=this.paper.ownerDocument.createElement('span')
    style(node,m);node.ariaLabel='Covered answer'
    this.paper.append(node);this.visible.set(e.id,{mask:m,node})
  }
  private save(item:Extension){
    const writer=this.writer
    demand(writer,'Open a writable document')
    const current=writer.objects.get(item.id)
    demand((current?.after??null)===item.before&&(!current||current.provider===provider),'Stale cover')
    const data=JSON.stringify(item)
    extension(data,this.now)
    const m=decode(item,this.size)
    demand(!item.after||this.visible.size<limits.maxRecoveryOps,'Too many covers')
    writer.record('extension',undefined,undefined,data)
    if(item.after===null){
      writer.objects.delete(item.id)
      this.visible.get(item.id)?.node.remove();this.visible.delete(item.id)
    }else{
      writer.objects.set(item.id,item)
      this.show(item,m)
    }
  }
  object(swap:()=>void,paired:boolean){this.order.object(swap,paired)}
  observe(notify:(undo:boolean,redo:boolean)=>void){this.order.observe(notify)}
  ink(){this.order.note('ink')}
  commit(m:Mask){
    const e=seal(this.paper.ownerDocument.defaultView!.crypto.randomUUID(),m)
    this.save(e);this.order.note(e)
  }
  step(kind:'undo'|'redo',ink:()=>void){
    this.order.step(kind,e=>e==='ink'?ink():this.save(e))
  }
  toggle(at:Point){
    let match:Cover|undefined
    visit(Array.from(this.visible.values()),validationSlice(this.now),c=>{if(contains(c.mask,at))match=c})
    if(match)match.node.hidden=!match.node.hidden
  }
  reset(){visit(Array.from(this.visible.values()),validationSlice(this.now),c=>{c.node.hidden=false})}
  get count(){return this.visible.size}
  artwork?:{layer:HTMLCanvasElement;draw:(ctx:CanvasRenderingContext2D)=>boolean}
  exportPage(reveal=false){
    const doc=this.paper.ownerDocument,out=doc.createElement('canvas'),{width,height}=this.size
    const base=this.paper.querySelector<HTMLCanvasElement>('canvas[data-layer=committed]')!
    out.width=base.width;out.height=base.height
    const ctx=out.getContext('2d')!
    ctx.scale(out.width/width,out.height/height)
    const color=this.paper.style.backgroundColor
    ctx.fillStyle=color.startsWith('rgb')?color:doc.defaultView!.getComputedStyle(this.paper).backgroundColor
    ctx.fillRect(ZERO,ZERO,width,height)
    const pct=(text:string,n:number,fallback:number)=>text.endsWith('%')?parseFloat(text)*n/PCT:fallback
    visit(Array.from(this.paper.querySelectorAll('canvas')),validationSlice(this.now),el=>{
      const id=el.dataset.layer??''
      if(id.startsWith('ink-run-')||id==='art-slice'||el.hidden||el.closest('.loading-ink')||el.classList.contains('stationery')&&el.style.visibility==='hidden'||id.startsWith('live')||id==='transient'||id.endsWith('-scratch'))return
      if(el===this.artwork?.layer&&this.artwork.draw(ctx))return
      const s=el.style
      ctx.drawImage(el,pct(s.left,width,ZERO),pct(s.top,height,ZERO),pct(s.width,width,width),pct(s.height,height,height))
    })
    this.render(ctx,reveal)
    return out
  }
  render(ctx:CanvasRenderingContext2D,reveal=false){
    if(reveal===true)return
    visit(Array.from(this.visible.values()),validationSlice(this.now),({mask:m})=>{
      ctx.save()
      ctx.translate(m.x,m.y);ctx.rotate(m.angle);ctx.fillStyle=m.color
      ctx.fillRect(ZERO,-m.height/TWO,m.length,m.height)
      ctx.restore()
    })
  }
}
