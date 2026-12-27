import {MessageHost,connectPort} from '../L0/messages.js'
import type {HostOp,PayloadByOp} from '../L0/host.js'
import {release} from '../L0/generated/release.js'
import {Bound} from '../L1/bounds.js'
import {defaults,ONE,ZERO,HALF} from '../L1/generated/registry.js'
import {wakeDeadline} from '../L1/scheduler.js'
import type {mount} from './view.js'
type View=Awaited<ReturnType<typeof mount>>
export function native(host:Window,now:()=>number){
  let bridge:MessageHost|undefined,seq:number=ZERO,view:View|undefined
  const session=host.crypto.randomUUID()
  let ready:(()=>void)|undefined
  const connection=new Promise<void>(ok=>{ready=ok})
  const recovery=async(payload:PayloadByOp['file.recovery'])=>{
    const timeout=defaults['runtime.limits.hostTimeoutMs']
    if(!bridge){
      const stop=wakeDeadline(timeout,()=>ready?.())
      await connection;stop()
    }
    if(!bridge)throw Error('Android private storage unavailable')
    const reply=await bridge.request({session,seq:++seq,op:'file.recovery',payload,protocol:release.formats.host,
      requestId:host.crypto.randomUUID(),generation:ONE,deadline:now()+timeout},new AbortController().signal)
    if(reply.status!=='ok')throw Error('Android checkpoint '+reply.status)
    return new TextDecoder().decode(reply.data)
  }
  const request=async<K extends HostOp>(op:K,payload:PayloadByOp[K],v:View)=>{
    if(!bridge)throw Error('No native port')
    const reply=await bridge.request({session,seq:++seq,op,payload,protocol:release.formats.host,
      requestId:host.crypto.randomUUID(),generation:v.snapshot.epoch,deadline:now()+v.snapshot.effective['runtime.limits.hostTimeoutMs']},v.scope.signal)
    if(reply.status!=='ok')throw Error(op+' '+reply.status)
    return new TextDecoder().decode(reply.data)
  }
  const init=async(v:View)=>{
    const tray=v.root.querySelector<HTMLElement>('.reader [data-canvas]')!
    const actions=v.root.ownerDocument.createElement('div')
    const output=v.root.querySelector<HTMLOutputElement>('.reader output')!
    const button=(title:string,action:()=>Promise<string>)=>{
      const el=v.root.ownerDocument.createElement('button')
      el.textContent=title
      el.onclick=async()=>{
        el.disabled=true
        try{output.value=await action()}catch(e){output.value=String(e)}finally{el.disabled=false}
      }
      actions.append(el)
    }
    button('Print',async()=>{
      v.covers.reset()
      v.root.querySelector<HTMLDialogElement>('.reader')!.close()
      return request('print',{id:'canvas'},v)
    })
    button('Device',async()=>await request('pen',{channel:'stylus'},v)+' · '+await request('metrics',null,v))
    tray.append(actions)
    v.root.dataset.host=await request('capabilities',null,v)
  }
  connectPort(host,wire=>{
    bridge=new MessageHost(wire,defaults['runtime.limits.maxQueueDepth'],defaults['runtime.limits.maxIpcBytes'],wakeDeadline,now)
    ready?.()
    if(view)void init(view).catch(e=>host.reportError(e))
  })
  const attach=(current:View)=>{view=current;if(bridge)void init(view).catch(e=>host.reportError(e))}
  const savePng=(v:View,url:string)=>bridge?request('file.export',{id:'canvas',content:url.split(',')[ONE]!},v):undefined
  const print=async()=>{
    if(!bridge)return false
    const reply=await bridge.request({session,seq:++seq,op:'print',payload:{id:'workspace'},protocol:release.formats.host,
      requestId:host.crypto.randomUUID(),generation:ONE,deadline:now()+defaults['runtime.limits.hostTimeoutMs']},new AbortController().signal)
    return reply.status==='ok'
  }
  const saveFile=async(file:File)=>{
    if(!bridge||!/Android/.test(host.navigator.userAgent))return false
    const id=host.crypto.randomUUID(),size=Math.floor(defaults['runtime.limits.maxIpcBytes']*HALF)
    const count=Math.max(ONE,Math.ceil(file.size/size)),signal=new AbortController().signal
    const budget=new Bound(defaults['runtime.limits.maxIterations'],now()+defaults['workers.ai.ocrTimeoutMs'],now)
    let i:number=ZERO
    for(;i<count&&budget.take();i++){
      const offset=i*size
      const content=await new Promise<string>((ok,no)=>{
        const reader=new FileReader()
        reader.onload=()=>ok(String(reader.result).split(',')[ONE]!)
        reader.onerror=()=>no(reader.error)
        reader.readAsDataURL(file.slice(offset,offset+size))
      })
      const payload={id,content,name:file.name,mime:file.type||'application/octet-stream',offset,last:i===count-ONE}
      const answer=await bridge.request({session,seq:++seq,op:'file.export',payload,protocol:release.formats.host,
        requestId:host.crypto.randomUUID(),generation:ONE,deadline:now()+defaults['runtime.limits.hostTimeoutMs']},signal)
      if(answer.status!=='ok')throw Error('File transfer '+answer.status)
    }
    if(i!==count)throw Error('File transfer limit reached')
    return true
  }
  return {attach,savePng,print,saveFile,recovery}
}
