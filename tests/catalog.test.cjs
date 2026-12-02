const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { createPreviewServer } = require('../preview.cjs');

async function workspace(t, viewport, initialPath = '/') {
  const server = createPreviewServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const browser = await chromium.launch({ channel: process.env.LECTURE_BROWSER_CHANNEL });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto('http://127.0.0.1:' + server.address().port + initialPath);
  return page;
}

function button(page, name) {
  return page.getByRole('button', { name, exact: true });
}

function card(page, title) {
  return page.getByRole('button').filter({ has: page.getByText(title, { exact: true }) });
}

async function visit(page, scope) {
  if (await page.locator('main[data-screen="mini"]').isVisible()) await button(page, 'Back').click();
  await button(page, 'Lecture Atlas home').click();
  if (scope === 'Library') await button(page, 'Library').click();
  else {
    // Type-specific catalogs remain available to existing programmatic callers.
    const route = scope === 'Board' ? 'map' : scope.toLowerCase();
    await page.evaluate(id => window.lectureLaunch(id), route);
  }
  await page.getByRole('heading', { name: scope, exact: true }).waitFor();
  await page.getByRole('searchbox').waitFor();
}

async function createDocument(page, scope, title, tag) {
  await button(page, scope === 'Note' ? 'New note' : 'New HTML').click();
  await page.getByLabel('Document title').fill(title);
  if (tag) {
    await page.getByLabel('Document menu').click();
    await page.getByRole('button', { name: 'Configuration', exact: true }).click();
    await page.getByLabel('Add tag').fill(tag);
    await page.getByLabel('Add tag').press('Enter');
    await page.getByRole('button', { name: 'Done', exact: true }).click();
  }
  await button(page, 'Back').click();
  await card(page, title).waitFor();
}

async function dragCard(source, destination) {
  // Align the destination before pressing, as a gallery row can be taller than the visible space.
  await destination.evaluate(element => element.scrollIntoView({block: 'nearest'}));
  await source.dragTo(destination);
}

test('Library starts visible gallery previews on distinct display frames', async t => {
  const page = await workspace(t,{width:1360,height:900});
  for (const title of ['First','Second','Third']) {
    await button(page,'New').click();
    await button(page,'New note').click();
    await page.getByLabel('Document title').fill(title);
    await page.getByLabel('Note body').fill(title + ' preview');
    await button(page,'Back').click();
    await card(page,title).waitFor();
  }
  await page.waitForFunction(() => document.querySelectorAll('.lc-note-excerpt').length === 3);
  await page.evaluate(() => {
    const element=lecturePreviews.element;
    window.previewFrames=[];
    lecturePreviews.element=function(...args) {
      previewFrames.push(document.timeline.currentTime);
      return element.apply(this,args);
    };
    const save=new Promise(resolve=>{window.acknowledgeEditorSave=resolve;});
    return lectureCatalog.render({previewsAfter:save});
  });
  await card(page,'Third').waitFor();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await page.evaluate(()=>previewFrames.length),0);
  await page.evaluate(()=>acknowledgeEditorSave());
  await page.waitForFunction(() => previewFrames.length === 3);
  assert.equal(await page.evaluate(() => new Set(previewFrames).size),3);
});

async function expectChipAt(page, point) {
  await page.waitForFunction(({ x, y }) => {
    const rect = document.querySelector('.lf-drag-chip')?.getBoundingClientRect();
    return rect && Math.abs(rect.left + rect.width / 2 - x) <= 1 && Math.abs(rect.top + rect.height / 2 - y) <= 1;
  }, point);
}

async function moveDocument(page, title, folder) {
  const destination = folder === 'Library /' ? page.locator('.lc-path button').first() : card(page, folder);
  await dragCard(card(page, title), destination);
  await card(page, title).waitFor({ state: 'hidden' });
}

async function createFolder(page, scope, folder) {
  await visit(page, scope);
  await button(page, 'New folder').click();
  const dialog = page.getByRole('dialog', { name: 'New folder' });
  await dialog.getByLabel('Folder name').fill(folder);
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByRole('heading', { name: scope, exact: true }).waitFor();
  await card(page, folder).click();
}

test('Library is Home and New and Upload work in the current group', async t => {
  const page = await workspace(t, { width: 390, height: 800 });
  const click = name => button(page, name).click();
  await page.getByRole('heading', { name: 'Library', exact: true }).waitFor();
  assert.equal(await page.locator('[data-screen="home"]').count(), 0);
  assert.equal(await page.evaluate(() => lectureNavigateBack()), false);
  await click('New');
  const menu = page.locator('#lc-new-menu');
  assert.equal(await menu.getByRole('button', { name: 'New notebook' }).count(), 0);
  await menu.getByRole('group', {name:'Organize', exact:true}).locator('[data-choice="folder"] .lc-folder-icon').waitFor();
  await menu.getByRole('group', {name:'Visual workspace', exact:true}).getByRole('button', {name:'New Board'}).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await button(page, 'New').getAttribute('aria-expanded'), 'false');
  await click('New');
  await click('New folder');
  await page.getByLabel('Folder name').fill('Lab');
  await click('Create');
  await card(page, 'Lab').click();
  await page.getByRole('heading', { name: 'Lab', exact: true }).waitFor();
  await click('New');
  await button(page, 'New folder').waitFor();
  await click('New note');
  await page.getByLabel('Document title').fill('Written here');
  await page.getByLabel('Note body').fill('A preview of real lecture notes');
  await click('Back');
  const noteTile = card(page, 'Written here');
  await noteTile.getByText('A preview of real lecture notes').waitFor();
  const created = await noteTile.locator('time').getAttribute('datetime');
  assert.ok(Math.abs(Date.now() - Date.parse(created)) < 60000);
  const square = await noteTile.locator('.lc-tile-preview').boundingBox();
  assert.ok(Math.abs(square.width - square.height) < 1.1);
  await noteTile.click();
  await page.getByLabel('Note body').fill('A revised preview after editing');
  await click('Back');
  await noteTile.getByText('A revised preview after editing').waitFor();
  assert.equal(await noteTile.locator('time').getAttribute('datetime'), created);

  async function upload(choice, file) {
    await click('Upload');
    const picker = page.waitForEvent('filechooser');
    await click(choice);
    await (await picker).setFiles(file);
  }
  const files = [
    ['HTML file', 'Filter.htm', 'text/html', '<h1>Transfer function</h1>', 'HTML source'],
    ['Text file (.txt)', 'Notes.txt', 'text/plain', 'ตัวอย่าง lecture', 'Note body']
  ];
  for (const [choice, name, mimeType, source, field] of files) {
    await upload(choice, { name, mimeType, buffer: Buffer.from(source) });
    assert.equal(await page.getByLabel(field).inputValue(), source);
    await click('Back');
    await card(page, name.split('.')[0]).waitFor();
  }
  await upload('PDF document', path.join(__dirname, 'fixtures', 'two-pages.pdf'));
  await page.getByText('Page 1 of 2', { exact: true }).waitFor();
  await click('Back');
  await card(page, 'two-pages').waitFor();
  await page.reload();
  await card(page, 'Lab').click();
  for (const name of ['Written here', 'Filter', 'Notes', 'two-pages']) await card(page, name).locator('time').waitFor();
  assert.equal(await card(page, 'Written here').locator('time').getAttribute('datetime'), created);
  await card(page, 'two-pages').scrollIntoViewIfNeeded();
  await card(page, 'two-pages').locator('img.lc-thumbnail').waitFor();
  await card(page, 'Filter').scrollIntoViewIfNeeded();
  await card(page, 'Filter').frameLocator('iframe').getByText('Transfer function').waitFor();
  await click('Back to Library');
  await card(page, 'Lab').click();
  await page.keyboard.press('Alt+ArrowLeft');
  await page.getByRole('heading', { name: 'Library', exact: true }).waitFor();
});

