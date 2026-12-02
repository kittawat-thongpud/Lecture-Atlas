const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createPreviewServer } = require('../preview.cjs');

test('shared folders keep concurrent changes and explicit ungrouping across reloads', async t => {
  const server = createPreviewServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const browser = await chromium.launch({ channel: process.env.LECTURE_BROWSER_CHANNEL });
  t.after(() => browser.close());
  const context = await browser.newContext();
  const pages = await Promise.all([context.newPage(), context.newPage()]);
  const storeUrl = 'http://127.0.0.1:' + server.address().port + '/group-store.js';
  async function openStore(page) {
    await page.goto(storeUrl);
    await page.addScriptTag({ url: new URL('workspace.js', storeUrl).href });
    await page.addScriptTag({ url: storeUrl });
  }
  await Promise.all(pages.map(openStore));
  const [first, second] = pages;
  const countReads = () => first.evaluate(() => window.folderScans);
  await first.evaluate(async () => {
    const getAll = IDBObjectStore.prototype.getAll;
    window.folderScans = 0;
    IDBObjectStore.prototype.getAll = function(...args) {
      if (this.name === 'groups') window.folderScans++;
      return getAll.apply(this,args);
    };
    const snapshot = await lectureGroups.read();
    snapshot.groups.push({id:'unsaved'});
    snapshot.assignments.set('stale','value');
    const repeat = await lectureGroups.read();
    if (repeat.groups.length || repeat.assignments.size) throw Error('Mutated the cached snapshot');
  });
  assert.equal(await countReads(),1);
  const creations = await Promise.allSettled([
    first.evaluate(() => lectureGroups.create(' Algebra  I ', 'pdf')),
    second.evaluate(() => lectureGroups.create('Ａlgebra   i', 'note'))
  ]);
  assert.equal(creations.filter(result => result.status === 'fulfilled').length, 1);
  assert.match(creations.find(result => result.status === 'rejected').reason.message, /already exists/);
  const shared = creations.find(result => result.status === 'fulfilled').value;
  assert.equal(await first.evaluate(async()=>(await lectureGroups.read()).groups[0].id),shared);
  const scansAfterCreation = await countReads();
  await second.evaluate(id=>lectureGroups.update(id,{name:'Shared algebra'}),shared);
  assert.equal(await first.evaluate(async()=>(await lectureGroups.read()).groups[0].name),'Shared algebra');
  assert.equal(await countReads(),scansAfterCreation+1);
  await second.evaluate(id=>lectureGroups.update(id,{name:'Algebra I'}),shared);
  const loose = await first.evaluate(() => lectureGroups.create('Ungroup later'));
  await Promise.all([
    first.evaluate(id => lectureGroups.assign('html', 'same-id', id), shared),
    second.evaluate(id => lectureGroups.assign('note', 'same-id', id), loose)
  ]);
  const pagesToImport = [
    { id: 'book/1', legacyGroup: { id: 'lesson', name: 'Algebra I' } },
    { id: 'book/2', legacyGroup: { id: 'week-2', name: 'Geometry' } },
    { id: 'book/3', legacyGroup: { id: 'week-2', name: 'Geometry' } },
    { id: 'book/4' }
  ];
  await Promise.all(pages.map(page => page.evaluate(records => lectureGroups.ensureCanvasGroups(records), pagesToImport)));
  await Promise.all([
    first.evaluate(() => lectureGroups.assign('canvas', 'book/1', null)),
    second.evaluate(id => lectureGroups.assign('canvas', 'book/2', id), loose)
  ]);
  await assert.rejects(first.evaluate(() => lectureGroups.assign('canvas', 'book/2', 'missing')), /unavailable/);
  await second.evaluate(async id => {
    await lectureGroups.assign('pdf', 'failed-import', id);
    await lectureGroups.unassign('pdf', 'failed-import');
  }, shared);
  await openStore(first);
  const snapshot = await first.evaluate(async records => {
    await lectureGroups.ensureCanvasGroups([...records, {
      id: 'book/5', legacyGroup: { id: 'week-2', name: 'Renamed at source' }
    }]);
    const { groups, assignments } = await lectureGroups.read();
    return { groups, assignments: Object.fromEntries(assignments) };
  }, pagesToImport);
  assert.equal(snapshot.groups.length, 3);
  const geometry = snapshot.groups.find(group => group.name === 'Geometry');
  assert.equal(geometry.scope, 'canvas');
  assert.equal(snapshot.groups.find(group => group.id === loose).scope, 'library');
  assert.deepEqual(snapshot.assignments, {
    'canvas/book/1': null, 'canvas/book/2': loose,
    'canvas/book/3': geometry.id, 'canvas/book/5': geometry.id,
    'html/same-id': shared, 'note/same-id': loose
  });
  const child = await first.evaluate(id => lectureGroups.create('Week', 'library', id), shared);
  const cousin = await second.evaluate(id => lectureGroups.create('Week', 'library', id), loose);
  await assert.rejects(first.evaluate(([id, parentId]) => lectureGroups.update(id, {parentId}), [shared, child]), /outside this folder/);
  await assert.rejects(second.evaluate(([id, parentId]) => lectureGroups.update(id, {parentId}), [cousin, shared]), /already exists/);
  const parents = await first.evaluate(async () => Object.fromEntries((await lectureGroups.read()).groups.map(f => [f.id, f.parentId])));
  assert.equal(parents[shared], null);
  assert.equal(parents[child], shared);
  assert.equal(parents[cousin], loose);
});
