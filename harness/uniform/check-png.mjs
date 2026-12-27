// Byte-level oracle for the worker path. Node has no ImageData DOM constructor.
import {preview} from '../../dist/L3/png.js'
import {defaults} from '../../dist/L1/generated/registry.js'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
globalThis.ImageData=class {constructor(data,width,height){this.data=data;this.width=width;this.height=height}}
const hashes={}
for(let i=0;i<4;i++){
 const name='image'+i+'.png'
 const bytes=fs.readFileSync(path.join(process.env.ATLAS_FIXTURES,name))
 const src={data:Uint8Array.from(bytes).buffer,width:4096,height:3072,targetW:512,targetH:384}
 const img=await preview(src,defaults,()=>performance.now())
 assert.equal(img.data.byteLength,512*384*4)
 hashes[name]=createHash('sha256').update(img.data).digest('hex')
 await assert.rejects(preview({...src,data:src.data.slice(0,-32)},defaults,()=>performance.now()))
 await assert.rejects(preview({...src,targetW:4096,targetH:3072},defaults,()=>performance.now()))
}
console.log(JSON.stringify(hashes))
