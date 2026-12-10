(() => {
  'use strict';
  const key = 'lecture-atlas.device-settings.v1';
  const defaults = {
    Interaction: {
      holdMs: ['Hold to open a Board menu (ms)', 450, 180, 1500, 10],
      canvasHoldMs: ['Hold to open a Canvas menu (ms)', 500, 180, 1500, 10],
      dragPx: ['Canvas selection drag threshold', 7, 2, 24, 1],
      cardDragPx: ['Board card drag threshold', 4, 2, 24, 1],
      panelTapPx: ['Outside tap tolerance', 10, 3, 30, 1],
      wheelSensitivity: ['Trackpad zoom sensitivity', .008, .001, .025, .001],
      zoomMinPct: ['Minimum workspace zoom (%)', 1, 1, 25, 1],
      zoomMaxPct: ['Maximum workspace zoom (%)', 1600, 400, 2400, 50],
      paperZoomStepPct: ['Paper zoom step (%)', 5, 1, 25, 1],
      transformReadoutMs: ['Transform readout timeout (ms)', 750, 250, 2500, 50],
      brushReadoutMs: ['Brush size readout timeout (ms)', 1400, 250, 3000, 50]
    },
    Rendering: {
      canvasSaveMs: ['Canvas save interval (ms)', 900, 250, 3000, 50],
      saveSliceMs: ['Canvas save work budget per slice (ms)', 3, 1, 8, 1],
      previewDelayMs: ['Preview refresh delay (ms)', 180, 50, 1000, 10],
      htmlPreviewMs: ['HTML live preview delay (ms)', 220, 100, 1500, 10],
      documentThumbnailMs: ['Document thumbnail delay (ms)', 1500, 250, 4000, 50],
      previewSliceMs: ['Preview work budget per slice (ms)', 8, 2, 16, 1],
      viewportTile: ['Canvas redraw tile size', 96, 32, 192, 8],
      propertyHz: ['Live property updates per second', 30, 10, 60, 5],
      rasterMegapixels: ['Canvas raster budget (Mi pixels)', 6, 2, 12, 1]
    },
    Controls: {
      selectionBorder: ['Selection border thickness', 1.5, 1, 4, .5, '--selection-border'],
      activePageBorder: ['Active page border thickness', 2, 1, 4, .5, '--active-page-border'],
      controlBorder: ['Control border thickness', 1, .5, 3, .5, '--control-border'],
      selectionTarget: ['Selection handle touch target', 44, 32, 64, 2, '--selection-target'],
      snapPx: ['Alignment snap distance (0 disables)', 6, 0, 20, 1],
      shapeHandleGap: ['Shape size handle spacing', 18, 8, 36, 2],
      selectionHit: ['Selection hit tolerance', 7, 3, 20, 1]
    }
  };
  const registry = Object.assign({}, ...Object.values(defaults));
  function read() {
    try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; }
  }
  let values = read();
  function number(id) {
    const [, initial, min, max] = registry[id];
    const value = values[id];
    return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : initial;
  }
  function save(id, value) {
    if (id) values = { ...values, [id]:value };
    if (value === undefined && id) delete values[id];
    try { localStorage.setItem(key, JSON.stringify(values)); } catch {}
    paint();
  }
  const inputs = new Map(), choices = new Map();
  function paint() {
    for (const [id,{select,options,initial}] of choices) {
      select.value = options.some(([value]) => value === values[id]) ? values[id] : initial;
    }
    for (const [id,{change,reset}] of paperColors) {
      const color = values[id];
      change.textContent = color ? 'Custom' : 'Theme';
      change.style.setProperty('--device-paper-color',color || 'transparent');
      reset.disabled = !color;
    }
    for (const [id,rule] of Object.entries(registry)) {
      const setting = number(id);
      if (rule[5]) document.documentElement.style.setProperty(rule[5],setting + 'px');
      if (inputs.has(id)) inputs.get(id).value = setting;
    }
  }
  function field(parent, label, input) {
    const wrapper = document.createElement('label');
    wrapper.className = 'device-setting-row';
    wrapper.append(label,input);
    parent.append(wrapper);
  }
  function choice(group, id, label, options, initial) {
    const select = document.createElement('select');
    for (const [value,title] of options) select.add(new Option(title,value));
    select.value = options.some(([value]) => value === values[id]) ? values[id] : initial;
    choices.set(id,{select,options,initial});
    select.onchange = () => save(id,select.value);
    field(group,label,select);
    return fallback => values[id] ?? fallback ?? initial;
  }
  const panel = document.getElementById('device-options');
  const paperDefaults = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = 'New documents';
  paperDefaults.append(legend);
  const paperChoices = [['blank','Blank'],['grid','Grid'],['dots','Dots']];
  const canvasPaper = choice(paperDefaults,'canvasPaper','Canvas paper ruling',paperChoices,'blank');
  const boardPaper = choice(paperDefaults,'boardPaper','Board paper ruling',paperChoices,'dots');
  const profiles = [['fit','Fit workspace'],['a4','A4'],['a3','A3'],['a5','A5'],['letter','Letter'],['legal','Legal'],['screen','Screen']];
  const profile = choice(paperDefaults,'paperProfile','Paper profile',profiles,'fit');
  const paperColors = new Map();
  for (const kind of ['Canvas','Board']) {
    const id = kind.toLowerCase() + 'PaperColor';
    const controls = document.createElement('span');
    controls.className = 'device-color-controls';
    const change = document.createElement('button');
    change.type = 'button';
    change.className = 'lui-quiet';
    change.setAttribute('aria-label',kind + ' default paper color');
    change.onclick = () => window.lectureUI.chooseColor(change,values[id] ?? '#ffffff',color => save(id,color),kind + ' paper color');
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'lui-quiet';
    reset.textContent = 'Reset';
    reset.setAttribute('aria-label','Reset ' + kind + ' paper color');
    reset.onclick = () => save(id,undefined);
    controls.append(change,reset);
    const row = document.createElement('div');
    row.className = 'device-setting-row';
    row.append(kind + ' paper color',controls);
    paperDefaults.append(row);
    paperColors.set(id,{change,reset});
  }
  panel.append(paperDefaults);
  for (const [name,fields] of Object.entries(defaults)) {
    const group = document.createElement('fieldset');
    const heading = document.createElement('legend');
    heading.textContent = name;
    group.append(heading);
    for (const [id,[label,,min,max,step]] of Object.entries(fields)) {
      const input = document.createElement('input');
      input.type = 'number';
      Object.assign(input,{min,max,step});
      input.onchange = () => {
        if (input.value && input.validity.valid) save(id,input.valueAsNumber);
        else input.value = number(id);
      };
      inputs.set(id,input);
      field(group,label,input);
    }
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'lui-quiet';
    reset.textContent = 'Reset ' + name.toLowerCase();
    reset.onclick = () => {
      for (const id of Object.keys(fields)) delete values[id];
      save(undefined,undefined);
    };
    group.append(reset);
    panel.append(group);
  }
  paint();
  window.addEventListener('storage',event => { if (event.key === key) { values = read(); paint(); } });
  window.lectureDeviceSettings = {
    number, save,
    habit(id,fallback) { return values[id] ?? fallback; },
    paper(kind) {
      const id = profile();
      const size = window.lecturePaper?.pagePresets[id];
      const color = values[kind + 'PaperColor'];
      return { paper:kind === 'board' ? boardPaper() : canvasPaper(),
        ...(/^#[0-9a-f]{6}$/i.test(color) && {paperColor:color}),
        page: size ? {profile:id,width:size[0],height:size[1]} : {profile:'fit'} };
    },
    addFont(options) { return choice(paperDefaults,'textFont','Default Canvas font',options,options[0][0]); }
  };
})();