test('New folder waits for a name, handles cancellation and duplicates, and reveals the card in its parent', async t => {
  const page = await workspace(t, { width: 390, height: 800 });
  const click = name => button(page, name).click();
  const dialog = page.getByRole('dialog', { name: 'New folder' });
  const field = dialog.getByRole('textbox', { name: 'Folder name' });
  const create = dialog.getByRole('button', { name: 'Create', exact: true });
  const openDialog = async () => { await click('New'); await click('New folder'); };
  const folderCount = () => page.evaluate(async () => (await lectureGroups.read()).groups.length);

  await openDialog();
  assert.deepEqual(await field.evaluate(el => [el.value, document.activeElement === el, el.selectionStart, el.selectionEnd]),
    ['Untitled folder', true, 0, 'Untitled folder'.length]);
  await field.fill('   ');
  assert(await create.isDisabled());
  await field.fill('Cancelled');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await folderCount(), 0);
  await openDialog();
  await page.keyboard.press('Escape');
  assert.equal(await folderCount(), 0);

  const search = page.getByRole('searchbox');
  await search.fill('a different folder');
  await openDialog();
  await field.press('Enter');
  const untitled = card(page, 'Untitled folder');
  await untitled.waitFor();
  assert.equal(await search.inputValue(), '');
  assert.equal(await page.evaluate(() => lectureCatalog.folderId), null);
  await openDialog();
  assert.equal(await field.inputValue(), 'Untitled folder 2');
  await field.fill('untitled folder');
  await create.click();
  await dialog.getByRole('alert').filter({ hasText: /already exists/ }).waitFor();
  assert.equal(await folderCount(), 1);
  await field.fill('บทเรียน');
  await field.press('Enter');
  await card(page, 'บทเรียน').waitFor();
  await page.reload();
  await card(page, 'บทเรียน').waitFor();
  await untitled.waitFor();
});

test('only the top panel receives input and an outside click dismisses just that layer', async t => {
  const page = await workspace(t, { width: 1200, height: 800 });
  const settings = page.locator('#app-settings'), color = page.locator('#lui-color-picker');
  const newButton = button(page, 'New'), upload = button(page, 'Upload');
  const point = async control => {
    const r = await control.boundingBox();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  };
  const uploadPos = await point(upload), newPos = await point(newButton);
  await page.addStyleTag({content: '.lc-workspace { min-height: 200vh; }'});
  await button(page, 'App settings').click();
  await page.mouse.move(newPos.x, newPos.y); await page.mouse.wheel(0, 400);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.evaluate(() => scrollY), 0);
  const parentPos = await point(settings.getByRole('button', { name: 'Appearance', exact: true }));
  await settings.getByRole('button', {name:'Custom'}).click();
  await color.getByLabel('Hex color').fill('#FF0000');
  await page.mouse.click(parentPos.x, parentPos.y);
  await color.waitFor({state:'hidden'});
  assert(await settings.isVisible());
  assert.equal(await page.locator('.settings-custom-accent').getAttribute('aria-pressed'), 'false');
  const rect = await settings.boundingBox();
  await page.mouse.move(rect.x + 6, rect.y + 10);
  await page.mouse.down(); await page.mouse.move(newPos.x, newPos.y, {steps:6}); await page.mouse.up();
  assert(await settings.isVisible());
  await page.mouse.click(newPos.x, newPos.y);
  await settings.waitFor({state:'hidden'});
  assert.equal(await newButton.getAttribute('aria-expanded'), 'false');
  assert(await button(page,'App settings').evaluate(n => document.activeElement === n));

  await newButton.click();
  await page.keyboard.press('Shift+Tab');
  assert(await page.locator('#lc-new-menu').evaluate(n => n.contains(document.activeElement)));
  await page.mouse.click(uploadPos.x, uploadPos.y);
  assert.equal(await newButton.getAttribute('aria-expanded'), 'false');
  assert.equal(await upload.getAttribute('aria-expanded'), 'false');
  await upload.click();
  assert(await page.evaluate(() => lectureNavigateBack()));
  assert.equal(await upload.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.locator('#lecture-app-ui [inert]').count(), 0);
});

test('an editor menu shields the interactive HTML beneath it', async t => {
  const page = await workspace(t, { width: 1100, height: 760 });
  await button(page, 'New').click(); await button(page, 'New HTML').click();
  await page.getByLabel('HTML source').fill('<button style="margin-top:180px" onclick="this.textContent=1">0</button>');
  const embedded = page.frameLocator('.lm-preview').getByRole('button');
  await embedded.waitFor();
  const box = await embedded.boundingBox();
  const menu = page.getByLabel('Document menu');
  await menu.click();
  await page.mouse.click(box.x + 5, box.y + 5);
  await page.locator('.le-more[open]').waitFor({state:'hidden'});
  assert.equal(await embedded.textContent(), '0');
  await embedded.click();
  assert.equal(await embedded.textContent(), '1');
});

test('Canvas panels block touches, ink and zoom while allowing edits inside the top panel', async t => {
  const page = await workspace(t, { width: 1000, height: 740 });
  await button(page,'New').click(); await button(page,'New Canvas').click();
  const action = name => page.locator('[data-action="' + name + '"]').first();
  const pen = page.locator('[data-tool="pen"]');
  await pen.click();
  const tool = page.locator('#lui-tool-properties');
  await tool.waitFor();
  const undo = action('undo-ink');
  const ink = page.locator('.lui-ink');
  const bounds = await ink.boundingBox();
  const x = Math.round(bounds.x + bounds.width * .7), y = Math.round(bounds.y + bounds.height * .7);
  await page.mouse.move(x,y); await page.keyboard.down('Control'); await page.mouse.wheel(0, -100); await page.keyboard.up('Control');
  await page.mouse.down(); await page.mouse.move(x - 60, y - 30, {steps:6}); await page.mouse.up();
  assert(await tool.isVisible());
  assert(await undo.isDisabled());
  assert.equal(await action('zoom-reset').textContent(), '100%');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', {enabled:true});
  async function tap() {
    await cdp.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[{x,y}]});
    await cdp.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
  }
  await tap(); await tool.waitFor({ state:'hidden' }); assert(await undo.isDisabled());
  await action('insert-menu').click();
  await action('board-insert-text').click();
  const text = page.getByRole('textbox', {name:'Canvas text box'});
  await text.fill('Lecture');
  await button(page,'Bold').click();
  assert.equal(await button(page,'Bold').getAttribute('aria-pressed'), 'true');
  await tap();
  await text.waitFor({state:'hidden'});
  assert(await undo.isEnabled());
  await undo.click();
  assert(await undo.isDisabled());
});

test('the sidebar offers Library, Trash and app settings on narrow and wide screens', async t => {
  const page = await workspace(t, { width: 390, height: 740 });
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 740 });
    const nav = page.getByRole('navigation', { name: 'Workspace' });
    assert.equal(await nav.getByRole('button').count(), 3);
    await nav.getByRole('button', { name: 'Trash' }).waitFor();
    await nav.getByRole('button', { name: 'App settings' }).waitFor();
    assert.equal(await nav.getByRole('button', { name: 'Library' }).getAttribute('aria-current'), 'page');
    await button(page, 'New').waitFor();
    await button(page, 'Upload').waitFor();
    const loose = page.getByRole('heading', { name: 'Unfiled', exact: true });
    const groups = page.getByRole('heading', { name: 'Folders', exact: true });
    await loose.waitFor();
    await groups.waitFor();
    assert((await loose.boundingBox()).y < (await groups.boundingBox()).y);
    assert.equal(await page.getByRole('searchbox').count(), 1);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
});

test('appearance follows the system, persists overrides and updates an open Canvas', async t => {
  const page = await workspace(t, { width: 390, height: 740 });
  await page.emulateMedia({ colorScheme: 'light' });
  const openSettings = button(page, 'App settings');
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  const scheme = () => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
  const background = target => target.evaluate(n => getComputedStyle(n).backgroundColor);
  await openSettings.click();
  assert(await dialog.getByRole('radio', { name: 'System' }).isChecked());
  assert(await dialog.getByRole('radio', { name: 'Violet' }).isChecked());
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForFunction(() => getComputedStyle(document.documentElement).colorScheme === 'dark');
  await dialog.getByText('Light', { exact: true }).click();
  await dialog.getByText('Teal', { exact: true }).click();
  assert.equal(await scheme(), 'light');
  assert.equal(await background(page.locator('#lecture-app-ui')), 'rgb(252, 251, 248)');
  await page.keyboard.press('Escape');
  assert(await openSettings.evaluate(b => b === document.activeElement));
  assert.equal(await button(page, 'Library').evaluate(b => getComputedStyle(b).color), 'rgb(23, 105, 87)');
  await page.reload();
  await openSettings.click();
  assert(await dialog.getByRole('radio', { name: 'Light' }).isChecked());
  assert(await dialog.getByRole('radio', { name: 'Teal' }).isChecked());
  await button(page, 'Close settings').click();

  await button(page, 'New').click();
  await button(page, 'New Canvas').click();
  const paper = page.locator('.lui-board-world');
  await paper.waitFor();
  assert.equal(await background(paper), 'rgb(255, 255, 255)');
  const ink = page.locator('[data-ink-slot="0"]');
  const inkColor = () => ink.evaluate(n => n.style.getPropertyValue('--swatch'));
  const lightInk = await inkColor();
  const other = await page.context().newPage();
  await other.goto(page.url());
  await button(other, 'App settings').click();
  await other.getByRole('dialog').getByText('Dark', { exact: true }).click();
  await page.waitForFunction(() => document.documentElement.dataset.scheme === 'dark');
  assert.equal(await background(paper), 'rgb(39, 38, 50)');
  assert.notEqual(await inkColor(), lightInk);
  await page.locator('[data-action="board-menu"]').click();
  await page.locator('[data-action="board-config"]').click();
  const config = page.getByRole('dialog', { name: 'Canvas configuration' });
  await config.getByRole('button', { name: 'Cream', exact: true }).click();
  await config.getByRole('button', { name: 'Apply', exact: true }).click();
  await other.getByRole('dialog').getByText('Light', { exact: true }).click();
  await page.waitForFunction(() => document.documentElement.dataset.scheme === 'light');
  assert.equal(await background(paper), 'rgb(248, 240, 223)');
});

