import {ZERO,type Values} from '../L1/generated/registry.js'
import type {Sweep} from '../L3/geometry.js'
import type {Box} from '../L3/rtree.js'
import type {Result} from '../L3/service.js'
import type {Client} from './transport.js'

type Mode=Values['tools.eraser.mode']
interface Actions {
  invalidate:(box:Box)=>void
  commit:(path:Sweep[],mode:Mode,result:Result)=>void
  fail:(e:unknown)=>void
}

// A single worker owns the provisional cuts. Send only the unsent tail,
// at most once per display tick. No preview touches history or the WAL.
export class LiveEraser {
  private sent:number=ZERO
  private pending:Promise<void>|undefined
  private queued:number=ZERO
  private failed=false
  private staging:Promise<void>|undefined
  constructor(private readonly ink:Client,private readonly signal:AbortSignal,
    private readonly v:Values,private readonly actions:Actions){}
  get busy(){return !!this.pending}
  drain(){return this.pending}
  private update=(result:Result)=>{
    if(result.dirty&&!this.signal.aborted)this.actions.invalidate(result.dirty)
  }
  preview(path:Sweep[],mode:Mode){
    if(this.pending||this.ink.depth||this.sent===path.length||this.failed)return
    const end=Math.min(path.length,this.sent+this.v['input.stylus.maxSamplesPerTick'])
    const batch=path.slice(this.sent,end)
    this.sent=end
    this.staging=this.ink.send({kind:'previewErase',path:batch,mode}).then(this.update).catch(e=>{
      this.failed=true;this.actions.fail(e)
    }).finally(()=>{this.staging=undefined})
  }
  cancel(){
    if(!this.sent)return
    this.sent=ZERO
    if(!this.signal.aborted)this.after(()=>this.discard())
  }
  private async discard(){
    if(this.staging)await this.staging
    this.failed=false
    this.update(await this.ink.send({kind:'cancelErase'}))
  }
  // A quick Undo or the next stroke must follow the worker's hit decision.
  // Keep the usual synchronous path when there is no erase to settle.
  after(action:()=>void|Promise<void>){
    if(this.queued>=this.v['runtime.limits.maxQueueDepth'])throw Error('Edit queue full')
    const run=()=>{if(!this.signal.aborted)return action()}
    const result=this.pending?this.pending.then(run):run()
    if(!result)return
    this.queued++
    const done=result.catch(this.actions.fail).finally(()=>{
      this.queued--
      if(this.pending===done)this.pending=undefined
    })
    this.pending=done
  }
  finish(path:Sweep[],mode:Mode){
    const tail=this.sent?path.slice(this.sent):path
    this.sent=ZERO
    this.after(async()=>{
      try{
        if(this.staging)await this.staging
        if(this.failed){await this.discard();return}
        const r=await this.ink.send({kind:'erase',path:tail,mode})
        if(!r.affected||this.signal.aborted)return
        try{this.actions.commit(path,mode,r)}
        catch(e){this.update(await this.ink.send({kind:'undo'}));throw e}
      }catch(e){await this.discard();throw e}
    })
  }
}
