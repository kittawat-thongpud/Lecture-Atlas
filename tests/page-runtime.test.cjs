const { test } = require('node:test');
const assert = require('node:assert/strict');
const {setTimeout:delay} = require('node:timers/promises');

async function eventually(read, accept) {
  const deadline=Date.now()+6000;
  let result;
  do {
    result=await read();
    if (accept(result)) return result;
    await delay(50);
  } while (Date.now()<deadline);
  assert.fail('Expected saved Canvas state, received '+JSON.stringify(result));
}
const { chromium } = require('playwright');
const { createPreviewServer } = require('../preview.cjs');

async function workspace(t) {
  const server = createPreviewServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const browser = await chromium.launch({ channel: process.env.LECTURE_BROWSER_CHANNEL });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport:{width:1024,height:760}, hasTouch:true });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  await page.goto('http://127.0.0.1:' + server.address().port);
  return page;
}
const button = (page, name) => page.getByRole('button', {name, exact:true});
async function create(page, name) {
  await button(page, 'New').click();
  await button(page, name).click();
}

test('PaddleOCR reads selected ink locally, remembers the language and replaces ink in one undo step', async t => {
  const page = await workspace(t);
  await create(page, 'New Canvas');
  async function draw(points) {
    await page.mouse.move(...points[0]);
    await page.mouse.down();
    for (const [x,y] of points.slice(1)) await page.mouse.move(x,y,{steps:4});
    await page.mouse.up();
  }
  // A block capital H written with a pen.
  await draw([[400,330],[400,405]]);
  await draw([[447,330],[447,405]]);
  await draw([[400,367],[447,367]]);
  await page.locator('[data-tool="lasso"]').click();
  await draw([[375,300],[475,300],[475,430],[375,430],[375,300]]);
  const dialog = page.getByRole('dialog', {name:'Convert to Text'});
  const open = async () => {
    await page.mouse.click(420,367,{button:'right'});
    const convert = button(page,'Convert to Text');
    const artwork = await convert.locator('[data-art]').evaluate(async icon => {
      const style = getComputedStyle(icon, '::before');
      const image = new Image();
      image.src = style.backgroundImage.match(/^url\("(.*)"\)$/)[1];
      await image.decode();
      return {path:new URL(image.src).pathname, size:style.backgroundSize};
    });
    assert(artwork.path.endsWith('/assets/handwriting-to-text.webp'));
    assert.equal(artwork.size, '100% 100%');
    await convert.click();
  };
  const finished = () => page.waitForFunction(() => {
    const output = document.querySelector('#lui-handwriting-result');
    return !output.readOnly && output.value.trim().length > 0;
  }, null, {timeout:60000});
  await open();
  await finished();
  assert.equal(await dialog.getByLabel('Recognized text').inputValue(), 'H');
  await dialog.getByLabel('Handwriting language').selectOption('th');
  await dialog.getByRole('button',{name:'Cancel'}).click();
  await open();
  assert.equal(await dialog.getByLabel('Handwriting language').inputValue(),'th');
  await dialog.getByLabel('Handwriting language').selectOption('en');
  await finished();
  await dialog.getByLabel('Recognized text').fill('Edited handwriting');
  await button(page,'Replace handwriting').click();
  await button(page,'Undo').click();
  const entries = async () => {
    await page.locator('[data-action="leave-board"]').click();
    return page.evaluate(async () => (await window.lectureCanvasStorage.read()).ink.flatMap(([,items]) => items));
  };
  const restored = await entries();
  assert.equal(restored.length,3);
  assert(restored.every(item => !item.object));
  await page.getByRole('button',{name:/^Untitled canvas /}).click();
  await button(page,'Redo').click();
  const [text] = await entries();
  assert.equal(text.object,'text');
  assert.equal(text.text,'Edited handwriting');
  assert.equal(text.textBox,true);
});

test('Canvas inserts and edits LaTeX, preserves the selected object and restores it after reload', async t => {
  const page = await workspace(t);
  await create(page, 'New Canvas');
  await page.locator('[data-action="insert-menu"]').click();
  await button(page, 'Insert equation').click();
  const dialog = page.locator('.lui-equation-dialog');
  const latex = dialog.getByLabel('LaTeX', {exact:true});
  assert(await dialog.getByRole('button', {name:'Insert', exact:true}).isDisabled());
  await latex.fill('\\frac{');
  await page.waitForFunction(() => document.querySelector('#lui-equation-text').getAttribute('aria-invalid') === 'true');
  const initial = 'E = mc^2', revised = '\\frac{a}{b}';
  await latex.fill(initial);
  await latex.press('Control+a');
  await latex.press('Control+c');
  await latex.fill('');
  await latex.press('Control+v');
  assert.equal(await latex.inputValue(), initial);
  await dialog.getByRole('button', {name:'Insert', exact:true}).click();
  const frame = page.getByRole('main').locator('.lui-selection-frame');
  await frame.waitFor();
  const center = async () => {
    const b = await frame.boundingBox();
    return {x:b.x + b.width / 2, y:b.y + b.height / 2};
  };
  await button(page,'Show properties').click();
  const align = page.getByRole('group',{name:'Equation alignment'});
  for (const side of ['right','left','center']) {
    await button(align,'Align '+side).click();
    await page.waitForFunction(side=>document.querySelector('#lui-ink-property-bar [data-text-align="'+side+'"]').getAttribute('aria-pressed')==='true',side);
  }
  await button(page,'Hide properties').click();
  const position = await center();
  await page.mouse.click(position.x, position.y);
  await dialog.getByRole('heading', {name:'Edit equation'}).waitFor();
  assert.equal(await latex.inputValue(), initial);
  await latex.fill('discarded');
  await dialog.getByRole('button', {name:'Cancel'}).click();
  await page.mouse.click(position.x, position.y, {button:'right'});
  await button(page, 'Edit equation').click();
  assert.equal(await latex.inputValue(), initial);
  await latex.fill(revised);
  await dialog.getByRole('button', {name:'Apply'}).click();
  assert.deepEqual(await center(), position);
  const read = async () => {
    await page.locator('[data-action="leave-board"]').click();
    const state = await page.evaluate(() => window.lectureCanvasStorage.read());
    return state.ink.flatMap(([, strokes]) => strokes).filter(item => item.object === 'equation');
  };
  const saved = await read();
  assert.deepEqual(saved.map(eq => eq.source), [revised]);
  assert.equal(saved[0].alignment,'center');
  await page.reload();
  await page.getByRole('button', {name:/^Untitled canvas /}).click();
  await page.mouse.click(position.x, position.y, {button:'right'});
  await button(page, 'Edit equation').click();
  assert.equal(await latex.inputValue(), revised);
  await latex.fill(initial);
  await dialog.getByRole('button', {name:'Apply'}).click();
  await button(page, 'Undo').click();
  assert.deepEqual((await read()).map(eq => eq.source), [revised]);
});

test('configuration tabs share a stationary frame and actions while the active pane can scroll', async t => {
  const page = await workspace(t);
  await create(page, 'New Canvas');
  await button(page, 'Canvas menu').click();
  await button(page, 'Configuration').click();
  const dialog = page.getByRole('dialog', {name:'Canvas configuration'});
  for (const size of [{width:1024,height:760}, {width:360,height:640}, {width:740,height:360}]) {
    await page.setViewportSize(size);
    const measurements = () => Promise.all([dialog.boundingBox(), dialog.locator('.lui-configuration-tabs').boundingBox(),
      dialog.getByRole('button', {name:'Apply'}).boundingBox()]);
    const initial = await measurements();
    for (const tab of ['Drawing','Text','Page']) {
      await dialog.getByRole('button', {name:tab,exact:true}).click();
      assert.deepEqual(await measurements(), initial);
    }
    const pane = dialog.locator('.lui-page-config-pane');
    const scrolled = await pane.evaluate(el => { el.scrollTop = el.scrollHeight; return el.scrollTop; });
    if (size.width < 500 || size.height < 400) assert(scrolled > 0);
    assert.deepEqual(await measurements(), initial);
  }
});

async function setPaperSize(page, kind, width, height) {
  if (kind === 'Canvas') await button(page, 'Canvas menu').click();
  else await page.getByLabel('Document menu').click();
  await button(page, 'Configuration').click();
  const dialog = page.getByRole('dialog', {name: kind + ' configuration'});
  await dialog.getByLabel('Paper profile').selectOption('custom');
  await dialog.getByLabel('Lock aspect ratio').uncheck();
  await dialog.getByLabel('Width (px)').fill(String(width));
  await dialog.getByLabel('Height (px)').fill(String(height));
  await dialog.getByRole('button', {name: 'Apply'}).click();
}

for (const kind of ['Canvas', 'Board']) test(kind + ' uses native paper pixels at 100%, fits and reaches the far edge', async t => {
  const page = await workspace(t);
  await create(page, 'New ' + kind);
  const active = page.getByRole('main');
  const sheet = active.locator(kind === 'Board' ? '.lb-world > .lb-paper' : '.lui-board-world');
  const surface = active.locator(kind === 'Board' ? '.lb-viewport' : '.lui-surface');
  for (const width of [2000, 4000]) {
    await setPaperSize(page, kind, width, width / 2);
    const bounds = await sheet.boundingBox();
    assert.equal(bounds.width, width);
    assert.equal(bounds.height, width / 2);
    assert.equal(await active.getByRole('button', {name:'Reset zoom'}).textContent(), '100%');
  }
  await button(page, 'Zoom in').click();
  assert.equal(await active.getByRole('button', {name:'Reset zoom'}).textContent(), '105%');
  await button(page, 'Zoom out').click();
  await button(page, 'Zoom out').click();
  assert.equal(await active.getByRole('button', {name:'Reset zoom'}).textContent(), '95%');
  await button(page, 'Zoom in').click();
  assert.equal((await sheet.boundingBox()).width, 4000);
  await button(page, 'Fit page').click();
  const fitted = await sheet.boundingBox(), view = await surface.boundingBox();
  assert(fitted.width <= view.width && fitted.height <= view.height);
  assert(fitted.x >= view.x && fitted.y >= view.y && fitted.x+fitted.width <= view.x+view.width+1 && fitted.y+fitted.height <= view.y+view.height+1);
  await active.getByRole('button', {name:'Reset zoom'}).click();
  await page.mouse.move(view.x + view.width/2, view.y + view.height*.65);
  await page.mouse.wheel(5000,3000);
  await page.waitForFunction(selector => document.querySelector(selector).getBoundingClientRect().right <= innerWidth,
    kind === 'Board' ? '.lb-world > .lb-paper' : '.lui-board-world');
  if (kind === 'Canvas') {
    await button(page, 'Pages, page 1 of 1').click();
    await button(page, 'Continuous').click();
    assert.equal((await sheet.boundingBox()).width, 4000);
    await button(page, 'Fit page').click();
    assert((await sheet.boundingBox()).width <= view.width);
  }
});

test('large Canvas redraws visible ink at zoom density and retains fine coordinates after save', async t => {
  const page = await workspace(t);
  await create(page, 'New Canvas');
  await setPaperSize(page, 'Canvas', 8192, 4096);
  const active = page.getByRole('main'), sheet = active.locator('.lui-board-world'), ink = active.locator('.lui-ink');
  const x = 460, y = 410;
  const draw = async (x, y, dx, dy) => {
    await page.mouse.move(x,y); await page.mouse.down();
    await page.mouse.move(x+dx,y+dy,{steps:4}); await page.mouse.up();
  };
  await draw(x,y,24,9);
  const first = await sheet.boundingBox();
  await setPaperSize(page, 'Canvas', 16384, 8192);
  const next = await sheet.boundingBox();
  const alphaAt = () => ink.evaluate((canvas, [x,y]) => {
    const rect = canvas.getBoundingClientRect();
    return canvas.getContext('2d').getImageData(Math.floor((x-rect.left)*canvas.width/rect.width),
      Math.floor((y-rect.top)*canvas.height/rect.height),1,1).data[3];
  }, [x + next.x - first.x + 12, y + next.y - first.y + 4]);
  assert(await alphaAt() > 0, 'resizing the paper displaced existing ink');
  await page.mouse.move(x,y); await page.keyboard.down('Control');
  for (let i=0;i<3;i++) await page.mouse.wheel(0,-180);
  await page.keyboard.up('Control');
  await page.waitForFunction(() => document.querySelector('.lui-board-page .lui-zoom-value').textContent === '1600%');
  await page.waitForFunction(() => {
    const ink = document.querySelector('.lui-ink'), rect = ink.getBoundingClientRect();
    return Math.abs(ink.width/rect.width-devicePixelRatio) < .01 && ink.width < 2*innerWidth;
  });
  await draw(x+53,y+27,8,4);
  await active.getByRole('button', {name:'Reset zoom'}).click();
  await page.locator('[data-action="leave-board"]').click();
  await page.reload();
  await page.getByRole('button',{name:/^Untitled canvas /}).click();
  assert.equal((await sheet.boundingBox()).width,16384);
  const [a,b] = await page.evaluate(async () => {
    const strokes = (await window.lectureCanvasStorage.read()).ink[0][1];
    return [strokes[1].points[0],strokes[1].points.at(-3)];
  });
  assert(b > a && b-a < 1,'subpixel stroke collapsed on reload');
  assert(await alphaAt() > 0);
});

