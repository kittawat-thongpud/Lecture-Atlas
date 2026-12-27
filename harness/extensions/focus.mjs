import assert from 'node:assert/strict'
import {host} from '../uniform/host.mjs'
const channel=process.argv[2]
await host(channel,async(browser,origin)=>{
 const page=await browser.newPage(),errors=[],network=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.on('request',r=>{if(!r.url().startsWith(origin)&&!r.url().startsWith('data:'))network.push(r.url())})
 page.setDefaultTimeout(7000)
 await page.route('**/start.mjs',route=>route.fulfill({contentType:'text/javascript',body:''}))
 await page.goto(origin)
 const setup=await page.evaluate(async()=>{
  const {mount}=await import('/L5/view.js'),{Pilots}=await import('/L5/pilots.js')
  const {PluginSettings}=await import('/L5/plugin-settings.js'),{bundles}=await import('/catalog.mjs')
  const {Workspace}=await import('/L1/storage/db.js'),{Vault}=await import('/L1/storage/extensions.js')
  const {Gateway}=await import('/L2/gateway.js'),{studyPoster}=await import('/L5/study.js')
  const {limits}=await import('/L1/generated/extensions.js')
  const o=await mount(document,window,{address:{workspace:'timer',doc:'test'}})
  let jump=0
  const now=()=>performance.now()+jump,u=new Pilots(o,new PluginSettings(),bundles,now,'timer')
  const f=bundles.find(x=>x.meta.entry==='focus'),s=bundles.find(x=>x.meta.widgetType==='timer')
  const study=s.meta.id,focus=f.meta.id
  const db=await Workspace.open(indexedDB,'timer',o.snapshot.effective,now,crypto.subtle)
  const inspect=async(id,key)=>await new Vault(db,id,'test').get(key)
  const disallowed=['doc.active.readMeta','doc.active.readSelection','doc.active.emitCommand','ai.external.invoke','network.egress']
  const gate=new Gateway({callerType:'html-client',callerId:study,sessionId:'neg',epoch:1},s.meta.capabilities,disallowed,
   {execute:async()=>{throw Error('forbidden')},dispose(){}},now,o.snapshot.effective)
  const denials=[],api=gate.facade()
  for(const cap of disallowed)denials.push((await api.call(cap,'get',{})).code)
  gate.revoke()
  await u.enable(focus)
  const hud=document.querySelector('[data-action-id=focusMeter]')
  const initial=hud.ariaLabel,rate=hud.querySelector('span').getAnimations()[0].effect.getTiming().easing
  jump+=60000
  window.dispatchEvent(new Event('pageshow'))
  const after=hud.ariaLabel
  u.disable(focus);await u.enable(focus)
  await u.enable(study)
  const poster=studyPoster(document)
  window.test={u,study,focus,inspect,db,o,advance(ms){jump+=ms},hide(){
   Object.defineProperty(document,'hidden',{configurable:true,value:true})
   document.dispatchEvent(new Event('visibilitychange'))
   return [u.size,u.widgetCount,document.querySelectorAll('iframe').length]
  },show(){delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))}}
  return {denials,initial,rate,after,hz:limits.hudRefreshHz,poster:[poster.textContent,poster.children.length],
    rev:(await inspect(focus,'session')).rev,sandbox:document.querySelector('iframe').sandbox.value}
 })
 assert.deepEqual(setup.denials,['CAP_DENIED','CAP_DENIED','CAP_DENIED','PORT_DISABLED','CAP_DENIED'])
 assert.deepEqual(setup.poster,['Flashcard Timer · 1 min',0])
 assert.equal(setup.rev,2);assert.equal(setup.sandbox,'allow-scripts')
 assert.match(setup.initial,/25:00/);assert.match(setup.after,/24:00/)
 assert.equal(Number(setup.rate.match(/\d+/)[0]),25*60*setup.hz)
 const frame=page.frameLocator('iframe[title="Study widget"]')
 for(const revision of [1,2]){
  await frame.locator('img[src^="data:image/png"]').waitFor()
  assert.equal(await frame.locator('aside').evaluate(el=>el.getAnimations().length),1)
  await frame.getByRole('button').click()
  await frame.getByText('Progress saved').waitFor()
  assert.equal(await frame.locator('h2').textContent(),'cos(x)')
  assert.equal(await page.evaluate(async()=> (await test.inspect(test.study,'progress')).rev),revision)
  if(revision===1){
   await page.emulateMedia({colorScheme:'dark'})
   await frame.locator('body[data-theme=dark]').waitFor()
   assert.deepEqual(await page.evaluate(()=>test.hide()),[1,0,0])
   await page.evaluate(async()=>{test.show();await test.u.enable(test.study)})
  }
 }
 const result=await page.evaluate(async()=>{
  const {u,db,o,advance,study}=test
  u.disable(study)
  advance(25*60000+1)
  window.dispatchEvent(new Event('pageshow'))
  const complete=document.querySelector('.focus-meter').ariaLabel
  db.close();o.close();await o.writer.closed
  return {complete,live:[u.size,u.zones,u.widgetCount,document.querySelectorAll('iframe').length],wal:o.writer.header.rev}
 })
 assert.deepEqual(result,{complete:'Focus complete',live:[0,0,0,0],wal:0})
 assert.deepEqual(errors,[]);assert.deepEqual(network,[])
 console.log(channel,'Focus + opaque card',JSON.stringify({setup,result}))
 await page.close()
})
