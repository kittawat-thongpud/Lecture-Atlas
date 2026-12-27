import {limits} from '../L1/generated/extensions.js'
import {PNG_MAGIC,PNG_MAGIC_END,PNG_SIZE_OFFSET,U32,ZERO,ONE,RGBA} from '../L1/generated/registry.js'
import {type Clock,validationSlice,visit} from '../L1/bounds.js'
import {counter,exact,key} from '../L1/protocol.js'
import {requireData} from '../L1/data.js'
import type {Invocation} from './gateway.js'

export function checkImage(bytes:Uint8Array){
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  requireData(v.byteLength>=PNG_SIZE_OFFSET+U32+U32&&v.getUint32(ZERO)===PNG_MAGIC&&v.getUint32(U32)===PNG_MAGIC_END)
  const width=v.getUint32(PNG_SIZE_OFFSET),height=v.getUint32(PNG_SIZE_OFFSET+U32)
  if(!width||!height||width*height>limits.maxStickerPixels||width*height*RGBA>limits.maxMemoryBytes||
      bytes.byteLength>limits.maxAssetTransferBytes)throw Error('QUOTA_EXCEEDED')
}
interface Picker {
  issue:()=>string
  chosen:()=>Promise<Uint8Array>
  normalize:(data:Uint8Array)=>Promise<Uint8Array>
  publish:(id:string,bytes:Uint8Array,r:Invocation)=>Promise<void>
}
type Stage={data:Uint8Array;offset:number;end:number}
export class Stickers {
  private views=new Set<string>()
  private staging=new Map<string,Stage>()
  constructor(private readonly picker:Picker,private readonly now:Clock,private readonly crypto:SubtleCrypto){}
  close(){this.views.clear();this.staging.clear()}
  async request(r:Invocation){
    const {body:x,op}=r
    const fields=(...names:string[])=>exact(x,names,this.now)
    r.check()
    if(op==='pick'||op==='begin'){
      if(x.collectionGrant!=='selected')throw Error('CAP_DENIED')
      if(this.views.size+this.staging.size>=limits.maxConcurrentCalls)throw Error('QUOTA_EXCEEDED')
      const handle=this.picker.issue()
      if(op==='pick'){
        fields('collectionGrant');this.views.add(handle);return {asset:handle}
      }
      fields('collectionGrant','size','mime');counter(x.size)
      if(x.size>limits.maxAssetTransferBytes||!x.size)throw Error('QUOTA_EXCEEDED')
      requireData(x.mime==='image/png')
      this.staging.set(handle,{data:new Uint8Array(x.size),offset:ZERO,end:this.now()+limits.maxStagingMs})
      return {upload:handle}
    }
    if(op==='render'){
      fields('handle');key(x.handle)
      if(!this.views.delete(x.handle))throw Error('CAP_DENIED')
      const bytes=await this.picker.chosen()
      checkImage(bytes)
      const raster=await this.picker.normalize(bytes)
      r.check();checkImage(raster)
      if(raster.length>limits.maxFieldBytes)throw Error('QUOTA_EXCEEDED')
      const png=btoa(String.fromCharCode(...raster))
      if(png.length>limits.maxFieldBytes)throw Error('QUOTA_EXCEEDED')
      return {png}
    }
    key(x.upload)
    const s=this.staging.get(x.upload)
    if(!s||s.end<=this.now()){this.staging.delete(x.upload);throw Error('STALE_EPOCH')}
    if(op==='chunk'){
      fields('upload','offset','bytes')
      requireData(s.offset===x.offset&&typeof x.bytes==='string')
      const raw=atob(x.bytes)
      requireData(raw.length>ZERO&&s.offset+raw.length<=s.data.length)
      visit(Array.from(raw),validationSlice(this.now),c=>{s.data[s.offset++]=c.charCodeAt(ZERO)})
      return s.offset
    }
    fields('upload','hash')
    this.staging.delete(x.upload)
    requireData(op==='commit'&&s.offset===s.data.length)
    checkImage(s.data)
    const hash=await this.crypto.digest('SHA-256',s.data.slice())
    requireData(x.hash===btoa(String.fromCharCode(...new Uint8Array(hash))))
    const raster=await this.picker.normalize(s.data)
    r.check();checkImage(raster)
    const asset=this.picker.issue()
    await this.picker.publish(asset,raster,r)
    return {asset}
  }
}
