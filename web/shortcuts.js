(() => {
  'use strict';
  const storageKey = 'lecture.shortcuts.v1';
  const commands = {
    workspace: { back: 'Go back', pan: 'Hold to pan (Canvas and Board)' },
    library: { cut: 'Cut item', paste: 'Paste into folder' },
    canvas: {
      nextBrush: 'Next writing tool', previousBrush: 'Previous writing tool', toggleEraser: 'Toggle eraser',
      nextColor: 'Next ink color', palette: 'Open color picker', settings: 'Tool properties',
      slideUp: 'Increase stroke width', slideDown: 'Decrease stroke width',
      undo: 'Undo', redo: 'Redo', bold: 'Bold text', copy: 'Copy selection', paste: 'Paste selection', delete: 'Delete selection'
    },
    board: { delete: 'Delete selected reference' },
    pdf: { slideUp: 'Previous page', slideDown: 'Next page' }
  };
  const penLabels = {
    squeeze: 'Squeeze barrel', doubleTap: 'Double tap barrel', slideUp: 'Slide up', slideDown: 'Slide down',
    primary: 'Primary button', primaryDouble: 'Primary button twice', secondary: 'Secondary button'
  };
  const penDefaults = {
    canvas: { squeeze: 'toggleEraser', doubleTap: 'toggleEraser', slideUp: 'slideUp', slideDown: 'slideDown', primary: 'nextBrush', primaryDouble: 'toggleEraser', secondary: 'nextColor' },
    pdf: { squeeze: '', doubleTap: '', slideUp: 'slideUp', slideDown: 'slideDown' }
  };
  const keyDefaults = { 'workspace.back': 'Alt+ArrowLeft', 'workspace.pan': 'Space', 'library.cut': 'Mod+KeyX', 'library.paste': 'Mod+KeyV', 'canvas.bold': 'Mod+KeyB', 'canvas.copy': 'Mod+KeyC', 'canvas.paste': 'Mod+KeyV', 'canvas.delete': 'Delete', 'board.delete': 'Delete' };
  const keyIds = Object.entries(commands).flatMap(([scope, actions]) => Object.keys(actions).map(action => scope + '.' + action));
  const scopeNames = { workspace: 'Workspace', library: 'Library', canvas: 'Canvas', board: 'Board', pdf: 'PDF' };
  const editable = 'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]';
  const supportedCode = /^(Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Arrow(?:Up|Down|Left|Right)|Space|Delete|Backspace|Home|End|PageUp|PageDown|Insert|BracketLeft|BracketRight|Equal|Minus|Comma|Period|Slash|Backslash|Backquote|Semicolon|Quote|Numpad\w+)$/;
  function read() {
    try { return JSON.parse(localStorage.getItem(storageKey)) || {}; } catch { return {}; }
  }
  let preferences = read();
  function save(kind, changes) {
    const next = { ...preferences[kind], ...changes };
    for (const [id, value] of Object.entries(next)) if (value === null) delete next[id];
    preferences = { ...preferences, [kind]: next };
    try { localStorage.setItem(storageKey, JSON.stringify(preferences)); } catch {}
    if (kind === 'keyboard') updateHints();
  }
  function keyFor(id) {
    const value = preferences.keyboard?.[id];
    if (typeof value === 'string' && (!value || supportedCode.test(value.split('+').at(-1)))) return value;
    return keyDefaults[id] || '';
  }
  function penFor(scope, gesture) {
    if (!Object.hasOwn(penDefaults[scope] || {}, gesture)) return '';
    const value = preferences.pen?.[scope + '.' + gesture];
    return value === '' || Object.hasOwn(commands[scope], value) ? value : penDefaults[scope][gesture];
  }
  function chord(event) {
    if (event.isComposing || event.getModifierState?.('AltGraph') || (event.ctrlKey && event.metaKey)) return '';
    let code = event.code;
    if (!code || code === 'Unidentified') {
      const key = event.key;
      if (/^[a-z]$/i.test(key)) code = 'Key' + key.toUpperCase();
      else if (/^\d$/.test(key)) code = 'Digit' + key;
      else code = key === ' ' ? 'Space' : key;
      if (!supportedCode.test(code)) {
        const legacy = {8:'Backspace',46:'Delete',66:'KeyB',67:'KeyC',86:'KeyV'};
        code = legacy[event.keyCode] || code;
      }
    }
    if (!supportedCode.test(code)) return '';
    return [event.ctrlKey || event.metaKey ? 'Mod' : '', event.altKey ? 'Alt' : '', event.shiftKey ? 'Shift' : '', code].filter(Boolean).join('+');
  }
  function matches(id, event) {
    const value = keyFor(id);
    if (!value || event.defaultPrevented || event.isComposing) return false;
    const pressed = chord(event);
    return pressed === value || (id.endsWith('.delete') && value === 'Delete' && pressed === 'Backspace'
      && !keyIds.some(other => other !== id && contexts(other).includes(id.split('.')[0]) && keyFor(other) === pressed));
  }
  function typing(event) { return !!event.target?.closest?.(editable); }
  function contexts(id) {
    if (id === 'workspace.back') return Object.keys(commands).concat('board');
    if (id === 'workspace.pan') return ['canvas', 'board'];
    return [id.split('.')[0]];
  }
  function display(value) {
    return value.split('+').map(code => code === 'Mod' ? (/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl')
      : code.replace(/^(Key|Digit)(?=.)/, '').replace(/^Arrow/, '')).join(' + ');
  }
  function updateHints() {
    for (const button of document.querySelectorAll('[data-shortcut-hint]')) {
      const value = keyFor(button.dataset.shortcutHint);
      const hint = button.querySelector('kbd');
      if (hint) {
        hint.textContent = button.dataset.shortcutHint === 'canvas.delete' && value === 'Delete' ? 'Del / Backspace' : display(value);
        hint.hidden = !value;
      } else {
        const label = button.getAttribute('aria-label');
        button.title = value ? `${label} · ${display(value)}` : label;
      }
      if (!value) { button.removeAttribute('aria-keyshortcuts'); continue; }
      const key = value.replace(/(?:Key|Digit)([A-Z0-9])$/, '$1');
      button.setAttribute('aria-keyshortcuts', key.includes('Mod+') ? key.replace('Mod+', 'Control+') + ' ' + key.replace('Mod+', 'Meta+') : key);
    }
  }
  updateHints();

  const dialog = document.getElementById('app-settings');
  const find = sel => dialog.querySelector(sel);
  const rows = find('#shortcut-bindings'), context = find('#shortcut-context'), status = find('#shortcut-status');
  let device = 'pen', scope = 'canvas', recording;
  const tester = find('#shortcut-pen-test'), testButton = tester.querySelector('button'), testResult = tester.querySelector('span');
  let penPortAvailable = false, testing = false, received = 0;
  function testActive() {
    return testing && dialog.open && !document.hidden && window.lecturePanels.allows(testButton);
  }
  function setTesting(active) {
    testing = active;
    received = 0;
    testButton.setAttribute('aria-pressed', String(active));
    testButton.textContent = active ? 'Stop test' : 'Test pen gesture';
    testResult.textContent = active ? 'Waiting for a pen gesture…' : '';
    window.lectureStylus?.sync();
  }
  testButton.onclick = () => setTesting(!testing);
  function record(button, id) {
    stopRecording();
    recording = { button, id };
    button.setAttribute('aria-pressed', 'true');
    button.textContent = 'Press keys…';
    status.textContent = 'Press a shortcut, or Escape to cancel.';
  }
  function stopRecording() {
    if (!recording) return;
    const { button, id } = recording;
    recording = null;
    button.setAttribute('aria-pressed', 'false');
    button.textContent = display(keyFor(id)) || 'Set shortcut';
    status.textContent = '';
  }
  window.addEventListener('keydown', event => {
    if (!recording || !dialog.open) return;
    if (event.key === 'Tab') { stopRecording(); return; }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.key === 'Escape') { stopRecording(); return; }
    if (event.repeat || ['Shift','Control','Meta','Alt'].includes(event.key)) return;
    const value = chord(event);
    if (!value) { status.textContent = 'Choose a letter, number, function key or navigation key.'; return; }
    const { id } = recording;
    const occupied = keyIds.find(other => other !== id && keyFor(other) === value && contexts(id).some(where => contexts(other).includes(where)));
    if (occupied) {
      const [group, name] = occupied.split('.');
      status.textContent = display(value) + ' is assigned to ' + commands[group][name] + '. Choose another shortcut.';
      return;
    }
    save('keyboard', { [id]: value });
    stopRecording();
    renderRows();
    document.getElementById('shortcut-' + id)?.focus();
  }, true);
  function labeledButton(label, css) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = css;
    button.setAttribute('aria-label', label);
    return button;
  }
  function renderRows() {
    stopRecording();
    status.textContent = '';
    const isPen = device === 'pen';
    const entries = isPen ? Object.keys(penDefaults[scope]) : Object.keys(commands[scope]);
    rows.replaceChildren();
    let modified = false;
    let group = rows;
    for (const name of entries) {
      if (isPen && (name === 'squeeze' || name === 'primary')) {
        group = document.createElement('fieldset');
        const legend = document.createElement('legend');
        legend.textContent = name === 'squeeze' ? 'Barrel gestures' : 'Pens with side buttons';
        group.append(legend);
        rows.append(group);
      }
      const id = scope + '.' + name;
      const label = isPen ? penLabels[name] : commands[scope][name];
      const row = document.createElement('div');
      row.className = 'shortcut-row';
      const caption = document.createElement('label');
      caption.textContent = label;
      caption.htmlFor = 'shortcut-' + id;
      row.append(caption);
      if (isPen) {
        const select = document.createElement('select');
        select.id = caption.htmlFor;
        select.add(new Option('No action', ''));
        for (const [action, title] of Object.entries(commands[scope])) if (action !== 'bold') select.add(new Option(title, action));
        select.value = penFor(scope, name);
        modified ||= select.value !== penDefaults[scope][name];
        select.onchange = () => { save('pen', { [id]: select.value }); renderRows(); document.getElementById(select.id).focus(); };
        row.append(select);
      } else {
        const value = keyFor(id);
        modified ||= value !== (keyDefaults[id] || '');
        const button = labeledButton('Set shortcut for ' + label, 'shortcut-record');
        button.id = caption.htmlFor;
        button.textContent = display(value) || 'Set shortcut';
        button.setAttribute('aria-pressed', 'false');
        button.onclick = () => record(button, id);
        button.onblur = stopRecording;
        const clear = labeledButton('Clear shortcut for ' + label, 'shortcut-clear');
        clear.textContent = '×';
        clear.disabled = !value;
        clear.onclick = () => { save('keyboard', { [id]: '' }); renderRows(); document.getElementById(button.id).focus(); };
        row.append(button, clear);
      }
      group.append(row);
    }
    find('#shortcut-restore').disabled = !modified;
  }
  function showDevice(next) {
    setTesting(false);
    device = next;
    tester.hidden = !penPortAvailable || device !== 'pen';
    const choices = device === 'pen' ? penDefaults : commands;
    if (!Object.hasOwn(choices, scope)) scope = 'canvas';
    for (const button of dialog.querySelectorAll('[data-shortcut-device]')) button.setAttribute('aria-pressed', String(button.dataset.shortcutDevice === device));
    context.replaceChildren(...Object.keys(choices).map(id => new Option(scopeNames[id], id)));
    context.value = scope;
    renderRows();
  }
  for (const button of dialog.querySelectorAll('[data-settings-section]')) button.onclick = () => {
    setTesting(false);
    stopRecording();
    for (const option of dialog.querySelectorAll('[data-settings-section]')) {
      const selected = button === option;
      option.setAttribute('aria-pressed', String(selected));
      document.getElementById(option.getAttribute('aria-controls')).hidden = !selected;
    }
    find('#appearance-title').textContent = button.getAttribute('aria-label');
    if (button.dataset.settingsSection === 'shortcuts') showDevice(device);
  };
  for (const button of dialog.querySelectorAll('[data-shortcut-device]')) button.onclick = () => showDevice(button.dataset.shortcutDevice);
  context.onchange = () => { scope = context.value; renderRows(); };
  find('#shortcut-restore').onclick = () => {
    const entries = device === 'pen' ? penDefaults[scope] : commands[scope];
    save(device, Object.fromEntries(Object.keys(entries).map(id => [scope + '.' + id, null])));
    renderRows();
    status.textContent = 'Default shortcuts restored for ' + scopeNames[scope] + '.';
  };
  dialog.addEventListener('close', () => { stopRecording(); setTesting(false); });
  window.addEventListener('storage', event => {
    if (event.key !== storageKey && event.key !== null) return;
    preferences = read();
    updateHints();
    if (!find('#shortcut-options').hidden) renderRows();
  });
  window.lectureShortcuts = { matches, typing, penFor, testActive,
    enablePenTest() {
      penPortAvailable = true;
      tester.hidden = device !== 'pen';
    },
    receivePenTest(message) {
      if (message.startsWith('penService:')) {
        if (!received) testResult.textContent = message === 'penService:ready'
          ? 'Xiaomi pen service ready. Waiting for a gesture…' : 'Xiaomi pen service unavailable. Listening for standard pen input…';
        return;
      }
      const label = message.startsWith('gesture:') ? penLabels[message.slice('gesture:'.length)] : commands.canvas[message];
      if (label) testResult.textContent = 'Received (' + ++received + '): ' + label;
    },
    editorKey(scope, event) {
      if (typing(event) || event.target?.closest?.('button') && event.code === 'Space') return;
      return Object.keys(commands[scope]).find(action => matches(scope + '.' + action, event));
    }
  };
})();
