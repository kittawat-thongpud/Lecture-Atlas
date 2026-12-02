(() => {
  'use strict';
  const root = document.querySelector('#lecture-app-ui');
  const sidebarMotion = { intentPx: 8, commitPx: 36, axisRatio: 1.25, wheelIdleMs: 180 };
  // Some WebViews only focus a button on the first pen tap. Activate on tip-up and
  // consume the optional compatibility click, including when a dialog now covers the tip.
  let activatedPenTap = false;
  window.addEventListener('pointerdown', () => { activatedPenTap = false; }, true);
  window.addEventListener('click', event => {
    if (!activatedPenTap || !event.detail) return;
    activatedPenTap = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  function bindSidebar(sidebar, key, wideQuery) {
    const layout = sidebar.parentElement;
    const wide = matchMedia(wideQuery);
    let drag, blockClick = false, wheelDistance = 0, lastWheelTime = -Infinity, wheelCommitted = false;
    function setCollapsed(collapsed) {
      layout.classList.toggle('sidebar-collapsed', collapsed);
      sidebar.setAttribute('aria-description', collapsed
        ? 'Swipe right or press Right Arrow to expand.' : 'Swipe left or press Left Arrow to collapse.');
    }
    function commit(collapsed) {
      setCollapsed(collapsed);
      try { localStorage.setItem(key, String(collapsed)); } catch {}
    }
    function finishDrag() {
      if (!drag) return;
      const { origin, id } = drag;
      drag = null;
      layout.style.removeProperty('--sidebar-drag-width');
      if (origin.hasPointerCapture(id)) origin.releasePointerCapture(id);
    }
    function setLayout() {
      finishDrag();
      sidebar.tabIndex = wide.matches ? 0 : -1;
      if (wide.matches) sidebar.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight');
      else sidebar.removeAttribute('aria-keyshortcuts');
      let collapsed = false;
      try { collapsed = localStorage.getItem(key) === 'true'; } catch {}
      setCollapsed(collapsed);
      if (!wide.matches) sidebar.removeAttribute('aria-description');
    }
    setLayout();
    wide.addEventListener('change', setLayout);

    sidebar.addEventListener('pointerdown', e => {
      if (e.button !== 0 || (!wide.matches && e.pointerType !== 'pen')) return;
      if (!e.isPrimary) { finishDrag(); return; }
      blockClick = false;
      drag = { id: e.pointerId, origin: e.target, button: e.target.closest('button:enabled'), x: e.clientX, y: e.clientY,
        width: sidebar.getBoundingClientRect().width, horizontal: false };
      if (wide.matches) e.target.setPointerCapture(e.pointerId);
    });
    function track(e) {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.horizontal) {
        if (!wide.matches) return;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < sidebarMotion.intentPx) return;
        if (Math.abs(dx) < Math.abs(dy) * sidebarMotion.axisRatio) return;
        blockClick = true;
        drag.horizontal = true;
      }
      layout.style.setProperty('--sidebar-drag-width', (drag.width + dx) + 'px');
      return dx;
    }
    sidebar.addEventListener('pointermove', track);
    sidebar.addEventListener('pointerup', e => {
      if (drag?.id !== e.pointerId) return;
      const dx = track(e);
      const target = drag.button;
      const tap = e.pointerType === 'pen' && !drag.horizontal && target &&
        Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < sidebarMotion.commitPx &&
        target.contains(document.elementFromPoint(e.clientX, e.clientY));
      if (Math.abs(dx) >= sidebarMotion.commitPx) commit(dx < 0);
      finishDrag();
      if (tap) {
        activatedPenTap = true;
        target.focus({ preventScroll: true });
        target.click();
      }
    });
    for (const type of ['pointercancel', 'lostpointercapture']) {
      sidebar.addEventListener(type, e => { if (drag?.id === e.pointerId) finishDrag(); });
    }
    sidebar.addEventListener('click', e => {
      if (blockClick && e.detail) { e.preventDefault(); e.stopImmediatePropagation(); }
      blockClick = false;
    }, true);
    sidebar.addEventListener('keydown', e => {
      if (!wide.matches || e.altKey || e.ctrlKey || e.metaKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault();
      commit(e.key === 'ArrowLeft');
    });
    sidebar.addEventListener('wheel', e => {
      if (!wide.matches || drag || e.ctrlKey || !e.deltaX || Math.abs(e.deltaX) < Math.abs(e.deltaY) * sidebarMotion.axisRatio) return;
      e.preventDefault();
      if (e.timeStamp - lastWheelTime > sidebarMotion.wheelIdleMs) { wheelDistance = 0; wheelCommitted = false; }
      lastWheelTime = e.timeStamp;
      const unit = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? parseFloat(getComputedStyle(sidebar).lineHeight)
        : e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? sidebar.clientWidth : 1;
      wheelDistance += e.deltaX * unit;
      if (!wheelCommitted && Math.abs(wheelDistance) >= sidebarMotion.commitPx) {
        commit(wheelDistance > 0);
        wheelCommitted = true;
      }
    }, { passive: false });
  }
  bindSidebar(root.querySelector('.lc-sidebar'), 'lecture.sidebar.collapsed', '(min-width: 741px)');
  bindSidebar(root.querySelector('.settings-sidebar'), 'lecture.settings.sidebar.collapsed', '(min-width: 561px)');
  const apps = [
    { id: 'library', label: 'Library', art: 'library' },
    { id: 'canvas', label: 'Canvas', art: 'canvas' },
    { id: 'html', label: 'HTML', create: 'New HTML', art: 'html' },
    { id: 'pdf', label: 'PDF', create: 'Import PDF', art: 'pdf' },
    { id: 'note', label: 'Note', create: 'New note', art: 'note' },
    { id: 'map', label: 'Board', art: 'boards' }
  ];
  const registry = Object.fromEntries(apps.map(app => [app.id, { name: app.name || app.label, ...app }]));
  function appIcon(id, className = 'lm-kind-icon') {
    const glyph = document.createElement('span');
    glyph.className = className;
    glyph.dataset.art = registry[id].art;
    glyph.setAttribute('aria-hidden', 'true');
    return glyph;
  }
  window.lectureTheme = { apps: registry, icon: appIcon };
  const pages = new Map([...root.querySelectorAll('main[data-screen]')].map(page => [page.dataset.screen, page]));
  let screen;
  let focusedSource = false;
  const backdrop = root.querySelector('.lui-source-backdrop');
  function returnFromSource() {
    if (!window.lectureLinks?.back()) show('map');
  }
  backdrop.addEventListener('click',returnFromSource);
  function show(next) {
    if (!pages.has(next)) return;
    if (next === 'library') window.lectureLinks?.clear();
    if (focusedSource && screen !== next) window.lecturePanels.release(pages.get(screen));
    const canvasSave = screen === 'canvas' && next !== screen ? window.lectureCanvas.leave() : undefined;
    if (screen === 'library' && next !== screen) window.lectureCatalog.leave();
    if (screen === 'mini' && next !== screen) window.lectureMiniApps.close();
    if (next === 'map' || next === 'library') focusedSource = false;
    else if (screen === 'map') focusedSource = true;
    root.classList.toggle('lui-source-focus', focusedSource);
    root.classList.remove('lui-source-expanded');
    for (const control of root.querySelectorAll('[data-workspace-expand]')) control.lastChild.textContent = 'Expand editor';
    backdrop.hidden = !focusedSource;
    for (const [key, page] of pages) page.hidden = key !== next && !(key === 'map' && focusedSource);
    if (focusedSource) window.lecturePanels.open(pages.get(next), returnFromSource, { backdrop });
    root.dataset.activeScreen = next;
    screen = next;
    window.lectureCanvas.onScreen(next);
    window.lectureStylus.sync();
    if (next === 'map') window.lectureBoard.resume();
    const title = next === 'library' ? registry[window.lectureCatalog.scope].name :
      next === 'map' ? 'Board' : next === 'mini' ? 'Documents' : 'Canvas';
    if (next !== 'canvas') root.querySelector('.lui-sr').textContent = next === 'mini' ? '' : title;
    document.title = title + ' · Lecture Atlas';
    if (next === 'library') window.lectureCatalog.render({previewsAfter:canvasSave});
  }

  window.lectureLaunch = id => {
    if (id === 'home') id = 'library';
    if (Object.hasOwn(registry, id)) return window.lectureCatalog.open(id);
  };
  window.lectureShowScreen = show;
  root.addEventListener('click', event => {
    const expand = event.target.closest('[data-workspace-expand]');
    if (expand && focusedSource) {
      const active = root.classList.toggle('lui-source-expanded');
      expand.lastChild.textContent = active ? 'Restore editor size' : 'Expand editor';
      if (screen === 'canvas') window.lectureCanvas.back();
    }
    const launcher = event.target.closest('button[data-route]');
    if (launcher) window.lectureLaunch(launcher.dataset.route);
  });
  window.lectureNavigateBack = () => {
    if (window.lecturePanels.closeTop('back')) return true;
    if (screen === 'canvas') return window.lectureCanvas.back();
    if (screen === 'mini') return window.lectureMiniApps.back();
    if (screen === 'map') return window.lectureBoard.back();
    if (screen === 'library') return window.lectureCatalog.back();
    return false;
  };
  document.addEventListener('keydown', event => {
    if (!window.lectureShortcuts.typing(event) && window.lectureShortcuts.matches('workspace.back', event) && window.lectureNavigateBack()) event.preventDefault();
  });
  root.querySelector('.lui-archive').hidden = new URLSearchParams(location.search).get('archive') !== '1';

  let pdfEngine;
  window.lecturePdfAssets = {
    cMapUrl: new URL('pdfjs/cmaps/', document.baseURI).href,
    cMapPacked: true,
    standardFontDataUrl: new URL('pdfjs/standard_fonts/', document.baseURI).href
  };
  window.lectureLoadPdfJs = () => {
    pdfEngine ||= import('./pdfjs/pdf.min.mjs').then(engine => {
      engine.GlobalWorkerOptions.workerSrc = new URL('pdfjs/pdf.worker.min.mjs', document.baseURI).href;
      return engine;
    }).catch(error => { pdfEngine = null; throw error; });
    return pdfEngine;
  };
})();
