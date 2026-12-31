import {release} from '../../L0/generated/release.js'
import {defaults as cfg,HALF,ZERO,ONE} from '../../L1/generated/registry.js'
import {Bound} from '../../L1/bounds.js'
import {Workspace,demand} from '../../L1/storage/db.js'
import {wakeDeadline} from '../../L1/scheduler.js'
import {clock,add,uuid,type Shelf} from '../../L4/library/catalog.js'
import type {native} from '../native.js'
import {archive,restore} from './archive.js'
import {url} from './output.js'

type Device=ReturnType<typeof native>
type Chunk={id:string;offset:number;content:string;last:boolean}
const block=()=>Math.floor(cfg['runtime.limits.maxIpcBytes']*HALF)


// One outstanding chunk. The snapshot is read and encoded away from the input thread.
export async function checkpointWorker(port:{postMessage:(value:unknown)=>void;onmessage:unknown}){
 try{
  const db=await Workspace.open(indexedDB,'local',cfg,clock,crypto.subtle)
  const file=await archive({db}).finally(()=>db.close())
  const id=uuid(),size=block(),count=Math.ceil(file.size/size)
  const g=new Bound(cfg['runtime.limits.maxIterations'],clock()+cfg['workers.ai.ink2TexTimeoutMs'],clock)
  let i:number=ZERO
  for(;i<count&&g.take();i++){
   const offset=i*size
   const data=await url(file.slice(offset,offset+size))
   const ack=new Promise<void>(ok=>{port.onmessage=()=>ok()})
   port.postMessage({id,offset,content:data.split(',')[ONE],last:offset+size>=file.size})
   await ack
  }
  demand(i===count,'Recovery snapshot budget exceeded')
 }catch(e){port.postMessage({error:String(e)})}
}
async function recoverPrivate(lib:Shelf,device:Device){
 const size=Number(await device.recovery({action:'size'}))
 if(!size)return false
 demand(size<=cfg['storage.import.maxArchiveBytes'],'Recovery file is too large')
 const chunks:Blob[]=[],count=Math.ceil(size/block())
 const g=new Bound(cfg['runtime.limits.maxIterations'],clock()+cfg['workers.ai.ink2TexTimeoutMs'],clock)
 let i:number=ZERO
 for(;i<count&&g.take();i++){
  const offset=i*block()
  const data=await device.recovery({action:'read',offset,size:Math.min(block(),size-offset)})
  add(chunks,await (await fetch('data:application/octet-stream;base64,'+data)).blob())
 }
 demand(i===count,'Recovery file limit')
 await restore(lib,new Blob(chunks))
 return true
}
export async function protect(lib:Shelf,device:Device,tell:(s:string)=>void){
 if(location.hostname!==release.identity.origin||!/Android/.test(navigator.userAgent))return false
 if(lib.s.version===ONE&&!lib.s.docs.length&&await recoverPrivate(lib,device)){
  location.reload()
  return true
 }
 // A recovery archive touches every table and media file. Yield the optional
 // copy to page changes and real input. The durable WAL stays independent.
 let dirty=false,interacting=false
 let stop:(()=>void)|undefined,cancel:(()=>void)|undefined
 const run=()=>{
  stop=undefined
  if(!dirty||cancel||interacting)return
  dirty=false
  const worker=new Worker('/checkpoint.mjs',{type:'module'})
  let active=true
  const deadline=wakeDeadline(cfg['workers.ai.ink2TexTimeoutMs'],()=>finish(false))
  const finish=(ok:boolean)=>{
   if(!active)return
   active=false;deadline();worker.terminate();cancel=undefined
   if(!ok)tell('Device recovery copy unavailable. Save a backup from Library.')
   if(dirty)queue()
  }
  // The native file is staged under a new id and only replaces the last
  // complete copy on the final chunk. A cancelled copy can safely restart.
  cancel=()=>{dirty=true;finish(true)}
  worker.onerror=()=>finish(false)
  worker.onmessage=async(e:MessageEvent<Chunk&{error?:string}>)=>{
   const part=e.data
   if(!active)return
   if(part.error){finish(false);return}
   try{
    await device.recovery({...part,action:'write'})
    if(!active)return
    if(part.last)finish(true)
    else worker.postMessage(true)
   }catch{finish(false)}
  }
 }
 const queue=()=>{
  stop?.();stop=undefined;dirty=true
  if(!interacting&&!cancel)stop=wakeDeadline(cfg['storage.persistence.journalMaxWaitMs'],run)
 }
 lib.saved=queue
 lib.interaction=active=>{
  interacting=active
  if(active){stop?.();stop=undefined;cancel?.()}
  else if(dirty)queue()
 }
 if(lib.s.docs.length)queue()
 return false
}
