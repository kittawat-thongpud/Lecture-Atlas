(() => {
  'use strict';
  const profileKey = 'lecture.active-library';
  let profile = '';
  try { profile = window.localStorage?.getItem(profileKey) || ''; } catch {}
  const storageName = name => profile + name;

  // Delimit only the kind. Legacy Canvas IDs themselves contain slashes.
  function sourceKey({kind, id}) { return kind + '/' + id; }
  function parseKey(key) {
    const separator = key.indexOf('/');
    if (separator < 1 || separator === key.length - 1) throw new Error('Invalid document key.');
    return {kind: key.slice(0, separator), id: key.slice(separator + 1)};
  }

  class DocumentRegistry {
    #owners = new Map();
    #events = new EventTarget();

    register(kinds, owner) {
      for (const kind of kinds) {
        if (this.#owners.has(kind)) throw new Error('Duplicate document type: ' + kind);
      }
      for (const kind of kinds) this.#owners.set(kind, owner);
    }
    #owner(kind) {
      const owner = this.#owners.get(kind);
      if (!owner) throw new Error('Unknown document type: ' + kind);
      return owner;
    }
    async list({kind, referencesOnly = false} = {}) {
      const owners = kind ? [this.#owner(kind)] : [...new Set(this.#owners.values())];
      const selected = owners.filter(owner => !referencesOnly || owner.referenceable);
      const [batches, hidden] = await Promise.all([Promise.all(selected.map(owner => owner.list(kind))), this.#hidden()]);
      return batches.flat().filter(doc => !hidden?.has(sourceKey(doc)));
    }
    #hidden() { return window.lectureGroups?.hiddenDocuments?.(); }
    referenceIndex(records) {
      const sources = new Map();
      for (const record of records) {
        if (this.#owner(record.kind).referenceable) sources.set(sourceKey(record), record);
      }
      return sources;
    }
    async resolveReferences(refs) {
      if (!refs.length) return new Map();
      const hidden = await this.#hidden();
      const byOwner = new Map();
      for (const ref of refs) {
        const owner = this.#owners.get(ref.kind);
        if (!owner?.referenceable || hidden?.has(sourceKey(ref))) continue;
        if (!byOwner.has(owner)) byOwner.set(owner, new Map());
        byOwner.get(owner).set(sourceKey(ref), ref);
      }
      const batches = await Promise.all([...byOwner].map(([owner, requested]) =>
        owner.find([...requested.values()])));
      return this.referenceIndex(batches.flat());
    }
    create(kind, folder, options) { return this.#owner(kind).create(kind, folder, options); }
    open(doc, origin) { return this.#owner(doc.kind).open(doc, origin); }
    async remove(ref) {
      await this.#owner(ref.kind).remove(ref.id, ref.kind);
      await window.lectureGroups.unassign(ref.kind, ref.id);
      this.#notify('removed', ref);
    }
    saved(ref, pageId) { this.#notify('saved', ref, pageId); }
    visibilityChanged(keys, type) {
      for (const key of keys) this.#notify(type, parseKey(key));
    }
    #notify(type, {kind, id}, pageId) {
      const detail = Object.freeze({type, kind, id, key: sourceKey({kind, id}), pageId});
      this.#events.dispatchEvent(new CustomEvent('change', {detail}));
    }
    onChange(listener) {
      const handler = event => listener(event.detail);
      this.#events.addEventListener('change', handler);
      return () => this.#events.removeEventListener('change', handler);
    }
  }

  // One active task per key. Edits replace pending work, and invalidate an
  // older task's permission to publish even if it is already awaiting I/O.
  class KeyedTaskQueue {
    #slots = new Map();
    #paused = false;
    // Pause automatic dispatch only. Explicit flushes (e.g. opening a
    // referenced Board) must still be able to read the newest revision.
    pause() {
      this.#paused = true;
      for (const slot of this.#slots.values()) clearTimeout(slot.timer);
    }
    resume() {
      if (!this.#paused) return;
      this.#paused = false;
      for (const [key,slot] of this.#slots) this.#arm(key,slot);
    }
    #arm(key,slot) {
      if (slot.running || this.#paused || !slot.next) return;
      clearTimeout(slot.timer);
      slot.timer = setTimeout(() => this.flush(key), slot.delayMs);
    }
    constructor(delayMs, onError) {
      this.delayMs = delayMs;
      this.onError = onError;
    }
    schedule(key, work, delayMs = this.delayMs) {
      let slot = this.#slots.get(key);
      if (!slot) { slot = {generation: 0}; this.#slots.set(key, slot); }
      slot.generation++;
      slot.next = work;
      slot.delayMs = delayMs;
      this.#arm(key,slot);
    }
    flush(key) {
      const slot = this.#slots.get(key);
      if (!slot) return;
      clearTimeout(slot.timer);
      slot.running ??= Promise.resolve().then(async () => {
        try {
          do {
            if (!slot.next) break;
            const work = slot.next, generation = slot.generation;
            slot.next = null;
            try { await work(() => this.#slots.get(key) === slot && generation === slot.generation); }
            catch (error) { this.onError(error, key); }
          } while (!this.#paused);
        } finally {
          slot.running = null;
          if (!slot.next) this.#slots.delete(key);
          else this.#arm(key,slot);
        }
      });
      return slot.running;
    }
    cancel(key) {
      const slot = this.#slots.get(key);
      if (!slot) return;
      clearTimeout(slot.timer);
      slot.generation++;
      slot.next = null;
      if (!slot.running) this.#slots.delete(key);
    }
  }

  // Only the revision token is shared between windows. IndexedDB remains the
  // source of truth, including when synchronous storage is unavailable.
  class CatalogReadCache {
    constructor(name) {
      this.key = storageName('lecture.catalog-read/' + name);
      this.reads = new Map();
      window.addEventListener('pageshow', () => this.reads.clear());
      window.addEventListener('focus', () => this.reads.clear());
    }
    invalidate() {
      this.reads.clear();
      try { localStorage.removeItem(this.key); } catch { /* Reads bypass the cache without storage. */ }
    }
    writing(transaction) {
      this.invalidate();
      transaction.addEventListener('complete', () => this.invalidate());
    }
    async read(query, load) {
      let token;
      try {
        token = localStorage.getItem(this.key);
        if (!token) {
          token = crypto.randomUUID();
          localStorage.setItem(this.key,token);
        }
      } catch { return load(); }
      if (token !== this.token) { this.token = token; this.reads.clear(); }
      let snapshot = this.reads.get(query);
      if (!snapshot) {
        snapshot = load();
        this.reads.set(query,snapshot);
      }
      try { return structuredClone(await snapshot); }
      catch (error) {
        if (this.reads.get(query) === snapshot) this.reads.delete(query);
        throw error;
      }
    }
  }

  window.lectureWorkspace = {documents: new DocumentRegistry(), sourceKey, parseKey, KeyedTaskQueue, CatalogReadCache, profile, profileKey, storageName};
})();
