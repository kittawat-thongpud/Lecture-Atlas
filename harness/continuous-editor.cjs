// End-to-end tests of the shared editor across layout and sheet boundaries.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {start,current,out}=require('./paired-ink.cjs')
const {chromium}=require('playwright')
async function test(){
 const url=await start(current)
 const browser=await chromium.launch({channel:process.env.CHANNEL||'msedge'})
 const p=await browser.newPage({viewport:{width:1280,height:800},hasTouch:true})
 fs.mkdirSync(out,{recursive:true})
 const q=sel=>p.locator(sel),m=p.mouse,errors=[]
 p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
 p.setDefaultTimeout(5500)
 const shot=name=>p.screenshot({path:path.join(out,'flow-'+name+'.png')})
 const idle=()=>q('#desk[aria-busy=true]').waitFor({state:'detached'})
 const click=async sel=>{await idle();await q(sel+':visible').first().click();await idle()}
 const act=async(a,id)=>click((await q('#panel').isVisible()?'#panel ':'')+'[data-do='+a+']'+(id?'[data-id="'+id+'"]':''))
 const mode=async id=>{await act('go','pages');await act('go',id)}
 const page=async n=>{await q('.pageBar [aria-label="'+n+' / 2"]').waitFor();await idle()}
 const paper=()=>q('.studio .paper').boundingBox()
 const dock=()=>q('.studio .dock button').evaluateAll(nodes=>nodes.map(b=>b.dataset.tool||b.dataset.do||b.ariaLabel))
 const active=sel=>q(sel).getAttribute('aria-pressed')
 const draw=async(x,y,x2,y2)=>{
  await m.move(x,y);await m.down();await m.move(x2,y2,{steps:9});await m.up();await idle()
 }
 const ink=async(expected=true)=>p.waitForFunction(flag=>{
  const c=document.querySelector('canvas[data-layer=committed]')
  return c&&c.width&&c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((v,i)=>i%4===3&&v>0)===flag
 },expected)
 const tool=t=>'.dock [data-tool='+t+']'
 try{
  await p.goto(url);await act('new');await act('create','Canvas');await click('#panel .primary')
  const single=await dock()
  await act('pageAdd');await page(2)
  await click(tool('brush'));await click(tool('brush'))
  await q('#tool-number').fill('12');await q('#tool-number').press('Tab');await click('.tool-title button')
  await click('.wells button:nth-child(2)')
  await draw(384,451,682,460);await ink()
  await p.evaluate(()=>window.editor=document.querySelector('.studio'))
  await mode('long')
  assert(await p.evaluate(()=>window.editor===document.querySelector('.studio')))
  assert.deepEqual(await dock(),single)
  assert.equal(await active(tool('brush')),'true')
  assert.equal(await q('.flow-controls,.flow-ink').count(),0)
  await click('[data-action=undo]');await ink(false)
  await click('[data-action=redo]');await ink()
  const base=await paper()
  await m.move(684,474);await m.wheel(0,-Math.round(base.height*.44))
  await q('.continuous .sheet-preview:not([hidden])').first().waitFor()
  await p.waitForTimeout(300)
  await shot('both')
  const lower=await paper()
  assert(lower.y>290)
  await page(2)
  const cdp=await p.context().newCDPSession(p)
  const pen=(type,x,y)=>cdp.send('Input.dispatchMouseEvent',{type,pointerType:'pen',button:'left',buttons:type==='mouseReleased'?0:1,force:.7,x,y})
  // Hold a page transition deterministically. A real CDP pen must draw on
  // the visible target before mount, then keep writing across pointer transfer.
  await p.evaluate(async()=>{
   const {Editor}=await import('/L5/desk/editor.js')
   const old=Editor.prototype.remount
   Editor.prototype.remount=async function(...args){
    Editor.prototype.remount=old
    await new Promise(resolve=>window.resumeTurn=resolve)
    return old.apply(this,args)
   }
  })
  const y=lower.y-96
  await pen('mousePressed',420,y);await pen('mouseMoved',560,y)
  await p.waitForFunction(()=>window.resumeTurn!==undefined)
  await p.waitForFunction(y=>{
   const c=document.querySelector('canvas[data-layer=live-turn]')
   if(!c)return false
   const r=c.getBoundingClientRect()
   return r.width>0&&c.getContext('2d').getImageData((420-r.x)*c.width/r.width-2,(y-r.y)*c.height/r.height-2,8,8).data.some((v,i)=>i%4===3&&v>0)
  },y)
  await shot('pen-bridge')
  await p.evaluate(()=>window.resumeTurn())
  await page(1)
  assert.equal(await q('canvas[data-layer=live-turn]').count(),0)
  await pen('mouseMoved',700,y);await pen('mouseReleased',740,y)
  await ink()
  await click('[data-action=undo]');await ink(false)
  // Canceled pen contact should leave the other page's original ink untouched.
  await p.evaluate(y=>{
   const app=document.querySelector('#app')
   for(const type of ['pointerdown','pointermove','pointercancel']){
    const e=new PointerEvent(type,{clientX:630,clientY:y,pointerType:'pen',pressure:.8,pointerId:55,bubbles:true,buttons:1})
    ;(type==='pointerdown'?app.querySelector('.lui-ink'):app).dispatchEvent(e)
   }
  },lower.y+114)
  await page(2);await ink()
  assert.equal(await q('canvas[data-layer=live-turn]').count(),0)
  console.log('PASS live preview through delayed page turn, pen capture transfer, single undo and canceled neighbour contact')
  // One stroke on the other visible sheet, without an activation click.
  await draw(390,lower.y-97,733,lower.y-70)
  await page(1);await ink()
  await shot('first-stroke')
  const first=await paper()
  assert(Math.abs(first.y+first.height+16-lower.y)<3,'no recenter on direct contact')
  assert.equal(await active(tool('brush')),'true')
  assert.equal(await active('.wells button:nth-child(2)'),'true')
  await click(tool('brush'));assert.equal(await q('#tool-number').inputValue(),'12')
  await click('.tool-title button')
  await click(tool('erase'));await click(tool('erase'));await click('[data-erase=stroke]');await click('.tool-title button')
  await draw(520,lower.y-140,520,lower.y-45);await ink(false)
  await click('[data-action=undo]');await ink()
  await click('[data-do=select]');await m.click(520,lower.y-87);await q('#selection').waitFor()
  await shot('selector')
  await m.click(230,lower.y-95)
  await m.wheel(0,Math.round(base.height*.44));await page(2)
  await ink();assert.equal(await active('.tool-extras [data-do=select]'),'true')
  await act('insert');await act('shape');await act('shapeAdd','Triangle');await q('.joint').first().waitFor()
  await shot('triangle')
  await act('options');await act('paper');await q('[name=profile]').waitFor();await act('dismiss')
  await act('ruler');await q('#straightedge').waitFor();await act('ruler')
  await click('[data-scale=out]');await p.waitForTimeout(400)
  const zoom=await q('[data-scale=reset]').textContent()
  assert.notEqual(zoom,'100%')
  await mode('read');assert.equal(await q('body>.continuous').count(),0)
  assert.equal(await q('[data-scale=reset]').textContent(),zoom)
  await mode('long');await act('go','pages')
  assert(await q('[data-do=views]').isVisible())
  await shot('pages')
  await act('page');await page(1);await ink()
  assert.deepEqual(await dock(),single)
  await p.reload();await q('#app.stacked .editor-ready').waitFor();await page(1);await ink()
  await act('go','library');await q('#lookup').waitFor()
  assert.equal(await q('body>.continuous').count(),0)
  // Substrate and stylus behaviour must also survive a touch scroll in a PDF.
  const pdf=await require('pdf-lib').PDFDocument.create()
  for(let i=1;i<=2;i++)pdf.addPage([600,800]).drawText('Page '+i,{x:60,y:650})
  const picker=p.waitForEvent('filechooser')
  await act('import');await (await picker).setFiles({name:'Flow.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())})
  await q('.range').waitFor();await act('batch');await click('.names[aria-label="Flow.pdf"]')
  await page(1);await q('.pdfBase').waitFor()
  await mode('long');assert.deepEqual(await dock(),single)
  await pen('mousePressed',460,430);await pen('mouseMoved',670,450);await pen('mouseReleased',710,450);await ink()
  const touch=(type,points)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points.map(([x,y],i)=>({x,y,id:i+1,radiusX:4,radiusY:4}))})
  await touch('touchStart',[[630,700]])
  for(const y of [590,480,370,260,180,177]){await touch('touchMove',[[630,y]]);await p.waitForTimeout(32)}
  await touch('touchEnd',[])
  await page(2);await q('.pdfBase').waitFor()
  await ink(false)
  await click('[data-scale=reset]');await p.waitForTimeout(180)
  await draw(430,400,718,450);await ink();await shot('pdf')
  await touch('touchStart',[[550,465],[720,465]])
  for(const dx of [15,30,45,60]){await touch('touchMove',[[550-dx,465],[720+dx,465]]);await p.waitForTimeout(28)}
  await touch('touchEnd',[]);await p.waitForTimeout(250)
  assert.notEqual(await q('[data-scale=reset]').textContent(),'100%')
  await act('prev');await page(1);await ink()
  await mode('read');await ink()
  assert.deepEqual(errors,[])
  console.log('PASS shared editor, tools, history, neighbouring sheet contact, page-local ink, shape, ruler, zoom, saved views, reopen, PDF pen, swipe and pinch')
 }catch(e){await shot('failure');throw e}
 finally{await browser.close();current.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1})
