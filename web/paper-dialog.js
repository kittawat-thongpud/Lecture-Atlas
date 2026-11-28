(() => {
  'use strict';
  const boardConfigDialog = document.querySelector('.lui-board-config-dialog');
  const find = selector => boardConfigDialog.querySelector(selector);
  const { pagePresets, imageAnchors, validPageSize, fixedPaper, paperResolution, paintPaperColor, paintBackground, fitPaper } = window.lecturePaper;
  const { validHexColor, hexFromRgb } = window.lectureColors;
  let pageConfig;
  const pageProfile = find('#lui-page-profile');
  const pageOrientation = find('#lui-page-orientation');
  const pageWidthInput = find('#lui-page-width');
  const pageHeightInput = find('#lui-page-height');
  const lockPageRatio = find('#lui-lock-ratio');
  const paperPalette = find('.lui-paper-palette');
  const backgroundPicker = find('#lui-background-picker');
  const backgroundPlacement = find('#lui-background-placement');
  const tileScaleInput = find('#lui-tile-scale');
  const paperColors = window.lectureUI.colors;
  window.lectureUI.palette(paperPalette, '');
  find('.lui-anchor-grid').innerHTML = Object.entries(imageAnchors).map(([id, [label, , icon]]) =>
    `<button type="button" data-background-anchor="${id}" aria-label="${label}" aria-pressed="false"><span aria-hidden="true">${icon}</span></button>`).join('');

  function showBoardConfigView(view) {
    boardConfigDialog.dataset.view = view;
    for (const button of boardConfigDialog.querySelectorAll('[data-config-view]')) {
      button.setAttribute('aria-pressed', String(button.dataset.configView === view));
    }
    find('.lui-page-config-pane').hidden = view !== 'page';
    find('.lui-drawing-config-pane').hidden = view !== 'drawing';
    find('.lui-default-text-settings').hidden = view !== 'text';
    find('.lui-config-pane:not([hidden])').scrollTop = 0;
    if (view === 'page') renderPageConfiguration();
    pageConfig?.target.onView?.(view);
  }

  function openBoardConfiguration(target) {
    if (boardConfigDialog.open) return;
    closeBoardConfiguration();
    const { details, viewport: container, kindName, nameLimit } = target;
    find('#lui-board-config-title').textContent = kindName + ' configuration';
    find('label[for="lui-config-board-name"]').textContent = kindName + ' name';
    find('#lui-config-board-name').maxLength = nameLimit;
    find('.lui-configuration-tabs').hidden = !target.onView;
    const page = details.page;
    pageConfig = {
      paperColor: validHexColor(details.paperColor),
      background: details.background ? { ...details.background } : null,
      target, container, imports: new Set(), request: 0, lockedRatio: 0, applied: false
    };
    pageConfig.tags = [...(details.tags || [])];
    find('.lui-canvas-tags').replaceChildren(window.lectureMiniApps.tagEditor(pageConfig.tags, (tags) => {
      if (pageConfig) pageConfig.tags = tags;
    }));
    find('#lui-config-board-name').value = details.name;
    find('#lui-paper-style').value = details.paper;
    pageProfile.value = fixedPaper(page) && (page.profile === 'custom' || Object.hasOwn(pagePresets, page.profile)) ? page.profile : 'fit';
    const size = paperResolution(page, container.clientWidth, container.clientHeight);
    pageWidthInput.value = size.width;
    pageHeightInput.value = size.height;
    pageOrientation.value = fixedPaper(page) && page.width > page.height ? 'landscape' : 'portrait';
    lockPageRatio.checked = Boolean(fixedPaper(page) && page.locked);
    if (lockPageRatio.checked) pageConfig.lockedRatio = size.width / size.height;
    backgroundPicker.value = '';
    find('.lui-background-error').hidden = true;
    find('.lui-page-error').hidden = true;
    window.lecturePanels.showDialog(boardConfigDialog);
    showBoardConfigView('page');
  }

  function closeBoardConfiguration() {
    if (!pageConfig || boardConfigDialog.open) return;
    const { applied, target, imports, background } = pageConfig;
    for (const asset of imports) if (!applied || !target.keepImage || asset !== background?.asset) window.lectureUI.paperAssets.release(asset);
    pageConfig = null;
    target.closed?.(applied);
    target.trigger.focus({ preventScroll: true });
  }

  function readPageFields() {
    if (pageProfile.value === 'fit') return { profile: 'fit' };
    return {
      profile: pageProfile.value, width: pageWidthInput.valueAsNumber, height: pageHeightInput.valueAsNumber,
      locked: pageProfile.value === 'custom' && lockPageRatio.checked
    };
  }

  function ratioLabel(width, height) {
    let a = width, b = height;
    while (b) [a, b] = [b, a % b];
    if (width / a <= 32 && height / a <= 32) return `${width / a}:${height / a}`;
    return width >= height ? `${(width / height).toFixed(3)}:1` : `1:${(height / width).toFixed(3)}`;
  }

  function openPaperColorPicker(trigger) {
    const resolvedPaper = getComputedStyle(find('.lui-preview-paper')).backgroundColor;
    const themeColor = hexFromRgb(resolvedPaper.match(/\d+/g).slice(0, 3));
    const edit = pageConfig;
    window.lectureUI.chooseColor(trigger, edit.paperColor || themeColor, color => {
      if (edit === pageConfig) { edit.paperColor = color; renderPageConfiguration(); }
    }, 'Paper color');
  }

  function renderPageConfiguration() {
    if (!pageConfig) return;
    find('[data-action="apply-board-config"]').disabled = Boolean(pageConfig.loading);
    find('.lui-page-preview').setAttribute('aria-busy', String(Boolean(pageConfig.loading)));
    const page = readPageFields();
    const profile = page.profile;
    const custom = profile === 'custom';
    const sized = profile !== 'fit';
    const paper = paperResolution(page, pageConfig.container.clientWidth, pageConfig.container.clientHeight);
    find('.lui-page-orientation-field').hidden = !sized;
    find('.lui-page-size-fields').hidden = !sized;
    find('.lui-page-lock').hidden = !custom;
    pageWidthInput.readOnly = !custom;
    pageHeightInput.readOnly = !custom;
    const printerProfile = Object.hasOwn(pagePresets, profile) && profile !== 'screen';
    find('.lui-page-ratio').textContent = sized && !fixedPaper(page) ? '' : `Ratio ${ratioLabel(paper.width, paper.height)}${printerProfile ? ' · 300 ppi' : ''}`;
    const color = pageConfig.paperColor;
    for (const button of paperPalette.children) button.setAttribute('aria-pressed', String(button.dataset.paperColor === color));
    const currentColor = find('.lui-current-paper-color');
    currentColor.style.setProperty('--chip-color', color);
    currentColor.querySelector('output').textContent = paperColors.get(color) || color.toUpperCase();

    const background = pageConfig.background;
    const placement = background?.placement || 'cover';
    const anchor = imageAnchors[background?.anchor] ? background.anchor : 'center';
    const tileScale = background?.tileScale || 100;
    find('.lui-background-options').hidden = !background;
    find('[data-action="remove-background"]').hidden = !background;
    find('.lui-background-anchor').hidden = !background || placement === 'stretch';
    find('.lui-background-tile').hidden = !background || placement !== 'tile';
    backgroundPlacement.value = placement;
    tileScaleInput.value = tileScale;
    find('output[for="lui-tile-scale"]').textContent = `${tileScale}%`;
    find('.lui-anchor-label').textContent = placement === 'tile' ? 'Tile anchor' : 'Anchor';
    find('.lui-anchor-name').textContent = imageAnchors[anchor][0];
    for (const button of find('.lui-anchor-grid').children) button.setAttribute('aria-pressed', String(button.dataset.backgroundAnchor === anchor));

    const sample = find('.lui-preview-paper');
    const preview = sample.parentElement;
    const previewWidth = Math.max(1, preview.clientWidth - 20);
    const previewHeight = Math.max(1, preview.clientHeight - 20);
    const fitted = fitPaper(paper, previewWidth, previewHeight);
    sample.style.width = fitted.width + 'px';
    sample.style.height = fitted.height + 'px';
    sample.dataset.paper = find('#lui-paper-style').value;
    paintPaperColor(sample, color);
    paintBackground(find('.lui-preview-background'), background, paper,
      background && (window.lectureUI.paperAssets.data(background.asset) || pageConfig.target.image));
  }

  function setProfileResolution() {
    const size = pagePresets[pageProfile.value];
    if (!size) return;
    const [width, height] = pageOrientation.value === 'landscape' ? [...size].reverse() : size;
    pageWidthInput.value = width;
    pageHeightInput.value = height;
  }

  function editPaperSize(changed) {
    if (pageProfile.value !== 'custom' || !pageConfig) return;
    if (lockPageRatio.checked && pageConfig.lockedRatio) {
      if (changed === pageWidthInput && Number.isSafeInteger(changed.valueAsNumber) && changed.valueAsNumber > 0) {
        pageHeightInput.value = Math.max(1, Math.round(changed.valueAsNumber / pageConfig.lockedRatio));
      }
      if (changed === pageHeightInput && Number.isSafeInteger(changed.valueAsNumber) && changed.valueAsNumber > 0) {
        pageWidthInput.value = Math.max(1, Math.round(changed.valueAsNumber * pageConfig.lockedRatio));
      }
    }
    if (validPageSize(pageWidthInput.valueAsNumber, pageHeightInput.valueAsNumber)) {
      pageOrientation.value = pageWidthInput.valueAsNumber > pageHeightInput.valueAsNumber ? 'landscape' : 'portrait';
      find('.lui-page-error').hidden = true;
    }
    renderPageConfiguration();
  }

  async function importPageBackground() {
    const edit = pageConfig;
    const file = backgroundPicker.files?.[0];
    if (!edit || !file) return;
    const request = ++edit.request;
    const error = find('.lui-background-error');
    error.hidden = true;
    edit.loading = true;
    renderPageConfiguration();
    let imported;
    try { imported = await window.lectureUI.paperAssets.import(file); }
    catch {
      if (pageConfig === edit && request === edit.request) {
        edit.loading = false;
        renderPageConfiguration();
        error.textContent = 'This image could not be opened. Try PNG, JPEG or WebP.';
        error.hidden = false;
      }
      return;
    }
    if (pageConfig !== edit || request !== edit.request) {
      window.lectureUI.paperAssets.release(imported.asset);
      return;
    }
    edit.imports.add(imported.asset);
    edit.loading = false;
    edit.background = {
      ...imported, placement: edit.background?.placement || 'cover',
      anchor: edit.background?.anchor || 'center', tileScale: edit.background?.tileScale || 100
    };
    renderPageConfiguration();
  }

  async function applyBoardConfiguration() {
    if (!pageConfig || pageConfig.loading) return;
    const page = readPageFields();
    if (page.profile !== 'fit' && !validPageSize(page.width, page.height)) {
      showBoardConfigView('page');
      const error = find('.lui-page-error');
      error.textContent = 'Enter positive whole numbers for width and height.';
      error.hidden = false;
      pageWidthInput.focus();
      return;
    }
    const changes = {
      tags: pageConfig.tags,
      name: find('#lui-config-board-name').value.trim() || pageConfig.target.details.name,
      paper: find('#lui-paper-style').value,
      paperColor: pageConfig.paperColor,
      page,
      background: pageConfig.background
    };
    const edit = pageConfig;
    if (edit.target.storeImage && edit.imports.has(changes.background?.asset)) {
      edit.loading = true;
      renderPageConfiguration();
      try {
        await edit.target.storeImage(changes.background.asset, window.lectureUI.paperAssets.data(changes.background.asset));
      } catch {
        if (pageConfig === edit && boardConfigDialog.open) {
          edit.loading = false;
          renderPageConfiguration();
          const error = find('.lui-background-error');
          error.textContent = 'Could not save this background. Check device storage and try again.';
          error.hidden = false;
        }
        return;
      }
    }
    if (pageConfig !== edit || !boardConfigDialog.open) return;
    edit.target.apply(changes);
    edit.applied = true;
    boardConfigDialog.close();
  }
  boardConfigDialog.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || !pageConfig) return;
    const { action, paperColor, backgroundAnchor, configView } = button.dataset;
    if (configView) showBoardConfigView(configView);
    if (action === 'cancel-board-config') boardConfigDialog.close();
    if (action === 'apply-board-config') applyBoardConfiguration();
    if (paperColors.has(paperColor) && pageConfig) {
      pageConfig.paperColor = paperColor;
      renderPageConfiguration();
    }
    if (action === 'more-paper-colors' && pageConfig) openPaperColorPicker(button);
    if (action === 'import-background' && pageConfig) {
      backgroundPicker.value = '';
      backgroundPicker.click();
    }
    if (action === 'remove-background' && pageConfig) {
      pageConfig.request++;
      pageConfig.background = null;
      pageConfig.loading = false;
      find('.lui-background-error').hidden = true;
      renderPageConfiguration();
    }
    if (backgroundAnchor && pageConfig?.background && Object.hasOwn(imageAnchors, backgroundAnchor)) {
      pageConfig.background.anchor = backgroundAnchor;
      renderPageConfiguration();
    }
  });
  backgroundPicker.addEventListener('change', importPageBackground);
  boardConfigDialog.addEventListener('close', closeBoardConfiguration);
  pageProfile.addEventListener('change', () => {
    if (!pageConfig) return;
    if (pageProfile.value === 'screen') pageOrientation.value = 'landscape';
    if (pageProfile.value === 'fit') {
      pageWidthInput.value = Math.max(1, pageConfig.container.clientWidth);
      pageHeightInput.value = Math.max(1, pageConfig.container.clientHeight);
      pageOrientation.value = 'portrait';
    }
    setProfileResolution();
    if (pageProfile.value === 'custom') {
      pageOrientation.value = pageWidthInput.valueAsNumber > pageHeightInput.valueAsNumber ? 'landscape' : 'portrait';
      pageConfig.lockedRatio = pageWidthInput.valueAsNumber / pageHeightInput.valueAsNumber;
    }
    find('.lui-page-error').hidden = true;
    renderPageConfiguration();
  });
  pageOrientation.addEventListener('change', () => {
    if (!pageConfig) return;
    if (pageProfile.value === 'custom') {
      const width = pageWidthInput.valueAsNumber, height = pageHeightInput.valueAsNumber;
      if (validPageSize(width, height) && (pageOrientation.value === 'landscape' ? width < height : width > height)) {
        pageWidthInput.value = height;
        pageHeightInput.value = width;
        pageConfig.lockedRatio = height / width;
      }
    } else setProfileResolution();
    renderPageConfiguration();
  });
  pageWidthInput.addEventListener('input', () => editPaperSize(pageWidthInput));
  pageHeightInput.addEventListener('input', () => editPaperSize(pageHeightInput));
  lockPageRatio.addEventListener('change', () => {
    if (!pageConfig) return;
    const width = pageWidthInput.valueAsNumber, height = pageHeightInput.valueAsNumber;
    pageConfig.lockedRatio = validPageSize(width, height) ? width / height : 0;
  });
  find('#lui-paper-style').addEventListener('change', renderPageConfiguration);
  backgroundPlacement.addEventListener('change', () => {
    if (!pageConfig?.background) return;
    pageConfig.background.placement = backgroundPlacement.value;
    renderPageConfiguration();
  });
  tileScaleInput.addEventListener('input', () => {
    if (!pageConfig?.background) return;
    pageConfig.background.tileScale = Number(tileScaleInput.value);
    renderPageConfiguration();
  });

  window.lecturePaperDialog = { open: openBoardConfiguration, refresh: renderPageConfiguration };
})();
