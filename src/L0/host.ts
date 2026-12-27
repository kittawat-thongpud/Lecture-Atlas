export interface PayloadByOp {
  capabilities:null
  pen:{channel:string}
  'clipboard.read':{mime:string}
  'clipboard.write':{mime:string,bytes:Uint8Array}
  'asset.open':{id:string}
  'asset.chunk':{id:string,offset:number,size:number}
  'asset.close':{id:string}
  'file.recovery':{action:'read'|'size'|'write';id?:string;offset?:number;size?:number;content?:string;last?:boolean}
  'file.export':{id:string;content?:string;name?:string;mime?:string;offset?:number;last?:boolean}
  print:{id:string}
  'clock.sync':{mono:number}
  metrics:null
  suspend:null
  resume:null
  'close.request':null
  cancel:{id:string}
}
export type HostOp=keyof PayloadByOp
export type Packet<K extends HostOp>=Readonly<{protocol:number,session:string,seq:number,requestId:string,
  op:K,generation:number,deadline:number,payload:PayloadByOp[K]}>
export type Reply<K extends HostOp>=Readonly<{op:K,requestId:string,generation:number,status:'ok'|'unsupported'|'expired'|'cancelled',data?:Uint8Array}>
export interface Host {
  now():number
  request<K extends HostOp>(packet:Packet<K>,signal:AbortSignal):Promise<Reply<K>>
}
export interface FramePort {
  reserve(callback:(timestamp:number)=>void):number
  release(ticket:number):void
}
