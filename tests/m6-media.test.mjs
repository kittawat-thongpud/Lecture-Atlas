import test from 'node:test'
import assert from 'node:assert/strict'
import {raster} from '../dist/L3/tiles.js'
import {Surfaces} from '../dist/L5/surfaces.js'
import {Ledger} from '../dist/L3/ledger.js'
import {defaults} from '../dist/L1/generated/registry.js'

async function fixture(unsupported=false){
 const events=[],now=()=>0
 const ledger=new Ledger(defaults,now,e=>events.push(e))
 let dispose,closed=0,drawn=0,buffers=0,removed=false
 const seen=[]
 const canvas={style:{},dataset:{},getAnimations:()=>[],remove(){removed=true},getContext(){return {
   createImageData(width,height){buffers++;return {width,height,data:new Uint8ClampedArray(width*height*4)}},
   drawImage(){drawn++},putImageData(data){seen.push(data.data[0])}
 }}}
 const parent={ownerDocument:{createElement:()=>canvas},append(){},replaceChildren(){},querySelectorAll(){return []}}
 const media={async send(job){
   if(job.kind==='open')return {count:2}
   return {frame:{displayWidth:4,displayHeight:4,duration:50000,
    async copyTo(bytes,options){
     assert.equal(options.format,'RGBA')
     if(unsupported)throw new TypeError('Unsupported')
     bytes.fill(job.frameIndex+1)
    },close(){closed++}}}
 }}
 const rect={left:0,top:0,right:4,bottom:4}
 const surfaces=new Surfaces(defaults,now,parent,{width:4,height:4},ledger,{own:f=>{dispose=f}},{},media,1,assert.fail)
 await surfaces.image({id:'clip',data:new ArrayBuffer(32),width:4,height:4,box:rect,mime:'image/gif'},true)
 const play=t=>surfaces.present(t,rect)
 return {play,counts:()=>({closed,drawn,seen}),finish(){
  dispose()
  assert.equal(ledger.total,0)
  assert.equal(buffers,1)
  assert.equal(canvas.width+canvas.height,0)
  assert.ok(removed)
  assert.equal(events.filter(e=>e.owner==='gif-rgba'&&!e.released).length,1)
  return {seen,closed,drawn}
 }}
}
const settled=()=>new Promise(ok=>setImmediate(ok))
test('reusable animated RGBA plane and a detached Board canvas have one owner',async()=>{
 for(const fallback of [false,true]){
  const q=await fixture(fallback)
  q.play(1);q.play(1)
  await settled()
  q.play(200);await settled()
  assert.deepEqual(q.finish(),{closed:2,drawn:fallback?2:0,seen:fallback?[]:[1,2]})
 }
})
test('a late frame closes without drawing after scope shutdown',async()=>{
 const q=await fixture()
 q.play(5)
 assert.deepEqual(q.finish(),{closed:0,drawn:0,seen:[]})
 await settled()
 assert.deepEqual(q.counts(),{closed:1,drawn:0,seen:[]})
})
test('serial worker scratch has no retained pixels, failed transfers close and lost contexts are discarded',()=>{
 let made=0,lost=false,reported=0,closed=0
 const calls=[]
 const c={setTransform(...v){calls.push(v)},isContextLost:()=>lost}
 const port={make(width,height){made++;return {width,height,getContext(_,opts){assert.ok(opts.willReadFrequently);return c},
  transferToImageBitmap:()=>({close(){closed++}})}},lost(){reported++},output(_,epoch,b){if(epoch===3)throw Error('rejected');b.close()}}
 const tile={size:128,x:1,y:2,ratio:2}
 raster(port,tile,1,()=>{})
 assert.equal(port.scratch.width,0)
 raster(port,{...tile,size:256},2,()=>{})
 assert.equal(made,1)
 assert.deepEqual(calls[1],[2,0,0,2,-256,-512])
 assert.throws(()=>raster(port,tile,3,()=>{}),/rejected/)
 assert.equal(port.scratch.height,0);assert.equal(closed,3)
 lost=true;raster(port,tile,4,()=>{})
 assert.equal(reported,1);assert.equal(port.scratch,undefined)
})
