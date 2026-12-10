// The first page uses the original Canvas ink key so saved documents and Board references keep their IDs.
class CanvasPages {
  constructor(notebook, number) {
    notebook.details ||= {};
    this.document = notebook.details[number] ||= { name: 'Canvas ' + number, paper: 'blank' };
    this.document.name ||= 'Canvas ' + number;
    this.documentId = notebook.id + '/' + number;
    this.current = this.pages.find(page => page.id && page.id === this.document.activePageId) || this.first;
  }
  get first() { return this.document.firstPage || this.document; }
  get pages() {
    const stored = [this.first, ...(this.document.extraPages || [])];
    if (!Array.isArray(this.document.pageOrder)) return stored;
    const byId = new Map(stored.map(page => [page.id ?? null, page]));
    const ordered = new Set();
    for (const id of this.document.pageOrder) if (byId.has(id)) ordered.add(byId.get(id));
    return [...new Set([...ordered, ...stored])];
  }
  setOrder(pages) {
    const order = pages.map(page => page.id ?? null);
    const stored = [this.first, ...(this.document.extraPages || [])];
    if (pages.every((page, index) => page === stored[index])) delete this.document.pageOrder;
    else this.document.pageOrder = order;
  }
  move(page, index) {
    const pages = this.pages, from = pages.indexOf(page);
    if (from < 0 || index < 0 || index >= pages.length || index === from) return false;
    pages.splice(from, 1);
    pages.splice(index, 0, page);
    this.setOrder(pages);
    return true;
  }
  get continuous() { return this.document.pageView === 'continuous'; }
  key(page = this.current) { return page === this.document ? this.documentId : this.documentId + '/pages/' + page.id; }
  select(page) {
    this.current = page;
    this.document.activePageId = page === this.document ? null : page.id;
  }
  blankPage(size = this.current.page) {
    return { id: crypto.randomUUID(), paper: 'blank', page:size && structuredClone(size) };
  }
  insertAfterCurrent(next = this.blankPage()) {
    const pages = this.pages;
    pages.splice(pages.indexOf(this.current) + 1, 0, next);
    this.document.extraPages = [...(this.document.extraPages || []), next];
    this.setOrder(pages);
    this.select(next);
    return next;
  }
  appendPages(pages) {
    const order = [...this.pages, ...pages];
    this.document.extraPages = [...(this.document.extraPages || []), ...pages];
    this.setOrder(order);
    this.select(pages[0]);
  }
  remove(page) {
    const pages = this.pages;
    const index = pages.indexOf(page);
    if (index < 0) return;
    pages.splice(index, 1);
    if (!pages.length) pages.push(this.blankPage(page.page));
    if (page === this.first || !pages.includes(this.first)) {
      this.document.firstPage = pages[0];
      if (page === this.document) {
        for (const field of ['paper', 'paperColor', 'page', 'pageName', 'textTags', 'background', 'thumbnail', 'thumbnailRevision', 'previewVersion', 'previewSize']) delete this.document[field];
      }
    }
    this.document.extraPages = pages.filter(item => item !== this.first);
    this.setOrder(pages);
    if (this.current === page) this.select(pages[Math.min(index, pages.length - 1)]);
  }
}

