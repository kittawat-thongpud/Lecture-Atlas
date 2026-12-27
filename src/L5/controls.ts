import {ZERO,ONE,PCT,defs,TOUCH_ANDROID,type Values} from '../L1/generated/registry.js'
import {visit,validationSlice,type Clock} from '../L1/bounds.js'
import type {Scope} from '../L1/scope.js'
import {craft} from './craft.js'
import {inkStyle,type Tool} from '../L3/ink.js'
// Only reviewed host kernels implement this interface. No guest code receives input.
export interface ToolRoute {
  begin(e:PointerEvent):void
  move(e:PointerEvent):void
  finish(e:PointerEvent):void
  cancel():void
  deselect():void
}
export class Tools {
  guide:((p:{x:number;y:number})=>{x:number;y:number})|undefined
  route:ToolRoute|undefined
  selected:Tool|'erase'='ball'
  color:string
  eraseMode:Values['tools.eraser.mode']
  private alpha=new Map<string,number>()
  private widths=new Map<string,number>()
  constructor(private readonly v:Values,doc:Document,host:Window,root:HTMLElement,scope:Scope,now:Clock,android:boolean){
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
    const input=dialog.querySelector('input')!,output=dialog.querySelector('output')!
    const opacity=doc.createElement('input'),mode=doc.createElement('select')
    const alphaLabel=doc.createElement('label'),modeLabel=doc.createElement('label')
    opacity.type='range';opacity.min=String(ONE);opacity.max=String(PCT)
    alphaLabel.textContent='Opacity';alphaLabel.append(opacity)
    modeLabel.textContent='Erase';modeLabel.append(mode)
    visit(['point','stroke','segment'],validationSlice(now),kind=>mode.add(new Option(kind,kind)))
    mode.value=this.eraseMode
    mode.onchange=()=>this.eraseMode=mode.value as Values['tools.eraser.mode']
    opacity.oninput=()=>this.alpha.set(this.selected,opacity.valueAsNumber/PCT)
    output.after(alphaLabel,modeLabel)
    const list=Array.from(dock.querySelectorAll<HTMLButtonElement>('[data-tool]'))
    const g=validationSlice(now)
    visit(list,g,b=>b.addEventListener('click',()=>{
      const tool=b.dataset.tool==='pen'?'ball':b.dataset.tool as Tool|'erase'
      if(this.route)this.route.deselect()
      else if(tool===this.selected){
        dialog.querySelector('h2')!.textContent=b.ariaLabel
        const key=tool==='erase'?'tools.eraser.diameter':tool==='marker'?'tools.ink.markerWidth':
          tool==='pencil'?'tools.ink.pencilWidth':tool==='brush'?'tools.ink.brushWidth':'tools.ink.width'
        input.min=String(defs[key].min);input.max=String(defs[key].max);input.step=String(defs[key].step)
        output.value=input.value=String(this.widths.get(tool)??v[key])
        alphaLabel.hidden=tool==='erase';modeLabel.hidden=tool!=='erase'
        opacity.value=String(this.style(ZERO).opacity*PCT)
        dialog.showModal();return
      }
      {
        this.selected=tool
        visit(list,validationSlice(now),item=>item.ariaPressed=String(item===b))
      }
    },{signal}))
    input.addEventListener('input',()=>{this.widths.set(this.selected,input.valueAsNumber);output.value=input.value},{signal})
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
        visit(Array.from(palette.children),validationSlice(now),item=>item.ariaPressed=String(item===b))
      },{signal})
    })
  }
  nudge(direction:number){
    const tool=this.selected,key=tool==='erase'?'tools.eraser.diameter':tool==='marker'?'tools.ink.markerWidth':tool==='brush'?'tools.ink.brushWidth':tool==='pencil'?'tools.ink.pencilWidth':'tools.ink.width'
    const {min,max,step}=defs[key]
    const value=Math.min(max!,Math.max(min!,(this.widths.get(tool)??this.v[key])+direction*step!))
    this.widths.set(tool,value);return String(Math.round(value*PCT)/PCT)
  }
  get diameter(){return this.widths.get('erase')??this.v['tools.eraser.diameter']}
  style(seed:number){
    const style=inkStyle(this.v,this.selected==='erase'?'ball':this.selected,this.color,seed)
    style.width=this.widths.get(this.selected)??style.width
    style.opacity=this.alpha.get(this.selected)??style.opacity
    return style
  }
}