test('custom accent accepts a picked or typed color and preserves the last confirmed choice', async t => {
  const page = await workspace(t, { width: 390, height: 740 });
  await page.emulateMedia({ colorScheme: 'light' });
  await button(page, 'App settings').click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  const custom = settings.getByRole('button', { name: 'Custom', exact: true });
  const picker = page.getByRole('dialog', { name: 'Custom accent color' });
  const hex = picker.getByLabel('Hex color');
  const confirm = picker.getByRole('button', { name: 'Use color' });
  await custom.click();
  assert.equal(await hex.inputValue(), '#5635B2');
  await hex.fill('xyz');
  assert(await confirm.isDisabled());
  await page.keyboard.press('Escape');
  assert(await settings.getByRole('radio', { name: 'Violet' }).isChecked());
  assert.equal(await custom.getAttribute('aria-pressed'), 'false');
  await custom.click();
  await picker.getByLabel('Hue', { exact: true }).press('Home');
  await picker.locator('.lui-color-spectrum').click({ position: { x: 50, y: 70 } });
  const picked = await hex.inputValue();
  await confirm.click();
  assert.equal(await custom.getAttribute('aria-pressed'), 'true');
  await custom.click();
  assert.equal(await hex.inputValue(), picked);
  await hex.fill('125743');
  await confirm.click();
  assert.equal(await button(page, 'Library').evaluate(n => getComputedStyle(n).color), 'rgb(18, 87, 67)');
  await settings.getByText('Blue', { exact: true }).click();
  await page.reload();
  await button(page, 'App settings').click();
  await custom.click();
  assert.equal(await hex.inputValue(), '#125743');
  await hex.fill('#ffffff');
  await confirm.click();
  const brand = () => button(page, 'Library').evaluate(n => getComputedStyle(n).color);
  assert.notEqual(await brand(), 'rgb(255, 255, 255)');
  await settings.getByText('Dark', { exact: true }).click();
  assert.equal(await brand(), 'rgb(255, 255, 255)');
  await custom.click();
  await hex.fill('#000000');
  await confirm.click();
  assert.notEqual(await brand(), 'rgb(0, 0, 0)');
  await custom.click();
  await hex.fill('#abcdef');
  await picker.getByRole('button', { name: 'Cancel' }).click();
  await page.reload();
  await button(page, 'App settings').click();
  assert.equal(await custom.getAttribute('aria-pressed'), 'true');
  await custom.click();
  assert.equal(await hex.inputValue(), '#000000');
});

test('Canvas saves ink before preview encoding and recovers the latest gallery copy after reload', async t => {
  const page = await workspace(t, { width: 1000, height: 720 });
  await button(page, 'New').click();
  await button(page, 'New Canvas').click();
  await page.locator('.lui-ink').waitFor();
  await page.evaluate(() => {
    window.heldPreviews = [];
    const encode = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      window.heldPreviews.push(() => encode.apply(this, args));
    };
  });
  for (const [i, y] of [350, 500].entries()) {
    if (i) await page.locator('.lc-doc-open').click();
    await page.mouse.move(250, y);
    await page.mouse.down();
    await page.mouse.move(750, y, {steps: 8});
    await page.mouse.up();
    await page.locator('[data-action="leave-board"]').click();
    await page.getByRole('heading', {name:'Library', exact:true}).waitFor();
    await page.waitForFunction(n => window.heldPreviews.length === n, i + 1);
    assert.equal(await page.evaluate(async () => (await window.lectureCanvasStorage.read()).ink[0][1].length), i + 1);
  }
  // Lose both unfinished encodes. The persisted revision must recreate both strokes on demand.
  await page.reload();
  const preview = page.locator('.lc-doc-open img.lc-thumbnail');
  await preview.waitFor();
  const rows = await preview.evaluate(async img => {
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 1000; canvas.height = 720;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, 1000, 720);
    const pixels = ctx.getImageData(499, 0, 1, 720).data;
    return [350,500].map(y => [-2,-1,0,1,2].some(dy =>
      Math.abs(pixels[4 * (y + dy)] - pixels[0]) > 60));
  });
  assert.deepEqual(rows, [true, true]);
  await page.reload();
  await page.locator('.lc-doc-open img.lc-thumbnail').waitFor();
  const encodedAgain = await page.evaluate(async () => {
    let calls = 0;
    const encode = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (...args) { calls++; return encode.apply(this, args); };
    await window.lectureCanvas.catalog()[0].preview();
    return calls;
  });
  assert.equal(encodedAgain, 0);
});

test('legacy ink and Board references render at gallery and enlarged sizes', async t => {
  const page = await workspace(t, { width: 1100, height: 760 }, '/group-store.js');
  await page.evaluate(() => {
    const tiny = document.createElement('canvas');
    tiny.width = 16; tiny.height = 9;
    localStorage.setItem('lecture-board-library-v1', JSON.stringify({
      notebooks: [{ id: 'old', name: 'Lectures', selected: 1, groups: [{ boards: [1] }],
        details: { 1: { name: 'Wave', paperColor: '#ffffff', thumbnail: tiny.toDataURL() } } }],
      ink: [['old/1', [{ tool: 'pen', color: '#222222', width: 1, opacity: 100, monoline: true,
        points: [512,2048,120, 3584,2048,120] }]]]
    }));
    localStorage.setItem('lecture-mind-map-v1/diagram', JSON.stringify({
      id: 'diagram', title: 'Diagram', tags: [], links: [],
      nodes: [{ id: 'wave', kind: 'canvas', ref: 'old/1', title: 'Outdated title', x: 45, y: 90 }]
    }));
  });
  await page.goto(new URL('/', page.url()).href);
  const gallery = page.locator('.lc-doc[data-item-id="diagram"] .lb-map-preview');
  await gallery.locator('.lb-node-head [data-art="canvas"]').waitFor();
  assert.equal(await gallery.locator('strong').innerText(), 'Wave');
  const image = gallery.locator('.lb-preview img');
  await image.waitFor({state:'attached'});
  const line = await image.evaluate(async img => {
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 200; canvas.height = 112;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const pixels = ctx.getImageData(40,55,120,2).data;
    let gaps = 0;
    for (let x = 0; x < 120; x++) if (Math.min(pixels[x * 4], pixels[(120+x)*4]) > 245) gaps++;
    return [img.naturalWidth, gaps];
  });
  assert.deepEqual(line, [1024, 0]);
  await button(page, 'Enlarge preview of Diagram').click();
  const large = page.getByRole('dialog', { name: 'Preview of Diagram' });
  await large.locator('.lb-preview img').waitFor();
  assert((await large.boundingBox()).width > (await gallery.boundingBox()).width);
  await button(page, 'Close preview').click();
  await page.locator('.lc-doc[data-item-id="diagram"] .lc-doc-open').click();
  const ref = button(page, 'Select Wave');
  await ref.click();
  const initialWidth = (await ref.boundingBox()).width;
  await button(page, 'Enlarge reference').click();
  assert((await ref.boundingBox()).width > initialWidth);
  const handle = await button(page, 'Drag to resize selection').boundingBox();
  await page.mouse.move(handle.x + 12, handle.y + 12);
  await page.mouse.down(); await page.mouse.move(handle.x + 54, handle.y + 38, { steps: 4 }); await page.mouse.up();
  const resized = await ref.boundingBox();
  assert(resized.width > initialWidth * 1.25 + 35);
  await button(page, 'Open').click();
  await button(page, 'Canvas menu').click();
  await button(page, 'Expand editor').click();
  assert.equal((await page.locator('main[data-screen="canvas"]').boundingBox()).width, 1100);
  await button(page, 'Canvas menu').click();
  await button(page, 'Restore editor size').click();
  assert((await page.locator('main[data-screen="canvas"]').boundingBox()).width < 1100);
  await page.locator('.lui-source-backdrop').click({ position: { x: 2, y: 2 } });
  await button(page, 'Zoom in').click();
  assert.equal(await button(page, 'Reset zoom').textContent(), '125%');
  await button(page, 'Back to Library').click();
  assert.equal(await gallery.locator('foreignObject').getAttribute('width'), String(Math.round(resized.width)));
});

