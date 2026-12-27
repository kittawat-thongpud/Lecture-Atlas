import {ZERO,ONE,TWO,RGBA,type Values} from '../L1/generated/registry.js'
import type {Clock} from '../L1/bounds.js'
export type Stage='source'|'decodedCPU'|'transfer'|'staging'|'gpu'
export interface Ticket {allocationId:number;generation:number;assetId:string;backingBytes:number;stage:Stage;owner:string;fence:number}
export interface Allocation extends Ticket {timestamp:number;released:boolean}
export type Observe=(e:Allocation)=>void
/** Logical backing reservations. GPU allocation is an upper bound, never a resident counter. */
export class Ledger {
  private readonly live=new Map<number,Ticket>()
  private serial:number=ZERO
  private bytes:number=ZERO
  private decoded:number=ZERO
  private high:number=ZERO
  constructor(private readonly v:Values,private readonly now:Clock,private readonly record?:Observe){}
  get total(){return this.bytes}
  get peak(){return this.high}
  get cpu(){return this.decoded}
  get count(){return this.live.size}
  private admission(next:number,cpu:number){
    if(!Number.isSafeInteger(next)||next<ZERO||next>this.v['runtime.limits.maxCacheBytes']||
      cpu<ZERO||cpu>this.v['render.media.maxDecodedBytes'])throw Error('Cache admission refused')
  }
  reserve(assetId:string,generation:number,backingBytes:number,stage:Stage,owner:string,fence:number){
    if(!Number.isSafeInteger(backingBytes)||backingBytes<=ZERO||
      this.live.size>=this.v['runtime.limits.maxCursorsPerJob'])throw Error('Allocation bound')
    const next=this.bytes+backingBytes,cpu=this.decoded+(stage==='decodedCPU'?backingBytes:ZERO)
    this.admission(next,cpu)
    const ticket=Object.freeze({allocationId:++this.serial,assetId,generation,backingBytes,stage,owner,fence})
    this.live.set(ticket.allocationId,ticket)
    this.bytes=next;this.decoded=cpu;this.high=Math.max(this.high,next)
    this.record?.({...ticket,timestamp:this.now(),released:false})
    return ticket
  }
  move(old:Ticket,stage:Stage,owner:string,fence:number){
    if(this.live.get(old.allocationId)!==old||old.fence>fence)throw Error('Stale owner')
    const cpu=this.decoded+(Number(stage==='decodedCPU')-Number(old.stage==='decodedCPU'))*old.backingBytes
    this.admission(this.bytes,cpu)
    this.decoded=cpu
    const ticket=Object.freeze({...old,owner,stage,fence})
    this.live.set(ticket.allocationId,ticket)
    this.record?.({...ticket,timestamp:this.now(),released:false})
    return ticket
  }
  release(t:Ticket){
    if(this.live.get(t.allocationId)!==t)throw Error('Release fence')
    this.live.delete(t.allocationId)
    this.bytes-=t.backingBytes
    if(t.stage==='decodedCPU')this.decoded-=t.backingBytes
    this.record?.({...t,timestamp:this.now(),released:true})
  }
}
export function decodePlan(w:number,h:number,free:number,v:Values){
  if(!Number.isSafeInteger(w*h)||w<=ZERO||h<=ZERO||w*h>v['render.media.maxDecodePixels'])throw Error('Image header')
  const max=Math.min(v['render.media.maxDecodedBytes'],free)
  if(max<RGBA)throw Error('No decode grant')
  let scale:number=ONE
  const levels=Math.max(ZERO,Math.ceil(Math.log2(w*h*RGBA/max)/TWO))
  scale/=TWO**levels
  const width=Math.max(ONE,Math.floor(w*scale)),height=Math.max(ONE,Math.floor(h*scale))
  if(width*height*RGBA>max)throw Error('Poster needed')
  return {width,height,bytes:width*height*RGBA,reduced:scale<ONE}
}
