// Launch the extracted distributable twice using the same isolated WebView2 profile.
const {chromium} = require('playwright');
const {spawn, execFileSync} = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const assert = require('node:assert/strict');
const {restoreBackup,storeBackup,verifyAndroidEdit} = require('./archive.cjs');
const {setTimeout: delay} = require('node:timers/promises');

async function run() {
  const exe = path.resolve(process.argv[2]);
  const profile = process.argv[3] || await fs.mkdtemp(path.join(os.tmpdir(),'lecture-package-'));
  const mode = process.argv[4] || 'both';
  const portServer = net.createServer();
  await new Promise(resolve => portServer.listen(0,'127.0.0.1',resolve));
  const port = portServer.address().port;
  await new Promise(resolve => portServer.close(resolve));
  const address = 'http://127.0.0.1:' + port;
  async function session(action) {
    const host = spawn(exe, [], {windowsHide:true, stdio:'ignore',env:{...process.env,
      LECTURE_BOARD_DATA_DIR:profile, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port=' + port}});
    let browser;
    try {
      const deadline = Date.now() + 45000;
      while (!browser && Date.now() < deadline && host.exitCode === null) {
        try { browser = await chromium.connectOverCDP(address,{timeout:1200}); }
        catch { await delay(200); }
      }
      assert(browser, 'The packaged WebView2 host did not start');
      const context = browser.contexts()[0];
      const page = context.pages()[0] || await context.waitForEvent('page');
      page.setDefaultTimeout(15000);
      await page.waitForURL('https://lecture.local/index.html*');
      await action(page);
      const close = '$w = @(Get-CimInstance Win32_Process -Filter "Name = \'WorkspaceWindow.exe\'" | ' +
        'Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:ATLAS_SMOKE_WEBVIEW) }); ' +
        'if ($w.Count -ne 1) {throw "Test window unavailable"}; (Get-Process -Id $w[0].ProcessId).CloseMainWindow()';
      execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',close],{
        windowsHide:true, env:{...process.env, ATLAS_SMOKE_WEBVIEW:path.join(profile,'WebView')}
      });
      const closing = Date.now() + 15000;
      while (host.exitCode === null && Date.now() < closing) await delay(100);
      assert.equal(host.exitCode,0,'Windows host failed to close normally');
    } finally {
      if (host.pid && host.exitCode === null) {
        try { execFileSync('taskkill',['/PID',String(host.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'}); } catch {}
      }
      await browser?.close().catch(() => {});
    }
  }
  const button = (page,name) => page.getByRole('button',{name,exact:true});
  if (mode !== 'verify') await session(async page => {
    await button(page,'New').click(); await button(page,'New Canvas').click();
    await page.mouse.move(350,350); await page.mouse.down(); await page.mouse.move(455,400,{steps:8}); await page.mouse.up();
    await page.locator('[data-action="leave-board"]').click();
    await page.locator('.lc-doc[data-item-kind="canvas"] .lc-thumbnail').waitFor();
    await button(page,'New').click(); await button(page,'New Board').click();
    await button(page,'Add reference').click();
    await page.getByRole('dialog').getByRole('button').filter({hasText:'Untitled canvas'}).click();
    await button(page,'Back to Library').click();
    await page.locator('.lc-doc[data-item-kind="map"] .lb-map-preview').waitFor();
    if (process.env.ATLAS_SMOKE_EXPORT) await storeBackup(page,process.env.ATLAS_SMOKE_EXPORT);
  });
  if (mode !== 'seed') await session(async page => {
    if (mode === 'verify' && process.env.ATLAS_SMOKE_EXPORT) await storeBackup(page,process.env.ATLAS_SMOKE_EXPORT);
    if (process.env.ATLAS_SMOKE_IMPORT) {
      await restoreBackup(page,process.env.ATLAS_SMOKE_IMPORT);
      await verifyAndroidEdit(page);
    }
    await page.locator('.lc-doc[data-item-kind="map"] .lc-doc-open').click();
    await button(page,'Select Untitled canvas').click(); await button(page,'Open').click();
    const ink = await page.evaluate(async () => (await lectureCanvasStorage.read()).ink);
    assert(ink.some(([,strokes]) => strokes.some(stroke => stroke.points.length >= 4)), 'Restored Canvas has no stroke');
  });
  console.log('Windows portable smoke passed (' + mode + ')');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
