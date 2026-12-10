// Active GIF and decoder lifetime benchmark. Run in an isolated profile, like long-ink.
const {chromium,_android} = require('playwright');
const {seed} = require('./fixture.cjs');
const {addGifs} = require('./gif-fixture.cjs');
const {createPreviewServer} = require('../../preview.cjs');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const frames = 240;
const count = 8, offscreen = 40, strokes = 5000;

async function measure({frames,drag}) {
  const raf=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  const times=[], tasks=[];
  const observer=new PerformanceObserver(list=>tasks.push(...list.getEntries().map(entry=>entry.duration)));
  observer.observe({type:'longtask'});
  const target = document.querySelector('.lui-ink');
  const first=document.querySelector('.lui-motion-layers img[src]');
  const box=first?.getBoundingClientRect();
  const send=(name,x)=>target.dispatchEvent(new PointerEvent(name,{isPrimary:true,pointerType:'pen',pointerId:36,
    bubbles:true,buttons:name==='pointerup'?0:1,clientX:box.left+box.width/2+x,clientY:box.top+box.height/2}));
  await raf();
  let before=performance.now();
  if (drag) {target.setPointerCapture=()=>{};send('pointerdown',0);}
  for (let i=0;i<frames;i++) {
    if (drag) send('pointermove',40*Math.sin(i/14));
    await raf();
    const now=performance.now();times.push(now-before);before=now;
  }
  if (drag) {send('pointerup',32);delete target.setPointerCapture;}
  await raf();
  const release=performance.now()-before;
  await raf();
  observer.disconnect();
  const sorted=times.slice().sort((a,b)=>a-b);
  const p=q=>Number(sorted[Math.ceil(q*frames)-1].toFixed(2));
  return {stats:{p50:p(.5),p95:p(.95),p99:p(.99),max:p(1),over50:times.filter(t=>t>50).length,
    release:+release.toFixed(2),playing:document.querySelectorAll('img.atlas-gif[src]').length},times,tasks};
}
(async()=>{
  const serial=process.env.JITTER_ANDROID_SERIAL;
  let browser,device,server,page;
  try {
    if(serial){
      device=(await _android.devices({omitDriverInstall:true})).find(d=>d.serial()===serial);
      page=await (await device.webView({pkg:'com.lectureboard.workspace',timeout:15000})).page();
      await page.reload();
    } else {
      server=createPreviewServer();
      await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
      browser=await chromium.launch({channel:process.env.LECTURE_BROWSER_CHANNEL || 'msedge'});
      page=await browser.newPage({viewport:{width:1280,height:720}});
      await page.goto('http://127.0.0.1:'+server.address().port);
    }
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    const pdf=fs.readFileSync(__dirname+'/../fixtures/two-pages.pdf').toString('base64');
    await page.evaluate(seed,{pdf,strokes,points:64,dense:true});
    await addGifs(page,count,offscreen);
    await page.reload();
    const results={};
    const sample=async(name,drag=false)=>{
      await page.waitForTimeout(500);
      const result=results[name]=await page.evaluate(measure,{frames,drag});
      console.log(name,result.stats);
      assert.equal(result.stats.playing,name==='library'?0:count);
    };
    await page.locator('[data-item-id="jitter-book/2"] .lc-doc-open').click();
    await page.waitForFunction(n=>document.querySelectorAll('.lui-motion-layers img[src]').length===n,count);
    await sample('canvas');
    await page.locator('[data-tool="lasso"]').click();
    const first=page.locator('.lui-motion-layers img').first();
    const box=await first.boundingBox();
    await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
    await page.locator('.lui-selection-frame:visible').waitFor();
    const before=await first.boundingBox();
    for (const run of ['drag','drag2','drag3']) await sample(run,true);
    assert.ok(Math.abs((await first.boundingBox()).x-before.x)>5,'GIF did not move');
    await page.locator('[data-action="leave-board"]').click();
    await page.locator('[data-item-id="jitter-map"] .lc-doc-open').click();
    await page.locator('.lb-world .atlas-gif[src]').first().waitFor();
    await sample('board');
    assert.equal(await page.locator('.lb-world .atlas-gif:not([src])').count(),offscreen);
    await page.getByRole('button',{name:'Back to Library',exact:true}).click();
    await sample('library');
    assert.deepEqual(errors,[]);
    fs.writeFileSync(process.env.JITTER_OUT || 'build/gif-motion.json',JSON.stringify({serial,frames,count,offscreen,strokes,results}));
  } finally {await browser?.close();await device?.close();server?.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
