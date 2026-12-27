// Run after npm run build && node tools/site.mjs. Test in a fresh browser profile.
const {current,start,out}=require('./paired-ink.cjs')
const {chromium}=require('playwright')
const fs=require('node:fs'),assert=require('node:assert/strict')
async function check(){
 const url=await start(current),browser=await chromium.launch({channel:process.env.CHANNEL||'msedge'})
 fs.mkdirSync(out,{recursive:true})
 try{
  const p=await browser.newPage({viewport:{width:1280,height:800},hasTouch:true})
  const errors=[],q=s=>p.locator(s),click=s=>q(s).first().click()
  p.setDefaultTimeout(4500)
  p.on('pageerror',e=>errors.push(String(e)))
  await p.addInitScript(()=>{
   window.acks=[];window.refusal=undefined
   window.Worker=class extends Worker{
    constructor(...args){
     super(...args)
     this.ops=new Map()
     this.addEventListener('message',({data})=>{
      const op=this.ops.get(data.id)
      if(op)window.acks.push([op.kind,data.error||data.value?.revision,op.chunks.length,op.opId])
      this.ops.delete(data.id)
     })
    }
    postMessage(msg,...args){
     if(msg.job?.kind==='publish'){
      this.ops.set(msg.id,msg.job.op)
      if(msg.job.op.kind==='erase'&&!window.refusal){
       window.refusal=msg.job.op.opId
       queueMicrotask(()=>this.dispatchEvent(new MessageEvent('message',{data:{id:msg.id,error:'Writer busy'}})))
       return
      }
     }
     return super.postMessage(msg,...args)
    }
   }
  })
  await p.goto(url)
  await click('[data-do=new]')
  await click('#panel [data-do=create][data-id=Canvas]')
  await click('#panel .primary')
  const ready=()=>q('.studio.editor-ready').waitFor()
  await ready()
  const eraser='[data-tool=erase]',setMode=async mode=>{
   await click(eraser)
   await click('[data-erase='+mode+']')
   await click('.tool-title button')
   await q('.tool-config').waitFor({state:'hidden'})
  }
  const readPixels=()=>{
   const c=document.querySelector('canvas[data-layer="committed"]'),r=c.getBoundingClientRect()
   return [510,640,780].map(x=>c.getContext('2d').getImageData((x-r.left)*c.width/r.width-1,(400-r.top)*c.height/r.height-1,3,3).data.some((n,i)=>i%4===3&&n>15))
  }
  const read=()=>p.evaluate(readPixels)
  const status=()=>p.evaluate(()=>({error:document.querySelector('#panel[open]')?.innerText,acks:window.acks}))
  const expect=async expected=>{
   for(let i=0;i<60;i++){
    if(JSON.stringify(await read())===JSON.stringify(expected)||(await status()).error)break
    await p.waitForTimeout(30)
   }
   const state=await status()
   assert(!state.error,JSON.stringify(state))
   assert.deepEqual(await read(),expected)
  }
  await p.mouse.move(400,400);await p.mouse.down();await p.mouse.move(880,400,{steps:26});await p.mouse.up()
  await expect([true,true,true])
  await click(eraser);await setMode('point')
  await p.evaluate(()=>{
   const target=document.querySelector('.lui-ink')
   const emit=(type,x,y)=>target.dispatchEvent(new PointerEvent(type,{pointerId:76,pointerType:'pen',clientX:x,clientY:y,pressure:.73,tiltX:14,tiltY:35,buttons:type==='pointerup'?0:1,bubbles:true}))
   emit('pointerdown',640,360)
   emit('pointermove',640,440)
   // A long continuous rub, with only one crossing and one undo step.
   for(let i=0;i<3600;i++)emit('pointermove',640+Math.sin(i/17)*32,490+Math.cos(i/11)*16)
   emit('pointerup',640,490)
  })
  await expect([true,false,true])
  await setMode('segment')
  await p.mouse.click(510,400)
  await p.waitForFunction(()=>window.acks.some(([kind,rev])=>kind==='erase'&&rev===3)||!!document.querySelector('#panel[open]'))
  await expect([false,false,true])
  const undo='[data-action=undo]',redo='[data-action=redo]'
  await click(undo);await expect([true,false,true])
  await click(redo);await expect([false,false,true])
  await click('[data-do=go][data-id=library]:visible')
  const item='.names[aria-label*="canvas" i]'
  await q(item).first().waitFor()
  const {acks}=await status()
  assert.deepEqual(acks.map(r=>r.slice(0,2)),[['stroke',1],['erase','Writer busy'],['erase',2],['erase',3],['undo',4],['redo',5]])
  assert.equal(acks[1][3],acks[2][3],'retry must keep the operation identity')
  assert(acks[2][2]>1,'large path must cross a chunk boundary')
  assert.equal(acks[3][2],0,'short segment remains inline')
  await p.reload()
  await click(item);await ready()
  await expect([false,false,true])
  await click(undo);await expect([true,false,true])
  await click(undo);await expect([true,true,true])
  await click(redo);await expect([true,false,true])
  await click(redo);await expect([false,false,true])
  await click(eraser);await setMode('segment')
  await p.mouse.click(780,400);await expect([false,false,false])
  await click(undo);await expect([false,false,true])
  await click('[data-do=go][data-id=library]:visible');await q(item).first().waitFor()
  assert.deepEqual(errors,[])
  console.log('PASS Point → Segment, long pen path, undo/redo, reopen, remaining fragment')
 }finally{await browser.close()}
}
check().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>current.close())
