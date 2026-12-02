(() => {
  'use strict';
  const colors = new Map([
    ['', 'Theme default'], ['#ffffff', 'White'], ['#f8f0df', 'Cream'], ['#262731', 'Charcoal'],
    ['#f7e7e9', 'Rose'], ['#e7f0e5', 'Sage'], ['#eaf1fc', 'Mist blue'], ['#eee8fb', 'Lavender']
  ]);
  function art(id, action = false) {
    const span = document.createElement('span');
    if (action) span.className = 'lui-action-art';
    span.dataset.art = id;
    span.setAttribute('aria-hidden', 'true');
    return span;
  }
  function iconButton(label, id, act, action = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'lui-icon-button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.append(art(id, action));
    button.addEventListener('click', act);
    return button;
  }
  function palette(container, value, onSelect) {
    container.replaceChildren();
    container.classList.add('lui-paper-palette');
    for (const [color, label] of colors) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'lui-paper-chip';
      b.dataset.paperColor = color;
      b.title = label;
      b.setAttribute('aria-label', label);
      b.setAttribute('aria-pressed', String(value === color));
      if (color) b.style.setProperty('--chip-color', color);
      b.innerHTML = '<span class="lui-paper-chip-fill"><span class="lui-icon" aria-hidden="true" data-glyph="✓"></span></span>';
      if (onSelect) b.addEventListener('click', () => onSelect(color));
      container.append(b);
    }
  }

  const historyLimit = 60;
  const typingPauseMs = 900;
  function editHistory(initial) {
    const past = [], future = [];
    let current = initial, editing, lastEdit = 0;
    return {
      record(next, field) {
        const now = performance.now();
        if (!field || editing !== field || now - lastEdit > typingPauseMs) {
          past.push(current);
          if (past.length > historyLimit) past.shift();
        }
        editing = field;
        lastEdit = now;
        current = next;
        future.length = 0;
      },
      end() { editing = null; },
      get canUndo() { return past.length > 0; },
      get canRedo() { return future.length > 0; },
      step(redo) {
        const from = redo ? future : past;
        if (!from.length) return;
        (redo ? past : future).push(current);
        editing = null;
        current = from.pop();
        return structuredClone(current);
      }
    };
  }

  function updateZoom(bar, value, limits = window.lecturePages.scale) {
    const { scale } = window.lecturePages;
    const [less, reset, more] = bar.querySelectorAll('button');
    const percent = value * scale.percent;
    reset.textContent = (percent < 25 ? Number(percent.toPrecision(3)) : Math.round(percent)) + '%';
    less.disabled = value <= limits.min;
    more.disabled = value >= limits.max;
  }
  function zoomControls(initial, onZoom, getZoom, camera) {
    const { scale } = window.lecturePages;
    const controls = document.querySelector('.lui-board-page .lui-zoom').cloneNode(true);
    controls.setAttribute('aria-label', 'Page zoom');
    let current = initial;
    function set(value, reset = false) {
      const limits = camera?.limits || scale;
      current = Math.min(limits.max, Math.max(limits.min, value));
      updateZoom(controls, current, limits);
      onZoom(current, reset);
    }
    const [less, reset, more] = controls.querySelectorAll('button');
    for (const button of [less, reset, more]) button.removeAttribute('data-action');
    const step = direction => set(window.lecturePages.stepZoom(getZoom?.() ?? current, direction, camera?.limits || scale));
    less.onclick = () => step(-1);
    more.onclick = () => step(1);
    const fit = controls.querySelector('[data-fit-page]');
    if (camera) fit.onclick = () => camera.fitPage();
    else fit.remove();
    reset.onclick = () => set(scale.initial, true);
    set(initial);
    return controls;
  }

  function editorBar({ title, titleLabel, backLabel = 'Back', back, rename, history, restore, tags, extra, configure, output }) {
    const head = document.createElement('header');
    head.className = 'le-header';
    const name = document.createElement('input');
    name.className = 'lm-title';
    name.setAttribute('aria-label', titleLabel);
    name.placeholder = 'Untitled';
    name.maxLength = 160;
    name.value = title;
    name.addEventListener('input', () => rename(name.value));
    name.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing) name.blur(); });
    const nameBox = document.createElement('div');
    nameBox.className = 'le-name lui-board-name';
    nameBox.append(name, iconButton('Rename', 'pencil', () => { name.focus(); name.select(); }));
    const historyBox = document.createElement('div');
    historyBox.className = 'lui-board-history';
    const undo = iconButton('Undo', 'undo', () => step(false));
    const redo = iconButton('Redo', 'redo', () => step(true));
    function step(forward) {
      const state = history.step(forward);
      if (!state) return;
      const page = head.closest('main');
      const previous = document.activeElement;
      const label = previous?.getAttribute('aria-label');
      const caret = previous?.selectionStart;
      restore(state);
      if (page && !previous?.isConnected) {
        const control = label ? page.querySelector('[aria-label="' + CSS.escape(label) + '"]') : null;
        (control && !control.disabled ? control : page).focus({ preventScroll: true });
        if (typeof caret === 'number' && control?.setSelectionRange) control.setSelectionRange(caret, caret);
      }
    }
    function refresh() { undo.disabled = !history.canUndo; redo.disabled = !history.canRedo; }
    refresh();
    historyBox.append(undo, redo);
    const more = document.createElement('details');
    more.className = 'le-more';
    const trigger = document.createElement('summary');
    trigger.className = 'lui-icon-button lui-more';
    trigger.setAttribute('aria-label', 'Document menu');
    trigger.title = 'Document menu';
    trigger.append(art('more', true));
    const menu = document.createElement('div');
    menu.className = 'lui-board-menu';
    function closeMenu() {
      more.open = false;
      window.lecturePanels.release(menu);
      trigger.focus({ preventScroll: true });
    }
    trigger.addEventListener('click', event => {
      event.preventDefault();
      if (more.open) return closeMenu();
      more.open = true;
      window.lecturePanels.open(menu, closeMenu);
    });
    function menuAction(text, icon, run) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'lui-quiet';
      item.append(art(icon), text);
      item.addEventListener('click', () => { closeMenu(); run?.(); });
      return item;
    }
    const configuration = document.createElement('dialog');
    configuration.className = 'lui-dialog le-configuration';
    configuration.setAttribute('aria-label', 'Document configuration');
    const heading = document.createElement('h2');
    heading.textContent = 'Document configuration';
    const tagHeading = document.createElement('strong');
    tagHeading.textContent = 'Tags';
    const done = document.createElement('button');
    done.className = 'lui-primary';
    done.textContent = 'Done';
    done.onclick = () => configuration.close();
    if (tags) configuration.append(heading, tagHeading, tags, done);
    configuration.onclose = () => trigger.focus();
    menu.append(menuAction('Configuration', 'settings', () => configure ? configure(trigger) : window.lecturePanels.showDialog(configuration)),
      menuAction('Rename', 'pencil', () => { name.focus(); name.select(); }));
    menu.append(menuAction('Links and sharing', 'library', () => window.lectureLinks.panel()));
    if (output) menu.append(...window.lectureOutput.buttons(output, closeMenu));
    const expand = menuAction('Expand editor', 'resize');
    expand.dataset.workspaceExpand = '';
    menu.append(expand);
    more.append(trigger, menu);
    head.append(iconButton(backLabel, 'back', back, true), nameBox, historyBox);
    if (extra) head.append(extra);
    head.append(more);
    if (!configure) head.append(configuration);
    return { head, refresh, bind(page) {
      page.tabIndex = -1;
      page.onfocusout = () => history.end();
      page.onkeydown = event => {
        if (!window.lecturePanels.allows(page)) return;
        if (event.target.closest('.lm-tags, dialog') || !(event.ctrlKey || event.metaKey) || event.altKey) return;
        const key = event.key.toLowerCase();
        if (key !== 'z' && key !== 'y') return;
        event.preventDefault();
        step(key === 'y' || event.shiftKey);
      };
    } };
  }
  window.lectureUI = { colors, palette, art, iconButton, editHistory, editorBar, zoomControls, updateZoom };
})();
