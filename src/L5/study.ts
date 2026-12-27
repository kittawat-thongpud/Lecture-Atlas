import {ZERO,ONE,TWO,type Values} from '../L1/generated/registry.js'
import type {HostPorts} from '../L2/services.js'
import {key,exact} from '../L1/protocol.js'
import type {Clock} from '../L1/bounds.js'
export const studyId='atlas.widget.study-timer'
export function studyPoster(doc:Document){
  const card=doc.createElement('span')
  card.className='study-poster';card.textContent='Flashcard Timer · 1 min'
  return card
}

// A single local sticker, selected with the bundled activity. No arbitrary collection or external URL.
export function sticker(doc:Document,v:Values,now:Clock):NonNullable<HostPorts['stickers']>{
  const handle=doc.defaultView!.crypto.randomUUID(),c=doc.createElement('canvas')
  c.height=c.width=v['ui.ux.touchTargetPx']
  const g=c.getContext('2d')!
  g.scale(c.width,c.height)
  g.fillStyle=v['ui.theme.accent']
  g.beginPath();g.arc(ONE/TWO,ONE/TWO,ONE/TWO,ZERO,TWO*Math.PI);g.fill()
  g.fillStyle=v['ui.theme.paperLight'];g.textAlign='center';g.textBaseline='middle';g.font='1px serif'
  g.fillText('π',ONE/TWO,ONE/TWO)
  const png=c.toDataURL().split(',')[ONE]
  return async r=>{
    if(r.op==='pick'){
      exact(r.body,['collectionGrant'],now)
      if(r.body.collectionGrant!=='selected')throw Error('CAP_DENIED')
      return {asset:handle}
    }
    exact(r.body,['handle'],now);key(r.body.handle)
    if(r.body.handle!==handle)throw Error('CAP_DENIED')
    return {png}
  }
}
