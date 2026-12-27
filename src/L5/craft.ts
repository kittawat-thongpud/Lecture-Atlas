import {ONE,TWO,HALF,ZERO,PCT,MS,type Values} from '../L1/generated/registry.js'
import {visit,validationSlice,type Clock} from '../L1/bounds.js'
export function craft(root:HTMLElement,v:Values,dark:boolean){
  const style=root.style
  root.dataset.surface=v['ui.theme.surface']
  root.dataset.paper=v['ui.theme.paperTexture']
  root.style.colorScheme=dark?'dark':'light'
  style.setProperty('--texture',String(v['ui.theme.textureOpacity']/PCT))
  style.setProperty('--weight',String(v['ui.theme.titleWeight']))
  style.setProperty('--corner',v['ui.theme.coverRadiusPx']+'px')
  style.setProperty('--cover',v['library.gallery.coverSizePx']+'px')
  style.setProperty('--border',v['ui.ux.borderWidthPx']+'px')
  const k=v['ui.motion.springStiffness'],m=v['ui.motion.springMass'],z=v['ui.motion.springDamping']/(TWO*Math.sqrt(k*m))
  const speed=Math.min(ONE,Math.sqrt(k/m)*v['ui.motion.durationMs']/MS)
  style.setProperty('--spring','cubic-bezier('+HALF*(ONE-speed)+','+speed+','+HALF+','+Math.min(TWO,ONE+Math.max(ZERO,ONE-z)*speed)+')')
  if(!v['ui.motion.effectsEnabled'])style.setProperty('--duration',ZERO+'ms')
}
export function cover(doc:Document,title:string,date:string,source:string|undefined,x=HALF,y=HALF){
  const tile=doc.createElement('article'),image=doc.createElement('img'),box=doc.createElement('div')
  const name=doc.createElement('strong'),time=doc.createElement('time')
  tile.className='cover';name.textContent=title;time.textContent=date
  const percent=(f:number)=>Math.min(ONE,Math.max(ZERO,f))*PCT+'%'
  image.alt='';image.style.objectPosition=percent(x)+' '+percent(y)
  image.onerror=()=>image.remove()
  if(source){image.src=source;box.append(image)}
  tile.append(box,name,time)
  return tile
}
export function orderTools(dock:HTMLElement,order:string[],now:Clock){
  const slots=new Map<string,HTMLElement>()
  visit(Array.from(dock.querySelectorAll<HTMLElement>('[data-tool]')),validationSlice(now),t=>slots.set(t.dataset.tool!,t))
  const strip=dock.querySelector('.tool-strip')??dock,wells=strip.querySelector('.tool-extras,.wells')
  if(order.length===slots.size&&new Set(order).size===slots.size){
    visit(order,validationSlice(now),id=>{if(!slots.has(id))throw Error('Unknown tool')})
    visit(order,validationSlice(now),id=>strip.insertBefore(slots.get(id)!,wells))
  }
  return Array.from(slots.keys())
}

