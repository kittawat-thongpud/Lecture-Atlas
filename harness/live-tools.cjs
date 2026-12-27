// Run after npm run build && node tools/site.mjs. Isolated Playwright profile.
const {current,start,out}=require('./paired-ink.cjs')
const {chromium}=require('playwright')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
async function check(){
 const url=await start(current),browser=await chromium.launch({channel:process.env.CHANNEL||'msedge'})
 fs.mkdirSync(out,{recursive:true})
 try{
  const p=await browser.newPage({viewport:{width:1280,height:800},hasTouch:true})
  const errors=[],q=s=>p.locator(s)
  p.setDefaultTimeout(4500)
  p.on('pageerror',e=>errors.push(String(e)))
  await p.goto(url)
  const shot=name=>p.screenshot({path:path.join(out,name+'.png')})
  const click=async s=>q(s).first().click()
  await click('[data-do=new]')
  await click('#panel [data-do=create][data-id=Canvas]')
  await click('#panel .primary')
  await q('.settings-trigger').waitFor()
  const button=t=>'[data-tool='+t+']'
  const dialog='.tool-config'
  const done=async()=>{await click('.tool-title button');await q(dialog).waitFor({state:'hidden'})}
  const number=async n=>{await q('#tool-number').fill(String(n));await q('#tool-number').press('Tab')}
  const undo='[data-action=undo]',redo='[data-action=redo]'
  assert(await q(undo).isDisabled())
  assert(await q(redo).isDisabled())
  const eraserX=async()=>Math.round((await q(button('erase')).boundingBox()).x)
  const initialX=await eraserX()
  await q(button('brush')).tap()
  assert(!await q(dialog).isVisible())
  await q(button('brush')).tap()
  await number(0.1)
  await done()
  assert.equal(await q('.tip-value').innerText(),'0.1')
  await click(button('pen'));await click('.tip-size')
  await number(8)
  assert(await q('.tool-opacity').isVisible())
  assert(!await q('.erase-options').isVisible())
  await shot('pen');await done()
  await p.mouse.move(640,400)
  await q('.tool-tip').waitFor()
  const checkSize=async diameter=>{
   await q('.tool-tip').waitFor()
   const tip=await q('.tool-tip').evaluate(el=>{
    const paper=document.querySelector('.paper'),{x,width}=el.getBoundingClientRect()
    const fit=Math.min(innerWidth/paper.offsetWidth,innerHeight/paper.offsetHeight)
    return {x,width,scale:paper.getBoundingClientRect().width/paper.offsetWidth/fit}
   })
   assert(Math.abs(tip.width-diameter*tip.scale)<.1,JSON.stringify(tip))
   assert(Math.abs(tip.x+tip.width/2-640)<.15)
  }
  await checkSize(8)
  const line=async (x,y,x2,y2)=>{
   await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x2,y2,{steps:18});await p.mouse.up()
  }
  const pixels=({x,y,ink,layer})=>{
   const c=document.querySelector('canvas[data-layer="'+layer+'"]'),r=c.getBoundingClientRect()
   const [a,b]=[Math.floor((x-r.left)/r.width*c.width),Math.floor((y-r.top)/r.height*c.height)]
   const alpha=c.getContext('2d').getImageData(a-1,b-1,3,3).data.some((v,i)=>i%4===3&&v>15)
   return ink===alpha
  }
  const expect=async(x,y,ink,layer='committed')=>{
   try{await p.waitForFunction(pixels,{x,y,ink,layer})}
   catch(e){throw Error('at '+x+','+y+' '+layer+' ink='+ink+' '+errors.join('; '),{cause:e})}
  }
  await click('.tip-size');await number(40);await done()
  await line(432,570,865,570);await expect(640,553,true)
  await click(button('erase'));assert.equal(await eraserX(),initialX);await click('.tip-size')
  assert.equal(await q('#tool-number').inputValue(),'24')
  await number(12);await done()
  await p.mouse.move(640,552);await p.mouse.down()
  await expect(640,553,false);await expect(640,563,true);await expect(640,570,true)
  await p.mouse.up()
  await p.mouse.click(640,552)
  await p.waitForTimeout(120)
  await click(undo);await expect(640,553,true)
  await click(redo);await expect(640,553,false)
  await click(undo);await expect(640,553,true)
  await click(undo);await expect(640,570,false)
  await click('.tip-size');await number(24);await done()
  await click(button('pen'));await click('.tip-size');await number(8);await done()
  await line(432,400,865,400);await expect(640,400,true)
  await click(button('erase'));await click(button('erase'))
  assert(!await q('.tool-opacity').isVisible())
  assert.equal(await q('#tool-number').inputValue(),'24')
  assert.equal(await q('[data-erase=point]').getAttribute('aria-pressed'),'true')
  await number(48);await click('[data-erase=point]');await shot('eraser');await done()
  await p.mouse.move(640,400);await checkSize(48)
  await p.mouse.down();await expect(640,400,false);await expect(510,400,true)
  await p.mouse.move(748,400,{steps:16});await expect(743,400,false)
  await shot('during-erase')
  await p.mouse.up();await click(undo)
  await expect(640,400,true);await expect(743,400,true)
  await click(redo);await expect(640,400,false);await expect(510,400,true)
  await p.keyboard.press('Control+z');await expect(640,400,true)
  await line(565,500,660,500)
  await p.waitForTimeout(180)
  assert(await q(redo).isEnabled(),'empty sweep lost redo')
  await p.keyboard.press('Control+y');await expect(640,400,false)
  await p.keyboard.press('Control+z');await expect(640,400,true)
  const stylus=type=>p.evaluate(type=>document.querySelector('.lui-ink').dispatchEvent(new PointerEvent(type,{pointerId:76,pointerType:'pen',clientX:511,clientY:400,pressure:.7,buttons:1,bubbles:true})),type)
  await stylus('pointerdown');await expect(511,400,false)
  await stylus('pointercancel');await expect(511,400,true)
  assert(await q(redo).isEnabled(),'cancelled sweep lost redo')
  await click('[data-scale=in]');await p.mouse.move(640,400);await checkSize(48)
  await click('[data-scale=reset]')
  for(const kind of ['segment','stroke']){
   await click('.tip-size');await click('[data-erase='+kind+']');await done()
   await p.mouse.move(640,400);await p.mouse.down();await expect(510,400,false)
   await p.mouse.up();await p.keyboard.press('Control+z');await expect(510,400,true)
   await p.keyboard.press('Control+Shift+z');await expect(510,400,false)
   await click(undo);await expect(510,400,true)
  }
  await click(button('marker'));await line(432,465,865,465)
  await expect(640,465,true,'highlight')
  await click(button('erase'));await p.mouse.move(640,365);await p.mouse.down();await p.mouse.move(640,503,{steps:16})
  await expect(510,400,false);await expect(640,465,false,'highlight')
  await p.mouse.up()
  await click(undo);await expect(510,400,true);await expect(640,465,true,'highlight')
  await click(redo);await expect(510,400,false);await expect(640,465,false,'highlight')
  await click('[data-do=go][data-id=library]:visible')
  await q('.names[aria-label*="canvas" i]').first().waitFor()
  await p.reload()
  await click('.names[aria-label*="canvas" i]')
  await q('.settings-trigger').waitFor()
  await click(undo);await expect(510,400,true);await expect(640,465,true,'highlight')
  await click(redo);await expect(510,400,false);await expect(640,465,false,'highlight')
  for(const width of [800,380]){
   await p.setViewportSize({width,height:820})
   if(await q(button('erase')).getAttribute('aria-pressed')!=='true')await click(button('erase'))
   await click('.tip-size')
   await shot('tools-'+width)
   assert(await q('.erase-options').isVisible())
   await done()
   await shot('dock-'+width)
  }
  assert.deepEqual(errors,[])
  console.log('PASS • live contact, point/segment/stroke, cancellation, empty sweeps, pen and highlighter, undo, redo, reopen, tip geometry and tool UI')
 }finally{await browser.close()}
}
check().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>current.close())
