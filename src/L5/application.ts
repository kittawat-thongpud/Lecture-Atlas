import {type Values,ZERO,ONE,TWO} from '../L1/generated/registry.js'
import {type Clock,visit,validationSlice} from '../L1/bounds.js'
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
  // Only the next view of the same document may inherit idle transports.
  // All view scopes and message handlers are replaced. Inactive ink scenes
  // require matching single-use tickets from both workers before reuse.
  private passing=false
  private readonly renderers:Worker[]=[]
  private writer:Worker|undefined
  discardIdle(){
    this.writer?.terminate();this.writer=undefined
    visit(this.renderers,validationSlice(this.now),worker=>worker.terminate())
    this.renderers.length=ZERO
  }
  async pageTurn(remount:()=>Promise<void>,suspend=false){
    if(this.passing)throw Error('Page already changing')
    this.passing=true
    let parked=false
    try{await remount();parked=suspend}finally{
      this.passing=false
      if(!parked)this.discardIdle()
    }
  }
  render(v:Values,scope:Scope){
    const release=this.workers.acquire('render')
    const warm=this.renderers.pop()
    try{
      scope.own(release)
      return new Client(warm??new Worker('/worker.mjs',{type:'module'}),v,scope,this.now,!!warm,worker=>{
        if(!this.passing||this.renderers.length>=TWO)return false
        this.renderers[this.renderers.length]=worker
        return true
      })
    }catch(e){warm?.terminate();release();throw e}
  }
  storage(v:Values){
    const release=this.workers.acquire('storage')
    const warm=this.writer;this.writer=undefined
    try{return new StorageClient(warm??new Worker('/storage.mjs',{type:'module'}),v,this.now,release,this.trace,worker=>{
      if(!this.passing||this.writer)return false
      this.writer=worker
      return true
    })}
    catch(e){warm?.terminate();release();throw e}
  }
}
export function application(host:Window,v:Values,now:Clock){
  return new Application(v,now,host)
}
