import {ZERO,ONE,SCHEMA,spec,defs,type Id,type Primitive,type ScopeName} from './generated/registry.js'
import {visit,validationSlice,type Clock} from './bounds.js'
import {type Context,type Patch,type Entry,type Drain,ConfigResolver,ConfigSession} from './config.js'
export interface Change {scope:ScopeName;id:Id;value?:Primitive}
export interface Preferences {revision:number;layers:Patch[]}
export function inherited(layers:readonly Patch[],scope:ScopeName,id:Id,now:Clock){
  let value:Primitive|undefined
  const budget=validationSlice(now)
  visit(layers,budget,p=>{
    if(p.scope===scope)visit(p.entries,budget,e=>{if(e.id===id)value=e.value})
  })
  return value
}
export function edit(layers:readonly Patch[],change:Change,now:Clock){
  const {scope,id,value}=change,order=spec.scopeOrder
  if(order.indexOf(scope)<order.indexOf('UserGlobal')||!defs[id].inheritableScopes.includes(scope))throw Error('Read-only scope')
  const next:Patch[]=[],budget=validationSlice(now)
  let at:number=layers.length
  visit(layers,budget,(p,i)=>{if(p.scope===scope)at=i})
  const entries:Entry[]=[]
  if(at<layers.length)visit(layers[at]!.entries,budget,e=>{if(e.id!==id)entries[entries.length]=e})
  if(value!==undefined)entries[entries.length]={id,value}
  const patch={scope,entries,schemaVersion:SCHEMA}
  let inserted=false
  visit(layers,budget,(p,i)=>{
    if(!inserted&&(i===at||order.indexOf(scope)<order.indexOf(p.scope))){
      inserted=true
      if(entries.length)next[next.length]=patch
    }
    if(i!==at)next[next.length]=p
  })
  if(!inserted&&entries.length)next[next.length]=patch
  return next
}
// Stage against a fork. Nothing can change the published session until both
// the worker drain and the persistent compare-and-swap have succeeded.
export class ComposerModel {
  private resolver:ConfigResolver
  session:ConfigSession
  private undo?:Change
  private staged:Patch[]=[]
  private change:Change|undefined
  private reverse:Change|undefined
  private conflict=false
  private undoing=false
  constructor(readonly context:Context,public data:Preferences,private now:Clock){
    this.resolver=new ConfigResolver(now)
    this.session=new ConfigSession(this.resolver,{...context,layers:data.layers},now)
  }
  get current(){return this.change}
  get canUndo(){return !!this.undo}
  get phase(){return this.conflict?'rebase':this.session.state}
  read(scope:ScopeName,id:Id){return inherited(this.data.layers,scope,id,this.now)}
  fork(c:Change){
    return this.resolver.resolve({...this.context,layers:edit(this.data.layers,c,this.now)},this.session.active.epoch+ONE)
  }
  start(change:Change,expected=this.session.active.epoch,undoing=false){
    if(this.change)throw Error('Pending edit')
    const layers=edit(this.data.layers,change,this.now)
    const {id,scope}=change,prior=this.read(scope,id)
    if(expected===this.session.active.epoch)this.session.stage({...this.context,layers},expected)
    else this.conflict=true
    this.reverse=prior===undefined?{id,scope}:{id,scope,value:prior}
    this.change=change;this.staged=layers;this.undoing=undoing
  }
  revert(){if(this.undo)this.start(this.undo,this.session.active.epoch,true)}
  cancel(){
    this.session.cancel();this.conflict=false;this.change=undefined;this.staged=[];this.reverse=undefined
  }
  rebase(fresh:Preferences){
    const c=this.change
    this.cancel()
    this.session=new ConfigSession(this.resolver,{...this.context,layers:fresh.layers},this.now)
    this.data=fresh;delete this.undo
    if(c)this.start(c)
  }
  async tick(d:Drain,save:(p:Preferences)=>Promise<boolean>){
    if(this.conflict||!this.change)return
    const phase=this.session.tick(this.session.active.epoch,this.context.capabilities,d)
    if(phase!=='applied')return
    const proposed={revision:this.data.revision+ONE,layers:this.staged}
    try{
      if(await save(proposed)){
        this.data=proposed
        if(!this.undoing&&this.reverse)this.undo=this.reverse
        else delete this.undo
        this.cancel()
      }else this.conflict=true
    }finally{
      if(this.change){
        this.conflict=true
        this.session=new ConfigSession(this.resolver,{...this.context,layers:this.data.layers},this.now)
      }
    }
  }
}

export function preferenceStore(factory:IDBFactory,workspace:string,doc:string){
  const db=new Promise<IDBDatabase>((ok,no)=>{
    const q=factory.open('prometheus-settings',SCHEMA)
    q.onupgradeneeded=()=>q.result.createObjectStore('layers')
    q.onsuccess=()=>ok(q.result)
    q.onerror=()=>no(q.error)
  })
  const key=(scope:ScopeName)=>scope==='UserGlobal'?[scope]:scope==='Workspace/Folder'?[scope,workspace]:[scope,workspace,doc]
  const transact=async(next?:Preferences)=>{
    const conn=await db
    return new Promise<Preferences>((ok,no)=>{
      const tx=conn.transaction('layers',next?'readwrite':'readonly'),store=tx.objectStore('layers')
      let written=false
      const q=store.get('epoch'),data:Preferences={revision:ZERO,layers:[]}
      q.onsuccess=()=>{
        data.revision=q.result??ZERO
        if(next&&next.revision!==data.revision+ONE)return
        if(next){written=true;store.put(next.revision,'epoch');data.revision=next.revision}
        const g=validationSlice(()=>performance.now())
        visit(spec.scopeOrder,g,scope=>{
          if(spec.scopeOrder.indexOf(scope)<spec.scopeOrder.indexOf('UserGlobal'))return
          if(next){
            store.delete(key(scope))
            visit(next.layers,g,p=>{if(p.scope===scope)store.put(p,key(scope))})
          }else{
            const req=store.get(key(scope))
            req.onsuccess=()=>{if(req.result)data.layers[data.layers.length]=req.result}
          }
        })
      }
      tx.onabort=()=>no(tx.error??Error('Settings transaction interrupted'))
      tx.oncomplete=()=>ok(written&&next?next:data)
    })
  }
  return {close:async()=>(await db).close(),load:()=>transact(),commit:async(p:Preferences)=>{
    // Compare against the preceding revision inside a single write transaction.
    const result=await transact(p)
    return result===p
  }}
}
