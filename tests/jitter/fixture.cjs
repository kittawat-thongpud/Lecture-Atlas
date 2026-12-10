// Seed only an empty test Library or a previous run of this benchmark.
async function seed({ pdf, strokes, points, dense = false }) {
  const key = 'lecture-board-library-v1';
  await window.lectureCanvas.ready;
  const minis = await window.lectureMiniApps.catalog();
  const groups = await window.lectureGroups.read();
  const existing = await window.lectureCanvasStorage.read();
  if (minis.some(doc => !doc.id.startsWith('jitter-')) ||
      window.lectureBoard.catalog().some(doc => doc.id !== 'jitter-map') ||
      existing?.notebooks?.some(book => book.id !== 'jitter-book') ||
      groups.groups.some(folder => !folder.id.startsWith('jitter-'))) {
    throw Error('Use a fresh benchmark profile. This Library already contains other documents or folders.');
  }
  const ink = [];
  for (let i = 0; i < strokes; i++) {
    const x = 220 + (i * 83) % 3200, y = 350 + (i * 47) % 3250;
    const samples = [];
    for (let j = 0; j < points; j++) {
      samples.push(x + 4 * j, Math.round(y + 22 * Math.sin(j / 7 + i)), 100 + (j * 3) % 140);
    }
    if (dense) {
      for (let j=0; j<samples.length; j+=3) {
        samples[j] += Math.sin(i+j);
        samples[j+1] += Math.cos(i+j);
      }
    }
    ink.push({ tool: ['pen', 'pen', 'pencil', 'brush'][i % 4], color: '#26498c',
      width: 3, opacity: 100, points: samples });
  }
  const details = {};
  for (const [i, name] of ['Empty', 'Inked'].entries()) {
    details[i + 1] = { name, paper: 'blank', extraPages: [{id: 'second', paper: 'blank'}] };
  }
  const snapshot = JSON.stringify({ notebooks: [{ id: 'jitter-book', name: 'Benchmark', selected: 1,
    groups: [{ boards: [1, 2] }], details }], ink: [['jitter-book/2', ink]] });
  if (dense) await window.lectureCanvasStorage.write(snapshot);
  else localStorage.setItem(key,snapshot);
  const now = Date.now();
  const ref = { id: 'jitter-ref', kind: 'canvas', ref: 'jitter-book/2', x: 90, y: 100 };
  localStorage.setItem('lecture-mind-map-v1/jitter-map', JSON.stringify({id:'jitter-map', title:'Bench Board',
    createdAt:now, updatedAt:now, tags:[], nodes:[ref], links:[]}));
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('lecture-mini-library', 2);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    const blob = new Blob([Uint8Array.from(atob(pdf), ch => ch.charCodeAt(0))], {type:'application/pdf'});
    const tx = db.transaction(['documents','files','catalog'], 'readwrite');
    for (const kind of ['pdf','html','note']) {
      const doc = {id: 'jitter-' + kind, kind, title:'Bench ' + kind, createdAt:now, updatedAt:now, tags:[]};
      if (kind === 'pdf') {
        Object.assign(doc, {pages:2, page:1});
        tx.objectStore('files').put(blob, doc.id);
      } else {
        doc.body = kind === 'html' ? '<h2>Lecture notes</h2><p>Benchmark document.</p>' : 'Lecture notes for the timing benchmark.';
        tx.objectStore('files').put(doc.body, 'text-preview/' + doc.id);
      }
      tx.objectStore('documents').put(doc);
      tx.objectStore('catalog').put(doc);
    }
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
  } finally { db.close(); }
}
module.exports = { seed };
