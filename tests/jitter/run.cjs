// Run on an isolated desktop browser, or point JITTER_ANDROID_SERIAL at a dedicated
// Android test profile running the debug APK. No instrumentation is shipped in the app.
const { chromium, _android } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { createPreviewServer } = require('../../preview.cjs');
const { seed } = require('./fixture.cjs');
const { installProbe } = require('./probe.cjs');

const serial = process.env.JITTER_ANDROID_SERIAL;
const stress = process.env.JITTER_STRESS === '1';
const cold = process.env.JITTER_COLD === '1';
const zoomSweep = process.env.JITTER_ZOOM_SWEEP === '1';
const strokeTiming = process.env.JITTER_STROKE_TIMING === '1';
const profiling = process.env.JITTER_PROFILE === '1';
const nativeInput = process.env.JITTER_NATIVE === '1';
const rounds = Number(process.env.JITTER_ROUNDS || (stress ? 3 : 30));
const warmups = stress ? 1 : 2;
const strokes = stress ? 1000 : 128, points = stress ? 64 : 32;
const input = process.env.JITTER_INPUT || (serial ? 'pen' : 'mouse');
const out = process.env.JITTER_OUT || path.resolve(__dirname, '../../build/jitter',
  [serial ? 'android' : 'desktop', input, stress ? 'stress' : 'normal', profiling ? 'profile' : 'timing'].join('-') + '.json');
const root = path.resolve(__dirname, '../..');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const card = id => '[data-item-id="' + id + '"] .lc-doc-open';
const action = id => '[data-action="' + id + '"]';
const tool = id => '[data-tool="' + id + '"]';
const pressed = id => tool(id) + '[aria-pressed="true"]';
const catalog = '.lc-results:not([aria-busy]) ' + card('jitter-note');
const mini = '[data-screen="mini"]:not([hidden]) ';
const board = '[data-screen="map"]:not([hidden]) ';
const pdf = '.lm-pager span';
const ready = (selector, text, pdfPaint = false) => ({selector, text, pdf:pdfPaint});

