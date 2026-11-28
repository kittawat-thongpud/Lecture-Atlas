const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { chromium } = require('playwright');
const { createPreviewServer } = require('../preview.cjs');

async function serve(t, server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return 'http://127.0.0.1:' + server.address().port;
}

function courseSite() {
  const resources = new Map([
    ['/lecture/site.css', ['text/css', 'h1 { color: rgb(28, 99, 142); }']],
    ['/lecture/lesson.js', ['text/javascript', `
      fetch('example.json').then(response => response.json()).then(example => {
        document.querySelector('#topic').textContent = example.topic;
      });
    `]],
    ['/lecture/example.json', ['application/json', '{"topic":"Kalman filter"}']],
    ['/lecture/plot.svg', ['image/svg+xml',
      '<svg xmlns="http://www.w3.org/2000/svg" width="47" height="23"><rect width="47" height="23" fill="teal"/></svg>']],
    ['/lecture/next.html', ['text/html', '<!doctype html><h1>Worked example</h1>']]
  ]);
  return http.createServer((request, response) => {
    const asset = resources.get(request.url);
    if (!asset) { response.writeHead(404).end(); return; }
    response.writeHead(200, {
      'Content-Type': asset[0] + '; charset=utf-8',
      ...(asset[0] === 'application/json' && { 'Access-Control-Allow-Origin': '*' }),
      'Cache-Control': 'no-store'
    });
    response.end(asset[1]);
  });
}

function lectureHtml(base) {
  return `<!doctype html>
<html lang="th">
  <head>
    <meta charset="utf-8">
    <title>Signals lesson</title>
    <base href="${base}/lecture/">
    <link rel="stylesheet" href="site.css">
    <script src="lesson.js" defer></script>
    <script>function showAnswer(button) { button.textContent = 'Answer: 42'; }</script>
  </head>
  <body>
    <h1>สัญญาณ</h1>
    <img alt="Signal plot" src="plot.svg">
    <output id="topic">Waiting for data</output>
    <button type="button" onclick="showAnswer(this)">Show answer</button>
    <a href="next.html">Next example</a>
  </body>
</html>`;
}

test('authored HTML loads external resources and stays interactive when reopened from a Board', async t => {
  const app = await serve(t, createPreviewServer());
  const course = await serve(t, courseSite());
  const browser = await chromium.launch({ channel: process.env.LECTURE_BROWSER_CHANNEL });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  page.setDefaultTimeout(8_000);
  const button = name => page.getByRole('button', { name, exact: true });
  const source = page.getByLabel('HTML source', { exact: true });
  const preview = page.frameLocator('[data-screen="mini"] iframe[title="HTML preview"]');
  const html = lectureHtml(course);
  const title = 'Signals handout';
  await page.goto(app);
  await button('New').click();
  await button('New HTML').click();
  await page.getByLabel('Document title').fill(title);
  await source.fill('<p>Draft</p>');
  await source.fill(html);

  await preview.getByText('Kalman filter', { exact: true }).waitFor();
  const heading = preview.getByRole('heading', { name: 'สัญญาณ' });
  assert.deepEqual(await heading.evaluate(el => ({
    doctype: document.doctype?.name,
    mode: document.compatMode,
    language: document.documentElement.lang,
    title: document.title,
    color: getComputedStyle(el).color,
    base: document.baseURI
  })), {
    doctype: 'html', mode: 'CSS1Compat', language: 'th', title: 'Signals lesson',
    color: 'rgb(28, 99, 142)', base: course + '/lecture/'
  });
  assert.equal(await preview.getByAltText('Signal plot').evaluate(async img => {
    await img.decode(); return img.naturalWidth;
  }), 47);
  await preview.getByRole('button', { name: 'Show answer' }).click();
  await preview.getByRole('button', { name: 'Answer: 42' }).waitFor();
  await preview.getByRole('link', { name: 'Next example' }).click();
  await preview.getByRole('heading', { name: 'Worked example' }).waitFor();
  assert.equal(await source.inputValue(), html);
  assert.equal(new URL(page.url()).origin, app);
  await button('Reload HTML preview').click();
  await preview.getByText('Kalman filter', { exact: true }).waitFor();
  await preview.getByRole('link', { name: 'Next example' }).click();
  await preview.getByRole('heading', { name: 'Worked example' }).waitFor();
  await button('Back').click();
  await button('Lecture Atlas home').click();
  await page.getByRole('heading', { name: 'Library', exact: true }).waitFor();
  assert(!page.frames().some(frame => frame.url() === course + '/lecture/next.html'),
    'leaving the editor releases its external page');
  await page.reload();

  await button('New').click();
  await button('New Board').click();
  await button('Add reference').click();
  const picker = page.getByRole('dialog');
  await picker.getByRole('searchbox').fill(title);
  await picker.getByRole('button').filter({ hasText: title }).click();
  const card = button('Select ' + title);
  const thumbnail = card.frameLocator('iframe');
  const image = thumbnail.getByAltText('Signal plot');
  assert.equal(await image.evaluate(async img => { await img.decode(); return img.naturalHeight; }), 23);
  assert.equal(await thumbnail.getByRole('heading').evaluate(el => getComputedStyle(el).color), 'rgb(28, 99, 142)');
  await thumbnail.getByText('Waiting for data', { exact: true }).waitFor();
  await card.click();
  await button('Open').click();
  assert.equal(await source.inputValue(), html);
  await preview.getByText('Kalman filter', { exact: true }).waitFor();
  await preview.getByRole('button', { name: 'Show answer' }).click();
  await preview.getByRole('button', { name: 'Answer: 42' }).waitFor();
  await source.fill(html.replace('สัญญาณ', 'ค่าเฉลี่ย'));
  await button('Back').click();
  await thumbnail.getByRole('heading', { name: 'ค่าเฉลี่ย' }).waitFor();
  assert.equal(await page.locator('#lecture-app-ui').getAttribute('data-active-screen'), 'map');
});