test('pages belong to one Canvas, insert after the current page and reopen with their own saved ink', async t => {
  const page = await workspace(t);
  // Two separate Canvas documents from a legacy notebook in the same section.
  await page.evaluate(() => localStorage.setItem('lecture-board-library-v1', JSON.stringify({
    notebooks: [{ id: 'book', name: 'Lectures', selected: 1, groups: [{ boards: [1, 2] }],
      details: { 1: {name: 'Optics', paper: 'grid'}, 2: {name: 'Waves'} } }]
  })));
  await page.reload();
  await page.getByText('Optics', {exact:true}).click();
  const count = label => button(page, 'Pages, page ' + label);
  await count('1 of 1').waitFor();
  assert.equal(await page.getByText('Canvases and sections', {exact:true}).count(), 0);
  const draw = async y => {
    await page.mouse.move(140,y); await page.mouse.down();
    await page.mouse.move(205,y + 35,{steps:4}); await page.mouse.up();
  };
  await draw(330);
  await button(page, 'Add page').click();
  await count('2 of 2').waitFor();
  assert.equal(await page.locator('[data-action="undo-ink"]').isDisabled(), true);
  assert.equal(await page.locator('.lui-board-world').getAttribute('data-paper'),'blank');
  await draw(400);
  await count('2 of 2').click();
  const list = page.getByRole('region', {name:'Pages',exact:true});
  assert.deepEqual(await list.getByRole('button', {name: /^Page \d+$/}).allTextContents(), ['Page 1','Page 2']);
  await list.locator('img').nth(1).waitFor();
  assert.notEqual(await list.locator('img').nth(0).getAttribute('src'), await list.locator('img').nth(1).getAttribute('src'));
  await button(page,'Page 1').click();
  await button(page,'Add page').click();
  await count('2 of 3').waitFor();
  assert.equal(await page.locator('[data-action="undo-ink"]').isDisabled(), true);
  await count('2 of 3').click();
  await button(page,'Page 3').click();
  const undo = page.locator('[data-action="undo-ink"]');
  assert.equal(await undo.isEnabled(), true);
  await undo.click();
  assert.equal(await undo.isDisabled(), true);
  await page.locator('[data-action="redo-ink"]').click();
  await page.locator('[data-action="leave-board"]').click();
  await page.getByText('Waves',{exact:true}).click();
  await count('1 of 1').waitFor();
  assert.equal(await undo.isDisabled(), true);
  await page.reload();
  await page.getByText('Optics',{exact:true}).click();
  await count('3 of 3').waitFor();
  assert.equal(await undo.isEnabled(), true);
  assert.deepEqual(await page.evaluate(() => window.lectureCanvas.catalog().map(doc=>doc.id)), ['book/1','book/2']);
  const state = await page.evaluate(() => window.lectureCanvasStorage.read());
  const [first, second, third] = await page.evaluate(() => window.lectureCanvas.catalog()[0].pageIds);
  const ink = new Map(state.ink);
  assert.equal(first, 'book/1');
  assert.equal(ink.get(first).length, 1);
  assert.equal(ink.get(second).length, 0);
  assert.equal(ink.get(third).length, 1);
  const [cover, last] = await page.evaluate(async () => {
    const [doc] = window.lectureCanvas.catalog();
    return Promise.all([doc.pagePreview(1), doc.pagePreview(3)]);
  });
  assert(cover && last);
  assert.notEqual(cover, last);
});
test('continuous Canvas shows adjacent sheets, edits either visible page, and remembers its view', async t => {
  const page = await workspace(t);
  await create(page, 'New Canvas');
  await button(page,'Add page').click();
  await button(page,'Pages, page 2 of 2').click();
  await button(page,'Continuous').click();
  await button(page,'Pages, page 2 of 2').click();
  await button(page,'Page 1').click();
  const paper = page.locator('.lui-board-world');
  const next = page.locator('[data-sheet-index="1"]');
  const one = await paper.boundingBox();
  const two = await next.boundingBox();
  assert(two.y >= one.y + one.height - 1);
  await page.mouse.move(500,400);
  await page.mouse.wheel(0, Math.round(one.height / 3));
  await page.waitForFunction(() => document.querySelector('[data-sheet-index="1"]').getBoundingClientRect().top < innerHeight * .85);
  const slot = await next.boundingBox();
  const y = slot.y + 45;
  await page.mouse.move(420,y); await page.mouse.down();
  await page.mouse.move(475,y + 12,{steps:4}); await page.mouse.up();
  await button(page,'Pages, page 2 of 2').waitFor();
  const after = await paper.boundingBox();
  assert(Math.abs(after.y - slot.y) < 2);
  await page.locator('[data-action="leave-board"]').click();
  await page.reload();
  await page.getByRole('button',{name:/^Untitled canvas /}).click();
  await button(page,'Pages, page 2 of 2').click();
  assert.equal(await button(page,'Continuous').getAttribute('aria-pressed'),'true');
  await button(page,'Single page').click();
  assert.equal(await page.locator('.lui-stack-sheet:visible').count(),0);
  assert.equal(await page.locator('[data-action="undo-ink"]').isEnabled(),true);
  const state = await page.evaluate(() => window.lectureCanvasStorage.read());
  const doc = state.notebooks[0];
  assert.equal(new Map(state.ink).get(doc.id + '/1/pages/' + doc.details[1].activePageId).length,1);
});

test('selecting a visible sheet preserves thin ink, pressure and zoom', async t => {
  const page = await workspace(t);
  await page.evaluate(() => {
    const lines = [
      {tool:'pen', width:1, opacity:100, color:'#222222', monoline:true, y:450},
      {tool:'brush', width:4, opacity:75, color:'#156e76', y:650},
      {tool:'marker', width:12, opacity:40, color:'#d28627', y:645}
    ].map(({y,...stroke}) => ({...stroke, points:[500,y,60,3200,y,230]}));
    localStorage.setItem('lecture-board-library-v1', JSON.stringify({
      notebooks:[{id:'book',name:'Notes',selected:1,groups:[{boards:[1]}],
        details:{1:{name:'Optics',paperColor:'#ffffff',pageView:'continuous',extraPages:[{id:'b',paperColor:'#ffffff'}]}}}],
      ink:[['book/1/pages/b',lines]]
    }));
  });
  await page.reload();
  await page.getByText('Optics',{exact:true}).click();
  await page.locator('[data-tool="lasso"]').click();
  const other = page.locator('[data-sheet-index="1"]');
  const frame = await other.boundingBox();
  await page.mouse.move(500,400);
  await page.mouse.wheel(0,Math.round(frame.height / 3));
  await page.waitForFunction(() => {
    const sheet = document.querySelector('[data-sheet-index="1"]');
    return sheet && sheet.getBoundingClientRect().top < innerHeight * .85 && sheet.querySelector('canvas, img');
  });
  const box = await other.boundingBox();
  const clip = {x:Math.round(box.x+box.width*.2),y:Math.round(box.y+box.height*.07),
    width:Math.floor(box.width*.45),height:Math.floor(box.height*.13)};
  const before = await page.screenshot({clip});
  await page.mouse.click(box.x + box.width*.8,box.y + 20);
  await button(page,'Pages, page 2 of 2').waitFor();
  const after = await page.screenshot({clip});
  const difference = await page.evaluate(async ([a,b]) => {
    const pixels = async data => {
      const img = new Image(); img.src = 'data:image/png;base64,' + data; await img.decode();
      const canvas = document.createElement('canvas'); canvas.width = img.width; canvas.height = img.height;
      const ctx = canvas.getContext('2d'); ctx.drawImage(img,0,0);
      return ctx.getImageData(0,0,img.width,img.height).data;
    };
    const [first,second] = await Promise.all([pixels(a),pixels(b)]);
    let ink = 0, delta = 0;
    for (let i=0; i<first.length; i++) {
      ink += 255 - second[i];
      delta += Math.abs(first[i] - second[i]);
    }
    return ink ? delta / ink : Infinity;
  },[before.toString('base64'),after.toString('base64')]);
  assert(difference < .02, 'visible ink changed on selection: ' + difference);
  await button(page,'Zoom in').click();
  const zoom = page.locator('.lui-board-page .lui-zoom-value');
  const level = await zoom.innerText();
  assert.notEqual(level,'100%');
  await page.locator('.lui-page-picker').click();
  await button(page,'Page 1').click();
  assert.equal(await zoom.innerText(),level);
});

test('deleting a Canvas page preserves the cover reference, surviving ink, and a blank last page', async t => {
  const page = await workspace(t);
  await create(page,'New Canvas');
  const id = await page.evaluate(() => window.lectureCanvas.catalog()[0].id);
  await button(page,'Add page').click();
  await page.mouse.move(200,400); await page.mouse.down(); await page.mouse.move(258,434); await page.mouse.up();
  await button(page,'Add page').click();
  await button(page,'Pages, page 3 of 3').click();
  const snapshot = await page.evaluate(() => window.lectureCanvasStorage.read());
  const retained = snapshot.notebooks[0].details[1].extraPages[0];
  const retainedPreview = await page.evaluate(() => window.lectureCanvas.catalog()[0].pagePreview(2));
  const confirm = page.getByRole('dialog');
  await button(page,'Delete page 1').click();
  await confirm.getByRole('button',{name:'Cancel'}).click();
  await button(page,'Delete page 1').click();
  await confirm.getByRole('button',{name:'Delete page'}).click();
  await button(page,'Pages, page 2 of 2').click();
  await button(page,'Delete page 2').click();
  await confirm.getByRole('button',{name:'Delete page'}).click();
  await button(page,'Pages, page 1 of 1').waitFor();
  await page.locator('[data-action="leave-board"]').click();
  await page.reload();
  await page.getByRole('button',{name:/^Untitled canvas /}).click();
  assert.equal(await page.locator('[data-action="undo-ink"]').isEnabled(),true);
  const cover = await page.evaluate(async () => {
    const [doc] = window.lectureCanvas.catalog();
    return {id:doc.id, image:await doc.preview()};
  });
  assert.equal(cover.id,id);
  assert(retainedPreview);
  assert.equal(cover.image,retainedPreview);
  await button(page,'Pages, page 1 of 1').click();
  await button(page,'Delete page 1').click();
  await confirm.getByText(/last page/).waitFor();
  await confirm.getByRole('button',{name:'Delete page'}).click();
  await button(page,'Pages, page 1 of 1').waitFor();
  // The page count is still one while the dialog's close event replaces the last sheet.
  await page.locator('[data-action="undo-ink"]:disabled').waitFor();
  await page.waitForFunction(async key => !new Map((await window.lectureCanvasStorage.read()).ink).has(key),
    id + '/pages/' + retained.id);
});

async function noteOnBoard(page) {
  await create(page, 'New note');
  await page.getByLabel('Document title').fill('Source');
  await page.getByLabel('Note body').fill('First draft');
  await button(page,'Back').click();
  await create(page, 'New Board');
  await button(page, 'Add reference').click();
  await page.getByRole('dialog').getByRole('button').filter({hasText:'Source'}).click();
}

