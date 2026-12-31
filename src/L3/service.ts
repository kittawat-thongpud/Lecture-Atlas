import {yieldWorker} from '../L1/scheduler.js'
import {preview as decodePng,type Preview} from './png.js'
import {type Values,ZERO,ONE,TWO,defaults,STRIDE} from '../L1/generated/registry.js'
import {type Clock,validationSlice,visit,Bound} from '../L1/bounds.js'
import type {Shape,Transform} from './edit.js'
import {maskBytes} from './point-mask.js'
import type {Stroke} from './ink.js'
import type {Sweep} from './geometry.js'
import type {Box} from './rtree.js'
import type {Tile} from './tiles.js'
import {InkWorker,type Plane} from './renderer.js'
import {DecoderWorker,type DecoderFactory} from './media.js'
export type Job=
 | {kind:'selectionMask';ids:string[]}
 | {kind:'adjust';edit:Transform;refreshSelection?:boolean}
 | {kind:'region';box:Box}
 | {kind:'start';values:Values;restart?:boolean;resume?:string}
 | {kind:'park';ticket:string}
 // Ownership transfer of packed initial strokes. Do not retain these after send.
 | {kind:'seed';batch:Stroke[];replay?:boolean}
 | {kind:'append';stroke:Stroke}
 | {kind:'erase'|'previewErase';path:Sweep[];mode:Values['tools.eraser.mode'];legacySegments?:boolean}
 | {kind:'cancelErase'}
 | {kind:'undo'|'redo'|'stats'}
 | {kind:'tile';tile:Tile;epoch:number;plane:Plane}
 | {kind:'png';src:Preview}
 | {kind:'gif-url';blob:Blob}
 | {kind:'open';id:string;options:ImageDecoderInit}
 | {kind:'decode';id:string;frameIndex:number}
 | {kind:'close';id:string}
