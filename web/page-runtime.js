(() => {
  'use strict';
  const scale = Object.freeze({ initial: 1, min: .25, max: 4, step: .25, percent: 100 });
  function stepZoom(value, direction, limits) {
    if (limits === scale) return clamp(value + direction * scale.step, limits.min, limits.max);
    // Snap gestures and Fit page values to the next button stop. Going back
    // across a tier uses the interval from the smaller side of that boundary.
    const edge = direction < 0 ? value * (1 - Number.EPSILON) : value;
    const unit = edge < .5 ? 10 ** Math.floor(Math.log10(edge * 2)) : 2 ** Math.max(0, Math.floor(Math.log2(edge)));
    const step = limits.step * unit;
    const position = Number((value / step).toPrecision(12));
    const next = direction > 0 ? Math.floor(position) + 1 : Math.ceil(position) - 1;
    return clamp(next * step, limits.min, limits.max);
  }
  const input = Object.freeze({ linePixels: 16, maxWheelDelta: 180, minimumVisible: 48, panSlack: 1 / 3 });
  const clamp = (value, lo, hi) => Math.max(lo, Math.min(value, hi));
  const zoomOrigin = Object.freeze({ center: .5, start: 0 });
  const controls = 'input, select, textarea, [contenteditable="true"], dialog, [role="menu"], .lui-inline-text, .lui-property-bar, .lui-properties-trigger, .lui-tool-properties, .lui-board-menu, .lui-page-controls, .lui-context-menu';

  // Document editors own a page lifetime. Spatial editors additionally own a camera.
  class DocumentPage {
    constructor(page) {
      this.page = page;
      this.listeners = new AbortController();
    }
    listen(target, type, fn, options = {}) {
      target.addEventListener(type, fn, { ...options, signal: this.listeners.signal });
    }
    editorBar(options) {
      const bar = window.lectureUI.editorBar(options);
      bar.bind(this.page);
      return bar;
    }
    get active() {
      return !this.page.hidden && !this.page.inert && window.lecturePanels.allows(this.page);
    }
    dispose() { this.listeners.abort(); }
  }

  // A stored orientation and its equivalent after a full turn share the same readout.
  function rotationDegrees(value) {
    const turn = 360, halfTurn = turn / 2;
    const angle = value % turn;
    if (angle > halfTurn) return angle - turn;
    return angle <= -halfTurn ? angle + turn : angle;
  }
  const preferences = window.lectureDeviceSettings;
  function transformLabel(action, value) {
    if (action === 'rotate') return rotationDegrees(Math.round(value)) + '°';
    const width = Math.round(value.scaleX * scale.percent) + '%';
    const height = Math.round(value.scaleY * scale.percent) + '%';
    return width === height ? width : width + ' × ' + height;
  }

  // The frame lives beside the zoomed world. Its geometry and controls are in screen CSS pixels.
  class SelectionFrame {
    constructor(surface) {
      this.surface = surface;
      this.element = document.getElementById('lui-selection-frame-template').content.firstElementChild.cloneNode(true);
      this.rotate = this.element.querySelector('[data-selection-handle="rotate"]');
      this.resize = this.element.querySelector('[data-selection-handle="resize"]');
      this.feedback = this.element.querySelector('.lui-transform-feedback');
      surface.append(this.element);
    }
    beginTransform(action, initial) {
      this.endTransform();
      this.transformAction = action;
      this.lastLabel = transformLabel(action, initial);
    }
    updateTransform(value) {
      if (!this.transformAction || this.element.hidden) return;
      const label = transformLabel(this.transformAction, value);
      if (label === this.lastLabel) return;
      this.lastLabel = label;
      this.feedback.textContent = label;
      this.feedback.hidden = false;
      this.positionFeedback();
      clearTimeout(this.feedbackTimer);
      this.feedbackTimer = setTimeout(() => { this.feedback.hidden = true; }, preferences.number('transformReadoutMs'));
    }
    endTransform() {
      clearTimeout(this.feedbackTimer);
      this.transformAction = null;
      this.feedback.hidden = true;
    }
    hide() { this.endTransform(); this.element.hidden = true; }
    positionFeedback() {
      if (this.feedback.hidden || !this.anchors) return;
      const { left, top, topInset, radius } = this.anchors;
      const anchor = this.anchors[this.transformAction];
      const width = this.feedback.offsetWidth, height = this.feedback.offsetHeight;
      const gap = 4;
      const after = anchor.x + radius + gap, before = anchor.x - radius - gap - width;
      const x = clamp(after + width <= this.surface.clientWidth - gap ? after : before, gap, this.surface.clientWidth - width - gap);
      const y = clamp(anchor.y - height / 2, topInset + gap, this.surface.clientHeight - height - gap);
      this.feedback.style.left = (x - left - this.element.clientLeft) + 'px';
      this.feedback.style.top = (y - top - this.element.clientTop) + 'px';
    }
    show(bounds, { padding = 6, rotatable = true, topInset = 0, footers = [], extraHandles = [] } = {}) {
      const surface = this.surface, view = surface.getBoundingClientRect();
      const frame = this.element;
      frame.hidden = false;
      this.rotate.hidden = !rotatable;
      const hitSize = this.resize.offsetWidth;
      const width = Math.max(hitSize, bounds.width + 2 * padding), height = Math.max(hitSize, bounds.height + 2 * padding);
      const left = bounds.left + (bounds.width - width) / 2 - view.left - surface.clientLeft;
      const top = bounds.top + (bounds.height - height) / 2 - view.top - surface.clientTop;
      Object.assign(frame.style, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px' });
      const outside = left + width < 0 || top + height < topInset || left > surface.clientWidth || top > surface.clientHeight;
      frame.toggleAttribute('data-outside', outside);
      if (outside) return;

      // Keep the entire hit area reachable when an anchor reaches the edge of the screen.
      const radius = hitSize / 2, minY = topInset + radius;
      const reserved = footers.filter(Boolean).map(el => el.getBoundingClientRect()).filter(rect => rect.height);
      const pin = (x, y) => {
        x = clamp(x, radius, surface.clientWidth - radius);
        const clientX = view.left + surface.clientLeft + x;
        let maxY = surface.clientHeight - radius;
        for (const rect of reserved) {
          if (clientX + radius > rect.left && clientX - radius < rect.right) {
            maxY = Math.min(maxY, rect.top - view.top - surface.clientTop - radius);
          }
        }
        return { x, y: clamp(y, minY, Math.max(minY, maxY)), maxY };
      };
      const resize = pin(left + width + 3, top + height + 3);
      const rotationX = left + width / 2, rotationY = top - 17;
      const rotate = pin(rotationX, rotationY);
      if (rotatable && Math.abs(rotate.x - resize.x) < hitSize && Math.abs(rotate.y - resize.y) < hitSize) {
        rotate.y = Math.max(minY, resize.y - hitSize);
        resize.y = Math.min(resize.maxY, Math.max(resize.y, rotate.y + hitSize));
      }
      const place = (handle, point) => {
        handle.style.left = point.x - left - frame.clientLeft + 'px';
        handle.style.top = point.y - top - frame.clientTop + 'px';
      };
      if (rotatable) place(this.rotate, rotate);
      place(this.resize, resize);
      for (const {element,x,y} of extraHandles) place(element,pin(x-view.left-surface.clientLeft,y-view.top-surface.clientTop));
      this.anchors = { rotate, resize, left, top, topInset, radius };
      this.positionFeedback();
      frame.toggleAttribute('data-rotate-stem', rotatable && Math.abs(rotate.x - rotationX) < .5 && Math.abs(rotate.y - rotationY) < .5);
    }
  }

  class BoardPage extends DocumentPage {
    constructor(page, surface, world, options = {}) {
      super(page);
      this.surface = surface;
      this.world = world;
      this.selection = new SelectionFrame(surface);
      this.options = options;
      this.zoom = scale.initial;
      this.pan = { x: 0, y: 0 };
      this.origin = options.extended ? zoomOrigin.start : zoomOrigin.center;
      this.touches = new Map();
      this.listen(surface, 'pointerdown', e => this.down(e), { capture: true });
      this.listen(document, 'pointermove', e => this.move(e), { capture: true });
      for (const type of ['pointerup', 'pointercancel']) this.listen(document, type, e => this.end(e), { capture: true });
      const wheelTarget = options.wheelTarget || surface;
      this.listen(wheelTarget, 'wheel', e => this.onWheel(e), { passive: false });
      this.listen(wheelTarget, 'gesturestart', e => {
        if (!this.accepts(e) || this.touches.size || this.busy) return;
        e.preventDefault();
        this.flushWheel();
        this.pinch = { focus: Number.isFinite(e.clientX) ? e : this.center(), scale: 1 };
      }, { passive: false });
      this.listen(wheelTarget, 'gesturechange', e => {
        if (!this.pinch || !this.active || !(e.scale > 0)) return;
        e.preventDefault();
        this.zoomAt(this.zoom * e.scale / this.pinch.scale, this.pinch.focus);
        this.pinch.scale = e.scale;
      }, { passive: false });
      this.listen(wheelTarget, 'gestureend', () => { this.pinch = null; });
      this.listen(document, 'keydown', e => {
        if (!this.active || !window.lectureShortcuts.matches('workspace.pan', e) || e.target.closest?.(controls + ', button:not(.lb-node)')) return;
        e.preventDefault();
        this.space = true;
        this.panKey = e.code || e.key;
      });
      this.listen(document, 'keyup', e => { if ((e.code || e.key) === this.panKey) this.space = false; });
      this.listen(window, 'blur', () => this.resetInput());
    }
    configurePaper(options) {
      window.lecturePaperDialog.open({ ...options, viewport: this.surface });
    }
    get navigating() { return Boolean(this.drag || this.touch || this.pinch); }
    get busy() { return this.navigating || this.options.pointer?.() != null; }
    accepts(e) { return this.active && !e.target.closest?.(controls); }
    center() {
      const b = this.surface.getBoundingClientRect();
      return { clientX: b.left + b.width / 2, clientY: b.top + b.height / 2 };
    }
    get limits() {
      const page = this.options.paper?.();
      const fit = page ? this.fitFactor(page) : 1;
      return { min: Math.min(preferences.number('zoomMinPct') / 100, fit), max: preferences.number('zoomMaxPct') / 100,
        step: page ? preferences.number('paperZoomStepPct') / 100 : scale.step };
    }
    fitFactor(page) {
      const area = this.fitArea();
      return Math.min(area.width / Math.max(1, page.offsetWidth), area.height / Math.max(1, page.offsetHeight));
    }
    fitArea() {
      const inset = 16;
      const rect = this.surface.getBoundingClientRect();
      const chrome = this.options.headerHeight?.() || 0;
      return { left: rect.left + inset, top: rect.top + chrome + inset,
        width: Math.max(1, rect.width - 2 * inset), height: Math.max(1, rect.height - chrome - 2 * inset) };
    }
    fitPage() {
      const paper = this.options.paper?.();
      if (!paper) return;
      const area = this.fitArea(), bounds = paper.getBoundingClientRect();
      this.zoomAt(this.fitFactor(paper), { clientX: area.left + area.width / 2, clientY: area.top + area.height / 2 },
        { clientX: bounds.left + bounds.width / 2, clientY: bounds.top + bounds.height / 2 });
    }
    resetZoom(value = scale.initial) {
      this.zoom = clamp(value, this.limits.min, this.limits.max);
      this.pan = { x: 0, y: 0 };
      this.render();
    }
    setZoom(value, reset = false) {
      if (reset) this.resetZoom();
      else this.zoomAt(value, this.center());
    }
    zoomAt(value, focus, previous = focus) {
      const b = this.world.getBoundingClientRect();
      if (!b.width || !b.height) return;
      const limits = this.limits;
      const next = clamp(value, limits.min, limits.max);
      const factor = 1 - next / this.zoom;
      this.pan.x += focus.clientX - previous.clientX + factor * (previous.clientX - b.left - b.width * this.origin);
      this.pan.y += focus.clientY - previous.clientY + factor * (previous.clientY - b.top - b.height * this.origin);
      this.zoom = next;
      this.render();
      this.options.navigated?.();
    }
    panBy(x, y) {
      this.pan.x += x;
      this.pan.y += y;
      this.render();
      this.options.navigated?.();
    }
    render() {
      const { surface, world, zoom } = this;
      if (!surface.clientWidth || !surface.clientHeight) return;
      const bound = (value, start, size, view) => {
        const extent = size * zoom;
        const left = start + (size - extent) * this.origin;
        const visible = Math.min(input.minimumVisible, extent / 2, view / 2);
        const slack = view * input.panSlack;
        const min = Math.min(0, view - left - extent) - slack;
        const max = Math.max(0, -left) + slack;
        return clamp(value, Math.max(min, visible - left - extent), Math.min(max, view - visible - left));
      };
      this.pan.x = bound(this.pan.x, world.offsetLeft, world.offsetWidth, surface.clientWidth);
      this.pan.y = bound(this.pan.y, world.offsetTop, world.offsetHeight, surface.clientHeight);
      world.style.setProperty('--board-zoom', zoom);
      world.style.setProperty('--pan-x', this.pan.x + 'px');
      world.style.setProperty('--pan-y', this.pan.y + 'px');
      if (this.zoomBar) {
        window.lectureUI.updateZoom(this.zoomBar, zoom, this.limits);
        const fit = this.zoomBar.querySelector('[data-fit-page]');
        if (fit) fit.hidden = !this.options.paper?.();
      }
      this.options.changed?.();
    }
    geometry() {
      const points = [...this.touches.values()];
      const focus = {clientX: 0, clientY: 0};
      for (const point of points) {
        focus.clientX += point.clientX / points.length;
        focus.clientY += point.clientY / points.length;
      }
      const [a, b] = points;
      return { focus, span: points.length === 2 ? Math.max(1, Math.hypot(a.clientX-b.clientX, a.clientY-b.clientY)) : null };
    }
    down(e) {
      if (!this.accepts(e)) return;
      this.flushWheel();
      if (e.pointerType === 'touch') {
        this.flushTouch();
        this.touches.set(e.pointerId, e);
        if (this.touches.size >= 2) {
          const owner = this.options.pointer?.();
          if (owner != null && !this.touches.has(owner)) return;
          if (!this.touch) this.options.cancelInteraction?.();
          this.drag = this.pinch = null;
          this.touch = this.geometry();
          this.surface.setPointerCapture(e.pointerId);
          return this.consume(e);
        }
      }
      if (!e.isPrimary || this.busy || !(e.button === 1 || (e.button === 0 && (this.space || this.options.panOn?.(e))))) return;
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      this.surface.setPointerCapture(e.pointerId);
      this.surface.dataset.panning = 'true';
      this.consume(e);
    }
    consume(e) { e.preventDefault(); e.stopImmediatePropagation(); }
    move(e) {
      if (!this.active) { if (this.navigating) this.resetInput(); return; }
      if (this.touches.has(e.pointerId)) {
        this.touches.set(e.pointerId, e);
        if (this.touch) {
          if (this.frame == null) this.frame = requestAnimationFrame(() => this.flushTouch());
          return this.consume(e);
        }
      }
      if (this.drag?.id !== e.pointerId) return;
      this.panBy(e.clientX - this.drag.x, e.clientY - this.drag.y);
      this.drag.x = e.clientX; this.drag.y = e.clientY;
      this.consume(e);
    }
    flushTouch() {
      if (this.frame == null) return;
      cancelAnimationFrame(this.frame);
      this.frame = null;
      const next = this.geometry(), prev = this.touch;
      this.touch = next;
      if (next.span && prev.span) this.zoomAt(this.zoom * next.span / prev.span, next.focus, prev.focus);
      else this.panBy(next.focus.clientX - prev.focus.clientX, next.focus.clientY - prev.focus.clientY);
    }
    end(e) {
      const claimed = this.drag?.id === e.pointerId || (this.touch && this.touches.has(e.pointerId));
      if (this.touches.has(e.pointerId)) {
        this.flushTouch();
        this.touches.delete(e.pointerId);
        if (this.touch) this.touch = this.touches.size ? this.geometry() : null;
      }
      if (this.drag?.id === e.pointerId) this.drag = null;
      if (!this.navigating) delete this.surface.dataset.panning;
      if (claimed) this.consume(e);
    }
    onWheel(e) {
      if (!this.accepts(e) || (!e.deltaX && !e.deltaY)) return;
      e.preventDefault();
      if (this.busy) return;
      if (this.wheel && this.wheel.pinch !== e.ctrlKey) this.flushWheel();
      if (!this.wheel) this.wheel = { x: 0, y: 0, pinch: e.ctrlKey, frame: requestAnimationFrame(() => this.flushWheel()) };
      const unit = size => e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? size : e.deltaMode === WheelEvent.DOM_DELTA_LINE ? input.linePixels : 1;
      const dx = e.deltaX * unit(this.surface.clientWidth), dy = e.deltaY * unit(this.surface.clientHeight);
      if (e.shiftKey && !dx && !e.ctrlKey) this.wheel.x += dy;
      else {
        this.wheel.x += dx;
        this.wheel.y += e.ctrlKey ? clamp(dy, -input.maxWheelDelta, input.maxWheelDelta) : dy;
      }
      this.wheel.focus = e;
    }
    flushWheel() {
      if (!this.wheel) return;
      const { frame, pinch, x, y, focus } = this.wheel;
      this.wheel = null;
      cancelAnimationFrame(frame);
      if (!this.active) return;
      if (pinch) this.zoomAt(this.zoom * Math.exp(-y * preferences.number('wheelSensitivity')), focus);
      else this.panBy(-x, -y);
    }
    resetInput() {
      cancelAnimationFrame(this.frame);
      if (this.wheel) cancelAnimationFrame(this.wheel.frame);
      this.frame = this.wheel = this.touch = this.pinch = this.drag = null;
      this.space = false;
      this.touches.clear();
      delete this.surface.dataset.panning;
    }
    dispose() { this.resetInput(); this.selection.hide(); this.selection.element.remove(); super.dispose(); }
  }
  window.lecturePages = { DocumentPage, BoardPage, scale, stepZoom, rotationDegrees };
})();
