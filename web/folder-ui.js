(() => {
  'use strict';
  function drag(page, move, showActions) {
    const holdMs = 360, scrollSlop = 9, edgeZone = 52;
    const dropMs = 220;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const results = page.querySelector('.lc-results'), workspace = page.querySelector('.lc-workspace');
    let source, target, gesture, timer, frame, ghost, settling, suppressClick;
    const cardFrom = node => node.closest?.('.lc-doc-open, .lc-album')?.closest('[data-item-kind]');
    function clear() {
      gesture?.menu?.close();
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      source?.classList.remove('lf-dragging');
      target?.classList.remove('lf-drop-target');
      ghost?.remove();
      source = target = gesture = ghost = null;
      frame = 0;
    }
    function highlight(node) {
      let next = node?.closest('[data-destination]');
      if (next === source) next = null;
      if (next === target) return;
      target?.classList.remove('lf-drop-target');
      target = next;
      target?.classList.add('lf-drop-target');
    }
    function reset() {
      clear();
      settling?.remove();
      settling = null;
    }
    async function finish() {
      if (!source || !target) { clear(); return; }
      const item = { kind: source.dataset.itemKind, id: source.dataset.itemId };
      const destination = target.dataset.destination;
      const chip = ghost;
      ghost = null;
      clear();
      settling = chip;
      try {
        if (!await move(item, destination || null) || settling !== chip || page.hidden) return;
        // Saving rebuilds the gallery, and the receiving card can move into a different row.
        const receiver = page.querySelector('[data-destination="' + CSS.escape(destination) + '"]');
        if (!receiver) return;
        receiver.classList.add('lf-received');
        const pulse = receiver.getAnimations().find(animation => animation.animationName === 'lf-receive');
        const endPulse = () => receiver.classList.remove('lf-received');
        if (pulse) pulse.finished.then(endPulse, endPulse);
        else endPulse();
        if (reducedMotion.matches) return;
        const rect = (receiver.querySelector('.lc-cover') || receiver).getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        const flight = chip.animate([
          { transform: chip.style.transform, opacity: 1 },
          { transform: 'translate3d(' + x + 'px,' + y + 'px,0) scale(.20)', opacity: 0 }
        ], { duration: dropMs, easing: 'cubic-bezier(.45,0,.7,1)', fill: 'forwards' });
        await flight.finished.catch(() => {});
      } finally {
        chip.remove();
        if (settling === chip) settling = null;
      }
    }
    function positionGhost(x, y) {
      ghost.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
    }
    function track() {
      frame = 0;
      if (!gesture?.active) return;
      const {x, y} = gesture;
      positionGhost(x, y);
      highlight(document.elementFromPoint(x, y));
      if (gesture.menu) return;
      const scroller = getComputedStyle(results).overflowY === 'visible' ? workspace : results;
      const rect = scroller.getBoundingClientRect();
      const dy = y < rect.top + edgeZone ? Math.max(-edgeZone,y - rect.top - edgeZone) : Math.min(edgeZone,Math.max(0, y - rect.bottom + edgeZone));
      if (dy) {
        const before = scroller.scrollTop;
        scroller.scrollBy(0, Math.sign(dy) * Math.ceil(Math.abs(dy) / 4));
        if (scroller.scrollTop !== before) frame = requestAnimationFrame(track);
      }
    }
    function lift() {
      if (!gesture?.card.isConnected || page.hidden) { clear(); return; }
      source = gesture.card;
      gesture.active = true;
      source.classList.add('lf-dragging');
      ghost = document.createElement('span');
      ghost.className = 'lf-drag-chip';
      ghost.setAttribute('aria-hidden', 'true');
      const icon = document.createElement('span');
      icon.className = 'lf-drag-icon';
      if (source.dataset.itemKind === 'folder') {
        const folderIcon = document.createElement('span');
        folderIcon.className = 'lc-folder-icon';
        icon.append(folderIcon);
      } else icon.append(window.lectureTheme.icon(source.dataset.itemKind, 'lf-drag-art'));
      const title = document.createElement('span');
      title.className = 'lf-drag-name';
      title.textContent = source.querySelector('.lc-info strong').textContent;
      ghost.append(icon, title);
      page.append(ghost);
      if (!gesture.mouse) {
        gesture.menu = showActions(source, gesture.x, gesture.y, () => {
          suppressClick = true;
          clear();
        });
      }
      track();
    }
    function start(node, id, x, y, mouse = false) {
      reset();
      suppressClick = false;
      const card = cardFrom(node);
      if (!card) return;
      gesture = { card, id, x, y, startX: x, startY: y, active: false, mouse };
      if (!mouse) timer = setTimeout(lift, holdMs);
    }
    function travel(x, y, event) {
      if (!gesture) return;
      gesture.x = x; gesture.y = y;
      const moved = Math.hypot(x - gesture.startX, y - gesture.startY) > scrollSlop;
      if (gesture.menu && moved) {
        gesture.menu.close();
        gesture.menu = null;
      }
      if (!gesture.active) {
        if (!moved) return;
        if (!gesture.mouse) { clear(); return; }
        lift();
        if (!source) return;
      }
      if (event.cancelable) event.preventDefault();
      if (!frame) frame = requestAnimationFrame(track);
    }
    function release(x, y, event) {
      if (!gesture) return;
      if (!gesture.active) { clear(); return; }
      if (event.cancelable) event.preventDefault();
      suppressClick = true;
      if (gesture.menu) {
        const menu = gesture.menu;
        gesture.menu = null;
        clear();
        menu.released();
        return;
      }
      positionGhost(x, y);
      highlight(document.elementFromPoint(x, y));
      finish();
    }
    // Let an immediate swipe scroll the gallery. A stationary hold takes ownership of the drag.
    page.addEventListener('touchstart', e => {
      if (e.touches.length !== 1) { clear(); return; }
      const t = e.changedTouches[0];
      start(e.target, t.identifier, t.clientX, t.clientY);
    }, { passive: true });
    page.addEventListener('touchmove', e => {
      const t = [...e.changedTouches].find(t => t.identifier === gesture?.id);
      if (t) travel(t.clientX, t.clientY, e);
    }, { passive: false });
    page.addEventListener('touchend', e => {
      const t = [...e.changedTouches].find(t => t.identifier === gesture?.id);
      if (t) release(t.clientX, t.clientY, e);
    }, { passive: false });
    page.addEventListener('touchcancel', clear);
    page.addEventListener('pointerover', e => { page.classList.toggle('lf-pen', e.pointerType === 'pen'); });
    page.addEventListener('pointerdown', e => {
      suppressClick = false;
      if (e.pointerType === 'touch' || e.button !== 0 || !e.isPrimary || !cardFrom(e.target)) return;
      start(e.target, e.pointerId, e.clientX, e.clientY, e.pointerType === 'mouse');
      e.target.closest('button').setPointerCapture(e.pointerId);
    });
    page.addEventListener('pointermove', e => {
      if (e.pointerType !== 'touch' && gesture?.id === e.pointerId) travel(e.clientX, e.clientY, e);
    });
    page.addEventListener('pointerup', e => {
      if (e.pointerType !== 'touch' && gesture?.id === e.pointerId) release(e.clientX, e.clientY, e);
    });
    function cancelled(e) { if (e.pointerType !== 'touch' && gesture?.id === e.pointerId) clear(); }
    page.addEventListener('pointercancel', cancelled);
    page.addEventListener('lostpointercapture', cancelled);
    page.addEventListener('contextmenu', e => {
      const card = e.target.closest?.('.lc-doc, .lf-card');
      if (!card) return;
      e.preventDefault();
      if (gesture && !gesture.mouse) return;
      reset();
      showActions(card, e.clientX, e.clientY);
    });
    page.addEventListener('click', e => {
      if (suppressClick && cardFrom(e.target)) { e.preventDefault(); e.stopImmediatePropagation(); suppressClick = false; }
    }, true);
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && gesture) { suppressClick = true; reset(); e.preventDefault(); }
    });
    window.addEventListener('blur', reset);
    return reset;
  }

  async function resizedImage(file) {
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      return await new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(Error()), 'image/webp', .88));
    } finally { URL.revokeObjectURL(url); }
  }

  function appearance(folder, apply) {
    const dialog = document.createElement('dialog');
    dialog.className = 'lui-dialog lf-appearance';
    dialog.setAttribute('aria-labelledby', 'lf-appearance-title');
    dialog.innerHTML = `<form class="lui-notebook-form">
      <h2 id="lf-appearance-title">Folder appearance</h2>
      <div class="lf-tabs"><button type="button" value="cover">Cover</button><button type="button" value="background">Background</button></div>
      <div class="lf-preview"></div><div class="lf-colors" role="group" aria-label="Colors"></div>
      <div class="lf-tools"><button type="button" class="lui-quiet lf-more-color">More colors…</button>
      <button type="button" class="lui-quiet lf-upload">Import from Gallery</button></div>
      <input hidden type="file" accept="image/*" aria-label="Choose folder image">
      <p class="lui-error" role="alert"></p>
      <div class="lui-dialog-actions"><button type="button" class="lui-quiet lf-cancel">Cancel</button>
      <button type="submit" class="lui-primary">Apply</button></div></form>`;
    document.querySelector('#lecture-app-ui').append(dialog);
    const find = sel => dialog.querySelector(sel);
    let field = 'cover', previewUrl, revision = 0, loading = false, writing = false;
    const changes = {};
    const current = () => Object.hasOwn(changes, field) ? changes[field] : folder[field];
    const preview = find('.lf-preview'), error = find('[role="alert"]');
    const more = find('.lf-more-color'), picker = find('input[type="file"]');
    function paint() {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      const value = current();
      previewUrl = value?.image ? URL.createObjectURL(value.image) : null;
      preview.style.backgroundImage = previewUrl ? 'url("' + previewUrl + '")' : '';
      preview.style.backgroundColor = value?.color || '';
      preview.textContent = !previewUrl && !value?.color ? 'Theme default' : '';
      for (const tab of dialog.querySelectorAll('.lf-tabs button')) tab.setAttribute('aria-pressed', String(field === tab.value));
      window.lectureUI.palette(find('.lf-colors'), value?.image ? null : value?.color || '', color => {
        changes[field] = color ? { color } : null;
        paint();
      });
      for (const control of dialog.querySelectorAll('.lf-tabs button, .lf-colors button, .lf-tools button, [type="submit"]')) {
        control.disabled = loading || writing;
      }
    }
    find('.lf-tabs').addEventListener('click', e => {
      if (e.target.value && !loading) { field = e.target.value; paint(); }
    });
    more.onclick = () => window.lectureUI.chooseColor(more, current()?.color || '#ffffff', color => { changes[field] = { color }; paint(); });
    find('.lf-upload').onclick = () => picker.click();
    picker.onchange = async () => {
      const file = picker.files[0];
      if (!file) return;
      const ticket = ++revision;
      const destination = field;
      loading = true;
      error.textContent = '';
      paint();
      try {
        const image = await resizedImage(file);
        if (ticket === revision && dialog.open) changes[destination] = { image };
      } catch { if (ticket === revision) error.textContent = 'Couldn’t read this image.'; }
      finally { if (ticket === revision && dialog.open) { loading = false; picker.value = ''; paint(); } }
    };
    find('.lf-cancel').onclick = () => dialog.close();
    find('form').onsubmit = async e => {
      e.preventDefault();
      if (loading || writing) return;
      writing = true; paint();
      try { await apply(changes); dialog.close(); }
      catch (err) { error.textContent = err.message; writing = false; paint(); }
    };
    dialog.addEventListener('close', () => { ++revision; if (previewUrl) URL.revokeObjectURL(previewUrl); dialog.remove(); }, { once: true });
    paint();
    window.lecturePanels.showDialog(dialog);
  }
  window.lectureFolderUI = { appearance, drag };
})();
