import {host} from '../uniform/host.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
const out=process.argv[2]
fs.mkdirSync(out,{recursive:true})
process.env.PROBE_SITE='M4'
for(const channel of ['chrome','msedge'])await host(channel,async(b,origin)=>{
 const page=await b.newPage({viewport:{width:1280,height:720},deviceScaleFactor:1})
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 await page.route('**/start.mjs',r=>r.fulfill({contentType:'text/javascript',body:''}))
 await page.goto(origin)
 const result=await page.evaluate(async()=>{
  const {mount}=await import('/L5/view.js'),{defaults:v}=await import('/L1/generated/registry.js')
  const {PdfPanel}=await import('/L5/pdf-panel.js'),{PdfModule}=await import('/L4/pdf/pdf.js')
  const {openPdf}=await import('/pdf-port.mjs')
  const tick=()=>new Promise(r=>requestAnimationFrame(r)),a=await mount(document,window)
  const live=a.root.querySelector('canvas[data-layer=live]'),c=live.getContext('2d')
  const read=()=>c.getImageData(0,0,live.width,live.height).data.some(x=>x!==0)
  const ink=a.root.querySelector('.lui-ink')
  const sizes=[],clear=c.clearRect.bind(c)
  c.clearRect=(...args)=>{sizes.push(args);clear(...args)}
  const send=(event,x,y)=>ink.dispatchEvent(new PointerEvent(event,{pointerId:4,pointerType:'pen',button:0,buttons:1,clientX:x,clientY:y,pressure:.85}))
  a.root.querySelector('[data-tool=brush]').click()
  send('pointerdown',360,360)
  for(let j=1;j<35;j++)send('pointermove',360+j*3,360+j*2)
  await tick()
  const visible=read()
  send('pointermove',580,270)
  await tick()
  send('pointercancel',580,270)
  const clean=!read()
  a.close()
  const bytes=new Uint8Array(await (await fetch('/fixture/slides.pdf')).arrayBuffer())
  const src=await openPdf(bytes)
  const now=()=>performance.now(),core=new PdfModule(src,()=>document.createElement('canvas'),v,now)
  const panel=new PdfPanel(core,document,innerWidth,innerHeight,1,v,now,e=>{throw e})
  document.getElementById('app').append(panel.root)
  const marks=await (await fetch('/fixture/annotations.json')).json()
  for(let i=0;i<64*40;i++){
   const [tool,pts]=marks[i]
   core.annotate(1+Math.floor(i/64),{marker:tool===4,width:(tool===4?10:2)/612,points:pts.map(([x,y])=>({x:x/1024/1920,y:y/1024/1080}))})
  }
  const turns=[],frames=[]
  await panel.show(1)
  let t=await tick(),start=t
  for(let i=1;i<=40;i++){
    const begin=now()
    await panel.show(i)
    turns.push(now()-begin)
    do{const end=await tick();frames.push(end-t);t=end}while(t<start+100*i)
  }
  const fit=core.rendered
  panel.zoom(8);await panel.show(40)
  const zoom=core.rendered-fit
  await panel.close()
  return {visible,clean,sizes,fit,zoom,turns,frames,hardware:'WAIVED_BY_USER / NOT_TESTED',method:'diagnostic only'}
 })
 fs.writeFileSync(path.join(out,channel+'.json'),JSON.stringify({errors,...result},null,2))
 console.log(channel,result.visible,result.clean,result.sizes,result.fit,result.zoom,'turn p95',result.turns.sort((a,b)=>a-b)[37],'callback gaps >12',result.frames.filter(x=>x>12).length)
 assert.deepEqual(errors,[])
 assert.ok(result.visible&&result.clean&&result.sizes.length===2&&result.sizes.every(a=>a[2]<800&&a[3]<600))
 assert.ok(result.fit===40&&result.zoom>1)
 await page.close()
})
