// Preserve the existing browser notebook key. Large illustrated notebooks use IndexedDB.
(() => {
  const key = 'lecture-board-library-v1';
  const pointer = 'indexeddb:lecture-canvas-v1';
  let opening;
  function database() {
    opening ||= new Promise((resolve, reject) => {
      const request = indexedDB.open('lecture-canvas', 1);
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
      try { value = localStorage.getItem(key); } catch { /* Storage disabled by the host. */ }
      if (value && value !== pointer) return JSON.parse(value);
      const db = await database();
      return new Promise((resolve, reject) => {
        const request = db.transaction('snapshots').objectStore('snapshots').get(key);
        request.onsuccess = () => {
          try { resolve(JSON.parse(request.result || 'null')); } catch (error) { reject(error); }
        };
        request.onerror = () => reject(request.error);
      });
    },
    async write(json) {
      try { localStorage.setItem(key, json); return; } catch { /* Try the larger document store. */ }
      const db = await database();
      await new Promise((resolve, reject) => {
        const tx = db.transaction('snapshots', 'readwrite');
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
        tx.objectStore('snapshots').put(json, key);
      });
      try { localStorage.setItem(key, pointer); }
      catch (error) {
        // A blocked local store already falls back to this snapshot on read.
        let previous;
        try { previous = localStorage.getItem(key); } catch {}
        if (previous && previous !== pointer) throw error;
      }
    }
  };
})();
