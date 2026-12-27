import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {Sidecar,Partition} from '../dist/L1/trace.js'
import {criticalPath,distribution,ownership,cadence} from '../dist/L1/attribution.js'
import {Breaker} from '../dist/L1/breaker.js'
import {Adaptive} from '../dist/L1/policy.js'
import {defaults} from '../dist/L1/generated/registry.js'
import {limits} from '../dist/L1/generated/extensions.js'
const clock=()=>0
test('guest partitions keep their full budget without allocating unused columns in Core',()=>{
 const s=new Sidecar(clock,256)
 const call=i=>s.rpc(i,1,false,1,1,2,10,20,false)
 assert.equal(s.bytes,256*23*8)
 for(const p of s.guests){
  assert.deepEqual(p.captured(clock),{capacity:32,total:0,loss:0,completed:undefined,tail:[]})
  assert.deepEqual(p.snapshot(clock),{loss:0,incomplete:false,rows:[]})
  assert.equal(p.ring,undefined)
 }
 assert.throws(()=>call(0),/not admitted/)
 const ring=s.guests[0].activate()
 assert.equal(ring,s.guests[0].activate())
 assert.equal(ring.columns.reduce((n,c)=>n+c.byteLength,0),32*23*8)
 for(let i=0;i<33;i++)call(0)
 assert.equal(s.guests[0].captured(clock).loss,1)
 assert.equal(s.guests[0].snapshot(clock).rows[0].sourceId,2)
 assert.equal(s.guests[1].ring,undefined)
 s.guests[1].reserve(64)
 for(let i=0;i<35;i++)call(1)
 const cap=s.guests[1].captured(clock)
 assert.equal(cap.completed.length,32*23)
 assert.equal(cap.loss,0)
 assert.equal(cap.total,35)
 assert.equal(cap.tail.length,3)
 assert.equal(s.guests[0].active,ring)
})
test('bounded trace reserves, aggregate hot writes keep all buffers, observer capture and loss',()=>{
 const side=new Sidecar(clock,256),p=side.core
 assert.equal(side.bytes,256*23*8)
 assert.equal(side.guests.length,6)
 const cols=p.columns.slice()
 p.reserve(64)
 for(let i=0;i<65;i++)side.frame(5,i,i+1,false,false)
 const r=p.captured(clock)
 assert.equal(r.completed.length,23*64)
 assert.equal(r.tail[0].spanId,65)
 assert.equal(r.loss,0)
 for(let i=0;i<100;i++)side.frame(5,i,i+1,false,false)
 assert.ok(p.snapshot(clock).incomplete)
 assert.equal(side.storage.loss,0)
 cols.forEach((c,i)=>assert.equal(p.columns[i],c))
 const js=readFileSync('dist/L1/trace.js','utf8')
 for(const [a,b] of [['write(frameId','snapshot(now)'],['frame(epoch','ack(id']]){
  assert.doesNotMatch(js.slice(js.indexOf(a),js.indexOf(b,js.indexOf(a))),/new |JSON|console|\.slice\(|\.subarray\(|\.toString\(/)
 }
})
test('lossless frame capture is byte-identical across wraps and mixed tags fail closed',()=>{
 const full=new Sidecar(clock,256),compact=new Sidecar(clock,256)
 full.core.reserve(128);compact.core.reserve(128,true)
 for(let i=0;i<111;i++)for(const side of [full,compact])
  side.frame(i>>3,i/7,(i+.375)/7,i%17===0,i%3===0)
 const a=full.core.captured(clock),b=compact.core.captured(clock)
 assert.deepEqual(Buffer.from(a.completed.buffer),Buffer.from(b.completed.buffer))
 assert.deepEqual(a.tail,b.tail)
 assert.equal(b.loss,0)
 compact.core.write(1,2,3,4,5,6,7,8,9,10,11)
 assert.throws(()=>compact.core.captured(clock),/invalid/)
 const small=new Partition(2)
 small.reserve(2,true)
 for(let i=0;i<8;i++)small.write(i,1,1,0,0,0,0,0,0,i,i+1)
 assert.throws(()=>small.captured(clock),/invalid/)
})
test('initiator separated from executor, overlapping worker and external gap excluded, no inferred CPU',()=>{
 const p=new Partition(12)
 p.write(1,1,1,2,1,2,1,5,2,0,4)
 p.write(1,1,1,2,1,3,1,5,0,1,3,1)
 p.write(1,1,1,2,1,4,5,5,1,1,6,-1,1)
 p.write(1,1,1,0,0,0,0,0,-1,1,1.5)
 const result=ownership(p.snapshot(clock).rows,1,1,0,5000,clock)
 assert.deepEqual([...result.exclusive],[[2,2],[0,1.5]])
 assert.equal(result.induced.get(2),3.5)
 assert.equal(result.external,.5)
 assert.equal(result.unknown,1)
 assert.equal(result.mainCpuMs,null)
 const chain=[{owner:2,release:0,cost:4,depends:[]},{owner:3,release:2,cost:1,depends:[]},{owner:0,release:0,cost:1,depends:[0,1]}]
 assert.deepEqual(criticalPath(chain,3,2,clock),{deadlineExcess:2,possibleSaving:1})
 assert.equal(criticalPath(chain,3,3,clock).possibleSaving,0)
 assert.equal(criticalPath([],3,2,clock).possibleSaving,null)
})
test('nearest rank jitter, segment cuts, callback late is not missed present',()=>{
 assert.equal(distribution([8,2,3,1,4],clock).p50,3)
 const t=new Sidecar(clock)
 for(const s of [0,4,12,16,100,105])t.frame(1,s,s+1,s===100,false)
 assert.deepEqual(cadence(t.core.snapshot(clock).rows,clock),{p50:4,p95:4,p99:4,n:2,worst:4,legacySpreadMs:4})
 const a=new Adaptive(defaults,120,1),input={now:9,durationMs:9,down:true,active:true,outstanding:true,frameSource:'callbackProxy',callbackIntervalMs:10,mainCpuMs:null,gpuMs:null,proxyMs:1,presentIntervalMs:null,missedSlots:null,onTimeUnfinished:false,activeLeaseCount:0,nativeFps:120}
 const late=a.observe(input)
 assert.equal(late.callbackLate,true)
 assert.notEqual(late.overrunReason,'missed-present')
 assert.equal(a.observe({...input,frameSource:'present',missedSlots:1}).overrunReason,'missed-present')
})
test('automatic restart is spent before re-entry and survives relaunch, repeated tick and null CPU earn no strike',async()=>{
 let t=0,record,fences=0
 const open=()=>Breaker.open('a',{update:async f=>(record=f(record))},()=>t,()=>t,()=>fences++)
 const guard=await open()
 await guard.usage(null,2,0)
 assert.equal(guard.state,'Healthy')
 for(let i=0;i<5;i++)await guard.fault('hard',1)
 assert.equal(guard.ratio,limits.throttleRatio)
 await guard.fault('hard',2)
 assert.equal(guard.state,'Throttled')
 await guard.fault('hard',3)
 assert.equal(guard.state,'Suspended')
 assert.equal(fences,1)
 t+=limits.throttleCooldownMs
 await guard.recover(true,true)
 assert.equal(guard.state,'Recovering')
 t+=limits.strikeWindowMs
 await guard.recover(true,true)
 assert.equal(guard.state,'Healthy')
 const next=await open()
 await next.fault('watchdog',5)
 t+=limits.throttleCooldownMs
 assert.equal(await next.recover(true,true),false)
 assert.equal((await open()).state,'Quarantined')
 assert.equal(record.used,1)
})
test('error dedupe and expiry, quarantine requires consent and reviewed replacement on breach',async()=>{
 let r,time=0
 const open=d=>Breaker.open(d,{update:async f=>(r=f(r))},()=>time,()=>time,()=>{})
 const b=await open('a')
 for(const i of [1,1,2,2])await b.fault('error',i)
 time=limits.strikeWindowMs
 await b.fault('error',3)
 assert.equal(b.state,'Throttled')
 await b.fault('error',4);await b.fault('error',5)
 assert.equal(b.state,'Quarantined')
 await b.fault('breach',6)
 const review={consent:true,validated:true,isolatedProbe:true,reviewedReplacement:true}
 time+=limits.quarantineCooldownMs
 assert.equal(await b.recover(true,true,review),false)
 assert.equal(await (await open('b')).recover(true,true,review),true)
})
