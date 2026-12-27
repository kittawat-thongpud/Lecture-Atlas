import {limits,capabilities,widgetCaps} from '../L1/generated/extensions.js'
import {ONE,ZERO,type Values} from '../L1/generated/registry.js'
import {type Clock,visit,validationSlice} from '../L1/bounds.js'
import {type Binding,Codec,Credits,type Dict,type Capability,Facade,type Request,type Result,key,exact} from '../L1/protocol.js'
import {requireData} from '../L1/data.js'
import {wakeDeadline} from '../L1/scheduler.js'

export interface Invocation {
  principal:Binding;cap:Capability;op:string;body:Dict;signal:AbortSignal
  key:string;request:string;deadline:number;check:()=>void
}
export interface Services {
  execute:(request:Invocation)=>Promise<unknown>
  dispose:()=>void
  denied?:()=>boolean
  observed?:(cap:string,start:number,input:number,output:number,reason:string|null)=>void
}
type Entry={hash:string;result:Promise<Result>}
const denied=(code:string):Result=>({ok:false,code})
const failure=(error:unknown)=>{
  const code=error instanceof Error?error.message:''
  return denied(['CONFLICT','QUOTA_EXCEEDED','RATE_LIMITED','STALE_EPOCH','DEADLINE_EXCEEDED','QUARANTINED','UNSUPPORTED',
    'CANCELLED','PORT_DISABLED','CAP_DENIED'].includes(code)?code:'INVALID_PAYLOAD')
}
export class Gateway {
  private readonly pending=new Map<string,AbortController>()
  private readonly recent=new Map<string,Entry>()
  private readonly codec:Codec
  private readonly expires:number
  private readonly grants=new Set<string>()
  private next:number=ONE
  private response:number=ZERO
  private live=true
  private readonly owner:Binding
  constructor(binding:Binding,declared:readonly string[],consent:readonly string[],private readonly services:Services,
    private readonly now:Clock,private readonly v:Values,private readonly credits=new Credits(now)){
    key(binding.sessionId);key(binding.callerId)
    requireData(['plugin-1p','html-client','test'].includes(binding.callerType))
    this.owner=Object.freeze({...binding})
    this.codec=new Codec(now,v)
    this.expires=now()+limits.maxLeaseMs
    const allow:readonly string[]=binding.callerType==='html-client'?widgetCaps:capabilities
    requireData(declared.length<=capabilities.length&&consent.length<=capabilities.length)
    visit(declared,validationSlice(now),cap=>{
      if(allow.includes(cap)&&consent.includes(cap)&&!['network.egress','ai.external.invoke','connectors.external.invoke'].includes(cap))this.grants.add(cap)
    })
  }
  get active(){return this.live&&this.now()<this.expires}
  get rights(){return Array.from(this.grants)}
  fact(topic:string,data:Dict){
    const cap='events.subscribe:'+topic
    if(!this.active||!this.grants.has(cap))throw Error('CAP_DENIED')
    const seq=++this.response
    return this.codec.encode({...this.owner,reqId:String(seq),cap,op:'fact',seq,deadlineMs:limits.portTimeoutMs},{ok:true,value:data})
  }
  facade(){return new Facade(this.owner,this,this.codec)}
  revoke(){
    if(!this.live)return
    this.live=false;this.grants.clear()
    visit(Array.from(this.pending.values()),validationSlice(this.now),p=>p.abort())
    this.pending.clear();this.recent.clear();this.services.dispose()
  }
  async send(bytes:Uint8Array){
    const start=this.now()
    let parsed
    try{parsed=this.codec.decode(bytes)}catch{throw Error('INVALID_PAYLOAD')}
    const {header:h,body}=parsed
    let value:Result
    try{value=await this.request(h,body,start)}
    catch(e){value=failure(e)}
    if(!this.active)value=denied('STALE_EPOCH')
    const reply={...h,seq:++this.response}
    let out:Uint8Array
    try{out=this.codec.encode(reply,value)}
    catch{value=denied('QUOTA_EXCEEDED');out=this.codec.encode(reply,value)}
    this.services.observed?.(h.cap,start,bytes.length,out.length,value.ok?null:value.code)
    return out
  }
  private async request(h:Request,body:Dict,start:number):Promise<Result>{
    const p=this.owner
    if(!this.active||h.epoch!==p.epoch||h.sessionId!==p.sessionId)return denied('STALE_EPOCH')
    if(h.callerType!==p.callerType||h.callerId!==p.callerId)return denied('CAP_DENIED')
    if(h.seq!==this.next||!Number.isSafeInteger(this.next+ONE))return denied('INVALID_PAYLOAD')
    this.next++
    const {cap,op,reqId}=h
    if(cap==='session'&&op==='cancel'){
      exact(body,['targetReqId'],this.now);key(body.targetReqId)
      this.pending.get(body.targetReqId)?.abort()
      return {ok:true,value:null}
    }
    if(cap==='ai.external.invoke'||cap==='connectors.external.invoke')return denied('PORT_DISABLED')
    if(cap==='network.egress')return denied('CAP_DENIED')
    if(this.services.denied?.())return denied('QUARANTINED')
    if(!this.grants.has(cap))return denied('CAP_DENIED')
    if(!this.credits.take())return denied('RATE_LIMITED')
    if(this.pending.size>=limits.maxConcurrentCalls)return denied('QUOTA_EXCEEDED')
    if(this.pending.has(reqId))return denied('INVALID_PAYLOAD')
    const deadline=Math.min(this.expires,start+Math.min(h.deadlineMs,limits.portTimeoutMs,this.v['runtime.limits.hostTimeoutMs']))
    if(deadline<=this.now())return denied('DEADLINE_EXCEEDED')
    const mutation=!['storage.self.read','doc.active.readMeta','doc.active.readSelection','stickers.read'].includes(cap)
    if(mutation&&!h.idempotencyKey)return denied('INVALID_PAYLOAD')
    const id=h.idempotencyKey??reqId
    const hash=mutation?JSON.stringify([cap,op,body]):''
    const old=mutation&&this.recent.get(id)
    if(old)return old.hash===hash?old.result:denied('CONFLICT')
    if(mutation&&this.recent.size>=this.v['runtime.limits.maxQueueDepth'])return denied('QUOTA_EXCEEDED')
    const ctrl=new AbortController(),signal=ctrl.signal
    this.pending.set(reqId,ctrl)
    const check=()=>{
      if(!this.active||!this.grants.has(cap))throw Error('STALE_EPOCH')
      if(this.now()>=deadline||signal.reason==='deadline')throw Error('DEADLINE_EXCEEDED')
      if(signal.aborted)throw Error('CANCELLED')
    }
    const run=async():Promise<Result>=>{
      const clear=wakeDeadline(deadline-this.now(),()=>ctrl.abort('deadline'))
      try{
        const interrupted=new Promise<never>((_,reject)=>signal.addEventListener('abort',()=>{
          reject(Error(signal.reason==='deadline'?'DEADLINE_EXCEEDED':'CANCELLED'))
        },{once:true}))
        check()
        const value=await Promise.race([this.services.execute({principal:p,cap:cap as Capability,op,body,signal,key:id,request:reqId,deadline,check}),interrupted])
        check()
        return {ok:true,value:value??null}
      }catch(e){return failure(e)}
      finally{clear();this.pending.delete(reqId)}
    }
    const result=run()
    if(mutation)this.recent.set(id,{result,hash})
    return result
  }
}
