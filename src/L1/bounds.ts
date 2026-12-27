import { ZERO, ONE, defaults } from './generated/registry.js'
export type Clock = () => number
export class Bound {
  private used: number = ZERO
  constructor(readonly count:number,readonly deadline:number,private readonly now:Clock){
    if(!Number.isSafeInteger(count)||count<ZERO||!Number.isFinite(deadline))throw Error('Invalid work budget')
  }
  take():boolean {
    if(this.used>=this.count||this.now()>=this.deadline)return false
    this.used+=ONE
    return true
  }
}
export function validationSlice(now: Clock):Bound {
  return new Bound(defaults['runtime.limits.maxIterations'],now()+defaults['runtime.limits.hostTimeoutMs'],now)
}
export function visit<T>(list:readonly T[],budget:Bound,call:(entry:T,index:number)=>void):void {
  let i:number=ZERO
  for(;i<list.length && budget.take();i++)call(list[i]!,i)
  if(i!==list.length)throw Error('Validation slice exhausted')
}
