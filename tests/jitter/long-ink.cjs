// Deterministic coalesced stylus replay. No WebDriver round trip in the frame loop.
const { chromium, _android } = require('playwright');
const { createPreviewServer } = require('../../preview.cjs');
const { seed } = require('./fixture.cjs');
const fs = require('node:fs');
const path = require('node:path');

async function replay({frames, batch, burst}) {
  const canvas = document.querySelector('.lui-ink');
  const rect = canvas.getBoundingClientRect();
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  let line = 0;
  const sample = i => ({
    pointerType:'pen', isPrimary:true, pointerId:72, buttons:1,
    clientX:rect.left + rect.width * (burst ? .12 + (line%15)*.05 + (i%32)*.003 : .5 + .29 * Math.sin(i/85)),
    clientY:rect.top + rect.height * (burst ? .35 + (line%17)*.03 + .02*Math.sin(i/3) : .6 + .15 * Math.sin(i/19)),
    timeStamp:i, pressure:.52 + .38 * Math.cos(i/29), tiltX:30, tiltY:15, twist:i%360
  });
  const dispatch = (type,i,points) => {
    const event = new PointerEvent(type, {...sample(i), bubbles:true});
    if (points) Object.defineProperty(event,'getCoalescedEvents',{value:()=>points});
    canvas.dispatchEvent(event);
  };
  // Synthetic PointerEvents have no native capture target.
  canvas.setPointerCapture = () => {};
  const gaps = [];
  await frame();
  const started = performance.now();
  let previous = started;
  dispatch('pointerdown',0);
  for (let i=0; i<frames; i++) {
    if (burst && i && i%burst===0) {
      dispatch('pointerup',i*batch);
      // Leave time for the normal autosave timer between pen contacts.
      for (let pause=0;pause<2;pause++) {
        await frame();
        const now = performance.now();
        gaps.push(now-previous);
        previous = now;
      }
      line++;
      dispatch('pointerdown',i*batch);
    }
    const points = Array.from({length:batch},(_,j)=>sample(i*batch+j+1));
    dispatch('pointermove',(i+1)*batch,points);
    await frame();
    const now = performance.now();
    gaps.push(now-previous);
    previous = now;
  }
  dispatch('pointerup',frames*batch);
  delete canvas.setPointerCapture;
  await frame();
  return {gaps, started};
}
(async () => {
  const server = createPreviewServer(process.env.JITTER_WEB_ROOT);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser, device;
  try {
    const serial = process.env.JITTER_ANDROID_SERIAL;
    let page;
    if (serial) {
      device = (await _android.devices({omitDriverInstall:true})).find(d=>d.serial()===serial);
      if (!device) throw Error('Android benchmark device unavailable');
      page = await (await device.webView({pkg:'com.lectureboard.workspace',timeout:15000})).page();
      await page.reload();
    } else {
      browser = await chromium.launch({channel:process.env.LECTURE_BROWSER_CHANNEL || 'msedge'});
      page = await browser.newPage({viewport:{width:1280,height:720}});
      await page.goto('http://127.0.0.1:'+server.address().port);
    }
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    const pdf = fs.readFileSync(path.join(__dirname,'../fixtures/two-pages.pdf')).toString('base64');
    const dense = process.env.JITTER_ACCUMULATE === '1';
    const strokes = dense ? Number(process.env.JITTER_INK_COUNT || 5000) : 1000;
    const burst = dense ? 4 : 0, frames = dense ? Number(process.env.JITTER_LINES_PER_TOOL || 120)*burst : 240, batch = 8;
    if (![frames,strokes].every(n=>Number.isSafeInteger(n) && n>0)) throw Error('Expected positive stroke counts');
    const gifs = process.env.JITTER_GIFS === '1' ? 8 : 0;
    await page.evaluate(seed,{pdf,strokes,points:64,dense});
    if (gifs) await require('./gif-fixture.cjs').addGifs(page,gifs);
    await page.reload();
    await page.locator('[data-item-id="jitter-book/2"] .lc-doc-open').click();
    if (dense) await page.locator('.lui-ink[data-replaying]').waitFor({state:'detached',timeout:90000});
    if (gifs) await page.waitForFunction(n=>document.querySelectorAll('.lui-motion-layers img[src]').length===n,gifs);
    await page.waitForTimeout(1500);
    if (dense) await page.evaluate(()=>{
      window.saveStarts = [];
      window.saveTimes = [];
      const write = lectureCanvasStorage.write;
      lectureCanvasStorage.write = async function(...args) {
        const begin = performance.now();
        saveStarts.push(begin);
        await write.apply(this,args);
        saveTimes.push(performance.now()-begin);
      };
      window.tasks = [];
      new PerformanceObserver(items=>tasks.push(...items.getEntries().map(t=>t.duration))).observe({type:'longtask'});
    });
    const results = {};
    for (const tool of ['brush','pencil','fountain','marker','pen']) {
      const button = page.locator('.lui-tool-dock [data-tool="'+tool+'"]');
      if (await button.getAttribute('aria-pressed') !== 'true') await button.click();
      const {gaps,started} = await page.evaluate(replay,{frames,batch,burst});
      const sorted = gaps.slice(dense ? 0 : 1).sort((a,b)=>a-b);
      const p = n=>Number(sorted[Math.ceil(sorted.length*n)-1].toFixed(2));
      const stats = {p50:p(.5),p95:p(.95),p99:p(.99),max:p(1),over50:sorted.filter(t=>t>50).length};
      console.log(tool,stats);
      results[tool] = {stats,gaps,started};
    }
    const metrics = dense ? await page.evaluate(()=>({saveTimes,saveStarts,tasks})) : undefined;
    if (dense) console.log('autosaves',metrics.saveTimes.length,'long tasks',metrics.tasks.length);
    await page.locator('[data-action="leave-board"]').click();
    await page.waitForFunction(async ({strokes,tools,points})=>{
      const state = await window.lectureCanvasStorage.read();
      const saved = state?.ink.find(([id])=>id==='jitter-book/2')?.[1]?.slice(strokes);
      return saved?.length===tools.length && saved.every((s,i)=>s.tool===tools[i] && s.points.length===points*3);
    },{strokes:strokes+gifs,tools:Object.keys(results).flatMap(tool=>Array(burst ? frames/burst : 1).fill(tool)),points:(burst || frames)*batch+1},{timeout:15000,polling:250});
    if (dense) {
      await page.reload();
      await page.evaluate(async expected=>{
        await lectureCanvas.ready;
        const {ink} = await lectureCanvas.exportBundle({id:'jitter-book/2'});
        if (ink[0].length !== expected) throw Error('Incomplete ink after reload');
      },strokes+gifs+Object.keys(results).length*frames/burst);
    }
    if (errors.length) throw Error(errors.join('\n'));
    fs.writeFileSync(process.env.JITTER_OUT || 'build/long-ink.json',JSON.stringify({frames,batch,burst,strokes,gifs,serial,results,metrics}));
  } finally { await browser?.close(); await device?.close(); server.close(); }
})().catch(e=>{console.error(e); process.exitCode=1;});
