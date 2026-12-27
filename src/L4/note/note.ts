import {type Values,ZERO,ONE} from '../../L1/generated/registry.js'
import {type Clock,validationSlice} from '../../L1/bounds.js'
import type {ChangePort} from '../../L2/document.js'
interface Edit {offset:number;length:number;text:string}
export class NoteModule {
  private history:string[]=[]
  private draft:string|undefined
  private bytes:number=ZERO
  private revision:number=ZERO
  private source=''
  constructor(readonly id:string,readonly v:Values,readonly bus:ChangePort,private readonly now:Clock){}
  get text(){return this.draft??this.source}
  get composing(){return this.draft!==undefined}
  begin(){this.draft=this.source}
  cancel(){this.draft=undefined}
  update({offset,length,text}:Edit){
    const s=this.text
    if(!Number.isSafeInteger(offset)||!Number.isSafeInteger(length)||offset<ZERO||length<ZERO||offset+length>s.length)throw Error('Invalid range')
    const clean=text.replace(/\r\n?/g,'\n')
    const next=(s.slice(ZERO,offset)+clean+s.slice(offset+length)).normalize()
    if(new TextEncoder().encode(next).length>this.v['documents.note.maxTextBytes'])throw Error('Note size')
    if(this.composing)this.draft=next
    else this.apply(next)
  }
  private apply(next:string){
    if(next===this.source)return
    const size=(value:string)=>new TextEncoder().encode(value).length
    const n=size(this.source)
    const limit=this.history.length,g=validationSlice(this.now)
    const fits=()=>this.history.length<this.v['runtime.limits.maxHistoryOps']&&this.bytes+n<=this.v['runtime.limits.maxHistoryBytes']
    for(let i:number=ZERO;i<limit&&g.take();i++){
      if(fits())break
      this.bytes-=size(this.history.shift()!)
    }
    if(!fits())throw Error('Undo capacity')
    this.history[this.history.length]=this.source;this.bytes+=n
    this.source=next
    this.bus.submit({doc:this.id,revision:++this.revision,kind:'edit'})
  }
  finish(){const next=this.draft;if(next!==undefined){this.apply(next);this.cancel()}}
  undo(){
    if(this.composing||!this.history.length)return false
    this.source=this.history.pop()!
    this.bytes-=new TextEncoder().encode(this.source).length
    this.bus.submit({doc:this.id,revision:++this.revision,kind:'edit'})
    return true
  }
  links(){
    const g=validationSlice(this.now),limit=this.v['runtime.limits.maxPatchEntries'],tags:string[]=[]
    const re=/\batlas:[\p{Letter}\p{Number}._~/#-]+/gu
    for(let i:number=ZERO;i<limit&&g.take();i++){
      const match=re.exec(this.source)
      if(!match)return tags
      tags[i]=match[ZERO]
    }
    if(re.exec(this.source))throw Error('Link capacity')
    return tags
  }
}
