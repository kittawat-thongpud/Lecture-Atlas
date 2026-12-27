import {define} from '@lecture-atlas/plugin-sdk'

export default define({
  async activate(api){
    await api.register({cap:'scene.objects.register',op:'register',id:'mask-object',body:{id:'cover',fallback:'covered'}})
    await api.register({cap:'commands.register',op:'register',id:'mask-inverse',body:{id:'applyTape',inverse:'uncover'}})
    await api.register({cap:'tools.register',op:'register',id:'mask-plan',body:{id:'tape',kernel:'mask',output:'sealed'}})
    await api.register({cap:'ui.slot.mount',op:'mount',id:'mask-toggle',
      body:{zone:'toolbar.secondary',control:'toggle',action:'tapeButton',label:'Tape'}})
  },
  async suspend(){},
  async dispose(){}
})
