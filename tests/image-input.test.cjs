const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createPreviewServer } = require('../preview.cjs');

async function canvas(t, options = {}) {
  const server = createPreviewServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const browser = await chromium.launch({
    channel: process.env.LECTURE_BROWSER_CHANNEL,
    args: options.camera ? ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] : []
  });
  t.after(() => browser.close());
  const page = await browser.newPage(options.camera ? { permissions: ['camera'] } : {});
  page.setDefaultTimeout(6000);
  await page.addInitScript(({camera}) => {
    window.cameraStarts = 0;
    const media = navigator.mediaDevices;
    const start = media.getUserMedia.bind(media);
    media.getUserMedia = async constraints => {
      window.cameraStarts++;
      return window.testStream = await start(constraints);
    };
    if (!camera) media.enumerateDevices = async () => [{ kind: 'audioinput' }];
  }, options);
  await page.goto('http://127.0.0.1:' + server.address().port);
  await page.getByRole('button', {name:'New', exact:true}).click();
  await page.getByRole('button', {name:'New Canvas', exact:true}).click();
  return page;
}
const action = (page, name) => page.locator('[data-action="' + name + '"]');

test('Canvas keeps insert commands in the dedicated menu at desktop and phone widths', async t => {
  const page = await canvas(t);
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 800 });
    await action(page, 'board-menu').click();
    const overflow = page.getByRole('region', { name: 'Canvas menu', exact: true });
    await overflow.getByRole('button', { name: 'Configuration' }).waitFor();
    assert.equal(await overflow.getByRole('button', { name: /insert/i }).count(), 0);
    await page.keyboard.press('Escape');

    await action(page, 'insert-menu').click();
    const insert = page.getByRole('region', { name: 'Insert menu' });
    assert.deepEqual(await insert.getByRole('button').allTextContents(),
      ['Insert text', 'Insert equation', 'Insert image', 'Insert shape', 'Insert PDF']);
    await insert.getByRole('button', { name: 'Insert shape' }).click();
    await action(page, 'context-shape-back').click();
    assert.equal(await action(page, 'board-insert-shape').evaluate(node => node === document.activeElement), true);
    await page.keyboard.press('Escape');
    assert.equal(await action(page, 'insert-menu').evaluate(node => node === document.activeElement), true);
  }
});

test('both Insert image entries open the same chooser and From device picks an image without using the camera', async t => {
  const page = await canvas(t);
  const buffer = Buffer.from(await page.evaluate(() => {
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d'); ctx.fillStyle = '#00ab99'; ctx.fillRect(0,0,c.width,c.height);
    return c.toDataURL().split(',')[1];
  }),'base64');
  await action(page,'insert-menu').click();
  assert.equal(await page.getByRole('button',{name:'Camera',exact:true}).count(),0);
  const choose = async name => {
    await action(page,name).click();
    const dialog = page.getByRole('dialog',{name:'Insert image'});
    await dialog.waitFor();
    assert.equal(await dialog.getByRole('button',{name:'From camera'}).count(),0);
    const [picker] = await Promise.all([page.waitForEvent('filechooser'),dialog.getByRole('button',{name:'From device'}).click()]);
    assert.equal(await picker.element().getAttribute('accept'),'image/*');
    assert.equal(await picker.element().getAttribute('capture'), null);
    assert.equal(await page.getByRole('dialog').count(),0);
    await picker.setFiles({name:'lecture.png',mimeType:'image/png',buffer});
  };
  await choose('board-insert-image');
  await page.getByText('Image placed',{exact:true}).waitFor();
  const selector = page.locator('[data-tool="lasso"]');
  if (await selector.getAttribute('aria-pressed') !== 'true') await selector.click();
  await page.locator('.lui-ink').click({button:'right',position:{x:120,y:300}});
  assert.equal(await page.getByRole('button',{name:'Camera',exact:true}).count(),0);
  await choose('context-image');
  await action(page,'leave-board').click();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('lecture-board-library-v1')));
  assert.equal(saved.ink[0][1].filter(item=>item.object==='image').length,2);
  assert.equal(await page.evaluate(()=>window.cameraStarts),0);
});

test('From camera shares the Insert image chooser with From device and releases the camera on capture or dismissal', async t => {
  const page = await canvas(t,{camera:true});
  await action(page,'insert-menu').click();
  assert.equal(await page.getByRole('button',{name:'Camera',exact:true}).count(),0);
  await action(page,'board-insert-image').click();
  const dialog = page.getByRole('dialog',{name:'Insert image'});
  await dialog.getByRole('button',{name:'From device'}).waitFor();
  await dialog.getByRole('button',{name:'From camera'}).waitFor();
  assert.equal(await page.evaluate(()=>window.cameraStarts),0);
  await dialog.getByRole('button',{name:'From camera'}).click();
  await action(page,'capture-image').click();
  await page.getByText('Photo placed',{exact:true}).waitFor();
  assert(await page.evaluate(()=>window.testStream.getTracks().every(t => t.readyState==='ended')));
  await action(page,'insert-menu').click();
  await action(page,'board-insert-image').click();
  await dialog.getByRole('button',{name:'From camera'}).click();
  await page.waitForFunction(()=>!document.querySelector('[data-action="capture-image"]').disabled);
  await action(page,'cancel-image-source').click();
  await page.waitForFunction(()=>window.testStream.getTracks().every(t=>t.readyState==='ended'));
});