test('Board reference views page through saved Canvas, PDF and Note sources independently', async t => {
  const page = await workspace(t);
  const click = name => button(page, name).click();
  await create(page, 'New Canvas');
  await page.mouse.move(280, 300); await page.mouse.down(); await page.mouse.move(380, 340, {steps:5}); await page.mouse.up();
  await click('Add page');
  await page.mouse.move(480, 450); await page.mouse.down(); await page.mouse.move(450, 360, {steps:6}); await page.mouse.up();
  await page.locator('[data-action="leave-board"]').click();
  await click('Upload');
  const file = page.waitForEvent('filechooser');
  await click('PDF document');
  await (await file).setFiles(require('node:path').join(__dirname, 'fixtures', 'two-pages.pdf'));
  await page.getByText('Page 1 of 2', {exact:true}).waitFor();
  await click('Back');
  await create(page, 'New note');
  const noteText = 'First note sheet\n' + Array.from({length:20}, (_, i) => 'Lecture line ' + i).join('\n') + '\nBeyond the first sheet';
  await page.getByLabel('Note body').fill(noteText);
  await click('Back');
  await create(page, 'New Board');
  const dialog = page.getByRole('dialog', {name:'Reference display'});
  for (const [kind, title] of [['canvas','Untitled canvas'], ['pdf','two-pages'], ['note','Untitled note']]) {
    await click('Add reference');
    await page.getByRole('dialog').getByRole('button').filter({hasText:title}).click();
    const card = button(page, 'Select ' + title);
    const value = async number => {
      const slot = card.locator('.lb-ref-page[data-page="' + number + '"]');
      if (kind === 'note') { await slot.locator('svg').waitFor(); return slot.textContent(); }
      const img = slot.locator('img');
      await img.waitFor();
      return img.getAttribute('src');
    };
    const first = await value(1);
    await card.click({button:'right'});
    await dialog.getByLabel('Slides', {exact:true}).check();
    await dialog.locator('input[name=page]').fill('2');
    await dialog.getByRole('button', {name:'Apply'}).click();
    const second = await value(2);
    assert.notEqual(first, second);
    if (kind === 'note') assert.equal(second, 'Beyond the first sheet');
    assert(await button(page,'Next slide').isDisabled());
    await click('Previous slide'); assert.equal(await value(1), first);
    await click('Next slide'); assert.equal(await value(2), second);
    if (kind !== 'note') {
      await click('Display');
      await dialog.getByLabel('Long page', {exact:true}).check();
      await dialog.getByLabel('Horizontal', {exact:true}).check();
      await dialog.getByRole('button', {name:'Apply'}).click();
      assert.equal(await value(1), first);
      assert.equal(await value(2), second);
      await click('Display');
      await dialog.getByLabel('Single page', {exact:true}).check();
      await dialog.getByRole('button', {name:'Apply'}).click();
      assert.equal(await card.locator('.lb-ref-page').count(),1);
      assert.equal(await value(2), second);
      continue;
    }
    await card.click({button:'right'});
    await dialog.getByLabel('Long page', {exact:true}).check();
    await dialog.getByLabel('Horizontal', {exact:true}).check();
    await dialog.getByRole('button', {name:'Apply'}).click();
    const slots = card.locator('.lb-ref-page');
    const offset = () => slots.evaluateAll(items => {
      const [a,b] = items.map(n=>n.getBoundingClientRect());
      return [b.left-a.left, b.top-a.top];
    });
    const [x,y] = await offset(); assert(x > 0 && Math.abs(y) < 1);
    await click('Display');
    await dialog.getByLabel('Vertical', {exact:true}).check();
    await dialog.getByLabel('Rotation').fill('90');
    await dialog.getByRole('button', {name:'Apply'}).click();
    assert.match(await card.getAttribute('style'), /rotate\(90deg\)/);
    const [rotatedX,rotatedY] = await offset(); assert(rotatedX < 0 && Math.abs(rotatedY) < 1);
  }
  await click('Back to Library');
  const preview = page.locator('.lc-doc[data-item-kind="map"]');
  await preview.getByText('Beyond the first sheet').waitFor();
  assert.match(await preview.locator('foreignObject').last().getAttribute('transform'), /rotate\(90 /);
  await page.reload();
  await preview.locator('.lc-doc-open').click();
  const note = button(page,'Select Untitled note');
  await note.click({button:'right'});
  assert(await dialog.getByLabel('Vertical',{exact:true}).isChecked());
  assert.equal(await dialog.getByLabel('Rotation').inputValue(),'90');
});

async function selectCenteredItem(page, kind) {
  if (kind === 'Board') {
    await noteOnBoard(page);
    const card = await button(page,'Select Source').boundingBox();
    await page.mouse.move(card.x+40,card.y+40); await page.mouse.down();
    await page.mouse.move(420,330,{steps:4}); await page.mouse.up();
  } else {
    await create(page,'New Canvas');
    await page.mouse.move(390,350); await page.mouse.down();
    await page.mouse.move(580,450,{steps:6}); await page.mouse.up();
    await page.locator('[data-tool="lasso"]').click();
    await page.mouse.click(390,350);
  }
  const frame = page.getByRole('main').locator('.lui-selection-frame');
  await frame.waitFor();
  return frame;
}

for (const kind of ['Board','Canvas']) test(kind + ' shows handle measurements only when rotation or size changes', async t => {
  const page = await workspace(t);
  const frame = await selectCenteredItem(page, kind);
  const feedback = frame.locator('output');
  const mouse = page.mouse;
  const center = r => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
  const pivot = center(await frame.boundingBox());
  const rotate = button(page, 'Drag to rotate selection');
  assert.equal(await rotate.locator('span').evaluate(el => getComputedStyle(el).userSelect), 'none');
  const start = center(await rotate.boundingBox());
  const right = { x: pivot.x + pivot.y - start.y, y: pivot.y };
  await mouse.move(start.x,start.y); await mouse.down();
  assert(await feedback.isHidden());
  await mouse.move(right.x,right.y);
  await feedback.waitFor();
  assert.equal(await page.evaluate(() => getSelection().toString()), '');
  assert(Math.abs(parseFloat(await feedback.textContent()) - 90) <= 1);
  await feedback.waitFor({state:'hidden'});
  await mouse.move(right.x,right.y);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert(await feedback.isHidden(), 'stationary pointer re-opened the angle');
  await mouse.move(start.x,start.y);
  await feedback.waitFor();
  assert.equal(await feedback.textContent(),'0°');
  await mouse.up();
  assert(await feedback.isHidden());

  const card = kind === 'Board' ? button(page,'Select Source') : null;
  const initial = card && await card.boundingBox();
  const grip = center(await button(page, 'Drag to resize selection').boundingBox());
  await mouse.move(grip.x,grip.y); await mouse.down();
  assert(await feedback.isHidden());
  await mouse.move(grip.x+46,grip.y+32);
  await feedback.waitFor();
  const label = await feedback.textContent();
  assert.match(label,/^\d+%$/);
  assert(parseInt(label) > 100);
  if (card) assert.equal(label,Math.round((await card.boundingBox()).width / initial.width * 100) + '%');
  await mouse.up();
  assert(await feedback.isHidden());
  await button(page,'Zoom in').click();
  assert(await feedback.isHidden());
});

test('free resizing a Board reference shows width and height as percentages', async t => {
  const page = await workspace(t);
  await create(page,'New HTML');
  await button(page,'Back').click();
  await create(page,'New Board');
  await button(page,'Add reference').click();
  await page.getByRole('dialog').getByRole('button').filter({hasText:'Untitled HTML'}).click();
  const card = button(page,'Select Untitled HTML');
  const initial = await card.boundingBox();
  const grip = await button(page,'Drag to resize selection').boundingBox();
  const x = grip.x + grip.width / 2, y = grip.y + grip.height / 2;
  await page.mouse.move(x,y); await page.mouse.down();
  await page.mouse.move(x + initial.width / 4,y);
  const badge = page.getByRole('main').locator('.lui-transform-feedback');
  await badge.waitFor();
  assert.equal(await badge.textContent(),'125% × 100%');
  await page.mouse.up();
  assert(await badge.isHidden());
});

async function rotateSelection(page, frame, change, expected) {
  const bounds = await frame.boundingBox(), handle = await button(page,'Drag to rotate selection').boundingBox();
  const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
  const hx = handle.x + handle.width / 2, hy = handle.y + handle.height / 2;
  const angle = Math.atan2(hy-y,hx-x) + change * Math.PI / 180;
  const radius = Math.hypot(hx-x,hy-y), badge = frame.locator('output');
  await page.mouse.move(hx,hy); await page.mouse.down();
  assert(await badge.isHidden());
  await page.mouse.move(x+radius*Math.cos(angle),y+radius*Math.sin(angle));
  await badge.waitFor();
  const measured = parseFloat(await badge.textContent());
  assert(Math.abs(measured-expected) <= 1, 'expected ' + expected + '°, got ' + measured + '°');
  await page.mouse.up();
  assert(await badge.isHidden());
}

for (const kind of ['Board','Canvas']) test(kind + ' rotation keeps the original zero across separate handle drags', async t => {
  const page = await workspace(t);
  const frame = await selectCenteredItem(page, kind);
  await rotateSelection(page,frame,30,30);
  await rotateSelection(page,frame,15,45);
  await rotateSelection(page,frame,-55,-10);
});

test('lasso rotation survives reopening and the Rotate menu sets an absolute angle for ink', async t => {
  const page = await workspace(t);
  await create(page,'New Canvas');
  for (const y of [360,405]) {
    await page.mouse.move(410,y); await page.mouse.down();
    await page.mouse.move(570,y+12,{steps:6}); await page.mouse.up();
  }
  async function selectBoth() {
    const lasso = page.locator('[data-tool="lasso"]');
    if (await lasso.getAttribute('aria-pressed') !== 'true') await lasso.click();
    await page.mouse.move(375,280); await page.mouse.down();
    for (const [x,y] of [[610,280],[610,500],[375,500],[375,280]]) await page.mouse.move(x,y,{steps:5});
    await page.mouse.up();
  }
  await selectBoth();
  const frame = page.getByRole('main').locator('.lui-selection-frame');
  await frame.waitFor();
  await rotateSelection(page,frame,30,30);
  await page.locator('[data-action="leave-board"]').click();
  await page.reload();
  await page.getByRole('button',{name:/^Untitled canvas /}).click();
  await selectBoth();
  await rotateSelection(page,frame,15,45);
  await page.mouse.click(490,386,{button:'right'});
  assert.equal(await page.locator('.lui-context-selection').textContent(),'2 selected');
  await page.locator('[data-action="context-rotate"]').click();
  const slider = page.locator('#lui-transform-angle');
  assert(Math.abs(Number(await slider.inputValue())-45) <= 1);
  await slider.click();
  assert.equal(await slider.inputValue(),'0');
  await page.locator('[data-action="context-transform-apply"]').click();
  await rotateSelection(page,frame,15,15);
  await page.locator('[data-action="leave-board"]').click();
  const angles = await page.evaluate(async () => (await window.lectureCanvasStorage.read()).ink[0][1].map(stroke => stroke.rotation));
  assert.equal(angles.length,2);
  assert(angles.every(angle => Math.abs(angle-15) <= 1));
});

for (const kind of ['Board','Canvas']) test(kind + ' selection handles keep their screen size, alignment and touch targets while zooming', async t => {
  const page = await workspace(t);
  const active = page.getByRole('main');
  const frame = await selectCenteredItem(page,kind);
  const rotate = button(page,'Drag to rotate selection');
  await rotate.waitFor();
  const point = b => ({x:b.x+b.width/2,y:b.y+b.height/2});
  const original = await frame.boundingBox();
  const pivot = point(original);
  async function handles() {
    return frame.evaluate(el => [...el.querySelectorAll('[data-selection-handle]')].map(button => {
      const r = button.getBoundingClientRect(), x = r.left + r.width/2, y = r.top + r.height/2;
      const glyph = button.firstElementChild ? getComputedStyle(button.firstElementChild) : getComputedStyle(button,'::after');
      const hit = document.elementFromPoint(x,y);
      return {size:[r.width,r.height,glyph.width,glyph.height], x,y, reachable:button.contains(hit), hit:hit?.outerHTML.slice(0,110)};
    }));
  }
  const initial = await handles();
  const sizes = initial.map(h=>h.size);
  assert.deepEqual(sizes,[[44,44,'22px','22px'],[44,44,'12px','12px']]);
  assert(Math.abs(initial[0].x-pivot.x)<1 && Math.abs(initial[0].y-original.y+17)<1);
  assert(Math.abs(initial[1].x-original.x-original.width-3)<1 && Math.abs(initial[1].y-original.y-original.height-3)<1);
  async function wheel(delta) {
    await page.mouse.move(pivot.x,pivot.y);
    await page.keyboard.down('Control'); await page.mouse.wheel(0,delta); await page.keyboard.up('Control');
  }
  await wheel(180);
  await page.waitForFunction(() => parseFloat(document.querySelector('main:not([hidden]) .lui-zoom-value').textContent)<30);
  const small = await handles();
  assert.deepEqual(small.map(h=>h.size),sizes);
  assert(small.every(h=>h.reachable));
  await active.getByRole('button',{name:'Reset zoom'}).click();
  for (let i=0;i<3;i++) await wheel(-180);
  await page.waitForFunction(() => document.querySelector('main:not([hidden]) .lui-zoom-value').textContent==='1600%');
  const large = await handles();
  assert.deepEqual(large.map(h=>h.size),sizes);
  assert(large.every(h=>h.reachable),'occluded selection handle: ' + JSON.stringify(large));
});

test('Board reference resize locks proportion, rotation can be dragged and touch hold opens display', async t => {
  const page = await workspace(t);
  await noteOnBoard(page);
  const card = button(page,'Select Source');
  const dimensions = () => card.evaluate(n=>[parseFloat(n.style.width),parseFloat(n.style.height)]);
  const [w,h] = await dimensions();
  let grip = await button(page, 'Drag to resize selection').boundingBox();
  await page.mouse.move(grip.x+10,grip.y+10); await page.mouse.down();
  await page.mouse.move(grip.x+110,grip.y+10,{steps:5}); await page.mouse.up();
  const [width,height] = await dimensions();
  assert(width > w && Math.abs(width/height-w/h) < .001);
  grip = await button(page, 'Drag to rotate selection').boundingBox();
  const center = await card.boundingBox();
  await page.mouse.move(grip.x+15,grip.y+15); await page.mouse.down();
  await page.mouse.move(center.x+center.width,center.y+center.height*.7,{steps:6}); await page.mouse.up();
  assert.match(await card.getAttribute('style'), /rotate\(\d+deg\)/);
  await button(page,'Undo').click();
  assert.doesNotMatch(await card.getAttribute('style'), /rotate/);
  const touch = await page.context().newCDPSession(page);
  const rect = await card.boundingBox();
  await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:rect.x+50,y:rect.y+40}]});
  const dialog = page.getByRole('dialog',{name:'Reference display'});
  await dialog.waitFor();
  await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await dialog.getByLabel('Rotation').fill('35');
  await dialog.getByRole('button',{name:'Cancel'}).click();
  assert.doesNotMatch(await card.getAttribute('style'), /rotate/);
});

test('touch resizes a rotated Board card from the visible bottom right and a pinch cancels a handle drag', async t => {
  const page = await workspace(t);
  await noteOnBoard(page);
  const card = button(page,'Select Source');
  await card.click({button:'right'});
  const dialog = page.getByRole('dialog',{name:'Reference display'});
  await dialog.getByLabel('Rotation').fill('180');
  await dialog.getByRole('button',{name:'Apply'}).click();
  await button(page,'Zoom out').click();
  const touch = await page.context().newCDPSession(page);
  const send = (type,points) => touch.send('Input.dispatchTouchEvent',{type,touchPoints:points});
  const grip = async () => {
    const box = await button(page,'Drag to resize selection').boundingBox();
    return {x:box.x+box.width/2,y:box.y+box.height/2,id:1};
  };
  const before = await card.boundingBox();
  const start = await grip();
  await send('touchStart',[start]);
  await send('touchMove',[{...start,x:start.x+30,y:start.y+28}]);
  await send('touchEnd',[]);
  const after = await card.boundingBox();
  assert(after.width > before.width && after.height > before.height);
  assert(Math.abs(after.x-before.x)<1 && Math.abs(after.y-before.y)<1);
  const committed = await card.evaluate(el=>[el.style.width,el.style.height,el.style.transform]);
  const next = await grip(), moved = {...next,x:next.x+30,y:next.y+20};
  await send('touchStart',[next]); await send('touchMove',[moved]);
  assert.notEqual(await card.evaluate(el=>el.style.width),committed[0]);
  const feedback = page.getByRole('main').locator('.lui-transform-feedback');
  await feedback.waitFor();
  await send('touchStart',[moved,{x:moved.x+50,y:moved.y,id:2}]);
  assert(await feedback.isHidden());
  await send('touchEnd',[]);
  assert.deepEqual(await card.evaluate(el=>[el.style.width,el.style.height,el.style.transform]),committed);
});

