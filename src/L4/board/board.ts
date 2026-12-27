import {type Values,ZERO,ONE} from '../../L1/generated/registry.js'
import type {Card} from '../../L1/package.js'
import {type Clock,Bound,validationSlice,visit} from '../../L1/bounds.js'
import type {Placement} from '../../L2/document.js'
export interface BoardState {id:string;camera:{x:number;y:number;scale:number};selection:string}
export interface Graph {id:string;cards:Card[];links:string[][];direct?:string}
export interface Lease {assign:(id:string|undefined)=>void}
export type Mode=Values['documents.board.referenceMode']
export class BoardModule {
  private readonly anchors=new Map<string,{document:string;target:string}>()
  bindAnchor(source:string,document:string,target:string){
    if(!source||!document||!target||!this.anchors.has(source)&&this.anchors.size>=this.v['runtime.limits.maxQueryCandidates'])throw Error('Anchor bounds')
    this.anchors.set(source,{document,target})
  }
  resolveAnchor(source:string,allowed:(doc:string)=>boolean){
    const seen=new Set<string>(),guard=validationSlice(this.now)
    const depth=this.v['documents.board.maxBackStack']
    let id=source,last:{document:string;target:string}|undefined
    for(let i:number=ZERO;i<depth&&guard.take();i++){
      if(seen.has(id))throw Error('Anchor cycle')
      seen.add(id)
      const edge=this.anchors.get(id)
      if(!edge)return last?{...last}:undefined
      if(!allowed(edge.document))throw Error('CAP_DENIED')
      id=edge.target;last=edge
    }
    throw Error('Anchor depth')
  }
  private graphs=new Map<string,Graph>()
  private stack:BoardState[]=[]
  private posters=new Map<string,{revision:number;token:string}>()
  private modes=new Map<string,{mode:Mode;page:number}>()
  private active:BoardState|undefined
  private editing=false
  constructor(readonly v:Values,readonly now:Clock,private readonly lease:Lease){}
  get state(){if(!this.active)throw Error('Closed board');return structuredClone(this.active)}
  get depth(){return this.stack.length}
  get graph(){return this.graphs.get(this.state.id)!}
  register(graph:Graph){
    if(!graph.id||this.graphs.size>=this.v['storage.import.maxRows'])throw Error('Graph capacity')
    const ids=new Set<string>()
    visit(graph.cards,validationSlice(this.now),card=>{
      if(ids.has(card.id)||card.width<=ZERO||card.height<=ZERO)throw Error('Invalid node')
      ids.add(card.id)
    })
    visit(graph.links,validationSlice(this.now),edge=>{
      if(!ids.has(edge[ZERO]!)||!ids.has(edge[ONE]!))throw Error('Dangling edge')
    })
    this.graphs.set(graph.id,graph)
  }
  enter(id:string){
    if(!this.graphs.has(id))throw Error('Unknown board')
    if(this.active?.id===id)return
    const index=this.stack.findIndex(entry=>entry.id===id)
    if(index>=ZERO){
      this.active=this.stack[index];this.stack.length=index
    }else{
      if(this.stack.length>=Math.min(this.v['documents.board.maxBackStack'],this.v['runtime.limits.maxRecursionDepth']))throw Error('Board depth')
      if(this.active)this.stack[this.stack.length]=this.state
      this.active={id,camera:{x:ZERO,y:ZERO,scale:ONE},selection:''}
    }
    this.editing=false
    this.lease.assign(this.graph.direct)
  }
  camera(x:number,y:number,scale:number){
    if(!this.active||this.editing||!Number.isFinite(x+y+scale)||scale<=ZERO)throw Error('Invalid camera')
    this.active.camera={x,y,scale}
  }
  select(id:string){
    if(this.editing||!this.active)throw Error('Unavailable')
    this.active.selection=id
  }
  edit(asset?:string){
    if(this.editing||!this.active)throw Error('Already editing')
    this.editing=true
    this.lease.assign(asset)
  }
  back(){
    if(this.editing)this.editing=false
    else if(this.stack.length)this.active=this.stack.pop()
    else return false
    this.lease.assign(this.graph.direct)
    return true
  }
  poster(id:string,revision:number,token:string){
    if((this.posters.get(id)?.revision??-ONE)>=revision)return false
    if(!this.posters.has(id)&&this.posters.size>=this.v['storage.import.maxRows'])throw Error('Poster limit')
    this.posters.set(id,{revision,token});return true
  }
  still(id:string){return this.posters.get(id)}
  configure(card:Card,mode:Mode,page:number,count:number){
    if(!Number.isSafeInteger(page)||page<ONE||page>count||this.modes.size>=this.v['storage.import.maxRows'])throw Error('Invalid reference')
    this.modes.set(card.id,{mode,page})
  }
  panel(card:Card,index:number,count:number){
    const {mode,page}=this.modes.get(card.id)??{mode:this.v['documents.board.referenceMode'],page:ONE}
    if(index<ONE||index>count||((mode==='single'||mode==='slide')&&index!==page))return
    return {x:card.x+(mode==='horizontal'?(index-ONE)*card.width:ZERO),y:card.y+(mode==='vertical'?(index-ONE)*card.height:ZERO)}
  }
  visible(box:Placement){
    const out:Card[]=[],items=this.graph.cards
    const g=new Bound(this.v['runtime.limits.maxIterations'],this.now()+this.v['runtime.limits.workerChunkMs'],this.now)
    let i:number=ZERO
    for(;i<items.length&&g.take();i++){
      const c=items[i]!
      if(c.x+c.width<=box.x||c.y+c.height<=box.y||c.x>=box.x+box.width||c.y>=box.y+box.height)continue
      out[out.length]=c
      if(out.length===this.v['documents.board.maxVisibleCards'])break
    }
    return out
  }
  close(){this.stack=[];this.posters.clear();this.graphs.clear();this.modes.clear();this.active=undefined;this.lease.assign(undefined)}
}
