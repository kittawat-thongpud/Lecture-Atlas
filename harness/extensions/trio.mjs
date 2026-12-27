import assert from 'node:assert/strict'
import {host} from '../uniform/host.mjs'
import fs from 'node:fs'
import path from 'node:path'

const [channel,out,mode='full']=process.argv.slice(2)
const cycles=mode==='smoke'?2:30,dwellMs=mode==='smoke'?200:2000
await host(channel,async(browser,origin)=>{
 const p=await browser.newPage(),errors=[],requests=[]
 p.on('pageerror',e=>errors.push(e.message))
 p.on('request',r=>{if(!r.url().startsWith(origin)&&!r.url().startsWith('data:'))requests.push(r.url())})
 p.setDefaultTimeout(6000)
 await p.route('**/start.mjs',r=>r.fulfill({contentType:'text/javascript',body:''}))
 await p.goto(origin)
 const breaker=await p.evaluate(async()=>{
  const {mount}=await import('/L5/view.js'),{Pilots}=await import('/L5/pilots.js')
  const {PluginSettings}=await import('/L5/plugin-settings.js'),{bundles}=await import('/catalog.mjs')
  const {limits}=await import('/L1/generated/extensions.js'),{Workspace}=await import('/L1/storage/db.js')
  const now=()=>performance.now(),o=await mount(document,window,{address:{workspace:'drill',doc:'live'}})
  const db=await Workspace.open(indexedDB,'drill',o.snapshot.effective,now,crypto.subtle)
  const trio=bundles.filter(b=>!b.meta.widgetType)
  const bad='atlas.plugin.throwing-mock'
  const ink=o.root.querySelector('.lui-ink')
  let jump=0,attempts=0,high=0
  const inkLine=(y=220)=>{
   for(let i=0;i<24;i++){
    const phase=i===0?'down':i===23?'up':'move'
    ink.dispatchEvent(new PointerEvent('pointer'+phase,{pointerType:'pen',pointerId:17,bubbles:true,
     clientX:150+i*10,clientY:y+4*Math.cos(i),button:phase==='move'?-1:0,buttons:phase==='up'?0:1}))
   }
  }
  // Simulate a charged activation overrun without stalling the actual UI.
  const mock={meta:{...trio[0].meta,id:bad,entry:'mock',displayName:'Drill',capabilities:['ui.slot.mount']},
   open:async call=>{
    if(++attempts===1)jump+=limits.hookTimeoutMs+1
    const mount=await call('ui.slot.mount','mount',{zone:'toolbar.secondary',label:'Fault',control:'button',action:'bad'},'mock')
    if(!mount.ok)throw Error('mock slot failed')
    high=Math.max(high,u.size)
    inkLine(210+attempts*15)
    throw Error('injected')
   }}
  const u=new Pilots(o,new PluginSettings(),[...trio,mock],()=>now()+jump,'drill')
  for(const b of trio)await u.enable(b.meta.id)
  const result=[]
  for(let i=0;i<=limits.errorStrikes;i++){
   let problem
   try{await u.enable(bad)}catch(e){problem=e.message}
   result.push([problem,u.breakers.get(bad).state,u.size,!!o.root.querySelector('[data-action-id=bad]')])
  }
  const row=await db.read('projections',['breaker',bad])
  inkLine()
  await o.writer.flush('switch')
  const saved=await o.writer.channel.send({kind:'status'})
  const proof={result,high,attempts,stored:row.blocked,reason:row.reason,healthy:trio.map(b=>u.breakers.get(b.meta.id).state),
   peak:limits.maxActivePlugins,htmlCap:limits.maxHtmlRpcSessions,ink:o.metrics().commits,rev:saved.rev,saved:o.writer.saved,quarantine:saved.quarantine??null}
  db.close();o.close();await o.writer.closed
  proof.closed=[u.size,u.zones,u.widgetCount]
  window.soak=async()=>{
   const workspace='lifecycle'
   const v=await mount(document,window,{address:{workspace,doc:'study'}})
   const units=new Pilots(v,new PluginSettings(),bundles,now,workspace)
   const writer=v.writer
   const base=v.scope.count
   const send=(y=200)=>{
    const sheet=v.root.querySelector('.lui-ink')
    for(let i=0;i<120;i++)sheet.dispatchEvent(new PointerEvent(i===0?'pointerdown':i===119?'pointerup':'pointermove',
     {bubbles:true,pointerType:'pen',pointerId:2,buttons:i===119?0:1,button:i===0||i===119?0:-1,clientX:190+4*i,clientY:y+8*Math.sin(i/8)}))
   }
   const toggle=id=>v.root.querySelector('[data-action-id='+id+']').click()
   v.services.trace.core.reserve(49152,true);v.services.trace.storage.reserve(4096)
   window.spin={v,units,writer,base,send,toggle,async start(){
    for(const x of bundles)await units.enable(x.meta.id)
    this.begin=now()
   },run(i){
    if(units.size!==limits.maxActivePlugins||units.widgetCount!==1)throw Error('missing principals')
    toggle('laserButton');send(150)
    toggle('tapeButton');send(220+i)
    v.root.querySelector('[data-tool=pen]').click();send(350+i)
   },async end(i){
    const activeMs=now()-this.begin
    units.close()
    await writer.flush('switch')
    const head=await writer.channel.send({kind:'status'})
    const row={activeMs,revision:head.rev,ink:v.metrics().commits,covers:v.covers.count,
     live:[units.size,units.widgetCount,units.zones,units.events.size,Number(!!v.tools.route),v.scope.count-base,
      v.root.querySelectorAll('.presentation-laser,iframe,.study-card,.focus-meter,.extension-zone').length],
     heapBytes:performance.memory.usedJSHeapSize,saved:writer.saved,revExpected:2*(i+1)}
    return row
   }}
  }
  return proof
 })
 assert.deepEqual(breaker.result,[['injected','Throttled',3,false],['injected','Throttled',3,false],
  ['injected','Quarantined',3,false],['Blocked','Quarantined',3,false]])
 assert.deepEqual(breaker.healthy,['Healthy','Healthy','Healthy'])
 assert.deepEqual([breaker.high,breaker.peak,breaker.htmlCap,breaker.stored,breaker.ink,breaker.rev,breaker.saved,breaker.quarantine,breaker.closed],
  [4,4,2,true,4,4,true,null,[0,0,0]])
 console.log(channel,'breaker',JSON.stringify(breaker))
 await p.evaluate(()=>soak())
 const rows=[]
 for(let i=0;i<cycles;i++){
  await p.evaluate(()=>spin.start())
  await p.frameLocator('.study-card iframe').locator('img[src^="data:image/png"]').waitFor()
  await p.evaluate(i=>spin.run(i),i)
  await p.waitForTimeout(dwellMs)
  const row=await p.evaluate(i=>spin.end(i),i)
  rows.push(row)
  assert.ok(row.live.every(n=>n===0)&&row.saved&&row.revision===row.revExpected&&row.ink===i+1&&row.covers===i+1,JSON.stringify(row))
 }
 const closed=await p.evaluate(async()=>{
  const {v,writer}=spin,t=v.services.trace
  v.close();await writer.closed
  return {resources:v.scope.count,frames:t.frameId,loss:[t.core,t.storage,...t.guests].map(x=>x.captured(()=>performance.now()).loss),
   held:['storage','render','ai','plugin'].map(k=>v.services.workers.count(k))}
 })
 assert.equal(closed.resources,0);assert.ok([...closed.loss,...closed.held].every(n=>n===0))
 assert.deepEqual(errors,[]);assert.deepEqual(requests,[])
 const activeMs=rows.reduce((s,r)=>s+r.activeMs,0)
 if(mode==='full')assert.ok(activeMs>=60000)
 console.log(channel,'soak',JSON.stringify({activeMs,cycles,closed}))
 if(out)fs.writeFileSync(path.join(out,channel+'-trio.json'),JSON.stringify({channel,mode,cycles,activeMs,rows,breaker,closed,requests,errors},null,2),{flag:'wx'})
 await p.close()
})
