import {test} from 'node:test'
import assert from 'node:assert/strict'
import {defaults,STRIDE,INK_CHUNK} from '../dist/L1/generated/registry.js'
import {InkPool,LiveInk,inkStyle} from '../dist/L3/ink.js'
import {Scope} from '../dist/L1/scope.js'
import {Client} from '../dist/L5/transport.js'

const v={...defaults,'input.stylus.predictionEnabled':true}
const now=()=>0,pool=new InkPool(v['runtime.limits.maxCacheBytes'])
const begin=()=>new LiveInk(pool,v,{min:0,max:1},now)
const s=(x,time)=>({x,y:x*2,pressure:.75,tiltX:1,tiltY:3,time})
function sealed(){
 const ink=begin()
 ink.real(s(5,0))
 return ink.finish('first',0,inkStyle(v,'brush','#222222',1))
}
test('prediction scratch never aliases another active stroke or a sealed stroke',()=>{
 const a=begin(),b=begin(),strip=a.tail
 assert.notEqual(strip,b.tail)
 a.feed(s(1,0),[],[s(7,2)])
 b.feed(s(3,0),[],[s(9,2)])
 assert.deepEqual(a.preview(0),{x:7,y:14})
 a.cancel()
 const c=begin()
 assert.equal(c.tail,strip)
 c.feed(s(5,0),[],[s(10,2)])
 assert.deepEqual(b.preview(0),{x:9,y:18})
 assert.throws(()=>a.preview(0))
 const stroke=c.finish('c',1,inkStyle(v,'ball','black',1))
 assert.equal(c.tail,undefined)
 assert.notEqual(stroke.chunks[0].x.buffer,strip.buffer)
 b.cancel()
})
test('packed seed transfers exactly once, rejects alias and malformed input before detach, ordinary append remains readable',async()=>{
 const scope=Scope.root(v,now),received=[]
 const worker={terminate(){},postMessage(packet,transfer){
  received.push(structuredClone(packet.job,{transfer}))
  queueMicrotask(()=>worker.onmessage({data:{id:packet.id,value:{}}}))
 }}
 const c=new Client(worker,v,scope,now)
 const load=sealed(),all=Object.values(load.chunks[0])
 assert.equal(new Set(all.map(a=>a.buffer)).size,1)
 assert.equal(all[0].buffer.byteLength,STRIDE*INK_CHUNK)
 const snapshot=structuredClone(load)
 await assert.rejects(c.send({kind:'seed',batch:[load,load]}))
 const broken={...load,chunks:[{...load.chunks[0],y:load.chunks[0].x}]}
 await assert.rejects(c.send({kind:'seed',batch:[broken]}))
 assert.deepEqual(load,snapshot)
 await c.send({kind:'seed',batch:[load]})
 assert.equal(all[0].buffer.byteLength,0)
 assert.deepEqual(received[0].batch[0],snapshot)
 const retained=sealed()
 await assert.rejects(c.send({kind:'append',stroke:retained},[retained.chunks[0].x.buffer]))
 await c.send({kind:'append',stroke:retained})
 assert.deepEqual(retained,snapshot)
 assert.equal(c.depth,0)
 scope.close()
})