for (const kind of ['Board','Canvas']) test(kind + ' pans and zooms around the pointer, supporting two-finger gestures and reset', async t => {
  const page = await workspace(t);
  await create(page, 'New ' + kind);
  const active = page.getByRole('main');
  const surface = active.locator(kind === 'Board' ? '.lb-viewport' : '.lui-surface');
  const world = active.locator(kind === 'Board' ? '.lb-world' : '.lui-board-world');
  const indicator = active.locator('.lui-zoom-value');
  await world.waitFor({state:'visible'});
  const box = await surface.boundingBox();
  const x = Math.round(box.x + box.width * .63), y = Math.round(box.y + box.height * .62);
  const bounds = () => world.boundingBox();
  const before = await bounds();
  await page.mouse.move(x,y);
  await page.keyboard.down('Control'); await page.mouse.wheel(0,-65); await page.keyboard.up('Control');
  await page.waitForFunction(sel => Number(getComputedStyle(document.querySelector(sel)).getPropertyValue('--board-zoom')) > 1.1,
    kind === 'Board' ? '.lb-world' : '.lui-board-world');
  const after = await bounds();
  assert(Math.abs((x-before.x)/before.width - (x-after.x)/after.width) < .005);
  assert(Math.abs((y-before.y)/before.height - (y-after.y)/after.height) < .005);
  await indicator.click();
  await page.mouse.move(x,y); await page.mouse.down({button:'middle'}); await page.mouse.move(x+65,y+25); await page.mouse.up({button:'middle'});
  assert(Math.abs((await bounds()).x-before.x-65) < 2);
  await indicator.click();
  await page.mouse.move(x,y);
  await page.mouse.wheel(28,35);
  await page.waitForFunction(sel => Number.parseFloat(document.querySelector(sel).style.getPropertyValue('--pan-y')) < -25,
    kind === 'Board' ? '.lb-world' : '.lui-board-world');
  await indicator.click();
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.down('Space');
  await page.mouse.move(x,y); await page.mouse.down(); await page.mouse.move(x+48,y-15); await page.mouse.up();
  await page.keyboard.up('Space');
  assert(Math.abs((await bounds()).x-before.x-48) < 2);
  await indicator.click();
  const touch = await page.context().newCDPSession(page);
  const points = (spread, dx) => [{x:x-spread+dx,y,id:1},{x:x+spread+dx,y,id:2}];
  await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:points(40,0)});
  await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:points(60,16)});
  await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  assert.equal(await indicator.textContent(),'150%');
  assert(Math.abs((await bounds()).x + ((x-before.x)/before.width)*(await bounds()).width - (x+16)) < 2);
  await indicator.click();
  assert.equal(await indicator.textContent(),'100%');
  assert(Math.abs((await bounds()).x-before.x) < 1);
  if (kind === 'Canvas') assert(await active.locator('[data-action="undo-ink"]').isDisabled());
});

test('pen-only Selector uses fingers to pan and pinch, and the pen to select', async t => {
  const page = await workspace(t);
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', {get: () => 'Mozilla/5.0 (Linux; Android 14; Tablet)'}));
  await page.reload();
  await create(page, 'New Canvas');
  const input = await page.context().newCDPSession(page);
  const pen = (type,x,y) => input.send('Input.dispatchMouseEvent', {type,x,y, pointerType:'pen',
    button:'left', buttons:type === 'mouseReleased' ? 0 : 1, clickCount:1});
  const touch = (type,touchPoints) => input.send('Input.dispatchTouchEvent', {type,touchPoints});
  const path = [{x:350,y:315}, {x:660,y:315}, {x:660,y:520}, {x:350,y:520}, {x:350,y:315}];
  const touchLasso = async () => {
    await touch('touchStart',[path[0]]);
    for (const point of path.slice(1)) await touch('touchMove',[point]);
    await touch('touchEnd',[]);
  };
  await pen('mousePressed',450,410); await pen('mouseMoved',560,410); await pen('mouseReleased',560,410);
  assert(await page.locator('#lui-pen-only').isChecked());
  await page.locator('[data-tool="lasso"]').click();
  const world = page.locator('.lui-board-world'), frame = page.locator('.lui-surface .lui-selection-frame');
  const before = await world.boundingBox();
  await touch('touchStart',[path[0]]);
  await touch('touchMove',[{x:395,y:335}]);
  await touch('touchEnd',[]);
  assert.ok(Math.abs((await world.boundingBox()).x - before.x - 45) < 2);
  assert.ok(Math.abs((await world.boundingBox()).y - before.y - 20) < 2);
  const zoom = page.getByRole('main').locator('.lui-zoom-value');
  await zoom.click();
  await touchLasso();
  assert.equal(await frame.isVisible(), false);
  await pen('mousePressed',350,315);
  for (const point of path.slice(1)) await pen('mouseMoved',point.x,point.y);
  await pen('mouseReleased',350,315);
  await frame.waitFor();
  const contacts = span => [{x:500-span,y:410,id:1},{x:500+span,y:410,id:2}];
  await touch('touchStart',contacts(35)); await touch('touchMove',contacts(70)); await touch('touchEnd',[]);
  assert.equal(await zoom.innerText(),'200%');
  assert(await frame.isVisible());
  await zoom.click();
  await button(page, 'Canvas menu').click(); await button(page, 'Configuration').click();
  const dialog = page.getByRole('dialog', {name:'Canvas configuration'});
  await dialog.getByRole('button', {name:'Drawing'}).click();
  await dialog.getByLabel('Draw with pen only').uncheck();
  await dialog.getByRole('button', {name:'Apply'}).click();
  await page.mouse.click(320,300);
  await frame.waitFor({state:'hidden'});
  await touchLasso();
  await frame.waitFor();
});

test('two fingers take over a card drag without committing the tentative move', async t => {
  const page = await workspace(t);
  await noteOnBoard(page);
  const card = button(page,'Select Source');
  const rect = await card.boundingBox(), before = await card.evaluate(n=>n.style.transform);
  const touch = await page.context().newCDPSession(page);
  const first = {x:rect.x+28,y:rect.y+28,id:1};
  const drag = {...first,x:first.x+24};
  await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[first]});
  await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[drag]});
  assert.notEqual(await card.evaluate(n=>n.style.transform),before);
  await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[drag,{...drag,x:drag.x+100,id:2}]});
  await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[drag,{...drag,x:drag.x+130,id:2}]});
  await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  assert.equal(await card.evaluate(n=>n.style.transform),before);
  assert.equal(await page.getByRole('main').locator('.lui-zoom-value').textContent(),'130%');
});

test('saving a source publishes a durable Board preview before navigation and repeated reads reuse it', async t => {
  const page = await workspace(t);
  await noteOnBoard(page);
  const readCopy = async text => {
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline) {
      const saved = await page.evaluate(async value => {
        if (!(await indexedDB.databases()).some(db => db.name === 'lecture-previews')) return false;
        const db = await new Promise(resolve => { const r=indexedDB.open('lecture-previews');r.onsuccess=()=>resolve(r.result); });
        if (!db.objectStoreNames.contains('copies')) { db.close();return false; }
        try {
          const rows=await new Promise(resolve=>{ const r=db.transaction('copies').objectStore('copies').getAll();r.onsuccess=()=>resolve(r.result); });
          return rows.some(row=>row.value?.includes(value));
        } finally { db.close(); }
      },text);
      if (saved) return;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    assert.fail('No saved Board preview containing ' + text);
  };
  await readCopy('First draft');
  await button(page,'Select Source').click();
  await button(page,'Open').click();
  await page.getByLabel('Note body').fill('Revised while editing');
  await readCopy('Revised while editing');
  await page.addInitScript(() => {
    window.compilations = 0;
    const serialize = XMLSerializer.prototype.serializeToString;
    XMLSerializer.prototype.serializeToString = function(node) {
      if (node.classList?.contains('lb-map-preview')) window.compilations++;
      return serialize.call(this,node);
    };
  });
  await page.reload();
  const gallery = page.locator('.lc-doc .lb-map-preview');
  await gallery.getByText('Revised while editing').waitFor();
  await button(page,'Enlarge preview of Untitled Board').click();
  await page.getByRole('dialog').getByText('Revised while editing').waitFor();
  assert.equal(await page.evaluate(()=>window.compilations),0);
});

