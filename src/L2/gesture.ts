import type {Snapshot} from '../L1/config.js'
import {ZERO,ONE} from '../L1/generated/registry.js'
export type State='Idle'|'PendingTouch'|'Inking'|'ShapePreview'|'Erasing'|'Selecting'|'Navigating'|'PendingWrite'
export interface Contact {
  readonly id:number
  readonly device:'touch'|'pen'|'mouse'
  readonly x:number
  readonly y:number
  readonly time:number
  readonly palm?:boolean
  readonly secondary?:boolean
}
export type Effect='dismiss'|'consume'|'undo'|'navigate'|'pinch'|'discard-draft'|'restore'|'preview'|
  'real'|'predicted'|'context'|'select'|'drag'|'commit'|'cancel'|'end'
type Tool='pen'|'eraser'|'select'
interface Owner {first:Contact,config:Snapshot,tool:Tool}
export class Gesture {
  private current:State='Idle'
  private active:Owner|undefined
  private second:Contact|undefined
  private last:Contact|undefined
  private moving=false
  private blockClick=false
  private tapPair=false
  private token:number=ZERO
  private terminal=false
  private sealed:Owner|undefined
  owns(id:number){return this.active?.first.id===id||this.second?.id===id}
  get state(){return this.current}
  get generation(){return this.token}
  get epoch(){return this.active?.config.epoch}
  constructor(private readonly send:(action:Effect,generation:number,state:State)=>void){}
  private action(effect:Effect){this.send(effect,this.token,this.current)}
  private choose(tool:Tool):State{return tool==='eraser'?'Erasing':tool==='select'?'Selecting':'Inking'}
  outside(){
    this.cancel()
    this.blockClick=true
    this.action('dismiss')
  }
  compatibilityClick(){
    const consumed=this.blockClick
    if(consumed)this.action('consume')
    this.blockClick=false
    return consumed
  }
  down(p:Contact,tool:Tool,config:Snapshot,focus:'canvas'|'modal'|'editor'='canvas',penSeen=false){
    if(focus==='modal'){this.outside();return}
    if(focus==='editor'){this.cancel();return}
    if(p.palm)return
    if(this.current==='PendingWrite')this.finishWrite()
    const owner=this.active?.first
    if(owner){
      if(owner.device==='pen'||owner.id===p.id)return
      if(p.device==='pen')this.cancel()
      else if(owner.device==='touch'&&p.device==='touch'&&!this.second){
        this.tapPair=!this.moving&&(this.current==='PendingTouch'||this.current==='Navigating')
        if(this.current!=='Navigating')this.action('discard-draft')
        this.token+=ONE
        this.current='Navigating'
        this.second=p
        return
      }else return
    }
    this.token+=ONE
    this.terminal=false
    this.tapPair=false
    this.moving=false
    this.last=p
    this.active={first:p,tool,config}
    this.current=p.device==='touch'?(config.effective['input.stylus.penOnly']==='on'||penSeen&&config.effective['input.stylus.penOnly']==='auto')?'Navigating':'PendingTouch':this.choose(tool)
    if(p.device==='mouse'&&p.secondary)this.end('context')
  }
  move(p:Contact,predicted=false){
    const a=this.active
    if(!a)return
    const partner=this.second?.id===p.id
    if(!partner&&p.id!==a.first.id)return
    if(p.palm){this.cancel();return}
    if(predicted){
      if(this.current==='Inking')this.action('predicted')
      return
    }
    const from=partner?this.second!:a.first,v=a.config.effective
    const slop=this.second?v['input.gestures.pinchSlopPx']:v['input.gestures.dragSlopPx']
    const moved=Math.hypot(p.x-from.x,p.y-from.y)>slop
    this.moving=this.moving||moved
    if(this.current==='PendingTouch'&&moved)this.current=this.choose(a.tool)
    if(this.current==='Navigating'){
      if(moved)this.tapPair=false
      this.action(partner||this.second?'pinch':'navigate')
      return
    }
    if(this.last&&Math.hypot(p.x-this.last.x,p.y-this.last.y)>slop){
      this.last=p
      if(this.current==='ShapePreview'){
        this.token+=ONE
        this.current='Inking'
        this.action('restore')
      }
    }
    if(this.current==='Inking'||this.current==='Erasing')this.action('real')
  }
  hold(now:number,generation:number,match:boolean){
    const a=this.active
    if(!a||this.token!==generation||!this.last)return
    const v=a.config.effective
    if(a.tool==='select'&&!this.moving&&a.first.device!=='mouse'&&
      (this.current==='Selecting'||this.current==='PendingTouch')&&now-a.first.time>=v['input.gestures.holdMs'])this.end('context')
    else if(this.current==='Inking'&&match&&v['tools.shape.recognition']&&now-this.last.time>=v['tools.shape.holdToShapeMs']){
      this.action('discard-draft')
      this.current='ShapePreview'
      this.action('preview')
    }
  }
  up(p:Contact){
    const a=this.active
    if(!a||p.id!==a.first.id&&p.id!==this.second?.id)return
    if(p.palm){this.cancel();return}
    const v=a.config.effective
    if(this.current==='Navigating'){
      const tap=this.tapPair&&this.second&&v['input.gestures.twoFingerUndo']&&p.time-a.first.time<=v['input.gestures.twoFingerTapMs']
      this.end(tap?'undo':'end')
    }else if(a.tool==='select')this.end(this.moving?'drag':'select')
    else this.end('commit')
  }
  cancel(id?:number){
    if(!this.active||id!==undefined&&id!==this.active.first.id&&id!==this.second?.id)return
    this.action('discard-draft')
    this.end('cancel')
  }
  private end(effect:Effect){
    if(this.terminal||!this.active)return
    this.terminal=true
    this.sealed=effect==='commit'?this.active:undefined
    this.active=undefined
    this.second=undefined
    this.last=undefined
    this.current=this.sealed?'PendingWrite':'Idle'
    this.action(effect)
  }
  finishWrite(){
    this.sealed=undefined
    if(this.current==='PendingWrite')this.current='Idle'
  }
}
