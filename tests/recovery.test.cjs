const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');
const {createPreviewServer} = require('../preview.cjs');

test('portable backup verifies before replacing the Library and round-trips ink, binary files, folders, Board links and Trash', async t => {
  const server = createPreviewServer();
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const browser = await chromium.launch({channel:process.env.LECTURE_BROWSER_CHANNEL});
  t.after(() => browser.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function newLibrary() {
    const page = await (await browser.newContext()).newPage();
    page.setDefaultTimeout(9000);
    await page.goto(origin);
    return page;
  }
  const btn = (page,name) => page.getByRole('button',{name,exact:true});
  const create = async (page,name) => { await btn(page,'New').click(); await btn(page,name).click(); };
  const backup = async page => { await btn(page,'Upload').click(); await btn(page,'Library backup…').click(); };
  const source = await newLibrary();
  await create(source,'New Canvas');
  await source.mouse.move(290,300); await source.mouse.down(); await source.mouse.move(430,380,{steps:8}); await source.mouse.up();
  await source.locator('[data-action="leave-board"]').click();
  await create(source,'New Board'); await btn(source,'Add reference').click();
  await source.getByRole('dialog').getByRole('button').filter({hasText:'Untitled canvas'}).click();
  await btn(source,'Back to Library').click();
  await btn(source,'Upload').click();
  const choose = source.waitForEvent('filechooser');
  await btn(source,'PDF document').click();
  const fixture = path.join(__dirname,'fixtures','two-pages.pdf');
  await (await choose).setFiles(fixture);
  await btn(source,'Back').click();
  await create(source,'New note'); await source.getByLabel('Note body').fill('Original note'); await btn(source,'Back').click();
  const ids = await source.evaluate(async () => {
    const docs = Object.fromEntries((await lectureWorkspace.documents.list()).map(doc=>[doc.kind,doc.id]));
    const folder = await lectureGroups.create('Lectures');
    await lectureGroups.assign('pdf',docs.pdf,folder);
    await lectureGroups.update(folder,{cover:{image:new Blob(['cover bytes'],{type:'image/png'})}});
    await lectureGroups.moveToTrash({kind:'note',id:docs.note,title:'Untitled note'});
    return {...docs,folder};
  });
  await source.evaluate(async () => {
    const canvas = await lectureCanvasStorage.read();
    canvas.large = 'lecture'.repeat(60000);
    await lectureCanvasStorage.write(JSON.stringify(canvas));
  });
  await backup(source);
  const downloading = source.waitForEvent('download');
  await btn(source,'Save backup').click();
  const bytes = await fs.readFile(await (await downloading).path());
  const target = await newLibrary();
  await create(target,'New HTML'); await btn(target,'Back').click(); await backup(target);
  const file = target.locator('#library-backup input[type=file]');
  const load = async buffer => {
    await file.setInputFiles({name:'course.atlas',mimeType:'application/octet-stream',buffer});
    await btn(target,'Replace Library').click();
  };
  await load(bytes.subarray(0,bytes.length-1));
  await target.getByText(/damaged or uses an unsupported format/).waitFor();
  assert.deepEqual(await target.evaluate(async () => (await lectureWorkspace.documents.list()).map(d=>d.kind)),['html']);
  await target.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === lectureWorkspace.profileKey) {
        Storage.prototype.setItem = write;
        throw new DOMException('Insufficient space to switch Libraries.','QuotaExceededError');
      }
      return write.call(this,key,value);
    };
  });
  await load(bytes);
  await target.getByText('Insufficient space to switch Libraries.').waitFor();
  assert.deepEqual(await target.evaluate(async () => ({
    documents:(await lectureWorkspace.documents.list()).map(d=>d.kind),
    staged:(await indexedDB.databases()).filter(db=>db.name.startsWith('atlas-')).map(db=>db.name),
    journal:localStorage.getItem('lecture.library-restore-journal')
  })),{documents:['html'],staged:[],journal:null});
  await Promise.all([target.waitForEvent('domcontentloaded'),load(bytes)]);
  await btn(target,'Trash').click(); await btn(target,'Restore Untitled note').click();
  await target.getByText('Trash is empty.',{exact:true}).waitFor(); await btn(target,'Close').click();
  const restored = await target.evaluate(async ids => {
    const docs = await lectureWorkspace.documents.list(), folders = await lectureGroups.read();
    const canvas = await lectureCanvasStorage.read();
    const req = indexedDB.open(lectureWorkspace.storageName('lecture-mini-library'));
    const db = await new Promise(resolve => req.onsuccess = () => resolve(req.result));
    const get = db.transaction('files').objectStore('files').get(ids.pdf);
    const blob = await new Promise(resolve => get.onsuccess = () => resolve(get.result));
    db.close();
    return {ids:Object.fromEntries(docs.map(doc=>[doc.kind,doc.id])), ink:canvas.ink[0][1].length,
      large:canvas.large.length, pdf:Array.from(new Uint8Array(await blob.arrayBuffer())),note:await lectureMiniApps.noteBody(ids.note),
      parent:folders.assignments.get('pdf/'+ids.pdf), cover:await folders.groups[0].cover.image.text()};
  },ids);
  const {folder,...documents} = ids;
  assert.deepEqual(restored.ids,documents);
  assert.equal(restored.parent,folder); assert.equal(restored.ink,1);
  assert.equal(restored.large,420000);
  assert.equal(restored.cover,'cover bytes'); assert.equal(restored.note,'Original note');
  assert.deepEqual(Buffer.from(restored.pdf),await fs.readFile(fixture));
  await target.locator('.lc-doc[data-item-kind=map] .lc-doc-open').click();
  await btn(target,'Select Untitled canvas').click(); await btn(target,'Open').click();
  await target.locator('[data-action="leave-board"]').waitFor();
});
