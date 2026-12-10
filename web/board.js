(() => {
  'use strict';
  const prefix = window.lectureWorkspace.storageName('lecture-mind-map-v1/');
  const nodeWidth = 210;
  const nodeHeight = 136;
  const gap = 24;
  const reference = window.lectureBoardReference;
  const motion = window.lectureMotion;
  const linkedNodes = record => record.nodes.filter(node=>node.kind !== 'gif');
  const cardChrome = { horizontal: 22, vertical: 59, pageGap: 8 };
  const preferences = window.lectureDeviceSettings;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const kindName = kind => window.lectureTheme.apps[kind]?.name || 'Document';
  const page = document.querySelector('main[data-screen="map"]');
  const svgNS = 'http://www.w3.org/2000/svg';
  let board, selected, connecting, viewport, world, sheet, lines, observer, sizeObserver;
  let sources = new Map();
  const unsaved = new Map();
  let generation = 0;
  let camera, activeCardDrag;
  let message, history, editorBar, presenting;
  function removeSelectedReference() {
    if (!selected || !board) return false;
    activeCardDrag?.cancel();
    const id = selected;
    board.nodes = board.nodes.filter(item => item.id !== id);
    board.links = board.links.filter(edge => !edge.includes(id));
    selected = connecting = null;
    store();
    renderNodes();
    viewport.focus({preventScroll:true});
    return true;
  }
  window.lectureStylus.bind(page, 'board', action => action === 'delete' && removeSelectedReference());

  function snapshot() {
    return structuredClone({ title: board.title, tags: board.tags, appearance: board.appearance, order:board.order, nodes: board.nodes, links: board.links });
  }

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function button(label, cls, onClick) {
    const b = el('button', cls, label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }
  const art = kind => window.lectureTheme.icon(kind);
  function savedBoards() {
    const result = new Map();
    let keys;
    try { keys = Object.keys(localStorage); } catch { keys = []; }
    for (const key of keys) {
      if (!key.startsWith(prefix)) continue;
      try {
        const record = JSON.parse(localStorage.getItem(key));
        if (record?.id && Array.isArray(record.nodes) && Array.isArray(record.links)) result.set(record.id, record);
      } catch { /* Other boards can still open. */ }
    }
    for (const [id, record] of unsaved) result.set(id, record);
    return [...result.values()].sort((a,b) => b.updatedAt - a.updatedAt);
  }
  const previews = window.lecturePreviews;
  const {documents, sourceKey: key} = window.lectureWorkspace;
  const sourceLinks = new Map(), boardLinks = new Map();
  let indexed = false;
  const nodeSource = node => ({kind: node.kind, id: node.ref});
  function indexReferences(record) {
    const next = new Set(linkedNodes(record).map(node => key(nodeSource(node))));
    for (const source of boardLinks.get(record.id) || []) {
      if (!next.has(source)) {
        const dependents = sourceLinks.get(source);
        dependents.delete(record.id);
        if (!dependents.size) sourceLinks.delete(source);
      }
    }
    for (const source of next) {
      if (!sourceLinks.has(source)) sourceLinks.set(source, new Set());
      sourceLinks.get(source).add(record.id);
    }
    boardLinks.set(record.id, next);
  }
  window.addEventListener('storage', e => {
    if (!e.key || e.key.startsWith(prefix)) { indexed = false; sourceLinks.clear(); boardLinks.clear(); }
  });
  function sourcesOf(record) {
    return documents.resolveReferences(linkedNodes(record).map(nodeSource));
  }
  function queuePreview(id) {
    previews.schedule(prefix + id, async current => {
      const record = JSON.parse(localStorage.getItem(prefix + id));
      if (record && current()) {
        const docs = await sourcesOf(record);
        if (!current()) return;
        const markup = await savedThumbnail(record, docs);
        if (current()) previews.published(key({kind: 'map', id}), markup);
      }
    });
  }
  documents.onChange(change => {
    if (change.kind === 'map') return;
    if (!indexed) { savedBoards().forEach(indexReferences); indexed = true; }
    for (const id of sourceLinks.get(change.key) || []) queuePreview(id);
  });

  function store(field) {
    history.record(snapshot(), field);
    editorBar?.refresh();
    persist();
  }
  function persist() {
    board.updatedAt = Date.now();
    board.previewRevision = crypto.randomUUID();
    try {
      localStorage.setItem(prefix + board.id, JSON.stringify(board));
      unsaved.delete(board.id);
      indexReferences(board);
      queuePreview(board.id);
      documents.saved({kind: 'map', id: board.id});
    } catch {
      unsaved.set(board.id, board);
      if (message) message.textContent = 'Couldn’t save this Board. Check device storage.';
    }
  }
  function catalog() {
    return savedBoards().map(record => ({
      id: record.id, kind: 'map', title: record.title, tags: record.tags || [], createdAt: record.createdAt, previewRevision:record.previewRevision, backlinkNodes:() => linkedNodes(record),
      preview: async docs => {
        await previews.jobs.flush(prefix + record.id);
        const markup = await savedThumbnail(record, docs);
        return previewNode(markup);
      },
      open: () => open(record.id)
    }));
  }
  async function remove(id) {
    localStorage.removeItem(prefix + id);
    unsaved.delete(id);
    indexReferences({ id, nodes: [] });
    boardLinks.delete(id);
    previews.jobs.cancel(prefix + id);
    await previews.forget(key({kind: 'map', id}));
  }
  function open(id,at) {
    if (!id) return window.lectureCatalog.open('map');
    board = unsaved.get(id) || JSON.parse(localStorage.getItem(prefix + id));
    if (!board) throw new Error('This Board is unavailable.');
    history = window.lectureUI.editHistory(snapshot());
    selected = at?.node || null;
    presenting = at?.slide || null;
    connecting = null;
    camera?.dispose();
    camera = null;
    window.lectureShowScreen('map');
  }

  function sourceOf(node, docs = sources) { return docs.get(key({ kind: node.kind, id: node.ref })); }
  function singleSize(node) {
    return { width: node.width || nodeWidth, height: node.height || nodeHeight };
  }
  function dimensions(node, doc = sourceOf(node)) {
    let { width, height } = singleSize(node);
    const scale = width / nodeWidth;
    if (node.display?.mode === 'long' && reference.supports(node.kind)) {
      const extra = reference.count(doc) - 1;
      if (node.display.direction === 'horizontal') width += extra * (width - (cardChrome.horizontal - cardChrome.pageGap) * scale);
      else height += extra * (height - (cardChrome.vertical - cardChrome.pageGap) * scale);
    }
    return { width, height, scale };
  }
  function boundsOf(node, doc) {
    const { width, height } = dimensions(node, doc);
    const radians = (node.rotation || 0) * Math.PI / 180;
    const c = Math.abs(Math.cos(radians)), s = Math.abs(Math.sin(radians));
    const dx = (width * c + height * s) / 2, dy = (width * s + height * c) / 2;
    const cx = node.x + width / 2, cy = node.y + height / 2;
    return { left: cx - dx, top: cy - dy, right: cx + dx, bottom: cy + dy };
  }
  function keepInWorld(node) {
    const {left, top} = boundsOf(node);
    node.x -= Math.min(0, left);
    node.y -= Math.min(0, top);
  }
  function applySize(card, node, doc) {
    const { width, height, scale } = dimensions(node, doc);
    card.style.width = width + 'px';
    card.style.height = height + 'px';
    card.style.setProperty('--lb-scale', scale);
  }
  async function prepareReferences(record, docs) {
    await Promise.all([...new Set(linkedNodes(record).map(node => sourceOf(node, docs)))].map(doc => reference.prepare(doc)));
  }
  function referenceCard(node, doc, interactive) {
    const card = el(interactive ? 'button' : 'div', 'lb-node');
    const title = doc?.title || node.title || 'Untitled';
    applySize(card, node, doc);
    const head = el('span', 'lb-node-head');
    head.append(node.kind === 'gif' ? window.lectureUI.art('gallery',true) : art(node.kind), el('strong', '', title));
    const body = el('span', 'lb-preview', doc ? kindName(node.kind) : 'Source unavailable');
    body.dataset.source = key({ kind: node.kind, id: node.ref });
    if (doc && reference.supports(node.kind)) {
      card.classList.add('lb-paged-card');
      const display = reference.settings(node, doc);
      body.classList.add('lb-page-strip');
      body.dataset.direction = display.direction;
      const count = display.mode === 'long' ? reference.count(doc) : 1;
      body.replaceChildren();
      for (let i = 0; i < count; i++) {
        const slot = el('span', 'lb-ref-page');
        const number = display.mode === 'long' ? i + 1 : display.page;
        slot.dataset.page = number;
        slot.setAttribute('aria-label', 'Page ' + number);
        body.append(slot);
      }
    }
    card.append(head, body);
    if (interactive) {
      card.type = 'button';
      card.dataset.id = node.id;
      card.setAttribute('aria-label', 'Select ' + title);
    }
    return { card, body };
  }
  const defaultPaper = { paper: 'dots', page: { profile: 'fit' } };
  const paperInset = 16;
  function paperExtent(appearance, view) {
    return window.lecturePaper.sheetSize(appearance.page, view);
  }
  const paperImages = new WeakMap();
  function paperSheet() {
    const paper = el('div', 'lb-paper');
    paper.setAttribute('aria-hidden', 'true');
    paper.append(el('div', 'lui-page-background'), el('div', 'lui-paper-ruling'));
    return paper;
  }
  function paintSheet(paper, appearance, width, height) {
    const paperStyle = window.lecturePaper;
    paper.dataset.paper = appearance.paper;
    paperStyle.paintPaperColor(paper, appearance.paperColor || '');
    paper.style.width = width + 'px';
    paper.style.height = height + 'px';
    const layer = paper.firstElementChild;
    const bg = appearance.background;
    const resolution = paperStyle.fixedPaper(appearance.page) ? appearance.page : { width, height };
    const previous = paperImages.get(layer);
    if (!bg) {
      paperImages.delete(layer);
      paperStyle.paintBackground(layer, null, resolution);
    } else if (previous?.asset === bg.asset) {
      previous.resolution = resolution;
      previous.background = bg;
      if (previous.data) paperStyle.paintBackground(layer, bg, resolution, previous.data);
    } else {
      paperStyle.paintBackground(layer, null, resolution);
      const image = { asset: bg.asset, background: bg, resolution };
      paperImages.set(layer, image);
      image.ready = window.lectureCanvasStorage.readPageImage(bg.asset).then(data => {
        image.data = data;
        if (paperImages.get(layer) === image) paperStyle.paintBackground(layer, image.background, image.resolution, data);
        return data;
      }).catch(() => undefined);
    }
  }
  async function configure(trigger) {
    const currentBoard = board;
    const appearance = board.appearance || defaultPaper;
    const image = await paperImages.get(sheet.firstElementChild)?.ready;
    if (board !== currentBoard || page.hidden) return;
    camera.configurePaper({
      kindName: 'Board', nameLimit: 160, storeImage: window.lectureCanvasStorage.writePageImage,
      details: { ...appearance, name: board.title, tags: board.tags }, trigger, image,
      apply({ name, tags, ...settings }) {
        board.title = name;
        board.tags = tags;
        const previewSize = appearance.previewSize || { width: viewport.clientWidth, height: viewport.clientHeight };
        board.appearance = { ...settings, previewSize };
        page.querySelector('.lm-title').value = name;
        sizeWorld();
        store();
      }
    });
  }
  function previewNode(markup) {
    if (!markup) return null;
    const svg = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement;
    return document.importNode(svg, true);
  }
  function savedThumbnail(record, docs) {
    if (!record.nodes.length && !record.appearance) return Promise.resolve(null);
    const versions = ['native-paper-1', record.previewRevision || record.updatedAt || 0];
    for (const source of new Set(record.nodes.map(node => key({ kind: node.kind, id: node.ref })))) {
      const doc = docs.get(source);
      versions.push([source, doc?.title, doc?.previewVersion ?? doc?.previewRevision ?? doc?.updatedAt]);
    }
    return previews.copy(key({kind: 'map', id: record.id}), JSON.stringify(versions), async () => {
      const svg = await thumbnail(record, docs);
      return new XMLSerializer().serializeToString(svg);
    });
  }
  async function thumbnail(record, docs) {
    await prepareReferences(record, docs);
    const svg = document.createElementNS(svgNS, 'svg');
    svg.classList.add('lb-map-preview');
    const resources = [];
    const nodes = new Map(record.nodes.map(n => [n.id, n]));
    const appearance = record.appearance;
    const size = appearance?.previewSize && paperExtent(appearance, appearance.previewSize);
    const bounds = record.nodes.map(node => boundsOf(node, sourceOf(node, docs)));
    const left = size || !bounds.length ? 0 : Math.min(...bounds.map(b => b.left)) - gap;
    const top = size || !bounds.length ? 0 : Math.min(...bounds.map(b => b.top)) - gap;
    const width = Math.max(size?.width || 1, ...bounds.map(b => b.right + gap)) - left;
    const height = Math.max(size?.height || 1, ...bounds.map(b => b.bottom + gap)) - top;
    svg.setAttribute('viewBox', [left, top, width, height].join(' '));
    if (size) {
      const paper = paperSheet();
      const frame = document.createElementNS(svgNS, 'foreignObject');
      const fixed = window.lecturePaper.fixedPaper(appearance.page);
      const w = fixed ? size.width : width, h = fixed ? size.height : height;
      frame.setAttribute('width', w); frame.setAttribute('height', h);
      paintSheet(paper, appearance, w, h);
      resources.push(paperImages.get(paper.firstElementChild)?.ready);
      frame.append(paper);
      svg.append(frame);
    }
    appendLinks(svg, record.links, nodes, docs);
    for (const node of record.nodes) {
      const frame = document.createElementNS(svgNS, 'foreignObject');
      const doc = sourceOf(node, docs);
      const { width, height } = dimensions(node, doc);
      for (const [attr, value] of Object.entries({ x: node.x, y: node.y, width, height })) frame.setAttribute(attr, value);
      if (node.rotation) frame.setAttribute('transform', 'rotate(' + [node.rotation, node.x + width / 2, node.y + height / 2].join(' ') + ')');
      const { card, body } = referenceCard(node, doc, false);
      frame.append(card);
      svg.append(frame);
      if (node.kind === 'gif') resources.push(stillGif(body,node));
      else if (doc) resources.push(paintCard(body, doc, node, svg.viewBox.baseVal));
    }
    await Promise.all(resources);
    return svg;
  }

  async function boardStyles() {
    const rules = Array.from(document.styleSheets).filter(sheet => sheet.href && new URL(sheet.href).origin === location.origin)
      .flatMap(sheet => Array.from(sheet.cssRules))
      .filter(rule => rule.selectorText && /:root|data-accent|^#lecture-app-ui$|^#lecture-app-ui \*$|data-art|\.lb-|lm-kind-icon|lui-paper-ruling|lui-page-background/.test(rule.selectorText));
    let css = rules.map(rule => rule.cssText).join('\n');
    const assets = [...new Set(Array.from(css.matchAll(/url\("(assets\/[^"]+)"\)/g), match => match[1]))];
    for (const asset of assets) {
      const response = await fetch(asset);
      if (!response.ok) throw Error('Could not include the Board artwork.');
      css = css.replaceAll('url("' + asset + '")', 'url("' + await window.lectureOutput.asDataURL(await response.blob()) + '")');
    }
    return css;
  }
  function boardOutput() {
    const record = structuredClone(board);
    record.appearance ||= {...defaultPaper};
    record.appearance.previewSize ||= {width:viewport.clientWidth, height:viewport.clientHeight};
    const output = {kind:'map', title:record.title, count:1, printHTML,
      async file() { return new Blob([await printHTML()], {type:'text/html'}); }};
    async function printHTML() {
      const [svg, styles] = await Promise.all([sourcesOf(record).then(docs => thumbnail(record, docs)), boardStyles()]);
      const bounds = svg.viewBox.baseVal;
      const {width, height} = window.lectureOutput.paperPoints(bounds, record.appearance.page);
      output.paper = [width, height];
      const wrap = el('div');
      wrap.id = 'lecture-app-ui';
      wrap.append(svg);
      for (const frame of svg.querySelectorAll('iframe')) {
        frame.setAttribute('sandbox', '');
        frame.srcdoc = window.lectureOutput.staticHTML(frame.srcdoc, frame.title);
      }
      const css = styles + '\n@page{size:' + width + 'pt ' + height + 'pt;margin:0}' +
        'html,body{margin:0;padding:0}#lecture-app-ui{display:block;height:auto;min-height:0;max-width:none;overflow:visible;padding:0}' +
        '#lecture-app-ui .lb-map-preview{position:static;display:block;width:100%;height:auto;aspect-ratio:' + bounds.width + '/' + bounds.height + '}';
      const html = new DOMParser().parseFromString(window.lectureOutput.documentHTML(record.title, wrap.outerHTML, css), 'text/html');
      html.documentElement.dataset.scheme = document.documentElement.dataset.scheme;
      html.documentElement.dataset.accent = document.documentElement.dataset.accent;
      html.documentElement.style.cssText = document.documentElement.style.cssText;
      return '<!doctype html>' + html.documentElement.outerHTML;
    }
    return output;
  }

  async function create(groupId = null) {
    const scope = window.lectureCatalog.scope;
    const createdAt = Date.now();
    const record = { id: crypto.randomUUID(), title: 'Untitled Board', tags: [], nodes: [], links: [], appearance:preferences.paper('board'), createdAt, updatedAt: createdAt };
    if (groupId !== null) await window.lectureGroups.assign('map', record.id, groupId);
    try { localStorage.setItem(prefix + record.id, JSON.stringify(record)); }
    catch {
      if (groupId !== null) await window.lectureGroups.unassign('map', record.id);
      throw new Error('Couldn’t create this Board. Check device storage and try again.');
    }
    documents.saved({kind: 'map', id: record.id});
    if (document.querySelector('#lecture-app-ui').dataset.activeScreen !== 'library'
        || window.lectureCatalog.scope !== scope || window.lectureCatalog.folderId !== groupId) return;
    open(record.id);
    const field = page.querySelector('.lm-title');
    field.focus();
    field.select();
  }

  async function refreshSources(ticket) {
    const docs = await sourcesOf(board);
    if (ticket !== generation || !board) return;
    await prepareReferences(board, docs);
    if (ticket !== generation || !board) return;
    sources = docs;
    return true;
  }
  function resume() {
    observer?.disconnect();
    sizeObserver?.disconnect();
    const ticket = ++generation;
    if (!board) { window.lectureCatalog.open('map'); return; }
    const previousView = camera && { zoom: camera.zoom, pan: { ...camera.pan } };
    activeCardDrag?.cancel();
    camera?.dispose();
    const shell = el('div', 'lb-workspace');
    const add = button('', 'lui-primary le-extra', chooseSource);
    add.disabled = true;
    add.setAttribute('aria-label', 'Add reference');
    add.title = 'Add reference';
    add.append(window.lectureUI.art('add', true), el('span', 'le-extra-label', 'Add reference'));
    viewport = el('div', 'lb-viewport');
    viewport.tabIndex = 0;
    viewport.setAttribute('aria-label','Mind map');
    world = el('div', 'lb-world');
    sheet = paperSheet();
    viewport.append(world);
    camera = new window.lecturePages.BoardPage(page, viewport, world, {
      extended: true,
      paper: () => window.lecturePaper.fixedPaper(board?.appearance?.page) ? sheet : null,
      pointer: () => activeCardDrag?.id,
      panOn: e => !e.target.closest('.lb-node, [data-selection-handle]'),
      changed: renderBoardSelection,
      cancelInteraction: () => activeCardDrag?.cancel()
    });
    setupDrag();
    if (previousView) Object.assign(camera, previousView);
    else camera.zoom = preferences.habit('boardZoom',1);
    editorBar = camera.editorBar({
      title: board.title, titleLabel: 'Board title', history, configure, output: boardOutput,
      backLabel: window.lectureCatalog.scope === 'map' ? 'Back to Boards' : 'Back to Library',
      back: () => { connecting = null; back(); },
      rename: title => { board.title = title; store('title'); },
      extra: add,
      restore(state) {
        Object.assign(board, state);
        selected = connecting = null;
        persist();
        resume();
      }
    });
    const head = editorBar.head;
    const present = window.lectureLinks.action('Present',presentationOrder);
    head.querySelector('.le-more')?.before(present);
    const properties = el('div', 'lb-properties');
    const tools = el('div','lb-tools');
    tools.setAttribute('aria-label','Selected reference');
    properties.append(tools);
    message = el('p','lm-status');
    message.setAttribute('role', 'status');
    shell.append(head, properties, message, viewport);
    page.replaceChildren(shell);
    motion.refresh();
    camera.zoomBar = window.lectureUI.zoomControls(camera.zoom, (value, reset) => camera.setZoom(value, reset), () => camera.zoom, camera);
    shell.append(camera.zoomBar);
    sizeObserver = new ResizeObserver(sizeWorld);
    sizeObserver.observe(viewport);
    const visiblePages = new WeakMap();
    observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const target = entry.target;
        if (!world.contains(target)) continue;
        const long = target.dataset.page && target.parentElement.childElementCount > 1;
        if (!entry.isIntersecting) {
          if (long) { visiblePages.delete(target); target.replaceChildren(); }
          continue;
        }
        if (!long) observer.unobserve(target);
        const doc = sources.get(target.closest('[data-source]').dataset.source);
        if (!doc) continue;
        const token = {};
        visiblePages.set(target, token);
        const current = () => target.isConnected && visiblePages.get(target) === token;
        const painting = target.dataset.page ? reference.paint(target, doc, Number(target.dataset.page), undefined, current) : preview(target, doc);
        painting.catch(() => { if (current()) target.textContent = 'Preview unavailable'; });
      }
    }, { root: viewport });
    refreshSources(ticket).then(updated => { if (updated) {renderNodes(); if (presenting) showSlide(); else if (selected) centerSelection();} }).catch(() => {
      if (ticket !== generation) return;
      sources = new Map();
      renderNodes();
      message.textContent = 'Couldn’t read all Library references.';
    }).finally(() => { if (ticket === generation) add.disabled = false; });
  }

  function selectedCard() {
    return selected && world.querySelector('[data-id="' + CSS.escape(selected) + '"]');
  }
  function renderBoardSelection() {
    const card = !connecting && selectedCard();
    if (!card) return camera.selection.hide();
    const node = board.nodes.find(item => item.id === selected);
    camera.selection.show(card.getBoundingClientRect(), { rotatable: node.kind === 'gif' || reference.supports(node.kind) && !!sourceOf(node), footers: [camera.zoomBar] });
  }
  function select(id) {
    if (id !== selected) camera.selection.endTransform();
    selected = id;
    for (const node of world.querySelectorAll('.lb-node')) {
      const active = node.dataset.id === id;
      node.classList.toggle('lb-selected', active);
      node.setAttribute('aria-pressed', String(active));
    }
    const tools = page.querySelector('.lb-tools');
    renderBoardSelection();
    tools.replaceChildren();
    if (connecting) {
      message.textContent = 'Choose a second reference to connect or disconnect.';
      tools.append(button('Cancel link', 'lui-quiet', () => { connecting = null; select(id); }));
    } else {
      message.textContent = unsaved.has(board.id) ? 'Couldn’t save this Board. Check device storage.' : '';
      if (!id) return;
      const node = board.nodes.find(item => item.id === id);
      const src = sources.get(key({kind:node.kind,id:node.ref}));
      const openSource = button('Open', 'lui-quiet', () => openSourceAt(node,src));
      openSource.disabled = !src;
      const connect = button('Connect', 'lui-quiet', () => { connecting = id; select(id); });
      connect.disabled = board.nodes.length < 2;
      function resizeBy(factor) {
        const card = world.querySelector('[data-id="' + CSS.escape(node.id) + '"]');
        const initial = singleSize(node);
        camera.selection.beginTransform('resize', resizeValue(node, initial));
        resizeCard(card, node, initial.width * factor, initial.height * factor);
        keepInWorld(node);
        place(card, node);
        sizeWorld();
        drawLinks();
        camera.selection.updateTransform(resizeValue(node, initial));
        store();
      }
      if (node.kind !== 'gif') tools.append(openSource);
      if (src && reference.supports(node.kind)) {
        tools.append(button('Display', 'lui-quiet', () => configureReference(node)));
        const display = reference.settings(node, src);
        if (display.mode === 'slides') {
          const total = reference.count(src);
          const pager = el('div', 'lb-slide-controls');
          function step(label, symbol, offset) {
            const control = button(symbol, 'lui-quiet', () => {
              reference.remember(node, src, { ...display, page: display.page + offset });
              store();
              updateReference(node);
              const buttons = [...page.querySelectorAll('.lb-slide-controls button:not(:disabled)')];
              (buttons.find(button => button.getAttribute('aria-label') === label) || buttons[0])?.focus({preventScroll:true});
            });
            control.setAttribute('aria-label', label);
            control.disabled = display.page + offset < 1 || display.page + offset > total;
            return control;
          }
          pager.append(step('Previous slide', '‹', -1), el('span', '', display.page + ' / ' + total), step('Next slide', '›', 1));
          tools.append(pager);
        }
      }
      const arrange = button('Layer order', 'lui-quiet', () => {
        const layers = window.lectureLayers, selection = new Set([node]);
        layers.open(direction => {
          const order = layers.arrange(board.nodes, selection, direction);
          return layers.changes(board.nodes, order) ? order : null;
        }, ordered => {
          board.nodes = ordered;
          store();
          const cards = new Map([...world.querySelectorAll('.lb-node')].map(card => [card.dataset.id,card]));
          // Update stacking without moving a reference's live iframe in the DOM.
          for (const [index,item] of ordered.entries()) cards.get(item.id).style.zIndex = String(index + 1);
          renderBoardSelection();
        });
      });
      arrange.disabled = board.nodes.length < 2;
      tools.append(connect, arrange,
        window.lectureUI.iconButton('Shrink reference', 'zoom-out', () => resizeBy(.8), true),
        window.lectureUI.iconButton('Enlarge reference', 'zoom-in', () => resizeBy(1.25), true), button('Remove', 'lui-quiet', removeSelectedReference));
    }
  }
  function configureReference(node) {
    const doc = sourceOf(node);
    if (!doc || !reference.supports(node.kind) || !window.lecturePanels.allows(page)) return;
    connecting = null;
    select(node.id);
    reference.configure(node, doc, page, (display, rotation) => {
      const previousAngle = node.rotation || 0;
      reference.remember(node, doc, display);
      node.rotation = rotation;
      keepInWorld(node);
      store();
      updateReference(node);
      if (rotation !== previousAngle) {
        camera.selection.beginTransform('rotate', previousAngle);
        camera.selection.updateTransform(rotation);
      }
    });
  }
  function pickNode(id) {
    if (!connecting) { select(id); return; }
    if (id === connecting) return;
    const index = board.links.findIndex(edge => edge.includes(id) && edge.includes(connecting));
    if (index >= 0) board.links.splice(index, 1);
    else board.links.push([connecting, id]);
    connecting = null;
    store();
    drawLinks();
    select(id);
  }

  function addNode(doc,size) {
    const id = crypto.randomUUID();
    const visible = viewport.getBoundingClientRect(), bounds = world.getBoundingClientRect();
    const factor = camera.zoom;
    let x = Math.max(0, Math.round((visible.left - bounds.left) / factor)) + gap;
    let y = Math.max(0, Math.round((visible.top - bounds.top) / factor)) + gap;
    const firstX = x;
    while (board.nodes.some(node => {
      const bounds = boundsOf(node);
      return x < bounds.right && x + size.width > bounds.left && y < bounds.bottom && y + size.height > bounds.top;
    })) {
      x += size.width + gap;
      if (x + size.width > (visible.right - bounds.left) / factor) { x = firstX; y += size.height + gap; }
    }
    if (doc.kind !== 'gif') sources.set(key(doc), doc);
    board.nodes.push({ id, kind: doc.kind, ref: doc.id, title: doc.title, x, y, ...size });
    selected = id;
    connecting = null;
    store();
    renderNodes();
    const added = world.querySelector('[data-id="' + id + '"]').getBoundingClientRect();
    camera.panBy(Math.min(0, visible.right - added.right), Math.min(0, visible.bottom - added.bottom));
  }

  async function stillGif(body,node) {
    try {
      const image = new Image();
      image.src = await motion.boardPoster(node.ref);
      body.replaceChildren(image);
    } catch { body.textContent = 'GIF unavailable'; }
  }

  function chooseSource() {
    const dialog = el('dialog', 'lui-dialog lb-picker');
    const head = el('div', 'lb-picker-head');
    head.append(el('h2', '', 'Add reference'), button('Close', 'lui-quiet', () => dialog.close()));
    const query = el('input', 'lm-search');
    query.type = 'search';
    query.placeholder = 'Search by name or tag';
    query.setAttribute('aria-label', 'Find a reference');
    const rows = el('div', 'lb-choices');
    let candidates;
    function filter() {
      if (!candidates) {
        rows.replaceChildren(el('p', 'lm-status', 'Loading documents…'));
        return;
      }
      const normalize = value => String(value).normalize('NFKC').toLocaleLowerCase();
      const tokens = normalize(query.value).replaceAll('#', ' ').split(/\s+/).filter(Boolean);
      const matches = candidates.filter(doc => {
        const name = normalize([doc.title, doc.notebook, ...doc.tags].filter(Boolean).join(' '));
        return tokens.every(token => name.includes(token));
      });
      rows.replaceChildren(...matches.map(doc => {
        const b = button('', 'lm-row', async () => {
          if (dialog.dataset.adding) return;
          dialog.dataset.adding = 'true';
          const size = { width: nodeWidth, height: nodeHeight };
          try {
            if (reference.supports(doc.kind)) {
              await reference.prepare(doc);
              const ratio = await reference.initialAspect(doc);
              size.height = Math.round(cardChrome.vertical + (nodeWidth - cardChrome.horizontal) / ratio);
            }
          } catch { /* An unavailable preview can still be opened from its card. */ }
          if (!dialog.open || generation !== ticket) return;
          dialog.close();
          addNode(doc,size);
        });
        const label = el('span', 'lm-row-content');
        label.append(el('strong', '', doc.title || 'Untitled'), el('small', '', [kindName(doc.kind), ...doc.tags.map(t => '#' + t)].join(' · ')));
        b.append(art(doc.kind), label);
        return b;
      }));
      if (!matches.length) rows.append(el('p', 'lm-no-results', query.value ? 'No matching documents' : 'Create a document in Library to add it here.'));
    }
    query.addEventListener('input', filter);
    const picker = el('input');
    picker.type = 'file';
    picker.accept = 'image/gif,.gif';
    picker.hidden = true;
    const addGif = button('Insert GIF from device','lm-row lb-add-gif',()=>picker.click());
    addGif.prepend(window.lectureUI.art('gallery',true));
    const error = el('span','lm-status');
    error.setAttribute('role','status');
    picker.onchange = async () => {
      const file = picker.files[0];
      if (!file || dialog.dataset.adding) return;
      dialog.dataset.adding = 'true';
      addGif.disabled = true;
      try {
        const {data,image} = await motion.importGif(file);
        const ratio = image.width/image.height;
        const id = 'gif-' + crypto.randomUUID();
        try {
          if (!dialog.open || generation !== ticket) return;
          await motion.saveBoardGif(id,data,image);
        } finally { image.close(); }
        if (!dialog.open || generation !== ticket) return;
        dialog.close();
        const height = cardChrome.vertical + (nodeWidth-cardChrome.horizontal)/ratio;
        addNode({kind:'gif',id,title:file.name},{width:nodeWidth,height:Math.min(height,viewport.clientHeight)});
      } catch {
        error.textContent = 'Couldn’t insert this GIF. Check the file and device storage.';
        delete dialog.dataset.adding;
        addGif.disabled = false;
        picker.value = '';
      }
    };
    const upload = el('div','lb-gif-upload');
    upload.append(picker,addGif,error);
    dialog.append(head, query, upload, rows);
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    page.append(dialog);
    window.lecturePanels.showDialog(dialog);
    query.focus();
    filter();
    const ticket = generation;
    documents.list({referencesOnly: true}).then(records => {
      if (!dialog.open || generation !== ticket) return;
      candidates = records;
      filter();
    }).catch(() => {
      if (dialog.open) rows.replaceChildren(el('p','lm-status','Couldn’t load all saved documents.'));
    });
  }

  function drawLinks() {
    const nodes = new Map(board.nodes.map(node => [node.id, node]));
    lines.replaceChildren();
    appendLinks(lines, board.links, nodes);
  }
  function appendLinks(container, links, nodes, docs = sources) {
    for (const [from, to] of links) {
      const a = nodes.get(from), b = nodes.get(to);
      if (!a || !b) continue;
      const line = document.createElementNS(svgNS, 'line');
      const start = dimensions(a, sourceOf(a, docs)), end = dimensions(b, sourceOf(b, docs));
      line.setAttribute('x1', a.x + start.width / 2);
      line.setAttribute('y1', a.y + start.height / 2);
      line.setAttribute('x2', b.x + end.width / 2);
      line.setAttribute('y2', b.y + end.height / 2);
      container.append(line);
    }
  }
  function sizeWorld() {
    if (!board || !viewport.clientWidth || !viewport.clientHeight) return;
    const appearance = board.appearance || defaultPaper;
    const fixed = window.lecturePaper.fixedPaper(appearance.page);
    const viewWidth = viewport.clientWidth, viewHeight = viewport.clientHeight;
    const { width: paperWidth, height: paperHeight } = paperExtent(appearance, { width: viewWidth, height: viewHeight });
    let width = paperWidth, height = paperHeight;
    for (const node of board.nodes) {
      const bounds = boundsOf(node);
      width = Math.max(width, bounds.right + gap * 3);
      height = Math.max(height, bounds.bottom + gap * 3);
    }
    world.style.width = width + 'px';
    world.style.height = height + 'px';
    world.style.left = Math.max(fixed ? paperInset : 0, (viewWidth - paperWidth) / 2) + 'px';
    world.style.top = Math.max(fixed ? paperInset : 0, (viewHeight - paperHeight) / 2) + 'px';
    paintSheet(sheet, appearance, fixed ? paperWidth : width, fixed ? paperHeight : height);
    camera.render();
  }
  function place(card, node) {
    card.style.transform = 'translate(' + node.x + 'px,' + node.y + 'px)' + (node.rotation ? ' rotate(' + node.rotation + 'deg)' : '');
  }
  function mountCard(node, previous, index = board.nodes.indexOf(node)) {
    const doc = sourceOf(node);
    const { card, body } = referenceCard(node, doc, true);
    card.style.zIndex = String(index + 1);
    if (previous) {
      for (const target of previous.querySelectorAll('.lb-preview, .lb-ref-page')) {
        observer.unobserve(target);
        motion.detach(target);
      }
      previous.replaceWith(card);
    } else world.append(card);
    place(card, node);
    if (node.kind === 'gif') motion.attach(body,()=>motion.boardBlob(node.ref));
    else if (body.classList.contains('lb-page-strip')) {
      for (const slot of body.children) observer.observe(slot);
    } else observer.observe(body);
  }
  function updateReference(node) {
    mountCard(node, world.querySelector('[data-id="' + CSS.escape(node.id) + '"]'));
    sizeWorld();
    drawLinks();
    select(node.id);
  }
  function renderNodes() {
    observer.disconnect();
    lines = document.createElementNS(svgNS, 'svg');
    lines.classList.add('lb-links');
    lines.setAttribute('aria-hidden','true');
    world.replaceChildren(sheet, lines);
    motion.refresh();
    world.style.setProperty('--lb-node-width', nodeWidth + 'px');
    world.style.setProperty('--lb-node-height', nodeHeight + 'px');
    for (const [index,node] of board.nodes.entries()) mountCard(node,null,index);
    if (!board.nodes.length) world.append(el('p', 'lb-hint', 'Add a reference to start your mind map.'));
    sizeWorld();
    drawLinks();
    select(selected);
  }
  async function preview(body, doc) {
    const content = await previews.element(doc);
    if (content) body.replaceChildren(content);
  }
  async function paintCard(body, doc, node, viewBox) {
    if (!body.classList.contains('lb-page-strip')) return preview(body, doc);
    // A long PDF may have hundreds of pages in a single gallery image. Use a
    // shared resolution tier based on the space each page occupies in the overview.
    let thumbnailSize;
    if (doc.kind === 'pdf' && body.childElementCount > 1) {
      const overviewPixels = 1280;
      const single = singleSize(node);
      const pagePixels = Math.max(single.width, single.height) * overviewPixels / Math.max(viewBox.width, viewBox.height);
      thumbnailSize = [32, 96, 256, 768].find(size => size >= pagePixels) || 768;
    }
    for (const slot of body.children) await reference.paint(slot, doc, Number(slot.dataset.page), thumbnailSize);
  }
  function resizeCard(card, node, width, height) {
    const minWidth = nodeWidth / 1.5, maxWidth = 1800;
    if (reference.supports(node.kind)) {
      const aspect = singleSize(node).height / singleSize(node).width;
      node.width = Math.round(clamp(width, minWidth, maxWidth));
      node.height = node.width * aspect;
    } else {
      node.width = Math.round(clamp(width, minWidth, maxWidth));
      node.height = Math.round(clamp(height, nodeHeight / 1.5, 1400));
    }
    applySize(card, node);
  }
  function resizeValue(node, initial) {
    const size = singleSize(node);
    const scaleX = size.width / initial.width;
    return { scaleX, scaleY: reference.supports(node.kind) ? scaleX : size.height / initial.height };
  }
  function setupDrag() {
    let drag, hold;
    let suppressClick = false;
    function showSettings(card, node) {
      if (!sourceOf(node) || !card.isConnected) return;
      if (drag) activeCardDrag?.cancel();
      configureReference(node);
    }
    viewport.addEventListener('contextmenu', e => {
      const card = e.target.closest('.lb-node');
      const node = card && board.nodes.find(item => item.id === card.dataset.id);
      if (!node || !reference.supports(node.kind)) return;
      e.preventDefault();
      showSettings(card, node);
    });
    viewport.addEventListener('pointerdown', e => {
      if (e.button !== 0 || !e.isPrimary) return;
      suppressClick = false;
      const handle = e.target.closest('[data-selection-handle]');
      const card = handle ? selectedCard() : e.target.closest('.lb-node');
      if (!card || connecting) return;
      const node = board.nodes.find(item => item.id === card.dataset.id);
      const rect = card.getBoundingClientRect();
      const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      drag = { card, node, id: e.pointerId, cx: e.clientX, cy: e.clientY, x: node.x, y: node.y, ...singleSize(node), layout: dimensions(node),
        boxWidth: rect.width / camera.zoom, boxHeight: rect.height / camera.zoom,
        rotation: node.rotation || 0, center, startAngle: Math.atan2(e.clientY - center.y, e.clientX - center.x),
        resize: handle?.dataset.selectionHandle === 'resize', rotate: handle?.dataset.selectionHandle === 'rotate', moved: false };
      if (drag.rotate) camera.selection.beginTransform('rotate', drag.rotation);
      else if (drag.resize) camera.selection.beginTransform('resize', resizeValue(node, drag));
      else camera.selection.endTransform();
      activeCardDrag = { id: e.pointerId, cancel: () => {
        finish({ type: 'pointercancel', pointerId: e.pointerId });
        suppressClick = true;
      } };
      if (!handle && reference.supports(node.kind) && e.pointerType !== 'mouse') hold = setTimeout(() => showSettings(card, node), preferences.number('holdMs'));
      (handle || card).setPointerCapture(e.pointerId);
    });
    viewport.addEventListener('pointermove', e => {
      if (!drag || drag.id !== e.pointerId) return;
      const { card, node } = drag;
      const dx = (e.clientX - drag.cx) / camera.zoom, dy = (e.clientY - drag.cy) / camera.zoom;
      if (!drag.moved && Math.hypot(e.clientX - drag.cx, e.clientY - drag.cy) < preferences.number('cardDragPx')) return;
      if (!drag.moved) { clearTimeout(hold); drag.moved = true; select(node.id); }
      if (drag.rotate) {
        const angle = Math.atan2(e.clientY - drag.center.y, e.clientX - drag.center.x);
        node.rotation = window.lecturePages.rotationDegrees(Math.round(drag.rotation + (angle - drag.startAngle) * 180 / Math.PI));
      } else if (drag.resize) {
        if (reference.supports(node.kind)) {
          // The shared frame follows the screen-aligned bounds, including after rotation.
          const { boxWidth, boxHeight, layout } = drag;
          const factor = 1 + (dx * boxWidth + dy * boxHeight) / (boxWidth ** 2 + boxHeight ** 2);
          resizeCard(card, node, drag.width * factor, drag.height * factor);
          const scaleChange = node.width / drag.width - 1;
          node.x = drag.x + (boxWidth - layout.width) * scaleChange / 2;
          node.y = drag.y + (boxHeight - layout.height) * scaleChange / 2;
        } else resizeCard(card, node, drag.width + dx, drag.height + dy);
      } else {
        node.x = Math.round(drag.x + dx);
        node.y = Math.round(drag.y + dy);
        keepInWorld(node);
      }
      place(card, node);
      sizeWorld();
      drawLinks();
      if (drag.rotate) camera.selection.updateTransform(node.rotation);
      else if (drag.resize) camera.selection.updateTransform(resizeValue(node, drag));
    });
    function finish(e) {
      if (!drag || drag.id !== e.pointerId) return;
      const { card, node } = drag;
      camera.selection.endTransform();
      clearTimeout(hold);
      if (drag.moved) {
        suppressClick = true;
        if (e.type === 'pointercancel') {
          if (drag.resize) { node.width = drag.width; node.height = drag.height; applySize(card, node); }
          node.x = drag.x; node.y = drag.y; node.rotation = drag.rotation;
        } else { keepInWorld(node); store(); }
        place(card, node);
        sizeWorld();
        drawLinks();
      }
      drag = null;
      activeCardDrag = null;
    }
    viewport.addEventListener('pointerup', finish);
    viewport.addEventListener('pointercancel', finish);
    viewport.addEventListener('click', e => {
      const card = e.target.closest('.lb-node');
      if (!suppressClick) {
        if (card) pickNode(card.dataset.id);
        else if (e.target === world || e.target === viewport) { connecting = null; select(null); }
      }
      suppressClick = false;
    });
  }

  function openSourceAt(node,doc) {
    if (!doc) return;
    const n = reference.supports(node.kind) ? reference.settings(node,doc).page : 1;
    return documents.open({...doc,at:{page:n,pageId:doc.pageIds?.[n-1]}}, 'map');
  }
  function centerSelection() {
    const rect = selectedCard()?.getBoundingClientRect(), area = viewport.getBoundingClientRect();
    if (rect) camera.panBy(area.left+area.width/2-rect.left-rect.width/2,area.top+area.height/2-rect.top-rect.height/2);
  }
  function ordered() {
    const nodes = new Map(board.nodes.map(node => [node.id,node]));
    return [...new Set([...(board.order || []),...nodes.keys()])].map(id => nodes.get(id)).filter(Boolean);
  }
  function presentationOrder() {
    const {modal,action,el} = window.lectureLinks;
    const box = modal('Presentation order'), rows = el('div');
    box.append(rows);
    function redraw() {
      const list = ordered();
      rows.replaceChildren();
      if (!list.length) rows.append(el('p','Add a reference to present this Board.'));
      list.forEach((node,i) => {
        const row = el('div'); row.className = 'atlas-order-row';
        row.append(el('span',(i+1)+'. '+(sourceOf(node)?.title || node.title || 'Unavailable reference')));
        for (const [label,delta] of [['Move up',-1],['Move down',1]]) {
          const control = action(label,() => {
            const ids = list.map(n => n.id); ids.splice(i,1); ids.splice(i+delta,0,node.id);
            board.order = ids; store('order'); redraw();
          });
          control.disabled = !list[i+delta]; row.append(control);
        }
        rows.append(row);
      });
    }
    redraw();
    if (board.nodes.length) box.append(action('Start presentation',() => {box.close();presenting=ordered()[0].id;showSlide();}));
  }
  function stopPresentation() { presenting=null;page.querySelector('.atlas-stage')?.remove(); motion.refresh(); }
  function showSlide() {
    page.querySelector('.atlas-stage')?.remove();
    const list=ordered(), index=list.findIndex(n => n.id === presenting), node=list[index];
    if (!node) return stopPresentation();
    const doc=sourceOf(node), {action,el}=window.lectureLinks;
    const stage=el('section'), frame=el('div'), controls=el('nav');
    stage.className='atlas-stage'; frame.className='atlas-slide'; stage.tabIndex=-1;
    const change=delta => { if (list[index+delta]) {presenting=list[index+delta].id;showSlide();} };
    const prev=action('Previous',() => change(-1)), next=action('Next',() => change(1));
    prev.disabled=index===0; next.disabled=index===list.length-1;
    const open=action('Open source',() => openSourceAt(node,doc));open.disabled=!doc;
    controls.append(prev,el('span',(index+1)+' / '+list.length),next,open,action('End presentation',stopPresentation));
    stage.append(el('h2',doc?.title || node.title || 'Source unavailable'),frame,controls); page.append(stage);stage.focus();
    stage.onkeydown=e => {
      if (!['ArrowLeft','ArrowRight','Escape'].includes(e.key)) return;
      e.preventDefault();e.stopPropagation();
      if(e.key==='Escape') stopPresentation(); else change(e.key==='ArrowLeft'?-1:1);
    };
    motion.refresh();
    if (node.kind === 'gif') motion.attach(frame,()=>motion.boardBlob(node.ref));
    else if (doc) {
      const draw = reference.supports(node.kind) ? reference.paint(frame,doc,reference.settings(node,doc).page) : preview(frame,doc);
      draw.catch(() => {frame.textContent='Preview unavailable';});
    }
  }
  function back() {
    if (presenting) {stopPresentation();return true;}
    if (window.lectureLinks.back()) return true;
    if (connecting) { connecting = null; select(selected); return true; }
    activeCardDrag?.cancel();
    if (camera) preferences.save('boardZoom',camera.zoom);
    camera?.dispose();
    camera = null;
    previews.jobs.flush(prefix + board.id);
    board = selected = null;
    generation++;
    observer?.disconnect();
    sizeObserver?.disconnect();
    window.lectureShowScreen('library');
    return true;
  }
  window.lectureBoard = {
    async exportBundle(doc) {
      const data=savedBoards().find(b => b.id===doc.id);
      const asset=data?.appearance?.background?.asset;
      const ids = new Set(data.nodes.filter(node=>node.kind==='gif').map(node=>node.ref));
      const gifs = await Promise.all([...ids].map(async id=>[id,await window.lectureCanvasStorage.readPageImage(id)]));
      return {data,gifs,background:asset ? await window.lectureCanvasStorage.readPageImage(asset) : null};
    },
    async importBundle({id,title,data,background,gifs=[]}) {
      for (const [ref,bytes] of gifs) {
        if (motion.isGif(bytes) && /^gif-[a-f0-9-]+$/.test(ref)) await motion.saveBoardGif(ref,bytes);
      }
      if (background && data.appearance?.background?.asset) await window.lectureCanvasStorage.writePageImage(data.appearance.background.asset,background);
      const record={...data,id,title}; localStorage.setItem(prefix+id,JSON.stringify(record));
      indexReferences(record);queuePreview(id);documents.saved({id,kind:'map'});
    },
    location:() => board && ({kind:'map',id:board.id,title:board.title,at:{node:selected,slide:presenting}}), open, create, remove, resume, back, catalog, previewNode, hasUnsaved: () => unsaved.size > 0 };
  documents.register(['map'], {
    referenceable: false, list: catalog, create: (_kind, folder) => create(folder),
    open: doc => open(doc.id,doc.at), remove
  });
})();
