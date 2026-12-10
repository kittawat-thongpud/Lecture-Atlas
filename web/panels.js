(() => {
  'use strict';
  const root = document.getElementById('lecture-app-ui');
  const stack = [], ownedInert = new Set();
  const observer = new MutationObserver(sync);
  const focusable = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, a[href], iframe, [tabindex="0"]';
  const preferences = window.lectureDeviceSettings;
  let press, listeners;

  function current() { return stack.at(-1); }
  function contains(layer, node) { return layer.parts.some(part => part.contains(node)); }
  function sync() {
    observer.disconnect();
    for (let i = stack.length - 1; i >= 0; i--) {
      const { element, native } = stack[i];
      if (!element.isConnected || element.hidden || (native && !element.open)) stack.splice(i, 1);
    }
    const layer = current();
    const excluded = new Set();
    if (layer) {
      const path = new Set();
      for (const part of layer.parts) {
        for (let node = part; node && node !== root; node = node.parentElement) path.add(node);
      }
      for (const parent of new Set([...path].map(node => node.parentElement))) {
        if (!parent) continue;
        observer.observe(parent, { childList: true });
        if (layer.native || contains(layer, parent)) continue;
        for (const child of parent.children) {
          if (!path.has(child) && !child.matches('dialog, script') && child !== layer.backdrop) excluded.add(child);
        }
      }
      if (layer.native) observer.observe(layer.element, { attributes: true, attributeFilter: ['open'] });
    }
    // Only undo inert attributes set by this controller. Some previews are permanently inert.
    for (const node of ownedInert) if (!excluded.has(node)) { node.inert = false; ownedInert.delete(node); }
    for (const node of excluded) if (!node.inert) { node.inert = true; ownedInert.add(node); }
    document.documentElement.classList.toggle('lecture-panel-open', Boolean(layer));
    window.lectureStylus?.sync();
    if (layer && !listeners) {
      listeners = new AbortController();
      for (const type of ['pointerdown','pointermove','pointerup','pointercancel','mousedown','mouseup','click','dblclick',
        'auxclick','contextmenu','touchstart','touchmove','touchend','wheel','dragstart','dragover','drop','gesturestart','gesturechange']) {
        window.addEventListener(type, gate, { capture: true, passive: false, signal: listeners.signal });
      }
    } else if (!layer && listeners) {
      listeners.abort();
      listeners = press = null;
    }
  }
  function release(element) {
    const index = stack.findIndex(layer => layer.element === element);
    if (index === -1) return;
    stack.splice(index, 1);
    sync();
  }
  function controls(layer) {
    return layer.parts.flatMap(part => [part, ...part.querySelectorAll(focusable)])
      .filter(node => node.matches(focusable) && !node.closest('[inert]') && node.getClientRects().length);
  }
  function open(element, dismiss, { also = [], backdrop, native = false } = {}) {
    if (stack.some(layer => layer.element === element)) return;
    const layer = { element, dismiss, parts: [element, ...also], backdrop, native };
    stack.push(layer);
    sync();
    if (!native && !contains(layer, document.activeElement)) controls(layer)[0]?.focus({ preventScroll: true });
  }
  function showDialog(dialog) {
    dialog.showModal();
    open(dialog, () => dialog.close(), { native: true });
  }
  function closeTop(reason) {
    const layer = current();
    if (!layer) return false;
    layer.dismiss(reason);
    return true;
  }
  function block(event, prevent = true) {
    if (prevent && event.cancelable) event.preventDefault();
    event.stopImmediatePropagation();
  }
  function inside(layer, event) {
    if (!contains(layer, event.target)) return false;
    // The browser reports a click on a native ::backdrop as a click on the dialog.
    if (!layer.native || event.target !== layer.element) return true;
    const point = event.changedTouches?.[0] || event;
    const rect = layer.element.getBoundingClientRect();
    return point.clientX >= rect.left && point.clientX < rect.right &&
      point.clientY >= rect.top && point.clientY < rect.bottom;
  }
  function gate(event) {
    const layer = current();
    if (!layer) return;
    const outside = !inside(layer, event);
    if (event.type === 'pointerdown') {
      if (event.isPrimary) press = { layer, outside, id: event.pointerId, x: event.clientX, y: event.clientY };
      else press = null;
    } else if (event.type === 'pointercancel' || (event.type === 'pointermove' && press?.id === event.pointerId &&
      Math.hypot(event.clientX - press.x, event.clientY - press.y) > preferences.number('panelTapPx'))) {
      press = null;
    }
    if (event.type === 'click') {
      const started = press;
      press = null;
      if (!outside && !started?.outside) return;
      block(event);
      if (outside && (event.detail === 0 || (started?.outside && started.layer === layer))) closeTop('outside');
      return;
    }
    if (outside) block(event, !['touchstart','touchend'].includes(event.type));
  }
  window.addEventListener('keydown', event => {
    const layer = current();
    if (!layer || event.isComposing) return;
    if (event.key === 'Escape' || (!window.lectureShortcuts.typing(event) && window.lectureShortcuts.matches('workspace.back', event))) {
      block(event);
      closeTop(event.key === 'Escape' ? 'escape' : 'back');
    } else if (!layer.native && event.key === 'Tab') {
      const items = controls(layer);
      const end = event.shiftKey ? 0 : items.length - 1;
      if (!items.includes(document.activeElement) || document.activeElement === items[end]) {
        block(event);
        items[event.shiftKey ? items.length - 1 : 0]?.focus({ preventScroll: true });
      }
    } else if (!contains(layer, event.target)) block(event);
  }, true);
  window.lecturePanels = { open, release, showDialog, closeTop,
    allows: element => !current() || contains(current(), element) };
})();
