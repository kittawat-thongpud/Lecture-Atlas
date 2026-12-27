import {ZERO,ONE} from '../L1/generated/registry.js'
import type {Extension} from '../L1/storage/extensions.js'

interface ObjectStep {swap:()=>void;paired:boolean}
type Entry=Extension|'ink'|ObjectStep
export function inverse(item:Extension):Extension{
  return Object.freeze({...item,before:item.after,after:item.before})
}

// Keep operation order between the ink worker's own undo stack and sealed objects.
export class EditOrder {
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
