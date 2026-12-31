import {type Point,type Stroke,point} from './ink.js'
import {type Clock,Bound} from '../L1/bounds.js'
import {type Values,ZERO,ONE,HALF,TWO,BRANCHES,SEGMENT_RUN} from '../L1/generated/registry.js'

export interface Box {left:number;right:number;top:number;bottom:number}
export function box(a:Point,b:Point,pad:number):Box {
  return {left:Math.min(a.x,b.x)-pad,right:Math.max(a.x,b.x)+pad,
    top:Math.min(a.y,b.y)-pad,bottom:Math.max(a.y,b.y)+pad}
}
export function overlap(a:Box,b:Box){
  return a.left<=b.right&&a.right>=b.left&&a.top<=b.bottom&&a.bottom>=b.top
}
export function union(a:Box,b:Box):Box {
  return {left:Math.min(a.left,b.left),right:Math.max(a.right,b.right),
    top:Math.min(a.top,b.top),bottom:Math.max(a.bottom,b.bottom)}
}
export function margin(a:Box,n:number){
  return {left:a.left-n,top:a.top-n,right:a.right+n,bottom:a.bottom+n}
}
function area(a:Box){return (a.right-a.left)*(a.bottom-a.top)}
export interface Chunk {bounds:Box;stroke:Stroke;start:number;end:number}
interface Node {bounds:Box;entries:Entry[];leaf:boolean}
type Entry=Node|Chunk
function attach(n:Node,e:Entry){
  n.bounds=n.entries.length?union(n.bounds,e.bounds):e.bounds
  n.entries[n.entries.length]=e
}
function bucket(e:Entry,leaf:boolean):Node{return {bounds:e.bounds,entries:[e],leaf}}
function split(n:Node,g:Bound){
  const width=n.bounds.right-n.bounds.left,height=n.bounds.bottom-n.bounds.top
  const key=(e:Entry)=>width>height?e.bounds.left+e.bounds.right:e.bounds.top+e.bounds.bottom
  const entries=n.entries
  let i:number=ONE
  for(;i<entries.length&&g.take();i++){
    const e=entries[i]!
    let k:number=ZERO
    for(;k<i&&g.take();k++){
      const a=i-k
      if(key(entries[a-ONE]!)<=key(e))break
      entries[a]=entries[a-ONE]!
    }
    entries[i-k]=e
  }
  if(i!==entries.length)throw Error('Split exhausted')
  const middle=Math.floor(entries.length*HALF)
  const sibling=bucket(entries[middle]!,n.leaf)
  n.entries=[]
  let j:number=ZERO
  for(;j<entries.length&&g.take();j++){
    if(j!==middle)attach(j<middle?n:sibling,entries[j]!)
  }
  if(j!==entries.length)throw Error('Split exhausted')
  return sibling
}
function nextNode(n:Node,b:Box,g:Bound){
  let i:number=ZERO,best=Number.MAX_VALUE,small=Number.MAX_VALUE,choice:Node|undefined
  for(;i<n.entries.length&&g.take();i++){
    const e=n.entries[i] as Node,size=area(e.bounds),cost=area(union(e.bounds,b))-size
    if(cost<best||cost===best&&size<small){choice=e;small=size;best=cost}
  }
  if(!choice||i<n.entries.length)throw Error('Branch exhausted')
  return choice
}
export class Cursor {
  private readonly stack:{node:Node;offset:number}[]=[]
  private steps:number=ZERO
  constructor(node:Node|undefined,private readonly region:Box,private readonly v:Values,private readonly now:Clock){
    if(node&&overlap(node.bounds,region))this.stack[ZERO]={node,offset:ZERO}
  }
  get done(){return !this.stack.length}
  next(){
    const v=this.v,out:Chunk[]=[]
    if(++this.steps>v['runtime.limits.maxCursorsPerJob'])throw Error('Query overflow')
    const max=v['runtime.limits.maxIterations'],g=new Bound(max,this.now()+v['runtime.limits.workerChunkMs'],this.now)
    let i:number=ZERO
    for(;i<max&&g.take();i++){
      const frame=this.stack[this.stack.length-ONE]
      if(!frame||out.length>=v['runtime.limits.maxQueryCandidates'])break
      if(frame.offset>=frame.node.entries.length){this.stack.pop();continue}
      const e=frame.node.entries[frame.offset++]!
      if(!overlap(e.bounds,this.region))continue
      if('stroke' in e)out[out.length]=e
      else this.stack[this.stack.length]={node:e,offset:ZERO}
    }
    return out
  }
}
export class RTree {
  private root:Node|undefined
  private leaves:number=ZERO
  constructor(private readonly v:Values,private readonly now:Clock){}
  get size(){return this.leaves}
  query(region:Box){return new Cursor(this.root,region,this.v,this.now)}
  // Copy the changed ancestor path. A timed-out insertion cannot corrupt a reader's cursor.
  private insert(root:Node|undefined,chunk:Chunk):Node{
    if(!root)return bucket(chunk,true)
    const depth=this.v['runtime.limits.maxRecursionDepth']
    const g=new Bound(this.v['runtime.limits.maxIterations'],this.now()+this.v['runtime.limits.hostTimeoutMs'],this.now)
    let current:Node={...root,entries:root.entries.slice()}
    const result=current,path:Node[]=[current]
    let i:number=ZERO
    for(;i<depth&&g.take();i++){
      if(current.leaf)break
      const old=nextNode(current,chunk.bounds,g)
      const clone={...old,entries:old.entries.slice()}
      current.entries[current.entries.indexOf(old)]=clone
      path[path.length]=clone;current=clone
    }
    if(!current.leaf)throw Error('Tree depth')
    attach(current,chunk)
    let j:number=ZERO
    for(;j<path.length&&g.take();j++){
      const k=path.length-ONE-j,node=path[k]!
      node.bounds=union(node.bounds,chunk.bounds)
      if(node.entries.length>BRANCHES){
        const right=split(node,g)
        if(!k){
          if(path.length>=depth)throw Error('Tree height')
          const raised=bucket(node,false)
          attach(raised,right);return raised
        }
        attach(path[k-ONE]!,right)
      }
    }
    if(j!==path.length)throw Error('Index budget')
    return result
  }
  add(stroke:Stroke){
    const v=this.v,limit=v['runtime.limits.maxCursorsPerJob'],iter=v['runtime.limits.maxIterations']
    if(!stroke.count||stroke.count>v['runtime.limits.maxPointsPerStroke'])throw Error('Point limit')
    const pad=stroke.style.width*HALF*(ONE+v['render.inkVisuals.tiltGain'])
    const runs=Math.ceil(Math.max(ONE,stroke.count-ONE)/SEGMENT_RUN)
    if(this.leaves+runs>limit*v['runtime.limits.maxQueryCandidates'])throw Error('Index full')
    const deadline=this.now()+v['runtime.limits.hostTimeoutMs']
    const pages=Math.ceil(runs/iter),chunks=new Bound(limit,deadline,this.now)
    let next=this.root,bounds=box(point(stroke,ZERO),point(stroke,ZERO),pad),page:number=ZERO
    for(;page<pages&&chunks.take();page++){
      const guard=new Bound(iter,deadline,this.now),end=Math.min(runs,(page+ONE)*iter)
      let i:number=page*iter
      for(;i<end&&guard.take();i++){
        const start=i*SEGMENT_RUN,last=Math.min(start+SEGMENT_RUN,stroke.count-ONE)
        const first=point(stroke,start)
        let rect=box(first,first,pad),j=start+ONE
        const stop=last+ONE,g=new Bound(SEGMENT_RUN,deadline,this.now)
        for(;j<stop&&g.take();j++){
          const p=point(stroke,j)
          rect=union(rect,box(p,p,pad))
        }
        if(j!==stop)throw Error('Chunk budget')
        bounds=union(bounds,rect)
        next=this.insert(next,{bounds:rect,start,end:last,stroke})
      }
      if(i!==end)throw Error('Index timeout')
    }
    if(page!==pages)throw Error('Page budget')
    this.root=next;this.leaves+=runs
    return bounds
  }
}
export function order<T extends Pick<Chunk,'stroke'|'start'>>(items:T[],g:Bound){
  const n=items.length
  if(n<TWO)return items
  // A stable bottom-up merge avoids recursion and preserves z across cursor pages.
  let from=items,to=new Array<T>(n),width:number=ONE,i:number=ZERO
  const levels=Math.ceil(Math.log2(n))
  for(;i<levels&&g.take();i++){
    let left:number=ZERO,right=width,base:number=ZERO,j:number=ZERO
    for(;j<n&&g.take();j++){
      if(j===base+TWO*width){base=j;left=base;right=base+width}
      const a=from[left],b=from[right]
      const earlier=a&&(!b||a.stroke.z<b.stroke.z||a.stroke.z===b.stroke.z&&a.start<=b.start)
      const takeA=left<base+width&&(right>=base+TWO*width||earlier)
      to[j]=from[takeA?left++:right++]!
    }
    if(j!==n)throw Error('Ordering budget')
    width*=TWO
    const prev=from;from=to;to=prev
  }
  if(i!==levels)throw Error('Ordering depth')
  return from
}
