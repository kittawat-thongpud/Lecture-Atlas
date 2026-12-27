import {test} from 'node:test'
import assert from 'node:assert/strict'
import {deflateSync,crc32} from 'node:zlib'
import {preview} from '../dist/L3/png.js'
import {defaults,PNG_FILTER_BLOCK} from '../dist/L1/generated/registry.js'

function chunk(name,data){
  const block=Buffer.alloc(data.length+12)
  block.writeUInt32BE(data.length)
  block.write(name,4)
  data.copy(block,8)
  block.writeUInt32BE(crc32(block.subarray(4,-4)),block.length-4)
  return block
}
function sample(width,bpp,mode){
  // Two different RGB or RGBA rows. Left, above and upper-left are independently varied.
  const ihdr=Buffer.alloc(13)
  ihdr.writeUInt32BE(width);ihdr.writeUInt32BE(2,4)
  ihdr[8]=8;ihdr[9]=bpp===3?2:6
  const first=Buffer.from(Array.from({length:width*bpp},(_,i)=>(i*83+75)&255))
  const second=first.map((v,i)=>(v+i*9+220)&255)
  const diff=second.map((v,i)=>{
    const a=second[i-bpp]??0,b=first[i],c=first[i-bpp]??0
    const p=a+b-c,errors=[a,b,c].map(x=>Math.abs(p-x))
    return v-[0,a,b,(a+b)>>1,[a,b,c][errors.indexOf(Math.min(...errors))]][mode]
  })
  const data=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',ihdr),
    chunk('IDAT',deflateSync(Buffer.concat([Buffer.of(0),first,Buffer.of(mode),diff]))),chunk('IEND',Buffer.alloc(0))])
  const expected=[]
  for(const row of [first,second])for(let i=0;i<row.length;i+=bpp)expected.push(row[i],row[i+1],row[i+2],bpp===3?255:row[i+3])
  return {src:{width,targetW:width,targetH:2,height:2,data:Uint8Array.from(data).buffer},expected}
}
test('streaming PNG full blocks, partial final groups and filter dependencies',async t=>{
  const saved=globalThis.ImageData
  globalThis.ImageData=class {constructor(data){this.data=data}}
  t.after(()=>{if(saved)globalThis.ImageData=saved;else delete globalThis.ImageData})
  for(const width of [1,PNG_FILTER_BLOCK-1,PNG_FILTER_BLOCK,PNG_FILTER_BLOCK+1,20,65]){
    for(const bpp of [3,4])for(const mode of [0,1,2,3,4]){
      const {src,expected}=sample(width,bpp,mode)
      const image=await preview(src,defaults,()=>performance.now())
      assert.deepEqual(Array.from(image.data),expected)
    }
  }
})
test('expired PNG worker cannot reset the absolute deadline on a later row',async()=>{
  const {src}=sample(100,4,2)
  let ticks=0
  await assert.rejects(preview(src,defaults,()=>++ticks<115?0:defaults['runtime.limits.hostTimeoutMs']),/PNG (filter budget|row limit|slice|budget)/)
})
