(() => {
  'use strict';
  const formatVersion = 1;
  const excerptLength = 500;
  const syncDelayMs = 180;
  const events = new EventTarget();
  const pending = new Map();
  const scheduled = new Map();
  let database;
  function storage() {
    if (!database) database = new Promise((resolve, reject) => {
      const request = indexedDB.open('lecture-previews', formatVersion);
      request.onupgradeneeded = () => request.result.createObjectStore('copies');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => { database = null; reject(request.error); };
    });
    return database;
  }
  async function access(key, entry) {
    const db = await storage();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('copies', entry === undefined ? 'readonly' : 'readwrite');
      const store = tx.objectStore('copies');
      const request = entry === null ? store.delete(key) : entry ? store.put(entry, key) : store.get(key);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  }

  // A saved revision has one materialized copy. Concurrent consumers share the job.
  function copy(key, version, build) {
    const running = pending.get(key);
    if (running?.version === version) return running.promise;
    const job = { version };
    pending.set(key, job);
    job.promise = (async () => {
      const entry = await access(key).catch(() => null);
      if (entry?.version === version) return entry.value;
      const value = await build();
      if (pending.get(key) === job) await access(key, { version, value }).catch(() => {});
      return value;
    })().finally(() => { if (pending.get(key) === job) pending.delete(key); });
    return job.promise;
  }
  function schedule(key, work) {
    clearTimeout(scheduled.get(key)?.timer);
    const job = { work };
    scheduled.set(key, job);
    job.timer = setTimeout(() => flush(key), syncDelayMs);
  }
  function flush(key) {
    const job = scheduled.get(key);
    if (!job) return;
    clearTimeout(job.timer);
    const current = () => scheduled.get(key) === job;
    job.promise ||= Promise.resolve().then(() => job.work(current))
      .catch(error => console.warn('Preview will retry when requested', error))
      .finally(() => { if (current()) scheduled.delete(key); });
    return job.promise;
  }
  const sourceKey = doc => doc.kind + '/' + doc.id;
  function textCopy(doc) { return doc.kind === 'note' ? (doc.body || '').trimStart().slice(0, excerptLength) : doc.body || ''; }
  async function element(doc, references) {
    if (doc.kind === 'map') return doc.preview(references);
    if (doc.kind === 'note' || doc.kind === 'html') {
      const value = await window.lectureMiniApps.previewBody(doc.id);
      if (!value.trim()) return null;
      if (doc.kind === 'html') return window.lectureHTML.frame(value, false);
      const text = document.createElement('span');
      text.className = 'lc-note-excerpt';
      text.textContent = value;
      return text;
    }
    const value = doc.kind === 'canvas' ? await doc.preview() : await window.lectureMiniApps.pdfThumbnail(doc.id);
    if (!value) return null;
    const image = document.createElement('img');
    image.className = 'lc-thumbnail';
    image.alt = '';
    image.draggable = false;
    image.decoding = 'async';
    image.src = value;
    return image;
  }
  window.lecturePreviews = {
    copy, schedule, flush, element, textCopy, sourceKey,
    forget(key) {
      clearTimeout(scheduled.get(key)?.timer);
      scheduled.delete(key);
      pending.delete(key);
      return access(key, null);
    },
    committed(doc) { events.dispatchEvent(new CustomEvent('commit', { detail: sourceKey(doc) })); },
    published(source, markup) { events.dispatchEvent(new CustomEvent('preview', { detail: { source, markup } })); },
    onPublished(listener) { events.addEventListener('preview', e => listener(e.detail)); },
    onCommit(listener) { events.addEventListener('commit', e => listener(e.detail)); }
  };
})();
