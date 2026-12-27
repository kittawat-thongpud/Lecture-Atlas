import {test} from 'node:test'
import assert from 'node:assert/strict'
import {defaults as v} from '../dist/L1/generated/registry.js'
import {Ledger,decodePlan} from '../dist/L3/ledger.js'
import {TileAtlas,plan,dirty} from '../dist/L3/tiles.js'
import {layers,FrameRing,MediaTimeline,DecoderWorker} from '../dist/L3/media.js'
const now=()=>0
const stamp={doc:'doc',page:'p',layer:'main',scale:1,dpr:1,content:1,theme:1}
const bounds={left:0,top:0,right:512,bottom:256}
const tiles=plan(stamp,bounds,v,now)
const bytes=256*256*4
function bitmap(){return {closed:false,close(){assert.equal(this.closed,false);this.closed=true}}}
test('overlap peak and ownership transfer, reject stale release',()=>{
 const events=[],l=new Ledger(v,now,e=>events.push(e))
 const s=l.reserve('a',1,1024,'source','asset',2)
 const dec=l.reserve('a',1,1024,'decodedCPU','worker',2)
 const t=l.move(dec,'transfer','port',3)
 assert.throws(()=>l.release(dec))
 assert.throws(()=>l.move(t,'staging','owner',2))
 assert.equal(l.cpu,0);assert.equal(l.total,2048)
 const stage=l.move(t,'staging','display',3),gpu=l.reserve('a',1,1024,'gpu','display',3)
 assert.equal(l.peak,3072)
 assert.deepEqual(events.map(e=>e.stage),['source','decodedCPU','transfer','staging','gpu'])
 for(const a of [s,stage,gpu])l.release(a)
 assert.equal(l.total,0)
})
test('48 MiB source reduced before decode, aggregate guard and early rejection',()=>{
 const l=new Ledger(v,now)
 const p=decodePlan(4096,3072,v['render.media.maxDecodedBytes'],v)
 assert.equal(p.reduced,true)
 assert.equal(p.bytes,12*1024*1024)
 assert.throws(()=>l.reserve('large',1,48*1024*1024,'decodedCPU','decoder',1))
 assert.throws(()=>decodePlan(10000,10000,32*1024*1024,v))
 assert.throws(()=>decodePlan(40,30,3,v))
 l.reserve('a',1,p.bytes,'decodedCPU','cpu',1)
 l.reserve('b',1,p.bytes,'decodedCPU','cpu',1)
 assert.throws(()=>l.reserve('c',1,p.bytes,'decodedCPU','cpu',1))
})
test('keep complete visible set until valid replacement, ignore stale generation and recover from loss',()=>{
 const l=new Ledger(v,now),atlas=new TileAtlas(l,now)
 function send(t,e){
  const b=bitmap()
  atlas.accept(e,t,b,l.reserve(t.stamp,e,bytes,'transfer','port',e))
  return b
 }
 const e=atlas.begin(tiles,true),old=tiles.map(t=>send(t,e))
 assert.equal(atlas.visible,0)
 assert.ok(atlas.publish(b=>assert.equal(b.length,2)))
 const fresh=plan({...stamp,content:2},bounds,v,now)
 const next=atlas.contextLost(fresh)
 assert.ok(send(tiles[0],e).closed)
 send(fresh[1],next)
 assert.equal(atlas.publish(()=>assert.fail()),false)
 assert.equal(atlas.peek(tiles[0].key),old[0])
 send(fresh[0],next)
 assert.equal(l.peak,bytes*8)
 assert.ok(old.every(b=>!b.closed))
 atlas.publish(()=>{})
 assert.ok(old.every(b=>b.closed))
 assert.equal(l.total,bytes*4)
 atlas.close();assert.equal(l.total,0)
})
test('insufficient double buffer capacity keeps front',()=>{
 const l=new Ledger({...v,'runtime.limits.maxCacheBytes':bytes*3},now)
 const atlas=new TileAtlas(l,now),t=tiles[0]
 const send=b=>{
  const e=atlas.begin([t],true)
  atlas.accept(e,t,b,l.reserve(t.stamp,e,bytes,'transfer','port',e))
 }
 const first=bitmap(),second=bitmap()
 send(first);atlas.publish(()=>{})
 assert.throws(()=>send(second))
 assert.ok(second.closed&&!first.closed)
 assert.equal(atlas.visible,1)
 atlas.close();assert.equal(l.count,0)
})
test('tile plan DPR clamp, margin on old union new, stamp and area bounds',()=>{
 assert.equal(plan({...stamp,dpr:7},bounds,v,now).length,18)
 assert.throws(()=>plan(stamp,bounds,{...v,'render.pipeline.tileSizePx':250},now))
 const rect=dirty({left:8,top:7,right:40,bottom:30},{left:40,right:240,top:4,bottom:20},v)
 assert.deepEqual(rect,{left:5,top:1,right:243,bottom:33})
 assert.equal(plan(stamp,bounds,v,now,rect).length,1)
})
test('policy samples drive only media, no hard pause for pen down or lone 8.7 ms callback',()=>{
 let frames=0
 const media=new MediaTimeline(v,120,1,()=>frames++)
 const sample={now:0,durationMs:8.7,down:true,active:true,frameSource:'callbackProxy',
  outstanding:true,mainCpuMs:1,proxyMs:1,gpuMs:null,callbackIntervalMs:8.7,
  presentIntervalMs:null,missedSlots:null,onTimeUnfinished:false,activeLeaseCount:4,nativeFps:30}
 const normal=media.tick(sample)
 assert.equal(normal.fps,30);assert.equal(normal.paused,false);assert.equal(frames,1)
 media.tick({...sample,now:40,mainCpuMs:6})
 const soft=media.tick({...sample,now:80,mainCpuMs:6})
 assert.equal(soft.policyState,'soft')
 assert.equal(soft.fps,15)
 const count=frames
 const hard=media.tick({...sample,now:150,onTimeUnfinished:true})
 assert.equal(hard.policyState,'hard');assert.equal(hard.fps,0)
 assert.equal(frames,count)
 for(let i=0;i<10;i++)media.tick({...sample,now:160+10*i,down:false})
 assert.equal(frames,count)
 assert.equal(media.tick({...sample,now:400,down:false}).fps,30)
 assert.equal(frames,count+1)
})
test('four media plus five static runs, invisible and excess assets never receive leases',()=>{
 const assets=Array.from({length:7},(_,z)=>({id:'media'+z,z,visible:z!==0,leased:true}))
 const a=layers(assets,v,now)
 assert.equal(a.planes.length,4);assert.equal(a.staticRuns,5);assert.equal(a.posters.length,2)
 assert.equal(layers(assets,{...v,'render.pipeline.maxStaticInkRuns':3},now).leases,2)
})
test('streaming sequential ring holds at most three slots and cancels pending frame',()=>{
 const l=new Ledger(v,now)
 const a=new FrameRing(l,v,'gif',320*240*4,60)
 for(let i=0;i<121;i++){
  const t=a.request(i*40)
  assert.equal(t.frameIndex,i%60);assert.equal(a.request(i*40),undefined)
  assert.ok(a.size<=3)
  assert.ok(a.ready(t.fence,i*40,33000,()=>{}))
  assert.ok(!a.request(i*40+2))
 }
 const last=a.request(6000)
 a.close()
 assert.equal(a.ready(last.fence,6000,33000,()=>assert.fail()),false)
 assert.equal(l.total,0)
})
test('worker decoder drops a late completion after lease release and disallows concurrent frame',async()=>{
 let done,closed=0
 const worker=new DecoderWorker(v,()=>({tracks:{ready:Promise.resolve(),selectedTrack:{frameCount:60}},
  decode:()=>new Promise(r=>{done=r}),close:()=>closed++}),now)
 assert.equal(await worker.open('g',{}),60)
 const pending=worker.decode('g',0,()=>assert.fail())
 await assert.rejects(worker.decode('g',1,()=>{}))
 worker.dispose()
 done({complete:true,image:{close:()=>closed++}})
 await pending
 assert.equal(closed,2)
})
