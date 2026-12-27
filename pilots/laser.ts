import {define} from '@lecture-atlas/plugin-sdk'

// The guest declares its tool once. The presentation host owns all motion.
export default define({
  async activate(api){
    await api.register({cap:'tools.register',op:'register',id:'pointer-plan',
      body:{id:'laser',kernel:'path',output:'transient'}})
    await api.register({cap:'overlay.ephemeral.draw',op:'swap',id:'pointer-plane',
      body:{view:'laser',vectors:[]}})
    await api.register({cap:'ui.slot.mount',op:'mount',id:'pointer-toggle',
      body:{zone:'toolbar.secondary',control:'toggle',action:'laserButton',label:'Laser pointer'}})
  },
  async suspend(){},
  async dispose(){}
})
