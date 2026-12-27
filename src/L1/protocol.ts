import {ZERO,ONE,MS,type Values} from './generated/registry.js'
import {wire,limits,capabilities} from './generated/extensions.js'
import {type Clock,visit,validationSlice} from './bounds.js'
import {strictJson,object,requireData,safeKey} from './data.js'
export type Capability=typeof capabilities[number]
export type Caller='plugin-1p'|'html-client'|'test'
export type Dict=Record<string,unknown>
export interface Binding {callerType:Caller;callerId:string;sessionId:string;epoch:number}
export interface Request extends Binding {
  reqId:string;cap:string;op:string;deadlineMs:number;seq:number;idempotencyKey?:string
}
export interface Packet {header:Request;body:Dict}
export type Result={ok:true;value:unknown}|{ok:false;code:string}
export function key(s:unknown):asserts s is string{
  requireData(typeof s==='string'&&/^[a-zA-Z0-9_.:-]+$/.test(s)&&s.length<=limits.maxIdentifierBytes&&safeKey(s))
}
export function finite(n:unknown):asserts n is number{requireData(typeof n==='number'&&Number.isFinite(n))}
export function counter(n:unknown):asserts n is number{
  finite(n);requireData(n>=ZERO&&Number.isSafeInteger(n))
}
export function exact(o:Dict,keys:readonly string[],now:Clock){
  requireData(Object.keys(o).length===keys.length)
  visit(keys,validationSlice(now),k=>requireData(Object.hasOwn(o,k)))
}
export function randomId(engine:Crypto){
  const bytes=engine.getRandomValues(new Uint8Array(wire.tokenBytes))
  return btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','')
}
export class Codec {
  private readonly encoder=new TextEncoder()
  private readonly decoder=new TextDecoder('utf-8',{fatal:true})
  private readonly cap:number
  constructor(private readonly clock:Clock,v:Values){
    this.cap=Math.min(limits.maxIpcBytes,v['runtime.limits.maxIpcBytes'])
  }
  private header(h:Request,size:number){
    const {callerType,callerId,sessionId,epoch,reqId,cap,op,deadlineMs,seq,idempotencyKey}=h
    return JSON.stringify({protocolVersion:wire.version,callerType,callerId,sessionId,epoch,reqId,cap,op,deadlineMs,seq,idempotencyKey,payloadBytes:size})
  }
  encode(h:Request,body:Dict){
    const data=this.encoder.encode(JSON.stringify(body))
    const head=this.encoder.encode(this.header(h,data.length))
    const length=wire.header+head.length+data.length
    requireData(length<=this.cap&&head.length<=limits.maxFieldBytes)
    const bytes=new Uint8Array(length)
    new DataView(bytes.buffer).setUint32(ZERO,head.length)
    bytes.set(head,wire.header);bytes.set(data,wire.header+head.length)
    return bytes
  }
  decode(bytes:Uint8Array):Packet{
    requireData(bytes instanceof Uint8Array&&bytes.buffer instanceof ArrayBuffer&&bytes.byteOffset===ZERO&&
      bytes.byteLength===bytes.buffer.byteLength&&bytes.length>wire.header&&bytes.length<=this.cap)
    const n=new DataView(bytes.buffer).getUint32(ZERO),start=wire.header+n
    requireData(n>ZERO&&n<=limits.maxFieldBytes&&start<bytes.length)
    const parse=(s:string)=>strictJson(s,this.clock,limits.maxPayloadDepth,limits.maxPayloadNodes,limits.maxFieldBytes,limits.portTimeoutMs)
    const raw=this.decoder.decode(bytes.subarray(wire.header,start)),h=parse(raw) as unknown as Request
    requireData(raw===this.header(h,bytes.length-start))
    key(h.callerType);key(h.callerId);key(h.sessionId);key(h.reqId);key(h.cap);key(h.op)
    if(h.idempotencyKey!==undefined)key(h.idempotencyKey)
    counter(h.epoch);counter(h.seq);finite(h.deadlineMs)
    return {header:h,body:parse(this.decoder.decode(bytes.subarray(start)))}
  }
}
export class Credits {
  private readonly times=new Float64Array(limits.maxCallsPerSecond)
  private count:number=ZERO
  private cursor:number=ZERO
  constructor(private readonly clock:Clock){}
  take(){
    const t=this.clock()
    if(this.count===this.times.length&&t-this.times[this.cursor]!<MS)return false
    this.times[this.cursor]=t;this.cursor=(this.cursor+ONE)%this.times.length
    this.count=Math.min(this.count+ONE,this.times.length)
    return true
  }
}
export interface Route {
  send(bytes:Uint8Array):Promise<Uint8Array>
}
export class Facade {
  private serial:number=ZERO
  private received:number=ZERO
  constructor(private readonly owner:Binding,private readonly route:Route,private readonly codec:Codec){}
  async call(cap:string,op:string,payload:Dict,identity?:string,signal?:AbortSignal,deadlineMs:number=limits.portTimeoutMs):Promise<Result>{
    if(signal?.aborted)return {ok:false,code:'CANCELLED'}
    const seq=this.serial+ONE,reqId=String(seq)
    const h={...this.owner,cap,op,reqId,seq,deadlineMs,...(identity?{idempotencyKey:identity}:{})}
    const bytes=this.codec.encode(h,payload)
    this.serial=seq
    const cancel=()=>{void this.call('session','cancel',{targetReqId:reqId}).catch(()=>{})}
    signal?.addEventListener('abort',cancel,{once:true})
    try{
      const {header:r,body}=this.codec.decode(await this.route.send(bytes))
      requireData(r.reqId===reqId&&r.seq===this.received+ONE&&r.sessionId===h.sessionId&&r.epoch===h.epoch&&
        r.callerId===h.callerId&&r.callerType===h.callerType&&r.cap===cap&&r.op===op&&typeof body.ok==='boolean')
      this.received=r.seq
      return body as unknown as Result
    }finally{signal?.removeEventListener('abort',cancel)}
  }
}
