import {MS,ONE,ZERO,TWO} from '../L1/generated/registry.js'
import {limits,wire} from '../L1/generated/extensions.js'
import type {Breaker} from '../L1/breaker.js'
import type {WorkerBroker} from '../L1/leases.js'
import {validationSlice,visit,type Clock} from '../L1/bounds.js'
import {cadence,distribution} from '../L1/attribution.js'
import {wakeDeadline} from '../L1/scheduler.js'
import type {Sidecar} from '../L1/trace.js'

interface Source {
  name:string;guard:Breaker;rights:()=>readonly string[]
  usage:()=>{disk:number|null;stickers:number|null;leases:number;revision:number}
}
export class Inspector {
  private readonly sources=new Map<number,Source>()
  constructor(private readonly trace:Sidecar,private readonly workers:WorkerBroker,private readonly now:Clock){}
  attach(slot:number,source:Source){
    if(!this.trace.guests[slot]||this.sources.has(slot))throw Error('Inspector capacity')
    this.trace.guests[slot]!.activate()
    this.sources.set(slot,source)
    return ()=>{this.sources.delete(slot)}
  }
  snapshot(){
    const core=this.trace.core.snapshot(this.now),storage=this.trace.storage.snapshot(this.now)
    const candidates=[]
    const g=validationSlice(this.now)
    for(let slot:number=ZERO;slot<this.trace.guests.length&&g.take();slot++){
      const p=this.sources.get(slot)
      if(!p)continue
      const data=this.trace.guests[slot]!.snapshot(this.now),occupied:number[]=[],rtt:number[]=[]
      visit(data.rows,g,r=>{
        if(r.ipcRoundTripMs!==null)rtt[rtt.length]=r.ipcRoundTripMs
        if(!r.threadId&&!r.clockDomain&&r.ownerId===slot+TWO&&r.parentSpanId===null)occupied[occupied.length]=r.elapsedMs
      })
      candidates[candidates.length]={slot,elapsed:distribution(occupied,this.now),rpc:distribution(rtt,this.now),
        grade:data.incomplete?'incomplete':'correlation only',cpuMs:null,loss:data.loss,...p.usage(),state:p.guard.state}
    }
    const broker=this.workers
    return {version:wire.traceVersion,frameSource:'callbackProxy',missedPresent:null,cpuMs:null,
      core:cadence(core.rows,this.now),loss:core.loss+storage.loss,candidates,
      workers:{reserved:broker.writers,storage:broker.count('storage'),render:broker.count('render'),guest:broker.count('plugin')}}
  }
  open(doc:Document,trigger:HTMLElement){
    const create=<T extends keyof HTMLElementTagNameMap>(name:T,text='')=>{
      const element=doc.createElement(name);element.textContent=text;return element
    }
    const dialog=create('dialog'),body=create('section'),headline=create('p'),notice=create('output')
    const done=create('button','Done'),save=create('button','Export redacted')
    dialog.className='plugin-settings inspector';dialog.ariaLabel='Runtime inspector'
    body.append(create('h2','Top jitter offenders'),headline,notice)
    const fmt=(n:number|null)=>n===null?'—':n.toFixed(TWO)
    const bars=new Map<number,(s:ReturnType<Inspector['snapshot']>['candidates'][number])=>void>()
    visit(Array.from(this.sources.entries()),validationSlice(this.now),([slot,source])=>{
      const group=create('section'),info=create('p'),grants=create('small'),actions=create('div')
      const meter=(label:string,max:number)=>{
        const title=create('label',label),bar=create('meter')
        bar.max=max;title.append(bar);group.append(title)
        return (v:number|null)=>{bar.hidden=v===null;bar.value=v??ZERO;title.title=v===null?'Unavailable':v+' / '+max+' bytes'}
      }
      group.append(create('h3',source.name),info,grants)
      const disk=meter('Storage',limits.maxPluginTotalBytes),stickers=meter('Stickers',limits.maxStickerStoreBytes)
      bars.set(slot,c=>{
        const d=c.elapsed
        info.textContent=c.state+' · '+source.guard.reason+' · '+c.grade+' · elapsed p50 / p95 / p99 ms '+
          [fmt(d.p50),fmt(d.p95),fmt(d.p99)].join(' / ')+' · n '+d.n+' · leases '+c.leases+' · revision '+c.revision
        grants.textContent=source.rights().join(' · ')||'No grants'
        disk(c.disk);stickers(c.stickers)
      })
      const entries=[['Pause','pause'],['Throttle','soft'],['Revoke','revoke'],['Quarantine','manual']] as const
      visit(entries,validationSlice(this.now),([label,kind])=>{
        const b=create('button',label)
        b.onclick=()=>{
          void source.guard.fault(kind,ONE).then(()=>{notice.value=source.guard.state},()=>{notice.value='Blocked · persistence failed'})
        }
        actions.append(b)
      })
      group.append(actions);body.append(group)
    })
    let cancel:(()=>void)|undefined
    const update=()=>{
      if(!dialog.open)return
      const snap=this.snapshot(),w=snap.workers
      headline.textContent='Callback proxy · CPU unavailable · jitter p95 '+fmt(snap.core.p95)+' ms · loss '+snap.loss+
        ' · Storage '+w.storage+' / '+w.reserved+' reserved · Render '+w.render+' · Guests '+w.guest
      visit(snap.candidates,validationSlice(this.now),c=>bars.get(c.slot)?.(c))
      cancel=wakeDeadline(MS/limits.hudRefreshHz,()=>dialog.dispatchEvent(new Event('refresh')))
    }
    save.onclick=()=>{
      const a=create('a')
      a.href=URL.createObjectURL(new Blob([JSON.stringify(this.snapshot())],{type:'application/json'}))
      a.download='runtime-redacted.json';a.click();URL.revokeObjectURL(a.href)
    }
    dialog.addEventListener('refresh',update)
    done.onclick=()=>dialog.close()
    dialog.onclick=e=>{if(e.target===dialog)dialog.close()}
    dialog.onclose=()=>{cancel?.();dialog.remove();trigger.focus()}
    body.append(save,done);dialog.append(body);doc.body.append(dialog);dialog.showModal();update()
  }
}
