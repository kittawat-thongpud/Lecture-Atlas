import {define} from '@lecture-atlas/plugin-sdk'

export default define({
  async activate(api){
    const minutes=api.settings.sessionMinutes as number|undefined??api.defaultSessionMinutes
    const prior=await api.register({cap:'storage.self.read',op:'get',id:'session-read',body:{key:'session'}}) as {rev:number}|null
    await api.register({cap:'events.subscribe:timer.elapsed',op:'subscribe',id:'session-events',body:{cursor:null}})
    await api.register({cap:'ui.slot.mount',op:'mount',id:'session-hud',
      body:{zone:'floating.hud',control:'meter',action:'focusMeter',label:'Focus'}})
    await api.register({cap:'scheduler.deadline',op:'arm',id:'session-arm',
      body:{purpose:'focus',duration:minutes*api.minuteMs}})
    await api.register({cap:'storage.self.write',op:'cas',id:'session-save-'+(prior?.rev??'initial'),
      body:{key:'session',expectedRev:prior?.rev??null,value:{minutes}}})
  },
  async suspend(){},
  async dispose(){}
})
