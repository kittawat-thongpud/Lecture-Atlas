import assert from 'node:assert/strict'
import {host} from '../uniform/host.mjs'
const channel=process.argv[2]
await host(channel,async(browser,origin)=>{
 const page=await browser.newPage(),errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 await page.route('**/start.mjs',route=>route.fulfill({contentType:'text/javascript',body:''}))
 await page.goto(origin)
 const initial=await page.evaluate(async()=>{
  const {mount}=await import('/L5/view.js')
  const {Pilots}=await import('/L5/pilots.js')
  const {PluginSettings}=await import('/L5/plugin-settings.js')
  const {bundles}=await import('/catalog.mjs')
  const item=bundles.find(x=>x.meta.entry==='tape'),id=item.meta.id
  const o=await mount(document,window,{address:{workspace:'proof',doc:'study'}})
  const u=new Pilots(o,new PluginSettings(),[item],()=>performance.now(),'proof')
  await u.enable(id)
  document.querySelector('[data-action-id=tapeButton]').click()
  const pen=(phase,x)=>document.querySelector('.lui-ink').dispatchEvent(new PointerEvent('pointer'+phase,
   {pointerType:'pen',pointerId:12,bubbles:true,clientX:o.cam.x+x*o.cam.zoom,clientY:o.cam.y+200*o.cam.zoom,
    button:phase==='move'?-1:0,buttons:phase==='up'?0:1}))
  const drag=(end,x)=>{pen('down',100);pen('move',x);pen(end,x)}
  const pixel=reveal=>{
   const c=o.covers.exportPage(reveal)
   return Array.from(c.getContext('2d').getImageData(150*c.width/o.covers.size.width,200*c.height/o.covers.size.height,1,1).data)
  }
  const w=o.writer,rev=()=>w.header.rev,original=pixel()
  drag('cancel',500)
  const before=rev()
  drag('up',500)
  const after=rev(),color=pixel()
  pen('down',150);pen('up',150)
  const privateTap=o.covers.paper.querySelector('.recall-mask.stripe').hidden
  const safe=pixel(),clear=pixel(true),revealed=rev()
  o.root.querySelector('[data-action=undo]').click()
  const undone=[rev(),o.covers.count]
  o.root.querySelector('[data-action=redo]').click()
  const redone=[rev(),o.covers.count]
  pen('down',150);pen('up',150)
  u.disable(id)
  const disabled=o.covers.paper.querySelector('.recall-mask.stripe').hidden
  await w.flush('switch')
  const durable=await w.channel.send({kind:'status'})
  const bad=new Pilots(o,new PluginSettings(),[{meta:item.meta,open:async(call,s,signal)=>{
    await item.open(call,s,signal);throw Error('injected failure')
  }}],()=>performance.now(),'proof')
  let failed=false
  try{await bad.enable(id)}catch{failed=true}
  const fault=[failed,bad.size,bad.zones,!!o.tools.route]
  w.channel.worker.terminate()
  return {before,after,revealed,privateTap,undone,redone,disabled,durable:durable.rev,
   original,color,safe,clear,calls:u.calls,cleanup:[u.size,u.zones],fault}
 })
 assert.deepEqual([initial.before,initial.after,initial.revealed,initial.privateTap,initial.undone,initial.redone,initial.disabled,
   initial.durable,initial.calls,initial.cleanup,initial.fault],[0,1,1,true,[2,0],[3,1],false,3,4,[0,0],[true,0,0,false]])
 assert.notDeepEqual(initial.original,initial.color)
 assert.deepEqual(initial.color,initial.safe);assert.deepEqual(initial.clear,initial.original)
 await page.reload()
 const proof=await page.evaluate(async()=>{
  const {mount}=await import('/L5/view.js')
  const {Workspace}=await import('/L1/storage/db.js')
  const {packDocument,unpackDocument}=await import('/L1/storage/backup.js')
  const {SyncPort}=await import('/L1/storage/sync.js')
  const {release}=await import('/L0/generated/release.js')
  const o=await mount(document,window,{address:{workspace:'proof',doc:'study'}})
  const now=()=>performance.now(),v=o.snapshot.effective,w=o.writer
  const db=await Workspace.open(indexedDB,'proof',v,now,crypto.subtle)
  const e=[...w.objects.values()][0],material=await db.read('doc_ext_data',['study',e.provider,e.id])
  const backup=await packDocument({doc:'study',records:[],extensions:[e]},v,now,crypto.subtle)
  const restored=await unpackDocument(backup,v,now,crypto.subtle)
  new Uint8Array(backup)[backup.byteLength-1]^=1
  let rejected=false
  try{await unpackDocument(backup,v,now,crypto.subtle)}catch{rejected=true}
  const port=new SyncPort(db,{cas:async()=>({ok:false,remote:{rev:6,copy:'remote-rev6'}})},1)
  const state=await port.drain('study',o.scope.signal)
  const conflict=await db.read('conflicts','study')
  const ok={covered:!!document.querySelector('.recall-mask.stripe:not([hidden])'),count:o.covers.count,rev:material.rev,
   fallback:e.fallback===material.fallback,format:release.formats.backup,bytes:JSON.stringify(e)===JSON.stringify(restored.extensions[0]),
   rejected,state,copy:conflict.remote.copy,local:JSON.parse(conflict.extension).after===e.after}
  db.close()
  // Exercise the same action that the native WebView2 probe clicks, after recovery without a guest.
  const {native}=await import('/L5/native.js'),{reading}=await import('/L5/reader.js')
  const wire=new EventTarget(),images=[]
  wire.postMessage=raw=>{
   const q=JSON.parse(raw)
   if(q.op==='file.export')images.push(q.payload.content)
   wire.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({...q,status:'ok',data:'saved'})}))
  }
  const bridge=native({crypto,chrome:{webview:wire},reportError:window.reportError.bind(window)},now)
  await reading(document,window,undefined,now,bridge.savePng).attach(o)
  bridge.attach(o)
  o.root.querySelector('.reading-trigger').click()
  const buttons=[...o.root.querySelectorAll('.reader button')].filter(x=>x.textContent==='Export PNG')
  const consent=buttons[0].parentElement.querySelector('input')
  const hidden=o.root.querySelector('.recall-mask')
  hidden.hidden=true
  const values=[]
  for(const optIn of [false,true,false]){
   if(optIn)consent.checked=true
   await buttons[0].onclick()
   const image=new Image()
   image.src='data:image/png;base64,'+images.at(-1)
   await image.decode()
   const c=document.createElement('canvas'),ctx=c.getContext('2d')
   c.height=240
   ctx.drawImage(image,0,0,o.covers.size.width,o.covers.size.height)
   values.push(Array.from(ctx.getImageData(150,200,1,1).data))
  }
  const delivery={count:buttons.length,messages:images.length,unchecked:!consent.checked,values}
  o.root.querySelector('.reader').close()
  o.root.querySelector('[data-action=undo]').click()
  ok.afterUndo=o.covers.count
  await w.flush('switch');o.close();await w.closed
  return {ok,delivery}
 })
 assert.deepEqual(proof.delivery,{count:1,messages:3,unchecked:true,values:[initial.safe,initial.clear,initial.safe]})
 assert.deepEqual(proof.ok,{covered:true,count:1,rev:3,fallback:true,format:3,bytes:true,rejected:true,state:'conflict',copy:'remote-rev6',local:true,afterUndo:0})
 assert.deepEqual(errors,[])
 console.log(channel,'tape',JSON.stringify({initial,proof}))
 await page.close()
})
