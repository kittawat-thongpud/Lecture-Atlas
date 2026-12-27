import test from 'node:test'
import assert from 'node:assert/strict'
import {defaults as v,INK_CHUNK,STRIDE,SEGMENT_RUN} from '../dist/L1/generated/registry.js'
import {LivePlane} from '../dist/L5/live-plane.js'
import {InkPool,LiveInk,inkStyle} from '../dist/L3/ink.js'
import {replayPacket} from '../dist/L1/storage/recover.js'
const now=()=>0
function surface(width=900,height=640){
 let moves=0
 const style={set transform(v){moves++}}
 const el={style,width,height,before(){},after(){}}
 const c={lines:[],clear:[],copies:[],save(){},restore(){},resetTransform(){},setTransform(){},beginPath(){},moveTo(){},stroke(){},
  clearRect(...args){this.clear.push(args)},lineTo(x,y){this.lines.push([x,y])},drawImage(...args){this.copies.push(args)}}
 return {c,el,ratio:1,moves:()=>moves}
}
test('long brush updates only the tip and never commits predicted pixels',()=>{
 const full=surface(),small=surface(256,256),dest=surface(),plane=new LivePlane(full,small,full.el)
 const live=new LiveInk(new InkPool(v['runtime.limits.maxCacheBytes']),v,{min:0,max:1},now)
 const predictions={x:141,y:150},box={left:10,top:10,right:200,bottom:200}
 const style=inkStyle(v,'brush','#123456',1)
 const tip=v['render.inkVisuals.taperLength']
 let publications=0
 for(let i=0;i<2*INK_CHUNK;i++){
  live.real({x:20+i/3,y:96,time:i,pressure:.6,tiltX:0,tiltY:0})
  const s=live.live('a',0,style)
  if(s.count<=tip+1)continue
  const before=full.c.lines.length
  assert(plane.taper(box,s,s.count-tip,10,v,now,predictions))
  publications+=Number(before!==full.c.lines.length)
  assert(full.c.lines.length<=s.count-tip&&s.count-tip-full.c.lines.length<SEGMENT_RUN)
 }
 const published=Math.floor((live.count-tip)/SEGMENT_RUN)*SEGMENT_RUN
 assert.equal(full.c.lines.length,published)
 assert.equal(publications,1+published/SEGMENT_RUN)
 assert(!full.c.lines.some(([x])=>x===predictions.x))
 assert(small.c.lines.some(([x])=>x===predictions.x))
 assert.equal(small.moves(),1)
 assert(small.c.clear.every(([,,w,h])=>w<256&&h<256))
 assert.equal(plane.copyPrefix(dest),published)
 assert.equal(dest.c.copies[0][0],full.el)
 assert.equal(plane.copyPrefix({...dest,ratio:2}),0)
 assert(!plane.taper(box,live.live('a',0,style),live.count-tip,10,v,now,{x:800,y:100}))
 plane.begin(box,0)
 assert.equal(plane.copyPrefix(dest),0)
 plane.clear()
 assert.equal(full.el.style.opacity,'0')
 assert.equal(small.el.style.opacity,'0')
})
test('settled brush runs stay local until spill, then commit in order and clear on cancellation',()=>{
 const full=surface(),small=surface(128,128),run=surface(128,128),dest=surface()
 const plane=new LivePlane(full,small,full.el,run)
 const live=new LiveInk(new InkPool(v['runtime.limits.maxCacheBytes']),{...v,'input.stylus.smoothingAlpha':1},{min:0,max:1},now)
 const box={left:0,top:0,right:900,bottom:640},style=inkStyle(v,'brush','#123456',1)
 const tip=v['render.inkVisuals.taperLength']
 function draw(n){
  for(let i=live.count;i<n+tip;i++)live.real({x:30+i,y:96,time:i,pressure:.6,tiltX:0,tiltY:0})
  assert(plane.taper(box,live.live('a',0,style),n,10,v,now))
 }
 draw(16)
 draw(32)
 assert.equal(full.c.lines.length+full.c.copies.length,0)
 assert.equal(run.c.lines.length,32)
 assert.equal(plane.copyPrefix(dest),32)
 assert.deepEqual(dest.c.copies.map(x=>x[0]),[run.el])
 draw(96)
 assert.equal(run.moves(),1)
 assert.equal(full.c.copies.length,0)
 draw(112)
 assert.equal(full.c.copies.length,1)
 assert.equal(plane.copyPrefix(dest),112)
 assert.deepEqual(dest.c.copies.slice(1).map(x=>x[0]),[full.el,run.el])
 draw(256)
 assert(full.c.lines.length>0)
 assert.equal(run.el.style.opacity,'0')
 plane.clear()
 assert.equal(plane.copyPrefix(dest),0)
 for(const layer of [full,small,run])assert.equal(layer.el.style.opacity,'0')
})
function fixture(limit){
 const data=new Float32Array(STRIDE/4).buffer
 const db={v:{...v,'runtime.limits.maxIpcBytes':limit},now,hash:async()=> 'digest',
  transaction:async (_,f)=>f({table:()=>({get:()=>({result:data})})})}
 const ref={bytes:STRIDE,hash:'digest',slot:'asset'}
 const ops=['stroke','stroke','undo','stroke','stroke'].map((kind,i)=>({rev:i+1,
  op:{kind,doc:'doc',meta:String(i),points:1,chunks:kind==='stroke'?[{...ref}]:[]}}))
 ops[4].op.chunks.push({...ref})
 return {ops,db}
}
test('replay transfers stop before undo and multiple-chunk strokes, in revision order',async()=>{
 const {ops,db}=fixture(v['runtime.limits.maxIpcBytes'])
 const get=i=>replayPacket(db,'doc',ops,i)
 assert.deepEqual((await get(0)).strokes.map(x=>x.meta),['0','1'])
 assert.equal((await get(2)).single,ops[2])
 assert.equal((await get(3)).strokes.length,1)
 assert.equal((await get(4)).single,ops[4])
 await assert.rejects(get(5),/Replay cursor/)
 ops[1].op.chunks[0].hash='invalid'
 await assert.rejects(get(0),/Asset corruption/)
})
test('replay respects IPC budget including padded allocation and rejects skipped rows',async()=>{
 const {ops,db}=fixture(INK_CHUNK*STRIDE)
 assert.equal((await replayPacket(db,'doc',ops,0)).single,ops[0])
 db.v['runtime.limits.maxIpcBytes']=v['runtime.limits.maxIpcBytes']
 ops[1].rev=3
 await assert.rejects(replayPacket(db,'doc',ops,0),/Revision gap/)
})
