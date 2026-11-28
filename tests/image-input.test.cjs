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

test('Crop and Perspective share the cropped image and preserve a fixed output frame', async t => {
  const page = await canvas(t);
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 240; canvas.height = 160;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, 60, 160);
    ctx.fillStyle = '#00aa55'; ctx.fillRect(60, 0, 180, 160);
    ctx.fillStyle = '#0033ff'; ctx.fillRect(120, 80, 120, 80);
    return canvas.toDataURL().split(',')[1];
  });
  await action(page, 'insert-menu').click();
  await action(page, 'board-insert-image').click();
  const picker = page.waitForEvent('filechooser');
  await action(page, 'image-device').click();
  await (await picker).setFiles({name: 'bands.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64')});
  await page.getByText('Image placed', {exact:true}).waitFor();
  const frame = page.locator('.lui-surface .lui-selection-frame');
  const edit = async () => {
    const box = await frame.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, {button: 'right'});
    await action(page, 'context-edit-image').click();
  };
  await edit();
  const result = page.locator('.lui-image-output-frame');
  const source = page.locator('.lui-image-editor-source');
  const corner = source.getByRole('button', { name: 'Top left corner' });
  const select = mode => page.locator('[data-image-mode="' + mode + '"]').click();
  const drag = async (dx, dy) => {
    const box = await source.boundingBox(), handle = await corner.boundingBox();
    const x = handle.x + handle.width / 2, y = handle.y + handle.height / 2;
    await page.mouse.move(x,y); await page.mouse.down();
    await page.mouse.move(x + dx * box.width, y + dy * box.height, {steps: 5});
    await page.mouse.up();
  };
  assert.equal(await result.isVisible(), false);
  await drag(0.30, 0);
  await select('perspective');
  for (const width of [375, 1100]) {
    await page.setViewportSize({width, height: 780});
    const left = await result.boundingBox(), right = await source.boundingBox();
    assert.ok(left.width > 40 && left.x + left.width < right.x);
    assert.ok(Math.abs((left.y + left.height / 2) - (right.y + right.height / 2)) < 1);
  }
  const fixed = await result.boundingBox();
  const croppedColor = await page.locator('.lui-image-editor-result').evaluate(node =>
    [...node.getContext('2d').getImageData(4, 4, 1, 1).data]);
  assert.deepEqual(croppedColor, [0,170,85,255]);
  const before = await result.screenshot();
  await drag(0.2, 0.12);
  assert.deepEqual(await result.boundingBox(), fixed);
  const warped = await result.screenshot();
  assert.notDeepEqual(warped, before);
  const x = await corner.evaluate(node => node.style.left);
  assert.ok(parseFloat(x) > 15);
  await action(page, 'rotate-image').click();
  const rotated = await result.boundingBox();
  assert.ok(Math.abs(rotated.height / rotated.width - fixed.width / fixed.height) < 0.01);
  for (let i = 0; i < 3; i++) await action(page, 'rotate-image').click();
  await select('crop'); assert.equal(await result.isVisible(), false);
  await select('perspective');
  assert.equal(await corner.evaluate(node => node.style.left), x);
  assert.deepEqual(await result.screenshot(), warped);
  await action(page, 'apply-image-edit').click();
  await page.getByText('Image updated', {exact:true}).waitFor();
  await edit();
  assert.equal(await corner.evaluate(node => node.style.left), x);
  await action(page, 'reset-image-edit').click();
  await action(page, 'cancel-image-edit').click();
  await action(page, 'leave-board').click();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('lecture-board-library-v1')).ink[0][1][0].imageAdjustment);
  assert.ok(saved.crop[0].x > 0.29 && saved.warp[0].x > 0.19);
  // The committed image keeps the crop dimensions and leaves the pulled-in corner transparent.
  const rendered = await page.evaluate(async ({png, saved}) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + png;
    await image.decode();
    const bitmap = window.LectureImageAdjustment.render(image, saved);
    const ctx = bitmap.getContext('2d');
    return {width: bitmap.width, height: bitmap.height, corner: ctx.getImageData(2,2,1,1).data[3],
      center: [...ctx.getImageData(bitmap.width >> 1, bitmap.height >> 2, 1,1).data]};
  }, {png, saved});
  assert.equal(rendered.width, Math.round(240 * (1 - saved.crop[0].x)));
  assert.equal(rendered.height, 160);
  assert.equal(rendered.corner, 0);
  assert.deepEqual(rendered.center, [0,170,85,255]);
});

