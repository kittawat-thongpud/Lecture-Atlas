(() => {
  'use strict';

  const apps = Object.fromEntries(Object.entries(window.lectureTheme.apps).filter(([, app]) => app.create));
  const draftKey = window.lectureWorkspace.storageName('lecture-mini-pending-v1');
  const searchKey = value => String(value || '').normalize('NFKC').trim().toLocaleLowerCase();
  const tagName = value => value.trim().replace(/^#+/, '').trim().replace(/\s+/g, ' ');
  const pending = new Map();
  const catalogReads = new window.lectureWorkspace.CatalogReadCache('documents');
  const tagNames = new Map();
  let database;
  let revision = 0;
  let view = null;
  let pdfCleanup = null;
  let htmlTimer;
  const preferences = window.lectureDeviceSettings;

  function element(tag, attrs = {}, text) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(text, className, act) {
    const node = element('button', { type: 'button', class: className }, text);
    node.addEventListener('click', act);
    return node;
  }

  function screen() {
    return document.querySelector('#lecture-app-ui [data-screen="mini"]');
  }

  function card(doc) {
    const { id, kind, title, tags, createdAt, updatedAt, previewRevision, pages } = doc;
    return { id, kind, title, tags:[...new Set([...tags,...(doc.textTags || []).flatMap(mark=>mark.tags)])], createdAt, updatedAt, previewRevision, pages };
  }

  function db() {
    if (database) return database;
    const request = indexedDB.open(window.lectureWorkspace.storageName('lecture-mini-library'), 2);
    const blocked = new Promise((_, reject) => {
      request.onblocked = () => {
        const error = new Error('Close other Lecture Atlas windows to update your Library.');
        error.name = 'UpgradeBlockedError';
        reject(error);
      };
    });
    const opening = new Promise((resolve, reject) => {
      request.onupgradeneeded = event => {
        database = opening;
        const connection = request.result;
        if (event.oldVersion < 1) {
          connection.createObjectStore('documents', { keyPath: 'id' });
          connection.createObjectStore('files');
          connection.createObjectStore('tags');
        }
        const cards = connection.createObjectStore('catalog', { keyPath: 'id' });
        cards.createIndex('kind', 'kind');
        if (event.oldVersion === 1) {
          const entries = request.transaction.objectStore('documents').openCursor();
          entries.onsuccess = () => {
            const cursor = entries.result;
            if (!cursor) return;
            cards.put(card(cursor.value));
            cursor.continue();
          };
        }
      };
      request.onsuccess = () => {
        const connection = request.result;
        connection.onversionchange = () => { connection.close(); database = null; catalogReads.invalidate(); };
        resolve(connection);
      };
      request.onerror = () => { database = null; reject(request.error); };
    });
    database = Promise.race([opening, blocked]);
    return database;
  }

  async function read(store, key) {
    const connection = await db();
    return new Promise((resolve, reject) => {
      const table = connection.transaction(store).objectStore(store);
      const request = key === undefined ? table.getAll() : table.get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function persist(doc, file) {
    const connection = await db();
    return new Promise((resolve, reject) => {
      const tables = ['documents', 'catalog', 'tags'];
      const text = doc.kind === 'html' || doc.kind === 'note';
      if (file || text) tables.push('files');
      const tx = connection.transaction(tables, 'readwrite');
      catalogReads.writing(tx);
      tx.oncomplete = () => {
        window.lectureWorkspace.documents.saved(doc);
        if (file && doc.kind === 'pdf') pdfThumbnail(doc.id).catch(() => {});
        resolve();
      };
      tx.onabort = () => reject(tx.error || new Error('Save interrupted'));
      tx.objectStore('documents').put(doc);
      tx.objectStore('catalog').put(card(doc));
      for (const tag of doc.tags) tx.objectStore('tags').put(tag, searchKey(tag));
      if (text) tx.objectStore('files').put(window.lecturePreviews.textCopy(doc), 'text-preview/' + doc.id);
      if (file) tx.objectStore('files').put(file, doc.id);
    });
  }

  function rememberPending() {
    try {
      if (pending.size) localStorage.setItem(draftKey, JSON.stringify([...pending.values()]));
      else localStorage.removeItem(draftKey);
    } catch { /* IndexedDB remains the primary copy. */ }
  }

  async function restoreDocuments() {
    let drafts;
    try { drafts = JSON.parse(localStorage.getItem(draftKey) || '[]'); } catch { drafts = []; }
    for (const draft of drafts) {
      if (!draft?.id || !apps[draft.kind] || !Array.isArray(draft.tags)) continue;
      const saved = await read('documents', draft.id);
      if (!saved || draft.updatedAt > saved.updatedAt) await persist(draft);
    }
    if (drafts.length) rememberPending();
    for (const name of await read('tags')) tagNames.set(searchKey(name), name);
  }
  let restoring;
  function prepare() {
    restoring ||= restoreDocuments().catch(error => { restoring = null; throw error; });
    return restoring;
  }

  async function documents() {
    await prepare();
    const records = new Map((await read('documents')).map(doc => [doc.id, doc]));
    for (const [id, doc] of pending) records.set(id, doc);
    return [...records.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async function catalog(kind) {
    await prepare();
    const connection = await db();
    const rows = await catalogReads.read(kind || 'all', () => new Promise((resolve, reject) => {
      const table = connection.transaction('catalog').objectStore('catalog');
      const request = kind ? table.index('kind').getAll(kind) : table.getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }));
    const records = new Map(rows.map(record => [record.id, record]));
    for (const [id, doc] of pending) {
      if (!kind || kind === doc.kind) records.set(id, card(doc));
    }
    return [...records.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  function status(message) {
    const node = screen()?.querySelector('[role="status"]');
    if (node) node.textContent = message;
  }

  // Read just the metadata of the referenced documents in one transaction.
  async function findCards(refs) {
    await prepare();
    const connection = await db();
    return new Promise((resolve, reject) => {
      const tx = connection.transaction('catalog');
      const table = tx.objectStore('catalog');
      const requests = refs.map(ref => table.get(ref.id));
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => resolve(refs.flatMap(({kind}, i) => {
        const record = requests[i].result;
        return record?.kind === kind ? [record] : [];
      }));
    });
  }

  const writing = new Map();
  function flush(id) {
    if (!writing.has(id)) writing.set(id, flushPending(id).finally(() => writing.delete(id)));
    return writing.get(id);
  }
  async function flushPending(id) {
    try {
      while (pending.has(id)) {
        const doc = pending.get(id);
        await persist(doc);
        if (pending.get(id) === doc) pending.delete(id);
      }
      if (view?.doc?.id === id) status('Saved');
    } catch {
      rememberPending();
      if (view?.doc?.id === id) status('Couldn’t save. Check device storage and try again.');
    }
  }

  async function remove(id) {
    await prepare();
    await writing.get(id);
    const connection = await db();
    await new Promise((resolve, reject) => {
      const tx = connection.transaction(['documents', 'catalog', 'files'], 'readwrite');
      catalogReads.writing(tx);
      const files = tx.objectStore('files');
      tx.objectStore('documents').delete(id);
      tx.objectStore('catalog').delete(id);
      files.delete(id);
      files.delete('text-preview/' + id);
      const cursors = files.openKeyCursor(IDBKeyRange.bound('thumbnail/', 'thumbnail/\uffff'));
      cursors.onsuccess = () => {
        const cursor = cursors.result;
        if (!cursor) return;
        const [, , owner] = cursor.key.split('/');
        if (owner === id) files.delete(cursor.key);
        cursor.continue();
      };
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || new Error('Couldn’t delete this document.'));
    });
    pending.delete(id);
    rememberPending();
  }

  function snapshot(doc) {
    return { title: doc.title, tags: [...doc.tags], ...(doc.kind === 'pdf' ? { page: doc.page, ink:doc.ink || {} } : { body: doc.body, textTags:doc.textTags || [] }) };
  }
  function update(doc, patch) {
    Object.assign(doc, patch);
    const key = Object.keys(patch)[0];
    view.history.record(snapshot(doc), ['body', 'title'].includes(key) ? key : null);
    view.bar.refresh();
    writeEdit(doc);
  }
  function writeEdit(doc) {
    doc.updatedAt = Date.now();
    doc.previewRevision = crypto.randomUUID();
    pending.set(doc.id, { ...doc, tags: [...doc.tags] });
    status('Saving…');
    flush(doc.id);
  }

  addEventListener('pagehide', rememberPending);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) rememberPending();
    else for (const id of pending.keys()) flush(id);
  });

  function tagEditor(initialTags, onChange, suggested = '') {
    const tags = [...(initialTags || [])];
    const wrap = element('div', { class: 'lm-tags', role: 'group', 'aria-label': 'Tags' });
    const chips = element('div', { class: 'lm-tag-chips' });
    const list = element('datalist', { id: 'tags-' + crypto.randomUUID() });
    const input = element('input', { type: 'text', 'aria-label': 'Add tag', placeholder: 'Add tag…',
      maxlength: '80', list: list.id, autocomplete: 'off', enterkeyhint: 'done' });
    input.value=tagName(suggested).slice(0,input.maxLength);
    const add = button('Add', 'lui-quiet lm-add-tag', () => accept());
    function accept() {
      const name = tagName(input.value);
      if (!name) return;
      const key = searchKey(name);
      if (!tags.some(tag => searchKey(tag) === key)) {
        const canonical = tagNames.get(key) || name;
        tagNames.set(key, canonical);
        tags.push(canonical);
        onChange([...tags]);
        db().then(connection => connection.transaction('tags', 'readwrite').objectStore('tags').put(canonical, key)).catch(() => {});
      }
      input.value = '';
      draw();
    }
    function draw() {
      chips.replaceChildren(...tags.map(tag => {
        const chip = button('#' + tag + ' ×', 'lm-tag', () => {
          tags.splice(tags.indexOf(tag), 1);
          onChange([...tags]);
          draw();
        });
        chip.setAttribute('aria-label', 'Remove tag ' + tag);
        return chip;
      }));
      const chosen = new Set(tags.map(searchKey));
      list.replaceChildren(...[...tagNames].filter(([key]) => !chosen.has(key))
        .map(([,name]) => element('option', { value: name })));
      add.hidden = !input.value.trim();
    }
    for (const name of tags) tagNames.set(searchKey(name), name);
    input.addEventListener('input', () => { add.hidden = !input.value.trim(); });
    input.addEventListener('focus', draw);
    input.addEventListener('keydown', event => {
      if (!event.isComposing && (event.key === 'Enter' || event.key === ',')) {
        event.preventDefault();
        accept();
      }
    });
    draw();
    prepare().then(draw).catch(() => {});
    wrap.append(chips, input, add, list);
    return wrap;
  }

  function close() {
    revision++;
    if (pdfCleanup) pdfCleanup();
    pdfCleanup = null;
    clearTimeout(htmlTimer);
    screen()?.querySelector('.lm-preview')?.remove();
    if (view?.doc && pending.has(view.doc.id)) {
      rememberPending();
      flush(view.doc.id);
    }
    view?.page?.dispose();
    view = null;
  }

  function start(next) {
    close();
    view = next;
    view.page = new window.lecturePages.DocumentPage(screen());
    window.lectureShowScreen('mini');
    screen().replaceChildren();
    screen().setAttribute('aria-label', apps[next.kind].name);
    return revision;
  }

  async function open(kind, id, origin = 'library', at = {}) {
    if (!Object.hasOwn(apps, kind)) return;
    if (!id) return window.lectureCatalog.open(kind);
    const ticket = start({ kind, origin });
    try {
      await prepare();
      const doc = pending.get(id) || await read('documents', id);
      if (ticket !== revision) return;
      if (!doc || doc.kind !== kind) throw Error('Document unavailable');
      edit({ ...doc, tags: [...doc.tags] }, origin, undefined, undefined, at.zoom || (kind === 'pdf' ? preferences.habit('pdfZoom',1) : 1), at);
    } catch {
      if (ticket === revision) failed('Couldn’t open this document.', kind);
    }
  }

  function failed(text, kind) {
    screen().replaceChildren(element('h1', {}, apps[kind].name), element('p', { role: 'alert' }, text),
      button('Back', 'lui-quiet', back));
  }

  const importFormats = {
    pdf: ['application/pdf', '.pdf'],
    html: ['text/html', '.html', '.htm'],
    note: ['text/plain', '.txt']
  };
  function chooseFile(kind) {
    const input = element('input', { type: 'file', accept: importFormats[kind].join(','), hidden: '' });
    document.body.append(input);
    return new Promise((resolve, reject) => {
      const finish = file => { input.remove(); resolve(file); };
      input.addEventListener('cancel', () => finish(null), { once: true });
      input.addEventListener('change', () => finish(input.files[0] || null), { once: true });
      try { input.click(); }
      catch (error) { input.remove(); reject(error); }
    });
  }

  async function readPdf(file) {
    const api = await window.lectureLoadPdfJs();
    return api.getDocument({ ...window.lecturePdfAssets, data: await file.arrayBuffer(), isEvalSupported: false }).promise;
  }

  async function create(kind, groupId = null, { fromFile = kind === 'pdf' } = {}) {
    if (!Object.hasOwn(importFormats, kind)) return;
    const scope = window.lectureCatalog.scope;
    const inOriginalFolder = () => document.querySelector('#lecture-app-ui').dataset.activeScreen === 'library'
      && window.lectureCatalog.scope === scope && window.lectureCatalog.folderId === groupId;
    const file = fromFile ? await chooseFile(kind) : null;
    if (fromFile && !file) return;
    if (file && !importFormats[kind].some(format => format.startsWith('.') ?
      file.name.toLowerCase().endsWith(format) : file.type === format)) {
      throw new Error('Choose a file with one of these extensions: ' + importFormats[kind].slice(1).join(', '));
    }
    let pdf;
    try {
      if (file && kind === 'pdf') pdf = await readPdf(file);
      const createdAt = Date.now();
      const doc = { id: crypto.randomUUID(), kind, tags: [], createdAt, updatedAt: createdAt };
      doc.title = (file?.name || '').replace(/\.[^.]+$/, '') || 'Untitled ' + (kind === 'note' ? 'note' : apps[kind].name);
      if (pdf) Object.assign(doc, { page: 1, pages: pdf.numPages });
      else doc.body = file ? await file.text() : '';
      await prepare();
      if (groupId !== null) await window.lectureGroups.assign(kind, doc.id, groupId);
      try { await persist(doc, pdf ? file : undefined); }
      catch (error) {
        if (groupId !== null) await window.lectureGroups.unassign(kind, doc.id);
        throw error;
      }
      if (inOriginalFolder()) {
        edit(doc, 'library', pdf);
        pdf = null;
        if (!file) screen().querySelector('.lm-body').focus();
      }
    } catch (error) {
      if (error.name === 'PasswordException') throw new Error('This PDF is password-protected. Import an unlocked copy.');
      throw new Error(file ? 'Couldn’t import the file. Check the file and device storage.'
        : 'Couldn’t create this document. Check device storage and try again.', { cause: error });
    } finally {
      if (pdf) await pdf.destroy();
    }
  }

  function documentOutput(doc) {
    const {kind, body = '', title, id} = doc;
    const api = window.lectureOutput;
    let pdf;
    async function file() {
      if (kind !== 'pdf') return new Blob([body], {type:kind === 'note' ? 'text/plain' : 'text/html'});
      const original = await read('files', id);
      if (!original) throw Error('The original PDF is missing from the Library.');
      return window.lecturePdfInk.exportFile(original,doc.ink);
    }
    return {
      kind, title, file, count: doc.pages || 1, current: doc.page || 1,
      printHTML() {
        if (kind === 'html') return window.lectureHTML.printCopy(screen().querySelector('.lm-preview'), body, title);
        const pages = body.split('\f').map(text => '<article>' + api.escape(text) + '</article>');
        return api.documentHTML(title, pages.join(''), '@page{margin:16mm}article{font:12pt/1.5 system-ui;white-space:pre-wrap;overflow-wrap:anywhere}article+article{break-before:page}');
      },
      async page(number) {
        pdf ||= await readPdf(await file());
        const page = await pdf.getPage(number);
        const natural = page.getViewport({scale:1});
        const viewport = page.getViewport({scale:api.rasterScale(natural.width, natural.height, 2.5)});
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        try {
          await page.render({canvasContext:canvas.getContext('2d'), viewport}).promise;
          const blob = await new Promise((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(Error('Could not render this page.')), 'image/png'));
          return {blob, width:natural.width, height:natural.height};
        } finally { page.cleanup(); canvas.width = canvas.height = 0; }
      },
      async release() { if (pdf) await pdf.destroy(); pdf = null; }
    };
  }

  function edit(doc, origin, pdf, history = window.lectureUI.editHistory(snapshot(doc)), zoom = 1, at = {}) {
    const ticket = start({ kind: doc.kind, origin, doc, history });
    const bar = view.page.editorBar({
      title: doc.title, titleLabel: 'Document title', back, history, output: () => documentOutput(doc),
      rename: title => update(doc, { title }), tags: tagEditor(doc.tags, tags => update(doc, { tags })),
      restore(state) {
        Object.assign(doc, state);
        writeEdit(doc);
        edit(doc, origin, undefined, history, zoom);
      }
    });
    view.bar = bar;
    screen().append(bar.head, element('p', { role: 'status', class: 'lm-status le-status' }, 'Saved'));
    if (doc.kind === 'pdf') {
      setupPdf(doc, pdf, ticket, at, zoom);
      screen().append(window.lectureUI.zoomControls(zoom, value => {
        zoom = value;
        preferences.save('pdfZoom',value);
        screen().querySelector('.lm-pdf').style.setProperty('--editor-zoom', value);
      }));
    } else {
      setupText(doc);
      const area = screen().querySelector('.lm-body');
      if (at.offset !== undefined) { area.focus(); area.setSelectionRange(at.offset, at.offset + (at.length || 0)); }
      if (at.scroll !== undefined) area.scrollTop = at.scroll;
    }
  }

  function moveTextTags(previous,next,tags) {
    if (previous===next || !tags.length) return tags;
    let start=0;
    while(start<previous.length && previous[start]===next[start]) start++;
    let oldEnd=previous.length,newEnd=next.length;
    while(oldEnd>start && newEnd>start && previous[oldEnd-1]===next[newEnd-1]) {oldEnd--;newEnd--;}
    const delta=newEnd-oldEnd;
    return tags.flatMap(mark=>{
      if (mark.end<=start) return [mark];
      if (mark.start>=oldEnd) return [{...mark,start:mark.start+delta,end:mark.end+delta}];
      const left=Math.min(mark.start,start),right=mark.end>=oldEnd ? mark.end+delta : newEnd;
      return right>left && next.slice(left,right).trim() ? [{...mark,start:left,end:right}] : [];
    });
  }

  function setupText(doc) {
    const html = doc.kind === 'html';
    const area = element('textarea', { class: 'lm-body' + (html ? ' lm-code' : ''),
      'aria-label': html ? 'HTML source' : 'Note body', placeholder: html ? '<h1>Lecture notes</h1>' : 'Start writing…',
      spellcheck: String(!html), autocapitalize: html ? 'off' : 'sentences' });
    area.value = doc.body || '';
    const panel = element('div', { class: 'lm-writing' });
    const preview = html ? window.lectureHTML.frame(area.value, true) : null;
    let refreshNoteTools;
    function reloadPreview() {
      clearTimeout(htmlTimer);
      preview.srcdoc = window.lectureHTML.editorSource(area.value);
    }
    if (html) {
      panel.classList.add('lm-html');
      const sourceLabel = element('label', { for: 'lm-html-source' }, 'HTML source');
      area.id = 'lm-html-source';
      const sourcePanel = element('section', { class: 'lm-pane' });
      sourcePanel.append(sourceLabel, area);
      const previewPanel = element('section', { class: 'lm-pane' });
      const previewHeader = element('div', { class: 'lm-preview-header' });
      const reload = button('Reload', 'lui-quiet', reloadPreview);
      reload.setAttribute('aria-label', 'Reload HTML preview');
      const toggle = button('Hide source', 'lui-quiet', () => {
        sourcePanel.hidden = !sourcePanel.hidden;
        panel.classList.toggle('lm-preview-only', sourcePanel.hidden);
        toggle.textContent = sourcePanel.hidden ? 'Show source' : 'Hide source';
        toggle.setAttribute('aria-expanded', String(!sourcePanel.hidden));
      });
      sourcePanel.id = 'lm-source-pane';
      toggle.setAttribute('aria-controls', sourcePanel.id);
      toggle.setAttribute('aria-expanded', 'true');
      previewHeader.append(element('h2', {}, 'Preview'), toggle, reload);
      const stage = element('div', { class: 'lm-preview-stage' });
      stage.append(preview);
      previewPanel.append(previewHeader, stage);
      panel.append(sourcePanel, previewPanel);
    } else {
      const locationTools=element('div',{class:'atlas-note-tools'});
      const links = element('div', {class:'atlas-note-links'});
      const marks = element('div',{class:'atlas-note-marks','aria-label':'Text tags'});
      const addTag=button('Tag selected text','lui-quiet',()=>{
        const start=area.selectionStart,end=area.selectionEnd;
        if (start===end) return;
        const existing=(doc.textTags || []).find(mark=>mark.start===start && mark.end===end);
        window.lectureLinks.tagLocation(area.value.slice(start,end),existing?.tags,tags=>{
          const remaining=(doc.textTags || []).filter(mark=>mark.start!==start || mark.end!==end);
          update(doc,{textTags:tags.length ? [...remaining,{start,end,tags}] : remaining});
          refreshNoteTools();
        });
      });
      const updateTagAction=()=>{addTag.disabled=area.selectionStart===area.selectionEnd;};
      for (const event of ['select','selectionchange','keyup','pointerup']) area.addEventListener(event,updateTagAction);
      refreshNoteTools = () => {
        window.lectureLinks.renderNote(links,area.value);
        marks.replaceChildren(...(doc.textTags || []).flatMap(mark=>mark.tags.map(tag=>{
          const locate=button('#'+tag,'lm-tag',()=>{
            area.focus();
            area.setSelectionRange(mark.start,mark.end);
            // A native textarea can keep an unfocused selection outside its viewport.
            const before=doc.body.slice(0,mark.start), lines=before.split('\n').length-1;
            const lineHeight=parseFloat(getComputedStyle(area).lineHeight) || area.clientHeight/12;
            area.scrollTop=lines*lineHeight;
            updateTagAction();
          });
          locate.title=doc.body.slice(mark.start,mark.end);
          return locate;
        })));
        updateTagAction();
      };
      refreshNoteTools();
      locationTools.append(addTag,links,marks);
      panel.append(locationTools,area);
    }
    area.addEventListener('input', () => {
      update(doc, html ? {body:area.value} : {body:area.value,textTags:moveTextTags(doc.body || '',area.value,doc.textTags || [])});
      refreshNoteTools?.();
      if (preview) {
        clearTimeout(htmlTimer);
        htmlTimer = setTimeout(reloadPreview, preferences.number('htmlPreviewMs'));
      }
    });
    screen().append(panel);
  }

  function setupPdf(doc, initial, ticket, at, zoom) {
    const pane = element('div', { class: 'lm-pdf' });
    const bar = element('div', { class: 'lm-pager', role: 'group', 'aria-label': 'PDF navigation' });
    const prev = button('Previous', 'lui-quiet', () => changePage(page - 1));
    const next = button('Next', 'lui-quiet', () => changePage(page + 1));
    const label = element('span', { 'aria-live': 'polite' });
    const sheet = element('div', { class: 'lm-pdf-sheet' });
    const canvas = element('canvas', { 'aria-label': 'PDF page' });
    const textLayer = element('div',{class:'atlas-pdf-text'});
    sheet.append(canvas,textLayer);
    bar.append(prev, label, next);
    pane.append(bar, sheet);
    screen().append(pane);
    let documentPdf = initial;
    let page = at.page || doc.page || 1;
    let restoreScroll = true;
    pane.style.setProperty('--editor-zoom',zoom);
    const overlay = window.lecturePdfInk.editor(sheet,bar,(stroke,removeId) => {
      const previous=doc.ink?.[page] || [];
      const ink = {...doc.ink, [page]:stroke ? [...previous,stroke] : previous.filter(s=>s.id!==removeId)};
      update(doc,{ink});
      return ink[page];
    });
    let textTask, renderTask, drawVersion = 0, width = 0;
    prev.disabled = next.disabled = true;
    async function render() {
      if (!documentPdf || ticket !== revision) return;
      const currentDraw = ++drawVersion;
      renderTask?.cancel();
      prev.disabled = page <= 1;
      next.disabled = page >= documentPdf.numPages;
      label.textContent = 'Page ' + page + ' of ' + documentPdf.numPages;
      try {
        const pdfPage = await documentPdf.getPage(page);
        if (ticket !== revision || currentDraw !== drawVersion) return;
        const natural = pdfPage.getViewport({ scale: 1 });
        const displayWidth = Math.max(1, sheet.clientWidth);
        const pixelRatio = Math.min(devicePixelRatio || 1, 2, Math.sqrt(4_000_000 / (displayWidth ** 2 * natural.height / natural.width)));
        const viewport = pdfPage.getViewport({ scale: pixelRatio * displayWidth / natural.width });
        const output = element('canvas');
        output.width = Math.ceil(viewport.width);
        output.height = Math.ceil(viewport.height);
        renderTask = pdfPage.render({ canvasContext: output.getContext('2d'), viewport });
        await renderTask.promise;
        if (ticket !== revision || currentDraw !== drawVersion) return;
        canvas.width = output.width;
        canvas.height = output.height;
        canvas.getContext('2d').drawImage(output, 0, 0);
        overlay.page(natural, doc.ink?.[page] || []);
        textTask?.cancel();
        const textHost = element('div',{class:'atlas-text-content'});
        const textView = pdfPage.getViewport({scale:displayWidth/natural.width});
        textHost.style.setProperty('--scale-factor',textView.scale);
        textLayer.replaceChildren(textHost);
        const api = await window.lectureLoadPdfJs();
        if (ticket !== revision || currentDraw !== drawVersion) return;
        textTask = new api.TextLayer({textContentSource:pdfPage.streamTextContent(),container:textHost,viewport:textView});
        textTask.render().catch(() => {});
        if (restoreScroll) { restoreScroll = false; pane.scrollTo(at.left || 0,at.scroll || 0); }
      } catch (error) {
        if (ticket === revision && currentDraw === drawVersion && error.name !== 'RenderingCancelledException') status('Couldn’t draw this page.');
      }
    }
    function changePage(number) {
      if (!documentPdf || number < 1 || number > documentPdf.numPages) return;
      overlay.reset();
      page = number;
      update(doc, { page });
      render();
    }
    const observer = new ResizeObserver(() => {
      if (width === sheet.clientWidth) return;
      width = sheet.clientWidth;
      render();
    });
    observer.observe(sheet);
    const unbindPen = window.lectureStylus.bind(pane, 'pdf', action => {
      if (action === 'slideUp') changePage(page - 1);
      if (action === 'slideDown') changePage(page + 1);
    });
    pdfCleanup = () => { unbindPen(); observer.disconnect(); renderTask?.cancel(); textTask?.cancel(); overlay.reset(); documentPdf?.destroy().catch(() => {}); };
    (async () => {
      try {
        if (!documentPdf) {
          const file = await read('files', doc.id);
          if (ticket !== revision) return;
          documentPdf = await readPdf(file);
          if (ticket !== revision) { await documentPdf.destroy(); return; }
        }
        page = Math.min(Math.max(1, page), documentPdf.numPages);
        doc.page = page;
        render();
      } catch {
        if (ticket === revision) status('Couldn’t open this PDF on this device.');
      }
    })();
  }

  function back() {
    if (!view || screen().hidden) return false;
    if (window.lectureLinks.back()) return true;
    window.lectureShowScreen(view.origin === 'map' ? 'map' : 'library');
    return true;
  }

  let thumbnailQueue = Promise.resolve();
  const pendingThumbnails = new Map();
  // Thumbnail jobs run serially. Reuse the parsed file while neighboring pages are requested.
  let thumbnailDocument, thumbnailIdle;
  async function releaseThumbnailDocument() {
    const previous = thumbnailDocument;
    thumbnailDocument = null;
    await previous?.pdf.destroy();
  }
  function pdfThumbnail(id, number = 1, thumbnailSize = 768) {
    const key = 'thumbnail/' + thumbnailSize + '/' + id + (number === 1 ? '' : '/page/' + number);
    if (pendingThumbnails.has(key)) return pendingThumbnails.get(key);
    const job = thumbnailQueue.then(async () => {
      const saved = await read('files', key);
      const record = pending.get(id) || await read('documents',id);
      const strokes = record?.ink?.[number] || [];
      const revision = strokes.map(s => s.id).join(',');
      if (typeof saved === 'string' && !revision) return saved;
      if (saved && typeof saved === 'object' && saved.revision === revision) return saved.image;
      clearTimeout(thumbnailIdle);
      if (thumbnailDocument?.id !== id) {
        await releaseThumbnailDocument();
        const file = await read('files', id);
        if (!file) return '';
        thumbnailDocument = { id, pdf: await readPdf(file) };
      }
      try {
        const page = await thumbnailDocument.pdf.getPage(number);
        const natural = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: thumbnailSize / Math.max(natural.width, natural.height) });
        const canvas = element('canvas');
        canvas.width = Math.max(1, Math.ceil(viewport.width));
        canvas.height = Math.max(1, Math.ceil(viewport.height));
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        window.lecturePdfInk.paint(canvas.getContext('2d'),viewport,strokes);
        page.cleanup();
        const image = canvas.toDataURL('image/png');
        const connection = await db();
        await new Promise((resolve, reject) => {
          const tx = connection.transaction(['documents', 'files'], 'readwrite');
          const exists = tx.objectStore('documents').getKey(id);
          exists.onsuccess = () => { if (exists.result !== undefined) tx.objectStore('files').put(revision ? {revision,image} : image, key); };
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
        });
        return image;
      } finally { thumbnailIdle = setTimeout(() => releaseThumbnailDocument().catch(() => {}), preferences.number('documentThumbnailMs')); }
    });
    pendingThumbnails.set(key, job);
    thumbnailQueue = job.catch(() => {}).finally(() => pendingThumbnails.delete(key));
    return job;
  }
  async function previewBody(id) {
    const saved = await read('files', 'text-preview/' + id);
    if (saved !== undefined) return saved;
    // Upgrade older files once. New previews are committed with their source.
    const connection = await db();
    return new Promise((resolve, reject) => {
      const tx = connection.transaction(['documents', 'files'], 'readwrite');
      const request = tx.objectStore('documents').get(id);
      let result = '';
      request.onsuccess = () => {
        if (!request.result) return;
        result = window.lecturePreviews.textCopy(request.result);
        tx.objectStore('files').put(result, 'text-preview/' + id);
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error);
    });
  }
  async function noteBody(id) { return (await read('documents', id))?.body || ''; }
  async function whenSaved() {
    await prepare();
    await Promise.all([...pending.keys()].map(flush));
    if (pending.size) throw Error('Save the pending document edits before backing up.');
  }
  window.lectureMiniApps = {
    async importBundle({id,kind,title,data,file}) {
      await prepare();
      const blob = file ? await (await fetch(file)).blob() : undefined;
      await persist({...data,id,kind,title},blob);
    },
    record: id => pending.get(id) || read('documents',id),
    file: id => read('files',id),
    readPdf,
    output:documentOutput,
    applyRemoteText(id,data) {
      const doc=view?.doc;
      if (!doc || doc.id!==id || !['note','html'].includes(doc.kind) || pending.has(id)) return false;
      const area=screen().querySelector('.lm-body'), start=area.selectionStart,end=area.selectionEnd,scroll=area.scrollTop;
      const fresh={...data,id,title:data.title};
      edit(fresh,view.origin,undefined,undefined,1,{offset:start,length:end-start,scroll});
      return true;
    },
    location() {
      if (!view?.doc) return;
      const {kind,id,title,page} = view.doc;
      const area = screen().querySelector('.lm-body'), pane = screen().querySelector('.lm-pdf');
      return {kind,id,title,at:area ? {offset:area.selectionStart,length:area.selectionEnd-area.selectionStart,scroll:area.scrollTop}
        : {page,zoom:Number(pane?.style.getPropertyValue('--editor-zoom')) || 1,scroll:pane?.scrollTop,left:pane?.scrollLeft}};
    },
    open, create, close, back, catalog, documents, remove, tagEditor, pdfThumbnail, previewBody, noteBody, whenSaved };
  window.lectureWorkspace.documents.register(Object.keys(apps), {
    referenceable: true, list: catalog, find: findCards, create, open: (doc, origin) => open(doc.kind, doc.id, origin, doc.at),
    async remove(id, kind) {
      await remove(id);
      if (kind === 'note') await window.lectureBoardReference.forgetNote(id);
    }
  });
})();
