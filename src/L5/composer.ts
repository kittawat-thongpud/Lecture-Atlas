import {ZERO,ONE,defs,ids,spec,type Id,type ScopeName} from '../L1/generated/registry.js'
import {visit,validationSlice} from '../L1/bounds.js'
import {ComposerModel,preferenceStore,type Change} from '../L1/preferences.js'
import {native} from './native.js'
import {reading,type OpenPdf} from './reader.js'
import {Pilots,type Bundle} from './pilots.js'
import {PluginSettings} from './plugin-settings.js'
import {mount} from './view.js'

export async function boot(doc:Document,host:Window,openPdf:OpenPdf,bundles:readonly Bundle[]=[],opts?:{
  backing?:import('./surfaces.js').InkBacking|undefined
  application?:import('./application.js').Application
  page:string;key:string;size:{width:number;height:number};setup:ReturnType<typeof native>
  ready:(view:Awaited<ReturnType<typeof mount>>)=>void;fail:(e:unknown)=>void
}){
  const address={workspace:'local',doc:opts?.page??'canvas'},now=()=>host.performance.now()
  const setup=opts?.setup??native(host,now)
  const db=preferenceStore(host.indexedDB,address.workspace,address.doc)
  const data=await db.load()
  const reader=reading(doc,host,openPdf,now,setup.savePng,opts?.key)
  let view=await mount(doc,host,{address,...(opts?{size:opts.size,fail:opts.fail,...(opts.backing?{backing:opts.backing}:{}),...(opts.application?{application:opts.application}:{})}:{}),config:data.layers,commit:reader.commit,moved:reader.moved})
  let openTools=await reader.attach(view,!!opts)
  const model=new ComposerModel(view.context,data,now)
  doc.body.append(doc.querySelector<HTMLTemplateElement>('#settings')!.content.cloneNode(true))
  const dialog=doc.querySelector<HTMLDialogElement>('#composer')!
  const plugins=new PluginSettings()
  const prepare=()=>new Pilots(view,plugins,bundles,now,address.workspace,()=>plugins.refresh())
  let pilots=prepare()
  const extensions=plugins.install(doc,dialog,()=>view,now,()=>pilots,!!opts)
  const get=<T extends HTMLElement=HTMLElement>(q:string)=>dialog.querySelector<T>(q)!
  const btn=(k:string)=>get<HTMLButtonElement>('[data-'+k+']')
  const select=(k:string)=>get<HTMLSelectElement>('[data-'+k+']')
  const scope=select('scope'),category=select('category'),source=select('source'),impact=select('impact')
  const search=get<HTMLInputElement>('[type=search]'),status=get<HTMLOutputElement>('[role=status]')
  const list=get('[data-list]'),preview=get('[data-preview]'),field=get('label[data-field]')
  const currentScope=()=>scope.value as ScopeName
  const message=(t:string)=>{if(status.value!==t)status.value=t}
  const error=(e:unknown)=>message(e instanceof Error?e.message:String(e))
  const categories=new Set<string>()
  const option=(s:HTMLSelectElement,value:string,text=value)=>{
    const o=doc.createElement('option');o.value=value;o.textContent=text;s.add(o)
  }
  visit(spec.scopeOrder,validationSlice(now),s=>option(scope,s))
  scope.value='UserGlobal'
  visit(ids,validationSlice(now),id=>categories.add(String(defs[id].category)))
  option(category,'','All categories')
  visit(Array.from(categories),validationSlice(now),s=>option(category,s))
  category.value='tools.ink'
  let id:Id='tools.ink.width',epoch=ZERO as number,revision=data.revision
  let editor:HTMLInputElement|HTMLSelectElement,trigger:HTMLButtonElement,writing=false
  let stop:(()=>void)|undefined
  const detail=()=>{
    const d=defs[id],active=model.session.active,info=active.inspect(id),at=model.read(currentScope(),id)
    epoch=active.epoch
    preview.hidden=true
    get('h3').textContent=String(d.description)
    get('[data-id]').textContent=id
    const dl=get('dl');dl.replaceChildren()
    const row=(name:string,value:unknown)=>{
      const term=doc.createElement('dt'),desc=doc.createElement('dd')
      term.textContent=name;desc.textContent=String(value??'—');dl.append(term,desc)
    }
    row('Effective',info.effective);row('Requested',info.requested);row('Origin',info.originScope)
    row('Preset',info.presetSource);row('Constraint',info.constraint)
    row('Impact',info.jitterImpact);row('Activation',d.hotReloadable?'Next tick':'Drain before applying')
    row('Unit',d.unit)
    if(d.min!==null)row('Range',d.min+' – '+d.max+' · step '+d.step)
    const editable=d.inheritableScopes.includes(currentScope())&&scope.selectedIndex>=spec.scopeOrder.indexOf('UserGlobal')
    if(d.type==='enum'||d.type==='boolean'){
      const menu=doc.createElement('select')
      visit(d.type==='boolean'?['true','false']:d.options,validationSlice(now),s=>option(menu,s))
      editor=menu
    }else{
      const input=doc.createElement('input')
      input.type=d.type==='color'?'color':'number'
      if(d.min!==null){input.min=String(d.min);input.max=String(d.max);input.step=String(d.step)}
      input.required=true;editor=input
    }
    editor.value=String(at??info.requested)
    editor.disabled=!editable;editor.ariaLabel='Override value'
    field.replaceChildren(editable?'Value at '+currentScope():'Read only at this scope',editor)
    btn('reset').disabled=!editable||at===undefined
    btn('try').disabled=btn('apply').disabled=!editable
  }
  const listing=()=>{
    const text=search.value.toLowerCase().trim(),fragment=doc.createDocumentFragment()
    let first:Id|undefined,found=false
    visit(ids,validationSlice(now),key=>{
      const def=defs[key]
      if(category.value&&category.value!==def.category||impact.value&&impact.value!==def.jitterImpact)return
      if(text&&!(key+' '+def.description).toLowerCase().includes(text))return
      const own=model.read(currentScope(),key)!==undefined,label=own?'Overridden':'Inherited'
      if(source.value!=='All'&&source.value!==label)return
      const button=doc.createElement('button')
      button.dataset.key=key;button.textContent=String(def.description);button.title=key+' · '+label
      button.ariaPressed=String(key===id)
      first??=key;found||=key===id
      fragment.append(button)
    })
    if(!found&&first){
      id=first
      fragment.querySelector('button')!.ariaPressed='true'
    }
    list.replaceChildren(first?fragment:'No settings match')
    get('.config-card').hidden=!first
    if(first)detail()
  }
  const change=():Change=>{
    const type=defs[id].type,s=editor.value
    if(!editor.reportValidity())throw Error('Check the allowed range')
    return {scope:currentScope(),id,value:type==='boolean'?s==='true':type==='integer'||type==='number'?Number(s):s}
  }
  const pending=()=>{
    const c=model.current,phase=model.phase,locked=!!c
    get('.config-browser').inert=scope.disabled=locked
    btn('cancel').hidden=!locked;btn('cancel').disabled=writing
    btn('retry').hidden=phase!=='retry';btn('rebase').hidden=phase!=='rebase'
    btn('undo').disabled=locked||!model.canUndo
    btn('close').disabled=writing
    if(c)message(phase+' · '+c.id+' → '+(c.value??'inherited')+' · ACKs remaining '+(view.writer?.outstanding??ZERO))
    else message('Revision '+model.data.revision+' · Changes take effect on return to canvas')
  }
  const pump=async()=>{
    if(!model.current||writing)return
    const store=view.writer,waiting=store?.outstanding??ZERO
    const before=model.phase
    await model.tick({gestures:Number(view.active()),outstandingAcks:waiting,
      leases:view.surfaces.activeLeases,fences:view.metrics().queue+view.media.depth,
      failed:!!store?.blocked,reserve:s=>s.effective['runtime.limits.maxCacheBytes']>=view.ledger.total},
      async p=>{writing=true;pending();return db.commit(p)})
    writing=false
    if(!model.current){listing();editor.focus()}
    if(before!==model.phase||model.current)pending()
    if(model.phase!=='pending'&&model.phase!=='tick'){stop?.();stop=undefined}
  }
  const schedule=()=>{
    stop?.()
    stop=view.services.frames.listen(view.scope,()=>{void pump().catch(e=>{
      stop?.();stop=undefined;writing=false;pending();error(e)
    })})
  }
  const launch=()=>{
    if(model.session.pauseDerived)void view.writer?.flush('switch').catch(error)
    pending();schedule()
  }
  const cancel=()=>{
    stop?.();stop=undefined;model.cancel();pending()
  }
  const start=(reset:boolean)=>{
    try{model.start(reset?{id,scope:currentScope()}:change(),epoch);launch()}catch(e){error(e)}
  }
  get('form').onsubmit=e=>{e.preventDefault();start(false)}
  btn('reset').onclick=()=>start(true)
  btn('undo').onclick=()=>{try{model.revert();launch()}catch(e){error(e)}}
  btn('cancel').onclick=()=>{cancel();editor.focus()}
  btn('retry').onclick=()=>{
    if(view.writer?.blocked)void view.writer.retry().catch(error)
    model.session.retry();launch()
  }
  btn('rebase').onclick=async()=>{
    try{const fresh=await db.load();if(model.current){model.rebase(fresh);launch()}}catch(e){cancel();listing();error(e)}
  }
  btn('try').onclick=()=>{
    try{
      const sample=model.fork(change()),v=sample.effective
      preview.hidden=false
      preview.style.background=v['ui.theme.mode']==='dark'?v['ui.theme.paperDark']:v['ui.theme.paperLight']
      preview.style.color=v['ui.theme.accent']
      preview.querySelector('path')!.style.strokeWidth=String(v['tools.ink.width'])
      preview.querySelector('output')!.value='Sample only · '+id+' = '+sample.inspect(id).effective
    }catch(e){preview.hidden=true;error(e)}
  }
  search.oninput=()=>{category.value='';listing()}
  category.onchange=()=>{search.value='';listing()}
  source.onchange=impact.onchange=scope.onchange=listing
  list.onclick=e=>{
    const b=(e.target as HTMLElement).closest('button')
    if(!b)return
    id=b.dataset.key as Id
    list.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false')
    b.ariaPressed='true';dialog.dataset.pane='detail';detail();get('h3').focus()
  }
  btn('back').onclick=()=>{dialog.dataset.pane='list';list.querySelector('button[aria-pressed=true]')?.scrollIntoView({block:'nearest'});search.focus()}
  const attach=()=>{
    setup.attach(view)
    opts?.ready(view)
    trigger=doc.createElement('button');trigger.ariaLabel='Settings'
    trigger.className='settings-trigger'
    const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg')
    svg.setAttribute('viewBox','0 0 24 24')
    const path=doc.createElementNS(svg.namespaceURI,'path')
    path.setAttribute('d','M4 6h4m4 0h8M4 12h10m4 0h2M4 18h2m4 0h10M8 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0m6 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0M6 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0')
    svg.append(path);trigger.append(svg)
    if(!opts)view.root.querySelector('header')!.append(trigger)
    view.root.classList.add('editor-ready')
    trigger.onclick=()=>{
      dialog.dataset.pane='list'
      dialog.style.cssText=view.root.style.cssText
      listing();pending();dialog.showModal()
    }
  }
  const close=async()=>{
    if(writing)return
    cancel()
    if(revision!==model.data.revision){
      writing=true;pending()
      try{
        await view.settle()
        await view.writer?.flush('switch')
        if(!view.writer?.saved)throw Error('Waiting for unsaved ink')
        const {x,y,zoom}=view.cam
        view.close()
        await view.writer?.closed
        view=await mount(doc,host,{address,...(opts?{size:opts.size,fail:opts.fail}:{}),application:view.services,config:model.data.layers,commit:reader.commit,moved:reader.moved})
        pilots=prepare()
        openTools=await reader.attach(view,!!opts)
        view.cam.set(zoom,{x:ZERO,y:ZERO},false);view.cam.x=x;view.cam.y=y;view.invalidate()
        revision=model.data.revision;attach()
      }catch(e){error(e);return}finally{writing=false;btn('close').disabled=false}
    }
    dialog.close();trigger.focus()
  }
  btn('close').onclick=()=>void close()
  dialog.oncancel=e=>{e.preventDefault();void close()}
  dialog.onclick=e=>{
    if(e.target!==dialog)return
    const r=dialog.getBoundingClientRect()
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)void close()
  }
  attach()
  return {get view(){return view},extensions,configure:()=>trigger.click(),openTools:(section:string)=>openTools(section),async drain(){
    if(writing||model.current||view.active())throw Error('Finish editing before switching')
    await view.settle()
    if(view.writer?.blocked)await view.writer.retry()
    await view.writer?.flush('switch')
    if(!view.writer?.saved)throw Error('Ink is not saved')
  },async dispose(){
    stop?.();view.close();await view.writer?.closed
    await reader.close();await db.close();dialog.remove();doc.querySelector('.plugin-settings')?.remove()
  }}
}
