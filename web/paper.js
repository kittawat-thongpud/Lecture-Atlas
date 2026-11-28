(() => {
  'use strict';
  const pixelsAt300Ppi = (millimeters) => Math.round(millimeters * 300 / 25.4);
  const pagePresets = {
    a3: [297, 420].map(pixelsAt300Ppi), a4: [210, 297].map(pixelsAt300Ppi), a5: [148, 210].map(pixelsAt300Ppi),
    letter: [2550, 3300], legal: [2550, 4200], screen: [1080, 1920]
  };
  const imageAnchors = {
    'top-left': ['Top left', 'left top', '↖'], top: ['Top center', 'center top', '↑'], 'top-right': ['Top right', 'right top', '↗'],
    left: ['Middle left', 'left center', '←'], center: ['Center', 'center center', '·'], right: ['Middle right', 'right center', '→'],
    'bottom-left': ['Bottom left', 'left bottom', '↙'], bottom: ['Bottom center', 'center bottom', '↓'], 'bottom-right': ['Bottom right', 'right bottom', '↘']
  };
  function validPageSize(width, height) {
    return Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0;
  }

  function fixedPaper(page) {
    return page && page.profile !== 'fit' && validPageSize(page.width, page.height);
  }

  function paperResolution(page, width, height) {
    return fixedPaper(page) ? page : { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
  }


  function paintPaperColor(sheet, color) {
    const dark = color ? window.lectureColors.isDarkColor(color) : document.documentElement.dataset.scheme === 'dark';
    sheet.style.setProperty('--sheet-color', color);
    sheet.style.setProperty('--sheet-ruling', color ? (dark ? '#ffffff26' : '#16102c26') : '');
    return dark;
  }

  function paintBackground(layer, background, paper, data) {
    const placement = background?.placement || 'cover';
    const key = data ? [background.asset, placement, background.anchor, background.tileScale, paper.width, paper.height].join('/') : '';
    if (layer.dataset.layout === key) return;
    layer.dataset.layout = key;
    layer.style.backgroundImage = data ? `url("${data}")` : 'none';
    if (!data) return;
    const anchored = imageAnchors[background.anchor] || imageAnchors.center;
    layer.style.backgroundPosition = placement === 'stretch' ? 'center center' : anchored[1];
    layer.style.backgroundRepeat = placement === 'tile' ? 'repeat' : 'no-repeat';
    if (placement === 'actual' || placement === 'tile') {
      const scale = placement === 'tile' ? (background.tileScale || 100) / 100 : 1;
      layer.style.backgroundSize = `${100 * background.width * scale / paper.width}% ${100 * background.height * scale / paper.height}%`;
    } else layer.style.backgroundSize = placement === 'stretch' ? '100% 100%' : placement === 'fit' ? 'contain' : 'cover';
  }


  function fitPaper(page, availableWidth, availableHeight) {
    const factor = Math.min(Math.max(1, availableWidth) / page.width, Math.max(1, availableHeight) / page.height);
    return { width: page.width * factor, height: page.height * factor };
  }
  function sheetSize(page, fallback) {
    return fixedPaper(page) ? { width: page.width, height: page.height } : fallback;
  }
  window.lecturePaper = { pagePresets, imageAnchors, validPageSize, fixedPaper, paperResolution, paintPaperColor, paintBackground, fitPaper, sheetSize };
})();
