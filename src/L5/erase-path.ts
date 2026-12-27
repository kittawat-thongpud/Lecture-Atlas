import {ONE,ZERO,STRIDE,INK_CHUNK,type Values} from '../L1/generated/registry.js'
import {Bound,type Clock} from '../L1/bounds.js'
import {demand} from '../L1/storage/db.js'
import type {Op} from '../L1/storage/wal.js'
import type {Sweep} from '../L3/geometry.js'
import type {Point} from '../L3/ink.js'
import type {StorageClient} from './storage-client.js'

// Small gestures keep the inline WAL format. A long gesture owns a chain
// of ordinary verified assets and just one publication, receipt and undo.
export function stagedSweeps(path?:Sweep[]){
  return path&&path.length>INK_CHUNK?path.length:ZERO
}
export function packSweep(path:Sweep[],start:number,length:number,now:Clock,v:Values){
  const data=new Float64Array(length*STRIDE/Float64Array.BYTES_PER_ELEMENT)
  const g=new Bound(length,now()+v['runtime.limits.hostTimeoutMs'],now)
  const end=start+length
  let cursor:number=ZERO,i=start
  for(;i<end&&g.take();i++){
    const {a,b,r}=path[i]!,prior=path[i-ONE]?.b
    demand(!prior||prior.x===a.x&&prior.y===a.y,'Disconnected eraser path')
    data[cursor++]=b.x;data[cursor++]=b.y;data[cursor++]=r
  }
  demand(i===start+length&&cursor===data.length,'Eraser chunk size')
  return data.buffer
}
export async function readSweep(op:Op,from:Point,ch:StorageClient,now:Clock){
  const v=ch.v,deadline=now()+v['runtime.limits.hostTimeoutMs']
  const refs=new Bound(v['runtime.limits.maxCursorsPerJob'],deadline,now)
  const points=new Bound(v['runtime.limits.maxIterations'],deadline,now)
  demand(op.points<=points.count&&Number.isFinite(from?.x)&&Number.isFinite(from?.y),'Invalid eraser path')
  const path:Sweep[]=[]
  let a=from,i:number=ZERO
  for(;i<op.chunks.length&&refs.take();i++){
    const ref=op.chunks[i]!
    demand(ref.offset===path.length,'Eraser chunk order')
    const data=new Float64Array(await ch.send<ArrayBuffer>({kind:'asset',ref}))
    const count=data.byteLength/STRIDE
    let cursor:number=ZERO,j:number=ZERO
    for(;j<count&&points.take();j++){
      const b={x:data[cursor++]!,y:data[cursor++]!},r=data[cursor++]!
      demand(Number.isFinite(b.x)&&Number.isFinite(b.y)&&Number.isFinite(r)&&r>ZERO,'Invalid eraser coordinates')
      path[path.length]={a,b,r};a=b
    }
    demand(cursor===data.length,'Eraser chunk deadline')
  }
  demand(i===op.chunks.length&&path.length===op.points,'Incomplete eraser path')
  return path
}
