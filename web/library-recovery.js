(() => {
  'use strict';
  const {profile,profileKey} = window.lectureWorkspace;
  const trash = document.querySelector('#library-trash'), backup = document.querySelector('#library-backup');
  const groups = window.lectureGroups;
  const ledger = 'lecture.library-restore-journal';
  const libraryKey = key => key === 'lecture-board-library-v1' || key.startsWith('lecture-mind-map-v1/');
  const localKeys = prefix => Object.keys(localStorage).filter(key =>
    key.startsWith(prefix) && libraryKey(key.slice(prefix.length)));
  const lock = job => navigator.locks.request('lecture-library-recovery', job);
  const status = (dialog, text) => { dialog.querySelector('[role=status]').textContent = text; };
  const button = (label, callback) => {
    const el = document.createElement('button');
    el.className = 'lui-quiet'; el.type = 'button'; el.textContent = label; el.onclick = callback;
    return el;
  };
  let trashTicket = 0;
  async function showEntries() {
    const ticket = ++trashTicket, items = trash.querySelector('.lt-items');
    const entries = await groups.trashEntries();
    if (ticket !== trashTicket || !trash.open) return;
    items.replaceChildren();
    if (!entries.length) items.textContent = 'Trash is empty.';
    for (const entry of entries) {
      const row = document.createElement('div'), name = document.createElement('strong');
      row.className = 'lt-row'; name.textContent = entry.title;
      async function finish(restore) {
        for (const control of row.querySelectorAll('button')) control.disabled = true;
        try {
          if (restore) await groups.restore(entry.id); else await groups.purge(entry.id);
          await window.lectureCatalog.render();
          await showEntries();
          status(trash, restore ? 'Restored to Library.' : 'Permanently deleted.');
        } catch (error) {
          status(trash, error.message);
          for (const control of row.querySelectorAll('button')) control.disabled = false;
        }
      }
      const restore = button('Restore', () => finish(true));
      restore.setAttribute('aria-label','Restore ' + entry.title);
      const remove = button('Delete permanently…', () => {
        row.replaceChildren(name, document.createTextNode('This cannot be undone.'),
          button('Cancel', showEntries), button('Delete permanently', () => finish(false)));
      });
      row.append(name, restore, remove);
      items.append(row);
    }
  }
  document.querySelector('#open-trash').onclick = () => {
    status(trash,'');
    window.lecturePanels.showDialog(trash);
    showEntries().catch(error => status(trash,error.message));
  };
  for (const panel of [trash,backup]) panel.querySelector('[data-close]').onclick = () => panel.close();

  function runWorker(message, signal) {
    signal.throwIfAborted();
    return new Promise((resolve,reject) => {
      const worker = new Worker('library-archive-worker.js');
      function finish(callback, value) {
        worker.terminate();
        signal.removeEventListener('abort', abort);
        callback(value);
      }
      const abort = () => finish(reject, new DOMException('Cancelled','AbortError'));
      signal.addEventListener('abort',abort,{once:true});
      worker.onmessage = ({data}) => data.error ? finish(reject,Error(data.error)) : finish(resolve,data.result);
      worker.onerror = event => finish(reject,Error(event.message || 'Backup processing failed.'));
      worker.postMessage(message);
    });
  }
  async function drain() {
    await Promise.all([window.lectureCanvas.ready,window.lectureMiniApps.whenSaved()]);
    const saved = await window.lectureCanvas.whenSaved();
    if (saved?.persisted === false || window.lectureBoard.hasUnsaved()) throw Error('Save the pending edits before continuing.');
  }
  function active() { return localStorage.getItem(profileKey) || ''; }
  async function discard(prefix) {
    if (prefix === active()) return;
    for (const key of localKeys(prefix)) localStorage.removeItem(key);
    localStorage.removeItem(prefix + 'lecture-mini-pending-v1');
    await Promise.all(['lecture-canvas','lecture-mini-library','lecture-library-groups','lecture-previews'].map(name =>
      new Promise((resolve,reject) => {
        const req = indexedDB.deleteDatabase(prefix + name);
        req.onsuccess = resolve; req.onerror = () => reject(req.error);
      })));
  }
  async function recover() {
    const value = localStorage.getItem(ledger);
    if (!value) return;
    const {previous, next} = JSON.parse(value);
    await discard(active() === next ? previous : next);
    localStorage.removeItem(ledger);
  }
  // An interrupted import leaves the original profile active. A committed import
  // retires its previous profile after reload, when old database handles are closed.
  if (localStorage.getItem(ledger)) lock(recover).catch(() => {});
  window.addEventListener('storage', event => {
    if (event.key === profileKey && active() !== profile) location.reload();
  });
  async function exportFile(signal) {
    await drain();
    const local = localKeys(profile).map(key => [key.slice(profile.length),localStorage.getItem(key)]);
    return runWorker({action:'export',profile,local},signal);
  }
  async function restoreFile(file, signal) {
    await recover();
    await drain();
    const next = 'atlas-' + crypto.randomUUID() + '/';
    localStorage.setItem(ledger, JSON.stringify({previous:profile,next}));
    try {
      const local = await runWorker({action:'restore',profile:next,file},signal);
      signal.throwIfAborted();
      for (const [key,value] of local) localStorage.setItem(next + key,value);
      if (active() !== profile) throw Error('The current Library changed. Reopen it and try again.');
      localStorage.setItem(profileKey,next);
    } catch (error) { await recover(); throw error; }
    location.reload();
  }
  const file = backup.querySelector('input'), picker = backup.querySelector('[data-import]');
  const save = backup.querySelector('[data-export]');
  let selected, task;
  async function run(message, job) {
    if (task) return;
    const controller = task = new AbortController();
    picker.disabled = save.disabled = true;
    status(backup,message);
    try {
      await lock(async () => {
        controller.signal.throwIfAborted();
        if (active() !== profile) throw Error('Reopen the active Library first.');
        await job(controller.signal);
      });
    } catch (error) {
      if (!controller.signal.aborted) status(backup,error.message || 'Could not finish the backup.');
    } finally { task = null; picker.disabled = save.disabled = false; }
  }
  function openBackup() {
    selected = null; file.value = ''; picker.textContent = 'Restore from file';
    status(backup,'');
    window.lecturePanels.showDialog(backup);
  }
  backup.addEventListener('close', () => task?.abort());
  save.onclick = () => run('Preparing backup…', async signal => {
    const blob = await exportFile(signal);
    const date = new Date().toISOString().slice(0,10);
    const result = await window.lectureOutput.saveFile(blob,'Lecture Atlas ' + date + '.atlas',signal,backup);
    status(backup,result === 'cancelled' ? 'Save cancelled.' : 'Backup prepared.');
  });
  picker.onclick = () => selected ? run('Checking and restoring backup…', signal => restoreFile(selected,signal)) : file.click();
  file.onchange = () => {
    selected = file.files[0];
    if (!selected) return;
    status(backup,'Replace this Library with “' + selected.name + '”? Save a backup first to keep your current Library.');
    picker.textContent = 'Replace Library';
  };
  window.lectureRecovery = {openBackup};
})();