// Rasterize the visible piece of paper at display density. The drawing coordinates
// always belong to the entire sheet, even when the bitmap covers a small corner.
class InkViewport {
  static get maxRasterPixels() { return window.lectureDeviceSettings.number('rasterMegapixels') * 1024 * 1024; }
  static maxEdge = 4096;
  static measure(sheet, surface) {
    const paper = sheet.getBoundingClientRect(), view = surface.getBoundingClientRect();
    const w = sheet.clientWidth, h = sheet.clientHeight;
    if (!w || !h || !paper.width || !paper.height) return null;
    const sx = paper.width / w, sy = paper.height / h;
    const tile = window.lectureDeviceSettings.number('viewportTile');
    const start = (delta, scale) => Math.max(0, Math.floor(delta / tile) * tile / scale);
    const end = (delta, scale, limit) => Math.min(limit, Math.ceil(delta / tile) * tile / scale);
    const left = start(view.left - paper.left, sx), top = start(view.top - paper.top, sy);
    const width = end(view.right - paper.left, sx, w) - left, height = end(view.bottom - paper.top, sy, h) - top;
    if (width <= 0 || height <= 0) return null;
    const displayWidth = width * sx, displayHeight = height * sy;
    const maxEdge = InkViewport.maxEdge, pixelBudget = InkViewport.maxRasterPixels;
    const density = Math.min(devicePixelRatio || 1, maxEdge / Math.max(displayWidth, displayHeight),
      Math.sqrt(pixelBudget / (displayWidth * displayHeight)));
    const pixelWidth = Math.max(1, Math.round(displayWidth * density)), pixelHeight = Math.max(1, Math.round(displayHeight * density));
    return { left, top, width, height, pixelWidth, pixelHeight, paperWidth:w, paperHeight:h,
      key: [left, top, width, height, pixelWidth, pixelHeight, w, h].join('/') };
  }
  static reserveZoom(region, factor) {
    const {pixelWidth, pixelHeight} = region;
    const width = Math.ceil(pixelWidth*factor), height = Math.ceil(pixelHeight*factor);
    if (factor <= 1 || Math.max(width,height) > this.maxEdge || width*height > this.maxRasterPixels) return region;
    return {...region, pixelWidth:width, pixelHeight:height, reserved:true,
      key:[region.left,region.top,region.width,region.height,width,height,region.paperWidth,region.paperHeight].join('/')};
  }
  static covers(bitmap, target) {
    return bitmap?.reserved && target && bitmap.paperWidth === target.paperWidth && bitmap.paperHeight === target.paperHeight &&
      bitmap.left <= target.left && bitmap.top <= target.top &&
      bitmap.left+bitmap.width >= target.left+target.width && bitmap.top+bitmap.height >= target.top+target.height &&
      Math.round(bitmap.pixelWidth*target.width/bitmap.width) >= target.pixelWidth &&
      Math.round(bitmap.pixelHeight*target.height/bitmap.height) >= target.pixelHeight;
  }
  static apply(context, region) {
    const canvas = context.canvas;
    const { left, top, width, height, pixelWidth, pixelHeight } = region;
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    Object.assign(canvas.style, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px' });
    context.resetTransform();
    context.clearRect(0, 0, pixelWidth, pixelHeight);
    const sx = pixelWidth / width, sy = pixelHeight / height;
    context.setTransform(sx, 0, 0, sy, -left * sx, -top * sy);
  }
}

// The camera moves this stack. Only the page under edit needs live ink layers.
class CanvasPageStack {
  constructor(element, paintSheet) {
    this.element = element;
    this.sheets = element.querySelector('.lui-stack-sheets');
    this.paintSheet = paintSheet;
    this.rows = new Map();
    this.byElement = new WeakMap();
    this.observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const row = this.byElement.get(entry.target);
        if (!row) continue;
        row.nearby = entry.isIntersecting;
        if (row.nearby) this.renderRow(row);
        else this.releaseBitmap(row);
      }
    }, { root: element.parentElement, rootMargin: '100% 0px' });
  }
  layout(deck, width, height, header) {
    this.element.classList.toggle('is-continuous', deck.continuous);
    if (!deck.continuous) {
      this.observer.disconnect();
      this.rows.clear();
      this.sheets.replaceChildren();
      return;
    }
    const gap = 16;
    const fit = window.lecturePaper.fitPaper({ width, height }, width - 2 * gap, height - header - 2 * gap);
    this.start = header + gap;
    let top = this.start, stackWidth = width;
    const next = new Map();
    for (const page of deck.pages) {
      const size = window.lecturePaper.sheetSize(page.page, fit);
      const row = this.rows.get(page) || { element: document.createElement('div'), page, key: deck.key(page) };
      Object.assign(row, size, { left: Math.max(gap, (width - size.width) / 2), top });
      stackWidth = Math.max(stackWidth, row.left + size.width + gap);
      const el = row.element;
      el.className = 'lui-stack-sheet';
      el.dataset.sheetIndex = next.size;
      Object.assign(el.style, { left: row.left + 'px', top: top + 'px', width: size.width + 'px', height: size.height + 'px' });
      if (!el.parentNode) {
        this.sheets.append(el);
        this.byElement.set(el, row);
        this.observer.observe(el);
      }
      el.hidden = page === deck.current;
      if (row.nearby) this.renderRow(row);
      next.set(page, row);
      top += size.height + gap;
    }
    for (const [page, row] of this.rows) if (!next.has(page)) {
      this.observer.unobserve(row.element);
      this.byElement.delete(row.element);
      row.element.remove();
    }
    this.rows = next;
    this.element.style.width = stackWidth + 'px';
    this.element.style.height = top + 'px';
  }
  renderRow(row) {
    if (row.element.hidden || !row.element.isConnected) return;
    const region = InkViewport.measure(row.element, this.element.parentElement);
    if (!region) { this.releaseBitmap(row); return; }
    const revision = [row.page.previewVersion, region.key, document.documentElement.dataset.scheme].join('/');
    if (revision === row.revision) return;
    if (this.paintSheet(row.element, row.page, row.key, region)) row.revision = revision;
  }
  releaseBitmap(row) {
    row.element.replaceChildren();
    row.revision = null;
  }
  refresh(page) {
    const row = this.rows.get(page);
    if (row?.nearby) this.renderRow(row);
  }
  invalidate() {
    for (const row of this.rows.values()) {
      row.revision = null;
      if (row.nearby) this.renderRow(row);
    }
  }
  refreshViewport() {
    for (const row of this.rows.values()) if (row.nearby) this.renderRow(row);
  }
  activate(deck, previous) {
    const old = this.rows.get(previous);
    old.element.hidden = false;
    this.renderRow(old);
    this.rows.get(deck.current).element.hidden = true;
  }
  pageAt(y) {
    let last;
    for (const [page, row] of this.rows) {
      if (y <= row.top + row.height) return page;
      last = page;
    }
    return last;
  }
}
