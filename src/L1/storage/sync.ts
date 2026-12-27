import {ONE,TWO,ZERO,GRAIN_STEP,GRAIN_BIAS,UINT_LEVELS,type Values} from '../generated/registry.js'
import {wakeDeadline} from '../scheduler.js'
import {Bound} from '../bounds.js'
import {Workspace,answer,demand} from './db.js'
import type {Head,Row} from './wal.js'
import {release} from '../../L0/generated/release.js'

export interface Pending {doc:string;opId:string;base:number;rev:number;source?:string}
export type Reply={ok:true;rev:number;opId:string}|{ok:false;remote:{rev:number;copy:string}}
export interface Port {
  cas(item:Pending,value:unknown,format:number,signal:AbortSignal):Promise<Reply>
}
export class Backoff {
  private seed:number
  constructor(private readonly v:Values,seed:number){this.seed=seed}
  next(attempt:number){
    const v=this.v
    demand(Number.isSafeInteger(attempt)&&attempt>=ZERO&&attempt<v['runtime.limits.maxRetries'],'Sync retries')
    this.seed=(Math.imul(this.seed,GRAIN_STEP)+GRAIN_BIAS)>>>ZERO
    const jitter=(TWO*this.seed/UINT_LEVELS-ONE)*v['workers.sync.retryJitterRatio']
    return Math.min(v['runtime.limits.retryCeilingMs'],v['runtime.limits.retryBaseMs']*TWO**attempt*(ONE+jitter))
  }
}
export class SyncPort {
  private backoff:Backoff
  constructor(private readonly store:Workspace,private readonly remote:Port,seed:number){
    this.backoff=new Backoff(store.v,seed)
  }
  async drain(doc:string,signal:AbortSignal){
    const db=this.store,v=db.v,cap=v['workers.sync.batchOps']
    const list=await db.transaction(['outbox'],s=>answer<Pending[]>(s.table('outbox').getAll(
      IDBKeyRange.bound([doc,ZERO],[doc,Number.MAX_SAFE_INTEGER]),cap)),false)
    const g=new Bound(cap,db.now()+v['workers.sync.timeoutMs'],db.now)
    let i:number=ZERO
    for(;i<list.length&&g.take();i++){
      const op=list[i]!,key=[doc,op.rev]
      const h=await db.read<Head>('heads',doc)
      if(signal.aborted||!h||h.quarantine||await db.read('conflicts',doc))return 'paused'
      demand(op.rev===op.base+ONE,'Outbox order')
      const value=op.source?await db.read('manifests',key):await db.read<Row>('operations',key)
      demand(value,'Outbox source')
      const reply=await this.submit(op,value,signal)
      if(signal.aborted||!reply)return 'offline'
      await db.transaction(['outbox','conflicts','heads'],async s=>{
        const head=await s.get<Head>('heads',doc)
        demand(head&&!head.quarantine&&head.fence===h.fence&&!signal.aborted,'Sync paused')
        if(reply.ok){
          demand(reply.rev===op.rev&&reply.opId===op.opId,'CAS receipt mismatch')
          await s.remove('outbox',key)
        }else await s.append('conflicts',doc,{id:doc,base:op.base,local:value,remote:reply.remote,
          extension:!op.source&&(value as Row).op.kind==='extension'?(value as Row).op.meta:null})
      })
      if(!reply.ok)return 'conflict'
    }
    return i===list.length?'complete':'deferred'
  }
  private async submit(op:Pending,value:unknown,signal:AbortSignal){
    const v=this.store.v,limit=v['runtime.limits.maxRetries']+ONE
    const g=new Bound(limit,this.store.now()+v['workers.sync.timeoutMs'],this.store.now)
    for(let i:number=ZERO;i<limit&&g.take();i++){
      if(signal.aborted)return
      const cancel=new AbortController()
      const timer=wakeDeadline(Math.max(ZERO,g.deadline-this.store.now()),()=>cancel.abort())
      const stop=()=>cancel.abort()
      signal.addEventListener('abort',stop,{once:true})
      try{
        const receipt=await new Promise<Reply>((ok,bad)=>{
          cancel.signal.addEventListener('abort',()=>bad(Error('Sync timeout')),{once:true})
          this.remote.cas(op,value,release.formats.sync,cancel.signal).then(ok,bad)
        })
        return receipt
      }catch{
        if(signal.aborted||i+ONE>=limit||cancel.signal.aborted)return
        await new Promise<void>(ok=>wakeDeadline(Math.min(this.backoff.next(i),Math.max(ZERO,g.deadline-this.store.now())),ok))
      }finally{timer();signal.removeEventListener('abort',stop)}
    }
    return
  }
}
