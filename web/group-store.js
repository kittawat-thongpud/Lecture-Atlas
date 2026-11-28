// Library folders are shared by all mini apps. An explicit null membership keeps
// a page ungrouped even if its original Canvas notebook still has a named group.
(() => {
  let opening;
  const importedPages = new Set();
  // Reserve this membership until the document's own store confirms deletion.
  const deleting = '!delete-pending';

  function database() {
    opening ||= new Promise((resolve, reject) => {
      const request = indexedDB.open('lecture-library-groups', 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        const groups = db.createObjectStore('groups', { keyPath: 'id' });
        groups.createIndex('nameKey', 'nameKey', { unique: true });
        db.createObjectStore('assignments');
        db.createObjectStore('legacyGroups');
      };
      request.onerror = () => { opening = null; reject(request.error); };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          opening = null;
          importedPages.clear();
        };
        resolve(db);
      };
    });
    return opening;
  }

  function resultOf(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function transact(stores, mode, action) {
    const db = await database();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      let result;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error || new Error('Folder changes could not be saved.'));
      action(tx).then(value => { result = value; }, error => {
        reject(error);
        try { tx.abort(); } catch { /* Already aborted by IndexedDB. */ }
      });
    });
  }

  function folderName(value) {
    return String(value ?? '').normalize('NFKC').trim().replace(/\s+/gu, ' ');
  }

  function siblingKey(parentId, name) {
    return parentId ? [parentId, name.toLowerCase()] : name.toLowerCase();
  }

  function addGroup(store, id, name, scope, parentId = null, createdAt = null) {
    return resultOf(store.add({ id, name, scope, parentId, createdAt, nameKey: siblingKey(parentId, name) }));
  }

  async function read() {
    return transact(['groups', 'assignments'], 'readonly', async tx => {
      const assignments = tx.objectStore('assignments');
      const [groups, keys, values] = await Promise.all([
        resultOf(tx.objectStore('groups').getAll()),
        resultOf(assignments.getAllKeys()),
        resultOf(assignments.getAll())
      ]);
      return {
        groups: groups.map(({ id, name, scope, parentId = null, createdAt, cover, background }) =>
          ({ id, name, scope, parentId, createdAt, cover, background })),
        assignments: new Map(keys.flatMap((key, index) => values[index] === deleting ? [] : [[key, values[index]]])),
        deleting: keys.filter((key, index) => values[index] === deleting)
      };
    });
  }

  async function create(name, scope = 'library', parentId = null) {
    return transact(['groups'], 'readwrite', async tx => {
      const groups = tx.objectStore('groups');
      if (parentId !== null && !await resultOf(groups.getKey(parentId))) throw new Error('Folder unavailable.');
      const names = groups.index('nameKey');
      if (name === undefined) {
        name = 'Untitled folder';
        let number = 1;
        while (await resultOf(names.getKey(siblingKey(parentId, name)))) name = 'Untitled folder ' + (++number);
      } else {
        name = folderName(name);
        if (!name) throw new Error('Enter a folder name.');
        if (await resultOf(names.getKey(siblingKey(parentId, name)))) throw new Error('A folder with this name already exists here.');
      }
      return addGroup(groups, crypto.randomUUID(), name, scope, parentId, Date.now());
    });
  }

  async function update(id, changes) {
    return transact(['groups'], 'readwrite', async tx => {
      const groups = tx.objectStore('groups');
      const folder = await resultOf(groups.get(id));
      if (!folder) throw new Error('Folder unavailable.');
      if ('parentId' in changes) {
        const seen = new Set([id]);
        let ancestor = changes.parentId;
        while (ancestor !== null) {
          if (seen.has(ancestor)) throw new Error('Choose a destination outside this folder.');
          seen.add(ancestor);
          const parent = await resultOf(groups.get(ancestor));
          if (!parent) throw new Error('Destination folder unavailable.');
          ancestor = parent.parentId || null;
        }
        folder.parentId = changes.parentId;
      }
      if ('name' in changes) folder.name = folderName(changes.name);
      if (!folder.name) throw new Error('Enter a folder name.');
      folder.nameKey = siblingKey(folder.parentId, folder.name);
      const existing = await resultOf(groups.index('nameKey').getKey(folder.nameKey));
      if (existing && existing !== id) throw new Error('A folder with this name already exists here.');
      for (const field of ['cover', 'background']) {
        if (field in changes) folder[field] = changes[field];
      }
      await resultOf(groups.put(folder));
    });
  }

  async function assign(kind, id, groupId) {
    if (!kind || !id) throw new Error('Choose a document.');
    return transact(['groups', 'assignments'], 'readwrite', async tx => {
      const assignments = tx.objectStore('assignments');
      if (await resultOf(assignments.get(kind + '/' + id)) === deleting) throw new Error('This document is being deleted.');
      if (groupId !== null && (!groupId || !await resultOf(tx.objectStore('groups').getKey(groupId)))) {
        throw new Error('This folder is unavailable.');
      }
      await resultOf(assignments.put(groupId, kind + '/' + id));
    });
  }

  async function markDeleted(kind, id) {
    return transact(['groups', 'assignments', 'legacyGroups'], 'readwrite', async tx => {
      const assignments = tx.objectStore('assignments');
      if (kind !== 'folder') return resultOf(assignments.put(deleting, kind + '/' + id));
      const groups = tx.objectStore('groups');
      const children = new Map();
      for (const folder of await resultOf(groups.getAll())) {
        if (!children.has(folder.parentId)) children.set(folder.parentId, []);
        children.get(folder.parentId).push(folder.id);
      }
      const subtree = new Set([id]);
      for (const folder of subtree) for (const child of children.get(folder) || []) subtree.add(child);
      // Plan membership changes and remove folder metadata together, even across app restarts.
      const aliases = tx.objectStore('legacyGroups');
      const [keys, parents, oldIds, targets] = await Promise.all([
        resultOf(assignments.getAllKeys()), resultOf(assignments.getAll()),
        resultOf(aliases.getAllKeys()), resultOf(aliases.getAll())
      ]);
      for (const [i, key] of keys.entries()) if (subtree.has(parents[i])) assignments.put(deleting, key);
      for (const [i, oldId] of oldIds.entries()) if (subtree.has(targets[i])) aliases.delete(oldId);
      for (const folder of subtree) groups.delete(folder);
    });
  }

  async function unassign(kind, id) {
    if (!kind || !id) throw new Error('Choose a document.');
    const key = kind + '/' + id;
    await transact(['assignments'], 'readwrite', async tx => {
      await resultOf(tx.objectStore('assignments').delete(key));
    });
    importedPages.delete(key);
  }

  async function ensureCanvasGroups(records) {
    const candidates = new Map();
    for (const record of records) {
      const legacy = record.legacyGroup;
      const key = 'canvas/' + record.id;
      if (record.id && legacy?.id && folderName(legacy.name) && !importedPages.has(key)) {
        candidates.set(key, legacy);
      }
    }
    if (!candidates.size) return;

    await transact(['groups', 'assignments', 'legacyGroups'], 'readwrite', async tx => {
      const assignments = tx.objectStore('assignments');
      const groups = tx.objectStore('groups');
      const aliases = tx.objectStore('legacyGroups');
      const pending = new Map();
      await Promise.all(Array.from(candidates, async ([key, legacy]) => {
        if (await resultOf(assignments.getKey(key)) !== undefined) return;
        if (!pending.has(legacy.id)) pending.set(legacy.id, { name: folderName(legacy.name), keys: [] });
        pending.get(legacy.id).keys.push(key);
      }));
      for (const [sourceId, { name, keys }] of pending) {
        let groupId = await resultOf(aliases.get(sourceId));
        if (!groupId) {
          groupId = await resultOf(groups.index('nameKey').getKey(name.toLowerCase()));
          if (!groupId) groupId = await addGroup(groups, 'canvas/' + sourceId, name, 'canvas');
          await resultOf(aliases.put(groupId, sourceId));
        }
        await Promise.all(keys.map(key => resultOf(assignments.add(groupId, key))));
      }
    });
    for (const key of candidates.keys()) importedPages.add(key);
  }

  window.lectureGroups = { read, create, update, assign, unassign, ensureCanvasGroups, markDeleted };
})();
