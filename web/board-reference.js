(() => {
  'use strict';
  const svgNS = 'http://www.w3.org/2000/svg';
  const kinds = new Set(['canvas', 'pdf', 'note']);
  const notePaper = { width: 420, height: 594, margin: 24, fontSize: 18, lineHeight: 25 };
  const preparedNotes = new WeakMap();
  const lineFont = notePaper.fontSize + 'px sans-serif';
  const modes = new Map([['page', 'Single page'], ['slides', 'Slides'], ['long', 'Long page']]);
  const clampPage = (value, count) => Math.max(1, Math.min(count, Math.trunc(Number(value)) || 1));

  function paginateNote(body) {
    const { width, height, margin, lineHeight } = notePaper;
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = lineFont;
    const capacity = Math.floor((height - 2 * margin) / lineHeight);
    const available = width - 2 * margin;
    const graphemes = typeof Intl.Segmenter === 'function' && new Intl.Segmenter(undefined, {granularity:'grapheme'});
    const pages = [];
    for (const section of body.replace(/\r\n?/g, '\n').split('\f')) {
      let lines = [];
      const append = line => {
        if (lines.length === capacity) { pages.push(lines); lines = []; }
        lines.push(line);
      };
      for (const paragraph of section.split('\n')) {
        let line = '';
        for (const word of paragraph.match(/\s+|\S+/gu) || []) {
          if (ctx.measureText(line + word).width <= available) { line += word; continue; }
          if (line) { append(line.trimEnd()); line = ''; }
          if (!word.trim()) continue;
          if (ctx.measureText(word).width <= available) { line = word; continue; }
          for (const part of graphemes ? graphemes.segment(word) : word) {
            const glyph = part.segment ?? part;
            if (line && ctx.measureText(line + glyph).width > available) { append(line); line = ''; }
            line += glyph;
          }
        }
        append(line);
      }
      pages.push(lines);
    }
    return pages;
  }
  const notePagesKey = id => 'board-note-pages/' + id;
  async function prepare(doc) {
    if (doc?.kind !== 'note') return;
    if (!preparedNotes.has(doc)) {
      const entry = {};
      preparedNotes.set(doc, entry);
      entry.ready = window.lecturePreviews.copy(notePagesKey(doc.id), '1/' + (doc.previewRevision || doc.updatedAt),
        async () => paginateNote(await window.lectureMiniApps.noteBody(doc.id))).then(pages => { entry.pages = pages; })
        .catch(error => { preparedNotes.delete(doc); throw error; });
    }
    await preparedNotes.get(doc).ready;
  }
  function count(doc) { return preparedNotes.get(doc)?.pages?.length || doc?.pages || 1; }
  function settings(node, doc) {
    const saved = node.display || {};
    const linkedPage = doc?.pageIds ? doc.pageIds.indexOf(saved.pageId) + 1 : 0;
    return { mode: modes.has(saved.mode) ? saved.mode : 'page', page: linkedPage || clampPage(saved.page, count(doc)),
      direction: saved.direction === 'horizontal' ? 'horizontal' : 'vertical' };
  }
  function remember(node, doc, display) {
    node.display = { ...display };
    if (doc.pageIds) node.display.pageId = doc.pageIds[display.page - 1];
  }
  function imageCopy(doc, number, thumbnailSize) {
    return doc.kind === 'pdf' ? window.lectureMiniApps.pdfThumbnail(doc.id, number, thumbnailSize) : doc.pagePreview(number);
  }
  async function initialAspect(doc) {
    if (doc.kind === 'note') return notePaper.width / notePaper.height;
    const paper = doc.paperSize?.(1);
    if (paper && window.lecturePaper.fixedPaper(paper)) return paper.width / paper.height;
    const src = await imageCopy(doc, 1);
    if (src) {
      const img = new Image();
      img.src = src;
      await img.decode();
      return img.naturalWidth / img.naturalHeight;
    }
    return innerWidth / innerHeight;
  }
  async function paint(slot, doc, number, thumbnailSize, current = () => true) {
    if (doc.kind === 'note') {
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('viewBox', [0, 0, notePaper.width, notePaper.height].join(' '));
      const lines = preparedNotes.get(doc).pages[number - 1];
      lines.forEach((line, i) => {
        const text = document.createElementNS(svgNS, 'text');
        text.setAttribute('x', notePaper.margin);
        text.setAttribute('y', notePaper.margin + notePaper.fontSize + i * notePaper.lineHeight);
        text.style.font = lineFont;
        text.textContent = line;
        svg.append(text);
      });
      slot.replaceChildren(svg);
    } else {
      const src = await imageCopy(doc, number, thumbnailSize);
      if (src && current()) {
        const image = new Image();
        image.alt = '';
        image.draggable = false;
        image.src = src;
        slot.replaceChildren(image);
      }
    }
  }
  function configure(node, doc, parent, apply) {
    const state = settings(node, doc);
    const dialog = document.createElement('dialog');
    dialog.className = 'lui-dialog lb-display-dialog';
    dialog.setAttribute('aria-label', 'Reference display');
    dialog.innerHTML = '<form class="lui-notebook-form"><h2>Reference display</h2><fieldset><legend>View</legend><div class="lb-segments"></div></fieldset><label>Page <span class="lb-page-limit"></span><input name="page" type="number" min="1" step="1" required></label><fieldset class="lb-direction"><legend>Page direction</legend><div class="lb-segments"></div></fieldset><label>Rotation (°)<input name="angle" type="number" step="any" required></label><div class="lui-dialog-actions"><button type="button" class="lui-quiet">Cancel</button><button type="submit" class="lui-primary">Apply</button></div></form>';
    const form = dialog.firstChild;
    function choices(container, options, name, selected) {
      for (const [value, title] of options) {
        const label = document.createElement('label');
        const radio = document.createElement('input');
        Object.assign(radio, { type: 'radio', name, value, checked: value === selected });
        label.append(radio, document.createTextNode(title));
        container.append(label);
      }
    }
    const direction = form.querySelector('.lb-direction');
    choices(form.querySelector('.lb-segments'), modes, 'mode', state.mode);
    choices(direction.lastElementChild, [['vertical', 'Vertical'], ['horizontal', 'Horizontal']], 'direction', state.direction);
    const fields = form.elements;
    fields.page.value = state.page;
    fields.page.max = count(doc);
    form.querySelector('.lb-page-limit').textContent = '/ ' + count(doc);
    fields.angle.value = window.lecturePages.rotationDegrees(node.rotation || 0);
    function update() {
      const long = fields.mode.value === 'long';
      fields.page.parentElement.hidden = fields.page.disabled = long;
      direction.hidden = !long;
    }
    form.addEventListener('change', update);
    update();
    form.querySelector('.lui-quiet').onclick = () => dialog.close();
    form.onsubmit = event => {
      event.preventDefault();
      const angle = window.lecturePages.rotationDegrees(Number(fields.angle.value));
      const next = { mode: fields.mode.value, page: clampPage(fields.page.value, count(doc)), direction: fields.direction.value };
      dialog.close();
      apply(next, angle);
    };
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    parent.append(dialog);
    window.lecturePanels.showDialog(dialog);
  }
  window.lectureBoardReference = { supports: kind => kinds.has(kind), prepare, count, settings, remember, initialAspect, paint, configure,
    forgetNote: id => window.lecturePreviews.forget(notePagesKey(id)) };
})();