test('sidebars follow directional drags, keep taps and remember their independent widths', async t => {
  const page = await workspace(t, { width: 1100, height: 760 });
  const library = page.locator('.lc-sidebar'), settings = page.locator('.settings-sidebar');
  const width = async rail => (await rail.boundingBox()).width;
  const openWidth = await width(library);
  const settingsLink = button(page, 'App settings');
  const link = await settingsLink.boundingBox();
  const x = link.x + link.width / 2, y = link.y + link.height / 2;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x - 42, y, { steps: 5 });
  const between = await width(library);
  assert(between < openWidth && between > 70);
  await page.mouse.up();
  assert.equal(await width(library), 70);
  assert.equal(await page.locator('#app-settings').isVisible(), false);
  await page.reload();
  await button(page, 'New').waitFor();
  assert.equal(await width(library), 70);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  async function swipe(x, y, dx, dy, cancel = false) {
    const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
    await touch('touchStart', [{x, y}]);
    for (let i = 1; i <= 5; i++) await touch('touchMove', [{ x: x + dx * i / 5, y: y + dy * i / 5 }]);
    await touch(cancel ? 'touchCancel' : 'touchEnd', []);
  }
  await swipe(32, 380, 4, -68);
  assert.equal(await width(library), 70);
  await swipe(32, 380, 22, 1);
  assert.equal(await width(library), 70);
  await swipe(32, 380, 64, 1, true);
  assert.equal(await width(library), 70);
  await swipe(32, 380, 64, 1);
  assert.equal(await width(library), openWidth);
  await settingsLink.click();
  const settingsRect = await settings.boundingBox();
  await swipe(settingsRect.x + settingsRect.width - 18, settingsRect.y + 80, -65, 4);
  assert.equal(await width(settings), 58);
  assert.equal(await width(library), openWidth);
  await swipe(settingsRect.x + 28, settingsRect.y + 80, 62, 3);
  assert.equal(await width(settings), settingsRect.width);
  await button(page, 'Close settings').click();
  await page.mouse.move(32, 300); await page.mouse.wheel(70, 0);
  await page.waitForFunction(() => document.querySelector('.lc-sidebar').offsetWidth === 70);
  await library.focus(); await page.keyboard.press('ArrowRight');
  assert.equal(await width(library), openWidth);
  async function penDrag(from, to) {
    for (const [type, x, buttons] of [['mousePressed', from, 1], ['mouseMoved', to, 1], ['mouseReleased', to, 0]]) {
      await cdp.send('Input.dispatchMouseEvent', { type, x, y: 300, pointerType: 'pen', button: 'left', buttons, clickCount: 1 });
    }
  }
  await penDrag(105, 48);
  assert.equal(await width(library), 70);
  await penDrag(30, 97);
  assert.equal(await width(library), openWidth);
  await page.setViewportSize({ width: 480, height: 800 });
  await page.waitForFunction(() => document.querySelector('.lc-sidebar').tabIndex === -1);
  await swipe(150, 30, -70, 0);
  assert.equal(await page.evaluate(() => localStorage.getItem('lecture.sidebar.collapsed')), 'false');
});

test('Board shares Canvas paper settings and keeps its background, layout and history', async t => {
  const page = await workspace(t, {width:1000,height:720});
  const click = name => button(page,name).click();
  const configure = async () => { await page.getByLabel('Document menu').click(); await click('Configuration'); };
  const dialog = page.getByRole('dialog',{name:'Board configuration'});
  await click('New'); await click('New Board'); await configure();
  await dialog.getByLabel('Board name').fill('Lecture map');
  await dialog.getByLabel('Add tag').fill('exam'); await dialog.getByLabel('Add tag').press('Enter');
  assert.equal(await dialog.getByRole('button',{name:'Drawing'}).count(),0);
  await dialog.getByLabel('Paper profile').selectOption('a4');
  await dialog.getByLabel('Orientation').selectOption('landscape');
  const expected = [await dialog.getByLabel('Width (px)').inputValue(),await dialog.getByLabel('Height (px)').inputValue()];
  assert.deepEqual(expected,['3508','2480']);
  await dialog.getByLabel('Paper ruling').selectOption('grid');
  await dialog.getByRole('button',{name:'Cream'}).click();
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]);
  await dialog.locator('input[type=file]').setInputFiles({name:'texture.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await dialog.getByLabel('Placement').selectOption('tile');
  await dialog.getByRole('button',{name:'Bottom right'}).click();
  await click('Apply'); await dialog.waitFor({state:'hidden'});
  const sheet = page.locator('.lb-world > .lb-paper');
  assert.equal(await sheet.getAttribute('data-paper'),'grid');
  const bounds = await sheet.boundingBox();
  assert(Math.abs(bounds.width/bounds.height - 3508/2480)<.01);
  await page.waitForFunction(() => document.querySelector('.lb-paper .lui-page-background').style.backgroundImage.includes('data:image'));
  await click('Undo'); assert.equal(await sheet.getAttribute('data-paper'),'dots');
  await click('Redo'); assert.equal(await sheet.getAttribute('data-paper'),'grid');
  await click('Back to Library');
  await page.locator('.lc-doc .lb-paper[data-paper="grid"]').waitFor();
  await page.reload(); await card(page,'Lecture map').click(); await configure();
  assert.equal(await dialog.getByLabel('Placement').inputValue(),'tile');
  assert.equal(await dialog.getByRole('button',{name:'Bottom right'}).getAttribute('aria-pressed'),'true');
  await dialog.getByLabel('Paper profile').selectOption('custom');
  await dialog.getByLabel('Lock aspect ratio').check();
  await dialog.getByLabel('Width (px)').fill('1754');
  assert.equal(await dialog.getByLabel('Height (px)').inputValue(),'1240');
  await click('Cancel'); await configure();
  assert.equal(await dialog.getByLabel('Paper profile').inputValue(),'a4');
  await click('Cancel'); await click('Back to Library'); await click('New'); await click('New Canvas');
  await click('Canvas menu'); await click('Configuration');
  const canvas = page.getByRole('dialog',{name:'Canvas configuration'});
  assert.equal(await canvas.getByLabel('Paper profile').inputValue(),'fit');
  await canvas.getByRole('button',{name:'Drawing'}).click();
  await canvas.getByLabel('Pattern recognition').waitFor();
});

test('Library scrolls its list while the app fits the viewport at desktop and phone sizes', async t => {
  const page = await workspace(t,{width:1100,height:720});
  await page.evaluate(async () => {
    for (let i=0;i<20;i++) await lectureGroups.create('Folder '+i,'library',null);
    await lectureCatalog.render();
  });
  const rootFits = () => page.evaluate(() => {
    const r = document.scrollingElement, app = document.querySelector('#lecture-app-ui').getBoundingClientRect();
    return r.scrollHeight===innerHeight && r.scrollWidth===innerWidth && Math.abs(app.height-innerHeight)<1 && scrollY===0;
  });
  for (const size of [{width:1100,height:720},{width:390,height:750},{width:740,height:360}]) {
    await page.setViewportSize(size);
    assert(await rootFits());
    const list = page.locator(size.height > 560 ? '.lc-results' : '.lc-workspace');
    const rect=await list.boundingBox();
    await list.evaluate(n=>n.scrollTop=0);
    await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2); await page.mouse.wheel(0,600);
    await page.waitForFunction(s=>document.querySelector(s).scrollTop>0,size.height>560?'.lc-results':'.lc-workspace');
    assert.equal(await list.evaluate(n=>getComputedStyle(n).scrollbarWidth),'none');
    assert(await rootFits());
  }
  await page.locator('.lc-workspace').evaluate(n=>n.scrollTop=0);
  await button(page,'New').click(); await button(page,'New Canvas').click();
  assert(await rootFits());
  const zoom = await button(page,'Reset zoom').boundingBox(); assert(zoom.y+zoom.height <= 360);
});

