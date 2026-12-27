import {ZERO} from '../L1/generated/registry.js'
import {limits} from '../L1/generated/extensions.js'
import {validationSlice,visit,type Clock} from '../L1/bounds.js'
import {ExtensionSettings,type Setting,type SettingValue} from '../L1/config.js'
import {type Capability,type Dict,type Result} from '../L1/protocol.js'
import {Breaker,RestartJournal} from '../L1/breaker.js'
import {wakeDeadline} from '../L1/scheduler.js'
import {WidgetHost} from '../L4/html/widget.js'
import {Vault} from '../L1/storage/extensions.js'
import {type Binding} from '../L1/protocol.js'
import {FocusMeter} from './focus.js'
import {studyId,sticker} from './study.js'
import {Workspace} from '../L1/storage/db.js'
import {Gateway} from '../L2/gateway.js'
import {Events,HostServices,type HostPorts} from '../L2/services.js'
import type {mount} from './view.js'
import type {PluginSettings} from './plugin-settings.js'
import {Slots} from './slots.js'
import {MaskTool} from './mask.js'
import {LaserPath} from './presentation.js'

type Studio=Awaited<ReturnType<typeof mount>>
type Call=(cap:Capability,op:string,payload:Dict,id?:string,signal?:AbortSignal)=>Promise<Result>
interface Lifecycle {suspend(reason:string):Promise<void>;dispose():Promise<void>}
interface Manifest {
  id:string;displayName:string;digest:string;entry:string;capabilities:readonly Capability[]
  settings?:Setting[];widgetType?:'timer';budgetRequests:Record<string,number>
}
export interface Bundle {
  meta:Manifest
  source?:string
  open(call:Call,settings:Record<string,SettingValue>,signal:AbortSignal):Promise<Lifecycle>
}