test('references retain the committed Note after a failed edit and publish the successful retry', async t => {
  const page = await workspace(t);
  await create(page, 'New note');
  const body = page.getByLabel('Note body');
  await body.fill('Committed text');
  await page.waitForFunction(async () => {
    const [note] = await lectureWorkspace.documents.list({kind:'note'});
    return note && await lectureMiniApps.previewBody(note.id) === 'Committed text';
  });
  const baseline = await page.evaluate(async () => {
    const [note] = await lectureWorkspace.documents.list({kind:'note'});
    window.readReference = async () => {
      const rows = await lectureWorkspace.documents.resolveReferences([note]);
      const saved = rows.get(lectureWorkspace.sourceKey(note));
      return [saved.previewRevision, await lectureMiniApps.noteBody(note.id), await lectureMiniApps.previewBody(note.id)];
    };
    window.saveEvents = [];
    lectureWorkspace.documents.onChange(change => window.saveEvents.push(change.type));
    const transaction = IDBDatabase.prototype.transaction;
    window.blockNoteWrites = true;
    IDBDatabase.prototype.transaction = function(stores, mode, ...args) {
      if (window.blockNoteWrites && this.name === 'lecture-mini-library' && mode === 'readwrite' && stores.includes('documents')) {
        throw new DOMException('Storage full', 'QuotaExceededError');
      }
      return transaction.call(this, stores, mode, ...args);
    };
    return window.readReference();
  });
  await body.fill('Uncommitted edit');
  await page.getByText('Couldn’t save. Check device storage and try again.', {exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(() => window.readReference()), baseline);
  assert.deepEqual(await page.evaluate(() => window.saveEvents), []);
  await page.evaluate(() => { window.blockNoteWrites = false; });
  await body.fill('Recovered text');
  await page.waitForFunction(() => window.saveEvents.includes('saved'));
  const [revision, full, excerpt] = await page.evaluate(() => window.readReference());
  assert.notEqual(revision, baseline[0]);
  assert.deepEqual([full, excerpt], ['Recovered text', 'Recovered text']);
});

test('opening a Board resolves only its linked documents and enumerates choices when the picker opens', async t => {
  const page = await workspace(t);
  await create(page, 'New note');
  await page.getByLabel('Document title').fill('Unrelated note');
  await button(page, 'Back').click();
  await noteOnBoard(page);
  await button(page, 'Back to Library').click();
  const card = page.locator('.lc-doc[data-item-kind="map"] .lc-doc-open');
  await card.waitFor();
  const linkedId = await page.locator('.lc-doc[data-item-kind="note"]').filter({hasText:'Source'}).getAttribute('data-item-id');
  await page.evaluate(() => {
    window.catalogReads = {full:0, enumerations:0, ids:[]};
    const registry=lectureWorkspace.documents;
    const list=registry.list;
    registry.list=function(...args) {
      window.catalogReads.enumerations++;
      return list.apply(this,args);
    };
    const proto = IDBObjectStore.prototype;
    const get = proto.get, getAll = proto.getAll;
    proto.get = function(id) {
      if (this.name === 'catalog') window.catalogReads.ids.push(id);
      return get.call(this, id);
    };
    proto.getAll = function(...args) {
      if (this.name === 'catalog') window.catalogReads.full++;
      return getAll.apply(this, args);
    };
  });
  await card.click();
  await button(page, 'Select Source').waitFor();
  const reads = await page.evaluate(() => window.catalogReads);
  assert.equal(reads.full, 0);
  assert.equal(reads.enumerations, 0);
  assert.deepEqual([...new Set(reads.ids)], [linkedId]);
  await button(page, 'Add reference').click();
  await page.getByRole('dialog').getByRole('button').filter({hasText:'Source'}).waitFor();
  await page.getByRole('dialog').getByRole('button').filter({hasText:'Unrelated note'}).waitFor();
  assert.equal(await page.evaluate(() => window.catalogReads.enumerations), 1);
  assert.equal(await page.evaluate(() => window.catalogReads.full), 0);
});

test('settled ink cache matches a full two-layer replay after undo, replacement and zoom eviction', async t => {
  const page = await workspace(t);
  const result = await page.evaluate(() => {
    const cache = new InkReplayCache();
    const layer = () => { const canvas = document.createElement('canvas'); canvas.width = canvas.height = 32; return canvas.getContext('2d'); };
    const entries = Array.from({length:40},(_,i) => ({tool:i%3 ? 'pen':'marker',x:i%24,y:(i*7)%24}));
    const actual = [layer(),layer()], expected = [layer(),layer()];
    const pixels = layers => layers.map(ctx=>ctx.canvas.toDataURL()).join('');
    const replay = (layers,strokes) => strokes.forEach(s => {
      const ctx = layers[s.tool === 'marker' ? 1 : 0];
      ctx.fillStyle='rgba(32,72,94,0.5)'; ctx.fillRect(s.x,s.y,6,8);
    });
    function verify(view) {
      for (const ctx of [...actual,...expected]) ctx.clearRect(0,0,32,32);
      let count = 0;
      cache.replay(view,entries,actual,strokes => { count += strokes.length; replay(actual,strokes); });
      replay(expected,entries);
      if (pixels(actual) !== pixels(expected)) throw Error('Cached ink differed from a fresh replay');
      return count;
    }
    const counts = [verify('100%'),verify('100%')];
    const last = entries.pop();
    counts.push(verify('100%'));
    entries.push(last); counts.push(verify('125%'));
    entries[0] = {...entries[0],x:20}; counts.push(verify('100%'));
    cache.clear(); counts.push(verify('100%'));
    return counts;
  });
  assert.deepEqual(result,[40,1,0,40,40,40]);
});

test('a tablet retains both dense ink views when zooming in and back', async t => {
  const page = await workspace(t);
  const result = await page.evaluate(() => {
    const cache = new InkReplayCache(), layer = document.createElement('canvas').getContext('2d');
    const entries = Array.from({length:1000},()=>({tool:'pen'}));
    // Device-pixel raster sizes observed at 100% and 125% on a DPR 2 tablet.
    const counts = [[2560,1440],[2688,1728],[2560,1440]].map(([width,height]) => {
      layer.canvas.width = width; layer.canvas.height = height;
      let painted = 0;
      cache.replay(String(width),entries,[layer],strokes => { painted += strokes.length; });
      return painted;
    });
    cache.clear();
    return counts;
  });
  assert.deepEqual(result,[1000,1000,1]);
});

test('viewport worker paints the original ink, including a long stroke, highlighter and local erasures', async t => {
  const page = await workspace(t);
  const result = await page.evaluate(async () => {
    const size = {width:120,height:80};
    const region = {left:0,top:0,...size,pixelWidth:240,pixelHeight:160};
    const painter = createInkPainter(()=>document.createElement('canvas'),s=>s);
    const entries = ['pen','pencil','marker','fountain','brush','pen'].map((tool,i) => ({
      tool, color:'#713ca8',width:3+i,opacity:tool==='marker'?34:100,taper:tool==='brush',
      points:Array.from({length:i===0?2200:26},(_,j)=>({
        x:.05+.8*j/(i===0?2199:25),y:.1+i*.12+Math.sin(j/8)*.05,pressure:.5,tilt:.2,twist:20
      }))
    }));
    entries[0].erasures = [{width:4,points:[{x:.4,y:.05,pressure:.7},{x:.4,y:.22,pressure:.7}]}];
    const context = () => {
      const ctx=document.createElement('canvas').getContext('2d');
      InkViewport.apply(ctx,region); return ctx;
    };
    const layers = [context(),context()], scratch=context();
    const prefix = entries.slice(0,-1);
    for (const s of prefix) {
      const dest=layers[s.tool==='marker'?1:0], isolated=s.erasures||s.opacity!==100;
      painter.paintSegments(s,isolated?scratch:dest,size);
      for (const mask of s.erasures||[]) painter.paintSegments({...mask,tool:'erase',color:'#000'},scratch,size);
      if (isolated) painter.composite(s,dest,scratch,size);
    }
    const renderer=new InkViewportRenderer();
    try {
      const bitmaps=await new Promise((resolve,reject)=>renderer.request('view',entries,size,region,{},resolve,reject));
      return bitmaps.map((b,i)=>{
        const ctx=context(); ctx.resetTransform(); ctx.drawImage(b,0,0); b.close();
        const actual=ctx.getImageData(0,0,240,160).data, expected=layers[i].getImageData(0,0,240,160).data;
        let total=0,diff=0;
        for(let at=3;at<actual.length;at+=4){ total+=expected[at]; diff+=Math.abs(actual[at]-expected[at]); }
        return diff/total;
      });
    } finally { renderer.reset(); }
  });
  // CPU and GPU canvas backends can differ in subpixel antialiasing.
  assert.equal(result.length,2);
  assert(result.every(error=>error<.025),JSON.stringify(result));
});

async function loadDenseCanvas(page) {
  await page.evaluate(() => {
    const points=Array.from({length:128},(_,i)=>[1200+i,1300+i,128]).flat();
    localStorage.setItem('lecture-board-library-v1',JSON.stringify({
      notebooks:[{id:'race',name:'Lecture',selected:1,groups:[{boards:[1]}],details:{1:{name:'Lecture',paper:'blank'}}}],
      ink:[['race/1',Array.from({length:80},()=>({tool:'pen',width:3,opacity:100,color:'#222222',points}))]]
    }));
  });
  await page.reload();
}

test('gallery ink keeps pencil texture, the last stroke, and highlighter underneath the pen', async t => {
  const page = await workspace(t);
  const result = await page.evaluate(async () => {
    const c=document.createElement('canvas'); c.width=128; c.height=96;
    const ctx=c.getContext('2d',{willReadFrequently:true});
    const point=(x,y)=>({x,y,pressure:.8});
    const entries=[
      {tool:'pen',width:8,color:'#000000',opacity:100,points:[point(.1,.25),point(.9,.25)]},
      {tool:'marker',width:15,color:'#ff0000',opacity:100,points:[point(.1,.25),point(.9,.25)]},
      {tool:'pencil',width:6,color:'#0000ff',opacity:100,points:[point(.1,.75),point(.9,.75)]}
    ];
    const rendered=await InkViewportRenderer.drawPreview(ctx,entries,{width:c.width,height:c.height},{},1);
    const pixel=[...ctx.getImageData(64,24,1,1).data];
    const data=ctx.getImageData(0,58,128,33).data, alphas=new Set();
    for (let i=0;i<data.length;i+=4) if (data[i+2]>180 && data[i+3]>0) alphas.add(data[i+3]);
    return {rendered,pixel,shades:alphas.size};
  });
  assert.equal(result.rendered,true);
  assert.deepEqual(result.pixel,[0,0,0,255]);
  assert(result.shades>3);
});

test('document catalog reads reuse saved metadata and see edits from another window',async t=>{
  const first=await workspace(t), second=await first.context().newPage();
  await second.goto(first.url());
  await first.evaluate(async()=>{
    await lectureMiniApps.catalog('note');
    const scan=IDBIndex.prototype.getAll;
    window.catalogScans=0;
    IDBIndex.prototype.getAll=function(...args){
      if (this.objectStore.name==='catalog') window.catalogScans++;
      return scan.apply(this,args);
    };
  });
  await second.evaluate(()=>lectureMiniApps.create('note'));
  const saved=await first.evaluate(async()=>{
    const docs=await lectureMiniApps.catalog('note');
    const id=docs[0].id;
    docs[0].title='unsaved';
    const [again]=await lectureMiniApps.catalog('note');
    return {id,title:again.title,reads:window.catalogScans};
  });
  assert.equal(saved.title,'Untitled note');
  assert.equal(saved.reads,1);
  await second.evaluate(id=>lectureMiniApps.remove(id),saved.id);
  assert.deepEqual(await first.evaluate(()=>lectureMiniApps.catalog('note')),[]);
});

test('Windows reuses full-density dense ink through the next zoom step within the raster budget',async t=>{
  const page=await workspace(t);
  await page.addInitScript(()=>Object.defineProperty(navigator,'userAgentData',{value:{platform:'Windows'},configurable:true}));
  await loadDenseCanvas(page);
  await page.evaluate(()=>{
    window.regions=[];
    const request=InkViewportRenderer.prototype.request;
    InkViewportRenderer.prototype.request=function(key,entries,size,region){
      if (!this.preview) window.regions.push(region);
      return request.apply(this,arguments);
    };
  });
  await page.locator('[data-item-id="race/1"] .lc-doc-open').click();
  await page.waitForFunction(()=>regions.length===1&&!document.querySelector('.lui-ink[data-replaying]'));
  await page.locator('[data-action="zoom-in"]').click();
  await page.waitForFunction(()=>document.querySelector('.lui-zoom-value').textContent==='125%');
  const state=await page.evaluate(async()=>{
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const desired=InkViewport.measure(document.querySelector('.lui-board-world'),document.querySelector('.lui-surface'));
    const r=regions[0];
    return {requests:regions.length, covered:InkViewport.covers(r,desired),
      withinBudget:r.pixelWidth*r.pixelHeight<=InkViewport.maxRasterPixels,
      paperResizeCovered:InkViewport.covers(r,{...desired,paperWidth:desired.paperWidth+1}),
      panBeyondCovered:InkViewport.covers(r,{...desired,left:r.left+r.width}),
      overBudget:InkViewport.reserveZoom({...r,pixelWidth:InkViewport.maxEdge,reserved:false},2).reserved};
  });
  assert.deepEqual(state,{requests:1,covered:true,withinBudget:true,paperResizeCovered:false,panBeyondCovered:false,overBudget:false});
  await page.locator('[data-action="zoom-in"]').click();
  await page.waitForFunction(()=>regions.length===2&&!document.querySelector('.lui-ink[data-replaying]'));
});

test('a superseded ink worker cannot replace a newer zoom view or erase an intervening stroke', async t => {
  const page=await workspace(t);
  await loadDenseCanvas(page);
  await page.evaluate(()=>{
    const request=InkViewportRenderer.prototype.request;
    window.publications=[];
    InkViewportRenderer.prototype.request=function(key,entries,size,region,palette,done,failed){
      if (this.preview) return request.apply(this,arguments);
      if (!window.publications.length) window.startsReserved = Boolean(region.reserved);
      return request.call(this,key,entries,size,region,palette,(...args)=>{
        window.publications.push(()=>done(...args));
      },failed);
    };
  });
  await page.locator('[data-item-id="race/1"] .lc-doc-open').click();
  await page.waitForFunction(()=>publications.length===1);
  await page.locator('[data-action="zoom-in"]').click();
  if (await page.evaluate(()=>window.startsReserved)) await page.locator('[data-action="zoom-in"]').click();
  await page.waitForFunction(()=>publications.length===2);
  await page.mouse.move(510,440); await page.mouse.down(); await page.mouse.move(560,460,{steps:4}); await page.mouse.up();
  await page.evaluate(()=>{publications[1]();publications[0]();});
  await page.waitForFunction(()=>!document.querySelector('.lui-ink[data-replaying]'));
  assert(await page.locator('.lui-ink').evaluate(canvas=>{
    const rect=canvas.getBoundingClientRect(), x=(535-rect.left)*canvas.width/rect.width, y=(450-rect.top)*canvas.height/rect.height;
    return canvas.getContext('2d').getImageData(Math.floor(x)-2,Math.floor(y)-2,5,5).data.some((v,i)=>i%4===3&&v>0);
  }));
  await page.locator('[data-action="leave-board"]').click();
  await page.evaluate(()=>lectureCanvas.whenSaved());
  assert.equal(await page.evaluate(async()=>(await lectureCanvasStorage.read()).ink[0][1].length),81);
});

test('a burst of zoom changes requests only the in-flight and final ink views', async t => {
  const page=await workspace(t);
  await loadDenseCanvas(page);
  let release;
  const workerLoading = new Promise(resolve=>{release=resolve;});
  await page.route('**/ink-viewport-worker.js',async route=>{await workerLoading; await route.continue();});
  await page.evaluate(()=>{
    const post=Worker.prototype.postMessage;
    window.inkRequests=[];
    Worker.prototype.postMessage=function(message,...args){
      if (message.start && message.region && !message.preview) inkRequests.push(message.region.key);
      return post.call(this,message,...args);
    };
  });
  try {
    await page.locator('[data-item-id="race/1"] .lc-doc-open').click();
    await page.waitForFunction(()=>inkRequests.length===1);
    for (let i=0;i<3;i++) await page.locator('[data-action="zoom-in"]').click();
    assert.equal(await page.evaluate(()=>inkRequests.length),1);
  } finally { release(); }
  await page.waitForFunction(()=>inkRequests.length===2&&!document.querySelector('.lui-ink[data-replaying]'));
  assert.equal(await page.evaluate(()=>new Set(inkRequests).size),2);
});

test('an idle Canvas saves the first finished stroke and coalesces the rest of a writing burst', async t=>{
  const page=await workspace(t);
  await create(page,'New Canvas');
  await page.evaluate(()=>lectureCanvas.whenSaved());
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now()+2000));
  await page.evaluate(()=>{
    window.savedStrokeCounts=[];
    window.canvasCopyJobs=[];
    const flush=lecturePreviews.jobs.flush;
    lecturePreviews.jobs.flush=function(key){
      if (key.startsWith('canvas-page/')) canvasCopyJobs.push(key);
      return flush.call(this,key);
    };
    const write=lectureCanvasStorage.write;
    lectureCanvasStorage.write=function(json){
      savedStrokeCounts.push(JSON.parse(Array.isArray(json) ? json.join('') : json).ink[0][1].length);
      return write.call(this,json);
    };
  });
  async function stroke(y){
    await page.mouse.move(300,y); await page.mouse.down();
    await page.mouse.move(360,y); await page.mouse.up();
    await page.clock.runFor(1);
  }
  await stroke(400);
  assert.deepEqual(await page.evaluate(()=>savedStrokeCounts),[1]);
  await page.evaluate(()=>lectureCanvas.whenSaved());
  const idleMs=await page.evaluate(()=>lecturePreviews.editorIdleMs);
  await page.clock.runFor(idleMs / 2);
  assert.deepEqual(await page.evaluate(()=>canvasCopyJobs),[]);
  await stroke(430); await stroke(460);
  assert.deepEqual(await page.evaluate(()=>savedStrokeCounts),[1]);
  await page.clock.runFor(idleMs*2);
  await page.evaluate(()=>lectureCanvas.whenSaved());
  assert.deepEqual(await page.evaluate(()=>savedStrokeCounts),[1,3]);
  assert(await page.evaluate(()=>canvasCopyJobs.length > 0));
});

