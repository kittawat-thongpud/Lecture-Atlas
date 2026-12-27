import {type ExtensionSettings,type LocalPatch,type SettingValue,Segment} from '../L1/config.js'
import {type ScopeName,spec,ONE,ZERO} from '../L1/generated/registry.js'
import {visit,validationSlice,type Clock} from '../L1/bounds.js'
import {limits} from '../L1/generated/extensions.js'
interface Switches {enabled(id:string):boolean;enable(id:string):Promise<void>;disable(id:string):void}
import type {mount} from './view.js'

type Studio=Awaited<ReturnType<typeof mount>>
export class PluginSettings {
  private providers=new Map<string,ExtensionSettings>()
  private changes=new Map<string,LocalPatch[]>()
  register(settings:ExtensionSettings){
    if(this.providers.has(settings.id)||this.providers.size>=limits.maxInstalledPlugins)throw Error('Provider conflict')
    this.providers.set(settings.id,settings)
    return ()=>{settings.cancel();this.changes.delete(settings.id);this.providers.delete(settings.id)}
  }
  refresh=()=>{}
  install(doc:Document,main:HTMLDialogElement,studio:()=>Studio,now:Clock,host:()=>Switches,simple=false){
    const create=<T extends keyof HTMLElementTagNameMap>(kind:T,text='')=>{
      const el=doc.createElement(kind);el.textContent=text;return el
    }
    const launch=create('button','Plugins')
    main.querySelector('.config-bar')!.append(launch)
    const panel=create('dialog'),body=create('section'),region=create('div'),output=create('output')
    panel.className='plugin-settings'
    panel.setAttribute('aria-label','Plugin settings')
    const close=create('button','Done'),title=create('h2','Plugins')
    const provider=create('select'),category=create('select'),scope=create('select')
    provider.ariaLabel='Plugin';category.ariaLabel='Plugin category';scope.ariaLabel='Override scope'
    const inspect=create('button','Runtime inspector')
    inspect.onclick=()=>studio().services.inspector.open(doc,inspect)
    const toggle=create('button')
    body.append(title,inspect,provider,toggle,category,scope,region,output,close);panel.append(body)
    if(simple){
      title.textContent='Extensions';panel.ariaLabel='Extensions'
      inspect.hidden=scope.hidden=category.hidden=true
    }
    doc.body.append(panel)
    const add=(target:HTMLSelectElement,text:string,id=text)=>{
      const o=create('option',text);o.value=id;target.add(o)
    }
    visit(spec.scopeOrder,validationSlice(now),name=>add(scope,name))
    scope.value='UserGlobal'
    const current=()=>this.providers.get(provider.value)
    let stop:(()=>void)|undefined
    this.refresh=()=>{
      toggle.hidden=!current()
      toggle.textContent=host().enabled(provider.value)?'Disable':'Enable'
    }
    toggle.onclick=async()=>{
      const app=current()
      if(!app)return
      toggle.disabled=true
      try{
        if(host().enabled(app.id))host().disable(app.id)
        else await host().enable(app.id)
        output.value=host().enabled(app.id)?'Enabled':'Disabled'
      }catch{output.value=simple?'Could not start this extension.':'Could not enable. Check the runtime inspector.'}
      finally{toggle.disabled=false;this.refresh()}
    }
    const render=()=>{
      this.refresh()
      const app=current(),level=scope.value as ScopeName
      const model=app?.active??Segment.budgets(studio().snapshot.effective,[],now)
      region.replaceChildren()
      if(simple&&!app)return
      visit(model.settings,validationSlice(now),d=>{
        if(!simple&&d.category!==category.value||simple&&!d.label)return
        const info=model.details.get(d.key)!
        const label=create('label',d.label??d.key)
        const field=d.type==='enum'?create('select'):create('input')
        if(field instanceof HTMLSelectElement)visit(d.options!,validationSlice(now),s=>add(field,s))
        else{
          field.type=d.type==='boolean'?'checkbox':d.type==='color'?'color':'number'
          if(field.type==='number'){field.min=String(d.min);field.max=String(d.max);field.step=String(d.step)}
          field.checked=info.requested===true
        }
        field.value=String(info.requested)
        const editable=app&&spec.scopeOrder.indexOf(level)>=spec.scopeOrder.indexOf('UserGlobal')&&d.inheritableScopes.includes(level)
        field.disabled=!editable||!!stop
        const summary=create('small','Requested '+info.requested+' · Effective '+info.effective+' '+d.unit+' · From '+info.originScope+
          ' · '+(info.constraint??'No constraint')+' · '+info.jitterImpact+' · '+(info.hotReloadable?'Next tick':'Drain first'))
        label.append(field)
        if(!simple)label.append(summary)
        region.append(label)
        const apply=(value?:SettingValue)=>{
          if(!app||stop||!editable)return
          const next:LocalPatch[]=[]
          visit(spec.scopeOrder,validationSlice(now),name=>{
            visit(this.changes.get(app.id)??[],validationSlice(now),x=>{
              if(x.scope===name&&(x.scope!==level||x.key!==d.key))next[next.length]=x
            })
            if(name===level&&value!==undefined)next[next.length]={key:d.key,scope:level,value}
          })
          try{app.propose(next)}catch{output.value=simple?'Check the selected value.':'Check value and scope';return}
          const view=studio()
          output.value=simple?'Applying…':'Pending · waiting for a safe tick'
          stop=view.services.frames.listen(view.scope,()=>{
            if(app.tick(view.active()||!!view.writer?.outstanding||!!view.metrics().queue)){
              stop?.();stop=undefined;this.changes.set(app.id,next)
              output.value='Applied';panel.dispatchEvent(new Event('published'))
              if(simple&&d.type==='color'&&typeof value==='string')panel.dispatchEvent(new CustomEvent('applied-color',{detail:value,bubbles:true}))
            }
          })
        }
        field.onchange=()=>apply(field instanceof HTMLInputElement?
          field.type==='checkbox'?field.checked:field.type==='number'?field.valueAsNumber:field.value:field.value)
        if(editable&&!simple){const reset=create('button','Reset to inherited');reset.onclick=()=>apply();region.append(reset)}
      })
    }
    const categories=()=>{
      category.replaceChildren()
      const rows=current()?.settings??Segment.budgets(studio().snapshot.effective,[],now).settings
      const seen=new Set<string>()
      visit(rows,validationSlice(now),x=>{if(!seen.has(x.category)){seen.add(x.category);add(category,x.category)}})
      render()
    }
    launch.onclick=()=>{
      panel.style.cssText=simple?studio().root.style.cssText:main.style.cssText
      provider.replaceChildren()
      visit(Array.from(this.providers.values()),validationSlice(now),x=>add(provider,x.name,x.id))
      if(!simple){add(provider,'Core ceilings','');provider.value=''}
      categories();panel.showModal()
    }
    panel.addEventListener('published',render)
    provider.onchange=categories;category.onchange=scope.onchange=render
    close.onclick=()=>panel.close()
    panel.onclick=e=>{if(e.target===panel)panel.close()}
    panel.onclose=()=>{
      stop?.();stop=undefined
      visit(Array.from(this.providers.values()),validationSlice(now),x=>x.cancel())
      output.value='';launch.focus()
    }
    return ()=>launch.click()
  }
}
