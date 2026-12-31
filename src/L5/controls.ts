import {ZERO,ONE,PCT,defs,TOUCH_ANDROID,POINT_MIN,POINT_MAX,type Values} from '../L1/generated/registry.js'
import {visit,validationSlice,type Clock} from '../L1/bounds.js'
import type {Scope} from '../L1/scope.js'
import {craft} from './craft.js'
import {inkStyle,widthKey,type Tool} from '../L3/ink.js'
// Only reviewed host kernels implement this interface. No guest code receives input.
export interface ToolRoute {
  begin(e:PointerEvent):void
  move(e:PointerEvent):void
  finish(e:PointerEvent):void
  cancel():void
  deselect():void
}
type Instrument=Tool|'erase'
import {wakeDeadline} from '../L1/scheduler.js'
export class Tools {
  guide:((p:{x:number;y:number})=>{x:number;y:number})|undefined
  route:ToolRoute|undefined
  selected:Instrument
  private readonly chooseTool:(tool:Instrument)=>void
  private readonly refresh:()=>void
  private readonly feedback:HTMLElement
  private hide:(()=>void)|undefined
  private readonly showSize:()=>void
  color:string
  eraseMode:Values['tools.eraser.mode']
  private alpha=new Map<string,number>()
  private widths=new Map<string,number>()
  constructor(private readonly v:Values,doc:Document,host:Window,root:HTMLElement,scope:Scope,now:Clock,android:boolean,
    private readonly fit:()=>number=()=>ONE){
    this.selected=v['tools.ink.defaultTool']
    this.eraseMode=v['tools.eraser.mode']
    const dark=v['ui.theme.mode']==='dark'||v['ui.theme.mode']==='system'&&host.matchMedia('(prefers-color-scheme:dark)').matches
    const theme=root.style
    this.color=dark?v['ui.theme.inkDark']:v['ui.theme.inkLight']
    theme.setProperty('--ink',this.color)
    theme.setProperty('--sheet',dark?v['ui.theme.paperDark']:v['ui.theme.paperLight'])
    theme.setProperty('--target',Math.max(v['ui.ux.touchTargetPx'],android?TOUCH_ANDROID:ZERO)+'px')
    theme.setProperty('--fill',String(v['ui.ux.iconFillPct']/PCT))
    theme.setProperty('--gap',v['ui.ux.spacingPx']+'px')
    theme.setProperty('--accent',v['ui.theme.accent'])
    theme.setProperty('--duration',(v['ui.motion.enabled']&&v['ui.motion.reducedMotion']!=='reduce'?
      v['ui.motion.durationMs']*v['ui.motion.durationMultiplier']:ZERO)+'ms')
    theme.fontSize=v['ui.theme.fontScale']+'rem'
    craft(root,v,dark)
    const signal=scope.signal,dock=root.querySelector<HTMLElement>('.dock')!,dialog=root.querySelector('dialog')!
    dock.dataset.layout=v['ui.ux.toolbarLayout']
    const width=dialog.querySelector<HTMLInputElement>('[name=width]')!
    const number=dialog.querySelector<HTMLInputElement>('#tool-number')!
    const opacity=dialog.querySelector<HTMLInputElement>('[name=opacity]')!
    const feedback=this.feedback=dock.querySelector<HTMLElement>('.tip-feedback')!
    const value=feedback.querySelector<HTMLElement>('.tip-value')!
    const caption=feedback.querySelector<HTMLElement>('.tip-kind')!
    scope.own(()=>this.hide?.())
    this.showSize=()=>{
      this.hide?.()
      this.hide=wakeDeadline(v['ui.ux.brushReadoutMs'],()=>this.dismissSize())
      feedback.classList.add('visible')
    }
    const sample=dialog.querySelector<HTMLElement>('.tip-preview')!
    const list=Array.from(dock.querySelectorAll<HTMLButtonElement>('[data-tool]'))
    const modeButtons=Array.from(dialog.querySelectorAll<HTMLButtonElement>('[data-erase]'))
    const modeHelp={
      point:'Erase just the ink inside the circle.',
      stroke:'Remove each whole stroke the circle touches.',
      segment:'Remove ink up to the nearest crossings or stroke ends.'
    }
    const g=validationSlice(now)
    const instrument=(b:HTMLElement)=>b.dataset.tool==='pen'?'ball':b.dataset.tool as Instrument
    let current=list[ZERO]!
    const refresh=()=>{
      const erase=this.selected==='erase',size=String(this.size)
      const title=current.ariaLabel??'Tool'
      const kind=erase?'Diameter':'Width'
      const label=erase?this.eraseMode:''
      current.setAttribute('aria-description',kind+' '+size+(erase?' · '+label:'')+'. Tap again for settings.')
      feedback.classList.toggle('erasing',erase)
      caption.textContent=erase?label:title
      value.textContent=size
      feedback.style.setProperty('--tip-width',size+'px')
      feedback.style.setProperty('--tone',this.color)
      dialog.querySelector('h2')!.textContent=title
      dialog.querySelector('label')!.textContent=kind
      number.value=width.value=size
      dialog.querySelector<HTMLElement>('.tool-opacity')!.hidden=erase
      dialog.querySelector<HTMLElement>('.erase-options')!.hidden=!erase
      dialog.querySelector('p')!.textContent=modeHelp[this.eraseMode]
      visit(modeButtons,validationSlice(now),b=>b.ariaPressed=String(b.dataset.erase===this.eraseMode))
      opacity.value=String(Math.round(this.style(ZERO).opacity*PCT))
      dialog.querySelector('output')!.value=opacity.value+'%'
      sample.classList.toggle('erasing',erase)
      sample.style.setProperty('--tip-width',size+'px')
      sample.style.setProperty('--tone',erase?'var(--accent)':this.color)
      sample.style.setProperty('--strength',erase?'1':String(opacity.valueAsNumber/PCT))
    }
    this.refresh=refresh
    const open=()=>{
      this.route?.deselect()
      const {min,max,step}=this.bounds()
      visit([width,number],validationSlice(now),field=>{
        field.min=String(min);field.max=String(max);field.step=String(step)
      })
      this.dismissSize()
      refresh();dialog.showModal()
    }
    opacity.min=String(ONE);opacity.max=String(PCT)
    opacity.oninput=()=>{this.alpha.set(this.selected,opacity.valueAsNumber/PCT);refresh()}
    dialog.addEventListener('close',this.showSize,{signal})
    visit(modeButtons,g,b=>b.onclick=()=>{
      this.eraseMode=b.dataset.erase as Values['tools.eraser.mode'];refresh()
    })
    const choose=(b:HTMLButtonElement)=>{
      current=b;this.selected=instrument(b)
      visit(list,validationSlice(now),item=>item.ariaPressed=String(item===b))
      refresh()
    }
    this.chooseTool=tool=>visit(list,validationSlice(now),b=>{if(instrument(b)===tool)choose(b)})
    visit(list,g,b=>{
      if(instrument(b)===this.selected)choose(b)
      b.setAttribute('aria-haspopup','dialog')
      b.addEventListener('click',()=>{
        if(this.route)this.route.deselect()
        else if(b===current){open();return}
        choose(b);this.showSize()
      },{signal})
    })
    width.oninput=()=>this.resize(width.valueAsNumber)
    number.onfocus=()=>number.select()
    const typed=()=>Number.isFinite(number.valueAsNumber)?this.resize(number.valueAsNumber):refresh()
    number.onchange=typed
    dialog.querySelector('form')!.onsubmit=()=>{typed()}
    dialog.addEventListener('click',e=>{
      const b=dialog.getBoundingClientRect()
      if(e.target===dialog&&(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)){e.preventDefault();dialog.close()}
    },{signal})
    const palette=dock.querySelector('.wells')!
    const colors=[this.color,v['ui.theme.swatch2'],v['ui.theme.swatch3'],v['ui.theme.swatch4'],v['ui.theme.swatch5']]
    visit(colors,g,(color,i)=>{
      const b=doc.createElement('button')
      b.ariaLabel='Ink '+(i+ONE);b.ariaPressed=String(i===ZERO)
      b.style.setProperty('--tone',color);b.append(doc.createElement('span'));palette.append(b)
      b.addEventListener('click',()=>{
        this.color=b.style.getPropertyValue('--tone')||color
        refresh()
        visit(Array.from(palette.children),validationSlice(now),item=>item.ariaPressed=String(item===b))
      },{signal})
    })
  }
  // Carry overrides only. Untouched tools keep the destination page's defaults.
  snapshot(){
    return {selected:this.selected,erase:this.eraseMode,widths:new Map(this.widths),alpha:new Map(this.alpha)}
  }
  restore(state:ReturnType<Tools['snapshot']>){
    this.widths=state.widths;this.alpha=state.alpha;this.eraseMode=state.erase
    this.chooseTool(state.selected);this.dismissSize()
  }
  dismissSize(){
    this.hide?.();this.hide=undefined
    this.feedback.classList.remove('visible')
  }
  get size(){return this.widths.get(this.selected)??this.v[widthKey(this.selected)]}
  // The dial is calibrated at the displayed 100%. Store the converted width
  // with the stroke so replay on another screen uses the original geometry.
  get documentSize(){return this.size/(this.fit()||ONE)}
  get nibAngle(){return this.v['render.inkVisuals.nibAngle']}
  private bounds(){
    const def=defs[widthKey(this.selected)]
    if(this.selected!=='erase')return def
    const inherited=this.v['tools.eraser.diameter']
    return {min:Math.min(POINT_MIN,inherited),max:Math.max(POINT_MAX,inherited),step:def.step}
  }
  setColor(color:string){this.color=color;this.refresh()}
  private resize(next:number){
    const {min,max,step}=this.bounds()
    const clamped=Math.min(max!,Math.max(min!,Math.round(next/step!)*step!))
    this.widths.set(this.selected,Math.round(clamped*PCT)/PCT)
    this.refresh()
  }
  nudge(direction:number){
    this.resize(this.size+direction*defs[widthKey(this.selected)].step!)
    this.showSize()
  }
  style(seed:number,fit=this.fit()||ONE){
    const tool=this.selected==='erase'?'ball':this.selected
    const style=inkStyle(this.v,tool,this.color,seed)
    style.width=(this.widths.get(tool)??style.width)/fit
    style.opacity=this.alpha.get(tool)??style.opacity
    return style
  }
}
