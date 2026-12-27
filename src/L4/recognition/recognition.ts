import type {Values} from '../../L1/generated/registry.js'
import {ZERO,ONE} from '../../L1/generated/registry.js'
import {wakeDeadline} from '../../L1/scheduler.js'
type Model='Ink2TeX'|'PaddleOCR'
export interface Engine {reserveBytes:number;create:()=>Worker}
export class RecognitionModule {
  private worker:Worker|undefined
  private active:Model|undefined
  private epoch:number=ZERO
  private release:(()=>void)|undefined
  private abort:(()=>void)|undefined
  constructor(private readonly v:Values,private readonly models:Partial<Record<Model,Engine>>){}
  available(model:Model){return !!this.models[model]}
  infer(model:Model,bytes:ArrayBuffer,language=this.v['workers.ai.ocrLanguage']):Promise<string>{
    const engine=this.models[model],v=this.v
    if(!engine)return Promise.reject(Error('Local model unavailable'))
    if(engine.reserveBytes+bytes.byteLength>v['workers.ai.memoryBytes']||v['workers.ai.concurrency']!==ONE)
      return Promise.reject(Error('Recognition capacity'))
    if(this.abort||this.active!==model)this.close()
    this.release?.()
    const worker=this.worker??=engine.create(),epoch=++this.epoch
    this.active=model
    return new Promise((ok,fail)=>{
      const deadline=wakeDeadline(model==='Ink2TeX'?v['workers.ai.ink2TexTimeoutMs']:v['workers.ai.ocrTimeoutMs'],()=>this.close('timeout'))
      this.abort=()=>{deadline();fail(Error('Cancelled or expired'))}
      worker.onerror=()=>this.close('error')
      worker.onmessage=({data})=>{
        if(data.epoch!==epoch||this.epoch!==epoch||!this.abort)return
        this.abort=undefined;deadline()
        if(typeof data.text==='string')ok(data.text)
        else fail(Error('Recognition failed'))
        this.release=wakeDeadline(v['workers.ai.releaseDelayMs'],()=>this.close('idle'))
      }
      worker.postMessage({model,bytes,language,epoch},[bytes])
    })
  }
  close(_cause='cancel'){
    this.epoch++;this.abort?.();this.abort=undefined;this.release?.();this.release=undefined
    this.worker?.terminate();this.worker=undefined;this.active=undefined
  }
}