async function main() {
  if (!Number.isInteger(rounds) || rounds < 1 || !['pen','mouse','touch'].includes(input)) throw Error('Invalid test options');
  fs.mkdirSync(path.dirname(out), {recursive:true});
  let browser, device, server;
  const channel = process.env.LECTURE_BROWSER_CHANNEL || 'msedge';
  const hostBrowser = process.platform === 'win32' && channel === 'msedge' ? 'Windows Edge' : os.platform() + ' ' + channel;
  const data = { commit:execFileSync('git', ['rev-parse','HEAD'], {cwd:root, encoding:'utf8'}).trim(),
    version:fs.readFileSync(path.join(root, 'gradle.properties'),'utf8').match(/^lectureAtlasVersion=(.+)$/m)[1].trim(),
    platform:serial ? 'Android WebView' : hostBrowser + ' (headless)', input, rounds, warmups, strokes, points,
    stress, cold, zoomSweep, strokeTiming, profiling, transport:nativeInput ? 'Android InputManager' : 'Chromium input', serial:serial || null,
    host:os.cpus()[0].model, startedAt:new Date().toISOString(), samples:[] };
  const save = () => fs.writeFileSync(out, JSON.stringify(data, null, 2));
  try {
    let page;
    if (serial) {
      const devices = await _android.devices({omitDriverInstall:true});
      device = devices.find(item => item.serial() === serial);
      if (!device) throw Error('Android test device unavailable');
      const view = await device.webView({pkg:'com.lectureboard.workspace', timeout:15000});
      page = await view.page();
    } else {
      server = createPreviewServer(process.env.JITTER_WEB_ROOT);
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
      browser = await chromium.launch({channel:process.env.LECTURE_BROWSER_CHANNEL || 'msedge'});
      page = await browser.newPage({viewport:{width:1280,height:720}, hasTouch:input === 'touch'});
      await page.goto('http://127.0.0.1:' + server.address().port);
    }
    page.setDefaultTimeout(45000);
    const cdp = await page.context().newCDPSession(page);
    let nativeRect;
    if (nativeInput) {
      if (!device || input === 'mouse') throw Error('Native input requires an Android pen or touch profile');
      await device.shell('uiautomator dump /data/local/tmp/atlas-jitter-ui.xml');
      const xml = (await device.shell('cat /data/local/tmp/atlas-jitter-ui.xml')).toString();
      const bounds = xml.match(/<node\b[^>]*class="android\.webkit\.WebView"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
      if (!bounds) throw Error('No visible test WebView');
      nativeRect = bounds.slice(1).map(Number);
    }
    if (serial) await page.reload();
    const fixture = fs.readFileSync(path.join(__dirname,'../fixtures/two-pages.pdf')).toString('base64');
    await page.evaluate(seed, {pdf:fixture, strokes, points});
    await page.reload();
    await page.locator(catalog).waitFor();
    await page.evaluate(installProbe, profiling);
    data.runtime = await page.evaluate(async () => {
      const frames = [];
      for (let i = 0; i < 61; i++) frames.push(await new Promise(requestAnimationFrame));
      return {agent:navigator.userAgent, viewport:[innerWidth,innerHeight], dpr:devicePixelRatio,
        idleFrames:frames.slice(1).map((value, i) => value-frames[i]), longTaskObserver:PerformanceObserver.supportedEntryTypes.includes('longtask')};
    });
    const click = selector => page.locator(selector).click();
    const escape = () => page.keyboard.press('Escape');
    function nativeTap(xy) {
      const [left,top,right,bottom] = nativeRect;
      const [w,h] = data.runtime.viewport;
      const x = Math.round(left + xy.x*(right-left)/w), y = Math.round(top + xy.y*(bottom-top)/h);
      return device.shell('input ' + (input === 'pen' ? 'stylus' : 'touchscreen') + ' tap ' + x + ' ' + y);
    }
    let iteration = 0, section, sequence = 0;
    async function tap(name, target, expect) {
      expect.ink = section === 'Canvas Inked' && (name === 'Open Canvas' || target === action('zoom-in') || target === action('zoom-reset'));
      expect.save = name === 'Back after writing';
      const locator = page.locator(target);
      await locator.scrollIntoViewIfNeeded();
      const xy = await locator.evaluate(node => {
        const r = node.getBoundingClientRect();
        const x = r.x + r.width / 2, y = r.y + r.height / 2;
        if (!node.contains(document.elementFromPoint(x,y))) throw Error('Control covered: ' + node.outerHTML.slice(0,120));
        return {x,y};
      });
      await sleep(11 + (sequence++ * 13) % 35);
      await locator.evaluate((node, expected) => window.jitterProbe.arm(node, expected), expect);
      const profile = profiling && iteration === 0 && section === 'Canvas Inked' &&
        ['Open Canvas','Zoom in','Back after writing'].includes(name);
      if (profile) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.start'); }
      const sent = performance.now();
      if (nativeInput) {
        await nativeTap(xy);
      } else if (input === 'touch') {
        const down = cdp.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[xy]});
        await sleep(32);
        await Promise.all([down, cdp.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]})]);
      } else {
        const event = { ...xy, pointerType:input, button:'left', clickCount:1 };
        const down = cdp.send('Input.dispatchMouseEvent', {...event,type:'mousePressed',buttons:1});
        await sleep(32);
        await Promise.all([down, cdp.send('Input.dispatchMouseEvent', {...event,type:'mouseReleased',buttons:0})]);
      }
      let sample;
      try {
        sample = await page.evaluate(async () => {
          let timer;
          try {
            return await Promise.race([window.jitterProbe.sample, new Promise((_, reject) => {
              timer = setTimeout(() => reject(Error('No response to first tap')), 45000);
            })]);
          } finally { clearTimeout(timer); }
        });
      } catch (e) { throw Error(section + ' / ' + name + ' (' + target + '): ' + e.message); }
      if (sample.type !== input || sample.clicks !== 1 || !Number.isFinite(sample.downToUpMs)) {
        throw Error('Incorrect input or activation count: ' + name + ' ' + JSON.stringify(sample));
      }
      const ack = performance.now();
      const inkTiming = expect.ink ? await page.evaluate(() => window.jitterProbe.inkTiming) : {};
      const savedMs = expect.save ? await page.evaluate(() => window.jitterProbe.saveTiming) : undefined;
      data.samples.push({section, name, run:iteration, hostPressToAckMs:ack-sent, ...sample, ...inkTiming, savedMs});
      if (profile) {
        const result = await cdp.send('Profiler.stop');
        fs.writeFileSync(out + '.' + name.replaceAll(' ', '-') + '.cpuprofile', JSON.stringify(result.profile));
        await cdp.send('Profiler.disable');
      }
    }
    async function batch(name, fn) {
      if (stress && name !== 'Canvas Inked') return;
      if (process.env.JITTER_SECTION && name !== process.env.JITTER_SECTION) return;
      section = name;
      console.log(name);
      if (device) await device.shell('dumpsys gfxinfo com.lectureboard.workspace reset');
      for (iteration = -warmups; iteration < rounds; iteration++) {
        if (cold) {
          if (!stress) throw Error('Fresh viewport measurements require the ink stress fixture');
          await page.reload();
          await page.locator(catalog).waitFor();
          await page.evaluate(installProbe, profiling);
        }
        await fn();
        if (iteration >= 0 && iteration % 5 === 0) { console.log(name, iteration + 1, '/', rounds); save(); }
      }
      if (device) {
        const stats = await device.shell('dumpsys gfxinfo com.lectureboard.workspace');
        fs.writeFileSync(out + '.' + name.replaceAll(' ', '-') + '.gfxinfo.txt', stats);
      }
      save();
    }
    const kind = name => card('jitter-' + name);
    if (process.env.JITTER_SECTION === 'Pen after open') {
      if (!nativeInput) throw Error('The timed pen pair requires JITTER_NATIVE=1');
      const entry = card('jitter-book/2');
      async function center(selector) {
        const box = await page.locator(selector).boundingBox();
        return { x:box.x + box.width/2, y:box.y + box.height/2 };
      }
      // Resolve the toolbar position in advance so a WebView layout query cannot
      // postpone the second system tap while the new Canvas is being rendered.
      await click(entry);
      const eraserXY = await center(tool('erase'));
      await click(action('leave-board'));
      const interval = 150;
      async function timedEraser(name, openXY) {
        await page.locator(tool('erase')).evaluate((button, expect) => window.jitterProbe.arm(button, expect), ready(pressed('erase')));
        const result = page.evaluate(async () => {
          let timer;
          try {
            return await Promise.race([window.jitterProbe.sample, new Promise((_,reject) => {
              timer = setTimeout(() => reject(Error('No eraser response in timed pen pair')), 15000);
            })]);
          } finally { clearTimeout(timer); }
        }).then(sample => ({sample, ack:performance.now()}));
        const firstSent = performance.now();
        const first = openXY ? nativeTap(openXY) : Promise.resolve();
        await sleep(interval);
        const sent = performance.now();
        const [, , {sample, ack}] = await Promise.all([first, nativeTap(eraserXY), result]);
        if (sample.type !== 'pen' || sample.clicks !== 1) throw Error('Unexpected activation in timed pen pair');
        data.samples.push({section, name, run:iteration, scheduledGapMs:sent-firstSent, hostPressToAckMs:ack-sent, ...sample});
      }
      await batch('Pen after open', async () => {
        await page.locator(entry).scrollIntoViewIfNeeded();
        await timedEraser('Eraser 150 ms after open', await center(entry));
        await nativeTap(await center(tool('pen')));
        await page.locator(pressed('pen')).waitFor();
        await timedEraser('Eraser after tool switch');
        await click(tool('pen'));
        await click(action('leave-board'));
        await page.locator(catalog).waitFor();
      });
    }
    await batch('Library', async () => {
      await tap('New menu', '[aria-controls="lc-new-menu"]', ready('#lc-new-menu:not([hidden])')); await escape();
      await tap('Open Settings', '#open-app-settings', ready('#app-settings[open]'));
      await tap('Shortcuts', '[data-settings-section="shortcuts"]', ready('#shortcut-options:not([hidden])'));
      await tap('Keyboard shortcuts', '[data-shortcut-device="keyboard"]', ready('.shortcut-record'));
      await click('[data-shortcut-device="pen"]'); await click('[data-settings-section="appearance"]');
      await tap('Close Settings', '[aria-label="Close settings"]', ready('body:has(#app-settings:not([open]))'));
    });
    for (const [index, title] of ['Empty', 'Inked'].entries()) {
      const entry = card('jitter-book/' + (index + 1));
      await batch('Canvas ' + title, async () => {
        await tap('Open Canvas', entry, ready('#lui-notebook-title', title));
        if (!stress) {
          await tap('Eraser', tool('erase'), ready(pressed('erase')));
          await tap('Pen', tool('pen'), ready(pressed('pen')));
          await tap('Pen properties', tool('pen'), ready('#lui-tool-properties:not([hidden])')); await escape();
          await tap('Insert menu', action('insert-menu'), ready('#lui-insert-menu:not([hidden])')); await escape();
        }
        await tap('Zoom in', action('zoom-in'), ready('.lui-zoom-value', '125%'));
        if (zoomSweep) {
          for (const percent of [150,175]) {
            await tap('Zoom to ' + percent + '%', action('zoom-in'), ready('.lui-zoom-value', percent + '%'));
          }
        }
        await tap('Reset zoom', action('zoom-reset'), ready('.lui-zoom-value', '100%'));
        if (!stress) {
          await tap('Page list', action('toggle-pages'), ready('.lui-page-row'));
          await tap('Go to blank page', '[data-page-index="1"]', ready('.lui-page-position','2 / 2'));
          await click(action('toggle-pages'));
          await tap('Return to first page', '[data-page-index="0"]', ready('.lui-page-position','1 / 2'));
          await tap('Back (clean)', action('leave-board'), ready(catalog));
          await click(entry);
        }
        const area = await page.locator('.lui-surface').boundingBox();
        const x = area.x + area.width * .52, y = area.y + area.height * .6;
        if (strokeTiming) await page.evaluate(() => jitterProbe.watchStroke());
        for (const [type, dx, buttons] of [['mousePressed',0,1],['mouseMoved',15,1],['mouseReleased',28,0]]) {
          await cdp.send('Input.dispatchMouseEvent', {type, x:x+dx,y, buttons,button:'left',pointerType:'pen',clickCount:1});
        }
        await page.locator('[data-action="undo-ink"]:enabled').waitFor();
        if (!stress) {
          await tap('Undo ink', action('undo-ink'), ready('[data-action="redo-ink"]:enabled'));
          await tap('Redo ink', action('redo-ink'), ready('[data-action="redo-ink"]:disabled'));
        }
        await tap('Back after writing', action('leave-board'), ready(catalog));
        if (strokeTiming) {
          const back = data.samples.at(-1);
          Object.assign(back, await page.evaluate(({released,saved})=>jitterProbe.finishStroke(released,saved),
            {released:back.releaseMs,saved:back.savedMs}));
        }
      });
    }
    await batch('Documents', async () => {
      await tap('Open Note', kind('note'), ready(mini + '[aria-label="Note body"]'));
      await tap('Note menu', mini + '[aria-label="Document menu"]', ready(mini + 'details[open]')); await escape();
      await click(mini + '[aria-label="Back"]');
      await tap('Open HTML editor', kind('html'), ready(mini + '.lm-preview-stage iframe'));
      await tap('Hide HTML source', '[aria-controls="lm-source-pane"]', ready('.lm-html.lm-preview-only'));
      await click(mini + '[aria-label="Back"]');
      await tap('Open Board', kind('map'), ready(board + '.lb-node'));
      await tap('Add reference picker', '[aria-label="Add reference"]', ready('.lb-picker[open]')); await escape();
      await click(board + '[aria-label="Back to Library"]');
      await tap('Open PDF (page drawn)', kind('pdf'), ready(pdf,'Page 1 of 2',true));
      await tap('PDF next (page drawn)', '.lm-pager button:last-of-type', ready(pdf,'Page 2 of 2',true));
      await tap('PDF previous (page drawn)', '.lm-pager button:first-of-type', ready(pdf,'Page 1 of 2',true));
      await click(mini + '[aria-label="Back"]');
    });
    data.longTasks = await page.evaluate(() => window.jitterProbe.longTasks);
    data.finalInkCounts = await page.evaluate(async () => Object.fromEntries(
      (await window.lectureCanvasStorage.read()).ink.map(([key, entries]) => [key, entries.length])));
    for (const [index, subject] of ['Empty','Inked'].entries()) {
      const edits = data.samples.filter(s => s.section === 'Canvas ' + subject && s.name === 'Back after writing').length;
      const expected = (index ? strokes : 0) + edits;
      const actual = data.finalInkCounts['jitter-book/' + (index + 1)] || 0;
      if (actual !== expected) throw Error(subject + ' saved ' + actual + ' strokes; expected ' + expected);
    }
    data.complete = true;
  } catch (error) {
    data.error = String(error);
    throw error;
  } finally {
    save();
    await browser?.close();
    await device?.close();
    server?.close();
  }
}
main().catch(err => { console.error(err); process.exitCode = 1; });