test('large Canvas saves keep only a durable pointer in synchronous storage and survive reopening', async t => {
  const page=await workspace(t);
  const result=await page.evaluate(async()=>{
    await lectureCanvas.ready;
    const key='lecture-board-library-v1', writes=[];
    const original=Storage.prototype.setItem;
    Storage.prototype.setItem=function(k,v){ if(k===key) writes.push(v.length); return original.call(this,k,v); };
    const state={notebooks:[],ink:[],large:'x'.repeat(300*1024)};
    try {
      await lectureCanvasStorage.write(JSON.stringify(state));
      state.large='updated';
      await lectureCanvasStorage.write(JSON.stringify(state));
      return {writes,marker:localStorage.getItem(key)};
    } finally {Storage.prototype.setItem=original;}
  });
  assert.deepEqual(result,{writes:['indexeddb:lecture-canvas-v1'.length],marker:'indexeddb:lecture-canvas-v1'});
  await page.reload();
  assert.equal(await page.evaluate(async()=>(await lectureCanvasStorage.read()).large),'updated');
});

test('large saves write only changed blocks and detect another window replacing the snapshot', async t => {
  const page = await workspace(t);
  const other = await page.context().newPage();
  await other.goto(page.url());
  const size = 600 * 1024;
  const write = (tab, fill, ending) => tab.evaluate(async ({fill, ending, size}) => {
    await lectureCanvas.ready;
    const put = IDBObjectStore.prototype.put;
    const writes = [];
    IDBObjectStore.prototype.put = function(value,key) {
      if (String(key).startsWith('ink-block/')) writes.push(key);
      return put.call(this,value,key);
    };
    try {
      await lectureCanvasStorage.write(JSON.stringify({notebooks:[], text:fill.repeat(size) + ending}));
      return writes.length;
    } finally { IDBObjectStore.prototype.put = put; }
  }, {fill, ending, size});
  assert.ok(await write(page,'a','first') > 1);
  assert.equal(await write(page,'a','second'),1);
  await other.evaluate(() => lectureCanvasStorage.read());
  assert.ok(await write(other,'b','third') > 1);
  assert.ok(await write(page,'a','fourth') > 1);
  const saved = await other.evaluate(async () => (await lectureCanvasStorage.read()).text);
  assert.equal(saved,'a'.repeat(size) + 'fourth');
});

test('an autosaved Canvas keeps its preview when panning, leaving and browsing the gallery', async t => {
  const page = await workspace(t);
  await create(page, 'New Canvas');
  await page.evaluate(() => {
    window.previewRenders = 0;
    const encode = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function(...args) {
      if (!this.isConnected) window.previewRenders++;
      return encode.apply(this,args);
    };
  });
  await page.mouse.move(330,320); await page.mouse.down(); await page.mouse.move(530,415,{steps:12}); await page.mouse.up();
  await page.waitForFunction(() => window.previewRenders > 0);
  const saved = await page.evaluate(()=>window.previewRenders);
  await page.mouse.move(550,450); await page.mouse.wheel(20,30);
  await page.locator('[data-action="leave-board"]').click();
  await page.locator('.lc-doc[data-item-kind="canvas"] .lc-thumbnail').waitFor();
  await button(page,'Enlarge preview of Untitled canvas').click();
  await page.getByRole('dialog').locator('img').waitFor();
  assert.equal(await page.evaluate(()=>window.previewRenders),saved);
});
test('Fountain nib follows pen twist in hover, saved ink and reopened ink', async t => {
  const page = await workspace(t);
  await create(page, 'New Canvas');
  await page.locator('[data-tool="fountain"]').click();
  const cdp = await page.context().newCDPSession(page);
  const y = 350;
  const pen = (type, x, twist, extra = {}) => cdp.send('Input.dispatchMouseEvent', {
    type, x, y, pointerType: 'pen', twist, ...extra
  });
  const drawDot = async (x, twist) => {
    await pen('mouseMoved', x, twist);
    await page.waitForFunction(angle =>
      document.querySelector('.lui-ink-cursor').style.getPropertyValue('--cursor-angle') === angle, (45 + twist) + 'deg');
    await pen('mousePressed', x, twist, { button: 'left', buttons: 1, clickCount: 1, force: 1 });
    await pen('mouseReleased', x, twist, { button: 'left', clickCount: 1 });
  };
  await drawDot(380, 45);
  await drawDot(520, 135);
  async function orientation(x) {
    return page.locator('.lui-ink').evaluate((canvas, {x,y}) => {
      const rect = canvas.getBoundingClientRect();
      const cx = Math.round((x-rect.left)*canvas.width/rect.width);
      const cy = Math.round((y-rect.top)*canvas.height/rect.height);
      const size = 31, radius = 15;
      const data = canvas.getContext('2d').getImageData(cx-radius,cy-radius,size,size).data;
      const rows = new Set(), columns = new Set();
      for (let i=0; i<size*size; i++) if (data[i*4+3] > 80) {
        rows.add(Math.floor(i/size)); columns.add(i%size);
      }
      return Math.sign(rows.size - columns.size);
    }, {x,y});
  }
  assert.deepEqual([await orientation(380),await orientation(520)], [1,-1]);
  await page.locator('[data-action="leave-board"]').click();
  await page.reload();
  await page.getByRole('button',{name:/^Untitled canvas /}).click();
  await page.waitForFunction(() => document.querySelector('.lui-ink').width > 0);
  assert.deepEqual([await orientation(380),await orientation(520)], [1,-1]);
});

test('Canvas keyboard operations copy across pages and delete with both shortcuts', async t => {
  const page=await workspace(t);
  await create(page,'New Canvas');
  await button(page,'Insert').click();
  await button(page,'Insert shape').click();
  await button(page,'Arrow').click();
  await page.context().grantPermissions(['clipboard-read','clipboard-write']);
  await page.keyboard.press('Control+c');
  await page.getByText('1 copied',{exact:true}).waitFor();
  await button(page,'Add page').click();
  await page.keyboard.press('Control+v');
  await page.getByText('1 pasted',{exact:true}).waitFor();
  await button(page,'Drag end to change length').waitFor();
  const saved=async count=>{
    await eventually(()=>page.evaluate(async()=>{
      const current=lectureCanvas.location().at.pageId;
      const data=await lectureCanvasStorage.read();
      return (new Map(data.ink).get(current) || []).length;
    }),actual=>actual===count);
  };
  await saved(1);
  await page.keyboard.press('Backspace');
  await saved(0);
  await page.keyboard.press('Control+v');
  await saved(1);
  await page.keyboard.press('Delete');
  await saved(0);
  await button(page,'Insert').click();
  await button(page,'Insert text').click();
  const textField=page.getByLabel('Canvas text box');
  await textField.fill('Text');
  await textField.press('End');
  await textField.press('Backspace');
  assert.equal(await textField.innerText(),'Tex');
});

test('Canvas pages can drag, duplicate and rename while retaining linked page IDs', async t => {
  const page=await workspace(t);
  await create(page,'New Canvas');
  const first=await page.evaluate(()=>lectureCanvas.location().at.pageId);
  await page.mouse.move(175,295);await page.mouse.down();await page.mouse.move(248,335,{steps:5});await page.mouse.up();
  await button(page,'Add page').click();
  const second=await page.evaluate(()=>lectureCanvas.location().at.pageId);
  await button(page,'Pages, page 2 of 2').click();
  const grip=await button(page,'Reorder page 1').boundingBox(), target=await button(page,'Page 2').boundingBox();
  await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2);await page.mouse.down();
  await page.mouse.move(target.x+target.width/2,target.y+target.height/2,{steps:6});await page.mouse.up();
  await button(page,'Pages, page 1 of 2').waitFor();
  assert.deepEqual(await page.evaluate(()=>lectureCanvas.catalog()[0].pageIds),[second,first]);
  await button(page,'Page 2').click({button:'right'});
  await button(page,'Duplicate page').click();
  await button(page,'Pages, page 3 of 3').waitFor();
  const third=await page.evaluate(()=>lectureCanvas.location().at.pageId);
  assert(![first,second].includes(third));
  await button(page,'Pages, page 3 of 3').click();
  await button(page,'Page 3').click({button:'right'});
  await page.getByLabel('Page name').fill('Practice');
  await button(page,'Rename page').click();
  await button(page,'Pages, page 3 of 3').click();
  await button(page,'Continuous').click();
  assert.equal(await page.locator('.lui-board-world').evaluate(el=>getComputedStyle(el,'::after').borderTopWidth),'2px');
  await button(page,'Back').click();
  const snapshot=await page.evaluate(async()=>{
    await lectureCanvas.whenSaved();
    const data=await lectureCanvasStorage.read();
    return {entries:data.ink,ids:lectureCanvas.catalog()[0].pageIds};
  });
  assert.deepEqual(snapshot.ids,[second,first,third]);
  const ink=new Map(snapshot.entries);
  assert.equal(ink.get(second).length,0);
  assert.deepEqual(ink.get(first),ink.get(third));
});

test('Arrows stretch without changing head size and polygons resize independently by axis', async t => {
  const page=await workspace(t);
  await create(page,'New Canvas');
  await button(page,'Insert').click();
  await button(page,'Insert shape').click();
  await button(page,'Arrow').click();
  function currentShape() {
    return page.evaluate(async()=>{
      await lectureCanvas.whenSaved();
      const data=await lectureCanvasStorage.read();
      return data?.ink?.[0]?.[1]?.at(-1);
    });
  }
  const before=await eventually(currentShape,Boolean);
  const tip=await page.getByRole('button',{name:'Drag end to change length'}).boundingBox();
  await page.mouse.move(tip.x+tip.width/2,tip.y+tip.height/2);await page.mouse.down();
  await page.mouse.move(tip.x+tip.width/2+116,tip.y+tip.height/2,{steps:8});await page.mouse.up();
  const after=await eventually(currentShape,shape=>shape?.points[3]>before.points[3]);
  assert.equal(after.width,before.width);
  assert.equal(after.points[0],before.points[0]);
  assert.ok(after.points[3]-before.points[3]>1,JSON.stringify({tip,before:before.points,after:after.points}));
  assert.ok(Math.abs((after.points[3]-after.points[6])-(before.points[3]-before.points[6]))<=1);

  await button(page,'Insert').click();
  await button(page,'Insert shape').click();
  await button(page,'Rectangle').click();
  const rectangle=await eventually(currentShape,shape=>shape?.shape==='rectangle');
  const grip=await button(page,'Drag to resize selection').boundingBox();
  await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2);await page.mouse.down();
  await page.mouse.move(grip.x+grip.width/2+65,grip.y+grip.height/2,{steps:6});await page.mouse.up();
  const resized=await eventually(currentShape,shape=>shape?.points.some((value,i)=>i%3===0 && value>rectangle.points[i]+1));
  assert.deepEqual(resized.points.filter((_,i)=>i%3===1),rectangle.points.filter((_,i)=>i%3===1));
  assert.equal(resized.width,rectangle.width);
});

test('Text tags track their locations and color swatches and shape settings persist', async t => {
  const page=await workspace(t);
  await create(page,'New note');
  const body=page.getByLabel('Note body');
  await body.fill('intro\nKalman gain\nexamples');
  await body.evaluate(el=>el.setSelectionRange(6,17));
  await button(page,'Tag selected text').click();
  const tags=page.getByRole('dialog',{name:'Tags from text'});
  await tags.getByLabel('Add tag').fill('Filtering');
  await tags.getByLabel('Add tag').press('Enter');
  await button(tags,'Close').click();
  await body.fill('new intro\nKalman gain\nexamples');
  await button(page,'#Filtering').click();
  assert.equal(await body.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),'Kalman gain');
  await button(page,'Back').click();
  await page.getByRole('searchbox').fill('Filtering');
  await page.locator('.lc-doc[data-item-kind="note"]').waitFor();
  await page.getByRole('searchbox').clear();
  await button(page,'App settings').click();await button(page,'Shape recognition').click();
  assert.ok(await page.locator('#recognition-options input[type=range]').count() > 10);
  await page.getByLabel('Arrow minimum similarity',{exact:true}).fill('97');
  await button(page,'Close settings').click();
  await create(page,'New Canvas');
  await button(page,'Insert').click();await button(page,'Insert text').click();
  await page.getByLabel('Canvas text box').fill('State estimate');
  await page.locator('#lui-text-color').click();
  const picker=page.locator('#lui-color-picker');
  await picker.getByRole('button',{name:/^Saved color 2 /}).click();
  await picker.getByLabel('Hex color').fill('#447788');
  await picker.getByLabel('Save color to selected swatch').check();
  await picker.getByRole('button',{name:'Use color',exact:true}).click();
  await button(page,'Done editing text').click();
  const frame=await page.locator('.lui-selection-frame').boundingBox();
  await page.mouse.click(frame.x+frame.width/2,frame.y+frame.height/2,{button:'right'});
  await button(page,'Tag text').click();
  await tags.getByLabel('Add tag').fill('Estimation');await tags.getByLabel('Add tag').press('Enter');
  await button(tags,'Close').click();
  await page.locator('.lui-text-tag').getByText('#Estimation').waitFor();
  await button(page,'Back').click();await page.reload();
  await button(page,'App settings').click();await button(page,'Shape recognition').click();
  assert.ok(await page.locator('#recognition-options input[type=range]').count() > 10);
  assert.equal(await page.getByLabel('Arrow minimum similarity',{exact:true}).inputValue(),'97');
  await button(page,'Close settings').click();
  await page.locator('.lc-doc[data-item-kind="canvas"] .lc-doc-open').click();
  await page.locator('.lui-text-tag').getByText('#Estimation').waitFor();
  assert.equal(await page.locator('[data-ink-slot="1"]').getAttribute('aria-label'),'Color 2 · #447788');
});

