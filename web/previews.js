(() => {
  'use strict';
  const formatVersion = 1;
  const excerptLength = 500;
  const preferences = window.lectureDeviceSettings;
  const events = new EventTarget();
  const pending = new Map();
  const jobs = new window.lectureWorkspace.KeyedTaskQueue(preferences.number('previewDelayMs'),
    error => console.warn('Preview will retry when requested', error));
  let database;
  function storage() {
    if (!database) database = new Promise((resolve, reject) => {
      const request = indexedDB.open(window.lectureWorkspace.storageName('lecture-previews'), formatVersion);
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
    copy, jobs, element, textCopy,
    get editorIdleMs() { return preferences.number('canvasSaveMs'); },
    schedule(key, render) {
      const editingCanvas = document.querySelector('#lecture-app-ui').dataset.activeScreen === 'canvas';
      jobs.schedule(key, render, preferences.number(editingCanvas ? 'canvasSaveMs' : 'previewDelayMs'));
    },
    forget(key) {
      jobs.cancel(key);
      pending.delete(key);
      return access(key, null);
    },
    published(source, markup) { events.dispatchEvent(new CustomEvent('preview', { detail: { source, markup } })); },
    onPublished(listener) { events.addEventListener('preview', e => listener(e.detail)); }
  };
})();
