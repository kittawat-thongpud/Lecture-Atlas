import type {Capability,Dict,Result} from '../../../dist/L1/protocol.js'

import {limits,wire} from '../../../dist/L1/generated/extensions.js'
export function bounded<T>(values:readonly T[]){
  if(!Array.isArray(values)||values.length>limits.maxDescriptors)throw Error('Bound exceeded')
  return Object.freeze([...values]) as readonly T[]
}
export type Settings=Readonly<Record<string,string|number|boolean>>
export type Plan=Readonly<{cap:Capability;op:string;body:Dict;id:string}>
export type Call=(cap:Capability,op:string,payload:Dict,identity?:string,signal?:AbortSignal)=>Promise<Result>
export type Lifecycle={
  activate(api:ScopedApi,signal:AbortSignal):Promise<void>
  suspend(reason:string):Promise<void>
  dispose():Promise<void>
}
export type ScopedApi=Readonly<{
  settings:Settings
  minuteMs:number
  defaultSessionMinutes:number
  register(plan:Plan):Promise<unknown>
  call:Call
}>
export function define(plugin:Lifecycle):Readonly<Lifecycle>{return Object.freeze(plugin)}
export function scoped(call:Call,settings:Settings,signal:AbortSignal):ScopedApi{
  const invoke:Call=async(cap,op,payload,identity,cancel)=>{
    if(signal.aborted||cancel?.aborted)return {ok:false,code:'CANCELLED'}
    const result=await call(cap,op,payload,identity,cancel?AbortSignal.any([signal,cancel]):signal)
    return signal.aborted?{ok:false,code:'CANCELLED'}:result
  }
  const register=async(plan:Plan)=>{
    const response=await invoke(plan.cap,plan.op,plan.body,plan.id)
    if(!response.ok)throw Error(response.code)
    return response.value
  }
  return Object.freeze({minuteMs:wire.minuteMs,defaultSessionMinutes:limits.sessionMinutes,settings:Object.freeze({...settings}),register,call:invoke})
}
