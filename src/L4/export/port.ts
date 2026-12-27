import type {BytePort} from '../../L2/document.js'
import {type Values,HEADER_BYTES,ZERO} from '../../L1/generated/registry.js'
import {type Clock,Bound} from '../../L1/bounds.js'
export async function transmit(file:Blob,print:boolean,port:BytePort,v:Values,now:Clock,signal:AbortSignal){
  const size=v['runtime.limits.maxIpcBytes']-HEADER_BYTES,n=Math.ceil(file.size/size)
  const cap=v['runtime.limits.maxCursorsPerJob'],g=new Bound(cap,now()+v['runtime.limits.hostTimeoutMs'],now)
  if(signal.aborted||size<=ZERO||n>cap)throw Error('Export refused')
  let i:number=ZERO
  try{
    await port.begin(file.type,file.size,print)
    for(;i<n&&g.take();i++){
      if(signal.aborted)throw Error('Export cancelled')
      await port.append(i,new Uint8Array(await file.slice(i*size,i*size+size).arrayBuffer()))
    }
    if(signal.aborted||i!==n)throw Error('Incomplete export')
    await port.finish()
  }catch(e){await port.abort();throw e}
}
