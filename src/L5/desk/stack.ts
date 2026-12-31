import {ONE,ZERO,defaults as cfg} from '../../L1/generated/registry.js'
import {each,add,choose,transform,clock,type Item} from '../../L4/library/catalog.js'
import {Bound,validationSlice} from '../../L1/bounds.js'
import {order} from '../../L3/rtree.js'
import type {Shape} from '../../L3/edit.js'

// One ordering for display, export, clipboard and hit testing. Consecutive
// objects can share a cut. Their order within it is the page array order.
export const cutOf=(item:Item)=>item.inkBefore??ZERO
export function cutsFor(items:Item[],next:number){
 const cuts:number[]=[]
 let last:number=ZERO
 each(items,o=>{
  const cut=cutOf(o)
  const value=Number.isSafeInteger(cut)?Math.max(last,Math.min(cut,next)):last
  if(value!==cut)o.inkBefore=value
  if(value>last)add(cuts,value)
  last=value
 })
 return cuts
}
export function arrange(items:Item[],selected:Item[],action:string,next:number){
 const picked=new Set(selected)
 if(action==='front'||action==='backward'){
  const rest=choose(items,o=>!picked.has(o)),part=choose(items,o=>picked.has(o))
  const front=action==='front'
  each(part,o=>{o.inkBefore=front?next:ZERO})
  return front?[...rest,...part]:[...part,...rest]
 }
 // Walk from the leading edge so adjacent selected objects move together.
 return shiftLayer(items,selected,action==='raise',next)
}
export function shiftLayer(items:Item[],selected:Item[],forward:boolean,next=ZERO as number){
 const picked=new Set(selected)
 const order=forward?items.slice().reverse():items.slice()
 each(order,(o,i)=>{
  if(!picked.has(o))return
  const other=order[i-ONE],at=cutOf(o)
  if(other&&cutOf(other)===at){
   if(!picked.has(other)){order[i-ONE]=o;order[i]=other}
  }else if(at||next)o.inkBefore=forward?Math.min(next,at+ONE):Math.max(ZERO,at-ONE)
 })
 return forward?order.reverse():order
}

export function inOrder(items:Item[],ink:Shape[],object:(o:Item)=>void,line:(s:Shape)=>void){
 // Region queries use spatial index traversal, not stacking order.
 if(ink.length>cfg['runtime.limits.maxQueryCandidates'])throw Error('Selection limit')
 const limit=(ink.length+ONE)*(ONE+Math.ceil(Math.log2(Math.max(ONE,ink.length))))
 const work=new Bound(limit,clock()+cfg['runtime.limits.hostTimeoutMs'],clock)
 const sorted=order(transform(ink,shape=>({stroke:shape.source,start:ZERO,shape})),work)
 let i:number=ZERO
 const pens:Shape[]=[]
 const flush=()=>{each(pens,line);pens.length=ZERO}
 each(sorted,({shape:s})=>{
  const end=items.length
  const g=validationSlice(clock)
  for(;i<end&&g.take();i++){
   if(cutOf(items[i]!)>s.source.z)break
   flush();object(items[i]!)
  }
  if(s.source.style.tool==='marker')line(s)
  else add(pens,s)
 })
 flush()
 each(items.slice(i),o=>object(o))
}
