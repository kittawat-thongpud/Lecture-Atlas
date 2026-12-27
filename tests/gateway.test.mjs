import test from 'node:test'
import assert from 'node:assert/strict'
import {defaults as v} from '../dist/L1/generated/registry.js'
import {limits,capabilities} from '../dist/L1/generated/extensions.js'
import {Codec} from '../dist/L1/protocol.js'
import {Gateway} from '../dist/L2/gateway.js'
import {Events,HostServices} from '../dist/L2/services.js'
import {Stickers} from '../dist/L2/stickers.js'
import {parseWidget} from '../dist/L4/html/widget.js'
const now=()=>performance.now()
const owner={callerType:'plugin-1p',callerId:'atlas.plugin.test',sessionId:'abc',epoch:1}
const codec=new Codec(now,v)
function pair(grants=capabilities,overrides={},binding=owner){
 const events=new Events(now,v),draws=[],registrations=[],messages=[]
 const host=new HostServices({issue:()=>crypto.randomUUID(),register:(c,d)=>{registrations.push(d);return ()=>registrations.pop()},
 slot:(d)=>{draws.push(d);return ()=>draws.pop()},notice:m=>messages.push(m),
 get:async k=>k,deliver:(topic,data)=>messages.push(data),...overrides},events,now)
 const gate=new Gateway(binding,capabilities,grants,host,now,v)
 return {gate,api:gate.facade(),events,draws,registrations,messages,host}
}
test('binding, epoch, sequence, canonical header, invalid UTF-8, duplicates, prototypes, bounded decoding',async()=>{
 const {gate}=pair()
 const base={...owner,reqId:'r',cap:'storage.self.read',op:'get',deadlineMs:500,seq:1}
 const sent=h=>codec.encode({...base,...h},{key:'a'})
 const read=async h=>codec.decode(await gate.send(sent(h))).body
 assert.equal((await read({callerId:'someone'})).code,'CAP_DENIED')
 assert.equal((await read({epoch:2})).code,'STALE_EPOCH')
 assert.equal((await read({seq:4})).code,'INVALID_PAYLOAD')
 assert.equal((await read({})).value,'a');assert.equal((await read({})).code,'INVALID_PAYLOAD')
 const malformed=sent({});malformed[malformed.length-1]=255
 assert.throws(()=>codec.decode(malformed));assert.throws(()=>codec.decode(malformed.subarray(1)))
 for(const s of ['{"a":1,"a":2}','{"a":{"__proto__":3}}','{"v":1e999}','{"a":'+ '['.repeat(16)+'1'+']'.repeat(16)+'}']){
   const original=codec.encode(base,{t:'a'.repeat(s.length-8)})
   original.set(new TextEncoder().encode(s),original.length-s.length)
   assert.throws(()=>codec.decode(original))
 }
 assert.throws(()=>codec.encode(base,{x:'a'.repeat(limits.maxIpcBytes)}))
})
test('no grants by default, session-bound widget, no cloud even with forged rights, exact errors',async()=>{
 for(const g of [pair([]),pair(capabilities,{}, {...owner,callerType:'html-client'})]){
  const {api}=g
  for(const cap of ['ai.external.invoke','connectors.external.invoke'])assert.equal((await api.call(cap,'invoke',{})).code,'PORT_DISABLED')
  for(const cap of ['network.egress','doc.active.readMeta','doc.active.readSelection','doc.active.emitCommand'])assert.equal((await api.call(cap,'read',{})).code,'CAP_DENIED')
  g.gate.revoke();assert.equal((await api.call('storage.self.write','cas',{})).code,'STALE_EPOCH')
 }
})
test('disposal, mutation retry, conflicts, rate, event hops, callbacks after tick only',async()=>{
 const {api,gate,events,draws,messages,host}=pair()
 const spec={zone:'toolbar.primary',control:'button',action:'demo',label:'Demo'}
 const mount=x=>api.call('ui.slot.mount','mount',x,'a')
 assert.deepEqual(await mount(spec),await mount(spec))
 assert.equal(draws.length,1);assert.equal((await mount({...spec,label:'Hi'})).code,'CONFLICT')
 assert.equal((await api.call('events.subscribe:theme.changed','subscribe',{cursor:null},'b')).ok,true)
 assert.throws(()=>events.emit('theme.changed',{},limits.maxPluginEventHops))
 events.emit('theme.changed',{theme:'dark'});assert.equal(messages.length,0)
 events.drain();assert.equal(messages[0].theme,'dark')
 for(let n=0;n<limits.maxCallsPerSecond;n++)await api.call('storage.self.read','get',{key:'hello'})
 assert.equal((await api.call('storage.self.read','get',{key:'hello'})).code,'RATE_LIMITED')
 gate.revoke()
 assert.equal(host.leases+events.size+draws.length,0)
})
test('self cancel, expired lease and late revocation leave no post-close results',async()=>{
 const {api,gate}=pair(capabilities,{get:()=>new Promise(()=>{})})
 const ctrl=new AbortController()
 const p=api.call('storage.self.read','get',{key:'k'},undefined,ctrl.signal)
 ctrl.abort();assert.equal((await p).code,'CANCELLED')
 assert.equal((await api.call('storage.self.read','get',{key:'k'},undefined,undefined,0)).code,'DEADLINE_EXCEEDED')
 const late=api.call('storage.self.read','get',{key:'k'});gate.revoke();assert.equal((await late).code,'STALE_EPOCH')
})
test('widget rejects active content, sticker bomb rejected before decode and no global hash oracle',async()=>{
 for(const question of ['<script>','<svg onload=x>','<form>','https://x.test','javascript:a'])assert.throws(()=>parseWidget(JSON.stringify({question,answer:'A'}),now))
 const png=new Uint8Array(24),head=new DataView(png.buffer)
 head.setUint32(0,0x89504e47);head.setUint32(4,0x0d0a1a0a);head.setUint32(16,999999);head.setUint32(20,999999)
 const picker=new Stickers({issue:()=>crypto.randomUUID(),chosen:async()=>png,normalize:()=>assert.fail()},now,crypto.subtle)
 const {api}=pair(capabilities,{stickers:x=>picker.request(x)})
 const pick=await api.call('stickers.read','pick',{collectionGrant:'selected'})
 assert.equal((await api.call('stickers.read','render',{handle:pick.value.asset})).code,'QUOTA_EXCEEDED')
 assert.equal((await api.call('stickers.read','render',{handle:'unowned'})).code,'CAP_DENIED')
 assert.equal((await api.call('stickers.write','begin',{collectionGrant:'selected',size:limits.maxAssetTransferBytes+1,mime:'image/png'},'x')).code,'QUOTA_EXCEEDED')
})