test('Create image from selection includes the cropped photo alone and together with overlaid ink', async t => {
  const page = await canvas(t);
  const png = await page.evaluate(() => {
    const c = Object.assign(document.createElement('canvas'), {width: 200, height: 120});
    const ctx = c.getContext('2d');
    ctx.fillStyle = 'red'; ctx.fillRect(0, 0, 50, 120);
    ctx.fillStyle = '#00be61'; ctx.fillRect(50, 0, 150, 120);
    return c.toDataURL().split(',')[1];
  });
  await action(page, 'insert-menu').click();
  await action(page, 'board-insert-image').click();
  const picker = page.waitForEvent('filechooser');
  await action(page, 'image-device').click();
  await (await picker).setFiles({name:'photo.png', mimeType:'image/png', buffer:Buffer.from(png,'base64')});
  await page.getByText('Image placed', {exact:true}).waitFor();
  const frame = page.locator('.lui-surface .lui-selection-frame');
  const openMenu = async () => {
    const b = await frame.boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2, {button:'right'});
  };
  await openMenu();
  await action(page, 'context-edit-image').click();
  const source = page.locator('.lui-image-editor-source');
  const corner = await source.getByRole('button', {name:'Top left corner'}).boundingBox();
  const startX = corner.x + corner.width / 2, startY = corner.y + corner.height / 2;
  await page.mouse.move(startX,startY); await page.mouse.down();
  await page.mouse.move(startX + (await source.boundingBox()).width * .35,startY, {steps:4}); await page.mouse.up();
  await action(page, 'apply-image-edit').click();
  await page.getByText('Image updated', {exact:true}).waitFor();
  const original = await frame.boundingBox();
  await openMenu();
  await action(page, 'context-create-image').click();
  await page.getByText('Editable image created', {exact:true}).waitFor();
  const {x,y,width,height} = original;
  await page.locator('[data-tool="pen"]').click();
  await page.mouse.move(x + width * .25, y + height / 2); await page.mouse.down();
  await page.mouse.move(x + width * .75, y + height / 2, {steps:6}); await page.mouse.up();
  await page.locator('[data-tool="lasso"]').click();
  await page.mouse.move(x-4,y-4); await page.mouse.down();
  for (const [px,py] of [[x+width+4,y-4],[x+width+4,y+height+4],[x-4,y+height+4],[x-4,y-4]]) {
    await page.mouse.move(px,py,{steps:5});
  }
  await page.mouse.up();
  await openMenu();
  await page.getByText('2 selected', {exact:true}).waitFor();
  await action(page, 'context-create-image').click();
  await action(page, 'leave-board').click();
  const colors = await page.evaluate(async () => {
    const {media, ink} = JSON.parse(localStorage.getItem('lecture-board-library-v1'));
    const photos = ink[0][1].filter(item => item.object === 'image');
    const results = [];
    for (const item of photos.slice(1)) {
      const image = new Image(); image.src = new Map(media).get(item.asset); await image.decode();
      const c = Object.assign(document.createElement('canvas'), {width:image.width,height:image.height});
      const ctx = c.getContext('2d'); ctx.drawImage(image,0,0);
      const data = ctx.getImageData(0,0,c.width,c.height).data;
      let red = 0, green = 0, ink = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i+3] < 150) continue;
        if (data[i] > 150 && data[i+1] < 65) red++;
        if (data[i+1] > 140 && data[i] < 60) green++;
        if (data[i+1] < 120 && data[i] < 120) ink++;
      }
      results.push({red,green,ink});
    }
    return results;
  });
  assert.equal(colors.length, 2);
  for (const color of colors) { assert.ok(color.green > 1000); assert.equal(color.red, 0); }
  assert.ok(colors[1].ink > colors[0].ink + 30, JSON.stringify(colors));
});

test('existing crop and perspective edits retain their dimensions, color and rotation', async t => {
  const page = await canvas(t);
  const edits = await page.evaluate(() => {
    const adjust = window.LectureImageAdjustment;
    const image = Object.assign(document.createElement('canvas'), {width: 160, height: 100});
    const ctx = image.getContext('2d');
    ctx.fillStyle = '#00aa55'; ctx.fillRect(0, 0, 80, 100);
    ctx.fillStyle = '#0033ff'; ctx.fillRect(80, 0, 80, 100);
    return [0, 0.125].map(inset => {
      const legacy = {turns: 1, quad: [
        {x: 0.25 + inset, y: 0}, {x: 0.75 - inset, y: 0}, {x: 0.75, y: 1}, {x: 0.25, y: 1}
      ]};
      const bitmap = adjust.render(image, legacy);
      const ctx = bitmap.getContext('2d');
      return {
        valid: adjust.valid(legacy) && adjust.valid(adjust.draft(legacy)),
        width: bitmap.width, height: bitmap.height,
        top: [...ctx.getImageData(bitmap.width >> 1, 2, 1, 1).data],
        bottom: [...ctx.getImageData(bitmap.width >> 1, bitmap.height - 3, 1, 1).data]
      };
    });
  });
  assert.deepEqual(edits.map(edit => [edit.width, edit.height]), [[100,80], [102,60]]);
  for (const edit of edits) {
    assert.ok(edit.valid);
    assert.deepEqual(edit.top, [0,170,85,255]);
    assert.deepEqual(edit.bottom, [0,51,255,255]);
  }
});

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
