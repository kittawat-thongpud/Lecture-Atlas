// Compare a built site with SITE=.../build/site. Browser callback and DOM timing only.
const {start,current,out}=require('./paired-ink.cjs')
const {chromium}=require('playwright')
const {PDFDocument}=require('pdf-lib')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const baseline=!!process.env.SITE
async function main(){
 const url=await start(current),browser=await chromium.launch({channel:process.env.CHANNEL||'msedge'})
 const p=await browser.newPage({viewport:{width:1280,height:800},hasTouch:true})
 p.setDefaultTimeout(9000)
 const errors=[],rows={}
 p.on('pageerror',e=>errors.push(String(e)))
 const q=s=>p.locator(s)
 const idle=()=>q('#desk[aria-busy=true]').waitFor({state:'detached'})
 const click=async s=>{await idle();await q(s+':visible').first().click();await idle()}
 const act=async(a,id)=>click((await q('#panel').isVisible()?'#panel ':'')+'[data-do='+a+']'+(id?'[data-id="'+id+'"]':''))
 const pause=ms=>p.waitForTimeout(ms)
 const snap=()=>p.evaluate(()=>({...window.counts,connected:document.querySelectorAll('.sheet-preview').length}))
 const reset=()=>p.evaluate(()=>{for(const k in window.counts)window.counts[k]=0})
 const page=async(n,total)=>{await q('.pageBar [aria-label="'+n+' / '+total+'"]').waitFor();await idle()}
 const warm=async()=>{await idle();await pause(540)}
 const turn=async name=>p.evaluate(async name=>{
  const btn=document.querySelector('.pageBar [data-do='+name+']'),desk=document.querySelector('#desk')
  const t=performance.now(),old=document.querySelector('.studio')
  btn.click()
  let first=null,blank=0
  for(let i=0;i<1500;i++){
   await new Promise(ok=>requestAnimationFrame(ok))
   const elapsed=performance.now()-t
   const overlay=document.querySelector('.page-curtain :is(img,canvas)')
   const ready=!old.isConnected&&desk.getAttribute('aria-busy')!=='true'
   if(first==null&&(overlay||ready))first=elapsed
   if(!overlay&&!document.querySelector('.studio.editor-ready .paper'))blank++
   if(ready)return {first,ready:elapsed,blank}
  }
  throw Error('page did not open')
 },name)
 const paired=async(key)=>{
  await warm();await reset()
  const turns=[]
  for(let i=0;i<8;i++){turns.push(await turn(i%2?'next':'prev'));await pause(110)}
  await warm()
  const med=k=>+turns.map(t=>t[k]).sort((a,b)=>a-b)[3].toFixed(1)
  rows[key]={...await snap(),first:med('first'),ready:med('ready'),blank:turns.reduce((n,t)=>n+t.blank,0)}
  if(!baseline){assert.equal(rows[key].workers,0);assert.equal(rows[key].blank,0);assert(rows[key].encodes<=1)}
 }
 try{
  await p.goto(url)
  await p.evaluate(async()=>{
   window.counts={tiles:0,reads:0,pdf:0,encodes:0,opens:0,workers:0,raf:0}
   const {Shelf}=await import('/L4/library/catalog.js'),{Editor}=await import('/L5/desk/editor.js')
   const {Surfaces}=await import('/L5/surfaces.js')
   const draw=Surfaces.prototype.tiles
   Surfaces.prototype.tiles=function(...args){counts.tiles++;return draw.apply(this,args)}
   const blob=Shelf.prototype.blob,sheet=Editor.prototype.sheet,encode=HTMLCanvasElement.prototype.toBlob,raf=window.requestAnimationFrame
   window.requestAnimationFrame=function(...args){counts.raf++;return raf.apply(window,args)}
   Shelf.prototype.blob=function(key){if(key.startsWith('preview/'))counts.reads++;else counts.pdf++;return blob.call(this,key)}
   Editor.prototype.sheet=function(...args){counts.opens++;window.ed=this;return sheet.apply(this,args)}
   HTMLCanvasElement.prototype.toBlob=function(...args){counts.encodes++;return encode.apply(this,args)}
   window.Worker=class extends Worker{constructor(...args){super(...args);counts.workers++}}
  })
  await act('new');await act('create','Canvas');await click('#panel .primary')
  for(let i=1;i<=5;i++){
   if(i>1){await act('pageAdd');await page(i,i)}
   await p.mouse.move(380,320+20*i);await p.mouse.down();await p.mouse.move(700,370+22*i,{steps:6});await p.mouse.up()
  }
  await act('go','pages');await act('go','long')
  await warm();await reset()
  const original=await p.evaluate(()=>document.querySelector('.paper').getBoundingClientRect().height)
  await p.mouse.move(680,485);await p.mouse.wheel(0,-Math.round(original*.37));await warm()
  rows.reveal=await snap()
  if(!baseline){assert.equal(rows.reveal.reads,0,'preload missed the first boundary');await q('.sheet-preview:not([hidden]) :is(img,canvas)').first().waitFor()}
  for(let i=0;i<3;i++){
   await p.mouse.wheel(0,Math.round(original*.37));await pause(180)
   await p.mouse.wheel(0,-Math.round(original*.37));await pause(180)
  }
  await warm();rows.edge=await snap()
  if(!baseline)assert.equal(rows.edge.reads,0,'redecoded a nearby poster')
  await reset()
  for(let i=0;i<4;i++){
   await p.mouse.wheel(0,(i%2?1:-1)*Math.round(original*.51))
   await page(i%2?5:4,5);await pause(130)
  }
  rows.scroll=await snap()
  await act('go','pages');await act('go','read')
  await paired('single')
  if(!baseline)assert.equal(rows.single.tiles,0,'warm pages rebuilt committed tiles')
  const hasInk=()=>p.evaluate(()=>{
   const c=document.querySelector('canvas[data-layer=committed]')
   return c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((v,i)=>i%4===3&&v>0)
  })
  assert(await hasInk(),'warm page lost ink')
  await act('go','library');await q('#lookup').waitFor()
  // Return after a cold detach. The image for page 3 must be available
  // while the viewport is still on page 5. Then approach an unloaded page.
  await click('.names[aria-label="Untitled Canvas"]')
  await page(5,5)
  await act('go','pages');await act('go','long')
  await click('[data-scale=reset]');await warm()
  const windowState=()=>p.evaluate(()=>{
   const {d}=ed.lib.current()
   return {
    cached:d.pages.map(p=>!!ed.cache?.slots.get(p)?.poster),
    visible:d.pages.map(p=>!!document.querySelector('.sheet-preview[data-sheet="'+p.id+'"]')),
   }
  })
  assert(await hasInk(),'reopened page lost ink')
  const before=await windowState()
  assert(!before.visible[2],'test target must be offscreen')
  if(!baseline){assert(before.cached[2]);assert(!before.cached[0])}
  await reset()
  for(const n of [4,3]){
   await p.mouse.move(600,485);await p.mouse.wheel(0,-Math.round(original+14))
   await page(n,5);await warm()
  }
  assert(await hasInk(),'newly loaded page lost ink')
  const after=await windowState()
  rows.ahead={...await snap(),preloaded:after.cached[0],visible:after.visible[0]}
  if(!baseline){assert(after.cached[0]);assert(!after.visible[0])}
  await reset();await pause(500)
  rows.continuousIdle=await snap()
  if(!baseline){assert.equal(rows.continuousIdle.raf,0);assert.equal(rows.continuousIdle.reads,0)}
  await act('go','library');await q('#lookup').waitFor()
  const pdf=await PDFDocument.create()
  for(let i=0;i<5;i++)pdf.addPage([600,800]).drawText('Lecture '+i,{x:45,y:460})
  const chooser=p.waitForEvent('filechooser');await act('import')
  await (await chooser).setFiles({name:'Cache.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())})
  await q('.range').waitFor();await act('batch');await click('.names[aria-label="Cache.pdf"]')
  await page(1,5);await q('.pdfBase').waitFor()
  await act('next');await page(2,5)
  await paired('pdf')
  await reset();await pause(500);rows.idle=await snap()
  assert.deepEqual(errors,[])
  if(!baseline){assert.equal(rows.idle.raf,0,'idle frame loop');assert.equal(rows.pdf.reads,0);assert.equal(rows.pdf.pdf,0);assert.equal(rows.idle.opens+rows.idle.reads+rows.idle.pdf+rows.idle.encodes,0)}
 }finally{
  console.table(rows)
  fs.mkdirSync(out,{recursive:true})
  fs.writeFileSync(path.join(out,(baseline?'build77':'current')+'-pages.json'),JSON.stringify({rows,errors},null,2))
  if(errors.length)console.error(errors)
  await browser.close()
 }
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>current.close())
