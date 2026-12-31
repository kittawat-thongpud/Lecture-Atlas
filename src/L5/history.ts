import {ZERO,ONE} from '../L1/generated/registry.js'
import {visit,validationSlice,type Clock} from '../L1/bounds.js'
import type {Extension} from '../L1/storage/extensions.js'

interface ObjectStep {swap:()=>void;paired:boolean}
type Entry=Extension|'ink'|ObjectStep
export function inverse(item:Extension):Extension{
  return Object.freeze({...item,before:item.after,after:item.before})
}

// Keep operation order between the ink worker's own undo stack and sealed objects.
export interface Resume {ticket:string;order:EditOrder;objects:Map<string,Extension>}
export class EditOrder {
  // A detached history cannot retain a UI callback. A paired object step
  // still has one durable ink operation in the worker's undo/redo stacks.
  detached(now:Clock){
    const out=new EditOrder(this.capacity)
    const copy=(a:Entry[],b:Entry[])=>visit(a,validationSlice(now),e=>{
      if(e==='ink'||!('swap' in e))b[b.length]=e
      else if(e.paired)b[b.length]='ink'
    })
    copy(this.undo,out.undo);copy(this.redo,out.redo)
    return out
  }
  private readonly undo:Entry[]=[]
  private readonly redo:Entry[]=[]
  private notify:(undo:boolean,redo:boolean)=>void=()=>{}
  observe(notify:(undo:boolean,redo:boolean)=>void){
    this.notify=notify;this.refresh()
  }
  private refresh(){this.notify(!!this.undo.length,!!this.redo.length)}
  constructor(private readonly capacity:number){}
  note(e:Entry){
    if(this.undo.length>=this.capacity)this.undo.shift()
    this.undo[this.undo.length]=e;this.redo.length=ZERO
    this.refresh()
  }
  object(swap:()=>void,paired:boolean){
    if(paired){
      if(this.undo.at(-ONE)!=='ink')throw Error('Ink operation out of sequence')
      this.undo.pop()
    }
    this.note({swap,paired})
  }
  replay(e:Extension){
    const back=e.after===null,tip=(back?this.undo:this.redo).at(-ONE)
    if(tip&&tip!=='ink'&&!('swap' in tip)&&tip.provider===e.provider&&tip.id===e.id&&tip.after===(back?e.before:e.after)){
      this.step(back?'undo':'redo',()=>{})
    }else this.note(e)
  }
  step(kind:'undo'|'redo',apply:(item:Extension|'ink')=>void){
    const back=kind==='undo',from=back?this.undo:this.redo,to=back?this.redo:this.undo
    const e=from.at(-ONE)
    if(!e)return
    if(e!=='ink'&&'swap' in e){
      if(e.paired)apply('ink')
      e.swap()
    }else apply(e==='ink'||!back?e:inverse(e))
    from.pop();to[to.length]=e
    this.refresh()
  }
}
