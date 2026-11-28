const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { createPreviewServer } = require('../preview.cjs');

async function openCanvas(t) {
  const server = createPreviewServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const browser = await chromium.launch({ channel: process.env.LECTURE_BROWSER_CHANNEL });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const origin = 'http://127.0.0.1:' + server.address().port;
  await page.route(/^https?:/, route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  await page.goto(origin);
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('button', { name: 'New Canvas', exact: true }).click();
  return page;
}

async function choosePdf(page) {
  await page.locator('[data-action="insert-menu"]').click();
  const picker = page.waitForEvent('filechooser');
  await page.locator('[data-action="board-insert-pdf"]').click();
  await (await picker).setFiles(path.join(__dirname, 'fixtures', 'two-pages.pdf'));
}

test('Canvas inserts the selected PDF page offline and reopens it from Library', async t => {
  const page = await openCanvas(t);
  const action = name => page.locator('[data-action="' + name + '"]').click();
  await choosePdf(page);
  await page.getByLabel('Page', { exact: true }).fill('2');
  await action('confirm-pdf');
  await page.getByText('PDF page 2 placed', { exact: true }).waitFor();
  await action('rename-board');
  await page.locator('#lui-rename-board-name').fill('Lecture PDF');
  await action('confirm-rename');
  await action('leave-board');
  await page.reload();
  await page.getByRole('button', { name: 'Library', exact: true }).click();
  await page.getByRole('searchbox').fill('Lecture PDF');
  await page.getByRole('button').filter({ hasText: 'Lecture PDF' }).click();
  // The second page contains an orange rectangle. The first page contains a teal one.
  await page.waitForFunction(() => {
    const canvas = document.querySelector('.lui-ink');
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 200 && data[i + 1] > 95 && data[i + 1] < 155 && data[i + 2] < 80 && data[i + 3] === 255) return true;
    }
    return false;
  });
  assert.equal(await page.locator('#lecture-app-ui').getAttribute('data-active-screen'), 'canvas');
});

test('Append adds an inclusive PDF range after all Canvas pages and saves annotation-ready paper in order', async t => {
  const page = await openCanvas(t);
  const button = name => page.getByRole('button',{name,exact:true});
  await button('Add page').click();
  await button('Pages, page 2 of 2').click();
  await button('Page 1').click();
  await choosePdf(page);
  await button('Append pages').click();
  const from = page.getByLabel('From',{exact:true}), to = page.getByLabel('To',{exact:true});
  await from.fill('2'); await to.fill('1');
  assert(await page.locator('[data-action="confirm-pdf"]').isDisabled());
  await to.fill('3');
  assert(await page.locator('[data-action="confirm-pdf"]').isDisabled());
  await from.fill('1'); await to.fill('2');
  await button('Append 2 pages').click();
  await page.getByText('Appended 2 pages',{exact:true}).waitFor();
  await button('Pages, page 3 of 4').waitFor();
  const background = page.locator('.lui-board-world > .lui-page-background');
  const color = () => background.evaluate(async el => {
    const url = getComputedStyle(el).backgroundImage;
    const image = new Image(); image.src = url.slice(5,-2); await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d'); ctx.drawImage(image,image.width/2,image.height/2,1,1,0,0,1,1);
    return [...ctx.getImageData(0,0,1,1).data];
  });
  const [r,g,b] = await color();
  assert(b > g && g > r, 'first appended page is teal');
  const sheet = await background.boundingBox();
  const x = sheet.x + sheet.width/2, y = sheet.y + sheet.height/2;
  await page.mouse.move(x,y); await page.mouse.down(); await page.mouse.move(x+40,y+15,{steps:4}); await page.mouse.up();
  await page.locator('[data-action="leave-board"]').click();
  await page.reload();
  await page.getByRole('button',{name:/^Untitled canvas /}).click();
  const state = await page.evaluate(() => window.lectureCanvasStorage.read());
  const details = Object.values(state.notebooks[0].details)[0];
  assert.equal(details.extraPages.length,3);
  const [original,first,second] = details.extraPages;
  assert(!original.background && !details.background);
  assert(first.thumbnail && second.thumbnail && first.thumbnail !== second.thumbnail);
  assert(Math.abs(first.page.width / first.page.height - 130/95) < .01);
  assert(state.ink.some(([key,entries]) => key.endsWith('/'+first.id) && entries.length));
  await button('Pages, page 3 of 4').click();
  await button('Page 4').click();
  const rgb = await color(); assert(rgb[0]>rgb[1] && rgb[1]>rgb[2],'last appended page is orange');
  await button('Pages, page 4 of 4').click();
  await button('Continuous').click();
  await choosePdf(page);
  await button('Append pages').click();
  await from.fill('2');
  await button('Append 1 page').click();
  await page.getByText('Appended 1 page',{exact:true}).waitFor();
  await button('Pages, page 5 of 5').waitFor();
  assert.deepEqual(await color(),rgb);
});

test('cancelling while the second PDF sheet is prepared leaves the original Canvas intact', async t => {
  const page = await openCanvas(t);
  await page.setViewportSize({width:390,height:844});
  await choosePdf(page);
  await page.getByRole('button',{name:'Append pages',exact:true}).click();
  await page.evaluate(() => {
    const status = document.querySelector('.lui-pdf-status');
    const watch = new MutationObserver(() => {
      if (status.textContent.startsWith('Preparing page 2')) {
        watch.disconnect(); document.querySelector('[data-action="cancel-pdf"]').click();
      }
    });
    watch.observe(status,{childList:true});
  });
  await page.getByRole('button',{name:'Append 2 pages',exact:true}).click();
  await page.getByRole('dialog').waitFor({state:'hidden'});
  await page.getByRole('button',{name:'Pages, page 1 of 1',exact:true}).waitFor();
  await page.locator('[data-action="leave-board"]').click();
  await page.reload();
  await page.getByRole('button',{name:/^Untitled canvas /}).click();
  await page.getByRole('button',{name:'Pages, page 1 of 1',exact:true}).waitFor();
});