test('editor menus, source pane and zoom work from Library', async t => {
  const page = await workspace(t, { width: 1100, height: 760 });
  const click = name => button(page, name).click();
  for (const kind of ['note', 'html', 'pdf']) {
    if (kind === 'pdf') {
      await click('Upload'); const file = page.waitForEvent('filechooser');
      await click('PDF document');
      await (await file).setFiles(path.join(__dirname, 'fixtures', 'two-pages.pdf'));
      await page.getByText('Page 1 of 2', { exact: true }).waitFor();
    } else { await click('New'); await click(kind === 'html' ? 'New HTML' : 'New note'); }
    const content = page.locator({note:'.lm-body', html:'.lm-preview', pdf:'.lm-pdf-sheet'}[kind]);
    if (kind === 'html') {
      const width = (await content.boundingBox()).width;
      await click('Hide source'); assert((await content.boundingBox()).width > width);
      await click('Show source'); await page.getByLabel('HTML source').waitFor();
    }
    if (kind === 'pdf') {
      const width = (await content.boundingBox()).width;
      await click('Zoom in');
      assert((await content.boundingBox()).width > width);
      assert.equal(await button(page, 'Reset zoom').textContent(), '125%');
    } else assert.equal(await button(page, 'Zoom in').count(), 0);
    await page.getByLabel('Document menu').click();
    assert.equal(await page.locator('.le-more .lm-tags').count(), 0);
    assert.equal(await page.locator('.le-more[open]').getByText(/\d+%/).count(), 0);
    await click('Configuration');
    await page.getByRole('dialog', {name:'Document configuration'}).getByLabel('Add tag').waitFor();
    await click('Done'); await click('Back');
  }
});

test('nested folders accept drag and drop, retain cover and background, and preserve paths after rename', async t => {
  const page = await workspace(t, { width: 1100, height: 830 });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const click = name => button(page, name).click();
  async function folder(name) {
    const parentId = await page.evaluate(() => lectureCatalog.folderId);
    await click('New'); await click('New folder');
    const dialog = page.getByRole('dialog', { name: 'New folder' });
    await dialog.getByLabel('Folder name').fill(name);
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await card(page, name).waitFor();
    assert.equal(await page.evaluate(() => lectureCatalog.folderId), parentId);
    await card(page, name).click();
    await page.getByRole('heading', { name, exact: true }).waitFor();
  }
  await folder('Course');
  await folder('Week 1');
  await click('Folder appearance');
  const appearance = page.getByRole('dialog', { name: 'Folder appearance' });
  await appearance.getByLabel('Choose folder image').setInputFiles(path.resolve(__dirname, '../web/assets/app.png'));
  await page.waitForFunction(() => document.querySelector('.lf-preview').style.backgroundImage.includes('blob:'));
  await appearance.getByRole('button', { name: 'Background', exact: true }).click();
  await appearance.getByRole('button', { name: 'Sage', exact: true }).click();
  await appearance.getByRole('button', { name: 'Apply', exact: true }).click();
  await click('Back to Library');
  await click('New'); await click('New note');
  await page.getByLabel('Document title').fill('Work');
  await click('Back');
  await dragCard(card(page, 'Work'), card(page, 'Course'));
  await card(page, 'Work').waitFor({ state: 'hidden' });
  await card(page, 'Course').click();
  await dragCard(card(page, 'Work'), card(page, 'Week 1'));
  await card(page, 'Work').waitFor({ state: 'hidden' });
  await card(page, 'Week 1').click();
  await page.getByRole('heading', { name: 'Week 1', exact: true }).waitFor();
  assert.equal(await page.locator('.lc-workspace').evaluate(node => node.style.backgroundColor), 'rgb(231, 240, 229)');
  await card(page, 'Work').waitFor();
  await page.reload();
  await page.getByRole('searchbox').fill('Work');
  await card(page, 'Course').click();
  const child = card(page, 'Week 1');
  assert.match(await child.locator('.lc-cover').evaluate(node => node.style.backgroundImage), /blob:/);
  await child.click();
  await card(page, 'Work').waitFor();
  await page.getByRole('button', { name: 'Back to Library' }).click();
  await page.getByRole('searchbox').fill('');
  await folder('Archive');
  await click('Back to Library');
  await dragCard(card(page, 'Course'), card(page, 'Archive'));
  await card(page, 'Course').waitFor({ state: 'hidden' });
  await card(page, 'Archive').click();
  await card(page, 'Course').click();
  await card(page, 'Week 1').click();
  await card(page, 'Work').waitFor();
  assert.deepEqual(errors, []);
});

test('editor history replays and autosaves text, HTML, PDF pages and boards', async t => {
  const page = await workspace(t, { width: 390, height: 800 });
  const click = name => button(page, name).click();
  for (const [scope, create, field] of [['Note','New note','Note body'], ['HTML','New HTML','HTML source']]) {
    await click('New'); await click(create);
    await page.getByLabel(field).fill('Lecture 1');
    await click('Undo'); assert.equal(await page.getByLabel(field).inputValue(), '');
    await click('Redo'); assert.equal(await page.getByLabel(field).inputValue(), 'Lecture 1');
    await click('Back');
    await card(page, scope === 'Note' ? 'Untitled note' : 'Untitled HTML').click();
    assert.equal(await page.getByLabel(field).inputValue(), 'Lecture 1');
    await click('Back');
  }
  await click('Upload');
  const picker = page.waitForEvent('filechooser'); await click('PDF document');
  await (await picker).setFiles(path.join(__dirname, 'fixtures', 'two-pages.pdf'));
  await click('Next'); await click('Undo'); await page.getByText('Page 1 of 2', { exact: true }).waitFor();
  await click('Redo'); await page.getByText('Page 2 of 2', { exact: true }).waitFor();
  await click('Back');
  await click('New'); await click('New Board'); await click('Add reference');
  await page.getByRole('dialog').getByRole('button').filter({ hasText: 'Untitled note' }).click();
  await button(page,'Select Untitled note').waitFor();
  await click('Undo'); await button(page,'Select Untitled note').waitFor({ state: 'hidden' });
  await click('Redo'); await button(page,'Select Untitled note').waitFor();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test('Library confirms recursive deletion by right click and single document deletion by touch hold', async t => {
  const page = await workspace(t, {width:1000,height:800});
  await button(page, 'New').click(); await button(page, 'New note').click();
  await page.getByLabel('Document title').fill('Keep outside');
  await button(page, 'Back').click();
  const child = await page.evaluate(async () => {
    const parent = await lectureGroups.create('Coursework');
    const child = await lectureGroups.create('Week one', 'library', parent);
    await lectureCanvas.create(parent);
    await lectureBoard.create(child);
    await lectureMiniApps.create('html', child);
    await lectureMiniApps.create('note', child);
    return child;
  });
  const chooser = page.waitForEvent('filechooser');
  const imported = page.evaluate(folder => lectureMiniApps.create('pdf', folder), child);
  await (await chooser).setFiles(path.join(__dirname,'fixtures','two-pages.pdf')); await imported;
  await page.reload();
  const folder = card(page, 'Coursework');
  const itemDelete = page.getByRole('menuitem', {name:'Move to Trash'});
  const dialog = page.locator('.lc-delete-dialog');
  await folder.click({button:'right'}); await itemDelete.click();
  assert.match(await dialog.innerText(), /Coursework/);
  assert.match(await dialog.innerText(), /subfolders, and all documents/);
  await dialog.getByRole('button', {name:'Cancel'}).click();
  await folder.click(); await card(page,'Week one').click();
  for (const title of ['Untitled Board', 'Untitled HTML', 'Untitled note', 'two-pages']) await card(page,title).waitFor();
  await page.reload();
  await folder.click({button:'right'}); await itemDelete.click();
  await dialog.getByRole('button', {name:'Move to Trash'}).click();
  await folder.waitFor({state:'hidden'});
  const outside = card(page,'Keep outside');
  await outside.waitFor();
  const catalogState = () => page.evaluate(async () => ({
    canvases: (await lectureWorkspace.documents.list({kind:'canvas'})).length, boards: (await lectureWorkspace.documents.list({kind:'map'})).length,
    docs: (await lectureWorkspace.documents.list({kind:'note'})).map(d => d.title),
    folders: (await lectureGroups.read()).groups.length, pending: (await lectureGroups.read()).deleting
  }));
  const expected = {canvases:0, boards:0, docs:['Keep outside'], folders:0, pending:[]};
  assert.deepEqual(await catalogState(), expected);
  await page.reload(); await outside.waitFor();
  assert.deepEqual(await catalogState(), expected);
  const point = await outside.boundingBox();
  const input = await page.context().newCDPSession(page);
  await input.send('Emulation.setTouchEmulationEnabled',{enabled:true});
  await input.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:point.x+30,y:point.y+30}]});
  await itemDelete.waitFor();
  await input.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await itemDelete.click();
  assert.match(await dialog.innerText(), /Keep outside/);
  await dialog.getByRole('button',{name:'Move to Trash'}).click();
  await page.getByText('No unfiled documents yet.').waitFor();
  assert.deepEqual((await catalogState()).docs, []);
  await button(page,'Trash').click();
  await button(page,'Restore Coursework').click();
  await button(page,'Restore Keep outside').click();
  await page.getByText('Trash is empty.',{exact:true}).waitFor();
  await button(page,'Close').click();
  await folder.click(); await card(page,'Week one').click();
  for (const title of ['Untitled Board','Untitled HTML','Untitled note','two-pages']) await card(page,title).waitFor();
});

