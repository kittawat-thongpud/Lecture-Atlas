const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');

function workspace(groups) {
  const window = {lectureGroups: groups};
  const source = readFileSync(require.resolve('../web/workspace.js'), 'utf8');
  runInNewContext(source, {window, EventTarget, CustomEvent, clearTimeout, setTimeout});
  return window.lectureWorkspace;
}

function signal() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise, resolve};
}

test('preview work coalesces per key and a slow document does not block another', async () => {
  const {KeyedTaskQueue} = workspace();
  const errors = [], updates = [];
  const queue = new KeyedTaskQueue(1000, error => errors.push(error.message));
  const entered = signal(), release = signal();
  queue.schedule('a', async current => {
    entered.resolve();
    await release.promise;
    if (current()) updates.push('stale');
  });
  const running = queue.flush('a');
  await entered.promise;
  queue.schedule('a', () => updates.push('superseded'));
  queue.schedule('a', current => { if (current()) updates.push('latest'); });
  assert.equal(queue.flush('a'), running);
  queue.schedule('b', () => updates.push('independent'));
  await queue.flush('b');
  assert.deepEqual(updates, ['independent']);
  release.resolve();
  await running;
  assert.deepEqual(updates, ['independent', 'latest']);
  assert.deepEqual(errors, []);
});

test('cancel invalidates a running publisher and errors leave the key reusable', async () => {
  const {KeyedTaskQueue} = workspace();
  const errors = [], writes = [];
  const queue = new KeyedTaskQueue(1000, (error, key) => errors.push([key, error.message]));
  const entered = signal(), release = signal();
  queue.schedule('page', async current => {
    entered.resolve();
    await release.promise;
    if (current()) writes.push('deleted');
  });
  const running = queue.flush('page');
  await entered.promise;
  queue.schedule('page', () => writes.push('pending'));
  queue.cancel('page');
  release.resolve();
  await running;
  queue.schedule('page', () => { throw new Error('disk full'); });
  await queue.flush('page');
  queue.schedule('page', () => writes.push('recovered'));
  await queue.flush('page');
  assert.deepEqual(errors, [['page', 'disk full']]);
  assert.deepEqual(writes, ['recovered']);
});

test('reference lookup groups unique typed IDs by owner and deletion notifies after both writes', async () => {
  const log = [];
  const {documents, parseKey, sourceKey} = workspace({unassign: async (kind, id) => log.push('unassign ' + id)});
  const lookups = [];
  const note = {kind:'note', id:'one'}, html = {kind:'html', id:'one'};
  const canvas = {kind:'canvas', id:'book/1'};
  const textOwner = {
    referenceable: true,
    async find(refs) { lookups.push(Array.from(refs, sourceKey)); return refs; },
    async remove(id) {
      if (id === 'blocked') throw new Error('write failed');
      log.push('delete ' + id);
    }
  };
  documents.register(['note', 'html'], textOwner);
  documents.register(['canvas'], {...textOwner});
  documents.register(['map'], {referenceable:false});
  const found = await documents.resolveReferences([note, canvas, note, html, {kind:'map', id:'one'}, {kind:'missing', id:'two'}]);
  assert.deepEqual(lookups, [['note/one', 'html/one'], ['canvas/book/1']]);
  assert.deepEqual([...found.keys()].sort(), ['canvas/book/1', 'html/one', 'note/one']);
  assert.equal(parseKey(sourceKey(canvas)).id, canvas.id);
  const stop = documents.onChange(change => log.push([change.type, change.key, change.pageId]));
  await assert.rejects(documents.remove({kind:'note', id:'blocked'}), /write failed/);
  documents.saved(canvas, 'book/1/pages/2');
  await documents.remove(note);
  stop();
  documents.saved(html);
  assert.deepEqual(log, [['saved', 'canvas/book/1', 'book/1/pages/2'], 'delete one', 'unassign one', ['removed', 'note/one', undefined]]);
});

test('drawing pauses scheduled Canvas and Board previews and resumes only current revisions', async () => {
  const {KeyedTaskQueue} = workspace();
  const updates = [], resumed = signal();
  const queue = new KeyedTaskQueue(0, assert.fail);
  queue.schedule('board',()=>updates.push('stale'));
  queue.pause();
  queue.schedule('board',()=> { updates.push('latest'); resumed.resolve(); });
  queue.schedule('canvas',()=>updates.push('cancelled'));
  queue.cancel('canvas');
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.deepEqual(updates,[]);
  queue.schedule('explicit',()=>updates.push('requested'));
  await queue.flush('explicit');
  queue.resume();
  await resumed.promise;
  assert.deepEqual(updates,['requested','latest']);
});
