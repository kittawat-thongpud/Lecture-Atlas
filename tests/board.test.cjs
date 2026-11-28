const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createPreviewServer } = require('../preview.cjs');

async function createNote(page, title, body, tag) {
  const button = name => page.getByRole('button', { name, exact: true });
  await button('New').click();
  await button('New note').click();
  await page.getByLabel('Document title').fill(title);
  await page.getByLabel('Note body').fill(body);
  if (tag) {
    await page.getByLabel('Document menu').click();
    await page.getByRole('button', { name: 'Configuration', exact: true }).click();
    await page.getByLabel('Add tag').fill(tag);
    await page.getByLabel('Add tag').press('Enter');
    await page.getByRole('button', { name: 'Done', exact: true }).click();
  }
  await button('Back').click();
  await page.getByRole('button', { name: 'Lecture Atlas home' }).click();
}

async function addReference(page, search, name) {
  await page.getByRole('button', { name: 'Add reference' }).click();
  const picker = page.getByRole('dialog');
  await picker.getByRole('searchbox').fill(search);
  await picker.getByRole('button').filter({ hasText: name }).click();
  await picker.waitFor({ state: 'hidden' });
}

test('Home, Board links and layout, source editing and Library return', async t => {
  const server = createPreviewServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const browser = await chromium.launch({ channel: process.env.LECTURE_BROWSER_CHANNEL });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(8_000);
  const button = name => page.getByRole('button', { name, exact: true });
  const title = 'Lecture mind map';
  await page.goto('http://127.0.0.1:' + server.address().port);
  await createNote(page, 'ตัวกรอง', 'Prior estimate', 'Filter');
  await createNote(page, 'Observation', 'Sensor data');
  await button('New').click();
  await button('New Board').click();
  await page.getByLabel('Board title').fill(title);
  await addReference(page, '#Filter', 'ตัวกรอง');
  await addReference(page, 'Observation', 'Observation');
  const estimate = button('Select ตัวกรอง');
  const observation = button('Select Observation');
  await estimate.click();
  await button('Connect').click();
  await observation.click();
  const edge = page.locator('.lb-links line');
  assert.equal(await edge.count(), 1);

  const before = await estimate.boundingBox();
  await page.mouse.move(before.x + 15, before.y + 15);
  await page.mouse.down();
  await page.mouse.move(before.x + 55, before.y + 100, { steps: 5 });
  await page.mouse.up();
  const after = await estimate.boundingBox();
  assert(after.x > before.x + 30 && after.y > before.y + 70);
  const originalTransform = await estimate.evaluate(node => node.style.transform);
  const touch = await context.newCDPSession(page);
  const second = await observation.boundingBox();
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: second.x + 15, y: second.y + 15 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: second.x + 95, y: second.y + 30 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  assert((await observation.boundingBox()).x > second.x + 60);

  await estimate.click();
  await button('Open').click();
  assert.equal(await page.locator('main[data-screen="map"]').evaluate(node => node.inert), true);
  await page.getByLabel('Note body').fill('Updated estimate');
  await page.locator('.lui-source-backdrop').click({ position: { x: 2, y: 2 } });
  await estimate.getByText('Updated estimate').waitFor();
  await button('Back to Library').click();
  await button('New').waitFor();

  await page.reload();
  await button('Library').click();
  await page.getByLabel('Search Library').fill(title);
  await page.getByRole('button').filter({ hasText: title }).click();
  assert.equal(await estimate.evaluate(node => node.style.transform), originalTransform);
  assert.equal(await edge.count(), 1);
  await estimate.click();
  await button('Connect').click();
  await observation.click();
  assert.equal(await edge.count(), 0);

  await page.setViewportSize({ width: 390, height: 740 });
  const right = await button('Add reference').boundingBox();
  const left = await button('Back to Library').boundingBox();
  assert(right.x + right.width <= 390 && left.x >= 0 && left.y === right.y);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await button('Back to Library').click();
  await page.getByLabel('Search Library').waitFor();
  assert.deepEqual(errors, []);
});
