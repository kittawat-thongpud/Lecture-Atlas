import test from 'node:test'
import assert from 'node:assert/strict'
import {defaults as v} from '../dist/L1/generated/registry.js'
import {InkPool,LiveInk,inkStyle} from '../dist/L3/ink.js'
import {serve} from '../dist/L3/service.js'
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
