// Exercise actual pointer capture, committed pixels, cancellation and the page UI.
const {start,current,out}=require('./paired-ink.cjs')
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {chromium}=require('playwright')
async function test(){
 // Software raster mode allows byte-exact preview/commit checks independent
 // of Chromium's automatic GPU-to-CPU switches during pixel readbacks.
 const exact=process.env.GPU!=='1'
 const url=await start(current),browser=await chromium.launch({args:exact?['--disable-accelerated-2d-canvas']:[],channel:process.env.CHANNEL||'msedge'})
 fs.mkdirSync(out,{recursive:true})
 const p=await browser.newPage({viewport:{width:1180,height:800},hasTouch:true})
 const errors=[],q=s=>p.locator(s),m=p.mouse
 p.setDefaultTimeout(4500)
 p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
 const shot=name=>p.screenshot({path:path.join(out,name+'.png')})
 const idle=()=>q('#desk[aria-busy=true]').waitFor({state:'detached'})
 const act=async(a,id)=>{
  await idle()
  const prefix=await q('#panel').isVisible()?'#panel ':''
  await q(prefix+'[data-do="'+a+'"]'+(id?'[data-id="'+id+'"]':'')+':visible').first().click()
  await idle()
 }
 const frames=()=>p.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok()))))
 const center=async sel=>{
  const b=await q(sel).first().boundingBox()
  assert(b,sel)
  return [b.x+b.width/2,b.y+b.height/2]
 }
 const hash=async(sel='.artwork')=>q(sel).evaluate(c=>{
  const data=new Uint32Array(c.getContext('2d').getImageData(0,0,c.width,c.height).data.buffer)
  let h=0;for(let i=0;i<data.length;i++)if(data[i])h=Math.imul(h^i^data[i],16777619)
  return h
 })
 const shape=async name=>{await act('insert');await act('shape');await act('shapeAdd',name);await q('#selection').waitFor()}
 const down=async([x,y],dx,dy)=>{
  await m.move(x,y);await m.down();await m.move(x+dx,y+dy,{steps:5});await frames()
 }
 const drag=async(sel,x,y,name,cancel=false)=>{
  const before=await hash()
  const original=await q('#selection').getAttribute('style')
  await down(await center(sel),x,y)
  const during=await hash()
  await q('.artwork').evaluate(c=>window.savedPixels=c.getContext('2d').getImageData(0,0,c.width,c.height).data)
  assert.notEqual(during,before,name+' must change artwork before release')
  if(name)await shot(name)
  if(cancel)await p.keyboard.press('Escape')
  await m.up();await frames()
  if(cancel){
   assert.equal(await q('#selection').getAttribute('style'),original)
   if(exact)assert.equal(await hash(),before,'cancel restores artwork')
  }
  else{
   const diff=await q('.artwork').evaluate(c=>{
    const data=c.getContext('2d').getImageData(0,0,c.width,c.height).data
    let error=0,peak=0,total=0
    for(let i=3;i<data.length;i+=4){
     const diff=Math.abs(data[i]-window.savedPixels[i])
     error+=diff;total+=data[i];peak=Math.max(peak,diff)
    }
    return {delta:error/total,peak}
   })
   console.log(name,diff)
   if(exact)assert.equal(await hash(),during,name+' final pixels should match last frame')
   else assert(diff.delta<.02,name+' GPU coverage should match last frame')
  }
  return {before,during:await hash()}
 }
 try{
  await p.goto(url);await act('new');await act('create','Canvas');await q('#panel .primary').click()
  await q('.studio.editor-ready').waitFor()
  const actions=await q('.editBar button').evaluateAll(bs=>bs.map(b=>b.dataset.do))
  assert.deepEqual(actions,['insert','options'])
  assert.equal(await q('.studio header :is(.settings-trigger,.reading-trigger)').count(),0)
  await act('options');await shot('document-menu')
  assert.equal(await q('#panel [data-do=attach],#panel [data-do=link]').count(),0)
  await act('paper');await q('[name=profile]').selectOption('A4');await q('[name=rule]').selectOption('Dots')
  await q('[data-tone="#fbf3df"]').click();await shot('page-settings');await act('dismiss')
  await act('insert');await shot('insert-menu');await act('elements');await q('[data-element=Check]').click()
  assert.equal(await q('.element-handle').count(),0)
  await q('[data-action=undo]').click();await frames()
  await shape('Triangle')
  await shot('triangle')
  const tip=await drag('.joint',54,-38,'live-vertex')
  await q('[data-action=undo]').click();await frames()
  if(exact)assert.equal(await hash(),tip.before)
  else assert.notEqual(await hash(),tip.during)
  await q('[data-action=redo]').click();await frames()
  if(exact)assert.equal(await hash(),tip.during)
  await down([590,419],-135,90);await m.up();await frames()
  assert.notEqual(await hash(),tip.during,'unselected item should move on first drag')
  await drag('.rotate',79,28,'live-rotate')
  await drag('.resize',-20,46,'live-resize')
  await drag('.joint',-45,21,'',true)
  await p.keyboard.press('Delete');await q('#selection').waitFor({state:'detached'})
  assert.equal(await hash(),0,'Delete')
  await shape('Double arrow')
  const fixed=await center('[data-handle=joint-0]')
  await drag('[data-handle=joint-1]',88,64,'live-arrow')
  const after=await center('[data-handle=joint-0]')
  assert(Math.hypot(after[0]-fixed[0],after[1]-fixed[1])<1,'opposite endpoint drift')
  const end=await center('[data-handle=joint-1]')
  await down(end,0,310-end[1]);await m.up();await frames()
  const dock=await q('.studio .dock').boundingBox(),quick=await q('#context .quick').boundingBox()
  assert(quick.y>=dock.y+dock.height,'selection actions clear the pen dock')
  await shot('arrow-near-dock')
  await m.click(210,410);await q('#selection').waitFor({state:'detached'})
  await act('pageAdd');await q('.studio.editor-ready').waitFor()
  if(await q('.studio.selecting').count())await q('.dock [data-tool=pen]').click()
  await down([450,400],140,90);await m.up();await frames()
  await act('select');await m.click(506,436);await q('#selection').waitFor()
  const lineA=await center('[data-handle=line-start]')
  await down(await center('[data-handle=line-end]'),71,-38)
  await q('.line-preview').waitFor();await shot('line-stretch')
  await m.up();await q('.line-preview').waitFor({state:'detached'})
  const restored=await center('[data-handle=line-start]')
  assert(Math.hypot(restored[0]-lineA[0],restored[1]-lineA[1])<1)
  await down(await center('#selection'),96,-42)
  assert(await hash('.lifted-ink'));await shot('live-ink')
  await m.up();await q('.lifted-ink').waitFor({state:'detached'})
  await q('#selection').waitFor();await frames()
  const ink='[data-layer=committed]'
  assert(await hash(ink),'ink visible after move')
  await act('go','pages');await q('.slides .selected canvas').waitFor()
  assert.equal(await q('.slides .thumb').count(),2)
  assert(await q('.slides .selected canvas').evaluate(c=>{
   const pixels=c.getContext('2d').getImageData(0,0,c.width,c.height).data
   return pixels.some((v,i)=>i%4===0&&v<220)
  }),'thumbnail preserves thin ink')
  assert.equal(await q('.slides .selected').getAttribute('aria-label'),'Page 2')
  await shot('pages')
  await act('go','long');await q('#app.stacked .studio.editor-ready').waitFor();assert.equal(await q('.dock .tool-strip button').count(),13);assert(!await q('#side').isVisible())
  await act('go','pages');await act('page');await q('#app.stacked .studio.editor-ready').waitFor()
  await act('go','pages');await act('go','read');await q('.studio.editor-ready').waitFor()
  assert(await hash(),'original slide retains artwork')
  await act('options');await act('configure');await q('#panel.preferences[open]').waitFor()
  await p.keyboard.press('Escape');await q('#panel').waitFor({state:'hidden'})
  if(process.env.MATRIX==='1'){
   await act('pageAdd');await q('.studio.editor-ready').waitFor()
   await act('insert');await act('shape');await shot('shape-catalog')
   const kinds=await q('[data-do=shapeAdd]').evaluateAll(nodes=>nodes.map(n=>n.dataset.id))
   assert.equal(kinds.length,18)
   await act('dismiss')
   const cdp=await p.context().newCDPSession(p)
   const pen=(type,x,y)=>cdp.send('Input.dispatchMouseEvent',{type,button:'left',pointerType:'pen',x,y,buttons:type==='mouseReleased'?0:1,force:.6})
   for(const name of kinds){
    await shape(name)
    const handles=q('#selection .joint')
    const index=['Circle','Ellipse','Semicircle'].includes(name)?1:['Square','Rectangle'].includes(name)?3:0
    const h=handles.nth(index),b=await h.boundingBox()
    const x=b.x+b.width/2,y=b.y+b.height/2
    const original=await hash()
    const sign=index===3?-1:1
    await pen('mousePressed',x,y)
    await pen('mouseMoved',x+38*sign,y-30);await frames()
    const live=await hash()
    assert.notEqual(live,original,name+' pen geometry')
    await pen('mouseReleased',x+38*sign,y-30);await frames()
    if(exact)assert.equal(await hash(),live,name+' pen commit')
    if(name==='Rectangle'){
     const fixed=await center('[data-handle=joint-5]')
     await drag('[data-handle=joint-3]',-24,-20,'live-rectangle')
     const end=await center('[data-handle=joint-5]')
     assert(Math.hypot(end[0]-fixed[0],end[1]-fixed[1])<1)
     const r=await q('.rotate').boundingBox()
     await q('[data-scale=in]').click();await p.waitForTimeout(450)
     assert.equal((await q('.rotate').boundingBox()).width,r.width)
     await drag('.resize',25,30,'zoom-resize')
     await q('[data-scale=reset]').click();await frames()
    }
    await p.keyboard.press('Delete');await q('#selection').waitFor({state:'detached'})
    assert.equal(await hash(),0,name+' deleted')
   }
   console.log('PASS pen drag and delete on all 18 shapes, rectangle anchor, zoom handles')
  }
  for(const width of [800,380]){
   await p.setViewportSize({width,height:860});await frames()
   await shot('editor-'+width)
   await act('go','pages');await shot('pages-'+width);await act('dismiss')
  }
  assert.deepEqual(errors,[])
  console.log('PASS live vertex, rotate, rotated resize, direct drag, undo/redo, cancel, arrow anchor, ink, menus and page modes')
 }catch(e){await shot('selection-failure');throw e}
 finally{await browser.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>current.close())
