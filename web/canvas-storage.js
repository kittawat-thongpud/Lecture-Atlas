// Preserve the existing browser notebook key. Large illustrated notebooks use IndexedDB.
(() => {
  const key = 'lecture-board-library-v1';
  const localKey = window.lectureWorkspace.storageName(key);
  const pointer = 'indexeddb:lecture-canvas-v1';
  // Keep multi-page ink and images off synchronous localStorage writes.
  const inlineSnapshotLimit = 256 * 1024;
  const blocks = globalThis.lectureSnapshotBlocks;
  let committed;
  let opening;
  function database() {
    opening ||= new Promise((resolve, reject) => {
      const request = indexedDB.open(window.lectureWorkspace.storageName('lecture-canvas'), 1);
      request.onupgradeneeded = () => request.result.createObjectStore('snapshots');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => { opening = null; reject(request.error); };
    });
    return opening;
  }
  window.lectureCanvasStorage = {
    async readPageImage(id) {
      const db = await database();
      return new Promise((resolve, reject) => {
        const read = db.transaction('snapshots').objectStore('snapshots').get('board-image/' + id);
        read.onsuccess = () => resolve(read.result);
        read.onerror = () => reject(read.error);
      });
    },
    async writePageImage(id, data) {
      const db = await database();
      return new Promise((resolve, reject) => {
        const tx = db.transaction('snapshots', 'readwrite');
        tx.objectStore('snapshots').put(data, 'board-image/' + id);
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
    },
    async read() {
      let value;
      try { value = localStorage.getItem(localKey); } catch { /* Storage disabled by the host. */ }
      if (value && value !== pointer) return JSON.parse(value);
      const db = await database();
      return new Promise((resolve, reject) => {
        const store = db.transaction('snapshots').objectStore('snapshots');
        const request = store.get(key);
        request.onsuccess = () => {
          const head = request.result;
          if (head?.format !== blocks.format) {
            try { resolve(JSON.parse(head || 'null')); } catch (error) { reject(error); }
            return;
          }
          const records = store.getAll(IDBKeyRange.bound(blocks.key(0),blocks.key(head.count-1)));
          records.onerror = () => reject(records.error);
          records.onsuccess = () => {
            try {
              const json = blocks.join(records.result,head.count);
              const state = JSON.parse(json);
              committed = {revision:head.revision,values:records.result};
              resolve(state);
            } catch (error) { reject(error); }
          };
        };
        request.onerror = () => reject(request.error);
      });
    },
    async write(snapshot) {
      const parts = Array.isArray(snapshot) ? snapshot : null;
      const length = parts ? parts.reduce((sum,part)=>sum+part.length,0) : snapshot.length;
      const json = () => parts ? parts.join('') : snapshot;
      let previous;
      try { previous = localStorage.getItem(localKey); } catch {}
      if (previous !== pointer && length <= inlineSnapshotLimit) {
        try { localStorage.setItem(localKey, json()); return; } catch { /* Try IndexedDB. */ }
      }
      try {
        const db = await database();
        const values = parts || blocks.split(snapshot);
        await new Promise((resolve, reject) => {
          const tx = db.transaction('snapshots', 'readwrite');
          const store = tx.objectStore('snapshots');
          const read = store.get(key);
          const revision = crypto.randomUUID();
          read.onsuccess = () => {
            const head = read.result;
            const sameRevision = head?.format === blocks.format && committed?.revision === head.revision;
            for (let index = 0; index < values.length; index++) {
              if (!sameRevision || values[index] !== committed.values[index]) store.put(values[index],blocks.key(index));
            }
            if (head?.format === blocks.format && head.count > values.length) {
              store.delete(IDBKeyRange.bound(blocks.key(values.length),blocks.key(head.count-1)));
            }
            store.put({format:blocks.format, count:values.length, revision},key);
          };
          tx.oncomplete = () => { committed = {revision,values}; resolve(); };
          tx.onabort = () => reject(tx.error);
        });
      } catch (dbError) {
        try { localStorage.setItem(localKey,json()); return; } catch { throw dbError; }
      }
      if (previous === pointer) return;
      try { localStorage.setItem(localKey, pointer); }
      catch (error) {
        // A blocked local store already falls back to this snapshot on read.
        let previous;
        try { previous = localStorage.getItem(localKey); } catch {}
        if (previous && previous !== pointer) throw error;
      }
    }
  };
})();
