import test from 'node:test'
import assert from 'node:assert/strict'
import {SyntheticHost} from '../dist/L1/dev-host.js'
import {Scope} from '../dist/L1/scope.js'
import {Scheduler} from '../dist/L1/scheduler.js'
import {defaults} from '../dist/L1/generated/registry.js'
import {ConfigResolver} from '../dist/L1/config.js'
import {Gesture} from '../dist/L2/gesture.js'
import {Bus} from '../dist/L2/bus.js'
function tree(v=defaults,clock=()=>0){
 const root=Scope.root(v,clock),ws=root.child('workspace'),doc=ws.child('document'),view=doc.child('view')
 return {root,ws,doc,view}
}
test('host respects session, generation, cancellation and deadline',async()=>{
 const h=new SyntheticHost(()=>100,'s',3)
 const a=new AbortController()
 const pkt={protocol:1,session:'s',seq:1,requestId:'test',generation:3,deadline:102,op:'clock.sync',payload:{mono:100}}
 assert.equal((await h.request(pkt,a.signal)).status,'ok')
 await assert.rejects(h.request(pkt,a.signal))
 assert.equal((await h.request({...pkt,seq:2,deadline:90},a.signal)).status,'expired')
 a.abort()
 assert.equal((await h.request({...pkt,seq:3},a.signal)).status,'cancelled')
})
test('nested scopes, draining leaves no owner, workspace write survives closed view',()=>{
 const {root,ws,doc,view}=tree(),g=view.child('gesture'),write=ws.child('job'),log=[]
 for(const [s,n] of [[view,'view'],[g,'gesture'],[doc,'doc'],[write,'write']])s.own(()=>log.push(n))
 assert.throws(()=>g.child('workspace'))
 view.close();view.close()
 assert.deepEqual(log,['gesture','view'])
 assert(!write.signal.aborted)
 root.close()
 assert.equal(root.count,0)
 assert.equal(log.length,4)
 assert(doc.signal.aborted&&write.signal.aborted)
})
test('failed disposal is observable and retryable',()=>{
 const {root,view}=tree()
 let bad=true
 view.own(()=>{if(bad)throw Error('worker still held')})
 assert.throws(()=>root.close(),/Scope leak/)
 bad=false;root.close();assert.equal(root.count,0)
})
test('30 cycles release all scoped resources',()=>{
 const {root,ws,doc}=tree()
 doc.close()
 assert.equal(ws.count,0)
 for(let i=0;i<30;i++){
   const d=ws.child('document'),v=d.child('view')
   v.own(()=>{})
   v.child('gesture').own(()=>{})
   d.close();assert.equal(ws.count,0)
 }
 root.close()
})
function schedule(delta={}){
 let t=1000,gen=1
 const log=[],now=()=>t,v={...defaults,...delta},{root,view}=tree(v,now)
 const s=new Scheduler(v,now,()=>gen,()=>log.push('wal'))
 const make=(id,lane='Hot',opts={})=>({id,lane,owner:view,bytes:32,generation:gen,created:0,deadline:2000,
   release:reason=>log.push([id,reason]),step:(grant,cursor)=>{log.push([id,grant,cursor]);t+=grant;return 'done'},...opts})
 return {s,make,now,log,root,view,advance:n=>{t+=n},next:()=>gen++}
}
test('bounded lanes, deadline order, urgent bypass and no duplicate clock',()=>{
 const {s,make,now,log,advance}=schedule()
 for(const j of [make('cold','Cold'),make('warm','Warm'),make('later'),make('first','Hot',{deadline:1200})])assert.equal(s.enqueue(j),'accepted')
 const a=s.run(now(),120,'normal')
 assert.deepEqual(log[1],['first',3.5,0])
 assert.equal(a.hot,3.5)
 assert.equal(a.warm,2)
 assert.equal(a.cold,1.5)
 assert.equal(a.remaining,0)
 assert.throws(()=>s.run(1000,120,'normal'))
 s.enqueue(make('later2','Warm'))
 advance(1);const start=now();advance(7)
 assert.equal(s.run(start,120,'hard').hot,0)
 assert.equal(log.at(-1),'wal')
 advance(2)
 const h=s.run(now(),120,'hard')
 assert.equal(h.warm,0)
 assert.equal(h.pending,1)
 assert(h.delayed)
})
test('bounded cursors, stale replies and borrowing only idle Hot',()=>{
 const {s,make,log,now,advance,next}=schedule({'runtime.limits.maxCursorsPerJob':2})
 const y=make('a','Warm',{step:(g,i)=>{advance(g);log.push(i);return 'yield'}})
 s.enqueue(y)
 const a=s.run(now(),240,'normal')
 assert(a.borrowed&&a.delayed&&a.warm===2)
 s.run(now(),240,'normal')
 assert.deepEqual(log.at(-1),['a','cursor-limit'])
 s.enqueue(make('b'));next();s.run(now(),120,'normal')
 assert.deepEqual(log.at(-1),['b','cancelled'])
 assert.equal(s.usedBytes,0)
})
test('count/byte admission, no overcommit, deadline expiry and single wake owner',()=>{
 const {s,make,log,now,advance,view}=schedule({'runtime.limits.maxQueueDepth':3,'runtime.limits.maxQueueBytes':96})
 for(const id of ['a','b','c'])assert.equal(s.enqueue(make(id)),'accepted')
 assert.equal(s.enqueue(make('d')),'busy')
 assert.equal(s.usedBytes,96)
 advance(1001);s.run(now(),120,'normal')
 assert.equal(s.depth,0)
 assert.equal(s.enqueue(make('x','Cold',{deadline:3000,bytes:97})),'busy')
 const port={reserve:()=>7,release:id=>log.push(id)}
 assert(s.wake(port,view,()=>{}))
 assert(!s.wake(port,view,()=>{}))
 view.close();assert.equal(log.at(-1),7)
})
const cmd=(opId,base,extra={})=>({opId,base,doc:'d',actor:'me',type:'add',payload:opId,undoGroup:'u',causation:'root',hops:0,generation:1,bytes:50,deadline:500,...extra})
const ack=(opId,revision,ok=true)=>({opId,revision,doc:'d',generation:1,durability:'disk',ok})
function system(overrides={}){
 const {root,ws,view}=tree(),draws=[],facts=[]
 const bus=new Bus('d',ws,1,0,{...defaults,...overrides},()=>0,c=>draws.push(c.payload))
 bus.observe(view,f=>facts.push(f.kind+'/'+f.opId))
 return {root,ws,view,bus,draws,facts}
}
for(const success of [true,false])test('B ACK then delayed A '+success,()=>{
 const {bus,draws,facts,root}=system()
 assert.equal(bus.dispatch(cmd('A',0)),'projected')
 assert.equal(bus.dispatch(cmd('B',1)),'projected')
 assert.equal(bus.dispatch(cmd('A',0)),'duplicate')
 assert.equal(bus.projected,2)
 assert(bus.acknowledge(ack('B',2)))
 assert(!bus.acknowledge(ack('B',2)))
 assert.equal(bus.durable,0)
 assert(!bus.saved)
 assert.equal(bus.acknowledge(ack('A',1,success)),success)
 assert.equal(bus.saved,success)
 assert.equal(bus.durable,success?2:0)
 assert.equal(bus.conflict,!success)
 if(!success)assert.equal(bus.dispatch(cmd('C',2)),'halt')
 assert.deepEqual(draws,['A','B'])
 assert.deepEqual(facts.slice(2),success?['durable/A','durable/B']:['conflict/A'])
 root.close()
})
test('listener commands enter next tick and causation terminates at hop ceiling',()=>{
 const {view,bus,draws}=system({'runtime.limits.maxEventHops':2})
 const replies=[]
 bus.observe(view,f=>{if(f.kind==='projected')replies.push(bus.dispatch(cmd('c'+f.hops,f.revision,{hops:f.hops})))})
 bus.dispatch(cmd('start',0));assert.deepEqual(draws,['start'])
 bus.tick();bus.tick()
 assert.deepEqual(draws,['start','c1'])
 assert.deepEqual(replies,['queued','hop-limit'])
 view.close();assert(bus.acknowledge(ack('start',1)))
 assert(!bus.saved)
 assert(bus.acknowledge(ack('c1',2)));assert(bus.saved)
})
test('subscriber cannot evade the hop budget by resetting causation',()=>{
 const {bus,view}=system()
 const rejected=[]
 bus.observe(view,()=>rejected.push(bus.dispatch(cmd('B',1))))
 bus.dispatch(cmd('A',0))
 assert.deepEqual(rejected,['hop-limit'])
 assert.equal(bus.projected,1)
})
test('bus bounds, stale generations, uncommitted receipts',()=>{
 const {bus}=system({'runtime.limits.maxQueueBytes':100,'runtime.limits.maxQueueDepth':2})
 assert.equal(bus.dispatch(cmd('X',0,{generation:0})),'halt')
 assert.equal(bus.dispatch(cmd('X',1)),'conflict')
 bus.dispatch(cmd('X',0));bus.dispatch(cmd('Y',1))
 assert.equal(bus.dispatch(cmd('Z',2)),'busy')
 assert(!bus.acknowledge({...ack('X',1),durability:'none'}))
 assert(bus.conflict&&!bus.saved)
})
const caps={pen:true,barrel:true,backend:'worker-2d',leaseLimit:4,ipcBytes:65536,headerBytes:80,workers:4}
const config=pen=>new ConfigResolver(()=>0).resolve({platform:'android',performance:'balanced',capabilities:{...caps,pen},layers:[]},17)
const touch=(id,time=0,x=0)=>({device:'touch',id,time,x,y:0})
const pen={...touch(7),device:'pen'}
const setup=()=>{const out=[];return {g:new Gesture((action,token,state)=>out.push([action,token,state])),out,acts:()=>out.map(a=>a[0])}}
test('pen only blocks touch lasso, pen outranks palm and duplicate up',()=>{
 const {g,acts}=setup(),c=config(true)
 g.down(touch(1),'select',c)
 assert.equal(g.state,'Navigating')
 g.move(touch(1,15,200))
 g.down(pen,'pen',c)
 assert.equal(g.epoch,17)
 g.down({...touch(3),palm:true},'eraser',c)
 g.up(touch(3));assert.equal(g.state,'Inking')
 g.up(pen);g.up(pen);g.cancel()
 assert.equal(g.state,'PendingWrite')
 assert.deepEqual(acts(),['navigate','discard-draft','cancel','commit'])
 g.down(pen,'eraser',c);assert.equal(g.state,'Erasing')
 g.cancel(9);g.cancel(7);g.cancel(7);assert.equal(g.state,'Idle')
})
test('preview generation, predicted tail, revert, exactly one terminal',()=>{
 const {g,acts}=setup(),c=config(true)
 g.down(pen,'pen',c);g.move(pen,true)
 const t=g.generation
 g.hold(550,t,true)
 assert.equal(g.state,'ShapePreview')
 g.move({...pen,time:600,x:100})
 g.hold(1200,t,true);assert.equal(g.state,'Inking')
 g.up(pen);g.cancel();g.finishWrite()
 assert.deepEqual(acts(),['predicted','discard-draft','preview','restore','real','commit'])
})
test('tap, pinch, modal outside compatibility click and editor focus isolation',()=>{
 const {g,acts}=setup(),c=config(false)
 g.down(touch(1),'pen',c);assert.equal(g.state,'PendingTouch')
 g.down(touch(2,40),'pen',c);g.up(touch(1,90));g.up(touch(2,100))
 g.down(touch(1),'pen',c);g.down(touch(2),'pen',c);g.move(touch(2,30,20));g.up(touch(1,60))
 g.down(pen,'pen',c,'modal');g.up(pen)
 assert(g.compatibilityClick());assert(!g.compatibilityClick())
 g.down(pen,'pen',c,'editor')
 assert.deepEqual(acts(),['discard-draft','undo','discard-draft','pinch','end','dismiss','consume'])
})
test('point, drag, pen hold and right click choose only one selection action',()=>{
 const {g,acts}=setup(),c=config(true)
 g.down(pen,'select',c);g.up(pen)
 g.down(pen,'select',c);g.move({...pen,x:25});g.up(pen)
 g.down(pen,'select',c);g.hold(500,g.generation,false);g.up(pen)
 g.down({...pen,device:'mouse',secondary:true},'select',c);g.up(pen)
 assert.deepEqual(acts(),['select','drag','context','context'])
})
test('scheduler tick path never requests unmanaged timers or storage',()=>{
 const raw=['setTimeout','setInterval','requestAnimationFrame','requestIdleCallback','localStorage']
 const before=raw.map(k=>Object.getOwnPropertyDescriptor(globalThis,k))
 try{
  for(const k of raw)Object.defineProperty(globalThis,k,{configurable:true,get(){throw Error('unexpected '+k)}})
  const {s,make,now}=schedule();s.enqueue(make('a'));s.run(now(),120,'normal')
  const {bus}=system();bus.dispatch(cmd('A',0));bus.acknowledge(ack('A',1))
 }finally{raw.forEach((k,i)=>before[i]?Object.defineProperty(globalThis,k,before[i]):delete globalThis[k])}
})
