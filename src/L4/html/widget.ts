import {type Clock,validationSlice,visit} from '../../L1/bounds.js'
import {limits,wire,widgetCaps} from '../../L1/generated/extensions.js'
import {ZERO,ONE} from '../../L1/generated/registry.js'
import {widgetPorts,wakeDeadline} from '../../L1/scheduler.js'
import {object,requireData,strictJson} from '../../L1/data.js'
import {randomId,type Binding,type Dict,exact,key} from '../../L1/protocol.js'
import type {Gateway} from '../../L2/gateway.js'

export interface WidgetDeclaration {
  id:string;doc:string;revision:number;kind:'html-widget';execution:'opaque-frame'
  widgetType:'timer'|'flashcards'|'physics';capabilities:readonly string[];source:string
}
type View={question:string;answer:string}
export function parseWidget(source:string,now:Clock):View{
  requireData(new TextEncoder().encode(source).length<=limits.maxManifestBytes)
  const data=strictJson(source,now,limits.maxPayloadDepth,limits.maxPayloadNodes,limits.maxFieldBytes,limits.portTimeoutMs)
  exact(data,['question','answer'],now)
  const safe=(x:unknown)=>{
    requireData(typeof x==='string'&&x.length&& !/[<>]|(?:https?|javascript|data):|on\w+\s*=/i.test(x))
    return x
  }
  return {question:safe(data.question),answer:safe(data.answer)}
}
// This closed bootstrap is serialized into a separate realm. No user code is evaluated.
function bootstrap(make:typeof widgetPorts,origin:string,challenge:string,binding:Binding,
  plan:View,format:typeof wire,timeout:number,zero:number,one:number,timer:boolean,revision:number){
  const {port1,port2}=make(),encode=new TextEncoder(),decode=new TextDecoder('utf-8',{fatal:true})
  const title=document.querySelector('h2')!,reveal=document.querySelector('button')!,status=document.querySelector('output')!
  const sticker=document.querySelector('img')!
  title.textContent=plan.question
  let serial=zero,received=zero,rev=revision
  const send=(cap:string,op:string,value:Dict)=>{
    const seq=++serial,reqId=String(seq),body=encode.encode(JSON.stringify(value))
    const {callerType,callerId,sessionId,epoch}=binding
    const idempotencyKey=op==='pick'||op==='render'?undefined:sessionId+'-'+reqId
    const head=encode.encode(JSON.stringify({protocolVersion:format.version,callerType,callerId,sessionId,epoch,
      reqId,cap,op,deadlineMs:timeout,seq,idempotencyKey,payloadBytes:body.length}))
    const msg=new Uint8Array(format.header+head.length+body.length)
    new DataView(msg.buffer).setUint32(zero,head.length)
    msg.set(head,format.header);msg.set(body,format.header+head.length)
    port1.postMessage(msg,[msg.buffer])
  }
  port1.onmessage=({data})=>{
    const at=format.header+new DataView(data.buffer).getUint32(zero)
    const header=JSON.parse(decode.decode(data.subarray(format.header,at)))
    if(header.seq!==++received||header.sessionId!==binding.sessionId||header.epoch!==binding.epoch){port1.close();return}
    const packet=JSON.parse(decode.decode(data.subarray(at)))
    if(!packet.ok){status.textContent=packet.code;return}
    if(header.op==='pick')send('stickers.read','render',{handle:packet.value.asset})
    if(header.op==='render'&&typeof packet.value.png==='string')sticker.src='data:image/png;base64,'+packet.value.png
    if(header.op==='fact')document.body.dataset.theme=packet.value.theme==='dark'?'dark':'light'
    if(header.op==='cas'){rev=packet.value;status.textContent='Progress saved'}
  }
  const track=document.querySelector('aside')!
  track.hidden=!timer
  const animation=timer?track.animate([{transform:'scaleX(1)'},{transform:'scaleX(0)'}],{duration:format.minuteMs,fill:'forwards'}):undefined
  if(animation)animation.onfinish=()=>{status.textContent='Time is up'}
  reveal.onclick=()=>{
    animation?.cancel();track.hidden=true
    title.textContent=plan.answer
    send('storage.self.write','cas',{key:'progress',expectedRev:rev,value:{reviewed:true}})
  }
  parent.postMessage(challenge,origin,[port2])
  send('stickers.read','pick',{collectionGrant:'selected'})
  send('events.subscribe:theme.changed','subscribe',{cursor:null})
}
export class WidgetHost {
  private sessions=new Set<()=>void>()
  constructor(private readonly host:Window,private readonly now:Clock){}
  get size(){return this.sessions.size}
  open(container:HTMLElement,d:WidgetDeclaration,approve:(doc:string,rights:readonly string[])=>boolean,
    create:(binding:Binding,deliver:(theme:string)=>void)=>Gateway,signal:AbortSignal,progressRev:number=ZERO,onClose?:()=>void){
    const w=this.host,doc=w.document,origin=w.location.origin
    key(d.id);key(d.doc)
    requireData(d.kind==='html-widget'&&d.execution==='opaque-frame'&&['flashcards','physics','timer'].includes(d.widgetType))
    const plan=parseWidget(d.source,this.now),nonce=randomId(w.crypto),challenge=randomId(w.crypto)
    const rights=d.capabilities
    if(!Number.isSafeInteger(d.revision)||d.revision<ZERO||origin==='null'||w.parent!==w||doc.hidden||signal.aborted||
       rights.length>widgetCaps.length||new Set(rights).size!==rights.length)throw Error('CAP_DENIED')
    if(this.sessions.size>=limits.maxHtmlRpcSessions)throw Error('QUOTA_EXCEEDED')
    visit(rights,validationSlice(this.now),s=>{if(!(widgetCaps as readonly string[]).includes(s))throw Error('CAP_DENIED')})
    if(!approve(d.doc,Object.freeze(Array.from(rights))))throw Error('CAP_DENIED')
    const binding:Binding={callerType:'html-client',callerId:d.id,sessionId:randomId(w.crypto),epoch:d.revision}
    const frame=doc.createElement('iframe'),life=new AbortController()
    frame.referrerPolicy='no-referrer';frame.title='Study widget'
    frame.setAttribute('sandbox','allow-scripts')
    frame.allow="camera 'none'; microphone 'none'; clipboard-read 'none'; clipboard-write 'none'; geolocation 'none'"
    const policy="default-src 'none'; connect-src 'none'; worker-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; img-src data:; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'"
    const input=JSON.stringify([origin,challenge,binding,plan,wire,limits.portTimeoutMs,ZERO,ONE,d.widgetType==='timer',progressRev]).replaceAll('<','\\u003c')
    frame.srcdoc='<meta http-equiv="Content-Security-Policy" content="'+policy+'">'+
      '<style nonce="'+nonce+'">body{font:menu;padding:.4rem}body[data-theme=dark]{color:white;background:#252434}img{max-width:100%;vertical-align:middle;margin-right:.6em}aside{height:.3em;background:currentColor;transform-origin:left}button{border:0;border-radius:.65em;padding:.75em;cursor:pointer}output{display:block;margin-top:.6em}</style>'+
      '<aside></aside><h2></h2><img alt="Selected diagram"><button>Reveal answer</button><output></output>'+
      '<script nonce="'+nonce+'">('+bootstrap.toString()+')(('+widgetPorts.toString()+'),...'+input+')</script>'
    let port:MessagePort|undefined
    const post=(bytes:Uint8Array)=>{if(!life.signal.aborted)port?.postMessage(bytes,[bytes.buffer])}
    const gate=create(binding,theme=>{if(port)post(gate.fact('theme.changed',{theme}))})
    const close=()=>{
      if(life.signal.aborted)return
      life.abort();gate.revoke();port?.close();frame.remove();this.sessions.delete(close);expire();onClose?.()
    }
    const expire=wakeDeadline(limits.maxLeaseMs,()=>close())
    this.sessions.add(close)
    const opts={signal:life.signal}
    const bind=(e:MessageEvent)=>{
      if(port||e.source!==frame.contentWindow||e.origin!=='null'||e.data!==challenge||e.ports.length!==ONE)return
      w.removeEventListener('message',bind)
      port=e.ports[ZERO]!
      port.onmessage=event=>{void gate.send(event.data).then(post).catch(close)}
      port.onmessageerror=close
    }
    w.addEventListener('message',bind,opts)
    w.addEventListener('pagehide',close,opts)
    w.addEventListener('blur',()=>{if(doc.activeElement!==frame)close()},opts)
    doc.addEventListener('visibilitychange',()=>{if(doc.hidden)close()},opts)
    signal.addEventListener('abort',close,opts)
    frame.addEventListener('blur',close,opts)
    let loaded=false
    frame.addEventListener('load',()=>{if(loaded)close();loaded=true},opts)
    container.append(frame)
    return {close,edit:close,switchView:close,frame}
  }
}
