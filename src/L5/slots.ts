import {type Clock,visit,validationSlice} from '../L1/bounds.js'
import {limits,zones} from '../L1/generated/extensions.js'
import {ZERO,ONE} from '../L1/generated/registry.js'
import {requireData} from '../L1/data.js'
import {type Dict,key} from '../L1/protocol.js'
export class Slots {
  private readonly groups=new Map<string,Map<string,HTMLElement>>()
  constructor(private readonly root:HTMLElement,private readonly now:Clock){}
  mount(owner:string,spec:Dict,action:(id:string)=>void){
    const {zone,control,label}=spec,id=spec.action
    key(id);key(owner);key(zone)
    requireData((zones as readonly string[]).includes(zone)&&typeof label==='string'&&label.length>ZERO&&
      label.length<=limits.maxIdentifierBytes&&typeof control==='string'&&['button','meter','toggle','swatch','number','list'].includes(control))
    const bucket=this.groups.get(zone)??new Map<string,HTMLElement>()
    const tag=owner+'/'+id
    if(bucket.size>=limits.maxUiSlotsPerZone||limits.maxDomNodesInSlot<ONE)throw Error('QUOTA_EXCEEDED')
    if(bucket.has(tag))throw Error('CONFLICT')
    const doc=this.root.ownerDocument,focus=doc.activeElement
    let area=this.root.querySelector<HTMLElement>('[data-slot-zone="'+zone+'"]')
    if(!area){
      area=doc.createElement('div');area.dataset.slotZone=zone;area.className='extension-zone'
      this.root.append(area)
    }
    const el=doc.createElement('button')
    el.dataset.control=control;el.dataset.provider=owner;el.dataset.actionId=id
    el.textContent=label;el.ariaLabel=label
    if(control==='toggle')el.ariaPressed='false'
    el.onclick=()=>action(id)
    bucket.set(tag,el);this.groups.set(zone,bucket)
    area.append(el)
    return ()=>{
      const restore=doc.activeElement===el
      el.onclick=null;el.remove();bucket.delete(tag)
      if(!bucket.size){area.remove();this.groups.delete(zone)}
      if(restore&&focus instanceof HTMLElement&&focus.isConnected)focus.focus({preventScroll:true})
    }
  }
  update(owner:string,id:string,label:string,pressed?:boolean){
    requireData(label.length<=limits.maxIdentifierBytes)
    visit(Array.from(this.groups.values()),validationSlice(this.now),group=>{
      const el=group.get(owner+'/'+id)
      if(!el)return
      if(el.textContent!==label){el.textContent=label;el.ariaLabel=label}
      if(pressed!==undefined)el.ariaPressed=String(pressed)
    })
  }
  get size(){return this.groups.size}
}
