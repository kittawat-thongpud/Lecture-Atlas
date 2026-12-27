import { ZERO, ONE, defaults } from './generated/registry.js'
import { type Clock, validationSlice, visit } from './bounds.js'
export interface Request {
  readonly id:string
  readonly doc:string
  readonly active:boolean
  readonly visibleArea:number
  readonly distance:number
  readonly requested:number
}
function before(a:Request,b:Request){
  if(a.active!==b.active)return a.active
  if(a.visibleArea!==b.visibleArea)return a.visibleArea>b.visibleArea
  if(a.distance!==b.distance)return a.distance<b.distance
  return a.id<b.id
}
/** A lease survives a policy change until its owner explicitly releases the backing. */
export class LeasePool {
  private held=new Map<string,string>()
  constructor(private readonly capacity:number,private readonly now:Clock){
    if(!Number.isSafeInteger(capacity)||capacity<ZERO||capacity>defaults['runtime.limits.maxQueueDepth'])throw Error('capacity')
  }
  get count(){return this.held.size}
  release(id:string){return this.held.delete(id)}
  admit(items:readonly Request[]){
    if(items.length>defaults['runtime.limits.maxQueueDepth'])throw Error('busy')
    const budget=validationSlice(this.now),next=new Map(this.held)
    const counts=new Map<string,number>(),seen=new Set<string>()
    visit(Array.from(next.values()),budget,d=>counts.set(d,(counts.get(d)??ZERO)+ONE))
    visit(items,budget,item=>{
      if(seen.has(item.id)||!Number.isSafeInteger(item.requested)||item.requested<ZERO||
        !Number.isFinite(item.distance)||!Number.isFinite(item.visibleArea))throw Error('invalid request')
      seen.add(item.id)
    })
    const added:string[]=[]
    const slots=this.capacity-next.size
    let i:number=ZERO
    for(;i<slots && budget.take();i++){
      let best:Request|undefined
      visit(items,budget,x=>{
        if(!next.has(x.id)&&x.visibleArea>ZERO&&(counts.get(x.doc)??ZERO)<x.requested&&(!best||before(x,best)))best=x
      })
      const chosen=best as Request|undefined
      if(!chosen)break
      next.set(chosen.id,chosen.doc)
      counts.set(chosen.doc,(counts.get(chosen.doc)??ZERO)+ONE)
      added[i]=chosen.id
    }
    this.held=next
    return added
  }
}

export type WorkerRole='storage'|'render'|'plugin'|'ai'
/** Two independent admission domains. Reserved writers never count as free compute. */
export class WorkerBroker {
  private busy=new Map<WorkerRole,number>()
  constructor(private readonly capacity:number,readonly writers:number){
    if(!Number.isSafeInteger(capacity)||!Number.isSafeInteger(writers)||writers<ONE||capacity<writers)throw Error('Worker limits')
  }
  count(role:WorkerRole){return this.busy.get(role)??ZERO}
  get available(){return this.capacity-this.writers-this.count('render')-this.count('ai')-this.count('plugin')}
  acquire(role:WorkerRole){
    if(role==='storage'?this.count(role)>=this.writers:this.available<=ZERO)throw Error('Worker pool busy')
    this.busy.set(role,this.count(role)+ONE)
    let held=true
    return ()=>{if(held){held=false;this.busy.set(role,this.count(role)-ONE)}}
  }
}
