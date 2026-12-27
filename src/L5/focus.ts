import {validationSlice} from '../L1/bounds.js'
import {MS,ONE,TWO,ZERO} from '../L1/generated/registry.js'
import {limits,wire} from '../L1/generated/extensions.js'
import type {Clock} from '../L1/bounds.js'

export function remaining(end:number,now:number){
  const seconds=wire.minuteMs/MS
  const s=Math.max(ZERO,Math.ceil((end-now)/MS))
  return Math.floor(s/seconds)+':'+String(s%seconds).padStart(TWO,String(ZERO))
}

// The one deadline is authoritative. Only the compositor moves the progress strip.
export class FocusMeter {
  private motion:Animation|undefined
  private minutes:Animation|undefined
  private seconds:Animation|undefined
  private readonly strip:HTMLElement
  private readonly doc:Document
  private next:number=ZERO
  private elapsed=false
  constructor(private readonly button:HTMLElement,private readonly end:number,private readonly now:Clock,signal:AbortSignal){
    this.doc=button.ownerDocument
    this.strip=this.doc.createElement('span')
    this.strip.className='focus-progress'
    button.classList.add('focus-meter')
    button.onclick=this.refresh
    this.doc.addEventListener('visibilitychange',this.refresh,{signal})
    this.doc.defaultView!.addEventListener('pageshow',this.refresh,{signal})
    signal.addEventListener('abort',()=>this.stop(),{once:true})
    this.refresh()
  }
  private stop(){this.motion?.cancel();this.minutes?.cancel();this.seconds?.cancel()}
  // Two bounded text rolls advance on the compositor. No host or guest interval.
  private digits(count:number,step:number,left:number,seconds:boolean){
    const box=this.doc.createElement('span'),list=this.doc.createElement('span')
    box.className='focus-number';box.ariaHidden='true'
    let text=''
    const g=validationSlice(this.now)
    for(let i:number=ZERO;i<count&&g.take();i++){
      const n=seconds?(count-i)%count:count-ONE-i
      text+=String(n).padStart(TWO,String(ZERO))+'\n'
    }
    list.textContent=text;box.append(list);this.button.append(box)
    const duration=count*step,offset=seconds?(step-left%duration+duration)%duration:duration-step+MS-left
    const animation=list.animate([{transform:'translateY(0)'},{transform:'translateY(-100%)'}],
      {duration,iterations:Math.ceil((offset+left)/duration),easing:'steps('+count+')'})
    animation.currentTime=offset
    return animation
  }
  readonly refresh=()=>{
    const at=this.now(),left=Math.max(ZERO,this.end-at)
    if(this.doc.hidden){this.next=ZERO;this.stop();return}
    if(at<this.next&&left>ZERO&&!this.elapsed)return
    this.next=at+MS/limits.hudRefreshHz
    this.stop()
    const done=this.elapsed||left===ZERO
    const label=done?'Focus complete':'Focus · '+remaining(this.end,at)
    this.button.ariaLabel=label;this.button.title='Tap for remaining time'
    this.button.replaceChildren(done?label:'Focus · ',this.strip)
    this.strip.hidden=done
    if(done)return
    this.minutes=this.digits(Math.floor(Math.ceil(left/MS)/(wire.minuteMs/MS))+ONE,wire.minuteMs,left,false)
    this.button.append(':')
    this.seconds=this.digits(wire.minuteMs/MS,MS,left,true)
    const steps=Math.max(ONE,Math.ceil(left*limits.hudRefreshHz/MS))
    const width=Number(this.button.dataset.duration??left)
    this.button.dataset.duration=String(width)
    this.motion=this.strip.animate([{transform:'scaleX('+Math.min(ONE,left/width)+')'},{transform:'scaleX(0)'}],
      {duration:left,easing:'steps('+steps+')',fill:'forwards'})
  }
  finish(){this.elapsed=true;this.refresh()}
}
