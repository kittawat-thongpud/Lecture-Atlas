import {ONE,ZERO,RGBA,type Values} from '../../L1/generated/registry.js'
import {each,add,type Item} from '../../L4/library/catalog.js'
import type {InkStack} from '../ink-stack.js'
import {cutOf} from './stack.js'

// Place native animation nodes between static runs. No canvas redraw, GIF
// decoding or per-frame subscription is needed while a GIF is playing.
export class ArtPlanes {
 private extra:HTMLCanvasElement[]=[]
 private group=new Map<string,number>()
 private order:Element[]=[]
 constructor(private main:HTMLCanvasElement,readonly anchor:Element,private v:Values,private stack:InkStack){
  anchor.before(main)
 }
 close(){
  each(this.extra,c=>{c.remove();c.width=ZERO})
  this.extra=[];this.order=[];this.group.clear()
 }
 arrange(items:Item[],moving:Map<string,HTMLImageElement>,edges:boolean){
  let pending=edges,cut:number=ZERO,index:number=ZERO
  const order:Element[]=[]
  this.group.clear()
  const canvas=()=>{
   if(!index)return this.main
   let c=this.extra[index-ONE]
   if(!c){
    c=document.createElement('canvas');c.dataset.layer='art-slice'
    add(this.extra,c)
   }
   return c
  }
  each(items,o=>{
   const live=moving.get(o.id)
   if(cutOf(o)>cut){
    cut=cutOf(o)
    const ink=this.stack.layer(cut)
    if(ink){
     if(pending){add(order,canvas());index++;pending=false}
     add(order,ink)
    }
   }
   this.group.set(o.id,index)
   if(!live){pending=true;return}
   if(pending){add(order,canvas());index++;pending=false}
   add(order,live)
  })
  if(pending||!index){add(order,canvas());index++}
  const extra=index-ONE
  each(this.extra.slice(extra),c=>{c.remove();c.width=ZERO})
  this.extra.length=extra
  // Extra buffers share the media allowance, even on a high-DPI page.
  if(extra){
   const scale=Math.min(ONE,Math.sqrt(this.v['render.media.maxDecodedBytes']/(extra*RGBA*this.main.width*this.main.height)))
   const w=Math.ceil(this.main.width*scale),h=Math.ceil(this.main.height*scale)
   each(this.extra,c=>{
    if(c.width===w&&c.height===h)return
    c.width=w;c.height=h
    c.getContext('2d')!.scale(w/this.main.width,h/this.main.height)
   })
  }
  let changed=order.length!==this.order.length
  each(order,(el,i)=>{if(el!==this.order[i])changed=true})
  if(changed){
   let ref=this.anchor
   each(order.slice().reverse(),el=>{if(el.nextSibling!==ref)ref.before(el);ref=el})
   this.order=order
  }
 }
 context(id:string){
  const index=this.group.get(id)??ZERO
  return (this.extra[index-ONE]??this.main).getContext('2d')!
 }
 begin(clip?:import('../../L3/rtree.js').Box){
  each([this.main,...this.extra],el=>{
   const c=el.getContext('2d')!
   if(clip){
    const x=Math.floor(clip.left),y=Math.floor(clip.top)
    c.save();c.beginPath();c.rect(x,y,Math.ceil(clip.right)-x,Math.ceil(clip.bottom)-y);c.clip()
   }
   c.clearRect(ZERO,ZERO,this.main.width,this.main.height)
  })
 }
 end(){each([this.main,...this.extra],el=>el.getContext('2d')!.restore())}
}