test('a restored folder keeps its ID after a name collision, and permanent deletion requires confirmation in Trash', async t => {
  const page = await workspace(t, {width:1000,height:800});
  const folder = await page.evaluate(async () => {
    const parent = await lectureGroups.create('Old parent'), id = await lectureGroups.create('Lecture','library',parent);
    await lectureGroups.moveToTrash({kind:'folder',id,title:'Lecture'});
    await lectureGroups.moveToTrash({kind:'folder',id:parent,title:'Old parent'});
    await lectureGroups.create('Lecture');
    return id;
  });
  await button(page,'Trash').click(); await button(page,'Restore Lecture').click();
  await page.getByRole('button',{name:'Restore Lecture',exact:true}).waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(async id => {
    const restored = (await lectureGroups.read()).groups.find(folder => folder.id === id);
    return [restored.name,restored.parentId];
  },folder),['Lecture (2)',null]);
  await button(page,'Delete permanently…').click(); await button(page,'Cancel').click();
  await button(page,'Restore Old parent').waitFor();
  await button(page,'Delete permanently…').click(); await button(page,'Delete permanently').click();
  await page.getByText('Trash is empty.',{exact:true}).waitFor();
  await page.reload(); await card(page,'Lecture (2)').waitFor(); await card(page,'Lecture').waitFor();
});

test('Library resumes confirmed deletion after reopening and refreshes a surviving Board reference', async t => {
  const page = await workspace(t, {width:1000,height:800});
  await button(page,'New').click(); await button(page,'New note').click();
  await page.getByLabel('Document title').fill('Reading');
  await page.getByLabel('Note body').fill('First lecture');
  await button(page,'Back').click(); await card(page,'Reading').waitFor();
  const id = await page.evaluate(async () => {
    const [doc] = await lectureMiniApps.catalog('note');
    const family = await lectureGroups.create('Filed');
    await lectureGroups.assign('note', doc.id, family);
    localStorage.setItem('lecture-mind-map-v1/study', JSON.stringify({id:'study',title:'Outline',tags:[],links:[],
      nodes:[{id:'reference',kind:'note',ref:doc.id,title:doc.title,x:45,y:50}]}));
    await lectureBoardReference.prepare(doc);
    // The confirmation was committed, but the app closed before file cleanup.
    await lectureGroups.markDeleted('folder', family);
    return doc.id;
  });
  await page.reload();
  const board = card(page,'Outline');
  await board.waitFor();
  await board.getByText('Source unavailable', {exact:true}).waitFor();
  await board.click();
  await button(page,'Select Reading').getByText('Source unavailable').waitFor();
  assert.deepEqual(await page.evaluate(() => lectureMiniApps.catalog('note')), []);
  const savedCopy = await page.evaluate(async id => {
    const db = await new Promise(resolve => { const req = indexedDB.open('lecture-previews'); req.onsuccess = () => resolve(req.result); });
    const exists = await new Promise(resolve => {
      const req = db.transaction('copies').objectStore('copies').count('board-note-pages/' + id);
      req.onsuccess = () => resolve(req.result);
    });
    db.close();
    return exists;
  }, id);
  assert.equal(savedCopy, 0);
});

test('a touch drag files an immediately saved blank Canvas', async t => {
  const page = await workspace(t, { width: 420, height: 800 });
  const click = name => button(page, name).click();
  await click('New'); await click('New Canvas');
  await page.getByLabel('Canvas ink').waitFor();
  await page.reload();
  await card(page, 'Untitled canvas').waitFor();
  await click('New'); await click('New folder');
  await click('Create');
  assert.equal(await page.getByRole('button', { name: /^Move / }).count(), 0);
  const folder = card(page, 'Untitled folder');
  await folder.scrollIntoViewIfNeeded();
  const touch = await page.context().newCDPSession(page);
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  // Scrolling the folder into view can leave only the lower part of the Canvas
  // tile in the gallery. Start the long press at a point that is still hittable.
  const visiblePoint = (tile, offset) => tile.evaluate((el, offset) => {
    const gallery = el.closest('.lc-results').getBoundingClientRect();
    const card = el.getBoundingClientRect();
    const top = Math.max(0, gallery.top, card.top);
    const bottom = Math.min(innerHeight, gallery.bottom, card.bottom);
    const x = card.x + (offset ?? card.width / 2);
    const y = (top + bottom) / 2;
    if (top >= bottom || !el.contains(document.elementFromPoint(x, y))) {
      throw new Error('No visible touch point on ' + el.textContent.trim());
    }
    return { x, y };
  }, offset);
  const pickup = await visiblePoint(card(page, 'Untitled canvas'), 12);
  const drop = await visiblePoint(folder, null);
  await touch.send('Input.dispatchTouchEvent', { type:'touchStart', touchPoints:[pickup] });
  await page.locator('.lf-dragging').waitFor();
  const chip = page.locator('.lf-drag-chip');
  await chip.locator('[data-art="canvas"]').waitFor();
  assert.equal(await chip.innerText(), 'Untitled canvas');
  await expectChipAt(page, pickup);
  await touch.send('Input.dispatchTouchEvent', { type:'touchMove', touchPoints:[drop] });
  await page.locator('.lf-card.lf-drop-target').waitFor();
  await expectChipAt(page, drop);
  assert.notEqual(await chip.evaluate(el => getComputedStyle(el).boxShadow), 'none');
  // The new gallery tile must receive the animation, even when removing the last unfiled item changes its row.
  await page.evaluate(() => {
    document.addEventListener('animationstart', function receive(e) {
      if (e.animationName !== 'lf-receive') return;
      document.removeEventListener('animationstart', receive);
      document.documentElement.dataset.receivedFolder = e.target.dataset.destination;
    });
  });
  const destinationId = await folder.evaluate(el => el.parentElement.dataset.destination);
  await touch.send('Input.dispatchTouchEvent', { type:'touchEnd', touchPoints:[] });
  await page.waitForFunction(id => document.documentElement.dataset.receivedFolder === id, destinationId);
  await chip.waitFor({ state: 'detached' });
  assert.equal(await page.locator('.lf-dragging,.lf-drop-target').count(), 0);
  await card(page, 'Untitled canvas').waitFor({ state:'hidden' });
  await folder.click();
  await card(page, 'Untitled canvas').waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  await card(page, 'Untitled canvas').focus();
  await page.keyboard.press('Control+x');
  await click('Back to Library');
  await page.keyboard.press('Control+v');
  await card(page, 'Untitled canvas').waitFor();
});

