import {ZERO,ONE,TWO,HALF,defaults as cfg} from '../../L1/generated/registry.js'
import {type Item,each,transform,clock} from '../../L4/library/catalog.js'
import type {Shape,Transform} from '../../L3/edit.js'
import {lineLayer} from './line-edit.js'
import {MaskPainter} from '../../L3/paint.js'
import {union,type Box} from '../../L3/rtree.js'
import {deg,type Artwork} from './art.js'
import type {Studio,Report} from './ports.js'

import {center,extent} from './geometry.js'
export function project(o:Item,edit:Transform,x:number,y:number){
 const dx=(o.x+o.w*HALF-edit.cx)*x,dy=(o.y+o.h*HALF-edit.cy)*y
 const w=o.w*x,h=o.h*y
 return {...o,w,h,angle:o.angle+deg(edit.angle),
  x:edit.cx+edit.dx+dx*Math.cos(edit.angle)-dy*Math.sin(edit.angle)-w*HALF,
  y:edit.cy+edit.dy+dx*Math.sin(edit.angle)+dy*Math.cos(edit.angle)-h*HALF,
  color:edit.color??o.color}
}

// Preview geometry on the same artwork surface and in the same stacking order
// used at commit. The document and history stay untouched until pointer up.
export class TransformPreview {
 private dirty:Box|undefined
 private lift:{node:Element;box:Box;position:(d:Transform)=>void}|undefined
 private releasing=false
 constructor(private v:Studio,private art:Artwork,private fail:Report){
  v.services.frames.observe(v.scope,()=>{
   if(this.releasing&&!v.renderPending())this.release()
  })
 }
 objects(items:Item[],next:Item[]){
  const moved=new Map<Item,Item>()
  let dirty:Box|undefined
  each(items,(o,i)=>{
   const n=next[i]!,pad=Math.max(n.size,cfg['render.pipeline.dirtyRectMarginPx'])+TWO
   moved.set(o,n)
   const b=union(extent(o,pad),extent(n,pad))
   dirty=dirty?union(dirty,b):b
  })
  if(!dirty)return
  const clip=this.dirty?union(this.dirty,dirty):dirty
  this.dirty=dirty
  this.art.paint(undefined,transform(this.art.p.items,o=>moved.get(o)??o),clip)
 }
 ink(shapes:Shape[],box:Box,d:Transform){
  if(!shapes.length)return
  if(this.releasing)this.release()
  if(!this.lift&&d.width!==undefined){
   this.lift={...lineLayer(shapes[ZERO]!,center(box)),box}
   this.v.root.querySelector('[data-layer=live]')!.after(this.lift.node)
   void this.v.selectionMask(d.ids,box).catch(this.fail)
  }
  if(!this.lift){
   const canvas=document.createElement('canvas'),w=Math.max(ONE,box.right-box.left),h=Math.max(ONE,box.bottom-box.top)
   const ratio=Math.min(ONE,Math.sqrt(cfg['render.media.maxDecodePixels']/(w*h)),this.art.p.w/w,this.art.p.h/h)
   canvas.width=Math.ceil(w*ratio);canvas.height=Math.ceil(h*ratio)
   const ctx=canvas.getContext('2d')!
   ctx.scale(canvas.width/w,canvas.height/h);ctx.translate(-box.left,-box.top)
   const painter=new MaskPainter(ctx,this.v.snapshot.effective,clock)
   try{each(shapes,s=>painter.draw(s))}finally{painter.close()}
   canvas.className='lifted-ink'
   Object.assign(canvas.style,{width:w+'px',height:h+'px',left:box.left+'px',top:box.top+'px'})
   this.v.root.querySelector('[data-layer=live]')!.after(canvas)
   this.lift={node:canvas,box,position:t=>{
    canvas.style.transform='translate('+t.dx+'px,'+t.dy+'px) rotate('+t.angle+'rad) scale('+t.scale+')'
   }}
   void this.v.selectionMask(d.ids,box).catch(this.fail)
  }
  this.lift.position(d)
 }
 private release(){
  this.lift?.node.remove();this.lift=undefined;this.releasing=false
 }
 committed(){
  this.dirty=undefined
  if(this.lift){this.releasing=true;this.v.services.frames.request()}
 }
 restore(){
  if(this.dirty)this.art.paint()
  this.dirty=undefined
  if(this.lift&&!this.releasing){
   void this.v.selectionMask([],this.lift.box).catch(this.fail)
   this.release()
  }
 }
}