export interface Result {url?:string;resumed?:boolean;serial?:number;parked?:boolean;shapes?:Shape[];error?:string;bitmap?:ImageBitmap;frame?:VideoFrame;lost?:boolean;count?:number;dirty?:Box;affected?:number;renders?:number;edits?:number;inverted?:boolean}
export interface Channel {
  onmessage:((e:MessageEvent<{id:number;job:Job}>)=>void)|null
  postMessage(r:{id:number;value:Result},transfer:Transferable[]):void
}
export function serve(channel:Channel,now:Clock,make:(w:number,h:number)=>OffscreenCanvas,decoder:DecoderFactory){
  let cfg:Values=defaults
  let ink:InkWorker|undefined,media:DecoderWorker|undefined
  // Only the ink transport may hold inactive scenes. No active gesture,
  // decoder, tile bitmap or live view survives the handoff.
  const parked=new Map<string,InkWorker>()
  let bitmap:ImageBitmap|undefined,last:ReturnType<InkWorker['remove']>
  let preview:ReturnType<InkWorker['scene']['prepareErase']>|undefined
  let hidden=new Set<string>()
  let swept:number=ZERO
  async function run(job:Job):Promise<Result>{
    switch(job.kind){
      case 'park':{
        const limit=cfg['runtime.limits.maxHistoryBytes'],capacity=cfg['documents.pdf.nearbyPages']*TWO
        if(!ink||preview||!capacity||ink.scene.cacheCharge>limit)return {parked:false}
        let used=ink.scene.cacheCharge
        visit(Array.from(parked.values()),validationSlice(now),item=>{used+=item.scene.cacheCharge})
        visit(Array.from(parked),validationSlice(now),([key,item])=>{
          if(parked.size>=capacity||used>limit){parked.delete(key);used-=item.scene.cacheCharge}
        })
        parked.set(job.ticket,ink);ink=undefined
        return {parked:true}
      }
      case 'start':
        if(job.restart){
          media?.dispose()
          bitmap?.close();bitmap=undefined;last=undefined
          preview=undefined;swept=ZERO;hidden.clear()
        }else if(ink||media)throw Error('Worker already started')
        cfg=job.values
        const cached=job.resume&&parked.get(job.resume)
        if(job.resume)parked.delete(job.resume)
        ink=cached||new InkWorker(job.values,now,{make,output:(_t,_epoch,image)=>{bitmap=image},lost:()=>{bitmap=undefined}})
        media=new DecoderWorker(job.values,decoder,now)
        return cached?{resumed:true,serial:cached.scene.nextZ}:{}
      case 'gif-url':
        // The Blob is an immutable handle. Android WebView can block the
        // calling thread on IPC when registering it with the browser.
        if(!(job.blob instanceof Blob)||job.blob.type!=='image/gif')throw Error('Expected a GIF')
        return {url:URL.createObjectURL(job.blob)}
      case 'png':{
        const image=await decodePng(job.src,cfg,now)
        return {bitmap:await createImageBitmap(image)}
      }
      case 'open':return {count:await media!.open(job.id,job.options)}
      case 'decode':{
        const result:Result={}
        await media!.decode(job.id,job.frameIndex,frame=>{result.frame=frame})
        return result
      }
      case 'close':media!.close(job.id);return {}
      case 'selectionMask':
        if(job.ids.length>cfg['runtime.limits.maxQueryCandidates'])throw Error('Selection limit')
        hidden=new Set(job.ids)
        return {}
      case 'tile':{
        bitmap=undefined
        ink!.render(job.tile,job.epoch,job.plane,hidden.size?id=>hidden.has(id)?undefined:ink!.scene.get(id):preview?.lookup)
        return bitmap?{bitmap}:{lost:true}
      }
      case 'adjust':{
        const dirty=ink!.scene.adjust(job.edit).dirty
        hidden.clear()
        if(!job.refreshSelection||job.edit.remove)return {dirty}
        const shapes:Shape[]=[]
        visit(job.edit.ids,validationSlice(now),id=>{shapes[shapes.length]=ink!.scene.get(id)!})
        return {dirty,shapes}
      }
      case 'region':{
        const results=new Map<string,Shape>()
        let bytes:number=ZERO
        ink!.scene.search(job.box,run=>{
          const id=run.stroke.id
          if(results.has(id))return
          const shape=ink!.scene.get(id)!
          bytes+=shape.source.count*STRIDE+maskBytes(shape.mask)
          if(results.size>=cfg['runtime.limits.maxQueryCandidates']||bytes>cfg['runtime.limits.maxIpcBytes'])throw Error('Select a smaller region')
          results.set(id,shape)
        })
        return {shapes:Array.from(results.values())}
      }
      case 'stats':return ink!.counters
      case 'seed':{
        if(job.replay)visit(job.batch,validationSlice(now),stroke=>ink!.commit(stroke))
        else ink!.load(job.batch)
        return ink!.counters
      }
      case 'append':return {dirty:ink!.commit(job.stroke)}
      case 'cancelErase':{
        const dirty=preview?.restore()
        preview=undefined;swept=ZERO
        return dirty?{dirty}:{}
      }
      case 'previewErase':case 'erase':{
        const edit=preview??ink!.scene.prepareErase(job.mode,job.mode==='segment'&&job.legacySegments),limit=cfg['runtime.limits.maxIterations']
        if(edit.mode!==job.mode||swept+job.path.length>limit)throw Error('Sweep limit')
        // The cursor owns a path of independently bounded broad-phase searches.
        // A yield releases the task queue between worker slices.
        const passes=Math.min(job.path.length,cfg['runtime.limits.maxCursorsPerJob'])
        const cap=cfg['runtime.limits.hostTimeoutMs']
        const turns=new Bound(passes,now()+passes*cap,now)
        let index:number=ZERO,pass:number=ZERO
        for(;pass<passes&&turns.take();pass++){
          const slice=new Bound(limit,now()+cfg['runtime.limits.workerChunkMs'],now)
          for(;index<job.path.length&&slice.take();index++)edit.sweepStep(job.path[index]!)
          if(index===job.path.length)break
          await yieldWorker()
        }
        if(index!==job.path.length)throw Error('Eraser cursor exhausted')
        if(job.kind==='previewErase'){
          preview=edit;swept+=index
          const dirty=edit.takeDirty()
          return dirty?{dirty}:{}
        }
        last=edit.publish()
        preview=undefined;swept=ZERO
        return last?{dirty:last.dirty,affected:last.changes.length}:{affected:ZERO}
      }
      case 'undo':case 'redo':{
        const scene=ink!.scene
        const d=job.kind==='undo'?scene.undo():scene.redo()
        if(!d)return {affected:ZERO}
        let valid=last===d
        const g=validationSlice(now)
        visit(d.changes,g,c=>{
          if(scene.get(c.id)!==(job.kind==='undo'?c.before:c.after))valid=false
        })
        return {dirty:d.dirty,affected:d.changes.length,inverted:valid}
      }
    }
  }
  channel.onmessage=async e=>{
    const {job,id}=e.data
    try{
      const value=await run(job)
      channel.postMessage({id,value},value.bitmap?[value.bitmap]:value.frame?[value.frame]:[])
    }catch(err){channel.postMessage({id,value:{error:String(err)}},[])}
  }
  return ()=>ink?.scene
}
