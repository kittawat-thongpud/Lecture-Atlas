// Library folders are shared by all mini apps. An explicit null membership keeps
// a page ungrouped even if its original Canvas notebook still has a named group.
(() => {
  let opening;
  const {sourceKey, storageName} = window.lectureWorkspace;
  const catalogReads = new window.lectureWorkspace.CatalogReadCache('folders');
  const trashMarker = '!trash';
  let hiddenKeys;
  const changes = typeof BroadcastChannel === 'function' && new BroadcastChannel(storageName('lecture-trash'));
  if (changes) changes.onmessage = ({data}) => visibility(data.keys, data.type, false);
  function visibility(keys, type, broadcast = true) {
    hiddenKeys = null;
    window.lectureWorkspace.documents.visibilityChanged(keys, type);
    if (broadcast && changes) changes.postMessage({keys, type});
  }
  const importedPages = new Set();
  // Reserve this membership until the document's own store confirms deletion.
  const deleting = '!delete-pending';

  function database() {
    opening ||= new Promise((resolve, reject) => {
      const request = indexedDB.open(storageName('lecture-library-groups'), 2);
      request.onupgradeneeded = event => {
        const db = request.result;
        if (event.oldVersion < 1) {
          const groups = db.createObjectStore('groups', { keyPath: 'id' });
          groups.createIndex('nameKey', 'nameKey', { unique: true });
          db.createObjectStore('assignments');
          db.createObjectStore('legacyGroups');
        }
        request.transaction.objectStore('assignments').createIndex('destination', '');
        db.createObjectStore('trash', {keyPath:'id'});
      };
      request.onerror = () => { opening = null; reject(request.error); };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          catalogReads.invalidate();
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
      if (mode === 'readwrite') catalogReads.writing(tx);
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
    return catalogReads.read('folders', () => transact(['groups', 'assignments'], 'readonly', async tx => {
      const assignments = tx.objectStore('assignments');
      const [groups, keys, values] = await Promise.all([
        resultOf(tx.objectStore('groups').getAll()),
        resultOf(assignments.getAllKeys()),
        resultOf(assignments.getAll())
      ]);
      return {
        groups: groups.map(({ id, name, scope, parentId = null, createdAt, cover, background, revision }) =>
          ({ id, name, scope, parentId, createdAt, cover, background, revision })),
        assignments: new Map(keys.flatMap((key, index) => values[index] === deleting ? [] : [[key, values[index]]])),
        deleting: keys.filter((key, index) => values[index] === deleting)
      };
    }));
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
      folder.revision=crypto.randomUUID();
      await resultOf(groups.put(folder));
    });
  }

  async function assign(kind, id, groupId) {
    if (!kind || !id) throw new Error('Choose a document.');
    const key = sourceKey({kind, id});
    return transact(['groups', 'assignments'], 'readwrite', async tx => {
      const assignments = tx.objectStore('assignments');
      if ([trashMarker, deleting].includes(await resultOf(assignments.get(key)))) throw new Error('This document is in Trash.');
      if (groupId !== null && (!groupId || !await resultOf(tx.objectStore('groups').getKey(groupId)))) {
        throw new Error('This folder is unavailable.');
      }
      await resultOf(assignments.put(groupId, key));
    });
  }

  async function markDeleted(kind, id) {
    return transact(['groups', 'assignments', 'legacyGroups'], 'readwrite', async tx => {
      const assignments = tx.objectStore('assignments');
      if (kind !== 'folder') return resultOf(assignments.put(deleting, sourceKey({kind, id})));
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

  function hiddenDocuments() {
    hiddenKeys ||= transact(['assignments'], 'readonly', async tx => {
      const byDestination = tx.objectStore('assignments').index('destination');
      const [trash, pending] = await Promise.all([trashMarker, deleting].map(key => resultOf(byDestination.getAllKeys(key))));
      return new Set([...trash, ...pending]);
    })
      .catch(error => { hiddenKeys = null; throw error; });
    return hiddenKeys;
  }
  const trashStores = ['trash', 'groups', 'assignments', 'legacyGroups'];
  async function moveToTrash({kind, id, title}) {
    const keys = await transact(trashStores, 'readwrite', async tx => {
      const trash = tx.objectStore('trash'), groups = tx.objectStore('groups');
      const membership = tx.objectStore('assignments'), aliases = tx.objectStore('legacyGroups');
      const key = sourceKey({kind, id});
      if (await resultOf(trash.getKey(key))) return [];
      const entry = {id:key, title, kind, deletedAt:Date.now(), folders:[], members:[], aliases:[]};
      if (kind === 'folder') {
        const root = await resultOf(groups.get(id));
        if (!root) throw Error('This folder is unavailable.');
        const children = new Map();
        for (const folder of await resultOf(groups.getAll())) {
          if (!children.has(folder.parentId)) children.set(folder.parentId, []);
          children.get(folder.parentId).push(folder);
        }
        entry.folders.push(root);
        for (const folder of entry.folders) {
          entry.folders.push(...(children.get(folder.id) || []));
          const docs = await resultOf(membership.index('destination').getAllKeys(folder.id));
          for (const doc of docs) entry.members.push([doc, folder.id]);
          groups.delete(folder.id);
        }
        const ids = new Set(entry.folders.map(folder => folder.id));
        const [keys, values] = await Promise.all([resultOf(aliases.getAllKeys()), resultOf(aliases.getAll())]);
        keys.forEach((alias, i) => {
          if (ids.has(values[i])) { entry.aliases.push([alias, values[i]]); aliases.delete(alias); }
        });
      } else {
        const parent = await resultOf(membership.get(key));
        if ([trashMarker, deleting].includes(parent)) throw Error('This document is unavailable.');
        entry.members.push([key, parent ?? null]);
      }
      for (const [doc] of entry.members) membership.put(trashMarker, doc);
      await resultOf(trash.add(entry));
      return entry.members.map(([doc]) => doc);
    });
    visibility(keys, 'trashed');
  }
  async function finishTrash(id, restore) {
    const keys = await transact(trashStores, 'readwrite', async tx => {
      const trash = tx.objectStore('trash'), groups = tx.objectStore('groups');
      const membership = tx.objectStore('assignments'), aliases = tx.objectStore('legacyGroups');
      const entry = await resultOf(trash.get(id));
      if (!entry) return [];
      if (restore) {
        for (const folder of entry.folders) {
          if (folder.parentId && !await resultOf(groups.getKey(folder.parentId))) folder.parentId = null;
          const original = folder.name;
          let suffix = 1;
          while (await resultOf(groups.index('nameKey').getKey(siblingKey(folder.parentId, folder.name)))) {
            folder.name = original + ' (' + ++suffix + ')';
          }
          folder.nameKey = siblingKey(folder.parentId, folder.name);
          await resultOf(groups.add(folder));
        }
        for (const [alias, folder] of entry.aliases) {
          if (!await resultOf(aliases.getKey(alias))) aliases.put(folder, alias);
        }
      }
      for (const [key, parent] of entry.members) {
        const destination = restore && parent && await resultOf(groups.getKey(parent)) ? parent : null;
        membership.put(restore ? destination : deleting, key);
      }
      trash.delete(id);
      return entry.members.map(([key]) => key);
    });
    visibility(keys, restore ? 'restored' : 'trashed');
  }
  function trashEntries() {
    return transact(['trash'], 'readonly', async tx =>
      (await resultOf(tx.objectStore('trash').getAll())).map(({id,title,kind,deletedAt,members}) =>
        ({id,title,kind,deletedAt,count:members.length})).sort((a,b) => b.deletedAt-a.deletedAt));
  }

  async function unassign(kind, id) {
    if (!kind || !id) throw new Error('Choose a document.');
    const key = sourceKey({kind, id});
    await transact(['assignments'], 'readwrite', async tx => {
      await resultOf(tx.objectStore('assignments').delete(key));
    });
    importedPages.delete(key);
  }

  async function ensureCanvasGroups(records) {
    const candidates = new Map();
    for (const record of records) {
      const legacy = record.legacyGroup;
      const key = sourceKey({kind: 'canvas', id: record.id});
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

  async function importFolder({id,title,data}) {
    const folder={...data,id,name:title};
    for (const field of ['cover','background']) {
      if (typeof folder[field]?.image==='string') folder[field]={...folder[field],image:await (await fetch(folder[field].image)).blob()};
    }
    await transact(['groups'],'readwrite',async tx => {
      const store=tx.objectStore('groups'), names=store.index('nameKey');
      if (folder.parentId && !await resultOf(store.getKey(folder.parentId))) folder.parentId=null;
      let suffix=1;
      for (;;) {
        folder.nameKey=siblingKey(folder.parentId,folder.name);
        const sibling=await resultOf(names.getKey(folder.nameKey));
        if (!sibling || sibling===id) break;
        folder.name=title+' ('+(++suffix)+')';
      }
      await resultOf(store.put(folder));
    });
  }
  async function reviveDocument(ref) {
    const key=sourceKey(ref);
    if (!(await hiddenDocuments()).has(key)) return;
    await transact(['trash','assignments'],'readwrite',async tx => {
      const trash=tx.objectStore('trash');
      for(const entry of await resultOf(trash.getAll())) {
        const members=entry.members.filter(([member]) => member!==key);
        if (members.length===entry.members.length) continue;
        if(entry.kind==='folder') {entry.members=members;trash.put(entry);} else trash.delete(entry.id);
      }
      tx.objectStore('assignments').put(null,key);
    });
    visibility([key],'restored');
  }
  window.lectureGroups = {importFolder,reviveDocument,read, create, update, assign, unassign, ensureCanvasGroups, markDeleted,
    hiddenDocuments, moveToTrash, trashEntries, restore: id => finishTrash(id, true), purge: id => finishTrash(id, false)};
})();
