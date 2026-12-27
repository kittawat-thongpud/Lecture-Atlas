import {type Values,ONE} from '../L1/generated/registry.js'
import type {Clock} from '../L1/bounds.js'
import {Frames,Scheduler,browserFrames} from '../L1/scheduler.js'
import {WorkerBroker} from '../L1/leases.js'
import {Scope} from '../L1/scope.js'
import {Sidecar} from '../L1/trace.js'
import {Inspector} from './inspector.js'
import {Client} from './transport.js'
import {StorageClient} from './storage-client.js'

export class Application {
  readonly trace:Sidecar
  readonly inspector:Inspector
  readonly root:Scope
  readonly workers:WorkerBroker
  readonly frames:Frames
  constructor(v:Values,private readonly now:Clock,host:Window){
    this.root=Scope.root(v,now)
    this.workers=new WorkerBroker(v['runtime.limits.maxWorkers'],v['runtime.limits.reservedStorageWorkers'])
    this.trace=new Sidecar(now)
    this.inspector=new Inspector(this.trace,this.workers,now)
    this.frames=new Frames(new Scheduler(v,now,()=>ONE,()=>{}),browserFrames(host),this.root,v,now)
  }
  view(){
    const workspace=this.root.child('workspace')
    const scope=workspace.child('document').child('view')
    return {scope,close:()=>workspace.close()}
  }
  render(v:Values,scope:Scope){
    const release=this.workers.acquire('render')
    try{
      scope.own(release)
      return new Client(new Worker('/worker.mjs',{type:'module'}),v,scope,this.now)
    }catch(e){release();throw e}
  }
  storage(v:Values){
    const release=this.workers.acquire('storage')
    try{return new StorageClient(new Worker('/storage.mjs',{type:'module'}),v,this.now,release,this.trace)}
    catch(e){release();throw e}
  }
}
export function application(host:Window,v:Values,now:Clock){
  return new Application(v,now,host)
}
