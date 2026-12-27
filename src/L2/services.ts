import {ONE,ZERO,type Values} from '../L1/generated/registry.js'
import {limits,wire,policies} from '../L1/generated/extensions.js'
import {type Clock,visit,validationSlice} from '../L1/bounds.js'
import {wakeDeadline} from '../L1/scheduler.js'
import {exact,key,counter,type Dict} from '../L1/protocol.js'
import {requireData} from '../L1/data.js'
import type {Invocation,Services} from './gateway.js'

export interface HostPorts {
  issue:()=>string
  get?:(key:string)=>Promise<unknown>
  put?:(args:{key:string;base:number;value:string|null;identity:string},request:Invocation)=>Promise<unknown>
  slot?:(args:Dict)=>()=>void
  notice?:(key:string,level:string)=>void
  read?:(scope:'meta'|'selection',request:Invocation)=>unknown
  command?:(kind:string,base:number,delta:string,request:Invocation)=>Promise<unknown>
  register?:(cap:string,descriptor:Dict)=>()=>void
  draw?:(owner:string,body:Dict)=>void
  job?:(request:Invocation)=>Promise<unknown>
  transfer?:(request:Invocation)=>Promise<unknown>
  stickers?:(request:Invocation)=>Promise<unknown>
  deliver?:(topic:string,data:Dict)=>void
  schedule?:(duration:number,fn:()=>void)=>()=>void
  deadline?:(end:number)=>void
  closed?:()=>void
}
export class Events {
  private readonly topics=new Map<string,Set<(x:Dict)=>void>>()
  private readonly queue=new Map<string,Dict>()
  constructor(private readonly now:Clock,private readonly v:Values){}
  subscribe(topic:string,listener:(data:Dict)=>void){
    const set=this.topics.get(topic)??new Set()
    if(set.size>=limits.maxEventSubscribersPerTopic||this.topics.size>=this.v['runtime.limits.maxQueueDepth'])throw Error('QUOTA_EXCEEDED')
    set.add(listener);this.topics.set(topic,set)
    return ()=>{set.delete(listener);if(!set.size)this.topics.delete(topic)}
  }
  emit(topic:string,body:Dict,hops:number=ZERO){
    if(!this.topics.has(topic))return false
    if(hops>=Math.min(limits.maxPluginEventHops,this.v['runtime.limits.maxEventHops'])||
      this.queue.size>=this.v['runtime.limits.maxQueueDepth'])throw Error('QUOTA_EXCEEDED')
    this.queue.set(topic,Object.freeze({...body,hops:hops+ONE}))
    return true
  }
  drain(){
    if(!this.queue.size)return
    const entries=Array.from(this.queue),g=validationSlice(this.now)
    this.queue.clear()
    visit(entries,g,([topic,body])=>visit(Array.from(this.topics.get(topic)??[]),g,fn=>fn(body)))
  }
  get size(){return this.topics.size}
}
function supported<T>(x:T|undefined):T{if(!x)throw Error('UNSUPPORTED');return x}

