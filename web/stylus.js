// Native gestures are delivered only to the foreground editor that owns the input layer.
(() => {
  'use strict';
  const editors = new Map();
  let port, lastScope;
  let rotation = null, preview = true;
  function activeEditor() {
    if (document.hidden) return;
    for (const [element, editor] of editors) {
      if (element.isConnected && !element.closest('[hidden], [inert]') && window.lecturePanels.allows(element)) return editor;
    }
  }
  function sync() {
    if (!port) return;
    const scope = activeEditor()?.kind ?? 'idle';
    if (scope !== lastScope) {
      lastScope = scope;
      port.postMessage(scope);
    }
  }
  function refreshHover() { activeEditor()?.handle('hoverChanged'); }
  function receive(message) {
    if (typeof message !== 'string') return;
    if (message.startsWith('rotation:')) {
      const degrees = Number(message.slice('rotation:'.length));
      rotation = Number.isFinite(degrees) ? degrees : null;
      refreshHover();
    } else if (message === 'preview:on' || message === 'preview:off') {
      preview = message === 'preview:on';
      refreshHover();
    } else if (message === 'reset') {
      rotation = null;
      preview = true;
      refreshHover();
    } else activeEditor()?.handle(message);
  }
  window.addEventListener('message', event => {
    // The Android host transfers a private port directly to the top-level local page.
    if (event.source != null || event.data !== 'lecture-stylus' || event.ports.length !== 1) return;
    port?.close();
    port = event.ports[0];
    port.onmessage = event => receive(event.data);
    lastScope = undefined;
    sync();
  });
  document.addEventListener('visibilitychange', sync);
  window.lectureStylus = {
    bind(element, kind, handle) {
      editors.set(element, { kind, handle });
      sync();
      return () => { editors.delete(element); sync(); };
    },
    sync,
    get preview() { return preview; },
    rotation(event) {
      return event?.pointerType === 'pen' ? rotation ?? event.twist ?? 0 : 0;
    }
  };
})();
