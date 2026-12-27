import { accepts, defaults, defs, handles, ids, spec, ZERO, ONE, TWO, SCHEMA, NUMBER_SLOTS, FLAG_SLOTS,
  type Values, type Id, type Handle, type Primitive, type ScopeName } from './generated/registry.js'
import {type Clock,validationSlice,visit} from './bounds.js'
import {type Capabilities,requireValue,semantic} from './semantics.js'
export type Entry=Readonly<{id:Id,value:Primitive}>
export type Patch=Readonly<{scope:ScopeName,entries:readonly Entry[],schemaVersion:number}>
export type Context=Readonly<{platform:keyof typeof spec.platformProfiles,performance:keyof typeof spec.performancePresets,
  layers:readonly Patch[],capabilities:Capabilities}>
type Origin={scope:ScopeName,preset:string|null}
type Origins=Record<Id,Origin>
type Constraints=Partial<Record<Id,string>>
export class Snapshot {
  readonly #numbers=new Float64Array(NUMBER_SLOTS)
  readonly #flags=new Uint8Array(FLAG_SLOTS)
  readonly #text:string[]=[]
  constructor(readonly epoch:number,readonly requested:Readonly<Values>,readonly effective:Readonly<Values>,
    private readonly origins:Origins,private readonly constraints:Constraints,now:Clock){
    visit(ids,validationSlice(now),id=>{
      const h=handles[id],x=effective[id]
      if(typeof x==='number')this.#numbers[h.slot]=x
      else if(typeof x==='boolean')this.#flags[h.slot]=x?ONE:ZERO
      else this.#text[h.slot]=x
    })
  }
  read<T extends Primitive>(h:Handle<T>):T{
    return (h.kind==='number'?this.#numbers[h.slot]:h.kind==='flag'?this.#flags[h.slot]===ONE:this.#text[h.slot]) as T
  }
  inspect(id:Id){
    return {requested:this.requested[id],effective:this.effective[id],originScope:this.origins[id].scope,
      presetSource:this.origins[id].preset,constraint:this.constraints[id]??null,epoch:this.epoch,
      activation:'applied',jitterImpact:defs[id].jitterImpact,affectsJitter:defs[id].affectsJitter}
  }
}
function clamp(v:Values,c:Capabilities){
  const effective={...v},constraints:Constraints={}
  function restrict<K extends Id>(key:K,value:Values[K],reason:string){
    if(effective[key]!==value){effective[key]=value;constraints[key]=reason}
  }
  const pen='input.stylus.penOnly',backend='render.pipeline.backend',gif='render.media.maxConcurrentAnimatedGifsInViewport'
  restrict(pen,!c.pen?'off':v[pen]==='auto'?'on':v[pen],c.pen?'paired pen':'pen unavailable')
  if(!c.barrel||!c.pen){
    restrict('input.stylus.doubleTap','none','no signal')
    restrict('input.stylus.squeeze','none','no signal')
    restrict('input.stylus.slide','none','no signal')
    restrict('input.stylus.primaryButton','none','no signal')
    restrict('input.stylus.secondaryButton','none','no signal')
  }
  requireValue(accepts(backend,c.backend)&&c.backend!=='auto','CAPABILITY',backend)
  restrict(backend,c.backend,'negotiated backend')
  restrict(gif,Math.min(c.leaseLimit,v[gif]),'device lease cap')
  restrict('runtime.limits.maxWorkers',Math.min(v['runtime.limits.maxWorkers'],c.workers),'worker cap')
  restrict('workers.ai.concurrency',Math.min(v['workers.ai.concurrency'],c.workers-v['runtime.limits.reservedStorageWorkers']),'reserved storage')
  restrict('runtime.limits.maxIpcBytes',Math.min(v['runtime.limits.maxIpcBytes'],c.ipcBytes),'host cap')
  return {effective,constraints}
}
export class ConfigResolver {
  constructor(private readonly now:Clock){}
  resolve(context:Context,epoch:number):Snapshot{
    const v:Values={...defaults},origins={} as Origins,work=validationSlice(this.now)
    const {layers,capabilities}=context
    const scopes=spec.scopeOrder
    requireValue(layers.length<=defaults['runtime.limits.maxRecursionDepth'],'SCOPE_DENIED')
    const apply=(scope:ScopeName,id:Id,value:unknown,preset:string|null)=>{
      requireValue(typeof id==='string'&&Object.hasOwn(defs,id)&&defs[id].inheritableScopes.includes(scope),'SCOPE_DENIED',String(id))
      requireValue(accepts(id,value),'SCOPE_DENIED',id)
      Reflect.set(v,id,value)
      origins[id]={scope,preset}
    }
    function expand(scope:ScopeName,label:string,values:Partial<Values>){
      requireValue(!!values,'SCOPE_DENIED',label)
      visit(Object.keys(values) as Id[],work,id=>apply(scope,id,values[id],label))
    }
    expand('SystemDefaults','registry',defaults)
    requireValue(Object.hasOwn(spec.platformProfiles,context.platform)&&Object.hasOwn(spec.performancePresets,context.performance),'SCOPE_DENIED')
    expand('PlatformProfile',context.platform,spec.platformProfiles[context.platform])
    expand('PerformancePreset',context.performance,spec.performancePresets[context.performance])
    let last:ScopeName='PerformancePreset'
    const gif='render.media.maxConcurrentAnimatedGifsInViewport'
    visit(layers,work,layer=>{
      const {scope,entries}=layer
      if(layer.schemaVersion>SCHEMA)throw Error('READ_ONLY_FUTURE_SCHEMA')
      requireValue(layer.schemaVersion===SCHEMA&&scopes.indexOf(scope)>scopes.indexOf(last)||
        layer.schemaVersion===SCHEMA&&scope==='Workspace/Folder'&&scope===last,'SCOPE_DENIED')
      requireValue(entries.length<=v['runtime.limits.maxPatchEntries'],'SCOPE_DENIED')
      const seen=new Set<Id>(),parent=v[gif]
      visit(entries,work,entry=>{
        const {id,value}=entry
        requireValue(!seen.has(id)&&Object.hasOwn(defs,id)&&typeof id==='string','SCOPE_DENIED',String(id))
        seen.add(id)
        if(id==='render.pipeline.adaptivePreset'){
          requireValue(typeof value==='string'&&Object.hasOwn(spec.adaptivePresets,value),'SCOPE_DENIED',id)
          expand(scope,value,spec.adaptivePresets[value as keyof typeof spec.adaptivePresets])
        }
      })
      visit(entries,work,entry=>apply(scope,entry.id,entry.value,null))
      requireValue(scope==='UserGlobal'||v[gif]<=parent,'MEDIA_BUDGET',gif)
      last=scope
    })
    semantic(v,capabilities)
    const {effective,constraints}=clamp(v,capabilities)
    return new Snapshot(epoch,Object.freeze(v),Object.freeze(effective),origins,constraints,this.now)
  }
}
export interface Drain {
  readonly gestures:number
  readonly outstandingAcks:number
  readonly leases:number
  readonly fences:number
  readonly failed:boolean
  readonly reserve:(next:Snapshot)=>boolean
}
type Phase='applied'|'tick'|'pending'|'retry'|'rebase'
export class ConfigSession {
  private pending:Snapshot|undefined
  private expected:number=ZERO
  private context:Context|undefined
  private phase:Phase='applied'
  private deadline:number=ZERO
  private cold=false
  private acks:number=ZERO
  private live:Snapshot
  get active(){return this.live}
  get state(){return this.phase}
  get pauseDerived(){return !!this.pending&&this.cold}
  constructor(private readonly resolver:ConfigResolver,initial:Context,private readonly now:Clock){
    this.live=resolver.resolve(initial,ZERO)
  }
  inspect(id:Id){
    return {...this.live.inspect(id),activation:this.phase,outstandingAcks:this.acks,
      nextRequested:this.pending?.requested[id],nextEffective:this.pending?.effective[id],expectedEpoch:this.expected}
  }
  stage(next:Context,expected:number){
    if(this.pending)throw Error('BUSY')
    if(expected!==this.live.epoch)throw Error('STALE')
    const proposal=this.resolver.resolve(next,expected+ONE)
    const layers:Patch[]=[],work=validationSlice(this.now)
    visit(next.layers,work,({schemaVersion,scope,entries},index)=>{
      const safe:Entry[]=[]
      visit(entries,work,({id,value},i)=>{safe[i]={id,value}})
      layers[index]={schemaVersion,scope,entries:safe}
    })
    const draft={platform:next.platform,performance:next.performance,layers,capabilities:next.capabilities}
    let cold=false
    visit(ids,validationSlice(this.now),id=>{
      if(!defs[id].hotReloadable&&(proposal.requested[id]!==this.live.requested[id]||
        proposal.effective[id]!==this.live.effective[id]))cold=true
    })
    this.pending=proposal
    this.context=draft
    this.expected=expected
    this.cold=cold
    this.deadline=this.now()+this.live.effective['runtime.limits.hostTimeoutMs']
    this.phase=cold?'pending':'tick'
    return this.phase
  }
  cancel(){
    this.pending=undefined
    this.context=undefined
    this.acks=ZERO
    this.phase='applied'
  }
  retry(){
    if(this.phase!=='retry')throw Error('Not retryable')
    this.deadline=this.now()+this.live.effective['runtime.limits.hostTimeoutMs']
    this.phase=this.cold?'pending':'tick'
  }
  tick(epoch:number,capabilities:Capabilities,d:Drain):Phase{
    if(!this.context||!this.pending||this.phase==='retry'||this.phase==='rebase')return this.phase
    this.acks=d.outstandingAcks
    if(epoch!==this.expected)return this.phase='rebase'
    if(d.failed||this.now()>=this.deadline)return this.phase='retry'
    if(this.cold&&(d.gestures||d.outstandingAcks||d.leases||d.fences))return this.phase
    try{
      const next=this.resolver.resolve({...this.context,capabilities},epoch+ONE)
      const old=this.pending
      let changed=false
      visit(ids,validationSlice(this.now),id=>{if(old.effective[id]!==next.effective[id])changed=true})
      if(changed)return this.phase='rebase'
      if(this.cold&&!d.reserve(next))return this.phase='retry'
      this.live=next
      this.cancel()
      return this.phase
    }catch{return this.phase='retry'}
  }
}

import {policies,limits} from './generated/extensions.js'
import {safeKey} from './data.js'
export type SettingValue=string|boolean|number
export interface Setting {
  key:string;category:string;label?:string;type:'integer'|'number'|'color'|'enum'|'boolean'
  default:SettingValue;min?:number;max?:number;step?:number;options?:readonly string[]
  unit:string;inheritableScopes:readonly ScopeName[];jitterImpact:string;hotReloadable:boolean
}
export interface LocalHandle {readonly index:number;readonly kind:'number'|'flag'|'text';readonly generation:number}
export interface LocalPatch {key:string;scope:ScopeName;value:SettingValue}
export interface LocalInfo {
  requested:SettingValue;effective:SettingValue;originScope:ScopeName;constraint:string|null
  hotReloadable:boolean;jitterImpact:string;handle:LocalHandle
}
function validLocal(d:Setting,value:SettingValue){
  if(d.type==='enum')return typeof value==='string'&&!!d.options?.includes(value)
  if(d.type==='color')return typeof value==='string'&&/^#[\da-fA-F]{6}$/.test(value)
  if(d.type==='boolean')return typeof value==='boolean'
  if(typeof value!=='number'||!Number.isFinite(value)||d.type==='integer'&&!Number.isSafeInteger(value)||
    !(d.step!>ZERO&&value>=d.min!&&value<=d.max!))return false
  const offset=(value-d.min!)/d.step!
  return Math.abs(offset-Math.round(offset))<=Number.EPSILON*Math.max(ONE,Math.abs(offset))*TWO
}
export class Segment {
  readonly details=new Map<string,LocalInfo>()
  private readonly numbers:Float64Array
  private readonly flags:Uint8Array
  private readonly labels:string[]=[]
  constructor(readonly generation:number,readonly settings:readonly Setting[],patches:readonly LocalPatch[],now:Clock,
    ceilings:Readonly<Record<string,number>>={},private readonly host=false){
    const n=settings.length,g=validationSlice(now)
    if(n>(host?policies.length:limits.maxDescriptors)||patches.length>defaults['runtime.limits.maxPatchEntries'])throw Error('Config bounds')
    this.numbers=new Float64Array(n);this.flags=new Uint8Array(n)
    const known=new Map<string,Setting>()
    visit(settings,g,(d,index)=>{
      if(!safeKey(d.key)||!/^[a-z][a-zA-Z0-9]*$/.test(d.key)||known.has(d.key)||!validLocal(d,d.default)||
        !d.inheritableScopes.includes('SystemDefaults')||d.type==='enum'&&(!d.options||d.options.length>defaults['runtime.limits.maxOptions']||new Set(d.options).size!==d.options.length))throw Error('Definition')
      known.set(d.key,d)
      const kind=typeof d.default==='boolean'?'flag':typeof d.default==='number'?'number':'text'
      this.details.set(d.key,{requested:d.default,effective:d.default,originScope:'SystemDefaults',constraint:null,
        jitterImpact:d.jitterImpact,hotReloadable:d.hotReloadable,handle:Object.freeze({index,kind,generation})})
    })
    const seen=new Set<string>()
    visit(patches,g,({key,scope,value})=>{
      const d=known.get(key),info=this.details.get(key),tag=scope+'/'+key
      if(!d||!info||scope==='SystemDefaults'||!d.inheritableScopes.includes(scope)||!validLocal(d,value)||
        spec.scopeOrder.indexOf(scope)<spec.scopeOrder.indexOf(info.originScope)||seen.has(tag)&&scope!=='Workspace/Folder')throw Error('SCOPE_DENIED')
      seen.add(tag)
      info.originScope=scope;info.requested=value
      info.effective=host&&typeof value==='number'?Math.min(value,Number(info.effective)):value
    })
    visit(settings,g,(d,i)=>{
      const info=this.details.get(d.key)!
      let value=info.effective
      if(typeof value==='number'){
        if(Object.hasOwn(ceilings,d.key)){
          const ceiling=ceilings[d.key]!
          if(!Number.isFinite(ceiling)||ceiling<ZERO)throw Error('Ceiling')
          value=Math.min(value,ceiling)
        }
        this.numbers[i]=value
      }else if(typeof value==='boolean')this.flags[i]=value?ONE:ZERO
      else this.labels[i]=value
      info.effective=value
      if(value!==info.requested)info.constraint='Core or inherited ceiling'
      Object.freeze(info)
    })
  }
  read(h:LocalHandle){
    if(h.generation!==this.generation||h.index>=this.numbers.length||h.index<ZERO)throw Error('Stale generation')
    return h.kind==='number'?this.numbers[h.index]!:h.kind==='flag'?this.flags[h.index]===ONE:this.labels[h.index]!
  }
  static budgets(v:Values,requested:readonly LocalPatch[],now:Clock,overrides:Readonly<Record<string,number>>={}){
    const ceilings:Record<string,number>={maxIpcBytes:v['runtime.limits.maxIpcBytes'],maxPluginEventHops:v['runtime.limits.maxEventHops'],
      maxRecoveryOps:v['storage.persistence.maxJournalRecoveryOps'],maxCpuSliceMs:v['runtime.limits.workerChunkMs'],
      maxSandboxedWorkers:v['runtime.limits.maxWorkers']-v['runtime.limits.reservedStorageWorkers'],
      portTimeoutMs:v['runtime.limits.hostTimeoutMs'],maxPluginPoolBytes:v['runtime.limits.maxCacheBytes']}
    visit(Object.keys(overrides),validationSlice(now),k=>{
      if(!Object.hasOwn(limits,k))throw Error('Unknown budget')
      ceilings[k]=Math.min(ceilings[k]??Infinity,overrides[k]!)
    })
    return new Segment(ONE,policies,requested,now,ceilings,true)
  }
}
export class ExtensionSettings {
  private pending:Segment|undefined
  private cold=false
  active:Segment
  constructor(readonly id:string,readonly name:string,readonly settings:readonly Setting[],private readonly now:Clock,
    readonly changed:(next:Segment)=>void=()=>{}){
    if(!/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/.test(id)||id.length>limits.maxIdentifierBytes)throw Error('Provider identity')
    this.active=new Segment(ONE,settings,[],now)
  }
  get waiting(){return !!this.pending}
  propose(layers:LocalPatch[]){
    const next=new Segment(this.active.generation+ONE,this.settings,layers,this.now)
    this.cold=false
    visit(this.settings,validationSlice(this.now),d=>{
      if(!d.hotReloadable&&this.active.details.get(d.key)?.effective!==next.details.get(d.key)?.effective)this.cold=true
    })
    this.pending=next
  }
  cancel(){this.pending=undefined}
  tick(busy:boolean){
    if(!this.pending||this.cold&&busy)return false
    this.active=this.pending;this.pending=undefined;this.changed(this.active);return true
  }
}