// Injected from the build-time first-party list. No paths or modules supplied by a document.
export class Pilots {
  // Strike windows belong to a principal, even when activation failed before a lease survived.
  private readonly breakers=new Map<string,Breaker>()
  private serial:number=ZERO
  private readonly widgets:WidgetHost
  private readonly slots:Slots
  private readonly events:Events
  private readonly items=new Map<string,{bundle:Bundle;cfg:ExtensionSettings;index:number}>()
  private readonly running=new Map<string,()=>void>()
  private readonly pending=new Set<string>()
  private readonly window:Window
  calls:number=ZERO
  constructor(private readonly view:Studio,providers:PluginSettings,bundles:readonly Bundle[],private readonly now:Clock,
    private readonly workspace:string,private readonly state:(id:string,on:boolean)=>void=()=>{}){
    this.window=view.root.ownerDocument.defaultView!
    this.widgets=new WidgetHost(this.window,now)
    this.slots=new Slots(view.root,now)
    this.events=new Events(now,view.snapshot.effective)
    if(bundles.length>limits.maxActivePlugins)throw Error('Bundle limit')
    visit(bundles,validationSlice(now),(bundle,index)=>{
      const m=bundle.meta
      const cfg=new ExtensionSettings(m.id,m.displayName,m.settings??[],now)
      this.items.set(m.id,{bundle,cfg,index})
      view.scope.own(providers.register(cfg))
    })
    view.scope.own(()=>this.close())
  }
  get widgetCount(){return this.widgets.size}
  get size(){return this.running.size}
  get zones(){return this.slots.size}
  enabled(id:string){return this.running.has(id)}
  disable(id:string){this.running.get(id)?.()}
  close(){visit(Array.from(this.running.values()),validationSlice(this.now),stop=>stop())}
  async enable(id:string){
    const item=this.items.get(id),view=this.view
    if(!item||this.pending.has(id)||view.scope.signal.aborted||this.enabled(id))throw Error('Unavailable')
    this.pending.add(id)
    try{await this.admit(item.bundle,item.cfg,item.index)}
    finally{this.pending.delete(id)}
  }
  private async admit(bundle:Bundle,cfg:ExtensionSettings,index:number){
    const {view,now,window:host}=this,{services:app,snapshot}=view,v=snapshot.effective,m=bundle.meta,id=m.id
    const issue=()=>host.crypto.randomUUID()
    const db=await Workspace.open(host.indexedDB,this.workspace,v,now,host.crypto.subtle)
    const controller=new AbortController(),signal=controller.signal
    let gateway:Gateway|undefined,life:Lifecycle|undefined
    let meter:FocusMeter|undefined,end:number=ZERO,panel:HTMLElement|undefined
    let release:(()=>void)|undefined,expire:(()=>void)|undefined
    let frame:(()=>void)|undefined,laser:LaserPath|undefined,tape:MaskTool|undefined
    const stop=()=>{
      if(signal.aborted)return
      controller.abort();panel?.remove()
      expire?.();frame?.();laser?.close();tape?.close()
      gateway?.revoke();release?.()
      this.running.delete(id);this.state(id,false)
      if(life)void life.suspend('disabled').finally(()=>life?.dispose()).catch(()=>{})
      db.close()
    }
    try{
      let guard=this.breakers.get(id)
      if(!guard){
        // Fencing closes the active session DB before quarantine is persisted.
        guard=await Breaker.open(m.digest,{update:async change=>{
          const journal=await Workspace.open(host.indexedDB,this.workspace,v,now,host.crypto.subtle)
          try{return await new RestartJournal(journal,id).update(change)}
          finally{journal.close()}
        }},now,()=>Date.now(),()=>this.disable(id))
        this.breakers.set(id,guard)
      }
      if(!guard.ratio||view.scope.signal.aborted)throw Error('Blocked')
      let plan=false,cover=false,inverse=false
      const vault=new Vault(db,id,view.writer?.header.doc??'scratch')
      const ports:HostPorts={issue,
        get:async key=>await vault.get(key)??null,
        put:(args,r)=>vault.cas({...args,identity:r.principal.sessionId+'-'+r.key},()=>{
          r.check();return !signal.aborted
        }),
        schedule:(ms,callback)=>wakeDeadline(ms,()=>{if(!signal.aborted){callback();this.events.drain()}}),
        deadline:at=>{
          if(m.entry!=='focus'||meter)throw Error('CAP_DENIED')
          end=at
          meter=new FocusMeter(view.root.querySelector<HTMLElement>('[data-action-id=focusMeter]')!,end,now,signal)
        },
        deliver:topic=>{if(topic==='timer.elapsed')meter?.finish()},
        register:(cap,spec)=>{
          if(m.entry==='tape'){
            if(cap==='scene.objects.register'&&spec.id==='cover'&&spec.fallback==='covered'&&!cover){
              cover=true;return ()=>{cover=false}
            }
            if(cap==='commands.register'&&spec.id==='applyTape'&&spec.inverse==='uncover'&&!inverse){
              inverse=true;return ()=>{inverse=false}
            }
            if(!view.writer||!cover||!inverse||cap!=='tools.register'||spec.id!=='tape'||spec.kernel!=='mask'||spec.output!=='sealed'||tape)throw Error('CAP_DENIED')
            tape=new MaskTool(view.covers,view.cam,view.tools,cfg,v,active=>this.slots.update(id,'tapeButton','Tape',active))
            frame=app.frames.listen(view.scope,()=>tape?.present())
            return ()=>tape?.close()
          }
          if(m.entry!=='laser'||cap!=='tools.register'||spec.id!=='laser'||spec.kernel!=='path'||spec.output!=='transient'||plan)throw Error('CAP_DENIED')
          plan=true
          return ()=>{plan=false}
        },
        draw:(_,x)=>{
          if(!plan||laser||x.view!=='laser'||!Array.isArray(x.vectors)||x.vectors.length)throw Error('CAP_DENIED')
          const count=Math.min(limits.maxOverlayPrimitives,m.budgetRequests.maxOverlayPrimitives!)
          laser=new LaserPath(view.root,v,view.tools,cfg,count,now,active=>this.slots.update(id,'laserButton','Laser pointer',active))
          frame=app.frames.listen(view.scope,()=>laser?.present())
        },
        slot:x=>this.slots.mount(id,x,action=>{
          if(view.active()||!gateway?.active||!guard.ratio)return
          if(action==='laserButton')laser?.toggle()
          if(action==='tapeButton')tape?.toggle()
        })}
      const install=(owner:Binding)=>{
        const services=new HostServices(ports,this.events,now)
        const route=new Gateway(owner,m.capabilities,m.capabilities,{
          execute:r=>services.execute(r),dispose:()=>services.dispose(),denied:()=>!guard.ratio,
          observed:(_,start,input,output,reason)=>{
            this.calls++
            app.trace.rpc(index,snapshot.epoch,!!m.widgetType,this.calls,start,now(),input,output,!!reason)
          }
        },now,v)
        gateway=route
        release=app.inspector.attach(index,{name:m.displayName,guard,rights:()=>route.active?route.rights:[],
          usage:()=>({disk:null,stickers:null,leases:services.leases,revision:cfg.active.generation})})
        this.running.set(id,stop)
        return route
      }
      if(m.widgetType){
        if(id!==studyId||!bundle.source)throw Error('CAP_DENIED')
        const doc=view.root.ownerDocument,media=host.matchMedia('(prefers-color-scheme: dark)')
        const progress=await vault.get('progress')
        if(view.scope.signal.aborted)throw Error('Closed')
        panel=doc.createElement('section');panel.className='study-card'
        const close=doc.createElement('button')
        close.ariaLabel='Close flashcard';close.textContent='×';close.onclick=stop
        panel.append(close);view.root.append(panel)
        ports.stickers=sticker(doc,v,now)
        const theme=()=>{
          this.events.emit('theme.changed',{theme:v['ui.theme.mode']==='system'?(media.matches?'dark':'light'):v['ui.theme.mode']})
          this.events.drain()
        }
        media.addEventListener('change',theme,{signal})
        this.widgets.open(panel,{id,doc:view.writer?.header.doc??'scratch',kind:'html-widget',execution:'opaque-frame',
          widgetType:m.widgetType,revision:snapshot.epoch,capabilities:m.capabilities,source:bundle.source},
          ()=>this.pending.has(id),(binding,deliver)=>{
            ports.deliver=(topic,data)=>{if(topic==='theme.changed')deliver(String(data.theme))}
            const route=install(binding)
            return route
          },signal,progress?.rev??ZERO,stop)
        this.state(id,true);return
      }
      const route=install({callerType:'plugin-1p',callerId:id,sessionId:issue(),epoch:snapshot.epoch})
      const values:Record<string,SettingValue>={}
      visit(m.settings??[],validationSlice(now),s=>{values[s.key]=cfg.active.details.get(s.key)!.effective})
      const client=route.facade()
      const attempt=++this.serial
      try{
        const began=now()
        const open=bundle.open((cap,op,x,key,abort)=>client.call(cap,op,x,key,abort),values,signal)
        // Only synchronous activation is charged here. Awaited RPC is measured separately.
        const timed=guard.usage(now()-began,limits.hookTimeoutMs,attempt)
        life=await open
        await timed
      }catch(error){
        if(!signal.aborted)await guard.fault('error',attempt)
        throw error
      }
      if(signal.aborted||view.scope.signal.aborted){await life.dispose();throw Error('Closed')}
      // RPC expires independently at maxLeaseMs. Only the already armed host meter can outlive that boundary.
      expire=wakeDeadline(limits.maxLeaseMs+Math.max(ZERO,end-now()),stop)
      this.state(id,true)
    }catch(error){stop();throw error}
  }
}