test('a folder drag can be cancelled and a rejected move never plays the receive animation', async t => {
  const page = await workspace(t, { width: 950, height: 820 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const destinationId = await page.evaluate(async () => {
    await lectureGroups.create('Week', 'library');
    const course = await lectureGroups.create('Course', 'library');
    await lectureGroups.create('Week', 'library', course);
    await lectureCatalog.render();
    window.receipts = [];
    document.addEventListener('animationstart', event => {
      if (event.animationName === 'lf-receive') window.receipts.push(event.target.dataset.destination);
    });
    return course;
  });
  const week = card(page, 'Week'), course = card(page, 'Course');
  await course.scrollIntoViewIfNeeded();
  const from = await week.boundingBox(), to = await course.boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  const edge = { x: page.viewportSize().width - 2, y: from.y + from.height / 2 };
  await page.mouse.move(edge.x, edge.y);
  await expectChipAt(page, edge);
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 6 });
  await page.locator('.lf-drop-target').waitFor();
  await expectChipAt(page, { x: to.x + to.width / 2, y: to.y + to.height / 2 });
  await page.locator('.lf-drag-chip .lc-folder-icon').waitFor();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.equal(await page.locator('.lf-drag-chip,.lf-drop-target,.lf-dragging').count(), 0);
  await dragCard(week, course);
  await page.locator('.lc-status').filter({ hasText: /already exists/ }).waitFor();
  await week.waitFor();
  assert.deepEqual(await page.evaluate(() => window.receipts), []);
  await button(page, 'Rename Week').click();
  await page.getByLabel('Folder name').fill('Week 2');
  await button(page, 'Rename').click();
  await card(page, 'Week 2').waitFor();
  await dragCard(card(page, 'Week 2'), course);
  await page.waitForFunction(id => window.receipts.includes(id), destinationId);
  assert.equal(await page.locator('.lf-drag-chip').count(), 0);
  await course.click();
  await card(page, 'Week 2').waitFor();
});

test('shared groups preserve scoped contents, search and document moves across reload', async t => {
  const page = await workspace(t, { width: 1024, height: 768 });
  const folder = 'Signals and systems';
  const note = 'Derivation';
  const loose = 'Reading list';
  const html = 'Frequency plot';
  const tag = 'ฟูเรียร์';
  await createFolder(page, 'Note', folder);
  await createDocument(page, 'Note', note, tag);
  await card(page, note).click();
  assert.equal(await page.getByLabel('Document title').inputValue(), note);
  await button(page, 'Back').click();
  await card(page, note).waitFor();
  await page.keyboard.press('Alt+ArrowLeft');
  await card(page, folder).waitFor();
  await createDocument(page, 'Note', loose);
  assert.equal(await card(page, note).count(), 0);

  await visit(page, 'HTML');
  assert.equal(await card(page, folder).count(), 0);
  await createDocument(page, 'HTML', html);
  await visit(page, 'Library');
  await moveDocument(page, html, folder);
  await visit(page, 'HTML');
  await card(page, folder).click();
  await card(page, html).waitFor();
  assert.equal(await card(page, note).count(), 0);

  await page.reload();
  await visit(page, 'Library');
  await card(page, loose).waitFor();
  assert.equal(await card(page, note).count(), 0);
  assert.equal(await card(page, html).count(), 0);
  await card(page, folder).click();
  await card(page, note).waitFor();
  await card(page, html).waitFor();
  await page.getByRole('searchbox').fill(html);
  await card(page, note).waitFor({ state: 'hidden' });
  await card(page, html).waitFor();
  await page.getByRole('searchbox').fill('');

  await visit(page, 'Note');
  const query = page.getByRole('searchbox');
  await query.fill('#' + tag);
  await card(page, loose).waitFor({ state: 'hidden' });
  await card(page, folder).click();
  await card(page, note).waitFor();
  assert.equal(await card(page, html).count(), 0);
  await page.keyboard.press('Alt+ArrowLeft');
  await card(page, folder).waitFor();
  assert.equal(await query.inputValue(), '#' + tag);
  await query.fill(html);
  await card(page, folder).waitFor({ state: 'hidden' });
  await query.fill('signals');
  await card(page, folder).click();
  await card(page, note).waitFor();
  await moveDocument(page, note, 'Library /');
  await visit(page, 'Library');
  await card(page, note).waitFor();
  await card(page, folder).click();
  await card(page, html).waitFor();
  assert.equal(await card(page, note).count(), 0);
  await page.reload();
  await visit(page, 'Note');
  await card(page, note).waitFor();
});

test('PDF imports, Board creation and Canvas Save retain the selected Library group', async t => {
  const page = await workspace(t, { width: 1024, height: 768 });
  const action = name => page.locator('[data-action="' + name + '"]').click();
  for (const scope of ['PDF', 'Board', 'Canvas']) {
    const folder = scope + ' course';
    const title = scope + ' example';
    await createFolder(page, scope, folder);
    if (scope === 'PDF') {
      const selected = page.waitForEvent('filechooser');
      await button(page, 'Import PDF').click();
      await (await selected).setFiles(path.join(__dirname, 'fixtures', 'two-pages.pdf'));
      await page.getByText('Page 1 of 2', { exact: true }).waitFor();
      await page.getByLabel('Document title').fill(title);
      await button(page, 'Back').click();
    } else if (scope === 'Board') {
      await button(page, 'New Board').click();
      await page.getByLabel('Board title').fill(title);
      await button(page, 'Back to Boards').click();
    } else {
      await button(page, 'New Canvas').click();
      await action('rename-board');
      await page.locator('#lui-rename-board-name').fill(title);
      await action('confirm-rename');
      await action('leave-board');
    }
    await card(page, title).waitFor();
    await page.reload();
    await visit(page, 'Library');
    await card(page, folder).click();
    await card(page, title).waitFor();
    await visit(page, 'Note');
    assert.equal(await card(page, folder).count(), 0);
  }
});

