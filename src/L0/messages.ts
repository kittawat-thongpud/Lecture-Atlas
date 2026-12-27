import {type Host,type Packet,type Reply,type HostOp} from './host.js'
import {release} from './generated/release.js'
interface Wire {
  send(text:string):void
  receive(listener:(e:MessageEvent)=>void):void
}
type Wait=(ms:number,callback:()=>void)=>()=>void
export class MessageHost implements Host {
  private jobs=new Map<string,(packet:Reply<HostOp>&{session:string;seq:number;protocol:number})=>void>()
  constructor(private port:Wire,private limit:number,private bytes:number,private wait:Wait,readonly now:()=>number){
    port.receive(e=>{
      if(typeof e.data!=='string'||e.data.length>this.bytes)return
      try{
        const reply=JSON.parse(e.data)
        this.jobs.get(reply.requestId)?.(reply)
      }catch{return}
    })
  }
  request<K extends HostOp>(q:Packet<K>,signal:AbortSignal){
    return new Promise<Reply<K>>((ok,no)=>{
      if(q.protocol!==release.formats.host||this.jobs.size>=this.limit||this.jobs.has(q.requestId))throw Error('Bridge admission')
      const {op,requestId,generation}=q
      const meta={op,requestId,generation}
      const payload=q.op==='clipboard.write'&&q.payload&&'bytes' in q.payload?
        {mime:q.payload.mime,text:new TextDecoder().decode(q.payload.bytes)}:q.payload
      const text=JSON.stringify({...q,payload})
      if(text.length>this.bytes)throw Error('Bridge size limit')
      const finish=(status:Reply<K>['status'],data?:Uint8Array)=>{
        stop();signal.removeEventListener('abort',abort);this.jobs.delete(requestId)
        ok(data?{...meta,status,data}:{...meta,status})
      }
      const abort=()=>finish('cancelled')
      const stop=this.wait(q.deadline-this.now(),()=>finish('expired'))
      if(signal.aborted){abort();return}
      if(q.deadline<=this.now()){finish('expired');return}
      signal.addEventListener('abort',abort,{once:true})
      this.jobs.set(requestId,r=>{
        if(r.protocol!==q.protocol||r.op!==op||r.session!==q.session||r.generation!==generation||r.seq!==q.seq||
          !['ok','cancelled','unsupported','expired'].includes(r.status))return
        if(this.now()>=q.deadline)finish('expired')
        else finish(r.status,typeof r.data==='string'?new TextEncoder().encode(r.data):undefined)
      })
      try{this.port.send(text)}catch(err){stop();this.jobs.delete(requestId);signal.removeEventListener('abort',abort);no(err)}
    })
  }
}
export function connectPort(host:Window,receive:(wire:Wire)=>void){
  const web=(host as Window&{chrome?:{webview?:MessagePort}}).chrome?.webview
  if(web)receive({send:s=>web.postMessage(s),receive:f=>web.addEventListener('message',f)})
  else host.addEventListener('message',e=>{
    if(e.source!==null||e.data!=='atlas-port'||host.location.hostname!==release.identity.origin)return
    const port=e.ports.values().next().value
    if(port)receive({send:s=>port.postMessage(s),receive:f=>{port.onmessage=f;port.start()}})
  })
}
