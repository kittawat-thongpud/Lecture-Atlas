import {scoped} from '../plugin-sdk/dist/index.js'
import {wire,limits,strictJson,capabilities} from '../capability-protocol/index.mjs'
import {Gateway} from '../../dist/L2/gateway.js'
import {HostServices,Events} from '../../dist/L2/services.js'
import {defaults} from '../../dist/L1/generated/registry.js'
import {ExtensionSettings} from '../../dist/L1/config.js'

export const fixtureVersion=1,protocolVersion=1
export function stream(seed,hz,seconds=1){
 if(![120,240].includes(hz)||!Number.isInteger(seconds)||seconds<1||seconds>60||!Number.isInteger(seed)||seed<=0)throw Error('fixture bounds')
 let x=seed
 function next(){x^=x<<13;x^=x>>>17;x^=x<<5;return (x>>>0)/2**32}
 return Array.from({length:hz*seconds},(_,i)=>[Math.round(i*1e6/hz),next(),next(),next()])
}
export class VirtualClock {
 time=0
 now=()=>this.time
 jobs=new Map()
 arm(delay,callback){
  if(this.jobs.size>=limits.maxDescriptors||!(delay>=0&&Number.isFinite(delay)))throw Error('Deadline')
  const handle=Symbol()
  this.jobs.set(handle,{due:this.time+delay,callback})
  return ()=>this.jobs.delete(handle)
 }
 advance(ms){
  if(!Number.isFinite(ms)||ms<0)throw Error('Clock jump')
  const end=this.time+ms
  for(let i=0;i<=limits.maxDescriptors;i++){
   const job=[...this.jobs].filter(([,x])=>x.due<=end).sort((a,b)=>a[1].due-b[1].due)[0]
   if(!job){this.time=end;return}
   this.time=job[1].due;this.jobs.delete(job[0]);job[1].callback()
  }
  throw Error('Timer flood')
 }
}
// Only already-pinned, schema-checked, in-tree bundles can be simulated. No loader.
export async function verify(raw,content,pinned){
 if(new TextEncoder().encode(raw).length>limits.maxManifestBytes)throw Error('Manifest size')
 const m=strictJson(raw,()=>0,limits.maxPayloadDepth,limits.maxPayloadNodes,limits.maxFieldBytes,limits.portTimeoutMs)
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',content)),x=>x.toString(16).padStart(2,'0')).join('')
 if(!pinned||JSON.stringify(m)!==JSON.stringify(pinned)||digest!==m.digest||m.protocolVersion!==wire.version||
    m.manifestVersion!==wire.version||m.kind!=='plugin'||m.execution!=='trusted-bundle'||m.coreApiVersion!=='1.0.0'||
    !m.capabilities.every(c=>capabilities.includes(c)))throw Error('Untrusted or incompatible')
 new ExtensionSettings(m.id,m.displayName,m.settings,()=>0)
 return m
}
export class MockCore {
 clock=new VirtualClock()
 objects=new Map()
 receipts=new Map()
 store=new Map()
 owned=new Map()
 stickers=new Map()
 revision=0
 sessions=new Set()
 serial=0
 calls=[]
 faults=new Set()
 selected=1
 overlay=null
 events=new Events(this.clock.now,defaults)
 resource(kind,value){
  if(this.owned.size>=limits.maxDescriptors)throw Error('QUOTA_EXCEEDED')
  const token=++this.serial
  this.owned.set(token,{kind,value})
  return ()=>this.owned.delete(token)
 }
 put(owner,args,r){
  const key=owner+'/'+args.key,id=owner+'/'+args.identity
  const prior=this.receipts.get(id)
  if(prior){
   if(prior.body!==JSON.stringify(args))throw Error('CONFLICT')
   return prior.result
  }
  if((this.store.get(key)?.rev??0)!==args.base)throw Error('CONFLICT')
  if(this.faults.has('quota')||this.store.size>=limits.maxPluginKeys||this.receipts.size>=limits.maxRecoveryOps||
     new TextEncoder().encode(args.value).length>limits.maxPluginKvBytes)throw Error('QUOTA_EXCEEDED')
  r.check()
  const result={rev:args.base+1,value:args.value}
  this.store.set(key,result);this.receipts.set(id,{result,body:JSON.stringify(args)})
  if(this.faults.has('crash'))throw Error('DEADLINE_EXCEEDED')
  return result
 }
 session(requested,consent=requested,owner='atlas.plugin.mock',extras={}){
  if(this.sessions.size>=limits.maxActivePlugins)throw Error('Capacity')
  const ctrl=new AbortController(),binding={callerType:'test',callerId:owner,sessionId:'test-'+(++this.serial),epoch:this.serial}
  const ports={
   issue:()=>String(++this.serial),slot:x=>this.resource('slot',x),register:(cap,x)=>this.resource(cap,x),
   notice:()=>{},read:(scope,r)=>{if(scope==='selection'&&r.body.selectionEpoch!==this.selected)throw Error('STALE_EPOCH');return {scope}},
   get:async key=>this.store.get(owner+'/'+key)??null,
   put:async(args,r)=>this.put(owner,args,r),
   draw:(_,body)=>{this.overlay=body.vectors??null},
   stickers:async r=>{
    if(r.body.bytes>limits.maxAssetTransferBytes)throw Error('QUOTA_EXCEEDED')
    const item=this.stickers.get(owner+'/'+r.body.handle)
    if(!item)throw Error('CAP_DENIED')
    return item
   },
   schedule:(delay,task)=>this.clock.arm(delay,task),
   closed:()=>{this.overlay=null},...extras
  }
  const host=new HostServices(ports,this.events,this.clock.now)
  host.observed=(cap,start,input,output,reason)=>{
    if(this.calls.length>=limits.maxRecoveryOps)throw Error('Mock log full')
    this.calls.push({cap,start,input,output,reason})
  }
  const gate=new Gateway(binding,requested,consent,host,this.clock.now,defaults),facade=gate.facade()
  const api=scoped(facade.call.bind(facade),{},ctrl.signal)
  this.sessions.add(gate)
  return {gate,api,facade,signal:ctrl.signal,close:()=>{gate.revoke();ctrl.abort();this.sessions.delete(gate)}}
 }
 async exercise(definition,manifest){
  const before=this.calls.length
  const s=this.session(manifest.capabilities,manifest.capabilities,manifest.id)
  try{
   await definition.activate(s.api,s.signal)
   const acquired=this.owned.size
   await definition.suspend('switch')
   await definition.dispose()
   return {calls:this.calls.slice(before),acquired}
  }finally{s.close();this.assertDrained()}
 }
 assertDrained(){
  const resources=[this.sessions.size,this.owned.size,this.clock.jobs.size,this.events.size,Number(!!this.overlay)]
  if(resources.some(Boolean))throw Error('Retained mock leases '+resources.join(','))
  return resources
 }
}