test('existing documents and notebook sections appear in the shared catalog after upgrading', async t => {
  const page = await workspace(t, { width: 1024, height: 768 }, '/group-store.js');
  await page.evaluate(async () => {
    localStorage.setItem('lecture-board-library-v1', JSON.stringify({
      notebooks: [{ id: 'old-book', name: 'Signals', selected: 2,
        groups: [{ name: 'Group 1', boards: [1] }, { name: 'Examples', boards: [2] }],
        details: { 1: { name: 'Introduction' }, 2: { name: 'Switching model', tags: ['sensor'] } }
      }]
    }));
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('lecture-mini-library', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('documents', { keyPath: 'id' });
        request.result.createObjectStore('tags');
        request.result.createObjectStore('files');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('documents', 'readwrite');
      tx.objectStore('documents').put({ id: 'notes-2025', kind: 'note', title: 'Observations',
        tags: ['review'], body: 'Original field notes', updatedAt: 1 });
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  });
  await page.goto(new URL('/', page.url()).href);
  await visit(page, 'Note');
  await page.getByRole('searchbox').fill('#review');
  await card(page, 'Observations').getByText('Date unavailable').waitFor();
  await card(page, 'Observations').click();
  assert.equal(await page.getByLabel('Note body').inputValue(), 'Original field notes');
  await visit(page, 'Canvas');
  await card(page, 'Introduction').waitFor();
  await card(page, 'Examples').click();
  await card(page, 'Switching model').click();
  await page.getByRole('heading', { name: /Switching model/ }).waitFor();
  await page.locator('[data-action="leave-board"]').click();
  await moveDocument(page, 'Switching model', 'Library /');
  await page.reload();
  await visit(page, 'Library');
  await page.getByRole('searchbox').fill('#sensor');
  await card(page, 'Switching model').waitFor();
  assert.equal(await card(page, 'Examples').count(), 0);
  assert.deepEqual(await page.evaluate(() => lectureCanvas.catalog().map(doc => doc.id)), ['old-book/1','old-book/2']);
});

test('one pen tip tap opens Library settings and Shortcuts across sidebar layouts', async t => {
  const page = await workspace(t, { width: 1050, height: 800 });
  const cdp = await page.context().newCDPSession(page);
  for (const width of [1050, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(() => {
      window.settingsOpens = 0;
      document.getElementById('open-app-settings').onclick = () => ++window.settingsOpens;
    });
    async function tap(name, native) {
      const element = button(page, name);
      const rect = await element.boundingBox();
      const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
      if (!native) await element.evaluate(node => {
        node.addEventListener('click', function withoutCompatibilityClick(event) {
          if (event.isTrusted) event.stopImmediatePropagation();
          node.removeEventListener('click', withoutCompatibilityClick, true);
        }, true);
      });
      for (const [type, buttons, dy] of [['mousePressed', 1, 0], ['mouseMoved', 1, 9], ['mouseReleased', 0, 9]]) {
        await cdp.send('Input.dispatchMouseEvent', { type, x, y: y + dy, button: 'left', buttons, clickCount: 1, pointerType: 'pen' });
      }
    }
    for (const native of [true, false]) {
      await tap('App settings', native);
      await page.locator('#app-settings[open]').waitFor();
      await tap('Shortcuts', native);
      await page.getByLabel('Double tap barrel').waitFor();
      await button(page, 'Close settings').click();
    }
    assert.equal(await page.evaluate(() => window.settingsOpens), 2);
  }
});

test('pen and keyboard bindings persist, detect conflicts, and act in the selected editor', async t => {
  const page = await workspace(t, { width: 390, height: 800 });
  const click = name => button(page, name).click();
  const settings = page.locator('#app-settings');
  const context = settings.getByLabel('Shortcut context');
  async function openShortcuts() {
    await click('App settings');
    await settings.getByRole('button', { name: 'Shortcuts', exact: true }).click();
  }
  await openShortcuts();
  assert.equal(await settings.getByLabel('Squeeze barrel').inputValue(), 'toggleEraser');
  assert.equal(await settings.getByLabel('Double tap barrel').inputValue(), 'toggleEraser');
  await settings.getByLabel('Squeeze barrel').selectOption('nextColor');
  await context.selectOption('pdf');
  assert.equal(await settings.getByLabel('Slide down').inputValue(), 'slideDown');
  await settings.getByLabel('Slide down').selectOption('slideUp');
  await context.selectOption('canvas');
  await click('Keyboard');
  const eraser = button(page, 'Set shortcut for Toggle eraser');
  await eraser.click();
  await page.keyboard.press('Delete');
  assert.match(await settings.getByRole('status').textContent(), /assigned to Delete selection/);
  await page.keyboard.press('Escape');
  assert(await settings.isVisible());
  await eraser.click();
  await page.keyboard.press('e');
  assert.equal(await eraser.innerText(), 'E');
  await page.reload();
  await openShortcuts();
  assert.equal(await settings.getByLabel('Squeeze barrel').inputValue(), 'nextColor');
  await click('Keyboard');
  assert.equal(await eraser.innerText(), 'E');
  assert(await settings.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await click('Close settings');
  await page.getByRole('searchbox').press('e');
  assert.equal(await page.getByRole('searchbox').inputValue(), 'e');
  await page.getByRole('searchbox').fill('');
  await click('New'); await click('New Canvas');
  await page.keyboard.press('e');
  await page.locator('[data-tool="erase"][aria-pressed="true"]').waitFor();
  await page.keyboard.press('e');
  const pen = page.locator('[data-tool="pen"][aria-pressed="true"]');
  await pen.waitFor();
  await page.evaluate(() => {
    const channel = new MessageChannel();
    window.testPen = channel.port1;
    window.dispatchEvent(new MessageEvent('message', { data: 'lecture-stylus', ports: [channel.port2] }));
  });
  await page.evaluate(() => window.testPen.postMessage('gesture:squeeze'));
  await page.locator('[data-ink-slot="1"][aria-pressed="true"]').waitFor();
  await pen.waitFor();
  await page.evaluate(() => window.testPen.postMessage('gesture:primaryDouble'));
  await page.locator('[data-tool="erase"][aria-pressed="true"]').waitFor();
  await page.evaluate(() => window.testPen.postMessage('gesture:doubleTap'));
  await pen.waitFor();
  await page.evaluate(() => window.testPen.postMessage('gesture:doubleTap'));
  await page.locator('[data-tool="erase"][aria-pressed="true"]').waitFor();
  await page.locator('[data-action="leave-board"]').click();
  await click('Upload');
  const file = page.waitForEvent('filechooser'); await click('PDF document');
  await (await file).setFiles(path.join(__dirname, 'fixtures', 'two-pages.pdf'));
  await page.getByText('Page 1 of 2', {exact:true}).waitFor();
  await page.evaluate(() => window.testPen.postMessage('gesture:slideDown'));
  await click('Next');
  await page.getByText('Page 2 of 2', {exact:true}).waitFor();
  await page.evaluate(() => window.testPen.postMessage('gesture:slideDown'));
  await page.getByText('Page 1 of 2', {exact:true}).waitFor();
  await click('Back'); await openShortcuts();
  await click('Keyboard');
  await click('Clear shortcut for Toggle eraser');
  assert.equal(await eraser.innerText(), 'Set shortcut');
  const remove = button(page, 'Set shortcut for Delete selection');
  await remove.click();
  await page.keyboard.press('Control+Backspace');
  const hint = page.locator('[data-action=context-delete]');
  assert.equal(await hint.locator('kbd').textContent(), 'Ctrl + Backspace');
  await click('Restore defaults');
  assert.equal(await hint.getAttribute('aria-keyshortcuts'), 'Delete');
  await click('Pen'); await click('Restore defaults');
  assert.equal(await settings.getByLabel('Squeeze barrel').inputValue(), 'toggleEraser');
  await settings.getByLabel('Double tap barrel').selectOption('nextColor');
  await page.reload(); await openShortcuts();
  assert.equal(await settings.getByLabel('Double tap barrel').inputValue(), 'nextColor');
  await context.selectOption('pdf');
  assert.equal(await settings.getByLabel('Slide down').inputValue(), 'slideUp');
});

test('Stylus shortcuts follow the active editor, modal and PDF page boundaries', async t => {
  const page = await workspace(t);
  const click = name => button(page, name).click();
  const action = name => page.evaluate(name => window.testPen.postMessage(name), name);
  const pressed = id => page.locator('[data-tool="'+id+'"][aria-pressed="true"]').waitFor();
  await page.evaluate(() => {
    const channel = new MessageChannel();
    window.testPen = channel.port1;
    channel.port1.onmessage = event => { window.penScope = event.data; };
    window.dispatchEvent(new MessageEvent('message', { data: 'lecture-stylus', ports: [channel.port2] }));
  });
  const scope = state => page.waitForFunction(state => window.penScope === state, state);
  await scope('idle');
  await click('App settings'); await click('Shortcuts'); await click('Test pen gesture');
  await scope('penTest');
  await action('penService:ready');
  await page.getByText('Xiaomi pen service ready.', {exact:false}).waitFor();
  await action('gesture:doubleTap');
  await page.getByText('Received (1): Double tap barrel', {exact:true}).waitFor();
  await action('gesture:squeeze');
  await page.getByText('Received (2): Squeeze barrel', {exact:true}).waitFor();
  await click('Keyboard'); await scope('idle');
  await click('Pen'); await click('Test pen gesture'); await scope('penTest');
  await click('Close settings'); await scope('idle');
  await click('New'); await click('New Canvas');
  await scope('canvas');
  await action('nextBrush'); await pressed('pencil');
  await action('toggleEraser'); await pressed('erase');
  await action('toggleEraser'); await pressed('pencil');
  await action('previousBrush'); await pressed('pen');
  await action('slideUp');
  const feedback = page.locator('.lui-board-status');
  await page.getByText('Pen · 7 px', {exact:true}).waitFor();
  const dock = await page.getByRole('group', {name:'Canvas tools'}).boundingBox();
  const bubble = await feedback.boundingBox();
  assert.ok(bubble.y >= dock.y + dock.height);
  assert.ok(Math.abs((bubble.x + bubble.width / 2) - (dock.x + dock.width / 2)) < 1);
  assert.equal(await feedback.evaluate(node => getComputedStyle(node).pointerEvents), 'none');
  await action('settings');
  const width = page.locator('#lui-tool-width');
  await width.waitFor();
  assert.equal(await width.inputValue(), '7');
  await scope('idle');
  await action('slideDown'); await action('toggleEraser');
  await page.keyboard.press('Escape');
  await scope('canvas'); await pressed('pen');
  await action('slideDown'); await action('settings');
  await width.waitFor();
  assert.equal(await width.inputValue(), '6');
  await page.keyboard.press('Escape');
  await action('nextColor');
  await page.locator('[data-ink-slot="1"][aria-pressed="true"]').waitFor();
  await action('palette');
  await page.locator('.lui-color-dialog[open]').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('[data-action="leave-board"]').click(); await scope('idle');
  await click('Upload');
  const chooser = page.waitForEvent('filechooser'); await click('PDF document');
  await (await chooser).setFiles(path.join(__dirname, 'fixtures', 'two-pages.pdf'));
  await page.getByText('Page 1 of 2', {exact:true}).waitFor(); await scope('pdf');
  await action('slideDown'); await page.getByText('Page 2 of 2', {exact:true}).waitFor();
  await action('slideDown'); await action('slideUp');
  await page.getByText('Page 1 of 2', {exact:true}).waitFor();
  await click('Back'); await scope('idle');
});
