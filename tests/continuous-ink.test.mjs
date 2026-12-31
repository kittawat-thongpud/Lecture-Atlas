import test from 'node:test'
import assert from 'node:assert/strict'
import {defaults as v} from '../dist/L1/generated/registry.js'
import {InkPool,LiveInk,inkStyle} from '../dist/L3/ink.js'
import {serve} from '../dist/L3/service.js'
import {EditOrder} from '../dist/L5/history.js'
import {PageWindow} from '../dist/L5/desk/page-window.js'
import {Application} from '../dist/L5/application.js'

const now=()=>0
function stub(t){
 const workers=[]
 class Worker {
  terminated=false
  constructor(url){
   this.url=url
   workers.push(this)
   if(url==='/worker.mjs'){
    const port={postMessage:data=>this.onmessage?.({data})}
    serve(port,now,()=>assert.fail('no tile requested'),()=>assert.fail('no decoder requested'))
    this.receive=port.onmessage
   }
  }
  postMessage(data){
   if(!this.hold)this.receive?.({data})
  }
  terminate(){this.terminated=true}
 }
 const old=globalThis.Worker
 globalThis.Worker=Worker
 t.after(()=>{if(old)globalThis.Worker=old;else delete globalThis.Worker})
 return {app:new Application(v,now,{}),workers}
}
test('a continuous page turn reuses the transport but drops the old scene and undo history',async t=>{
 const {app,workers}=stub(t)
 let view=app.view()
 const start={kind:'start',values:v},ink=app.render(v,view.scope)
 await ink.send(start)
 await assert.rejects(ink.send(start),/already started/)
 const live=new LiveInk(new InkPool(v['runtime.limits.maxCacheBytes']),v,{min:0,max:1},now)
 live.real({x:5,y:7,pressure:1,tiltX:0,tiltY:0,time:0})
 await ink.send({kind:'append',stroke:live.finish('ink-0',0,inkStyle(v,'ball','black',0))})
 assert.equal((await ink.send({kind:'stats'})).count,1)
 await app.pageTurn(async()=>{
  view.close()
  await assert.rejects(ink.send({kind:'stats'}),/backpressure/)
  view=app.view()
  const next=app.render(v,view.scope)
  await next.send(start)
  assert.equal((await next.send({kind:'stats'})).count,0)
  assert.equal((await next.send({kind:'undo'})).affected,0)
 })
 assert.equal(workers.length,1)
 assert.equal(workers[0].terminated,false)
 view.close()
 assert.equal(workers[0].terminated,true)
 assert.equal(app.workers.count('render'),0)
})
test('failed mount drains parked workers and rejects in-flight requests instead of handing them off',async t=>{
 const {app,workers}=stub(t),view=app.view()
 const ink=app.render(v,view.scope)
 app.render(v,view.scope)
 const storage=app.storage(v)
 workers[0].hold=true
 const rejected=assert.rejects(ink.send({kind:'stats'}),/View closed/)
 await assert.rejects(app.pageTurn(async()=>{
  view.close();storage.stop()
  assert.deepEqual(workers.map(w=>w.terminated),[true,false,true])
  throw Error('mount failed')
 }),/mount failed/)
 await rejected
 assert(workers.every(w=>w.terminated))
 assert.equal(app.workers.count('render')+app.workers.count('storage'),0)
})

test('parked scene is single use and keeps z-order and undo without a live view',async t=>{
 const {app,workers}=stub(t),view=app.view()
 const client=app.render(v,view.scope)
 const start={kind:'start',values:v}
 await client.send(start)
 const live=new LiveInk(new InkPool(v['runtime.limits.maxCacheBytes']),v,{min:0,max:1},now)
 live.real({x:5,y:7,pressure:1,tiltX:0,tiltY:0,time:0})
 await client.send({kind:'append',stroke:live.finish('ink-3',3,inkStyle(v,'ball','black',0))})
 assert.equal((await client.send({kind:'park',ticket:'A'})).parked,true)
 await app.pageTurn(async()=>view.close(),true)
 assert.equal(app.workers.count('render'),0)
 assert.equal(workers[0].terminated,false)
 const next=app.view()
 const resumed=app.render(v,next.scope)
 assert.deepEqual(await resumed.send({...start,resume:'A'}),{resumed:true,serial:4})
 assert.equal((await resumed.send({kind:'undo'})).affected,1)
 assert.equal((await resumed.send({kind:'redo'})).affected,1)
 await resumed.send({...start,restart:true,resume:'A'})
 assert.equal((await resumed.send({kind:'stats'})).count,0)
 await app.pageTurn(async()=>next.close(),true)
 app.discardIdle()
 assert.equal(workers[0].terminated,true)
})

