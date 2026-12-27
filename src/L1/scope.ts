import {ZERO,ONE,type Values} from './generated/registry.js'
import {type Clock,validationSlice,visit} from './bounds.js'
type Level='application'|'workspace'|'document'|'view'|'gesture'|'job'
type Dispose=()=>void
type Entry={free:Dispose,bytes:number,stack:string}
export class Scope {
  readonly abort=new AbortController()
  private readonly children=new Set<Scope>()
  private readonly resources=new Set<Entry>()
  private used:number=ZERO
  private closed=false
  private constructor(readonly kind:Level,private readonly limits:Values,private readonly now:Clock,private readonly parent?:Scope){}
  static root(limits:Values,now:Clock){return new Scope('application',limits,now)}
  get signal(){return this.abort.signal}
  get count(){return this.resources.size+this.children.size}
  child(level:Level):Scope{
    const allowed=this.kind==='application'?level==='workspace':
      this.kind==='workspace'?level==='document'||level==='job':
      this.kind==='document'?level==='view'||level==='job':this.kind==='view'&&(level==='gesture'||level==='job')
    if(!allowed||this.closed||this.count>=this.limits['runtime.limits.maxQueueDepth'])throw Error('Scope denied')
    const child=new Scope(level,this.limits,this.now,this)
    this.children.add(child)
    return child
  }
  own(free:Dispose,bytes:number=ZERO):Dispose{
    if(this.closed||!Number.isSafeInteger(bytes)||bytes<ZERO||this.used+bytes>this.limits['runtime.limits.maxQueueBytes']||
      this.count>=this.limits['runtime.limits.maxQueueDepth'])throw Error('Scope capacity')
    const entry={free,bytes,stack:Error().stack??this.kind}
    this.resources.add(entry)
    this.used+=bytes
    return ()=>{
      if(this.resources.has(entry)){
        free()
        if(this.resources.delete(entry))this.used-=bytes
      }
    }
  }
  close():void{
    const budget=validationSlice(this.now),stack:Scope[]=[this]
    let cursor:number=ZERO
    for(;cursor<stack.length && budget.take();cursor++){
      const s=stack[cursor]!
      if(stack.length+s.children.size>this.limits['runtime.limits.maxIterations'])throw Error('Scope tree saturation')
      visit(Array.from(s.children),budget,c=>{stack[stack.length]=c})
    }
    if(cursor<stack.length)throw Error('Scope slice exceeded')
    const reverse=stack.reverse()
    let failure:string|undefined
    visit(reverse,budget,s=>{
      s.closed=true
      s.abort.abort()
      visit(Array.from(s.resources).reverse(),budget,entry=>{
        try{
          if(s.resources.has(entry)){
            entry.free()
            if(s.resources.delete(entry))s.used-=entry.bytes
          }
        }catch{failure=entry.stack}
      })
      if(!s.count)s.parent?.children.delete(s)
    })
    if(failure||this.count||this.used!==ZERO)throw Error('Scope leak '+(failure??this.kind))
  }
}