function maximumSession(){
  let minutes:number=limits.sessionMinutes
  visit(policies,validationSlice(()=>ZERO),p=>{if(p.key==='sessionMinutes')minutes=p.max})
  return minutes
}
export class HostServices implements Services {
  private readonly handles=new Map<string,{cap:string;release:()=>void}>()
  private readonly registered=new Set<string>()
  constructor(private readonly ports:HostPorts,private readonly events:Events,private readonly now:Clock){}
  get leases(){return this.handles.size}
  private add(cap:string,release:()=>void){
    if(this.handles.size>=limits.maxDescriptors){release();throw Error('QUOTA_EXCEEDED')}
    const handle=this.ports.issue()
    this.handles.set(handle,{cap,release})
    return handle
  }
  private free(cap:string,handle:unknown){
    key(handle)
    const lease=this.handles.get(handle)
    if(!lease||lease.cap!==cap)throw Error('CAP_DENIED')
    this.handles.delete(handle);lease.release()
  }
  dispose(){
    visit(Array.from(this.handles.values()),validationSlice(this.now),x=>x.release())
    this.handles.clear();this.registered.clear();this.ports.closed?.()
  }
  async execute(r:Invocation):Promise<unknown>{
    const {body:x,cap,op}=r,p=this.ports
    r.check()
    const fields=(...keys:string[])=>exact(x,keys,this.now)
    const is=(name:string)=>{if(op!==name)throw Error('UNSUPPORTED')}
    switch(cap){
      case 'storage.self.read':
        is('get');fields('key');key(x.key);return supported(p.get)(x.key)
      case 'storage.self.write':{
        if(op==='remove')fields('key','expectedRev')
        else{is('cas');fields('key','expectedRev','value')}
        key(x.key)
        const base=x.expectedRev===null?ZERO:x.expectedRev
        counter(base)
        return supported(p.put)({key:x.key,base,identity:r.key,value:op==='remove'?null:JSON.stringify(x.value)},r)
      }
      case 'doc.active.readMeta':
        is('read');fields('fields')
        requireData(Array.isArray(x.fields))
        visit(x.fields,validationSlice(this.now),field=>requireData(['title','kind','pages'].includes(field)))
        return supported(p.read)('meta',r)
      case 'doc.active.readSelection':
        is('read');fields('selectionEpoch');counter(x.selectionEpoch)
        return supported(p.read)('selection',r)
      case 'doc.active.emitCommand':
        is('propose');fields('kind','base','deltaHandle')
        key(x.kind);key(x.deltaHandle);counter(x.base)
        if(!this.registered.has(x.kind))throw Error('CAP_DENIED')
        return supported(p.command)(x.kind,x.base,x.deltaHandle,r)
      case 'ui.hud.notify':
        is('post');fields('messageKey','severity');key(x.messageKey)
        requireData(x.severity==='notice'||x.severity==='warning')
        return supported(p.notice)(x.messageKey,x.severity)
      case 'ui.commandPalette.register':case 'ui.slot.mount':
        if(op==='unmount'){fields('handle');return this.free(cap,x.handle)}
        if(cap==='ui.commandPalette.register'){
          is('register');fields('action','label')
          return this.add(cap,supported(p.slot)({...x,zone:'commandPalette.item',control:'button'}))
        }
        is('mount');fields('zone','control','action','label')
        return this.add(cap,supported(p.slot)(x))
      case 'tools.register':case 'triggers.register':case 'commands.register':
      case 'board.cardTypes.register':case 'library.collections.register':case 'scene.objects.register':{
        is('register');key(x.id)
        if(cap==='tools.register'){
          fields('id','kernel','output')
          requireData(['stroke','mask','constraint','path','magnifier','annotation'].includes(String(x.kernel))&&
            ['transient','sealed','proposal'].includes(String(x.output)))
        }else if(cap==='triggers.register'){fields('id','intent');key(x.intent)}
        else if(cap==='commands.register'){fields('id','inverse');key(x.inverse)}
        else{fields('id','fallback');key(x.fallback)}
        if(cap==='commands.register'&&this.registered.has(x.id))throw Error('CONFLICT')
        const handle=this.add(cap,supported(p.register)(cap,Object.freeze(x)))
        if(cap==='commands.register')this.registered.add(x.id)
        return handle
      }
      case 'scheduler.deadline':{
        if(op==='release'){fields('lease');return this.free(cap,x.lease)}
        is('arm');fields('duration','purpose');key(x.purpose);counter(x.duration)
        requireData(x.duration>ZERO&&x.duration<=wire.minuteMs*maximumSession())
        const end=this.now()+x.duration
        const handle=this.add(cap,(p.schedule??wakeDeadline)(x.duration,()=>{
          this.free(cap,handle)
          this.events.emit('timer.elapsed/'+r.principal.sessionId,{end,handle})
        }))
        p.deadline?.(end)
        return {handle,end}
      }
      case 'compute.worker.submit':
        is('submit');fields('kernel','reservation','input');key(x.kernel);counter(x.reservation);key(x.input)
        if(x.reservation>limits.maxMemoryBytes)throw Error('QUOTA_EXCEEDED')
        return supported(p.job)(r)
      case 'export.contribute':case 'import.contribute':
        is('convert');fields('authorizedStream','format');key(x.authorizedStream);key(x.format)
        return supported(p.transfer)(r)
      case 'stickers.read':case 'stickers.write':
        if(!(cap==='stickers.read'?['pick','render']:['begin','chunk','commit']).includes(op))throw Error('UNSUPPORTED')
        return supported(p.stickers)(r)
      case 'overlay.ephemeral.draw':
        if(op==='clear'){fields('lease');key(x.lease)}
        else{is('swap');fields('view','vectors');key(x.view);requireData(Array.isArray(x.vectors))
          if(x.vectors.length>limits.maxOverlayPrimitives||JSON.stringify(x).length>limits.maxOverlayBytes)throw Error('QUOTA_EXCEEDED')}
        return supported(p.draw)(r.principal.sessionId,x)
      case 'ai.external.invoke':case 'connectors.external.invoke':throw Error('PORT_DISABLED')
      case 'network.egress':throw Error('CAP_DENIED')
      default:{
        if(!cap.startsWith('events.subscribe:'))throw Error('UNSUPPORTED')
        if(op==='unsubscribe'){fields('subscription');return this.free(cap,x.subscription)}
        is('subscribe');fields('cursor');if(x.cursor!==null)key(x.cursor)
        const topic=cap.slice('events.subscribe:'.length)
        const address=topic==='theme.changed'?topic:topic+'/'+r.principal.sessionId
        return this.add(cap,this.events.subscribe(address,data=>p.deliver?.(topic,data)))
      }
    }
  }
}
