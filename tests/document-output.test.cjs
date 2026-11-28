const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');
const { PDFDocument } = require('../web/export/pdf-lib-1.17.1.min.js');
const { createPreviewServer } = require('../preview.cjs');

async function workspace(t) {
  const server = createPreviewServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const browser = await chromium.launch({channel:process.env.LECTURE_BROWSER_CHANNEL});
  t.after(() => browser.close());
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto('http://127.0.0.1:' + server.address().port);
  return page;
}
const click = (page, name) => page.getByRole('button', {name, exact:true}).click();
async function newDoc(page, type) { await click(page, 'New'); await click(page, type); }
async function panel(page, action) {
  const editor = page.locator('main[data-screen]:visible').last();
  await editor.getByLabel(/^(Document menu|Canvas menu)$/).first().click();
  await click(page, action + '…');
  return page.locator('#document-output');
}
async function save(page, select) {
  const dialog = await panel(page, 'Export');
  if (select) await select(dialog);
  const [file] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', {name:'Export', exact:true}).click()]);
  return {name:file.suggestedFilename(), bytes:await fs.readFile(await file.path())};
}
async function printCopy(page, select) {
  const dialog = await panel(page, 'Print');
  if (select) await select(dialog);
  // Exercise the real layout in Chromium without opening an OS printer picker.
  await page.evaluate(() => {
    window.printCopy = null;
    document.addEventListener('load', function intercept(e) {
      if (!e.target.matches?.('iframe.lo-print-frame')) return;
      document.removeEventListener('load', intercept, true);
      const frame = e.target;
      frame.contentWindow.print = () => { window.printCopy = frame.srcdoc; };
    }, true);
  });
  await dialog.getByRole('button', {name:'Print', exact:true}).click();
  try { await page.waitForFunction(() => !!window.printCopy); }
  catch (err) {
    throw Error(await page.locator('#document-output').innerText() + ' Print frames: ' + await page.locator('.lo-print-frame').count(), {cause:err});
  }
  const copy = await page.context().newPage();
  try {
    await copy.setContent(await page.evaluate(() => window.printCopy));
    return await PDFDocument.load(await copy.pdf({preferCSSPageSize:true, printBackground:true}));
  } finally { await copy.close(); }
}
test('Note, HTML and Board export from the editor, with printable document-only layouts', async t => {
  const page = await workspace(t);
  await newDoc(page, 'New note');
  const body = 'ทดสอบการพิมพ์ & <text>\nSecond line';
  await page.getByLabel('Document title').fill('Class notes');
  await page.getByLabel('Note body').fill(body);
  const note = await save(page);
  assert.equal(note.name, 'Class notes.txt');
  assert.equal(note.bytes.toString(), body);
  assert.equal((await printCopy(page)).getPageCount(), 1);
  await page.keyboard.press('Control+p');
  await page.getByRole('dialog', {name:'Print', exact:true}).waitFor();
  await click(page, 'Cancel');
  await click(page, 'Back');
  await newDoc(page, 'New HTML');
  const html = '<!doctype html><h1>Lesson</h1><output></output><script>document.querySelector("output").textContent="Answer 42";</script>';
  await page.getByLabel('HTML source').fill(html);
  assert.equal((await save(page)).bytes.toString(), html);
  await page.frameLocator('.lm-preview').getByText('Answer 42', {exact:true}).waitFor();
  assert.equal((await printCopy(page)).getPageCount(), 1);
  assert.match(await page.evaluate(() => window.printCopy), /<output>Answer 42<\/output>/);
  assert.match(await page.evaluate(() => window.printCopy), /<h1>Lesson<\/h1>/);
  await click(page, 'Back');
  await newDoc(page, 'New Board');
  await click(page, 'Add reference');
  await page.getByRole('dialog').getByRole('button').filter({hasText:'Class notes'}).click();
  const board = (await save(page)).bytes.toString();
  assert.match(board, /<foreignObject/);
  assert.match(board, /Class notes/);
  assert.match(board, /Second line/);
  assert.match(board, /data:image\/webp;base64/);
  assert.doesNotMatch(board, /url\("assets\//);
  assert.equal((await printCopy(page)).getPageCount(), 1);
});

test('PDF original and selected pages retain their original content and dimensions', async t => {
  const page = await workspace(t);
  await click(page, 'Upload');
  const picker = page.waitForEvent('filechooser');
  await click(page, 'PDF document');
  const fixture = path.join(__dirname, 'fixtures', 'two-pages.pdf');
  await (await picker).setFiles(fixture);
  await page.getByText('Page 1 of 2', {exact:true}).waitFor();
  assert.deepEqual((await save(page)).bytes, await fs.readFile(fixture));
  await click(page, 'Next');
  const select = dialog => dialog.getByLabel('Pages', {exact:true}).selectOption('current');
  const result = await PDFDocument.load((await save(page, select)).bytes);
  const original = await PDFDocument.load(await fs.readFile(fixture));
  assert.equal(result.getPageCount(), 1);
  assert.deepEqual(result.getPages()[0].getSize(), original.getPages()[1].getSize());
  assert.equal((await printCopy(page, select)).getPageCount(), 1);
  assert.equal((await printCopy(page)).getPageCount(), 2);
});

test('Canvas exports ink at page size and exports or prints ordered page ranges', async t => {
  const page = await workspace(t);
  await newDoc(page, 'New Canvas');
  const surface = await page.locator('.lui-surface:visible').boundingBox();
  const x = surface.x + surface.width / 2, y = surface.y + surface.height / 2;
  await page.mouse.move(x,y); await page.mouse.down(); await page.mouse.move(x + 70,y + 8,{steps:10}); await page.mouse.up();
  await click(page, 'Add page');
  const all = await PDFDocument.load((await save(page)).bytes);
  assert.equal(all.getPageCount(), 2);
  const select = async dialog => {
    await dialog.getByLabel('Pages', {exact:true}).selectOption('range');
    await dialog.getByLabel('First page', {exact:true}).fill('1');
    await dialog.getByLabel('Last page', {exact:true}).fill('1');
  };
  assert.equal((await PDFDocument.load((await save(page, select)).bytes)).getPageCount(), 1);
  const png = async () => save(page, dialog => dialog.getByLabel('File format').selectOption('png'));
  const blank = await png();
  assert.match(blank.name, /Page 2\.png$/);
  assert.equal(blank.bytes.subarray(1,4).toString(), 'PNG');
  await click(page, 'Pages, page 2 of 2'); await click(page, 'Page 1');
  const ink = await png();
  assert.match(ink.name, /Page 1\.png$/);
  assert(ink.bytes.length > blank.bytes.length);
  const printed = await printCopy(page);
  assert.equal(printed.getPageCount(), 2);
  assert(Math.abs(printed.getPages()[0].getWidth() - all.getPages()[0].getWidth()) < 1);
});
