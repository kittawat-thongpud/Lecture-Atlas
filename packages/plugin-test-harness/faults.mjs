import {MockCore,stream,verify} from './index.mjs'
import {limits} from '../capability-protocol/index.mjs'
import {Breaker} from '../../dist/L1/breaker.js'
import {Gesture} from '../../dist/L2/gesture.js'
import {Sidecar} from '../../dist/L1/trace.js'
import {defaults} from '../../dist/L1/generated/registry.js'
import {Adaptive} from '../../dist/L1/policy.js'
const check=(ok,note)=>{if(!ok)throw Error('Mock Core: '+note)}
export async function faults(example){
 const core=new MockCore(),now=core.clock.now
 const auth='storage.self.write',read='doc.active.readSelection',deadline='scheduler.deadline',slot='ui.slot.mount'
 const write={key:'study',expectedRev:0,value:'session'}
 const first=core.session([auth],[])
 check((await first.api.call(auth,'cas',write,'k')).code==='CAP_DENIED'&&!core.store.size,'grant')
 first.close()
 const changed=core.session([read])
 core.selected++
 check((await changed.api.call(read,'read',{selectionEpoch:1})).code==='STALE_EPOCH','selection')
 changed.close()
 const during=core.session([auth],[auth],'mock',{put:async(args,r)=>{await Promise.resolve();r.check();return core.put('mock',args,r)}})
 const pending=during.facade.call(auth,'cas',write,'k')
 during.close()
 check((await pending).code==='STALE_EPOCH'&&!core.store.size,'revoke')
 const content=new TextEncoder().encode('fixture')
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',content)),x=>x.toString(16).padStart(2,'0')).join('')
 const catalog={...example,digest}
 await verify(JSON.stringify(catalog),content,catalog)
 for(const patch of [{execution:'remote'},{publisher:'foreign'},{trust:true},{newField:true},{settings:[]},{alias:'hi'},{migration:1}]){
  let denied=false
  try{await verify(JSON.stringify({...catalog,...patch}),content,catalog)}catch{denied=true}
  check(denied,'manifest')
 }
 let fenced=0
 let record
 const guard=await Breaker.open('fixture',{update:async f=>(record=f(record))},now,now,()=>fenced++)
 for(let i=0;i<limits.hardOverrunStrikes;i++)await guard.usage(limits.maxGuestInstructions+1,limits.maxGuestInstructions,i)
 check(fenced===1&&guard.state==='Suspended','metered supervisor')
 for(let i=0;i<limits.errorStrikes;i++)await guard.fault('error',i)
 check(guard.state==='Quarantined','throw')
 const flood=core.session([slot])
 for(let i=0;i<=limits.maxCallsPerSecond;i++){
  const r=await flood.api.call(slot,'mount',{zone:'toolbar.secondary',control:'button',action:'a',label:'L'},String(i))
  if(i===limits.maxCallsPerSecond)check(r.code==='RATE_LIMITED','flood')
 }
 flood.close()
 const durable=core.session([auth,'stickers.write'])
 core.faults.add('quota')
 check((await durable.api.call(auth,'cas',write,'quota')).code==='QUOTA_EXCEEDED'&&!core.store.size,'quota')
 core.faults.delete('quota')
 check((await durable.api.call('stickers.write','begin',{bytes:limits.maxAssetTransferBytes+1},'bomb')).code==='QUOTA_EXCEEDED','sticker')
 core.faults.add('crash')
 check((await durable.api.call(auth,'cas',write,'replay')).code==='DEADLINE_EXCEEDED','dropped ack')
 durable.close()
 core.faults.clear()
 const restored=core.session([auth])
 const receipt=await restored.api.call(auth,'cas',write,'replay')
 check(receipt.ok&&receipt.value.rev===1&&core.receipts.size===1,'durability')
 check((await restored.api.call(auth,'cas',write,'different')).code==='CONFLICT','CAS')
 restored.close()
 let fired=0
 const alarm=core.session([deadline,'events.subscribe:timer.elapsed'],undefined,'timer',{deliver:()=>fired++})
 await alarm.api.call('events.subscribe:timer.elapsed','subscribe',{cursor:null},'listen')
 const armed=await alarm.api.call(deadline,'arm',{duration:1000,purpose:'test'},'start')
 core.clock.advance(999);core.events.drain();check(!fired,'early')
 core.clock.advance(1);core.events.drain();check(armed.ok&&fired===1,'deadline')
 alarm.close()
 const effects=[],g=new Gesture(effect=>effects.push(effect)),config={epoch:1,effective:{...defaults,'tools.shape.recognition':true}}
 const p={id:1,device:'pen',time:0,x:1,y:1}
 g.down(p,'pen',config);g.down({...p,id:2,device:'touch'},'pen',config)
 g.hold(5000,g.generation,true);g.up(p);g.finishWrite();g.down(p,'pen',config,'modal')
 check(effects.includes('preview')&&effects.filter(x=>x==='commit').length===1&&!g.owns(1),'gesture')
 const t=new Sidecar(now,256)
 for(let i=0;i<100;i++)t.frame(1,i,i+1,i===8,false)
 check(t.core.snapshot(now).incomplete,'loss')
 const sample={now:1,durationMs:12,down:true,active:true,frameSource:'callbackProxy',outstanding:true,mainCpuMs:null,
  proxyMs:0,gpuMs:null,callbackIntervalMs:12,presentIntervalMs:null,missedSlots:1,onTimeUnfinished:false,activeLeaseCount:0,nativeFps:120}
 const a=new Adaptive(defaults,120,1),late=a.observe(sample)
 check(late.callbackLate&&late.mainCpuMs===null&&late.overrunReason!=='missed-present'&&
   a.observe({...sample,frameSource:'present'}).overrunReason==='missed-present','clock')
 const disabled=['ai.external.invoke','connectors.external.invoke','network.egress']
 const deny=core.session(disabled)
 for(const cap of disabled)check((await deny.api.call(cap,'invoke',{})).code===(cap==='network.egress'?'CAP_DENIED':'PORT_DISABLED'),cap)
 deny.close()
 return {seed:54901,fixtureVersion:1,protocolVersion:1,points:[120,240].map(h=>stream(54901,h).length),
  leases:core.assertDrained(),calls:core.calls,receipts:[...core.receipts],fenced}
}
