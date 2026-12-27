import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import {host} from './host.mjs'
const [out,mode='all',only='both']=process.argv.slice(2)
fs.mkdirSync(out,{recursive:true})
process.env.PROBE_SITE='v1'
const failures=[]
const ensure=(ok,path)=>{if(!ok)failures.push(path)}
const save=(name,x)=>fs.writeFileSync(path.join(out,name+'.json'),JSON.stringify(x,null,2))
const physical='WAIVED_BY_USER / NOT_TESTED'
async function open(browser,o,dpr=1,w=720,h=480){
 const p=await browser.newPage({viewport:{width:w,height:h},deviceScaleFactor:dpr})
 p.on('pageerror',e=>failures.push(e.stack?.slice(0,360)))
 await p.route('**/start.mjs',r=>r.fulfill({contentType:'text/javascript',body:'// Explicit boot'}))
 await p.goto(o+'/index.html')
 await p.evaluate(async()=>{
   const {mount}=await import('/L5/view.js')
   window.begin=async(opts={})=>{window.current=await mount(document,window,opts)}
   window.done=()=>{
    const view=current
    view.close()
    window.current=null
    return {ledger:view.ledger.total,resources:view.scope.count,depth:view.ink.depth+view.media.depth,nodes:document.querySelector('#app').childElementCount}
   }
 })
 return p
}
async function close(p,key){
 const result=await p.evaluate(()=>done())
 ensure(Object.values(result).every(x=>x===0),key+' teardown '+JSON.stringify(result))
 return result
}
async function stroke(p,points){
 await p.mouse.move(...points[0]);await p.mouse.down()
 for(const q of points.slice(1))await p.mouse.move(...q)
 await p.mouse.up()
 await p.waitForFunction(()=>current.metrics().queue===0)
}
async function capture(p,key){
 const bytes=await p.screenshot({path:path.join(out,key+'.png')})
 return p.evaluate(async b64=>{
  const b=await createImageBitmap(await (await fetch('data:image/png;base64,'+b64)).blob())
  const c=document.createElement('canvas')
  c.width=b.width;c.height=b.height
  const dr=devicePixelRatio,ctx=c.getContext('2d')
  ctx.drawImage(b,0,0);b.close()
  const half=c.width/2,mid=c.height/2,sp=26*dr
  const area=ctx.getImageData(half-sp,mid-sp,2*sp,2*sp).data
  const pixel=(x,y)=>Array.from(area.slice((y*sp*2+x)*4,(y*sp*2+x)*4+3))
  let dark=0,weight=0,ySum=0
  for(let y=0;y<sp*2;y++)for(let x=0;x<sp*2;x++){
   const [r,g,b]=pixel(x,y)
   if(r<128&&g<128&&b<128)dark++
   if(x===sp){weight+=255-b;ySum+=y*(255-b)}
  }
  return {dark,centroid:weight?ySum/weight:null,center:pixel(sp,sp),zoom:current.cam.zoom}
 },bytes.toString('base64'))
}
async function visual(browser,o,channel,dpr){
 const key=channel+'-dpr'+dpr,p=await open(browser,o,dpr)
 await p.evaluate(()=>begin())
 const controls=await p.evaluate(()=>{
   const d=document.querySelector('.dock').getBoundingClientRect()
   const targets=Array.from(document.querySelectorAll('.dock button'),b=>Math.min(b.offsetWidth,b.offsetHeight))
   return {offset:Math.abs(d.left+d.width/2-innerWidth/2),min:Math.min(...targets),overflow:document.documentElement.scrollWidth-innerWidth}
 })
 ensure(controls.offset<=1&&controls.min>=44&&!controls.overflow,key+' ergonomics')
 await p.locator('[data-tool=brush]').click()
 ensure(!await p.locator('dialog').isVisible(),key+' first tap')
 await p.locator('[data-tool=brush]').click()
 ensure(await p.locator('dialog').isVisible(),key+' second tap')
 await p.mouse.click(12,190)
 ensure(await p.evaluate(()=>!document.querySelector('dialog').open&&current.metrics().commits===0),key+' outside click')
 await p.locator('[data-tool=pen]').click()
 await p.locator('[data-tool=pen]').click()
 await p.evaluate(()=>{
  const r=document.querySelector('dialog input')
  r.value='12';r.dispatchEvent(new Event('input'))
 })
 await p.locator('dialog button').click()
 await stroke(p,[[270,240],[315,240],[350,240],[360,240],[380,240],[430,240],[450,240]])
 const before=await capture(p,key+'-ink')
 await p.locator('[data-tool=marker]').click()
 await p.locator('.wells button').last().click()
 await stroke(p,[[360,170],[360,200],[360,230],[360,240],[360,265],[360,285],[360,340]])
 const after=await capture(p,key+'-behind')
 ensure(before.dark>0&&before.center.every((x,i)=>x<100&&x===after.center[i]),key+' highlighter')
 const samples=[]
 for(const z of [1,4,8,1]){
   await p.evaluate(z=>{
    current.cam.set(z*innerWidth/1920,{x:innerWidth/2,y:innerHeight/2})
   },z)
   await p.waitForFunction(z=>Math.abs(current.cam.zoom/(innerWidth/1920)-z)<0.001,z)
   await p.waitForFunction(()=>current.metrics().queue===0)
   await p.waitForTimeout(80)
   samples.push(await capture(p,key+'-zoom'+samples.length))
 }
 const error=Math.abs(samples[0].centroid-samples[3].centroid)
 ensure(samples.every(s=>s.dark>0&&s.centroid!==null)&&error<=1,key+' zoom parity')
 await p.locator('[data-tool=pen]').click()
 await stroke(p,Array.from({length:62},(_,i)=>[60+3*i,285+22*Math.sin(i/15)]))
 const smooth=await p.evaluate(()=>{
   const el=document.querySelector('[data-layer=committed]'),ratio=el.width/innerWidth
   const area=el.getContext('2d').getImageData(0,0,el.width,el.height)
   const ys=[]
   let gaps=0,jump=0
   for(let x=Math.ceil(68*ratio);x<224*ratio;x++){
    let lo=Infinity,hi=0
    for(let y=Math.floor(189*ratio);y<=312*ratio;y++)if(area.data[(y*el.width+x)*4+3]>16){lo=Math.min(lo,y);hi=y}
    if(!isFinite(lo)){gaps++;continue}
    const mid=(lo+hi)/2
    if(ys.length)jump=Math.max(jump,Math.abs(mid-ys.at(-1)))
    ys.push(mid)
   }
   return {gaps,jump,columns:ys.length,ratio}
 })
 ensure(!smooth.gaps&&smooth.columns>0&&smooth.jump<4,key+' ink continuity')
 const teardown=await close(p,key)
 const row={channel,dpr,physical,controls,before,after,samples,error,smooth,teardown}
 save(key,row)
 console.log(key,controls,error,smooth)
 await p.close()
}
async function trace(browser,o,channel){
 const p=await open(browser,o)
 await p.evaluate(()=>begin())
 const session=await p.context().newCDPSession(p)
 await session.send('DOM.enable')
 const nodes=(await session.send('DOM.getFlattenedDocument',{depth:-1,pierce:true})).nodes
 const byId=new Map(nodes.map(n=>[n.nodeId,n])),ui=new Set()
 for(const node of nodes){
  let cursor=node
  while(cursor){
   if(cursor.attributes?.some(a=>a.split(' ').includes('rail'))){ui.add(node.backendNodeId);break}
   cursor=byId.get(cursor.parentId)
  }
 }
 const events=[]
 session.on('Tracing.dataCollected',chunk=>events.push(...chunk.value))
 await p.waitForTimeout(200)
 await p.locator('[data-tool=brush]').click()
 await p.waitForTimeout(32)
 await session.send('Tracing.start',{categories:'devtools.timeline,blink.user_timing,disabled-by-default-devtools.timeline',transferMode:'ReportEvents'})
 await p.evaluate(()=>performance.mark('ink-begin'))
 await stroke(p,Array.from({length:48},(_,i)=>[100+i*8,220+30*Math.cos(i/8)]))
 await p.evaluate(()=>performance.mark('ink-end'))
 const finished=new Promise(resolve=>session.once('Tracing.tracingComplete',resolve))
 await session.send('Tracing.end');await finished
 const start=events.find(e=>e.name==='ink-begin'),end=events.find(e=>e.name==='ink-end')
 assert.ok(start&&end&&ui.size)
 const active=events.filter(e=>e.pid===start.pid&&e.tid===start.tid&&e.ts>=start.ts&&e.ts<=end.ts)
 const paint=active.filter(e=>e.name==='Paint'),layouts=active.filter(e=>e.name==='Layout')
 const own=paint.filter(e=>ui.has(e.args?.data?.nodeId))
 const row={physical,ui:[...ui],layout:layouts.length,paint:paint.length,uiPaint:own.length,events:active.length,
  frames:active.filter(e=>e.name==='FireAnimationFrame').length,start:start.ts,end:end.ts,
  paintDetails:paint.slice(0,10),layoutDetails:layouts.slice(0,10)}
 save(channel+'-trace',row)
 save(channel+'-timeline',active)
 ensure(!own.length&&!layouts.length&&row.frames>0,channel+' hot path '+[own.length,layouts.length])
 console.log(channel,'trace',row.layout,row.paint,row.uiPaint,row.frames)
 await close(p,channel);await p.close()
}
async function leak(browser,o,channel,n=30,descendants=false){
 const p=await open(browser,o,1,540,380)
 const session=await p.context().newCDPSession(p)
 async function counts(){
   if(descendants)await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
   await p.waitForTimeout(200);await session.send('HeapProfiler.collectGarbage')
   const m=await session.send('Memory.getDOMCounters'),heap=await session.send('Runtime.getHeapUsage')
   return {nodes:m.nodes,listeners:m.jsEventListeners,workers:p.workers().length,heap:heap.usedSize,documents:m.documents}
 }
 const cycles=[]
 await p.evaluate(()=>{window.closedViews=[]})
 async function one(){
   await p.evaluate(()=>begin())
   await stroke(p,[[90,182],[200,200],[245,180]])
   await p.evaluate(()=>closedViews.push(new WeakRef(current.root)))
   if(descendants)await p.evaluate(()=>{for(const selector of ['.lui-surface','.lui-ink','.paper'])closedViews.push(new WeakRef(current.root.querySelector(selector)))})
   cycles.push(await close(p,channel))
   if(descendants)await p.mouse.move(1,1)
 }
 for(let i=0;i<3;i++)await one()
 const first=await counts()
 for(let i=0;i<n;i++)await one()
 const last=await counts()
 const delta=Object.fromEntries(Object.keys(last).map(k=>[k,last[k]-first[k]]))
 const retained=await p.evaluate(()=>closedViews.filter(ref=>ref.deref()).length)
 ensure(retained===0,channel+' retained studio after GC '+retained)
 save(channel+(descendants?'-descendants':'-leak'),{physical,n,first,last,delta,cycles,retained})
 console.log(channel,'leak',delta)
 ensure(delta.nodes<=0&&delta.listeners<=0&&last.workers===0&&delta.documents<=0&&delta.heap<=5*1048576,channel+' leak')
 await p.close()
}
for(const channel of only==='both'?['chrome','msedge']:[only])await host(channel,async(browser,o)=>{
 if(mode==='visual'||mode==='all')for(const dpr of [1,2,3])await visual(browser,o,channel,dpr)
 if(mode==='trace'||mode==='all')await trace(browser,o,channel)
 if(mode==='leak'||mode==='all')await leak(browser,o,channel)
 if(mode==='descendants'||mode==='all')await leak(browser,o,channel,30,true)
})
save('results',{physical,failures,mode,only})
if(failures.length){console.error(failures);process.exitCode=1}