test('Canvas layer order holds through selection, undo, redo and reopening', async t => {
  const page = await workspace(t);
  await create(page,'New Canvas');
  const insert = async name => {
    await button(page,'Insert').click();
    await button(page,'Insert shape').click();
    await button(page,name).click();
  };
  await insert('Rectangle');
  await insert('Oval');
  const order = () => page.evaluate(async () => (await lectureCanvasStorage.read()).ink[0][1].map(item=>item.shape).join(','));
  await eventually(order,result=>result==='rectangle,oval');
  const oval = await page.locator('.lui-selection-frame').boundingBox();
  await page.mouse.click(oval.x + oval.width/2,oval.y + oval.height/2,{button:'right'});
  await button(page,'Layer order').click();
  await button(page,'Send to back').click();
  await eventually(order,result=>result==='oval,rectangle');
  await button(page,'Undo').click();
  await eventually(order,result=>result==='rectangle,oval');
  await button(page,'Redo').click();
  await eventually(order,result=>result==='oval,rectangle');
  await button(page,'Back').click();
  await page.reload();
  assert.equal(await order(),'oval,rectangle');
});

test('Oval axes resize independently, the center moves, and triangle vertices reshape', async t => {
  const page = await workspace(t);
  await create(page,'New Canvas');
  const insert = async name => {
    await button(page,'Insert').click();
    await button(page,'Insert shape').click();
    await button(page,name).click();
  };
  const latest = () => page.evaluate(async () => (await lectureCanvasStorage.read())?.ink?.[0]?.[1]?.at(-1));
  function extents(stroke) {
    const x = stroke.points.filter((_,i)=>i%3===0);
    const y = stroke.points.filter((_,i)=>i%3===1);
    return { x:Math.min(...x), y:Math.min(...y), width:Math.max(...x)-Math.min(...x), height:Math.max(...y)-Math.min(...y) };
  }
  async function drag(name,dx,dy) {
    const target = button(page,name);
    const box = await target.boundingBox();
    assert(box, name);
    const x = box.x + box.width/2, y = box.y + box.height/2;
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x+dx,y+dy,{steps:8});
    await page.mouse.up();
  }
  await insert('Oval');
  const oval = await eventually(latest,item=>item?.shape==='oval');
  const initial = extents(oval);
  await drag('Adjust horizontal radius',42,0);
  const wide = extents(await eventually(latest,item=>item && extents(item).width>initial.width+10));
  assert(Math.abs(wide.height-initial.height)<.001);
  assert(Math.abs((wide.x+wide.width/2)-(initial.x+initial.width/2))<.001);
  await drag('Adjust vertical radius',0,35);
  const tall = extents(await eventually(latest,item=>item && extents(item).height>wide.height+10));
  assert(Math.abs(tall.width-wide.width)<.001);
  await drag('Move shape by its center',45,-24);
  const moved = extents(await eventually(latest,item=>item && extents(item).x>tall.x+10));
  assert(Math.abs(moved.width-tall.width)<.001 && Math.abs(moved.height-tall.height)<.001);
  await insert('Triangle');
  const triangle = await eventually(latest,item=>item?.shape==='triangle');
  await drag('Move vertex 1',30,-25);
  const edited = await eventually(latest,item=>item?.shape==='triangle' && item.points[0]>triangle.points[0]+10);
  assert.deepEqual(edited.points.slice(3,-3),triangle.points.slice(3,-3));
  assert.deepEqual(edited.points.slice(0,3),edited.points.slice(-3));
  await insert('Diamond');
  const diamond = await eventually(latest,item=>item?.shape==='diamond');
  await drag('Move vertex 2',24,12);
  const adjusted = await eventually(latest,item=>item?.shape==='diamond' && item.points[3]>diamond.points[3]+10);
  assert.deepEqual(adjusted.points.slice(0,3),diamond.points.slice(0,3));
  assert.deepEqual(adjusted.points.slice(6),diamond.points.slice(6));
});

test('Ctrl+B and the font toolbar bold only the selected Canvas words', async t => {
  const page = await workspace(t);
  await create(page,'New Canvas');
  await button(page,'Insert').click();
  await button(page,'Insert text').click();
  const text = page.getByRole('textbox',{name:'Canvas text box'});
  await text.fill('Linear Kalman filter');
  await text.press('Home');
  for (let i=0;i<7;i++) await text.press('ArrowRight');
  for (let i=0;i<6;i++) await text.press('Shift+ArrowRight');
  await text.press('Control+b');
  assert.equal(await text.locator('[data-text-bold="true"]').innerText(),'Kalman');
  await button(page,'Bold').click();
  assert.equal(await text.locator('[data-text-bold]').count(),0);
  await text.press('Control+b');
  await text.press('End');
  await text.press('Enter');
  await text.press('A');
  await button(page,'Done editing text').click();
  const saved = await eventually(() => page.evaluate(async () =>
    (await lectureCanvasStorage.read())?.ink?.[0]?.[1]?.[0]),Boolean);
  assert.equal(saved.text,'Linear Kalman filter\nA');
  assert.equal(saved.bold,false);
  assert.deepEqual(saved.boldRanges,[{start:7,end:13,bold:true}]);
  await button(page,'Back').click();
  await page.reload();
  await page.locator('.lc-doc[data-item-kind="canvas"] .lc-doc-open').click();
  const world = await page.locator('.lui-board-world').boundingBox();
  const x = world.x + (saved.points[0] + saved.points[3]) / 8192 * world.width;
  const y = world.y + (saved.points[1] + saved.points[4]) / 8192 * world.height;
  await page.locator('[data-tool="lasso"]').click();
  await page.mouse.click(x,y);
  await page.mouse.click(x,y);
  await text.waitFor();
  assert.equal(await text.locator('[data-text-bold="true"]').innerText(),'Kalman');
});


test('Board keeps the chosen layer order when selecting and reopening reference cards', async t => {
  const page = await workspace(t);
  await noteOnBoard(page);
  await button(page,'Add reference').click();
  await page.getByRole('dialog').getByRole('button').filter({hasText:'Source'}).click();
  const cards = page.locator('.lb-world .lb-node');
  const order = () => cards.evaluateAll(nodes => nodes
    .sort((a,b) => Number(a.style.zIndex)-Number(b.style.zIndex)).map(card => card.dataset.id));
  await cards.nth(1).waitFor();
  const [first,second] = await order();
  await button(page,'Layer order').click();
  await button(page,'Send to back').click();
  assert.deepEqual(await order(),[second,first]);
  assert.deepEqual(await cards.evaluateAll(nodes=>nodes.map(card=>card.dataset.id)),[first,second]);
  await cards.last().click();
  assert.deepEqual(await order(),[second,first]);
  // Restoring history remounts the Board and resolves its references asynchronously.
  await button(page,'Undo').click();
  await cards.nth(1).waitFor();
  assert.deepEqual(await order(),[first,second]);
  await button(page,'Redo').click();
  await cards.nth(1).waitFor();
  assert.deepEqual(await order(),[second,first]);
  await button(page,'Back to Library').click();
  await page.reload();
  await page.locator('.lc-doc[data-item-kind="map"] .lc-doc-open').click();
  await cards.nth(1).waitFor();
  assert.deepEqual(await order(),[second,first]);
});

test('Delete and Backspace remove selected Board references and support Undo', async t => {
  const page = await workspace(t);
  await noteOnBoard(page);
  const card = button(page,'Select Source');
  await card.waitFor();
  await page.keyboard.press('Delete');
  await card.waitFor({state:'hidden'});
  await button(page,'Undo').click();
  await card.click();
  await page.keyboard.press('Backspace');
  await card.waitFor({state:'hidden'});
});

test('Canvas editor preferences remember habits and use system paper and font defaults', async t => {
  const page = await workspace(t);
  await button(page,'App settings').click();
  await button(page,'Editor preferences').click();
  await page.getByLabel('Canvas paper ruling').selectOption('grid');
  await page.getByLabel('Default Canvas font').selectOption('georgia');
  await page.getByLabel('Selection border thickness').fill('3');
  await page.getByLabel('Selection border thickness').press('Tab');
  await page.getByLabel('Control border thickness').fill('2');
  await page.getByLabel('Control border thickness').press('Tab');
  await button(page,'Close settings').click();
  await create(page,'New Canvas');
  const paper = page.locator('.lui-board-world');
  assert.equal(await paper.getAttribute('data-paper'),'grid');
  await page.locator('[data-tool="pencil"]').click();
  await page.locator('[data-ink-slot="2"]').click();
  await button(page,'Pages, page 1 of 1').click();
  await button(page,'Continuous').click();
  await button(page,'Back').click();
  await page.reload();
  await create(page,'New Canvas');
  assert.equal(await paper.getAttribute('data-paper'),'grid');
  assert.equal(await page.locator('.lui-board-history').evaluate(element=>getComputedStyle(element).borderTopWidth),'2px');
  assert.equal(await page.locator('[data-tool="pencil"]').getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('[data-ink-slot="2"]').getAttribute('aria-pressed'),'true');
  await button(page,'Pages, page 1 of 1').click();
  assert.equal(await button(page,'Continuous').getAttribute('aria-pressed'),'true');
  await page.keyboard.press('Escape');
  await button(page,'Insert').click();
  await button(page,'Insert text').click();
  assert.equal(await page.getByRole('group',{name:'Text formatting'}).getByLabel('Font',{exact:true}).inputValue(),'georgia');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--selection-border')),'3px');
});

test('Android pen-device notifications activate and clear pen-only mode before a stroke', async t => {
  const page = await workspace(t);
  await page.addInitScript(() => Object.defineProperty(navigator,'userAgent',{get:()=> 'Mozilla/5.0 (Linux; Android 15; Tablet)'}));
  await page.reload();
  await create(page,'New Canvas');
  const mode=page.locator('#lui-pen-only');
  assert(await mode.isDisabled());
  await page.evaluate(()=>{
    const channel=new MessageChannel();
    window.testStylusPort=channel.port1;
    dispatchEvent(new MessageEvent('message',{data:'lecture-stylus',ports:[channel.port2]}));
    testStylusPort.postMessage('pen:connected');
  });
  await page.waitForFunction(()=>document.querySelector('#lui-pen-only').checked);
  assert(await mode.isEnabled());
  await page.evaluate(()=>testStylusPort.postMessage('pen:disconnected'));
  await page.waitForFunction(()=>document.querySelector('#lui-pen-only').disabled);
  assert.equal(await mode.isChecked(),false);
});

test('incremental brush keeps crossings, pressure and tapered ends without repainting the full path', async t => {
  const page = await workspace(t);
  const result = await page.evaluate(() => {
    const create = () => {
      const canvas = document.createElement('canvas');
      canvas.getContext('2d',{willReadFrequently:true});
      return canvas;
    };
    const painter = createInkPainter(create, color => color);
    const size = {width:300,height:200};
    function layer() {
      const canvas = create();
      canvas.width = 420;
      canvas.height = 300;
      const ctx = canvas.getContext('2d',{willReadFrequently:true});
      ctx.setTransform(1.6,0,0,1.6,-30,-12);
      return ctx;
    }
    const live = layer(), reference = layer();
    const stroke = {tool:'brush',width:12,taper:true,color:'#713ca8',points:[]};
    const paint = painter.liveBrush(stroke,live,size,false);
    let fills = 0, worst = 0;
    const fill = live.fill.bind(live);
    live.fill = () => { fills++; fill(); };
    for (let i=0;i<1200;i++) {
      stroke.points.push({x:.5+.48*Math.sin(i/41),y:.5+.36*Math.sin(i/18),pressure:.5+.46*Math.sin(i/24)});
      if (i<12 || i%6===5) paint();
      if (![0,3,10,35,203,605,1199].includes(i)) continue;
      reference.clearRect(0,0,size.width,size.height);
      painter.paintSegments(stroke,reference,size,false);
      const pixels = ctx => ctx.getImageData(0,0,420,300).data;
      const a = pixels(live), b = pixels(reference);
      let delta=0, total=0;
      for (let j=3;j<a.length;j+=4) { delta+=Math.abs(a[j]-b[j]); total+=b[j]; }
      worst = Math.max(worst,delta/total);
    }
    return {worst,fills};
  });
  assert.ok(result.worst < .003, JSON.stringify(result));
  assert.ok(result.fills < 5000, JSON.stringify(result));
});

test('autosave checkpoints only finished strokes without cutting a held pen path', async t => {
  const page = await workspace(t);
  await create(page,'New Canvas');
  await page.evaluate(()=>lectureCanvas.whenSaved());
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now()+2000));
  async function counts() {
    return page.evaluate(async ()=>{
      await lectureCanvas.whenSaved();
      const saved = await lectureCanvasStorage.read();
      return saved.ink[0][1].map(s=>s.points.length/3);
    });
  }
  await page.mouse.move(320,410);
  await page.mouse.down();
  await page.mouse.move(345,410);
  await page.mouse.up();
  await page.mouse.move(320,470);
  await page.mouse.down();
  await page.mouse.move(340,470);
  await page.clock.runFor(10);
  assert.deepEqual(await counts(),[2]);
  await page.mouse.move(360,470);
  await page.mouse.up();
  await page.clock.runFor(1100);
  assert.deepEqual(await counts(),[2,3]);
  await page.locator('[data-action="undo-ink"]').click();
  await page.clock.runFor(1100);
  assert.deepEqual(await counts(),[2]);
});

