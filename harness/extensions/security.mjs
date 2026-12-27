import {host} from '../uniform/host.mjs'
import assert from 'node:assert/strict'
await host(process.argv[2]??'chrome',async(browser,origin)=>{
 const page=await browser.newPage(),errors=[],network=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.on('request',r=>{if(!r.url().startsWith(origin)&&!r.url().startsWith('data:'))network.push(r.url())})
 await page.goto(origin)
 await page.locator('.settings-trigger').waitFor({timeout:6000})
 const check=await page.evaluate(async()=>{
  const {WidgetHost}=await import('/L4/html/widget.js'),{Gateway}=await import('/L2/gateway.js')
  const {HostServices,Events}=await import('/L2/services.js'),{Slots}=await import('/L5/slots.js')
  const {defaults:v}=await import('/L1/generated/registry.js'),{HtmlModule}=await import('/L4/html/html.js')
  const now=()=>performance.now(),host=new WidgetHost(window,now)
  const panel=document.createElement('dialog');document.body.append(panel);panel.showModal()
  const slots=new Slots(panel,now)
  const close=slots.mount('demo',{zone:'floating.hud',control:'button',label:'<img onerror=alert()>',action:'a'},()=>{})
  if(panel.querySelector('img'))throw Error('slot XSS')
  close()
  const html=new HtmlModule(document,v),poster=html.poster('<script>alert()</script>')
  if(poster.children.length)throw Error('poster XSS')
  const events=new Events(now,v),decl={kind:'html-widget',execution:'opaque-frame',widgetType:'timer',
    source:JSON.stringify({question:'Force?',answer:'ma'}),id:'atlas.widget.study-timer',doc:'quiz',revision:1,
    capabilities:['storage.self.write','stickers.read','events.subscribe:theme.changed']}
  let saved=0,gate,sub
  const controller=new AbortController()
  const create=(binding,deliver)=>{
    const services=new HostServices({issue:()=>crypto.randomUUID(),stickers:async r=>r.op==='pick'?{asset:'handle'}:{png:'iVBORw0KGgo='},
      put:async()=>++saved,deliver:(topic,data)=>deliver(data.theme)},events,now)
    gate=new Gateway(binding,decl.capabilities,decl.capabilities,services,now,v)
    return gate
  }
  try{host.open(panel,decl,()=>false,create,controller.signal);throw Error('silent')}catch(e){if(e.message!=='CAP_DENIED')throw e}
  const opened=host.open(panel,decl,()=>true,create,controller.signal)
  window.widgetTest={theme(){events.emit('theme.changed',{theme:'dark'});events.drain()},end(){
    opened.edit();return [saved,gate.active,host.size,events.size,slots.size,panel.children.length]
  }}
  return opened.frame.sandbox.value
 })
 assert.equal(check,'allow-scripts')
 const frame=page.frameLocator('iframe[title="Study widget"]')
 await frame.locator('button').click({timeout:5000})
 await frame.getByText('Progress saved').waitFor({timeout:5000})
 await page.evaluate(()=>window.widgetTest.theme())
 await frame.locator('body[data-theme=dark]').waitFor({timeout:5000})
 assert.deepEqual(await page.evaluate(()=>window.widgetTest.end()),[1,false,0,0,0,0])
 assert.deepEqual(errors,[]);assert.deepEqual(network,[])
 console.log('Consent, scoped channel, KV, theme, teardown, slot, poster, network checks passed')
})
