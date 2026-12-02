/* Portable source data. Previews are rebuilt from their committed revisions. */
'use strict';
importScripts('canvas-snapshot-blocks.js');
const signature = 'LECTURE-ATLAS/1\n';
const decoder = new TextDecoder('utf-8', {fatal:true});
const schemas = {
  'lecture-canvas': {version:1, stores:{snapshots:null}},
  'lecture-mini-library': {version:2, stores:{documents:'id', catalog:'id', tags:null, files:null}},
  'lecture-library-groups': {version:2, stores:{groups:'id', assignments:null, legacyGroups:null, trash:'id'}}
};
const boardKey = 'lecture-mind-map-v1/';
const canvasKey = 'lecture-board-library-v1';
const request = req => new Promise((resolve,reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
const done = tx => new Promise((resolve,reject) => {
  tx.oncomplete = resolve;
  tx.onabort = () => reject(tx.error || Error('Storage transaction interrupted.'));
});
function openDatabase(profile, name, create) {
  const schema = schemas[name];
  const req = indexedDB.open(profile + name, schema.version);
  req.onupgradeneeded = () => {
    if (!create) { req.transaction.abort(); return; }
    for (const [key, keyPath] of Object.entries(schema.stores)) {
      const store = req.result.createObjectStore(key, keyPath ? {keyPath} : undefined);
      if (key === 'catalog') store.createIndex('kind','kind');
      if (key === 'groups') store.createIndex('nameKey','nameKey',{unique:true});
      if (key === 'assignments') store.createIndex('destination','');
    }
  };
  return request(req);
}
async function checksum(blob) {
  const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,'0')).join('');
}
async function exportFile(profile, local) {
  const tables = {}, blobs = [], binaries = [];
  const present = new Set((await indexedDB.databases()).map(db => db.name));
  // Only folder artwork, PDF files and other binary attachments need external payloads.
  function encode(value) {
    if (value instanceof Blob) {
      const i = blobs.push(value) - 1;
      return {$atlasBlob:i};
    }
    if (Array.isArray(value)) return value.map(encode);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k,v]) => [k,encode(v)]));
    return value;
  }
  for (const [name, schema] of Object.entries(schemas)) {
    const tablesForDb = tables[name] = {};
    const stores = Object.keys(schema.stores);
    for (const store of stores) tablesForDb[store] = [];
    if (!present.has(profile + name)) continue;
    const db = await openDatabase(profile,name,false);
    try {
      const tx = db.transaction(stores);
      const complete = done(tx);
      for (const store of stores) {
        const cursor = tx.objectStore(store).openCursor();
        cursor.onsuccess = () => {
          const row = cursor.result;
          if (!row) return;
          if (!(store === 'files' && String(row.key).startsWith('thumbnail/'))) {
            tablesForDb[store].push([row.key, encode(row.value)]);
          }
          row.continue();
        };
      }
      await complete;
    } finally { db.close(); }
  }
  // The portable format stays compatible with readers that expect one JSON snapshot.
  const snapshots = tables['lecture-canvas'].snapshots;
  const root = snapshots.find(([key]) => key === canvasKey);
  const blocks = self.lectureSnapshotBlocks;
  if (root?.[1]?.format === blocks.format) {
    const records = new Map(snapshots);
    const count = root[1].count;
    root[1] = blocks.join(Array.from({length:count},(_,i) => records.get(blocks.key(i))),count);
    tables['lecture-canvas'].snapshots = snapshots.filter(([key]) => !String(key).startsWith(blocks.prefix));
  }
  for (const blob of blobs) binaries.push({size:blob.size,type:blob.type,hash:await checksum(blob)});
  const meta = new Blob([JSON.stringify({tables,local,binaries})]);
  const header = signature + meta.size + '\n' + await checksum(meta) + '\n';
  return new Blob([header,meta,...blobs], {type:'application/octet-stream'});
}
function invalid() { throw Error('This backup is damaged or uses an unsupported format.'); }
function checkSources(tables, local) {
  const mini = tables['lecture-mini-library'];
  const files = new Set(mini.files.map(([id]) => id));
  const catalog = new Map(mini.catalog);
  for (const [key, doc] of mini.documents) {
    if (doc?.id !== key || !['note','pdf','html'].includes(doc.kind) || !Array.isArray(doc.tags) ||
        catalog.get(key)?.kind !== doc.kind || (doc.kind === 'pdf' && !files.has(key))) invalid();
  }
  const locals = new Map(local);
  if (locals.size !== local.length) invalid();
  for (const [key,value] of locals) {
    if (typeof value !== 'string') invalid();
    if (key.startsWith(boardKey)) {
      const board = JSON.parse(value);
      if (boardKey + board?.id !== key || !Array.isArray(board.nodes) || !Array.isArray(board.links)) invalid();
    } else if (key !== canvasKey) invalid();
  }
  let canvas = locals.get(canvasKey);
  if (!canvas || canvas === 'indexeddb:lecture-canvas-v1') {
    const stored = new Map(tables['lecture-canvas'].snapshots).get(canvasKey);
    if (!stored && canvas) invalid();
    canvas = stored;
  }
  if (canvas && !Array.isArray(JSON.parse(canvas)?.notebooks)) invalid();
}
async function parseFile(file) {
  const headerText = await file.slice(0,128).text();
  const match = /^LECTURE-ATLAS\/1\n(\d+)\n([0-9a-f]{64})\n/.exec(headerText);
  if (!match) invalid();
  const start = match[0].length, length = Number(match[1]);
  if (!Number.isSafeInteger(length) || length <= 0 || length > file.size - start) invalid();
  const manifest = file.slice(start,start + length);
  if (await checksum(manifest) !== match[2]) invalid();
  const {tables, local, binaries} = JSON.parse(decoder.decode(await manifest.arrayBuffer()));
  if (!tables || !Array.isArray(local) || !Array.isArray(binaries)) invalid();
  const blobs = [];
  let offset = start + length;
  for (const {size,type,hash} of binaries) {
    if (!Number.isSafeInteger(size) || size < 0 || size > file.size-offset || typeof type !== 'string') invalid();
    const blob = file.slice(offset,offset + size,type);
    if (await checksum(blob) !== hash) invalid();
    blobs.push(blob);
    offset += size;
  }
  if (offset !== file.size) invalid();
  function decode(value) {
    if (Array.isArray(value)) return value.map(decode);
    if (!value || typeof value !== 'object') return value;
    if (Object.hasOwn(value,'$atlasBlob')) {
      if (!Number.isInteger(value.$atlasBlob) || !blobs[value.$atlasBlob]) invalid();
      return blobs[value.$atlasBlob];
    }
    return Object.fromEntries(Object.entries(value).map(([k,v]) => [k,decode(v)]));
  }
  for (const [name,schema] of Object.entries(schemas)) {
    for (const key of Object.keys(schema.stores)) {
      if (!Array.isArray(tables[name]?.[key])) invalid();
      tables[name][key] = decode(tables[name][key]);
    }
  }
  checkSources(tables, local);
  return {tables,local};
}
async function stageFile(file, profile) {
  const {tables,local} = await parseFile(file);
  // Keep large Canvas snapshots out of the small synchronous store on the new device.
  for (const entry of local) {
    if (entry[0] === canvasKey && entry[1] !== 'indexeddb:lecture-canvas-v1') {
      const snapshots = tables['lecture-canvas'].snapshots.filter(([key]) => key !== canvasKey);
      snapshots.push([canvasKey,entry[1]]);
      tables['lecture-canvas'].snapshots = snapshots;
      entry[1] = 'indexeddb:lecture-canvas-v1';
    }
  }
  for (const [name,schema] of Object.entries(schemas)) {
    const db = await openDatabase(profile,name,true);
    try {
      const tx = db.transaction(Object.keys(schema.stores),'readwrite'), complete = done(tx);
      try {
        for (const [store,keyPath] of Object.entries(schema.stores)) {
          const target = tx.objectStore(store);
          for (const [key,value] of tables[name][store]) {
            if (keyPath && value?.[keyPath] !== key) invalid();
            if (keyPath) target.add(value); else target.add(value,key);
          }
        }
      } catch (error) { tx.abort(); await complete.catch(() => {}); throw error; }
      await complete;
    } finally { db.close(); }
  }
  return local;
}
self.onmessage = async ({data}) => {
  try {
    const result = data.action === 'export' ? await exportFile(data.profile,data.local) : await stageFile(data.file,data.profile);
    self.postMessage({result});
  } catch (error) { self.postMessage({error:error.message}); }
};