test('incremental snapshots keep immutable revisions, reorders, images and block boundaries', async t => {
  const page = await workspace(t);
  const checked = await page.evaluate(async ()=>{
    await lectureCanvas.ready;
    const {runSize,capture}=lectureSnapshotBlocks;
    const records=Array.from({length:runSize*3+1},(_,i)=>({tool:'pen',points:[i,1,120],timeSamples:[0],timeOrigin:i}));
    const media=[['photo','data:image/png;base64,'+'x'.repeat(300000)]];
    const state={notebooks:[{name:'First'}],ink:[['a',records],['b',[]]],drawing:{pen:true}};
    const expected=JSON.stringify(state);
    const original=capture(state,media,3);
    state.notebooks[0].name='Second';
    const data=await original();
    if(data.widgetJson()!==expected) return 'Metadata race';
    await lectureCanvasStorage.write(data.local);
    const read = await lectureCanvasStorage.read();
    if(read.notebooks[0].name!=='First'||read.media[0][1]!==media[0][1]) return 'First save';
    const next=records.slice();
    [next[2],next[3]]=[next[3],next[2]];
    next[runSize+1]={...next[runSize+1],points:[3,4,5]};
    next.pop();
    state.ink[0][1]=next;
    const changed=await capture(state,[['photo','changed']],3)();
    await lectureCanvasStorage.write(changed.local);
    const saved=await lectureCanvasStorage.read();
    if(saved.media[0][1]!=='changed') return 'Stale image';
    delete saved.media;
    if(JSON.stringify(saved)!==JSON.stringify(state)) return 'Stale stroke';
    await lectureCanvasStorage.write((await capture(state,[],3)()).local);
    return JSON.stringify(await lectureCanvasStorage.read())===JSON.stringify(state);
  });
  assert.equal(checked,true);
});

test('Canvas imports clipboard text as editable text and prefers copied images over browser URLs',async t=>{
  const page=await workspace(t);
  await create(page,'New Canvas');
  await page.context().grantPermissions(['clipboard-read','clipboard-write']);
  await page.evaluate(()=>navigator.clipboard.writeText('Atlas ไทย 中文'));
  await page.keyboard.press('Control+v');
  await page.getByText('Text pasted',{exact:true}).waitFor();
  await page.keyboard.press('Control+c');
  await page.getByText('1 copied',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'Atlas ไทย 中文');
  await page.evaluate(async()=>{
    const image=document.createElement('canvas');
    image.width=80;image.height=40;
    image.getContext('2d').fillRect(0,0,80,40);
    const data=new DataTransfer();
    data.setData('text/plain','https://example.org/photo.png');
    data.items.add(new File([await new Promise(resolve=>image.toBlob(resolve))],'photo.png',{type:'image/png'}));
    document.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,cancelable:true}));
  });
  await page.getByText('Image placed',{exact:true}).waitFor();
  await button(page,'Back').click();
  const items=await page.evaluate(async()=>(await lectureCanvasStorage.read()).ink[0][1]);
  assert.deepEqual(items.map(item=>item.object),['text','image']);
  assert.equal(items[0].textBox,true);
  assert.equal(items[0].text,'Atlas ไทย 中文');
  assert.ok(items[1].asset);
});

test('Brush accepts tenths and rectangle corner resize pins the opposite corner, then snaps while dragging',async t=>{
  const page=await workspace(t);
  await create(page,'New Canvas');
  const brush=page.locator('[data-tool="brush"]');
  await brush.click();await brush.click();
  await page.locator('#lui-tool-width').fill('0.1');
  await page.mouse.click(800,600);
  await page.mouse.move(300,350);await page.mouse.down();await page.mouse.move(400,400,{steps:5});await page.mouse.up();
  await button(page,'Insert').click();await button(page,'Insert shape').click();await button(page,'Rectangle').click();
  const corner=async i=>button(page,'Resize corner '+i).boundingBox();
  const fixed=await corner(3);
  const box=await corner(1);
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();
  await page.mouse.move(box.x+box.width/2-40,box.y+box.height/2-30,{steps:5});await page.mouse.up();
  assert.ok(Math.abs((await corner(3)).x-fixed.x)<1);
  assert.ok(Math.abs((await corner(1)).x-box.x+40)<1);
  const frame=await page.locator('.lui-selection-frame:visible').boundingBox();
  const world=await page.locator('.lui-board-world:visible').boundingBox();
  const x=frame.x+frame.width/2, y=frame.y+frame.height/2;
  await page.mouse.move(x,y);await page.mouse.down();
  await page.mouse.move(world.x+world.width/2+3,y+70,{steps:5});
  await page.locator('.guide-x:visible').waitFor();
  await page.mouse.up();
  assert.equal(await page.locator('.lui-snap-guide:visible').count(),0);
  const moved=await page.locator('.lui-selection-frame:visible').boundingBox();
  assert.ok(Math.abs(moved.x+moved.width/2-world.x-world.width/2)<1);
  await button(page,'Back').click();
  const entries=await page.evaluate(async()=>(await lectureCanvasStorage.read()).ink[0][1]);
  assert.equal(entries[0].width,.1);
});

test('Drawn triangle and rectangle infer orientation about a fixed center and can return to zero', async t=>{
  const page=await workspace(t);
  const angles=await page.evaluate(()=>{
    const turn=Math.PI/6;
    const rotate=([x,y])=>({x:100+x*Math.cos(turn)-y*Math.sin(turn),y:150+x*Math.sin(turn)+y*Math.cos(turn)});
    return [['triangle',[[0,-40],[30,20],[-30,20],[0,-40]]],['rectangle',[[-40,-20],[40,-20],[40,20],[-40,20],[-40,-20]]]]
      .map(([shape,base])=>{
        const frame=lectureShapes.geometry({shape},base.map(rotate));
        const restored=base.map(rotate).map(point=>lectureShapes.project(frame,point));
        return [Math.round(frame.angle*180/Math.PI),Math.round(frame.center.x),Math.round(frame.center.y),
          restored.every((point,i)=>Math.abs(point.x-base[i][0])<.001 && Math.abs(point.y-base[i][1])<.001)];
      });
  });
  assert.deepEqual(angles,[[30,100,150,true],[30,100,150,true]]);
});

test('Shape snapping tracks nearby object edges and centers with independent zoom tolerances', async t=>{
  const page=await workspace(t);
  const result=await page.evaluate(()=>{
    const align=lectureShapes.alignment({left:30,right:70,top:15,bottom:45},
      [{left:150,right:210,top:120,bottom:180}],{width:600,height:400});
    const shift={x:77,y:122};
    const match=align(shift,{x:4,y:3});
    const outside=align({x:77,y:122},{x:1,y:1});
    return {shift,match,outside};
  });
  assert.deepEqual(result,{shift:{x:80,y:120},match:{x:150,y:150},outside:{}});
});

test('Clipboard PNG from a separate browser page pastes via Canvas menu and copies back as an image',async t=>{
  const page=await workspace(t);
  await page.context().grantPermissions(['clipboard-read','clipboard-write']);
  await create(page,'New Canvas');
  const browserPage=await page.context().newPage();
  await browserPage.goto(new URL('/canvas.css',page.url()).href);
  await browserPage.bringToFront();
  await browserPage.evaluate(async()=>{
    const image=document.createElement('canvas');
    image.width=72;image.height=48;
    const ctx=image.getContext('2d');
    ctx.fillStyle='red';ctx.fillRect(0,0,72,48);
    const png=await new Promise(resolve=>image.toBlob(resolve));
    await navigator.clipboard.write([new ClipboardItem({'image/png':png})]);
  });
  await page.bringToFront();
  await page.locator('[data-tool="lasso"]').click();
  await page.mouse.click(470,390,{button:'right'});
  await page.locator('[data-action="context-paste"]').click();
  await page.getByText('Image placed',{exact:true}).waitFor();
  await page.keyboard.press('Control+c');
  await page.getByText('1 copied',{exact:true}).waitFor();
  await browserPage.bringToFront();
  const pixel=await browserPage.evaluate(async()=>{
    const [entry]=await navigator.clipboard.read();
    const image=await createImageBitmap(await entry.getType('image/png'));
    const ctx=document.createElement('canvas').getContext('2d');
    ctx.drawImage(image,0,0);
    return [...ctx.getImageData(image.width/2,image.height/2,1,1).data];
  });
  assert.ok(pixel[0]>240 && pixel[1]<15 && pixel[2]<15 && pixel[3]===255);
});

test('Recognized slanted rectangle displays its drawn angle and Rotate resets it to horizontal',async t=>{
  const page=await workspace(t);
  await create(page,'New Canvas');
  const theta=Math.PI/6;
  const points=[[-120,-55],[120,-55],[120,55],[-120,55],[-120,-55]].map(([x,y])=>
    [480+x*Math.cos(theta)-y*Math.sin(theta),390+x*Math.sin(theta)+y*Math.cos(theta)]);
  await page.mouse.move(...points[0]);await page.mouse.down();
  for(const [x,y] of points.slice(1)) await page.mouse.move(x,y,{steps:12});
  await page.mouse.up();
  await page.locator('[data-tool="lasso"]').click();
  await page.mouse.click(...points[0],{button:'right'});
  await page.locator('[data-action="context-recognize"]').click();
  await button(page,'Resize corner 1').waitFor();
  await page.mouse.click(480,390,{button:'right'});
  await page.locator('[data-action="context-rotate"]').click();
  const angle=page.locator('#lui-transform-angle');
  assert.ok(Math.abs(Number(await angle.inputValue())-30)<2);
  await angle.fill('0');
  await page.locator('[data-action="context-transform-apply"]').click();
  const corners=await Promise.all([1,2,3,4].map(i=>button(page,'Resize corner '+i).boundingBox()));
  const top=corners.sort((a,b)=>a.y-b.y).slice(0,2);
  assert.ok(Math.abs(top[0].y-top[1].y)<1);
  assert.ok(Math.abs(corners.reduce((sum,c)=>sum+(c.x+c.width/2)/4,0)-480)<2);
});

test('Animated GIFs play only in the visible active editor, with static Canvas references on Board',async t=>{
  const page=await workspace(t);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const file={name:'motion.gif',mimeType:'image/gif',buffer:require('./jitter/gif-fixture.cjs').gif()};
  const playing=async scope=>{
    const img=page.locator(scope+' .atlas-gif[src]');
    await img.waitFor();
    await page.waitForFunction(selector=>document.querySelector(selector)?.naturalWidth===160,scope+' .atlas-gif[src]');
    const shots=new Set();
    for(let i=0;i<8 && shots.size<2;i++){
      shots.add((await img.screenshot()).toString('base64'));
      await delay(63);
    }
    assert.equal(shots.size,2,'GIF must display different frames');
  };
  const canvas='.lui-motion-layers',board='.lb-world';
  await create(page,'New Canvas');
  await button(page,'Insert').click();await button(page,'Insert image').click();
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),button(page,'From device').click()]);
  await picker.setFiles(file);
  await playing(canvas);
  const host=page.locator(canvas+' > div');
  await host.evaluate(el=>el.style.translate='9000px 0');
  await page.locator('.atlas-gif[src]').waitFor({state:'detached'});
  await host.evaluate(el=>el.style.translate='');
  await playing(canvas);
  await button(page,'Add page').click();
  await page.locator('.atlas-gif[src]').waitFor({state:'detached'});
  await button(page,'Back').click();await page.reload();
  await create(page,'New Board');
  await button(page,'Add reference').click();
  await page.locator('.lb-choices button').filter({hasText:/Untitled canvas/i}).click();
  await page.locator('.lb-ref-page img').waitFor();
  assert.equal(await page.locator('.atlas-gif[src]').count(),0);
  await button(page,'Add reference').click();
  await page.locator('.lb-gif-upload input').setInputFiles(file);
  await playing(board);
  const card=button(page,'Select motion.gif');
  const transform=await card.evaluate(el=>el.style.transform);
  await card.evaluate(el=>el.style.transform='translate(9000px,9000px)');
  await page.locator('.atlas-gif[src]').waitFor({state:'detached'});
  await card.evaluate((el,value)=>el.style.transform=value,transform);
  await playing(board);
  await page.locator('.lb-paged-card').click();
  await button(page,'Open').click();
  await playing(canvas);
  assert.equal(await page.locator(board+' .atlas-gif[src]').count(),0);
  await button(page,'Back').click();await playing(board);
  await button(page,'Back to Library').click();
  await page.locator('.atlas-gif[src]').waitFor({state:'detached'});
  await page.reload();await page.locator('[data-item-kind="map"] .lc-doc-open').click();await playing(board);
  const bytes=await page.evaluate(async()=>{
    const {data,gifs}=await lectureBoard.exportBundle(lectureBoard.location());
    const ref=data.nodes.find(n=>n.kind==='canvas');
    const {media}=await lectureCanvas.exportBundle({id:ref.ref});
    return [gifs[0][1],media[0][1]];
  });
  assert.deepEqual(bytes,Array(2).fill('data:image/gif;base64,'+file.buffer.toString('base64')));
  assert.deepEqual(errors,[]);
});
