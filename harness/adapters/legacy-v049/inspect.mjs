import {prepare,enter,host} from './host.mjs'
await host('chrome',async(browser,origin)=>{
 for(const key of ['T0-120','T4-main','T3-main','T2-0']){
  const {page,state}=await prepare(browser,origin,key)
  await enter(page,key)
  console.log(key,state,await page.evaluate(async()=>{
    const t=document.querySelector('.lui-ink')
    if(t.offsetWidth)for(const [type,button,buttons] of [['down',0,1],['move',-1,1],['up',0,0]]){
      t.dispatchEvent(new PointerEvent('pointer'+type,{pointerId:1,isPrimary:true,pointerType:'pen',clientX:500+(type==='move'?20:0),clientY:380,button,buttons,bubbles:true}))
    }
    await new Promise(r=>setTimeout(r,450))
    return [document.querySelector('.lm-pager span')?.textContent,document.querySelector('.lb-world')?.children.length,t.offsetWidth,
     document.querySelectorAll('[data-tool]').length,document.querySelectorAll('img[src^="blob:"]').length,document.querySelector('.lui-ink')?.width,lectureCanvas.catalog().length]
  }))
  await page.close()
 }
})