test('parking honours byte and neighbour limits and evicts oldest first',async t=>{
 const {app}=stub(t),view=app.view(),client=app.render(v,view.scope)
 const start={kind:'start',restart:true,values:{...v,'documents.pdf.nearbyPages':1}}
 for(const ticket of ['A','B','C']){
  await client.send(start)
  assert.equal((await client.send({kind:'park',ticket})).parked,true)
 }
 assert(!(await client.send({...start,resume:'A'})).resumed)
 assert((await client.send({...start,resume:'B'})).resumed)
 await client.send({...start,values:{...v,'documents.pdf.nearbyPages':0}})
 assert.equal((await client.send({kind:'park',ticket:'D'})).parked,false)
 await client.send({...start,values:{...v,'runtime.limits.maxHistoryBytes':128}})
 const live=new LiveInk(new InkPool(v['runtime.limits.maxCacheBytes']),v,{min:0,max:1},now)
 live.real({x:1,y:2,pressure:1,tiltX:0,tiltY:0,time:0})
 await client.send({kind:'append',stroke:live.finish('ink-0',0,inkStyle(v,'ball','black',0))})
 assert.equal((await client.send({kind:'park',ticket:'E'})).parked,false)
 view.close()
})

test('detached undo retains durable steps without invoking callbacks of the closed page',()=>{
 const source=new EditOrder(10),steps=[]
 source.note('ink')
 source.object(()=>assert.fail('stale callback'),false)
 source.note('ink')
 source.object(()=>assert.fail('stale paired callback'),true)
 const copy=source.detached(now)
 for(const kind of ['undo','undo','undo','redo','redo'])copy.step(kind,e=>steps.push(e))
 assert.deepEqual(steps,['ink','ink','ink','ink'])
})

test('poster jobs coalesce during navigation and never spend another page’s CPU budget waiting for a GPU readback',async t=>{
 const timers=new Set(),writes=[],encodes=[]
 let time=0
 t.mock.method(performance,'now',()=>time)
 t.mock.method(globalThis,'setTimeout',fn=>{timers.add(fn);return fn})
 t.mock.method(globalThis,'clearTimeout',fn=>timers.delete(fn))
 const cache=new PageWindow({async save(files){writes.push([...files])}},()=>assert.fail(),assert.fail)
 const first={id:'first'},second={id:'second'}
 const snapshot=id=>({width:200,height:100,toBlob(done){
  encodes.push(id)
  time+=v['runtime.limits.hostTimeoutMs']*3
  done(id)
 }})
 cache.interaction(true)
 cache.defer(first,1,snapshot('outdated'))
 assert.equal(timers.size,0)
 cache.interaction(false)
 assert.equal(timers.size,1)
 cache.interaction(true)
 cache.defer(first,2,snapshot('latest'))
 cache.defer(second,1,snapshot('other'))
 await cache.barrier(true)
 assert.equal(timers.size,0)
 assert.deepEqual(encodes,[])
 cache.interaction(false)
 assert.equal(timers.size,1)
 await cache.barrier(false)
 assert.equal(timers.size,0)
 assert.deepEqual(encodes,['latest','other'])
 assert.deepEqual(writes,[[['preview/first','latest'],['preview/second','other']]])
})

test('animation URLs follow their media worker and late registrations are revoked on page eviction',async t=>{
 const revoked=[]
 t.mock.method(URL,'revokeObjectURL',url=>revoked.push(url))
 const cache=new PageWindow({},()=>assert.fail(),assert.fail)
 const p={},file=new Blob(['GIF89a'],{type:'image/gif'})
 let calls=0,finish
 const media={sourceOwner:{},send:async job=>{
  calls++
  assert.equal(job.blob,file)
  assert.equal(job.kind,'gif-url')
  return {url:'first'}
 }}
 assert.equal(await cache.motion(p,'gif',file,media),'first')
 assert.equal(await cache.motion(p,'gif',file,{...media}),'first')
 assert.equal(calls,1)
 const second=cache.motion(p,'gif',file,{sourceOwner:{},send:()=>new Promise(done=>{finish=done})})
 cache.releaseSlot(cache.slots.get(p))
 finish({url:'late'})
 await second
 assert.deepEqual(revoked,['first','late'])
})
