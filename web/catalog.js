(() => {
  'use strict';
  const page = document.querySelector('main[data-screen="library"]');
  const find = selector => page.querySelector(selector);
  const results = find('.lc-results');
  const status = find('.lc-status');
  const input = find('input[type="search"]');
  const createButton = find('.lc-create');
  const groupButton = find('.lc-new-group');
  const toolbar = find('.lc-toolbar');
  const toolButtons = [...toolbar.querySelectorAll('.lc-tool-button')];
  const navButtons = [...find('.lc-nav').querySelectorAll('[data-route]')];
  const path = find('.lc-path');
  const renameButton = find('.lf-rename');
  const settingsButton = find('.lf-settings');
  const dialog = document.querySelector('.lc-dialog');
  const form = dialog.querySelector('form');
  const nameInput = form.querySelector('#lc-folder-name');
  const submit = form.querySelector('[type="submit"]');
  const errorText = form.querySelector('[role="alert"]');
  const apps = window.lectureTheme.apps;
  const workspace = window.lectureWorkspace;
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const actionNames = { canvas: 'New Canvas', map: 'New Board' };
  let scope = 'library', folderId = null, query = '';
  let catalog = null, generation = 0, editTarget = null;
  let openTool = null, running = null;
  const itemMenu = find('.lc-item-menu');
  const deleteDialog = document.querySelector('.lc-delete-dialog');
  let itemActions, deletionTarget, cleaning;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function button(className, callback) {
    const b = element('button', className);
    b.type = 'button';
    b.addEventListener('click', callback);
    return b;
  }
  const normalize = value => String(value || '').normalize('NFKC').toLocaleLowerCase().trim();
  const byName = (a, b) => collator.compare(a.name, b.name);
  const activeFolder = () => catalog?.groups.get(folderId);

  const queries = new Map();
  const images = new Map();
  function surface(node, style) {
    node.style.backgroundColor = style?.color || '';
    node.style.backgroundImage = '';
    if (style?.image instanceof Blob) {
      if (!images.has(style.image)) images.set(style.image, URL.createObjectURL(style.image));
      node.style.backgroundImage = 'url("' + images.get(style.image) + '")';
    }
    node.classList.toggle('lf-custom', !!(style?.image || style?.color));
  }
  function releaseImages() {
    for (const url of images.values()) URL.revokeObjectURL(url);
    images.clear();
  }
  function index(documents, storage, selectedScope) {
    const ungrouped = [];
    const groups = new Map(storage.groups.sort(byName).map(group => [
      group.id, { ...group, documents: [], children: [], populated: false }
    ]));
    for (const id of storage.assignments.values()) {
      const group = groups.get(id);
      if (group) group.populated = true;
    }
    const roots = [];
    for (const group of groups.values()) (groups.get(group.parentId)?.children || roots).push(group);
    for (const doc of documents) {
      if (selectedScope !== 'library' && doc.kind !== selectedScope) continue;
      const group = groups.get(storage.assignments.get(workspace.sourceKey(doc)));
      const searchable = normalize([doc.title, doc.notebook, ...(doc.tags || [])].filter(Boolean).join(' '));
      (group?.documents || ungrouped).push({ doc, searchable });
    }
    const byTitle = (a, b) => collator.compare(a.doc.title, b.doc.title);
    ungrouped.sort(byTitle);
    function visit(group, ancestors) {
      group.path = [...ancestors, group];
      group.searchable = normalize(group.path.map(f => f.name).join(' / '));
      group.documents.sort(byTitle);
      group.count = group.documents.length;
      for (const child of group.children) {
        visit(child, group.path);
        group.count += child.count;
        group.populated ||= child.populated;
      }
      group.visible = selectedScope === 'library' || group.count > 0 || group.children.some(child => child.visible)
        || (!group.populated && [selectedScope, 'library'].includes(group.scope));
    }
    for (const root of roots) visit(root, []);
    return { groups, roots, ungrouped };
  }
  function enter(id, nextQuery = '') {
    queries.set(folderId, query);
    folderId = id;
    query = nextQuery;
    draw();
    results.scrollTop = 0;
    find('.lc-workspace').scrollTop = 0;
  }
  function header() {
    const folder = activeFolder();
    const title = folder?.name || apps[scope].name;
    page.dataset.scope = scope;
    const heading = find('#lui-library-title');
    if (folder) {
      const rename = button('lf-title', () => showFolderDialog(folder));
      rename.textContent = title;
      heading.replaceChildren(rename);
    } else heading.textContent = title;
    renameButton.hidden = settingsButton.hidden = !folder;
    surface(find('.lc-workspace'), folder?.background);
    for (const link of navButtons) {
      if (link.dataset.route === scope) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    path.hidden = !folder;
    path.replaceChildren();
    if (folder) {
      for (const parent of [{id: null, name: apps[scope].name}, ...folder.path.slice(0, -1)]) {
        const crumb = button('lui-quiet', () => enter(parent.id, queries.get(parent.id) || ''));
        crumb.textContent = parent.name;
        crumb.setAttribute('aria-label', 'Back to ' + parent.name);
        crumb.dataset.destination = parent.id || '';
        path.append(crumb, element('span', '', '/'));
      }
    }
    toolbar.hidden = scope !== 'library';
    find('.lc-actions').hidden = scope === 'library';
    find('.lc-create-label').textContent = actionNames[scope] || apps[scope].create || '';
    input.setAttribute('aria-label', 'Search ' + title);
    input.placeholder = folder ? 'Search this folder by name or tag' : 'Search by name, tag or folder';
    if (input.value !== query) input.value = query;
  }

  function section(title, items, makeCard, emptyText, type) {
    const section = element('section', 'lc-section');
    section.setAttribute('aria-label', title);
    const head = element('div', 'lc-section-head');
    const count = element('span', 'lc-count', String(items.length));
    count.setAttribute('aria-hidden', 'true');
    head.append(element('h2', '', title), count);
    section.append(head);
    if (items.length) {
      const grid = element('div', 'lc-grid ' + type);
      grid.append(...items.map(makeCard));
      section.append(grid);
    } else section.append(element('p', 'lc-empty', emptyText));
    return section;
  }

  const calendar = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  function caption(name, createdAt) {
    const info = element('span', 'lc-info');
    const title = element('strong', '', name);
    title.title = name;
    const dated = Number.isFinite(createdAt) && !Number.isNaN(new Date(createdAt).getTime());
    const date = element(dated ? 'time' : 'small', '', dated ? calendar.format(createdAt) : 'Date unavailable');
    if (dated) {
      date.dateTime = new Date(createdAt).toISOString();
      date.title = 'Created ' + calendar.format(createdAt);
    } else date.title = 'The creation date was not recorded.';
    info.append(title, date);
    return info;
  }

  const previewSources = new WeakMap();
  let referenceSources = new Map();
  const visiblePreviews = new Set();
  let previewFrame;
  let pendingPreviewSave;
  function schedulePreview() {
    if (pendingPreviewSave || previewFrame !== undefined || !visiblePreviews.size || page.hidden) return;
    // Start one tile per display frame. Canvas thumbnails and embedded HTML
    // shouldn't all begin decoding when the Library first becomes interactive.
    previewFrame = requestAnimationFrame(() => {
      previewFrame = undefined;
      const surface = visiblePreviews.values().next().value;
      if (!surface || page.hidden || pendingPreviewSave) return;
      visiblePreviews.delete(surface);
      previewObserver.unobserve(surface);
      const doc = previewSources.get(surface);
      if (doc && surface.isConnected) fillPreview(surface,doc).catch(() => {});
      schedulePreview();
    });
  }
  const previewObserver = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting && target.isConnected) visiblePreviews.add(target);
      else visiblePreviews.delete(target);
    }
    schedulePreview();
  }, { rootMargin: '120px' });
  function resetPreviewQueue() {
    previewObserver.disconnect();
    visiblePreviews.clear();
    if (previewFrame !== undefined) cancelAnimationFrame(previewFrame);
    previewFrame = undefined;
  }

  const previewTickets = new WeakMap();
  function displayPreview(surface, content) {
    for (const child of [...surface.children]) if (!child.classList.contains('lc-type-art')) child.remove();
    if (content) surface.prepend(content);
    surface.classList.toggle('lc-has-content', Boolean(content));
  }
  async function fillPreview(surface, doc) {
    const ticket = Symbol();
    previewTickets.set(surface, ticket);
    surface.dataset.previewSource = workspace.sourceKey(doc);
    const content = await window.lecturePreviews.element(doc, referenceSources);
    if (previewTickets.get(surface) === ticket && surface.isConnected && !page.hidden) displayPreview(surface, content);
  }
  window.lecturePreviews.onPublished(({ source, markup }) => {
    if (page.hidden) return;
    for (const surface of page.querySelectorAll('[data-preview-source="' + CSS.escape(source) + '"]')) {
      previewTickets.delete(surface);
      displayPreview(surface, window.lectureBoard.previewNode(markup));
    }
  });

  function documentCard({ doc }) {
    const card = element('div', 'lc-doc');
    card.dataset.itemKind = doc.kind;
    card.dataset.itemId = doc.id;
    const open = button('lc-doc-open', () => workspace.documents.open(doc, 'library'));
    const cover = element('span', 'lc-tile-preview');
    cover.setAttribute('aria-hidden', 'true');
    cover.append(window.lectureTheme.icon(doc.kind, 'lc-type-art'));
    previewSources.set(cover, doc);
    previewObserver.observe(cover);
    open.append(cover, caption(doc.title, doc.createdAt));
    open.draggable = false;
    open.title = apps[doc.kind].name + ' · ' + doc.title;
    const expand = window.lectureUI.iconButton('Enlarge preview of ' + doc.title, 'zoom-in', () => {
      const dialog = element('dialog', 'lui-dialog lc-expanded-preview');
      dialog.dataset.itemKind = doc.kind;
      dialog.setAttribute('aria-label', 'Preview of ' + doc.title);
      const header = element('header', 'lc-expanded-head');
      const close = window.lectureUI.iconButton('Close preview', 'dismiss', () => dialog.close(), true);
      header.append(window.lectureTheme.icon(doc.kind, 'lc-nav-icon'), element('strong', '', doc.title), close);
      const preview = element('div', 'lc-tile-preview');
      preview.append(window.lectureTheme.icon(doc.kind, 'lc-type-art'));
      dialog.append(header, preview);
      page.append(dialog);
      dialog.addEventListener('close', () => dialog.remove(), { once: true });
      window.lecturePanels.showDialog(dialog);
      fillPreview(preview, doc).catch(() => {});
    }, true);
    expand.classList.add('lc-enlarge');
    card.append(open, expand);
    return card;
  }

  function groupCard(group) {
    const wrap = element('div', 'lf-card');
    wrap.dataset.itemKind = 'folder';
    wrap.dataset.itemId = wrap.dataset.destination = group.id;
    const card = button('lc-album', () => enter(group.id, terms().every(term => group.searchable.includes(term)) ? '' : query));
    card.draggable = false;
    const cover = element('span', 'lc-tile-preview lc-cover');
    cover.setAttribute('aria-hidden', 'true');
    surface(cover, group.cover);
    if (!group.cover?.image && !group.cover?.color) cover.append(element('span', 'lc-folder-icon'));
    card.append(cover, caption(group.name, group.createdAt));
    const rename = window.lectureUI.iconButton('Rename ' + group.name, 'pencil', () => showFolderDialog(group));
    rename.classList.add('lf-card-rename');
    const gear = window.lectureUI.iconButton('Appearance of ' + group.name, 'settings', () => appearance(group));
    gear.classList.add('lf-card-gear');
    wrap.append(card, rename, gear);
    return wrap;
  }

  function terms() {
    return normalize(query).split(/\s+/).map(word => word.replace(/^#+/, '')).filter(Boolean);
  }
  function draw() {
    if (itemActions) itemActions.dismiss();
    header();
    if (!catalog) return;
    const words = terms();
    const folder = activeFolder();
    const matches = text => words.every(word => text.includes(word));
    const docs = folder?.documents || catalog.ungrouped;
    const direct = docs.filter(row => matches(row.searchable + ' ' + (folder?.searchable || '')));
    const albums = [];
    function searchBranch(group) {
      return matches(group.searchable) || group.documents.some(row => matches(group.searchable + ' ' + row.searchable))
        || group.children.some(child => child.visible && searchBranch(child));
    }
    for (const group of folder?.children || catalog.roots) {
      if (group.visible && (!words.length || searchBranch(group))) albums.push(group);
    }
    resetPreviewQueue();
    results.replaceChildren(section(folder ? 'Documents' : 'Unfiled', direct, documentCard,
      words.length ? 'No matching documents.' : (folder ? 'No documents in this folder.' : 'No unfiled documents yet.'), 'lc-docs'),
      section('Folders', albums, groupCard, words.length ? 'No matching folders.' : 'No folders yet.', 'lc-albums'));
  }

  async function render({previewsAfter} = {}) {
    const ticket = ++generation;
    if (previewsAfter) {
      // Show the cards immediately. Their decoders can use the saved revision
      // once the outgoing editor has finished its write.
      pendingPreviewSave = previewsAfter;
      const resume = () => {
        if (pendingPreviewSave !== previewsAfter) return;
        pendingPreviewSave = undefined;
        schedulePreview();
      };
      previewsAfter.then(resume,resume);
    }
    const selectedScope = scope;
    header();
    results.setAttribute('aria-busy', 'true');
    status.textContent = '';
    if (!catalog) {
      results.replaceChildren();
      status.textContent = 'Loading…';
      updateActions();
    }
    try {
      const allTypes = ['library', 'map'].includes(selectedScope);
      const documents = await workspace.documents.list({kind: allTypes ? undefined : selectedScope});
      await window.lectureGroups.ensureCanvasGroups(documents.filter(doc => doc.kind === 'canvas'));
      const storage = await window.lectureGroups.read();
      if (ticket !== generation || page.hidden) return;
      if (storage.deleting.length) {
        catalog = null;
        results.replaceChildren();
        updateActions();
        cleaning ||= finishDeletions(storage.deleting).finally(() => { cleaning = null; });
        await cleaning;
        if (ticket === generation && !page.hidden) return render();
        return;
      }
      releaseImages();
      referenceSources = workspace.documents.referenceIndex(documents);
      catalog = index(documents, storage, selectedScope);
      if (folderId && !activeFolder()) { folderId = null; query = ''; }
      status.textContent = '';
      draw();
    } catch (error) {
      if (ticket !== generation || page.hidden) return;
      status.textContent = (error.name === 'UpgradeBlockedError' ? error.message : 'Couldn’t load this library.') + ' ';
      const retry = button('lui-quiet', render);
      retry.textContent = 'Try again';
      status.append(retry);
    } finally {
      if (ticket === generation) {
        results.removeAttribute('aria-busy');
        updateActions();
      }
    }
  }

  function open(next) {
    closeTool();
    results.scrollTop = 0;
    find('.lc-workspace').scrollTop = 0;
    scope = next;
    folderId = null;
    queries.clear();
    query = '';
    catalog = null;
    window.lectureShowScreen('library');
  }
  function back() {
    if (closeTool(true)) return true;
    if (folderId) {
      const previous = activeFolder();
      const id = previous?.parentId || null;
      enter(id, queries.get(id) || '');
      (folderButton(previous?.id) || input).focus({ preventScroll: true });
    } else if (scope !== 'library') open('library');
    else return false;
    return true;
  }
  input.addEventListener('input', () => { query = input.value; draw(); });
  renameButton.addEventListener('click', () => showFolderDialog(activeFolder()));
  settingsButton.addEventListener('click', () => appearance(activeFolder()));
  function updateActions() {
    const disabled = !catalog || (running && running.scope === scope && running.folderId === folderId);
    for (const control of [createButton, groupButton, ...toolButtons]) control.disabled = !!disabled;
  }
  async function launch(kind, fromFile = kind === 'pdf') {
    if (!catalog || createButton.disabled) return;
    if (kind === 'folder') return showFolderDialog();
    const action = { scope, folderId };
    running = action;
    updateActions();
    status.textContent = '';
    try {
      await workspace.documents.create(kind, folderId, {fromFile});
    } catch (error) {
      if (!page.hidden && action.scope === scope && action.folderId === folderId) status.textContent = error.message || 'Couldn’t create this document.';
    } finally {
      if (running === action) running = null;
      updateActions();
    }
  }
  createButton.addEventListener('click', () => launch(scope));

  function closeTool(restoreFocus = false) {
    if (!openTool) return false;
    const trigger = openTool;
    openTool = null;
    const menu = document.getElementById(trigger.getAttribute('aria-controls'));
    menu.hidden = true;
    window.lecturePanels.release(menu);
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus) trigger.focus();
    return true;
  }
  for (const trigger of toolButtons) {
    trigger.addEventListener('click', () => {
      const wasOpen = trigger === openTool;
      closeTool();
      if (wasOpen) return;
      openTool = trigger;
      trigger.setAttribute('aria-expanded', 'true');
      const menu = document.getElementById(trigger.getAttribute('aria-controls'));
      menu.hidden = false;
      window.lecturePanels.open(menu, () => closeTool(true));
    });
  }
  function option(kind, label, art, action) {
    const item = button('lc-option', () => { closeTool(true); action?.(); });
    item.dataset.choice = kind;
    const icon = element('span', 'lc-option-icon');
    if (art === 'folder') icon.append(element('span', 'lc-folder-icon'));
    else icon.dataset.art = art;
    icon.setAttribute('aria-hidden', 'true');
    item.append(icon, element('span', '', label));
    return item;
  }
  const newMenu = find('#lc-new-menu');
  const newSections = [
    ['Documents', ['note', 'html']],
    ['Organize', ['folder']],
    ['Visual workspace', ['canvas', 'map']]
  ];
  for (const [name, kinds] of newSections) {
    const group = element('div', 'lc-option-group');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', name);
    group.append(element('span', 'lc-option-heading', name));
    for (const kind of kinds) {
      const label = kind === 'folder' ? 'New folder' : actionNames[kind] || apps[kind].create;
      const art = kind === 'folder' ? 'folder' : apps[kind].art;
      group.append(option(kind, label, art, () => launch(kind)));
    }
    newMenu.append(group);
  }
  for (const [kind, label] of [['pdf', 'PDF document'], ['html', 'HTML file'], ['note', 'Text file (.txt)']]) {
    find('#lc-upload-menu').append(option(kind, label, apps[kind].art, () => launch(kind, true)));
  }
  find('#lc-upload-menu').append(option('backup', 'Library backup…', 'save', () => window.lectureRecovery.openBackup()));
  toolbar.addEventListener('keydown', event => {
    if (event.key === 'Escape' && closeTool(true)) {
      event.preventDefault();
      event.stopPropagation();
    }
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    const trigger = event.target.closest('.lc-tool')?.querySelector('.lc-tool-button');
    if (!trigger) return;
    event.preventDefault();
    if (openTool !== trigger) trigger.click();
    const choices = [...trigger.parentElement.querySelectorAll('.lc-option:not([hidden])')];
    const position = choices.indexOf(document.activeElement);
    const next = event.key === 'ArrowDown' ? position + 1 : (position < 0 ? choices.length - 1 : position - 1);
    choices[(next + choices.length) % choices.length].focus();
  });

  function folderButton(id) {
    return results.querySelector('.lf-card[data-item-id="' + CSS.escape(id) + '"] .lc-album');
  }
  function suggestedFolderName() {
    const siblings = activeFolder()?.children || catalog.roots;
    const names = new Set(siblings.map(folder => normalize(folder.name)));
    let name = 'Untitled folder';
    for (let n = 2; names.has(normalize(name)); n++) name = 'Untitled folder ' + n;
    return name;
  }
  function showFolderDialog(folder = null) {
    if (dialog.open) return;
    editTarget = { folder, scope, folderId };
    form.querySelector('h2').textContent = folder ? 'Rename folder' : 'New folder';
    submit.textContent = folder ? 'Rename' : 'Create';
    submit.disabled = false;
    errorText.textContent = '';
    nameInput.readOnly = false;
    nameInput.value = folder ? folder.name : suggestedFolderName();
    window.lecturePanels.showDialog(dialog);
    nameInput.focus();
    nameInput.select();
  }
  async function moveItem(item, to) {
    if (item.kind === 'folder') await window.lectureGroups.update(item.id, { parentId: to });
    else await window.lectureGroups.assign(item.kind, item.id, to);
  }
  groupButton.addEventListener('click', () => launch('folder'));
  form.querySelector('[type="button"]').addEventListener('click', () => dialog.close());
  nameInput.addEventListener('input', () => {
    submit.disabled = !nameInput.value.trim();
    errorText.textContent = '';
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    nameInput.readOnly = true;
    const action = editTarget;
    const inOrigin = () => !page.hidden && scope === action.scope && folderId === action.folderId;
    try {
      let createdId;
      if (action.folder) await window.lectureGroups.update(action.folder.id, { name: nameInput.value });
      else createdId = await window.lectureGroups.create(nameInput.value, action.scope, action.folderId);
      if (editTarget === action && dialog.open) dialog.close();
      if (!inOrigin()) return;
      await render();
      if (!createdId || !inOrigin() || editTarget !== action || dialog.open) return;
      if (query && !folderButton(createdId)) {
        query = '';
        draw();
      }
      const tile = folderButton(createdId);
      tile?.focus({ preventScroll: true });
      tile?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } catch (error) {
      if (editTarget === action && dialog.open) {
        errorText.textContent = error.message || 'Couldn’t save this folder.';
        nameInput.readOnly = false;
        submit.disabled = false;
        nameInput.focus();
      }
    }
  });
  function appearance(folder) {
    window.lectureFolderUI.appearance(folder, async changes => {
      await window.lectureGroups.update(folder.id, changes);
      await render();
    });
  }
  async function fileItem(item, destination) {
    try { await moveItem(item, destination); await render(); return true; }
    catch (error) { status.textContent = error.message || 'Couldn’t move this item.'; return false; }
  }
  async function finishDeletions(keys) {
    for (const key of keys) {
      await workspace.documents.remove(workspace.parseKey(key));
    }
  }

  function showActions(card, x, y, cancelHold) {
    itemActions?.dismiss();
    const opener = card.querySelector('.lc-doc-open, .lc-album');
    const rect = opener.getBoundingClientRect();
    const target = { kind: card.dataset.itemKind, id: card.dataset.itemId, title: card.querySelector('.lc-info strong').textContent };
    if (!x && !y) { x = rect.left + rect.width / 2; y = rect.top + rect.height / 2; }
    itemMenu.hidden = false;
    const margin = 8;
    itemMenu.style.left = Math.max(margin, Math.min(x, innerWidth - itemMenu.offsetWidth - margin)) + 'px';
    itemMenu.style.top = (y + margin + itemMenu.offsetHeight <= innerHeight ? y + margin : Math.max(margin, y - itemMenu.offsetHeight - margin)) + 'px';
    function close() {
      if (itemActions !== actions) return;
      itemMenu.hidden = true;
      window.lecturePanels.release(itemMenu);
      itemActions = null;
    }
    function dismiss() {
      close();
      cancelHold?.();
      opener.focus({ preventScroll: true });
    }
    const actions = { target, opener, close, dismiss,
      released() {
        cancelHold = null;
        window.lecturePanels.release(itemMenu);
        window.lecturePanels.open(itemMenu, dismiss);
      }
    };
    itemActions = actions;
    window.lecturePanels.open(itemMenu, dismiss, { also: cancelHold ? [card] : [] });
    return actions;
  }
  itemMenu.querySelector('[data-delete-item]').addEventListener('click', () => {
    if (!itemActions) return;
    const { target, opener } = itemActions;
    itemActions.dismiss();
    deletionTarget = { ...target, opener };
    deleteDialog.querySelector('h2').textContent = 'Move “' + target.title + '” to Trash?';
    deleteDialog.querySelector('.lc-delete-message').textContent = target.kind === 'folder'
      ? 'You can restore this folder, its subfolders, and all documents inside from Trash.'
      : target.kind === 'map' ? 'You can restore this Board from Trash. Its source documents stay in your Library.'
      : 'You can restore this document and its Board references from Trash.';
    deleteDialog.querySelector('[value="delete"]').textContent = 'Move to Trash';
    deleteDialog.querySelector('[role="alert"]').hidden = true;
    deleteDialog.returnValue = '';
    deleteDialog.querySelector('[value="delete"]').disabled = false;
    window.lecturePanels.showDialog(deleteDialog);
  });
  deleteDialog.querySelector('form').addEventListener('submit', async event => {
    if (event.submitter?.value !== 'delete') return;
    event.preventDefault();
    const target = deletionTarget;
    if (!target || event.submitter.disabled) return;
    event.submitter.disabled = true;
    try {
      await window.lectureGroups.moveToTrash(target);
      if (deleteDialog.open && deletionTarget === target) deleteDialog.close('delete');
      cutItem = null;
      if (!page.hidden) await render();
    } catch (error) {
      if (deletionTarget !== target || !deleteDialog.open) return;
      const message = deleteDialog.querySelector('[role="alert"]');
      message.textContent = error.message || 'Couldn’t delete this item.';
      message.hidden = false;
      deleteDialog.querySelector('[value="delete"]').disabled = false;
    }
  });
  deleteDialog.addEventListener('close', () => {
    if (deleteDialog.open) return;
    if (!page.hidden) (deleteDialog.returnValue === 'delete' ? input : deletionTarget?.opener)?.focus({preventScroll:true});
    deletionTarget = null;
  });
  const resetDrag = window.lectureFolderUI.drag(page, fileItem, showActions);
  let cutItem = null;
  document.addEventListener('keydown', async event => {
    if (page.hidden || !window.lecturePanels.allows(page) || window.lectureShortcuts.typing(event)) return;
    const tile = event.target.closest('.lc-album, .lc-doc-open')?.parentElement;
    if (tile && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
      event.preventDefault();
      showActions(tile, 0, 0);
    } else if (window.lectureShortcuts.matches('library.cut', event) && tile) {
      event.preventDefault();
      cutItem = { kind: tile.dataset.itemKind, id: tile.dataset.itemId };
      status.textContent = 'Open a destination folder and paste.';
    } else if (window.lectureShortcuts.matches('library.paste', event) && cutItem) {
      event.preventDefault();
      if (await fileItem(cutItem, folderId)) cutItem = null;
    }
  });
  function leave() {
    itemActions?.dismiss();
    resetDrag();
    resetPreviewQueue();
    results.replaceChildren();
    releaseImages();
  }
  window.lectureCatalog = { open, render, back, leave, get scope() { return scope; }, get folderId() { return folderId; } };
})();
