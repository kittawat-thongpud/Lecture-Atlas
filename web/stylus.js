// Native gestures are delivered only to the foreground editor that owns the input layer.
(() => {
  'use strict';
  const editors = new Map();
  let port, lastScope;
  let rotation = null, preview = true, connected = false;
  function activeEditor(event) {
    if (document.hidden) return;
    for (const [element, editor] of editors) {
      if (!element.isConnected || element.closest('[hidden], [inert]')) continue;
      if (window.lecturePanels.allows(element)
        || (event && element.contains(event.target) && window.lecturePanels.allows(event.target))) return editor;
    }
  }
  function sync() {
    if (!port) return;
    const scope = window.lectureShortcuts.testActive() ? 'penTest' : activeEditor()?.kind ?? 'idle';
    if (scope !== lastScope) {
      lastScope = scope;
      port.postMessage(scope);
    }
  }
  function refreshHover() { activeEditor()?.handle('hoverChanged'); }
  function receive(message) {
    if (typeof message !== 'string') return;
    if (message === 'pen:connected' || message === 'pen:disconnected') {
      connected = message === 'pen:connected';
      document.dispatchEvent(new CustomEvent('lecture-pen-device', {detail:connected}));
    } else if (message.startsWith('penService:')) {
      if (window.lectureShortcuts.testActive()) window.lectureShortcuts.receivePenTest(message);
    } else if (message.startsWith('rotation:')) {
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
    } else {
      if (window.lectureShortcuts.testActive()) {
        window.lectureShortcuts.receivePenTest(message);
        return;
      }
      const editor = activeEditor();
      if (!editor || window.lectureShortcuts.typing({ target: document.activeElement })) return;
      const action = message.startsWith('gesture:') ? window.lectureShortcuts.penFor(editor.kind, message.slice('gesture:'.length)) : message;
      if (action) editor.handle(action);
    }
  }
  document.addEventListener('keydown', event => {
    const editor = activeEditor(event);
    if (!editor || event.isComposing) return;
    const action = window.lectureShortcuts.editorKey(editor.kind, event);
    if (action && event.repeat && !['slideUp', 'slideDown'].includes(action)) { event.preventDefault(); return; }
    if (action && editor.handle(action,event) !== false) event.preventDefault();
  });
  window.addEventListener('message', event => {
    // The Android host transfers a private port directly to the top-level local page.
    if (event.source != null || event.data !== 'lecture-stylus' || event.ports.length !== 1) return;
    port?.close();
    port = event.ports[0];
    port.onmessage = event => receive(event.data);
    window.lectureShortcuts.enablePenTest();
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
    get connected() { return connected; },
    rotation(event) {
      return event?.pointerType === 'pen' ? rotation ?? event.twist ?? 0 : 0;
    }
  };
})();
