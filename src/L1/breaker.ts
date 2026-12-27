import {limits} from './generated/extensions.js'
import {ONE,ZERO} from './generated/registry.js'
import {type Clock,validationSlice} from './bounds.js'
import type {Workspace} from './storage/db.js'

type State='Healthy'|'Throttled'|'Suspended'|'Quarantined'|'Recovering'
type Fault='breach'|'watchdog'|'memory'|'hard'|'error'|'soft'|'pause'|'revoke'|'manual'
type Policy={ [K in 'throttleRatio'|'softOverrunThreshold'|'strikeWindowMs'|'errorStrikes'|'hardOverrunStrikes'|
  'throttleCooldownMs'|'quarantineCooldownMs'|'maxAutoRestarts']:number }
interface RecordState {digest:string;used:number;at:number;reason:string;blocked:boolean;security:boolean}
export interface RestartStore {
  update(f:(r:RecordState|undefined)=>RecordState):Promise<RecordState>
}
// Principal is host-derived. Version and digest are deliberately absent from the key.
export class RestartJournal implements RestartStore {
  constructor(private readonly db:Workspace,private readonly principal:string){}
  update(f:(r:RecordState|undefined)=>RecordState){
    return this.db.transaction(['projections'],async s=>{
      const key=['breaker',this.principal]
      const value=f(await s.get<RecordState>('projections',key))
      await s.set('projections',key,value)
      return value
    })
  }
}
class Strikes {
  private readonly keys:Float64Array
  private readonly times:Float64Array
  private cursor:number=ZERO
  constructor(private readonly n:number,private readonly now:Clock){
    this.keys=new Float64Array(n).fill(-ONE);this.times=new Float64Array(n)
  }
  clear(){this.keys.fill(-ONE)}
  hit(key:number,t:number,windowMs:number){
    let count:number=ONE
    const g=validationSlice(this.now)
    for(let i:number=ZERO;i<this.n&&g.take();i++){
      if(this.keys[i]!==-ONE&&t-this.times[i]!<windowMs){
        if(this.keys[i]===key)return ZERO
        count++
      }
    }
    this.keys[this.cursor]=key;this.times[this.cursor]=t
    this.cursor=(this.cursor+ONE)%this.n
    return count
  }
}
export interface Review {consent:boolean;validated:boolean;isolatedProbe:boolean;reviewedReplacement:boolean}
export class Breaker {
  private status:State='Healthy'
  private why='admitted'
  private since:number
  private epochId:number=ONE
  private record:RecordState
  private hard:Strikes
  private errors:Strikes
  private busy=false
  private sealed=false
  private constructor(private readonly digest:string,private readonly journal:RestartStore,private readonly now:Clock,
    private readonly wall:Clock,private readonly fence:()=>void,private readonly policy:Policy,record:RecordState){
    this.record=record
    this.hard=new Strikes(policy.hardOverrunStrikes,now)
    this.errors=new Strikes(policy.errorStrikes,now)
    this.since=now()
    if(record.blocked){this.status='Quarantined';this.why=record.reason}
  }
  static async open(digest:string,journal:RestartStore,now:Clock,wall:Clock,fence:()=>void,policy:Policy=limits){
    const stored=await journal.update(r=>r??{digest,used:ZERO,at:ZERO,reason:'',blocked:false,security:false})
    return new Breaker(digest,journal,now,wall,fence,policy,stored)
  }
  get state(){return this.status}
  get reason(){return this.why}
  get epoch(){return this.epochId}
  get used(){return this.record.used}
  get ratio(){return this.status==='Healthy'?ONE:this.status==='Throttled'||this.status==='Recovering'?this.policy.throttleRatio:ZERO}
  private transition(state:State,reason:string){
    this.status=state;this.since=this.now();this.why=reason
    if(state==='Suspended'||state==='Quarantined'||state==='Recovering'){this.epochId++;this.fence()}
  }
  private async quarantine(reason:string){
    this.transition('Quarantined',reason)
    this.sealed=true
    this.record=await this.journal.update(r=>({used:r?.used??ZERO,digest:this.digest,reason,
      security:!!r?.security||reason==='breach',blocked:true,at:this.wall()}))
    this.sealed=false
  }
  usage(consumed:number|null,allowance:number,tick:number){
    if(consumed===null||allowance<=ZERO||consumed<this.policy.softOverrunThreshold*allowance)return
    return this.fault(consumed>allowance?'hard':'soft',tick)
  }
  async fault(kind:Fault,id:number){
    const p=this.policy,t=this.now()
    if(kind==='breach'||kind==='revoke'||kind==='manual')return this.quarantine(kind)
    if(this.status==='Quarantined')return
    if(kind==='error'){
      const count=this.errors.hit(id,t,p.strikeWindowMs)
      if(!count)return
      if(count>=p.errorStrikes)return this.quarantine(kind)
    }
    if(this.status==='Suspended')return
    if(kind==='hard'){
      const count=this.hard.hit(id,t,p.strikeWindowMs)
      if(!count)return
      if(count>=p.hardOverrunStrikes)return this.transition('Suspended',kind)
    }
    this.transition(this.status==='Recovering'||kind==='memory'||kind==='watchdog'||kind==='pause'?'Suspended':'Throttled',kind)
  }
  async recover(coreHealthy:boolean,probeOk:boolean,review?:Review){
    if(this.busy||this.sealed||!coreHealthy||!probeOk)return false
    const dt=this.now()-this.since,p=this.policy,epoch=this.epochId
    if(this.status==='Healthy')return true
    if(this.status==='Recovering'){
      if(dt<p.strikeWindowMs)return false
      this.hard.clear();this.errors.clear();this.transition('Healthy','probe clean');return true
    }
    const manual=!!review?.validated&&review.consent&&review.isolatedProbe
    if(this.status==='Quarantined'){
      if(!manual||this.wall()-this.record.at<p.quarantineCooldownMs||
        this.record.security&&(!review?.reviewedReplacement||this.record.digest===this.digest))return false
    }else if(dt<p.throttleCooldownMs||this.why==='pause'&&!manual)return false
    if(this.status!=='Throttled'){
      this.busy=true
      try{
        this.record=await this.journal.update(r=>{
          if(!r)throw Error('Missing restart receipt')
          if(manual&&r.at===this.record.at&&r.digest===this.record.digest)
            return {...r,used:ZERO,blocked:false,security:false,digest:this.digest,reason:'reviewed',at:this.wall()}
          if(r.blocked)return r
          if(r.used>=p.maxAutoRestarts)return {...r,blocked:true,at:this.wall(),reason:'restart exhausted'}
          return {...r,used:r.used+ONE}
        })
        if(this.epochId!==epoch)return false
        if(this.record.blocked){this.transition('Quarantined',this.record.reason);return false}
      }finally{this.busy=false}
    }
    this.transition('Recovering','fresh probe')
    return true
  }
}
