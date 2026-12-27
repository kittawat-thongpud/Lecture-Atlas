import assert from 'node:assert/strict'
import {host} from '../uniform/host.mjs'
import {prepare,enter} from '../uniform/prometheus.mjs'
import fs from 'node:fs'
const clock=JSON.parse(fs.readFileSync(new URL('../uniform/clock-protocol.json',import.meta.url)))
const channel=process.argv[2]
await host(channel,async(browser,origin)=>{
 const errors=[]
 const page=await browser.newPage()
 page.on('pageerror',e=>errors.push(e.message))
 page.setDefaultTimeout(6000)
 await page.goto(origin)
 await page.locator('.settings-trigger').click()
 await page.getByRole('button',{name:'Plugins',exact:true}).click()
 await page.locator('select[aria-label="Plugin"]').selectOption('atlas.plugin.laser-pointer')
 await page.getByRole('button',{name:'Enable',exact:true}).click()
 await page.getByRole('button',{name:'Disable',exact:true}).waitFor()
 await page.locator('dialog.plugin-settings input[type=color]').fill('#0033ff')
 await page.locator('dialog.plugin-settings output').getByText('Applied').or(page.locator('dialog.plugin-settings output').filter({hasText:'Applied'})).first().waitFor()
 await page.getByRole('button',{name:'Done'}).click()
 await page.keyboard.press('Escape')
 await page.locator('[data-action-id=laserButton]').click()
 const sheet=page.locator('.lui-ink')
 const mid=await sheet.boundingBox()
 await page.mouse.move(mid.x+300,mid.y+300)
 await page.mouse.down()
 await page.mouse.move(mid.x+550,mid.y+350,{steps:30})
 await page.mouse.up()
 const fade=await page.locator('.presentation-laser').evaluate(el=>{
  const c=el.getContext('2d'),data=c.getImageData(550,350,1,1).data
  return [el.getAnimations().length,...data]
 })
 assert.equal(fade[0],1)
 assert.ok(fade[3]>fade[1]&&fade[4]>0)
 await page.waitForFunction(()=>!document.querySelector('.presentation-laser').getAnimations().length)
 await page.locator('[data-tool=pen]').click()
 assert.equal(await page.locator('[data-action-id=laserButton]').getAttribute('aria-pressed'),'false')
 await page.close()
 const probe=(await prepare(browser,origin,'T0-240',clock)).page
 await enter(probe,'T0-240')
 const x=await probe.evaluate(async()=>{
  const [{Pilots},{PluginSettings},{bundles}]=await Promise.all([import('/L5/pilots.js'),import('/L5/plugin-settings.js'),import('/catalog.mjs')])
  const t=__atlasTest,o=t.object,b=bundles.find(b=>b.meta.entry==='laser'),id=b.meta.id
  const start=o.metrics(),a=new Pilots(o,new PluginSettings(),[b],()=>performance.now(),'replay')
  await a.enable(id)
  const btn=document.querySelector('[data-action-id=laserButton]'),ink=document.querySelector('.lui-ink')
  btn.click()
  const send=(phase,x)=>ink.dispatchEvent(new PointerEvent('pointer'+phase,{pointerType:'pen',pointerId:148,bubbles:true,clientX:x,clientY:180,button:phase==='move'?-1:0,buttons:phase==='up'?0:1}))
  const before=a.calls
  for(const terminal of ['up','cancel']){
   send('down',32)
   for(let i=33;i<300;i++)send('move',i)
   send(terminal,300)
  }
  const after=a.calls,canvas=document.querySelector('.presentation-laser')
  const cancelled=canvas.getAnimations().length===0&&canvas.getContext('2d').getImageData(300,180,1,1).data[3]===0
  a.disable(id)
  const end=o.metrics()
  const result={before,after,cancelled,leases:[a.size,a.zones],attached:canvas.isConnected,commits:end.commits-start.commits,
    revision:end.revision-start.revision,wal:o.writer.outstanding,active:o.active(),route:!!o.tools.route}
  o.close()
  return result
 })
 assert.deepEqual({...x,wal:!!x.wal},{before:3,after:3,cancelled:true,leases:[0,0],attached:false,commits:0,revision:0,wal:false,active:false,route:false})
 assert.deepEqual(errors,[])
 await probe.close()
 console.log(channel,'laser',JSON.stringify(x))
})
