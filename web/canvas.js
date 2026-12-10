(() => {
  // $Q reference implementation from the University of Washington. Demo templates and the UI API are omitted.
  // The lookup table indexes are bounded to account for rounding near the edge.
  const qDollar = (() => {
    /*!
     * The $Q Super-Quick Recognizer (JavaScript version)
     *
     * Javascript version:
     *
     *  Nathan Magrofuoco
     *  Universite Catholique de Louvain
     *  Louvain-la-Neuve, Belgium
     *  nathan.magrofuoco@uclouvain.be
     *
     * Original $Q authors (C# version):
     *
     *  Radu-Daniel Vatavu, Ph.D.
     *  University Stefan cel Mare of Suceava
     *  Suceava 720229, Romania
     *  radu.vatavu@usm.ro
     *
     *  Lisa Anthony, Ph.D.
     *  Department of CISE
     *  University of Florida
     *  Gainesville, FL, USA 32611
     *  lanthony@cise.ufl.edu
     *
     *  Jacob O. Wobbrock, Ph.D.
     *  The Information School | DUB Group
     *  University of Washington
     *  Seattle, WA, USA 98195-2840
     *  wobbrock@uw.edu
     *
     * The academic publication for the $Q recognizer, and what should be
     * used to cite it, is:
     *
     *    Vatavu, R.-D., Anthony, L. and Wobbrock, J.O. (2018). $Q: A super-quick,
     *    articulation-invariant stroke-gesture recognizer for low-resource devices.
     *    Proceedings of the ACM Conference on Human-Computer Interaction with Mobile
     *    Devices and Services (MobileHCI '18). Barcelona, Spain (September 3-6, 2018).
     *    New York: ACM Press. Article No. 23.
     *    https://dl.acm.org/citation.cfm?id=3229434.3229465
     *
     * This software is distributed under the "New BSD License" agreement:
     *
     * Copyright (c) 2018-2019, Nathan Magrofuoco, Jacob O. Wobbrock, Radu-Daniel Vatavu,
     * and Lisa Anthony. All rights reserved.
     *
     * Redistribution and use in source and binary forms, with or without
     * modification, are permitted provided that the following conditions are met:
     *    * Redistributions of source code must retain the above copyright
     *      notice, this list of conditions and the following disclaimer.
     *    * Redistributions in binary form must reproduce the above copyright
     *      notice, this list of conditions and the following disclaimer in the
     *      documentation and/or other materials provided with the distribution.
     *    * Neither the names of the University Stefan cel Mare of Suceava,
     *      University of Washington, nor University of Florida, nor the names of its
     *      contributors may be used to endorse or promote products derived from this
     *      software without specific prior written permission.
     *
     * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS
     * IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
     * THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
     * PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL Radu-Daniel Vatavu OR Lisa Anthony
     * OR Jacob O. Wobbrock BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
     * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT
     * OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
     * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT,
     * STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY
     * OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF
     * SUCH DAMAGE.
    **/
    function Point(x, y, id) // constructor
    {
    	this.X = x;
    	this.Y = y;
    	this.ID = id;  // stroke ID to which this point belongs (1,2,3,etc.)
    	this.IntX = 0; // for indexing into the LUT
    	this.IntY = 0; // for indexing into the LUT
    }
    //
    // PointCloud class
    //
    function PointCloud(name, points) // constructor
    {
    	this.Name = name;
    	this.Points = Resample(points, NumPoints);
    	this.Points = Scale(this.Points);
    	this.Points = TranslateTo(this.Points, Origin);
    	this.Points = MakeIntCoords(this.Points); // fills in (IntX, IntY) values
    	this.LUT = ComputeLUT(this.Points);
    }
    const NumPoints = 32;
    const Origin = new Point(0,0,0);
    const MaxIntCoord = 1024; // (IntX, IntY) range from [0, MaxIntCoord - 1]
    const LUTSize = 64; // default size of the lookup table is 64 x 64
    const LUTScaleFactor = MaxIntCoord / LUTSize; // used to scale from (IntX, IntY) to LUT
    function CloudMatch(candidate, template, minSoFar)
    {
    	var n = candidate.Points.length;
    	var step = Math.floor(Math.pow(n, 0.5));

    	var LB1 = ComputeLowerBound(candidate.Points, template.Points, step, template.LUT);
    	let LB2 = ComputeLowerBound(template.Points, candidate.Points, step, candidate.LUT);

    	for (var i = 0, j = 0; i < n; i += step, j++) {
    		if (LB1[j] < minSoFar)
    			minSoFar = Math.min(minSoFar, CloudDistance(candidate.Points, template.Points, i, minSoFar));
    		if (LB2[j] < minSoFar)
    			minSoFar = Math.min(minSoFar, CloudDistance(template.Points, candidate.Points, i, minSoFar));
    	}
    	return minSoFar;
    }
    function CloudDistance(pts1, pts2, start, minSoFar)
    {
    	var n = pts1.length;
    	var unmatched = new Array(); // indices for pts2 that are not matched
    	for (var j = 0; j < n; j++)
    		unmatched[j] = j;
    	var i = start;  // start matching with point 'start' from pts1
    	var weight = n; // weights decrease from n to 1
    	var sum = 0.0;  // sum distance between the two clouds
    	do
    	{
    		var u = -1;
    		var b = +Infinity;
    		for (var j = 0; j < unmatched.length; j++)
    		{
    			var d = SqrEuclideanDistance(pts1[i], pts2[unmatched[j]]);
    			if (d < b) {
    				b = d;
    				u = j;
    			}
    		}
    		unmatched.splice(u, 1); // remove item at index 'u'
    		sum += weight * b;
    		if (sum >= minSoFar)
    			return sum; // early abandoning
    		weight--;
    		i = (i + 1) % n;
    	} while (i != start);
    	return sum;
    }
    function ComputeLowerBound(pts1, pts2, step, LUT)
    {
    	var n = pts1.length;
    	var LB = new Array(Math.floor(n / step) + 1);
    	var SAT = new Array(n);
    	LB[0] = 0.0;
    	for (var i = 0; i < n; i++)
    	{
    		var x = Math.min(LUTSize - 1, Math.round(pts1[i].IntX / LUTScaleFactor));
    		var y = Math.min(LUTSize - 1, Math.round(pts1[i].IntY / LUTScaleFactor));
    		var index = LUT[x][y];
    		var d = SqrEuclideanDistance(pts1[i], pts2[index]);
    		SAT[i] = (i == 0) ? d : SAT[i - 1] + d;
    		LB[0] += (n - i) * d;
    	}
    	for (var i = step, j = 1; i < n; i += step, j++)
    		LB[j] = LB[0] + i * SAT[n-1] - n * SAT[i-1];
    	return LB;
    }
    function Resample(points, n)
    {
    	var I = PathLength(points) / (n - 1); // interval length
    	var D = 0.0;
    	var newpoints = new Array(points[0]);
    	for (var i = 1; i < points.length; i++)
    	{
    		if (points[i].ID == points[i-1].ID)
    		{
    			var d = EuclideanDistance(points[i-1], points[i]);
    			if ((D + d) >= I)
    			{
    				var qx = points[i-1].X + ((I - D) / d) * (points[i].X - points[i-1].X);
    				var qy = points[i-1].Y + ((I - D) / d) * (points[i].Y - points[i-1].Y);
    				var q = new Point(qx, qy, points[i].ID);
    				newpoints[newpoints.length] = q; // append new point 'q'
    				points.splice(i, 0, q); // insert 'q' at position i in points s.t. 'q' will be the next i
    				D = 0.0;
    			}
    			else D += d;
    		}
    	}
    	if (newpoints.length == n - 1) // sometimes we fall a rounding-error short of adding the last point, so add it if so
    		newpoints[newpoints.length] = new Point(points[points.length - 1].X, points[points.length - 1].Y, points[points.length - 1].ID);
    	return newpoints;
    }
    function Scale(points)
    {
    	var minX = +Infinity, maxX = -Infinity, minY = +Infinity, maxY = -Infinity;
    	for (var i = 0; i < points.length; i++) {
    		minX = Math.min(minX, points[i].X);
    		minY = Math.min(minY, points[i].Y);
    		maxX = Math.max(maxX, points[i].X);
    		maxY = Math.max(maxY, points[i].Y);
    	}
    	var size = Math.max(maxX - minX, maxY - minY);
    	var newpoints = new Array();
    	for (var i = 0; i < points.length; i++) {
    		var qx = (points[i].X - minX) / size;
    		var qy = (points[i].Y - minY) / size;
    		newpoints[newpoints.length] = new Point(qx, qy, points[i].ID);
    	}
    	return newpoints;
    }
    function TranslateTo(points, pt) // translates points' centroid to pt
    {
    	var c = Centroid(points);
    	var newpoints = new Array();
    	for (var i = 0; i < points.length; i++) {
    		var qx = points[i].X + pt.X - c.X;
    		var qy = points[i].Y + pt.Y - c.Y;
    		newpoints[newpoints.length] = new Point(qx, qy, points[i].ID);
    	}
    	return newpoints;
    }
    function Centroid(points)
    {
    	var x = 0.0, y = 0.0;
    	for (var i = 0; i < points.length; i++) {
    		x += points[i].X;
    		y += points[i].Y;
    	}
    	x /= points.length;
    	y /= points.length;
    	return new Point(x, y, 0);
    }
    function PathLength(points) // length traversed by a point path
    {
    	var d = 0.0;
    	for (var i = 1; i < points.length; i++) {
    		if (points[i].ID == points[i-1].ID)
    			d += EuclideanDistance(points[i-1], points[i]);
    	}
    	return d;
    }
    function MakeIntCoords(points)
    {
    	for (var i = 0; i < points.length; i++) {
    		points[i].IntX = Math.round((points[i].X + 1.0) / 2.0 * (MaxIntCoord - 1));
    		points[i].IntY = Math.round((points[i].Y + 1.0) / 2.0 * (MaxIntCoord - 1));
    	}
    	return points;
    }
    function ComputeLUT(points)
    {
    	var LUT = new Array();
    	for (var i = 0; i < LUTSize; i++)
    		LUT[i] = new Array();

    	for (var x = 0; x < LUTSize; x++)
    	{
    		for (var y = 0; y < LUTSize; y++)
    		{
    			var u = -1;
    			var b = +Infinity;
    			for (var i = 0; i < points.length; i++)
    			{
    				var row = Math.min(LUTSize - 1, Math.round(points[i].IntX / LUTScaleFactor));
    				var col = Math.min(LUTSize - 1, Math.round(points[i].IntY / LUTScaleFactor));
    				var d = ((row - x) * (row - x)) + ((col - y) * (col - y));
    				if (d < b) {
    					b = d;
    					u = i;
    				}
    			}
          		LUT[x][y] = u;
        	}
    	}
      	return LUT;
    }
    function SqrEuclideanDistance(pt1, pt2)
    {
    	var dx = pt2.X - pt1.X;
    	var dy = pt2.Y - pt1.Y;
    	return (dx * dx + dy * dy);
    }
    function EuclideanDistance(pt1, pt2)
    {
    	var s = SqrEuclideanDistance(pt1, pt2);
    	return Math.sqrt(s);
    }

    function prepare(paths) {
      const points = [];
      for (const [id, path] of paths.entries()) {
        const start = points.length;
        for (const { x, y } of path) {
          const previous = points.at(-1);
          if (previous?.ID === id && previous.X === x && previous.Y === y) continue;
          points.push(new Point(x, y, id));
        }
        // Keep taps and dots available to the equation recognizer's existing stroke matcher.
        if (points.length - start < 2) return null;
      }
      if (!points.length) return null;
      const cloud = new PointCloud('', points);
      return cloud.Points.length === NumPoints ? cloud : null;
    }

    function error(candidate, template) {
      const weight = NumPoints * (NumPoints + 1) / 2;
      return Math.sqrt(CloudMatch(candidate, template, Infinity) / weight);
    }

    return { prepare, error };
  })();

  const root = document.getElementById('lecture-app-ui');
  const { validHexColor, isDarkColor, hexFromRgb } = window.lectureColors;
  const find = (selector) => root.querySelector(selector);
  const show = (next) => window.lectureShowScreen(next);
  const dock = find('.lui-tool-dock');
  const toolProperties = find('.lui-tool-properties');
  const pageRows = find('.lui-page-rows');
  let pageDrag;
  const live = find('.lui-sr');
  const surface = find('.lui-surface');
  const pageStack = new CanvasPageStack(find('.lui-paper-stack'), paintStackSheet);
  const stackScratch = document.createElement('canvas').getContext('2d');
  const deletePageDialog = find('.lui-delete-page-dialog');
  const deletedPages = new WeakSet();
  let pendingPageRemoval;
  const drawingPage = surface.closest('.lui-board-page');
  const world = find('.lui-board-world');
  const textTagsLayer=find('.lui-text-tags');
  const emptyTaggedEntries=[];
  let lastTaggedEntries,lastTagSize;
  const pageBackground = find('.lui-page-background');
  const inkCursor = find('.lui-ink-cursor');
  const holdIndicator = find('.lui-recognition-hold');
  const holdMark = find('.lui-hold-mark');
  const holdLabel = find('.lui-hold-label');
  const contextMenu = find('.lui-context-menu');
  const scaleInput = find('#lui-transform-scale');
  const rotationInput = find('#lui-transform-angle');
  const { rotationDegrees } = window.lecturePages;

  const imageEditDialog = find('.lui-image-edit-dialog');
  const textFont = find('#lui-text-font');
  const textSize = find('#lui-text-size');
  const textColor = find('#lui-text-color');
  const defaultTextFontInput = find('#lui-default-text-font');
  const defaultTextSizeInput = find('#lui-default-text-size');
  const defaultTextColorInput = find('#lui-default-text-color');
  const defaultTextUsePen = find('#lui-default-text-use-pen');
  const defaultTextSettings = find('.lui-default-text-settings');
  const inlineTextBox = find('.lui-inline-text');
  const inlineTextInput = inlineTextBox.querySelector('[contenteditable]');
  const richText = window.lectureCanvasText;
  const inlineTextTools = find('.lui-inline-text-tools');
  const deleteTextButton = find('[data-action="delete-inline-text"]');
  const editTextButton = find('[data-action="edit-selected-text"]');
  const finishTextButton = find('[data-action="finish-inline-text"]');
  const inkSelectionTools = find('.lui-ink-selection-tools');
  const selectionPropertiesTrigger = find('.lui-properties-trigger');
  const hideTextProperties = inlineTextTools.querySelector('[data-action="toggle-selection-properties"]');
  const inkPropertyInputs = {
    color: find('#lui-edit-ink-color'), width: find('#lui-edit-ink-width'), opacity: find('#lui-edit-ink-opacity')
  };
  const boardChrome = find('.lui-board-chrome');
  const zoomControls = find('.lui-zoom');
  const isInlineTextControl = (target) => inlineTextBox.contains(target) || inlineTextTools.contains(target);
  find('.lui-default-text-options').append(inlineTextTools.querySelector('.lui-text-options').cloneNode(true));
  const textFonts = {
    system: ['System', '"Segoe UI", Roboto, Tahoma, sans-serif'],
    arial: ['Arial', 'Arial, Roboto, sans-serif'],
    georgia: ['Georgia', 'Georgia, "Noto Serif", serif'],
    times: ['Times New Roman', '"Times New Roman", "Noto Serif", serif'],
    mono: ['Monospace', 'Consolas, "Roboto Mono", monospace'],
    thai: ['Thai sans', '"Leelawadee UI", "Noto Sans Thai", Tahoma, sans-serif']
  };
  const systemFont = window.lectureDeviceSettings.addFont(Object.entries(textFonts).map(([id,[label]]) => [id,label]));
  const textAlignmentOffsets = { left: 0, center: .5, right: 1 };
  const normalizeTextAlignment = (alignment) => Object.hasOwn(textAlignmentOffsets, alignment) ? alignment : 'left';
  const normalizeTextFont = (font) => Object.hasOwn(textFonts, font) ? font : 'system';
  for (const select of [textFont, defaultTextFontInput]) {
    for (const [id, [name, family]] of Object.entries(textFonts)) {
      const option = new Option(name, id);
      option.style.fontFamily = family;
      select.add(option);
    }
  }
  const pdfPicker = find('.lui-pdf-picker');
  const pdfDialog = find('.lui-pdf-dialog');
  const pdfPageInput = find('#lui-pdf-page');
  const pdfEndInput = find('#lui-pdf-end');
  const pdfModeButtons = [...find('.lui-pdf-modes').querySelectorAll('button')];
  const pdfPreview = find('.lui-pdf-preview');
  const pdfStatus = find('.lui-pdf-status');
  const pdfError = find('.lui-pdf-error');
  const pdfInsert = find('[data-action="confirm-pdf"]');
  const equationDialog = find('.lui-equation-dialog');
  const equationInput = find('#lui-equation-text');
  const rulerElement = find('.lui-ruler-overlay');
  const rulerDegrees = find('.lui-ruler-degrees');
  const inkCanvas = find('.lui-ink');
  const ink = inkCanvas.getContext('2d');
  const highlightCanvas = find('.lui-highlight-ink');
  const highlightInk = highlightCanvas.getContext('2d');
  const liveCanvas = find('.lui-live-ink');
  const wetInk = liveCanvas.getContext('2d');
  const eraseProbe = document.createElement('canvas');
  const probeInk = eraseProbe.getContext('2d', { willReadFrequently: true });
  const pageList = find('#lui-page-list');
  const pagePicker = find('.lui-page-picker');
  const boardMenu = find('#lui-board-menu');
  const insertMenu = find('#lui-insert-menu');
  const boardMenuButton = find('[data-action="board-menu"]');
  const insertMenuButton = find('[data-action="insert-menu"]');
  const boardNameButton = find('[data-action="rename-board"]');
  const renameDialog = find('.lui-rename-dialog');
  const renameInput = find('#lui-rename-board-name');
  const renameSubmit = find('[data-action="confirm-rename"]');
  const boardConfigDialog = find('.lui-board-config-dialog');
  const colorDialog = find('.lui-color-dialog');
  const colorSpectrum = find('.lui-color-spectrum');
  const colorHue = find('#lui-color-hue');
  const colorSaturation = find('#lui-color-saturation');
  const colorBrightness = find('#lui-color-brightness');
  const colorHex = find('#lui-color-hex');
  const colorError = find('#lui-color-invalid');
  const useColor = find('[data-action="use-color"]');
  const penOnlyInput = find('#lui-pen-only');
  const penOnlyHelp = find('#lui-pen-only-help');
  const platform = navigator.userAgentData?.platform || navigator.userAgent;
  // Dense gallery pencil textures stall the Windows compositor. On Android,
  // a second raster worker competes with the active viewport during a cold open.
  const windowsInkRendering = /Windows/i.test(platform);
  const android = /\bAndroid\b/i.test(platform) || /\bAndroid\b/i.test(navigator.userAgent);
  // Chrome can report Linux on Android tablets in desktop-site mode.
  const tabletDesktopMode = /\bLinux\b/i.test(platform) && navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches;
  const tabletPenMode = android || tabletDesktopMode;
  const recognitionInput = find('#lui-shape-recognition');
  const holdTimeInput = find('#lui-hold-time');
  const palette = {
    Graphite: ['#292531', '#eeeaf6'],
    Purple: ['#6842bf', '#c8b5ff'],
    Blue: ['#2359bb', '#91b4ff'],
    Red: ['#bf3e54', '#ff90a0'],
    Amber: ['#d79910', '#ffc84f']
  };
  const inkSlots = Object.keys(palette);
  const selectedInkSlots = { pen: 0, pencil: 0, fountain: 2, brush: 1, marker: 4 };
  const settings = {
    pen: { label: 'Pen', width: 6, min: 1, max: 24, opacity: 100 },
    pencil: { label: 'Pencil', width: 3, min: 1, max: 16, opacity: 78, grade: 'HB' },
    fountain: { label: 'Fountain pen', width: 8, min: 2, max: 26, opacity: 100, angle: 45, response: 'balanced' },
    brush: { label: 'Brush', width: 18, min: .1, step: .1, max: 56, opacity: 100, response: 'balanced', taper: true },
    marker: { label: 'Highlighter', width: 24, min: 4, max: 48, opacity: 32, angle: 78 },
    erase: { label: 'Eraser', width: 24, min: 6, max: 64, opacity: 100, color: 'Graphite', mode: 'point' },
    lasso: { label: 'Select', width: 2, opacity: 100, color: 'Purple' },
    ruler: { label: 'Ruler' }
  };
  const eraserModes = {
    point: ['Point', 'Erase ink inside the circle.'],
    whole: ['Stroke', 'Erase the entire ink stroke you touch.'],
    segment: ['Segment', 'Erase ink from the point you touch to its nearest intersections or ends.']
  };
  const erasableInk = (stroke) => !stroke.object && stroke.tool !== 'erase' && stroke.tool !== 'lasso';
  const toolGroups = [
    ['Writing', ['pen', 'pencil', 'fountain', 'brush', 'marker', 'erase']],
    ['Selection and geometry', ['lasso', 'ruler']]
  ];
  dock.innerHTML = toolGroups.map(([group, items]) => `
    <div class="lui-dock-group" role="group" aria-label="${group}">
      ${items.map((id) => {
        const label = settings[id].label;
        const tooltip = id === 'lasso' ? 'Select · Drag to select or move' : id === 'ruler' ? 'Ruler · Tap again to hide' : label;
        return `<button type="button" class="lui-icon-button lui-tool-button" data-tool="${id}" aria-pressed="false" aria-label="${label}" data-tooltip="${tooltip}">
          <span data-art="${id}" aria-hidden="true"></span>
        </button>`;
      }).join('')}
    </div>`).join('') + `
    <div class="lui-dock-group lui-ink-palette" role="group" aria-label="Ink colors">
      ${inkSlots.map((_, index) => `<button type="button" class="lui-ink-well" data-ink-slot="${index}" aria-pressed="false" aria-controls="lui-color-picker">
        <span class="lui-ink-well-fill" aria-hidden="true"><span class="lui-icon" data-glyph="✓"><i data-lucide="check"></i></span></span>
      </button>`).join('')}
    </div>`;
  const tools = Array.from(dock.querySelectorAll('[data-tool]'));
  for (const button of tools) {
    if (!settings[button.dataset.tool].max) continue;
    button.setAttribute('aria-controls', toolProperties.id);
    button.setAttribute('aria-expanded', 'false');
  }
  const inkWells = Array.from(dock.querySelectorAll('[data-ink-slot]'));
  const undoButton = find('[data-action="undo-ink"]');
  const redoButton = find('[data-action="redo-ink"]');
  const boardInk = new Map();
  const savedBoardInk = new Map();
  const encodedInk = new WeakMap();
  const boardEdits = new Map();
  const boardRedo = new Map();
  const boardImages = new Map();
  const motion = window.lectureMotion;
  const animatedAssets = new Set();
  const makeNotebook = (id, name) => ({ id, name, groups: [{ boards: [1] }], selected: 1 });
  let notebooks = [];
  let current = makeNotebook('draft-0', 'Untitled canvas');
  let deck = new CanvasPages(current, current.selected);
  let draftNumber = 0;
  let screen;
  let boardOrigin = 'library';
  let tool = 'pen';
  let lastBrush = 'pen', previousBrush = 'pencil';
  let openPanel = null;
  let activeStroke = null;
  const strokeEndTimes = new WeakMap();
  let selectedStrokes = [];
  let selectionPropertiesOpen = false;
  let numberDrag = null;
  let canvasPropertyEdit = null;
  const canvasPropertyInputs = new Map([[textSize, 'fontSize'], [textColor, 'color'],
    ...Object.entries(inkPropertyInputs).map(([property, input]) => [input, property])]);
  let canvasSize = { width: 0, height: 0 };
  let rulerDrag = null;
  const defaultRuler = { x: .5, y: .47, angle: 0, visible: false, length: null };
  let ruler = { ...defaultRuler };
  let lastInkPointer = null;
  let libraryWrite = Promise.resolve();
  let libraryEdited = false;
  let restoreRevision = 0;
  let statusTimer;
  let holdResultTimer;
  let contextAnchor;
  let boardClipboard = [], clipboardSize;
  let equationEdit;
  let imageEdit;
  let inlineTextEdit;
  let defaultTextFormat = textFormatOf();
  let pdfInsertion;
  let pdfImport = null;
  let nextImageId = 0;
  let selectionTransform = null;
  let lastCanvasInput = 'mouse';
  let defaultFormatDraft;
  let colorDraft = null;
  let colorPickerTarget = null;
  let darkPaper = document.documentElement.dataset.scheme === 'dark';
  let penDetected = false, pointerPenSeen = false;
  let penOnlyPreference = true;
  const deviceSettings = window.lectureDeviceSettings;
  const ink2TexPreview = root.hasAttribute('data-ink2tex-preview');

  const inkKey = () => deck.key();
  const history = () => boardInk.get(inkKey()) || [];
  const isDraft = () => current.id.startsWith('draft-');
  const penOnlyActive = () => penDetected && penOnlyPreference;
  const paletteColor = (color, dark = darkPaper) => Object.hasOwn(palette, color) ? palette[color][dark ? 1 : 0] : color;
  const inkTargetTool = () => tool === 'ruler' ? 'pen' : tool;
  const inkColorFor = (id) => inkSlots[selectedInkSlots[id]] ?? settings[id].color;

  function renderInkPalette() {
    const selected = selectedInkSlots[inkTargetTool()];
    inkWells.forEach((button, index) => {
      const color = inkSlots[index];
      const hex = paletteColor(color);
      const active = index === selected;
      const label = `Color ${index + 1} · ${color.startsWith('#') ? color.toUpperCase() : color}`;
      button.disabled = selected === undefined;
      button.style.setProperty('--swatch', hex);
      button.style.setProperty('--well-check', isDarkColor(hex) ? '#ffffff' : '#252335');
      button.setAttribute('aria-pressed', String(active));
      if (active) button.setAttribute('aria-haspopup', 'dialog');
      else button.removeAttribute('aria-haspopup');
      button.setAttribute('aria-label', active ? `${label}, press again to edit` : label);
      button.dataset.tooltip = active ? `${label} · Press again to edit` : label;
    });
  }
  const pixels = ({ x, y }) => ({ x: x * canvasSize.width, y: y * canvasSize.height });
  const normalized = ({ x, y }) => ({ x: x / canvasSize.width, y: y / canvasSize.height, pressure: .5 });
  const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const shapeNames = {
    line: 'Line', arrow: 'Arrow', doubleArrow: 'Double arrow', triangle: 'Triangle',
    square: 'Square', rectangle: 'Rectangle', diamond: 'Diamond', parallelogram: 'Parallelogram',
    trapezoid: 'Trapezoid', quadrilateral: 'Quadrilateral', circle: 'Circle', oval: 'Oval',
    semicircle: 'Semicircle', pentagon: 'Pentagon', hexagon: 'Hexagon',
    heptagon: 'Heptagon', octagon: 'Octagon', star: 'Star'
  };
  const polygonNames = ['pentagon', 'hexagon', 'heptagon', 'octagon'];
  const smoothShapes = new Set(['line','arrow','doubleArrow','circle','oval','semicircle']);
  const similarityKey = 'lecture.shape-similarity.v1';
  let similaritySettings = {};
  try { similaritySettings = JSON.parse(localStorage.getItem(similarityKey)) || {}; } catch {}
  const similarityDefault = kind => smoothShapes.has(kind) ? 90 : 88;
  const similarity = kind => {
    const value=similaritySettings[kind];
    return Number.isInteger(value) && value>=65 && value<=100 ? value : similarityDefault(kind);
  };
  const similarityTolerance = kind => (100-similarity(kind))/(100-similarityDefault(kind));
  const recognitionList = find('#recognition-options');
  for (const [kind,label] of Object.entries(shapeNames)) {
    const row = document.createElement('div');
    row.className = 'lui-similarity-row';
    const id = 'similarity-' + kind;
    row.innerHTML = '<label for="'+id+'">'+label+'</label><input id="'+id+'" type="range" min="65" max="100" step="1" aria-label="'+label+' minimum similarity"><output for="'+id+'"></output><button type="button" class="lui-quiet" aria-label="Reset '+label+'">Reset</button>';
    const slider = row.querySelector('input');
    const update = () => {
      slider.value = similarity(kind);
      row.querySelector('output').textContent = slider.value + '%';
    };
    const save = () => {
      try { localStorage.setItem(similarityKey,JSON.stringify(similaritySettings)); } catch {}
    };
    slider.oninput = () => { similaritySettings[kind] = slider.valueAsNumber; update(); };
    slider.onchange = save;
    row.querySelector('button').onclick = () => { delete similaritySettings[kind]; update(); save(); };
    update();
    recognitionList.append(row);
  }
  find('#lui-shape-system-settings').onclick=()=>{
    const dialog=find('#app-settings');
    dialog.querySelector('[data-settings-section="recognition"]').click();
    window.lecturePanels.showDialog(dialog);
    recognitionList.querySelector('input').focus();
  };
  const { fixedPaper, paperResolution, paintPaperColor, sheetSize } = window.lecturePaper;
  const painter = createInkPainter(() => document.createElement('canvas'), paletteColor);
  const {setInkStyle, projectInkPoint, drawProjectedSegment, pointBounds, inkNibPadding, paintSegments,
    brushTaper, pressureCurves, pencilGrades} = painter;

  function drawSegment(stroke, from, to) {
    setInkStyle(stroke, wetInk, darkPaper);
    drawProjectedSegment(stroke, projectInkPoint(from, canvasSize), projectInkPoint(to, canvasSize), wetInk);
  }
  function clearWetInk() {
    wetInk.clearRect(0, 0, canvasSize.width, canvasSize.height);
  }

  const layerFor = (stroke) => stroke.tool === 'marker' ? highlightInk : ink;
  function mergeWetInk(stroke, layer = layerFor(stroke), scratch = wetInk, size = canvasSize) {
    painter.composite(stroke, layer, scratch, size);
  }


  function distanceToSegment(point, start, end) {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const span = dx * dx + dy * dy;
    const projection = span ? Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / span)) : 0;
    return distance(point, { x: start.x + dx * projection, y: start.y + dy * projection });
  }

  function simplifyPath(points, tolerance) {
    if (points.length < 3) return points;
    let worst = 0;
    let split = 0;
    for (let i = 1; i < points.length - 1; i++) {
      const error = distanceToSegment(points[i], points[0], points.at(-1));
      if (error > worst) {
        worst = error;
        split = i;
      }
    }
    if (worst <= tolerance) return [points[0], points.at(-1)];
    return [...simplifyPath(points.slice(0, split + 1), tolerance).slice(0, -1), ...simplifyPath(points.slice(split), tolerance)];
  }

  function fitRectangle(corners, square) {
    const angle = Math.atan2(corners[1].y - corners[0].y, corners[1].x - corners[0].x);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const box = pointBounds(corners.map(({ x, y }) => ({ x: x * cos + y * sin, y: -x * sin + y * cos })));
    if (square) {
      const { x, y } = boxCenter(box);
      const half = (box.width + box.height) / 4;
      Object.assign(box, { left: x - half, right: x + half, top: y - half, bottom: y + half });
    }
    return [[box.left, box.top], [box.right, box.top], [box.right, box.bottom], [box.left, box.bottom]]
      .map(([x, y]) => ({ x: x * cos - y * sin, y: x * sin + y * cos }));
  }

  function sampleByLength(points, count) {
    const lengths = [0];
    for (let i = 1; i < points.length; i++) lengths.push(lengths.at(-1) + distance(points[i - 1], points[i]));
    const total = lengths.at(-1);
    let segment = 1;
    return Array.from({ length: count }, (_, i) => {
      if (i === count - 1 || !total) return points.at(-1);
      const at = total * i / (count - 1);
      while (lengths[segment] <= at) segment++;
      const from = points[segment - 1], to = points[segment];
      const t = (at - lengths[segment - 1]) / (lengths[segment] - lengths[segment - 1]);
      return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
    });
  }

  function hasStraightSides(samples, corners, tolerance, kind) {
    const close = samples.filter((point) => corners.some((corner, i) =>
      distanceToSegment(point, corner, corners[(i + 1) % corners.length]) <= tolerance));
    return close.length >= samples.length * similarity(kind) / 100;
  }

  function arrowOutline(start, end, back, forward) {
    return [...(back ? [back[0], start, back[1]] : []), start, end, forward[0], end, forward[1]];
  }

  function arrowHead(shaftEnd, dx, dy, length, segments) {
    const tipRoom = clamp(length * .13, 7, 29);
    const inward = (point) => (point.x - shaftEnd.x) * dx + (point.y - shaftEnd.y) * dy;
    const across = (point) => (point.y - shaftEnd.y) * dx - (point.x - shaftEnd.x) * dy;
    const wings = [];
    for (const { start, end } of segments) {
      const [near, far] = inward(start) < inward(end) ? [start, end] : [end, start];
      const depth = inward(far) - inward(near);
      const rise = across(far) - across(near);
      if (distance(near, shaftEnd) > tipRoom || Math.abs(across(near)) > clamp(length * .042, 4, 11)
        || depth < clamp(length * .029, 2.5, 6) || depth > length * .55
        || Math.abs(rise) < clamp(length * .027, 2.8, 6) || Math.abs(rise) > length * .46
        || Math.abs(rise / depth) < .21 || Math.abs(rise / depth) > 4.4) continue;
      wings.push({ near, far, depth, rise });
    }
    let pair = null;
    for (const upper of wings.filter(({ rise }) => rise < 0)) {
      for (const lower of wings.filter(({ rise }) => rise > 0)) {
        const gap = distance(upper.near, lower.near);
        const balance = Math.min(-upper.rise, lower.rise) / Math.max(-upper.rise, lower.rise);
        if (gap > clamp(length * .054, 5, 13) || balance < .25) continue;
        const score = gap + (distance(upper.near, shaftEnd) + distance(lower.near, shaftEnd)) * .35;
        if (!pair || score < pair.score) pair = { upper, lower, score };
      }
    }
    if (!pair) return null;
    const { upper, lower } = pair;
    const shift = (inward(upper.near) + inward(lower.near)) / 2;
    const tip = { x: shaftEnd.x + dx * shift, y: shaftEnd.y + dy * shift };
    const depth = (upper.depth + lower.depth) / 2;
    const breadth = (lower.rise - upper.rise) / 2;
    const ends = [-breadth, breadth].map((offset) => ({ x: tip.x + dx * depth - dy * offset, y: tip.y + dy * depth + dx * offset }));
    return { tip, ends, guides: [[upper.near, upper.far], [lower.near, lower.far], [upper.far, lower.far]] };
  }

  function recognizeArrow(paths) {
    const box = pointBounds(paths.flat());
    const span = Math.hypot(box.width, box.height);
    if (span < 30) return null;
    const tolerance = clamp(span * .018, 1.8, 4.4);
    const traceSegments = (slop) => paths.flatMap((path) => {
      const vertices = simplifyPath(path, slop);
      return vertices.slice(1).map((end, i) => ({ start: vertices[i], end, length: distance(vertices[i], end) }));
    }).sort((a, b) => b.length - a.length);
    const segments = traceSegments(tolerance).filter(({ length }) => length >= tolerance);
    if (segments.length < 3 || segments.length > 16) return null;
    // A slightly bent shaft can have more than one segment at the resolution used for the head.
    const shaft = segments[0].length >= span * .68 ? segments[0] : traceSegments(clamp(span * .043, 3.6, 9.5))[0];
    const { start, end, length } = shaft;
    if (length < span * .68) return null;
    const rest = segments.filter((segment) => segment !== shaft);
    const dx = (end.x - start.x) / length, dy = (end.y - start.y) / length;
    const back = arrowHead(start, dx, dy, length, rest);
    const front = arrowHead(end, -dx, -dy, length, rest);
    if (!back && !front) return null;
    const guides = [[back?.tip || start, front?.tip || end], ...(back?.guides || []), ...(front?.guides || [])];
    const kind=back && front ? 'doubleArrow' : 'arrow';
    const margin = clamp(length * .036, 3.3, 8);
    const fits = paths.every((path) => {
      const errors = sampleByLength(path, 40).map((point) =>
        Math.min(...guides.map(([a, b]) => distanceToSegment(point, a, b))));
      return errors.every(error => error <= margin * (1 + similarityTolerance(kind)))
        && errors.filter(error => error <= margin).length >= Math.ceil(errors.length * similarity(kind) / 100);
    });
    if (!fits) return null;
    if (front) return { kind: back ? 'doubleArrow' : 'arrow', points: arrowOutline(back?.tip || start, front.tip, back?.ends, front.ends) };
    return { kind: 'arrow', points: arrowOutline(end, back.tip, null, back.ends) };
  }

  function polygonCorners(points, span) {
    const first = points[0], last = points.at(-1);
    const seam = { x: (first.x + last.x) / 2, y: (first.y + last.y) / 2 };
    const tolerance = Math.max(2.8, span * .044);
    const corners = simplifyPath([seam, ...points.slice(1, -1), seam], tolerance).slice(0, -1);
    // Joining the endpoints can leave two vertices at one corner or one in the middle of a side.
    while (corners.length > 3) {
      const deviations = corners.map((point, i) =>
        distanceToSegment(point, corners[(i + corners.length - 1) % corners.length], corners[(i + 1) % corners.length]));
      const weakest = Math.min(...deviations);
      if (weakest >= tolerance) break;
      corners.splice(deviations.indexOf(weakest), 1);
    }
    return corners;
  }

  function triangleFromShortSide(corners, sides) {
    const shortest = sides.reduce((best, side, i) => side.length < sides[best].length ? i : best, 0);
    const cap = sides[shortest], base = sides[(shortest + 2) % 4];
    const first = sides[(shortest + 3) % 4], second = sides[(shortest + 1) % 4];
    if (cap.length > base.length * .28 || cap.length > Math.min(first.length, second.length) * .44) return null;
    const cross = first.y * second.x - first.x * second.y;
    if (Math.abs(cross) < .12) return null;
    const dx = cap.x * cap.length, dy = cap.y * cap.length;
    const distanceFromFirst = (dy * second.x - dx * second.y) / cross;
    const distanceFromSecond = (dx * first.y - dy * first.x) / cross;
    // Extend the two sides toward the tip instead of retaining a short, flattened apex.
    if (distanceFromFirst < 0 || distanceFromSecond < 0
      || distanceFromFirst > first.length * .42 || distanceFromSecond > second.length * .42) return null;
    const start = corners[shortest];
    const apex = { x: start.x + first.x * distanceFromFirst, y: start.y + first.y * distanceFromFirst };
    return { kind: 'triangle', points: [apex, corners[(shortest + 2) % 4], corners[(shortest + 3) % 4], apex] };
  }

  function recognizePolygon(points, samples, span) {
    const corners = polygonCorners(points, span);
    if (corners.length === 4) {
      const bevel = corners.findIndex((point, i) => {
        const previous = corners[(i + 3) % 4], next = corners[(i + 1) % 4];
        const ux = point.x - previous.x, uy = point.y - previous.y;
        const vx = next.x - point.x, vy = next.y - point.y;
        return Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)) < .44
          && distanceToSegment(point, previous, next) < span * .067;
      });
      if (bevel >= 0) corners.splice(bevel, 1);
    }
    const count = corners.length;
    if (count < 3 || (count > 8 && count !== 10)) return null;
    let diameter = { length: 0 };
    for (const start of corners) {
      for (const end of corners) {
        const length = distance(start, end);
        if (length > diameter.length) diameter = { start, end, length };
      }
    }
    if (!diameter.length) return null;
    const { start, end } = diameter;
    const across = corners.map(({ x, y }) => ((x - start.x) * (end.y - start.y) - (y - start.y) * (end.x - start.x)) / diameter.length);
    const thickness = Math.max(...across) - Math.min(...across);
    const sideTolerance = count <= 4 ? Math.max(1.6, Math.min(span * .052, thickness * .115)) : Math.max(1.6, span * .018);
    const accept = shape => hasStraightSides(samples,corners,sideTolerance,shape.kind) ? shape : null;
    const sides = corners.map((point, i) => {
      const next = corners[(i + 1) % count];
      const length = distance(point, next);
      return { x: (next.x - point.x) / length, y: (next.y - point.y) / length, length };
    });
    const turns = sides.map((side, i) => {
      const next = sides[(i + 1) % count];
      return Math.atan2(side.x * next.y - side.y * next.x, side.x * next.x + side.y * next.y);
    });
    if (turns.some((turn) => Math.abs(turn) < .27 || Math.abs(turn) > 2.98)) return null;
    if (count === 4 && turns.every((turn) => turn * turns[0] > 0)) {
      const triangle = triangleFromShortSide(corners, sides);
      if (triangle) return accept(triangle);
    }
    if (sides.some(({ length }) => length < span * .09)) return null;
    const outline = [...corners, corners[0]];
    if (count === 10) {
      const alternating = turns.every((turn, i) => turn * turns[(i + 1) % count] < 0);
      return alternating ? accept({ kind: 'star', points: outline }) : null;
    }
    if (!turns.every((turn) => turn * turns[0] > 0)) return null;
    if (count === 3) return accept({ kind: 'triangle', points: outline });
    if (count > 4) return accept({ kind: polygonNames[count - 5], points: outline });
    const lengths = sides.map(({ length }) => length);
    const sideRatio = Math.min(...lengths) / Math.max(...lengths);
    const parallel = (a, b) => Math.abs(a.x * b.y - a.y * b.x) < .23;
    const parallelPairs = Number(parallel(sides[0], sides[2])) + Number(parallel(sides[1], sides[3]));
    const rightAngles = turns.every((turn) => Math.abs(Math.cos(turn)) < .25);
    const pointUp = sides.every(({ x, y }) => Math.min(Math.abs(x), Math.abs(y)) > .42);
    if (sideRatio >= .79 && (pointUp || (!rightAngles && parallelPairs === 2))) return accept({ kind: 'diamond', points: outline });
    if (rightAngles) {
      const square = sideRatio >= .85;
      const fitted = fitRectangle(corners, square);
      return accept({ kind: square ? 'square' : 'rectangle', points: [...fitted, fitted[0]] });
    }
    const kind = ['quadrilateral', 'trapezoid', 'parallelogram'][parallelPairs];
    return accept({ kind, points: outline });
  }

  function semicircleOutline(center, radius, start, sweep = Math.PI) {
    const points = Array.from({ length: 33 }, (_, i) => {
      const angle = start + sweep * i / 32;
      return { x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) };
    });
    return [...points, points[0]];
  }

  function recognizeSemicircle(samples, span) {
    const anchors = samples.filter((_, i) => i % 2 === 0);
    let best = null;
    for (const [i, start] of anchors.entries()) {
      for (const end of anchors.slice(i + 1)) {
        const length = distance(start, end);
        if (length < span * .82 || (best && best.radius * 2 >= length)) continue;
        const center = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
        const radius = length / 2;
        const curve = samples.filter((point) => distanceToSegment(point, start, end) >= Math.max(2.3, radius * .075));
        if (curve.length < samples.length * .47 || curve.length > samples.length * .69) continue;
        const cross = (point) => (end.x - start.x) * (point.y - start.y) - (end.y - start.y) * (point.x - start.x);
        const direction = Math.sign(cross(curve[Math.floor(curve.length / 2)]));
        if (!direction || curve.some((point) => cross(point) * direction < 0 || Math.abs(distance(center, point) / radius - 1) > .17 * similarityTolerance('semicircle'))) continue;
        best = { center, radius, start, direction };
      }
    }
    if (!best) return null;
    const { center, radius, start, direction } = best;
    return { kind: 'semicircle', points: semicircleOutline(center, radius, Math.atan2(start.y - center.y, start.x - center.x), -direction * Math.PI) };
  }

  function fitRoundedLoop(points, samples, chord) {
    const center = samples.reduce((sum, point) => ({ x: sum.x + point.x / samples.length, y: sum.y + point.y / samples.length }), { x: 0, y: 0 });
    let xx = 0, yy = 0, xy = 0;
    for (const point of samples) {
      const x = point.x - center.x, y = point.y - center.y;
      xx += x * x;
      yy += y * y;
      xy += x * y;
    }
    const tilt = Math.atan2(2 * xy, xx - yy) / 2;
    const cos = Math.cos(tilt), sin = Math.sin(tilt);
    const project = (point) => {
      const x = point.x - center.x, y = point.y - center.y;
      return { x: x * cos + y * sin, y: -x * sin + y * cos };
    };
    const box = pointBounds(points.map(project));
    const radiusX = box.width / 2, radiusY = box.height / 2;
    const major = Math.max(radiusX, radiusY), minor = Math.min(radiusX, radiusY);
    if (minor < 10 || minor / major < .29 || chord > clamp(major * .20, 3, 14)) return null;
    const x0 = (box.left + box.right) / 2, y0 = (box.top + box.bottom) / 2;
    const unit = samples.map(project).map(({ x, y }) => ({ x: (x - x0) / radiusX, y: (y - y0) / radiusY }));
    if (distance(unit[0], unit.at(-1)) > .23) return null;

    const errors = unit.map(({ x, y }) => Math.abs(1 - Math.hypot(x, y))).sort((a, b) => a - b);
    const isCircle = minor / major >= .90;
    const fit = similarityTolerance(isCircle ? 'circle' : 'oval');
    if (errors.at(-1) > .22*fit || errors[Math.floor(.9 * (errors.length - 1))] > .135*fit
      || errors.reduce((sum, error) => sum + error, 0) / errors.length > .072*fit) return null;

    // A single trip around the center separates closed loops from retracing and coils.
    let sweep = 0, travel = 0;
    for (let i = 1; i < unit.length; i++) {
      const a = unit[i - 1], b = unit[i];
      const step = Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y);
      sweep += step;
      travel += Math.abs(step);
    }
    if (Math.abs(Math.abs(sweep) - 2 * Math.PI) > .29 || travel - Math.abs(sweep) > .60) return null;

    // Polygon sides stay straight after scaling an ellipse to a unit circle.
    const count = unit.length - 1;
    let flat = 0;
    for (let i = 0; i < count; i++) {
      const a = unit[(i + count - 2) % count], b = unit[i], c = unit[(i + 2) % count];
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (Math.abs(2 * cross) <= .18 * distance(a, b) * distance(b, c) * distance(a, c)) flat++;
    }
    if (flat > count * .25) return null;

    const radius = (radiusX + radiusY) / 2;
    const outline = Array.from({ length: 65 }, (_, i) => {
      const angle = i / 64 * Math.PI * 2;
      const x = x0 + Math.cos(angle) * (isCircle ? radius : radiusX);
      const y = y0 + Math.sin(angle) * (isCircle ? radius : radiusY);
      return { x: center.x + x * cos - y * sin, y: center.y + x * sin + y * cos };
    });
    return { kind: isCircle ? 'circle' : 'oval', points: outline };
  }

  function loopTurn(points, index, step = 1) {
    const count = points.length;
    const a = points[(index + count - step) % count];
    const b = points[index];
    const c = points[(index + step) % count];
    const ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y;
    return Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  }

  function recognizeLoosePolygon(points, samples, span) {
    const corners = polygonCorners(points, span);
    if (corners.length < 5 || corners.length > 10) return null;
    const winding = Math.sign(corners.reduce((sum, point, i) => {
      const next = corners[(i + 1) % corners.length];
      return sum + point.x * next.y - point.y * next.x;
    }, 0));
    if (!winding) return null;
    // A slight inward wobble along a side should not count as an extra corner.
    while (corners.length > 5) {
      const weakest = corners.reduce((best, point, i) => {
        if (winding * loopTurn(corners, i) >= .37) return best;
        const before = corners[(i + corners.length - 1) % corners.length];
        const after = corners[(i + 1) % corners.length];
        const deviation = distanceToSegment(point, before, after);
        return deviation < best.deviation ? { i, deviation } : best;
      }, { i: -1, deviation: span * .085 });
      if (weakest.i < 0) break;
      corners.splice(weakest.i, 1);
    }
    const count = corners.length;
    if (count > 8 || !hasStraightSides(samples, corners, Math.max(2, span * .058),polygonNames[count-5])) return null;
    const loop = samples.slice(0, -1);
    const supported = corners.every((corner, i) => {
      if (distance(corner, corners[(i + 1) % count]) < span * .12) return false;
      const turn = winding * loopTurn(corners, i);
      if (turn < .45 || turn > 2.65) return false;
      const nearest = loop.reduce((best, point, j) => distance(point, corner) < distance(loop[best], corner) ? j : best, 0);
      return [-1, 0, 1].some((offset) => {
        const j = (nearest + offset + loop.length) % loop.length;
        return winding * loopTurn(loop, j, 2) >= Math.max(.48, turn * .55);
      });
    });
    return supported ? { kind: polygonNames[count - 5], points: [...corners, corners[0]] } : null;
  }

  function recognizeShape(stroke) {
    // Bound the recognition work while keeping the full sampled ink for freehand fallback.
    const interval = Math.max(1, Math.ceil(stroke.points.length / 160));
    const points = stroke.points.filter((_, i) => i % interval === 0 || i === stroke.points.length - 1).map(pixels);
    const first = points[0];
    const last = points.at(-1);
    const box = pointBounds(points);
    const span = Math.max(box.width, box.height);
    if (span < 16) return null;
    const chord = distance(first, last);
    const arrow = recognizeArrow([arrowSamples(stroke)]);
    if (arrow) return arrow;
    if (chord > span * .72 && points.every((point) => distanceToSegment(point, first, last) <= Math.max(5, span * .09) * similarityTolerance('line'))) {
      return { kind: 'line', points: [first, last] };
    }
    if (chord > Math.max(11, span * .20) || Math.min(box.width, box.height) < 13) return null;
    const samples = sampleByLength(points, 65);
    return recognizePolygon(points, samples, span)
      || fitRoundedLoop(points, samples, chord)
      || recognizeSemicircle(samples, span)
      || recognizeLoosePolygon(points, samples, span);
  }

  function arrowSamples(stroke) {
    const points = stroke.points.map(pixels);
    return points.length > 240 ? sampleByLength(points, 240) : points;
  }

  function paintPath(points, color, dash, width = 1.5) {
    wetInk.save();
    wetInk.globalCompositeOperation = 'source-over';
    wetInk.strokeStyle = paletteColor(color);
    wetInk.lineWidth = width;
    wetInk.setLineDash(dash);
    wetInk.beginPath();
    wetInk.moveTo(points[0].x, points[0].y);
    for (const point of points.slice(1)) wetInk.lineTo(point.x, point.y);
    wetInk.stroke();
    wetInk.restore();
  }

  const mathNames = { alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π', sigma: 'σ', omega: 'ω', times: '×', div: '÷', cdot: '·', pm: '±', leq: '≤', geq: '≥', neq: '≠', infty: '∞' };

  function formatEquation(source) {
    const scripts = { '^': '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻', '_': '₀₁₂₃₄₅₆₇₈₉₊₋' };
    return source
      .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '($1)⁄($2)')
      .replace(/\\([A-Za-z]+)/g, (word, name) => Object.hasOwn(mathNames, name) ? mathNames[name] : word)
      .replace(/([_^])(?:\{([0-9+-]+)\}|([0-9]))/g, (_, kind, group, digit) => [...(group || digit)].map((character) => scripts[kind]['0123456789+-'.indexOf(character)]).join(''))
      .replace(/\*/g, '×');
  }

  let mathRenderer;
  let equationPreview;
  let equationRenderVersion = 0;
  let equationRedrawFrame = 0;
  const equationImages = new Map();

  function loadMathRenderer() {
    if (mathRenderer) return mathRenderer;
    globalThis.MathJax = {
      startup: { typeset: false },
      options: { enableMenu: false },
      tex: { packages: ['base', 'ams'], maxBuffer: 2048 },
      svg: { fontCache: 'local' }
    };
    mathRenderer = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = './ink2tex/tex-svg.js';
      const timeout = setTimeout(() => {
        script.remove();
        reject(new Error('Math renderer timed out'));
      }, 12000);
      script.onerror = () => {
        clearTimeout(timeout);
        script.remove();
        reject(new Error('Math renderer failed to load'));
      };
      script.onload = () => {
        clearTimeout(timeout);
        globalThis.MathJax.startup.promise.then(() => resolve(globalThis.MathJax), reject);
      };
      document.head.append(script);
    }).catch((error) => {
      mathRenderer = null;
      throw error;
    });
    return mathRenderer;
  }

  function latexSource(value) {
    const source = value.trim()
      .replace(/^\$\$([\s\S]+)\$\$$|^\$([\s\S]+)\$$|^\\\[([\s\S]+)\\\]$|^\\\(([\s\S]+)\\\)$/u,
        (_, display, inline, brackets, parens) => display || inline || brackets || parens);
    return source.replace(/−/g, '-').replace(/×/g, '\\times ').replace(/÷/g, '\\div ');
  }

  function equationSvg(math, source) {
    const svg = math.tex2svg(latexSource(source), { display: true }).querySelector('svg');
    if (!svg || svg.querySelector('[data-mml-node="merror"]') || !svg.viewBox.baseVal.width) return null;
    return svg;
  }

  function equationImage(source, color, readySvg) {
    const key = JSON.stringify([source, color]);
    if (equationImages.has(key) && !readySvg) return equationImages.get(key);
    let finish;
    const entry = { image: null, ready: new Promise(resolve => { finish = resolve; }) };
    equationImages.set(key, entry);
    const render = (svg) => {
      if (!svg) { finish(); return; }
      const image = new Image();
      image.onerror = finish;
      const drawing = svg.cloneNode(true);
      const { width, height } = svg.viewBox.baseVal;
      const scale = 1200 / Math.max(width, height);
      drawing.setAttribute('width', Math.max(1, Math.round(width * scale)));
      drawing.setAttribute('height', Math.max(1, Math.round(height * scale)));
      drawing.setAttribute('color', color);
      drawing.removeAttribute('style');
      image.onload = () => {
        entry.image = image;
        finish();
        retainedInk = null;
        if (screen === 'canvas' && !equationRedrawFrame) {
          equationRedrawFrame = requestAnimationFrame(() => {
            equationRedrawFrame = 0;
            if (screen === 'canvas') { redrawInk(); pageStack.invalidate(); }
          });
        }
      };
      image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(drawing));
    };
    if (readySvg) render(readySvg);
    else loadMathRenderer().then((math) => render(equationSvg(math, source))).catch(finish);
    return entry;
  }

  function transformPoint(point, center, cosine, sine, scale = 1) {
    const x = (point.x - center.x) * scale;
    const y = (point.y - center.y) * scale;
    return { x: center.x + x * cosine - y * sine, y: center.y + x * sine + y * cosine };
  }

  function boxCenter(box) {
    return { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
  }

  function strokeOutline(stroke) {
    const points = stroke.points.map(pixels);
    if (!stroke.object) return points;
    const box = pointBounds(points);
    const corners = [points[0], { x: box.right, y: box.top }, points[1], { x: box.left, y: box.bottom }];
    const rotation = (stroke.rotation || 0) * Math.PI / 180;
    const center = boxCenter(box);
    return corners.map((corner) => transformPoint(corner, center, Math.cos(rotation), Math.sin(rotation)));
  }

  function paintObject(stroke, context, size = canvasSize, dark = darkPaper) {
    const box = pointBounds(stroke.points.map(p => ({ x: p.x * size.width, y: p.y * size.height })));
    context.save();
    context.globalCompositeOperation = 'source-over';
    if (stroke.rotation) {
      const center = boxCenter(box);
      context.translate(center.x, center.y);
      context.rotate(stroke.rotation * Math.PI / 180);
      context.translate(-center.x, -center.y);
    }
    if (stroke.object === 'equation') {
      const color = paletteColor(stroke.color, dark);
      const alignment = normalizeTextAlignment(stroke.alignment);
      const offset = textAlignmentOffsets[alignment];
      const { image } = equationImage(stroke.source, color);
      if (image) {
        const factor = Math.min(Math.max(1, box.width - 8) / image.width, Math.max(1, box.height - 8) / image.height);
        const width = image.width * factor, height = image.height * factor;
        context.drawImage(image, box.left + 4 + offset * (box.width - width - 8), box.top + (box.height - height) / 2, width, height);
      } else {
        context.fillStyle = color;
        context.font = `${clamp(box.height * .64, 10, 28)}px Cambria Math, 'Times New Roman', serif`;
        context.textBaseline = 'middle';
        context.textAlign = alignment;
        context.fillText(formatEquation(stroke.source), box.left + 3 + offset * (box.width - 6), (box.top + box.bottom) / 2, Math.max(1, box.width - 6));
      }
    } else if (stroke.object === 'text') {
      const pad = Math.min(7, box.height / 8);
      const contentWidth = Math.max(1, box.width - 2 * pad);
      const mixed = Boolean(stroke.boldRanges?.length);
      const lines = mixed ? canvasTextLines(stroke, contentWidth)
        : stroke.textBox ? canvasTextLines(stroke, contentWidth) : stroke.text.split('\n');
      const size = Math.max(1, Math.min(stroke.fontSize, (box.height - 2 * pad) / (lines.length * 1.25)));
      const alignment = normalizeTextAlignment(stroke.alignment);
      const offset = textAlignmentOffsets[alignment];
      const x = box.left + pad + contentWidth * offset;
      context.fillStyle = paletteColor(stroke.color, dark);
      context.font = canvasTextFont(size, stroke);
      context.textAlign = alignment;
      context.textBaseline = 'top';
      for (const [index, line] of lines.entries()) {
        const y = box.top + pad + index * size * 1.25;
        let metrics, width;
        if (mixed) {
          const sizes = line.map(run => {
            context.font = canvasTextFont(size, { ...stroke, bold:run.bold });
            return context.measureText(run.text).width;
          });
          const measuredWidth = sizes.reduce((sum,value) => sum + value,0);
          width = Math.min(measuredWidth,contentWidth);
          const fit = measuredWidth > width ? width / measuredWidth : 1;
          let left = x - width * offset;
          context.textAlign = 'left';
          for (const [i,run] of line.entries()) {
            context.font = canvasTextFont(size, { ...stroke, bold:run.bold });
            const runWidth = sizes[i] * fit;
            if (runWidth > 0) context.fillText(run.text, left, y, runWidth);
            left += runWidth;
          }
          if (width) metrics = context.measureText(line[0].text);
        } else {
          context.fillText(line, x, y, contentWidth);
          if (line.trim() && stroke.underline) metrics = context.measureText(line);
          width = metrics && Math.min(contentWidth, metrics.width);
        }
        if (stroke.underline === true && metrics) {
          const baseline = -(metrics.alphabeticBaseline ?? -size * .8);
          context.fillRect(x - width * offset, y + baseline + Math.max(1, size * .08), width, Math.max(1, size * .055));
        }
      }
    } else {
      const image = displayImage(stroke);
      if (image) {
        const factor = Math.min(box.width / image.width, box.height / image.height);
        const width = image.width * factor;
        const height = image.height * factor;
        context.drawImage(image, box.left + (box.width - width) / 2, box.top + (box.height - height) / 2, width, height);
      } else {
        context.fillStyle = dark ? '#333049' : '#f1edf8';
        context.fillRect(box.left, box.top, box.width, box.height);
        context.fillStyle = paletteColor('Purple', dark);
        context.font = '12px Segoe UI, sans-serif';
        context.fillText('Image unavailable', box.left + 7, box.top + 19, Math.max(1, box.width - 14));
      }
    }
    context.restore();
  }

  function paintStroke(stroke, context = wetInk, legacyCuts = [], size = canvasSize, dark = darkPaper) {
    if (stroke.tool === 'lasso') {
      const interval = Math.max(1, Math.ceil(stroke.points.length / 180));
      const trace = stroke.points.filter((_, i) => i % interval === 0 || i === stroke.points.length - 1);
      return paintPath(trace.map(pixels), 'Purple', [5, 4]);
    }
    if (stroke.object) return paintObject(stroke, context, size, dark);
    paintSegments(stroke, context, size, dark);
    for (const mask of [...(stroke.erasures || []), ...legacyCuts]) {
      paintSegments({ ...mask, tool: 'erase', color: 'Graphite' }, context, size, dark);
    }
  }

  function polygonContains(polygon, point) {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const a = polygon[i];
      const b = polygon[j];
      if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }

  function lassoSelection(stroke) {
    const interval = Math.max(1, Math.ceil(stroke.points.length / 240));
    const polygon = stroke.points.filter((_, i) => i % interval === 0).map(pixels);
    const transform = ink.getTransform();
    const underlays = Array.from(motionLayers.querySelectorAll('canvas'),canvas=>canvas.getContext('2d'));
    setBoardSelection(history().filter((item) => {
      if (item.tool === 'erase') return false;
      const layer = layerFor(item);
      const points = item.points.map(pixels);
      if (item.object) {
        const corners = strokeOutline(item);
        return corners.some((point) => polygonContains(polygon, point)) || polygon.some((point) => polygonContains(corners, point));
      }
      return points.some((point, i) => {
        const next = points[i + 1] || point;
        const steps = Math.max(1, Math.ceil(distance(point, next) / 8));
        for (let sample = 0; sample < steps; sample++) {
          const t = sample / steps;
          const candidate = { x: point.x + (next.x - point.x) * t, y: point.y + (next.y - point.y) * t };
          const px = Math.floor(candidate.x * transform.a + transform.e), py = Math.floor(candidate.y * transform.d + transform.f);
          if (px >= 0 && py >= 0 && px < inkCanvas.width && py < inkCanvas.height &&
            polygonContains(polygon, candidate) && (layer.getImageData(px, py, 1, 1).data[3] ||
              layer === ink && underlays.some(ctx=>ctx.getImageData(px,py,1,1).data[3]))) return true;
        }
        return false;
      });
    }));
    paintSelection();
    live.textContent = `${selectedStrokes.length} selected.`;
  }

  function paintSelection() {
    clearWetInk();
    liveCanvas.style.opacity = '1';
    renderSelectionFrame();
  }

  function clearBoardSelection() {
    if (!selectedStrokes.length) return;
    setBoardSelection([]);
    paintSelection();
    live.textContent = 'Selection cleared.';
  }

  function setBoardSelection(items, keepProperties = false) {
    if (!keepProperties && (items.length !== selectedStrokes.length || items.some((item, index) => item !== selectedStrokes[index]))) {
      selectionPropertiesOpen = false;
    }
    selectedStrokes = items;
  }

  function isInsideSelection(event) {
    if (selectionFrame.hidden) return false;
    const bounds = selectionFrame.getBoundingClientRect();
    return event.clientX >= bounds.left && event.clientX <= bounds.right
      && event.clientY >= bounds.top && event.clientY <= bounds.bottom;
  }

  function shapeEndpoints(stroke) {
    if (stroke.shape === 'doubleArrow' && stroke.points.length === 8) return [1,4];
    if (stroke.shape === 'arrow' && stroke.points.length === 5) return [0,1];
    if (stroke.shape === 'line' && stroke.points.length === 2) return [0,1];
    return null;
  }

  const shapeHandles = new Map();
  const selectionHandleSelector = '[data-selection-handle], [data-shape-control]:not([hidden])';
  function shapeGeometry(stroke) {
    if (!stroke?.shape || stroke.points.length < 3 || shapeEndpoints(stroke)) return null;
    const points = stroke.points.map(pixels);
    return window.lectureShapes.geometry(stroke, points);
  }

  function selectionShapeHandles(stroke, view, scaleX, scaleY) {
    const ends = stroke && shapeEndpoints(stroke);
    const controls = ends ? ends.map((index, side) => ({
      key: 'end-' + side,
      label: `Drag ${side ? 'end' : 'start'} to change length`,
      point: pixels(stroke.points[index])
    })) : shapeGeometry(stroke)?.handles || [];
    const axisHandleOffset = deviceSettings.number('shapeHandleGap');
    const active = new Set(controls.map(control => control.key));
    for (const [key,handle] of shapeHandles) handle.hidden = !active.has(key);
    return controls.map(({key,label,point,outward}) => {
      let element = shapeHandles.get(key);
      if (!element) {
        element = document.createElement('button');
        element.type = 'button';
        element.className = 'lui-selection-handle lui-shape-control';
        element.dataset.shapeControl = key;
        shapeHandles.set(key, element);
        selectionFrame.append(element);
      }
      if (element.getAttribute('aria-label') !== label) {
        element.setAttribute('aria-label', label);
        element.title = label;
      }
      element.hidden = false;
      return { element, x:view.left + point.x * scaleX + (outward?.x || 0) * axisHandleOffset,
        y:view.top + point.y * scaleY + (outward?.y || 0) * axisHandleOffset };
    });
  }

  function renderSelectionFrame() {
    const replacements = canvasPropertyEdit?.replacements;
    const strokes = selectionTransform?.preview || (replacements
      ? selectedStrokes.map((item) => replacements.get(item) || item) : selectedStrokes);
    if (screen !== 'canvas' || tool !== 'lasso' || activeStroke || inlineTextEdit || !strokes.length) {
      canvasPage.selection.hide();
      renderSelectionTools();
      return;
    }
    const bounds = pointBounds(strokes.flatMap(strokeOutline));
    const view = world.getBoundingClientRect();
    const scaleX = view.width / canvasSize.width;
    const scaleY = view.height / canvasSize.height;
    const padding = strokes.reduce((largest, stroke) => Math.max(largest, stroke.width * canvasPage.zoom / 2 + 3), 6);
    const extraHandles = selectionShapeHandles(strokes.length === 1 ? strokes[0] : null, view, scaleX, scaleY);
    canvasPage.selection.show({
      left: view.left + bounds.left * scaleX, top: view.top + bounds.top * scaleY,
      width: bounds.width * scaleX, height: bounds.height * scaleY
    }, { padding, topInset: boardChrome.offsetHeight, footers: [zoomControls, pagePicker.parentElement], extraHandles });
    renderSelectionTools();
  }

  function replayInk(entries, size, dark, scratch, destination, region, skip) {
    const cuts = subsequentErasures(entries, entries, size);
    const clipped = region.width < size.width || region.height < size.height;
    for (const stroke of entries) {
      if (stroke.tool === 'erase' || stroke.tool === 'lasso' || skip?.(stroke)) continue;
      if (clipped && !stroke.object) {
        const bounds = pointBounds(stroke.points);
        const pad = stroke.width * inkNibPadding + Math.max(region.width / region.pixelWidth, region.height / region.pixelHeight);
        if (bounds.right * size.width < region.left - pad || bounds.left * size.width > region.left + region.width + pad ||
            bounds.bottom * size.height < region.top - pad || bounds.top * size.height > region.top + region.height + pad) continue;
      }
      const layer = destination(stroke);
      const masks = cuts.get(stroke);
      if (stroke.opacity === 100 && !stroke.erasures?.length && !masks?.length) {
        paintStroke(stroke, layer, undefined, size, dark);
      } else {
        paintStroke(stroke, scratch, masks, size, dark);
        mergeWetInk(stroke, layer, scratch, size);
      }
    }
  }

  function paintStackSheet(sheet, details, key, region) {
    const width = sheet.clientWidth, height = sheet.clientHeight;
    if (!width || !height) return false;
    const background = document.createElement('div');
    background.className = 'lui-page-background';
    const ruling = document.createElement('div');
    ruling.className = 'lui-paper-ruling';
    sheet.replaceChildren(background, ruling);
    const dark = paintSheetPaper(sheet, background, details, width, height);
    const entries = boardInk.get(key);
    if (!entries?.length) return true;
    const layers = new Map();
    InkViewport.apply(stackScratch, region);
    replayInk(entries, {width, height}, dark, stackScratch, stroke => {
      const type = stroke.tool === 'marker' ? 'highlight' : 'ink';
      if (!layers.has(type)) {
        const canvas = document.createElement('canvas');
        canvas.className = 'lui-stack-' + type;
        const context = canvas.getContext('2d');
        InkViewport.apply(context, region);
        sheet.append(canvas);
        layers.set(type, context);
      }
      return layers.get(type);
    }, region);
    return true;
  }

  const replayCache = new InkReplayCache();
  const viewportRenderer = new InkViewportRenderer();
  let viewportJob, displayedPage, displayedDark, displayedRegion, coverImage;
  function measureInkViewport() {
    const target = InkViewport.measure(world,surface);
    if (viewportJob?.page === deck.current && viewportJob.dark === darkPaper &&
        InkViewport.covers(viewportJob.region,target)) return viewportJob.region;
    if (rasterKey && displayedPage === deck.current && displayedDark === darkPaper &&
        InkViewport.covers(displayedRegion,target)) return displayedRegion;
    return target;
  }
  function stopViewportJob(keepCover = false) {
    viewportRenderer.cancel();
    if (viewportJob?.images) for (const bitmap of viewportJob.images) bitmap.close();
    viewportJob = null;
    if (!keepCover) { coverImage?.remove(); coverImage = null; }
    delete inkCanvas.dataset.replaying;
  }
  function applyRaster(region) {
    for (const layer of [ink, highlightInk, wetInk]) InkViewport.apply(layer, region);
    rasterKey = region.key;
    displayedPage = deck.current; displayedDark = darkPaper; displayedRegion = region;
  }
  function publishViewport(job) {
    if (viewportJob !== job || !job.images || activeStroke) return;
    const region = measureInkViewport(), entries = history();
    if (!region || deck.current !== job.page || darkPaper !== job.dark ||
        !job.prefix.every((s,i) => entries[i] === s)) {
      stopViewportJob();
      if (screen === 'canvas') redrawInk(region,true);
      return;
    }
    // A gesture can advance while the worker paints. The bitmap remains in
    // paper coordinates. Use it only where its region covers the current view.
    const painted = job.region;
    const overlaps = painted.left < region.left+region.width && painted.left+painted.width > region.left &&
      painted.top < region.top+region.height && painted.top+painted.height > region.top;
    if (overlaps) {
      applyRaster(painted);
      InkReplayCache.draw(job.images,[ink,highlightInk]);
      const tail = entries.slice(job.prefix.length);
      if (tail.some(animatedImage)) paintMotion(tail,painted,()=>false,true);
      else replayInk(tail,canvasSize,darkPaper,wetInk,layerFor,painted);
    }
    if (replayCache.store(job.key,job.prefix,job.images)) job.images = null;
    stopViewportJob();
    if (tool === 'lasso') paintSelection();
    if (painted.key !== region.key) redrawInk(region,true);
  }
  function prepareViewport(key,entries,region) {
    if (viewportJob?.key === key) return true;
    // Keep one raster in flight. On completion sample the newest camera again;
    // intermediate wheel/pinch events only update the CSS camera transform.
    if (viewportRenderer.job && viewportJob?.page === deck.current && viewportJob.dark === darkPaper &&
        viewportJob.size.width === canvasSize.width && viewportJob.size.height === canvasSize.height) return true;
    stopViewportJob(displayedPage === deck.current && displayedDark === darkPaper);
    const job = {key,region,page:deck.current,dark:darkPaper,size:canvasSize};
    const colors = Object.fromEntries(Object.keys(palette).map(name => [name,paletteColor(name)]));
    if (!viewportRenderer.request(key,entries,canvasSize,region,colors,(images,prefix) => {
      if (viewportJob !== job) { for (const image of images) image.close(); return; }
      job.images = images; job.prefix = prefix;
      requestAnimationFrame(() => publishViewport(job));
    },() => redrawInk())) return false;
    viewportJob = job;
    inkCanvas.dataset.replaying = '';
    if (displayedPage !== deck.current || displayedDark !== darkPaper || !rasterKey) {
      applyRaster(region);
      const id = CSS.escape(deck.documentId);
      const image = deck.current === deck.pages[0] && document.querySelector('[data-item-id="' + id + '"] .lc-thumbnail');
      if (image?.complete && image.naturalWidth) {
        coverImage = image.cloneNode();
        coverImage.className = 'lui-ink-cover';
        inkCanvas.before(coverImage);
      }
    }
    updateHistoryButtons();
    return true;
  }
  let rasterKey, rasterFrame, retainedInk;
  function refreshInkViewport() {
    if (rasterFrame != null || screen !== 'canvas') return;
    rasterFrame = requestAnimationFrame(() => {
      rasterFrame = null;
      if (screen !== 'canvas') return;
      const region = measureInkViewport();
      if (region && region.key !== (viewportJob?.region.key ?? rasterKey)) redrawInk(region,true);
      if (deck.continuous) pageStack.refreshViewport();
    });
  }
  function renderTextTags(entries) {
    if(lastTaggedEntries===entries && lastTagSize?.width===canvasSize.width && lastTagSize?.height===canvasSize.height) return;
    lastTaggedEntries=entries;lastTagSize=canvasSize;
    textTagsLayer.replaceChildren(...entries.filter(item=>item.object==='text' && item.textTags?.length).map(item=>{
      const label=document.createElement('span');
      const bounds=pointBounds(strokeOutline(item));
      label.textContent=item.textTags.map(tag=>'#'+tag).join('  ');
      label.className='lui-text-tag';
      label.style.left=Math.max(0,bounds.left)+'px';
      label.style.setProperty('--tag-anchor-y', `${bounds.top}px`);
      return label;
    }));
  }

  const motionLayers = document.createElement('div');
  motionLayers.className = 'lui-motion-layers';
  motionLayers.hidden = true;
  inkCanvas.before(motionLayers);
  function trimMotion(count = 0) {
    while (motionLayers.childElementCount > count) {
      const layer = motionLayers.lastElementChild;
      motion.detach(layer);
      layer.remove();
    }
    motionLayers.hidden = !count;
  }
  function animatedImage(stroke) {
    return stroke.object === 'image' && animatedAssets.has(stroke.asset);
  }
  function positionMotion(host,stroke) {
    const box = pointBounds(stroke.points.map(pixels));
    const media = boardImages.get(stroke.asset);
    const edit = imageAdjust.draft(stroke.imageAdjustment);
    const [start,,end] = edit.crop;
    const rotated = edit.turns%2;
    const original = media.image || media;
    const size = {width:(rotated ? original.height : original.width)*(end.x-start.x),
      height:(rotated ? original.width : original.height)*(end.y-start.y)};
    const fit = Math.min(box.width / size.width,box.height / size.height);
    const width = size.width*fit, height = size.height*fit;
    Object.assign(host.style,{left:box.left+(box.width-width)/2+'px',top:box.top+(box.height-height)/2+'px',
      width:width+'px',height:height+'px',opacity:stroke.opacity/100,transform:'rotate('+(stroke.rotation || 0)+'deg)'});
    if (host.asset !== stroke.asset) {
      host.asset = stroke.asset;
      host.picture = motion.attach(host,async()=>{
        if (!media.blob) await media.ready;
        return media.blob;
      });
      host.clip = document.createElement('div');
      host.clip.className = 'lui-motion-clip';
      host.clip.append(host.picture);
      host.append(host.clip);
    }
    host.clip.style.transform = imageAdjust.identity(edit.warp) ? '' : imageAdjust.cssWarp(edit.warp,width,height);
    const w = width/(end.x-start.x), h = height/(end.y-start.y);
    const iw = rotated ? h : w, ih = rotated ? w : h;
    Object.assign(host.picture.style,{width:iw+'px',height:ih+'px',left:w*(.5-start.x)-iw/2+'px',
      top:h*(.5-start.y)-ih/2+'px',transform:'rotate('+edit.turns*90+'deg)'});
  }
  // Split at GIF boundaries only during document edits, never during playback.
  // Consecutive GIFs share one static run. Fresh ink always lands on the top layer.
  function paintMotion(entries,region,skip,pending = false) {
    let count = 0;
    const next = tag => {
      let layer = motionLayers.children[count];
      if (layer?.localName !== tag) {
        trimMotion(count);
        layer = document.createElement(tag);
        motionLayers.append(layer);
      }
      count++;
      return layer;
    };
    replayInk(entries,canvasSize,darkPaper,wetInk,layerFor,region,stroke=>{
      if (skip(stroke)) return true;
      if (!animatedImage(stroke)) {
        if (stroke.tool !== 'marker') pending = true;
        return false;
      }
      if (!stroke.opacity) return true;
      const box = pointBounds(strokeOutline(stroke));
      if (box.right < region.left || box.bottom < region.top || box.left > region.left+region.width || box.top > region.top+region.height) return true;
      if (pending) {
        const below = next('canvas');
        const context = below.getContext('2d');
        InkViewport.apply(context,region);
        context.resetTransform();
        context.drawImage(inkCanvas,0,0);
        InkViewport.apply(ink,region);
        pending = false;
      }
      const host = next('div');
      host.stroke = stroke;
      positionMotion(host,stroke);
      return true;
    });
    trimMotion(count);
  }

  function motionPrefix(entries) {
    // Legacy erasers can cut earlier ink. Keep those pages in a single replay.
    if (entries.some(item=>item.tool==='erase')) return [];
    const index = entries.findIndex(item=>item.object);
    return index >= InkReplayCache.minStrokes ? entries.slice(0,index) : [];
  }
  function redrawInk(region = measureInkViewport(), navigating = false) {
    retainedInk = null;
    const width = world.clientWidth, height = world.clientHeight;
    if (!width || !height) return;
    canvasSize = { width, height };
    renderTextTags(boardInk.get(inkKey()) || emptyTaggedEntries);
    if (!region) { trimMotion(); stopViewportJob(); rasterKey = null; return; }
    const edit = selectionTransform?.key === inkKey() ? selectionTransform : null;
    const eraser = activeStroke?.eraser;
    const arrowParts = activeStroke?.hold?.arrowParts;
    const replacements = canvasPropertyEdit?.key === inkKey() && canvasPropertyEdit.replacements;
    const entries = applyEraserChanges(transformedHistory(edit || (replacements && canvasPropertyEdit), history()), eraser);
    const hasMotion = animatedAssets.size && entries.some(animatedImage);
    if (!hasMotion && !motionLayers.hidden) trimMotion();
    const staticInk = hasMotion ? motionPrefix(entries) : entries;
    const denseNavigation = navigating && !edit && !activeStroke && !replacements && !inlineTextEdit &&
      InkViewportRenderer.eligible(staticInk);
    if (denseNavigation && windowsInkRendering && viewportRenderer.available && !region.reserved) {
      const nextZoom = window.lecturePages.stepZoom(canvasPage.zoom,1,canvasPage.limits);
      region = InkViewport.reserveZoom(region,nextZoom/canvasPage.zoom);
    }
    const key = inkKey() + ':' + darkPaper + ':' + region.key;
    if (denseNavigation && !replayCache.match(key,staticInk) && prepareViewport(key,staticInk,region)) {
      if (!motionLayers.hidden && !Array.from(motionLayers.children).some(host=>host.stroke && entries.includes(host.stroke))) trimMotion();
      return;
    }
    stopViewportJob();
    applyRaster(region);
    const skip = stroke => arrowParts?.includes(stroke) || stroke === inlineTextEdit?.item;
    const paint = strokes => replayInk(strokes, canvasSize, darkPaper, wetInk, layerFor, region,skip);
    if (hasMotion) {
      const cached = staticInk.length && !arrowParts && replayCache.replay(key,staticInk,[ink,highlightInk],paint);
      paintMotion(cached ? entries.slice(staticInk.length) : entries,region,skip,Boolean(cached));
    }
    else if (edit || activeStroke || replacements || inlineTextEdit ||
        !replayCache.replay(key, entries, [ink,highlightInk], paint)) paint(entries);
    if (activeStroke && !eraser) paintStrokePreview(activeStroke);
    else if (tool === 'lasso' && !inlineTextEdit) paintSelection();
    else {
      selectionFrame.hidden = true;
      if (!inlineTextEdit) renderSelectionTools();
    }
    if (inlineTextEdit) renderInlineText();
    updateHistoryButtons();
  }

  function updateHistoryButtons() {
    const key = inkKey();
    undoButton.disabled = history().length === 0 && !boardEdits.get(key)?.length;
    redoButton.disabled = !boardRedo.get(key)?.length;
  }

  function commitBoardEdit(key, entries, selection = [], keepProperties = false, movedHost = null) {
    const before = boardInk.get(key) || [];
    const edits = boardEdits.get(key) || [];
    edits.push({ before, after: entries, count: entries.length });
    boardEdits.set(key, edits);
    boardRedo.delete(key);
    boardInk.set(key, entries);
    queueCanvasSave(key);
    if (screen === 'canvas' && key === inkKey()) {
      setBoardSelection(selection, keepProperties);
      if (movedHost) {
        movedHost.stroke = selection[0];
        positionMotion(movedHost,selection[0]);
        paintSelection();
        updateHistoryButtons();
      } else redrawInk();
    }
  }

  function deleteCanvasItems(items) {
    const entries = history();
    const targets = new Set(items);
    const remaining = entries.filter((item) => !targets.has(item));
    const removed = entries.length - remaining.length;
    if (!removed) return;
    finishInk(false);
    finishSelectionTransform(false);
    setPanel(null);
    commitBoardEdit(inkKey(), remaining);
    boardStatus(removed === 1 ? 'Item deleted' : `${removed} items deleted`);
  }

  function undoCurrentBoard() {
    const key = inkKey();
    const currentEntries = history();
    const edits = boardEdits.get(key);
    const edit = edits?.at(-1);
    const undone = boardRedo.get(key) || [];
    if (edit?.after === currentEntries && edit.count === currentEntries.length) {
      boardInk.set(key, edit.before);
      edits.pop();
      undone.push({ edit });
    } else {
      const stroke = currentEntries.pop();
      if (!stroke) return;
      undone.push({ stroke });
    }
    boardRedo.set(key, undone);
    queueCanvasSave(key);
    setBoardSelection([]);
    redrawInk();
  }

  function redoCurrentBoard() {
    const key = inkKey();
    const latest = boardRedo.get(key)?.pop();
    if (!latest) return;
    if (latest.edit) {
      const edits = boardEdits.get(key) || [];
      edits.push(latest.edit);
      boardEdits.set(key, edits);
      boardInk.set(key, latest.edit.after);
    } else {
      const entries = history();
      entries.push(latest.stroke);
      boardInk.set(key, entries);
    }
    queueCanvasSave(key);
    setBoardSelection([]);
    redrawInk();
  }

  function shapePose(stroke) {
    const ends = shapeEndpoints(stroke);
    if (ends) {
      const [a,b] = ends.map(i => pixels(stroke.points[i]));
      return {center:boxCenter(pointBounds([a,b])), angle:Math.atan2(b.y-a.y,b.x-a.x)};
    }
    return shapeGeometry(stroke);
  }
  const orientationDegrees = stroke => {
    const pose = shapePose(stroke);
    return rotationDegrees(pose ? pose.angle * 180 / Math.PI : stroke.rotation || 0);
  };
  const snapLines = ['x','y'].map(axis => {
    const line = document.createElement('div');
    line.className = 'lui-snap-guide guide-' + axis;
    line.hidden = true;
    world.append(line);
    return line;
  });
  function alignDrag(edit,view,bypass) {
    const tolerance = deviceSettings.number('snapPx');
    if (!tolerance || bypass || !edit.strokes.some(item=>item.object || item.shape)) {
      snapLines.forEach(line=>line.hidden=true);
      return;
    }
    if (!edit.align) {
      const own = new Set(edit.strokes);
      const targets = history().filter(item=>!own.has(item) && (item.object || item.shape));
      edit.align = window.lectureShapes.alignment(edit.bounds,targets.map(item=>pointBounds(strokeOutline(item))),canvasSize);
    }
    const match = edit.align(edit.shift,{x:tolerance*canvasSize.width/view.width,y:tolerance*canvasSize.height/view.height});
    snapLines[0].hidden = match.x === undefined;
    snapLines[1].hidden = match.y === undefined;
    if (!snapLines[0].hidden) snapLines[0].style.left = match.x/canvasSize.width*100 + '%';
    if (!snapLines[1].hidden) snapLines[1].style.top = match.y/canvasSize.height*100 + '%';
    world.style.setProperty('--guide-width',canvasSize.width/view.width + 'px');
  }

  function beginSelectionTransform(mode, action) {
    if (!selectedStrokes.length || activeStroke || selectionTransform) return null;
    const bounds = pointBounds(selectedStrokes.flatMap(strokeOutline));
    selectionTransform = {
      key: inkKey(), mode, action, bounds, center: (selectedStrokes.length === 1 && shapePose(selectedStrokes[0])?.center) || boxCenter(bounds), strokes: [...selectedStrokes],
      // Lasso selections follow document order. The first member anchors the group's readout.
      initialAngle: orientationDegrees(selectedStrokes[0]),
      scale: 1, angle: 0, shift: { x: 0, y: 0 }, frame: null, preview: null, replacements: null,
      moveMasks: action === 'move' ? subsequentErasures(history(), selectedStrokes) : null
    };
    if (mode === 'handle' && ['resize','rotate'].includes(action)) {
      canvasPage.selection.beginTransform(action, handleValue(selectionTransform));
    }
    return selectionTransform;
  }

  function handleValue(edit) {
    if (edit.action === 'rotate') return rotationDegrees(edit.initialAngle + edit.angle);
    return { scaleX: edit.resizeAxes?.x ?? edit.scale, scaleY: edit.resizeAxes?.y ?? edit.scale };
  }

  function subsequentErasures(entries, selection = entries, size = canvasSize) {
    const coordinates = p => ({ x: p.x * size.width, y: p.y * size.height });
    if (!entries.some((item) => item.tool === 'erase')) return new Map();
    const chosen = new Set(selection);
    const erasers = [];
    const masks = new Map();
    for (let i = entries.length - 1; i >= 0; i--) {
      const stroke = entries[i];
      if (stroke.tool === 'erase') {
        erasers.push({ stroke, bounds: pointBounds(stroke.points.map(coordinates)) });
      } else if (erasers.length && erasableInk(stroke) && chosen.has(stroke)) {
        const bounds = pointBounds(stroke.points.map(coordinates));
        const overlapping = erasers.filter(({ stroke: eraser, bounds: area }) => {
          const margin = eraser.width / 2 + stroke.width;
          return bounds.left <= area.right + margin && bounds.right >= area.left - margin
            && bounds.top <= area.bottom + margin && bounds.bottom >= area.top - margin;
        });
        if (overlapping.length) masks.set(stroke, overlapping.map(({ stroke: eraser }) => ({ points: eraser.points, width: eraser.width })));
      }
    }
    return masks;
  }

  function transformedHistory(edit, before) {
    if (!edit?.replacements) return before;
    const lastEraser = edit.action === 'move' ? before.findLastIndex((stroke) => stroke.tool === 'erase') : -1;
    const updated = [];
    const moved = [];
    for (const [index, stroke] of before.entries()) {
      const replacement = edit.replacements.get(stroke);
      // Keep existing eraser strokes on the board and carry the selected items' cuts with them.
      if (replacement && index < lastEraser && erasableInk(stroke)) moved.push(replacement);
      else updated.push(replacement || stroke);
      if (index === lastEraser) updated.push(...moved);
    }
    return updated;
  }

  function updateSelectionTransform(edit) {
    if (edit.action === 'move' && !edit.shift.x && !edit.shift.y) {
      edit.preview = null;
      edit.replacements = null;
      return;
    }
    const angle = edit.angle * Math.PI / 180;
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    const transform = (point) => {
      if (edit.resizeAxes) {
        const {frame,pivot} = edit.reshape;
        const local = window.lectureShapes.project(frame, point);
        return frame.at(pivot.x + (local.x - pivot.x) * edit.resizeAxes.x,
          pivot.y + (local.y - pivot.y) * edit.resizeAxes.y);
      }
      if (edit.reshape && edit.scale !== 1) return transformPoint(point, edit.reshape.frame.center, 1, 0, edit.scale);
      const moved = transformPoint(point, edit.center, cosine, sine, edit.scale);
      return { x: moved.x + edit.shift.x, y: moved.y + edit.shift.y };
    };
    edit.preview = edit.strokes.map((stroke) => {
      const points = stroke.points.map(pixels);
      if (edit.vertex) {
        const { index, destination } = edit.vertex;
        const {rotation,shapeAxis,...contour} = stroke;
        return { ...contour, points: stroke.points.map((point, i) => i === index || index === 0 && i === points.length - 1
          ? { ...point, ...normalized(destination), pressure: point.pressure } : point) };
      }
      if (edit.endpoint) {
        const {indices,side,unit,amount} = edit.endpoint;
        return {...stroke,points:stroke.points.map((point,i)=>{
          if (side===0 ? i>=indices[1] : i<indices[1]) return point;
          const moved={x:points[i].x+unit.x*amount,y:points[i].y+unit.y*amount};
          return {...point,...normalized(moved)};
        })};
      }
      const masks = [...(stroke.erasures || []), ...(edit.moveMasks?.get(stroke) || [])];
      const erasures = masks.map((mask) => ({
        width: mask.width * edit.scale,
        points: mask.points.map((point) => normalized(transform(pixels(point))))
      }));
      // Ink geometry already contains the rotation. Keep its orientation alongside the points
      // so the next selection (including after reload) can still measure from the original.
      const base = { ...stroke };
      if (erasures.length) base.erasures = erasures;
      if (edit.angle) base.rotation = rotationDegrees(orientationDegrees(stroke) + edit.angle);
      const axis = edit.reshape?.frame.angle ?? stroke.shapeAxis ?? (edit.angle ? shapeGeometry(stroke)?.angle : undefined);
      if (Number.isFinite(axis)) base.shapeAxis = axis + angle;
      if (stroke.object) {
        const box = pointBounds(points);
        const at = transform(boxCenter(box));
        const halfWidth = box.width * edit.scale / 2;
        const halfHeight = box.height * edit.scale / 2;
        return {
          ...base,
          ...(stroke.object === 'text' && { fontSize: stroke.fontSize * edit.scale }),
          points: [{ x: at.x - halfWidth, y: at.y - halfHeight }, { x: at.x + halfWidth, y: at.y + halfHeight }].map(normalized)
        };
      }
      return {
        ...base, width: edit.reshape ? stroke.width : Math.max(stroke.tool === 'brush' ? settings.brush.min : .5, stroke.width * edit.scale),
        ...((stroke.tool === 'fountain' || stroke.tool === 'marker') && { angle: (stroke.angle ?? settings[stroke.tool].angle) + edit.angle }),
        points: points.map((point, index) => ({ ...stroke.points[index], ...normalized(transform(point)), pressure: stroke.points[index].pressure }))
      };
    });
    edit.replacements = new Map(edit.strokes.map((stroke, index) => [stroke, edit.preview[index]]));
  }

  function motionHost(edit) {
    if (edit.strokes.length !== 1 || !animatedImage(edit.strokes[0])) return null;
    return Array.from(motionLayers.children).find(layer=>layer.stroke===edit.strokes[0]);
  }
  function showTransformPreview(edit) {
    if (edit.frame !== null) return;
    edit.frame = requestAnimationFrame(() => {
      edit.frame = null;
      if (selectionTransform !== edit) return;
      const host = motionHost(edit);
      // Translation needs neither a layout pass nor a new image crop. Keep the
      // media and selection in their own coordinate spaces until pointer-up.
      if (host && edit.action === 'move' && edit.viewScale) {
        if (!edit.dragHost) {
          edit.dragHost = host;
          renderSelectionTools();
          host.style.willChange = selectionFrame.style.willChange = 'transform';
          edit.startTransform = host.style.transform;
        }
        const {x,y} = edit.shift;
        host.style.transform = 'translate3d('+x+'px,'+y+'px,0) '+edit.startTransform;
        selectionFrame.style.transform = 'translate3d('+(x*edit.viewScale.x)+'px,'+(y*edit.viewScale.y)+'px,0)';
        return;
      }
      updateSelectionTransform(edit);
      // A GIF-only transform changes no paint order or ink pixels.
      if (host) {
        positionMotion(host,edit.preview?.[0] || edit.strokes[0]);
        renderSelectionFrame();
      } else redrawInk();
      if (edit.mode === 'handle' && ['resize','rotate'].includes(edit.action)) canvasPage.selection.updateTransform(handleValue(edit));
    });
  }

  function finishSelectionTransform(commit) {
    const edit = selectionTransform;
    if (!edit) return;
    selectionTransform = null;
    if (edit.dragHost) {
      selectionFrame.style.transform = '';
      edit.dragHost.style.transform = edit.startTransform;
      edit.dragHost.style.willChange = selectionFrame.style.willChange = '';
    }
    snapLines.forEach(line=>line.hidden=true);
    canvasPage.selection.endTransform();
    if (edit.frame !== null) cancelAnimationFrame(edit.frame);
    clearTimeout(edit.holdTimer);
    if (edit.captureTarget?.hasPointerCapture(edit.pointerId)) edit.captureTarget.releasePointerCapture(edit.pointerId);
    const axisChanged = edit.resizeAxes && Object.values(edit.resizeAxes).some(scale => Math.abs(scale - 1) > .001);
    const changed = edit.shift.x || edit.shift.y || edit.endpoint?.amount || edit.vertex?.moved
      || axisChanged || Math.abs(edit.scale - 1) > .001 || Math.abs(edit.angle) > .1;
    if (commit && changed) {
      updateSelectionTransform(edit);
      const before = boardInk.get(edit.key) || [];
      commitBoardEdit(edit.key, transformedHistory(edit, before), edit.preview, true, motionHost(edit));
      if (edit.action === 'move') live.textContent = 'Selection moved.';
    } else if (screen === 'canvas') {
      const host = motionHost(edit);
      if (host) { positionMotion(host,edit.strokes[0]); paintSelection(); }
      else redrawInk();
    }
  }

  function openTransformOptions(action) {
    const edit = beginSelectionTransform('menu', action);
    if (!edit) return;
    find('.lui-transform-title').textContent = action === 'resize' ? 'Resize' : 'Rotate';
    scaleInput.value = '100';
    rotationInput.value = String(rotationDegrees(Math.round(edit.initialAngle)));
    find('output[for="lui-transform-scale"]').textContent = '100%';
    find('output[for="lui-transform-angle"]').textContent = rotationInput.value + '°';
    showContextPage('transform');
    (action === 'resize' ? scaleInput : rotationInput).focus({ preventScroll: true });
  }

  function readTransformOptions(event) {
    const edit = selectionTransform;
    if (edit?.mode !== 'menu') return;
    edit.scale = Number(scaleInput.value) / 100;
    if (event.target === rotationInput) edit.angle = rotationDegrees(Number(rotationInput.value) - edit.initialAngle);
    find('output[for="lui-transform-scale"]').textContent = `${scaleInput.value}%`;
    find('output[for="lui-transform-angle"]').textContent = `${rotationInput.value}°`;
    showTransformPreview(edit);
  }

  function readHandleMovement(edit, event) {
    const view = world.getBoundingClientRect();
    if (edit.action === 'move') {
      const dx = event.clientX - edit.origin.x;
      const dy = event.clientY - edit.origin.y;
      if (!edit.dragged && Math.hypot(dx, dy) < deviceSettings.number('dragPx')) return;
      edit.dragged = true;
      clearTimeout(edit.holdTimer);
      edit.shift = {
        x: clamp(dx * canvasSize.width / view.width, Math.min(0, -edit.bounds.left), Math.max(0, canvasSize.width - edit.bounds.right)),
        y: clamp(dy * canvasSize.height / view.height, Math.min(0, -edit.bounds.top), Math.max(0, canvasSize.height - edit.bounds.bottom))
      };
      edit.viewScale = {x:view.width/canvasSize.width,y:view.height/canvasSize.height};
      alignDrag(edit,view,event.altKey);
      return;
    }
    const point = pixels(readInkPoint(event, view));
    const min = Number(scaleInput.min) / 100, max = Number(scaleInput.max) / 100;
    if (edit.endpoint) {
      const {unit,start,length,minLength} = edit.endpoint;
      edit.endpoint.amount = Math.max(minLength-length,(point.x-start.x)*unit.x+(point.y-start.y)*unit.y);
    } else if (edit.vertex) {
      const { start, original } = edit.vertex;
      edit.vertex.destination = { x:clamp(original.x + point.x - start.x, 0, canvasSize.width),
        y:clamp(original.y + point.y - start.y, 0, canvasSize.height) };
      edit.vertex.moved = distance(original, edit.vertex.destination) > 0;
    } else if (edit.reshape) {
      const { frame, start, control, pivot } = edit.reshape;
      if (edit.reshape.corner) {
        const cursor = window.lectureShapes.project(frame,point);
        const initial = window.lectureShapes.project(frame,start);
        const anchor = edit.reshape.corner;
        for (const axis of ['x','y']) {
          const span = anchor[axis]-pivot[axis];
          edit.resizeAxes[axis] = span ? clamp(1+(cursor[axis]-initial[axis])/span,min,max) : 1;
        }
        if (frame.uniform) {
          const {x,y} = edit.resizeAxes;
          edit.resizeAxes.x = edit.resizeAxes.y = Math.abs(x-1)>Math.abs(y-1) ? x : y;
        }
      } else if (frame.uniform) {
        edit.scale = clamp(distance(point, frame.center) / Math.max(1, distance(start, frame.center)), min, max);
      } else {
        const movement = window.lectureShapes.project(frame, point);
        const initial = window.lectureShapes.project(frame, start);
        if (control !== 'height') edit.resizeAxes.x = clamp(1 + (movement.x - initial.x) / Math.max(1, frame.high.x - pivot.x), min, max);
        if (control !== 'width') edit.resizeAxes.y = clamp(1 + (movement.y - initial.y) / Math.max(1, frame.high.y - pivot.y), min, max);
      }
    } else if (edit.action === 'resize') edit.scale = clamp(distance(point, edit.center) / edit.startDistance, min, max);
    else {
      const angle = Math.atan2(point.y - edit.center.y, point.x - edit.center.x);
      edit.angle = rotationDegrees((angle - edit.startAngle) * 180 / Math.PI);
    }
  }

  function equationSources() {
    if (selectedStrokes.length === 1 && selectedStrokes[0].object === 'equation') return selectedStrokes;
    return selectedStrokes.filter((stroke) => !stroke.object && (!ink2TexPreview
      || (stroke.tool !== 'marker' && stroke.tool !== 'erase' && stroke.opacity > 0)));
  }

  function textRecognitionSources() {
    return selectedStrokes.filter(stroke => !stroke.object && stroke.tool !== 'marker'
      && stroke.tool !== 'erase' && stroke.opacity !== 0 && stroke.points?.length);
  }

  function positionContextMenu() {
    const bounds = find('.lui-board-page').getBoundingClientRect();
    const x = contextAnchor.clientX - bounds.left;
    const y = contextAnchor.clientY - bounds.top;
    const width = contextMenu.offsetWidth;
    const height = contextMenu.offsetHeight;
    const left = x + width + 13 <= bounds.width ? x + 7 : x - width - 7;
    const top = y + height + 13 <= bounds.height ? y + 7 : y - height - 7;
    contextMenu.style.setProperty('--context-x', `${clamp(left, 6, bounds.width - width - 6)}px`);
    contextMenu.style.setProperty('--context-y', `${clamp(top, 6, bounds.height - height - 6)}px`);
  }

  function showContextPage(page) {
    contextMenu.dataset.page = page;
    find('.lui-context-options').hidden = page !== 'actions';
    find('.lui-shape-options').hidden = page !== 'shapes';
    find('.lui-transform-options').hidden = page !== 'transform';
    find('[data-action="context-shapes"]').setAttribute('aria-expanded', String(page === 'shapes'));
    for (const action of ['resize', 'rotate']) {
      find(`[data-action="context-${action}"]`).setAttribute('aria-expanded', String(page === 'transform' && selectionTransform?.action === action));
    }
    if (page === 'shapes') renderShapeMenu();
    positionContextMenu();
  }

  function openLassoMenu(event) {
    const point = readInkPoint(event, world.getBoundingClientRect());
    const hit = canvasItemAt(pixels(point));
    const withinSelection = isInsideSelection(event);
    contextAnchor = {
      key: inkKey(), documentId: deck.documentId, page: deck.current, x: clamp(point.x, 0, 1), y: clamp(point.y, 0, 1),
      clientX: event.clientX, clientY: event.clientY
    };
    if (!withinSelection && hit) {
      setBoardSelection([hit]);
      paintSelection();
    }
    const count = selectedStrokes.length;
    const status = find('.lui-context-selection');
    status.hidden = !count;
    status.textContent = `${count} selected`;
    find('[data-action="context-copy"]').disabled = !count;
    find('[data-action="context-paste"]').disabled = false;
    find('[data-action="context-resize"]').disabled = !count;
    find('[data-action="context-rotate"]').disabled = !count;
    find('[data-action="context-delete"]').hidden = !count;
    find('[data-action="context-arrange"]').hidden = !count;
    find('[data-action="context-properties"]').hidden = !selectedStrokes.some(editableInk);
    find('[data-action="context-recognize"]').disabled = !selectedStrokes.some((stroke) => !stroke.object);
    const item = count === 1 ? selectedStrokes[0] : null;
    find('[data-action="context-text"]').disabled = !textRecognitionSources().length;
    find('[data-action="context-equation"]').disabled = !equationSources().length;
    find('.lui-equation-action-label').textContent = item?.object === 'equation' ? 'Edit equation' : 'Convert to Equation';
    find('[data-action="context-edit-image"]').hidden = item?.object !== 'image';
    find('[data-action="context-text-tags"]').hidden = item?.object !== 'text';
    find('[data-action="context-create-image"]').hidden = !count;
    setPanel('context');
    showContextPage('actions');
    contextMenu.querySelector('button:not(:disabled)').focus({ preventScroll: true });
  }

  function arrangeCanvasLayers() {
    const entries = history();
    const selected = new Set(selectedStrokes);
    if (!selected.size) return;
    const highlights = entries.filter(item => item.tool === 'marker');
    const foreground = entries.filter(item => !['erase', 'marker', 'lasso'].includes(item.tool));
    const visibleOrder = [...highlights, ...foreground];
    const { arrange, changes, open } = window.lectureLayers;
    setPanel(null);
    open(direction => {
      const ordered = [...arrange(highlights, selected, direction), ...arrange(foreground, selected, direction)];
      return changes(visibleOrder, ordered) ? ordered : null;
    }, ordered => {
      // Convert old chronological erasures to per-stroke masks before changing the order.
      const cuts = subsequentErasures(entries);
      const replacements = new Map(ordered.map(item => [item, cuts.has(item)
        ? { ...item, erasures: [...(item.erasures || []), ...cuts.get(item)] } : item]));
      commitBoardEdit(inkKey(), ordered.map(item => replacements.get(item)),
        [...selected].map(item => replacements.get(item)));
    });
  }

  function copySelection() {
    if (!selectedStrokes.length) return false;
    const masks = subsequentErasures(history(), selectedStrokes);
    boardClipboard = structuredClone(selectedStrokes.map(item => masks.has(item)
      ? { ...item, erasures: [...(item.erasures || []), ...masks.get(item)] } : item));
    setPanel(null);
    clipboardSize = {...canvasSize};
    const text = boardClipboard.every(item=>item.object === 'text') ? boardClipboard.map(item=>item.text).join('\n') : undefined;
    const count = boardClipboard.length;
    window.lectureClipboard.copy(text,text === undefined ? selectionRaster(boardClipboard,clipboardSize,darkPaper) : null)
      .then(shared=>boardStatus(count + (shared ? ' copied' : ' copied in Lecture Atlas')));
  }

  function keyboardPasteAnchor() {
    const items = selectedStrokes.length ? pointBounds(selectedStrokes.flatMap(s => s.points)) : null;
    return items ? {x:items.left + .02, y:items.top + .02, centered:false} : boardInsertionAnchor();
  }

  document.addEventListener('paste', event => {
    if (screen !== 'canvas' || !window.lecturePanels.allows(drawingPage) || inlineTextEdit || activeStroke ||
        selectionTransform || rulerDrag || canvasPage.navigating || event.defaultPrevented ||
        event.target.closest?.('input,textarea,[contenteditable]') || !event.clipboardData) return;
    event.preventDefault();
    pasteSelection(keyboardPasteAnchor(),window.lectureClipboard.fromEvent(event.clipboardData));
  });

  async function pasteSelection(anchor = contextAnchor, payload) {
    const target = {...boardInsertionAnchor(),centered:false,...anchor};
    const data = payload || await window.lectureClipboard.read();
    if (screen !== 'canvas' || target.key !== inkKey() || deletedPages.has(target.page)) return;
    if (data.image) {
      selectInsertedItem({...target,centered:true});
      return insertImageFile(data.image,target);
    }
    if (data.text?.trim()) {
      const text = data.text.replace(/\r\n?/g,'\n');
      if (text.length > richText.limit) return boardStatus('Text exceeds the text box limit of '+richText.limit+' characters.');
      const format = {...defaultTextFormat,font:normalizeTextFont(systemFont(defaultTextFormat.font)),color:defaultTextFormat.color ?? inkColorFor('pen')};
      const item = {tool:'pen',object:'text',textBox:true,opacity:100,width:1,...format,text,
        points:textLayoutPoints(target,textBoxWidth(target),text,format)};
      selectInsertedItem({...target,centered:true});
      commitBoardEdit(target.key,[...history(),item],[item]);
      return boardStatus('Text pasted');
    }
    if (!data.local || !boardClipboard.length) return boardStatus(data.unavailable ? 'Allow clipboard access or press Ctrl+V.' : 'Copy an image or text first.');
    const source = point => ({x:point.x*clipboardSize.width,y:point.y*clipboardSize.height});
    const bounds = pointBounds(boardClipboard.flatMap(stroke=>stroke.points.map(source)));
    const scale = Math.min(1,.96*canvasSize.width/bounds.width,.96*canvasSize.height/bounds.height);
    const [origin] = itemBox(target,bounds.width*scale,bounds.height*scale);
    const offsetPoint = point => ({...point,x:origin.x+(source(point).x-bounds.left)*scale/canvasSize.width,
      y:origin.y+(source(point).y-bounds.top)*scale/canvasSize.height});
    selectInsertedItem({...target,centered:true});
    const pasted = boardClipboard.map((stroke) => ({
      ...stroke, width:stroke.width*scale,
      ...(stroke.fontSize && {fontSize:stroke.fontSize*scale}),
      points: stroke.points.map(offsetPoint),
      ...(stroke.erasures && { erasures: stroke.erasures.map((mask) => ({ ...mask, width:mask.width*scale, points: mask.points.map(offsetPoint) })) })
    }));
    commitBoardEdit(inkKey(), [...history(), ...pasted], pasted);
    boardStatus(`${pasted.length} pasted`);
  }

  function recognizeSelection() {
    const inkStrokes = selectedStrokes.filter((stroke) => !stroke.object);
    if (inkStrokes.length > 1 && inkStrokes.length <= 12) {
      const arrow = recognizeArrow(inkStrokes.map(arrowSamples));
      const chain = [...inkStrokes[0].points];
      const remaining = inkStrokes.slice(1);
      const { width, height } = pointBounds(inkStrokes.flatMap((stroke) => stroke.points.map(pixels)));
      const joinDistance = clamp(Math.max(width, height) * .15, 10, 26);
      while (!arrow && remaining.length) {
        const end = pixels(chain.at(-1));
        let closest = joinDistance;
        let index = -1;
        let flipped = false;
        for (let i = 0; i < remaining.length; i++) {
          const points = remaining[i].points;
          const start = distance(end, pixels(points[0]));
          const tail = distance(end, pixels(points.at(-1)));
          if (Math.min(start, tail) < closest) {
            closest = Math.min(start, tail);
            index = i;
            flipped = tail < start;
          }
        }
        if (index < 0) break;
        const [stroke] = remaining.splice(index, 1);
        for (const point of flipped ? [...stroke.points].reverse() : stroke.points) chain.push(point);
      }
      const joined = arrow || (!remaining.length && recognizeShape({ points: chain }));
      if (joined && joined.kind !== 'line') {
        const cleaned = { ...inkStrokes[0], shape: joined.kind, points: joined.points.map(normalized), recognize: true };
        const originals = new Set(inkStrokes);
        const before = history();
        const last = before.findLastIndex((stroke) => originals.has(stroke));
        commitBoardEdit(inkKey(), before.flatMap((stroke, i) => i === last ? [cleaned] : originals.has(stroke) ? [] : [stroke]), [cleaned]);
        return boardStatus(`✓ ${shapeNames[joined.kind]}`);
      }
    }
    const matches = new Map();
    for (const stroke of inkStrokes) {
      const shape = recognizeShape(stroke);
      if (shape) matches.set(stroke, {
        ...stroke, rotation:undefined, shapeAxis:undefined, shape: shape.kind, points: shape.points.map(normalized), recognize: true
      });
    }
    if (!matches.size) return boardStatus('× No shape matched');
    commitBoardEdit(inkKey(), history().map((stroke) => matches.get(stroke) || stroke), selectedStrokes.map((stroke) => matches.get(stroke) || stroke));
    const names = [...new Set([...matches.values()].map((stroke) => shapeNames[stroke.shape]))];
    boardStatus(`✓ ${names.join(' · ')}`);
  }

  function itemBox(anchor, width, height) {
    const w = Math.min(.96, width / (anchor.boardWidth || canvasSize.width));
    const h = Math.min(.96, height / (anchor.boardHeight || canvasSize.height));
    const x = clamp(anchor.x - (anchor.centered ? w / 2 : 0), .02, .98 - w);
    const y = clamp(anchor.y - (anchor.centered ? h / 2 : 0), .02, .98 - h);
    return [{ x, y, pressure: .5 }, { x: x + w, y: y + h, pressure: .5 }];
  }

  function defaultShapeOutline(kind) {
    if (kind === 'line') return [{ x: 0, y: .84 }, { x: 1, y: .16 }];
    if (kind === 'arrow' || kind === 'doubleArrow') {
      return arrowOutline({ x: 0, y: .5 }, { x: 1, y: .5 },
        kind === 'doubleArrow' ? [{ x: .22, y: .22 }, { x: .22, y: .78 }] : null,
        [{ x: .78, y: .22 }, { x: .78, y: .78 }]);
    }
    if (kind === 'semicircle') return semicircleOutline({ x: .5, y: .74 }, .5, 0, -Math.PI);
    const polygons = {
      triangle: [[.5, 0], [1, 1], [0, 1]],
      diamond: [[.5, 0], [1, .5], [.5, 1], [0, .5]],
      rectangle: [[0, 0], [1, 0], [1, 1], [0, 1]],
      parallelogram: [[.25, 0], [1, 0], [.75, 1], [0, 1]],
      trapezoid: [[.23, 0], [.77, 0], [1, 1], [0, 1]],
      quadrilateral: [[.18, 0], [1, .26], [.74, 1], [0, .77]]
    };
    const vertices = polygons[kind === 'square' ? 'rectangle' : kind];
    if (vertices) return [...vertices, vertices[0]].map(([x, y]) => ({ x, y }));
    const edges = kind === 'star' ? 10 : (kind === 'circle' || kind === 'oval') ? 64 : polygonNames.indexOf(kind) + 5;
    return Array.from({ length: edges + 1 }, (_, i) => {
      const angle = i / edges * Math.PI * 2 - Math.PI / 2;
      const radius = kind === 'star' && i % 2 ? .22 : .5;
      return { x: .5 + radius * Math.cos(angle), y: .5 + radius * Math.sin(angle) };
    });
  }

  function shapeAspect(kind) {
    if (kind === 'line' || kind === 'arrow' || kind === 'doubleArrow') return 2.6;
    if (['rectangle', 'parallelogram', 'trapezoid', 'quadrilateral', 'oval'].includes(kind)) return 1.45;
    return 1;
  }

  function insertShape(kind) {
    if (!Object.hasOwn(shapeNames, kind)) return;
    const aspect = shapeAspect(kind);
    const [start, end] = itemBox(contextAnchor, 110 * Math.min(aspect, 1.3), 110 / Math.max(1, aspect / 1.3)).map(pixels);
    const points = defaultShapeOutline(kind).map(({ x, y }) =>
      ({ x: start.x + x * (end.x - start.x), y: start.y + y * (end.y - start.y) }));
    const shape = { tool: 'pen', width: settings.pen.width, color: inkColorFor('pen'), opacity: settings.pen.opacity, shape: kind, points: points.map(normalized) };
    selectInsertedItem(contextAnchor);
    commitBoardEdit(inkKey(), [...history(), shape], [shape]);
  }

  function renderShapeMenu() {
    const grid = find('.lui-shape-grid');
    grid.innerHTML = Object.entries(shapeNames).map(([kind, name]) =>
      `<button type="button" data-insert-shape="${kind}"><canvas width="62" height="42" aria-hidden="true"></canvas>${name}</button>`).join('');
    for (const button of grid.children) {
      const kind = button.dataset.insertShape;
      const context = button.firstElementChild.getContext('2d');
      const width = Math.min(52, 31 * shapeAspect(kind)), height = width / shapeAspect(kind);
      context.strokeStyle = getComputedStyle(button).color;
      context.lineJoin = context.lineCap = 'round';
      context.lineWidth = 2.8;
      context.beginPath();
      if (kind === 'circle' || kind === 'oval') context.ellipse(31, 21, width / 2, height / 2, 0, 0, 2 * Math.PI);
      else defaultShapeOutline(kind).forEach(({ x, y }, i) => {
          context[i ? 'lineTo' : 'moveTo']((62 - width) / 2 + x * width, (42 - height) / 2 + y * height);
        });
      context.stroke();
    }
  }

  const handwritingTemplates = [
    ['0', '5,0 8,1 10,4 10,10 8,13 5,14 2,13 0,10 0,4 2,1 5,0'],
    ['0', '4,0 7,2 8,6 8,13 7,17 4,20 1,18 0,13 0,7 1,3 4,0'],
    ['0', '5,0 8,1 10,4 10,10 8,13 5,14|5,14 2,13 0,10 0,4 2,1 5,0'],
    ['1', '5,0 5,14'], ['1', '1,4 5,0 5,14'],
    ['2', '0,3 2,1 5,0 8,1 9,4 8,6 0,14 10,14'],
    ['2', '0,4 2,1 6,0 10,2 12,5 12,7 10,11 7,15 4,19 0,21 6,20 13,21'],
    ['2', '0,2 3,0 8,0 10,1 11,4 10,6 4,10 1,11 6,12 12,12'],
    ['2', '0,3 2,1 5,0 8,1 9,4 8,6 0,14|0,14 5,13 10,14'],
    ['3', '0,1 6,0 9,3 8,5 4,7 8,8 10,11 8,14 3,15 0,13'],
    ['4', '7,0 0,9 11,9|8,0 8,14'], ['4', '1,0 0,9 10,9|7,0 7,14'],
    ['5', '10,0 1,0 0,6 5,6 8,7 10,10 8,13 5,14 0,13'],
    ['6', '8,1 5,0 2,2 0,6 0,10 2,13 5,14 8,12 9,9 7,7 3,7 0,9'],
    ['7', '0,0 10,0 4,14'],
    ['8', '5,7 2,5 1,3 3,0 7,0 9,3 8,5 5,7 2,9 0,11 2,14 8,14 10,11 8,9 5,7'],
    ['9', '10,6 8,9 4,9 1,7 0,4 2,1 5,0 8,1 10,4 10,8 8,12 4,14'],
    ['+', '0,5 10,5|5,0 5,10'], ['-', '0,5 10,5'],
    ['=', '0,3 10,3|0,7 10,7'], ['=', '0,3 12,4|0,7 12,8'],
    ['=', '0,3 6,2 14,2|3,9 10,9 15,8'],
    ['/', '0,14 8,0'], ['/', '0,14 5,0'],
    ['<', '10,0 0,6 10,12'], ['>', '0,0 10,6 0,12'],
    ['\\pm', '0,4 12,4|6,0 6,8|0,11 12,11'],
    ['\\div', '0,6 12,6|6,1|6,11'],
    ['\\neq', '0,4 12,4|0,8 12,8|3,12 9,0'],
    ['(', '6,0 3,3 2,7 3,11 6,14'], [')', '0,0 3,3 4,7 3,11 0,14'],
    ['x', '0,0 10,10|10,0 0,10'], ['x', '1,0 4,5 9,10|9,0 5,4 0,10'],
    ['y', '0,0 3,6 6,8|10,0 6,9 2,16'], ['y', '0,0 1,6 4,8 7,6 9,0 7,11 4,16 1,15'],
    ['z', '0,0 10,0 0,11 10,11'],
    ['a', '8,1 3,0 0,4 0,8 3,10 7,8 9,1 8,8 10,10'],
    ['b', '1,0 1,15 1,9 4,6 8,6 10,9 9,13 6,15 1,15'],
    ['c', '10,1 6,0 2,2 0,5 2,9 6,11 10,10'],
    ['d', '8,6 4,6 1,9 0,12 2,15 6,15 9,11 10,0 9,15'],
    ['f', '10,0 7,0 4,2 3,6 3,16|0,7 8,7'],
    ['i', '3,5 3,14|3,0'],
    ['k', '1,0 1,15|10,5 1,11 10,15'],
    ['l', '3,0 2,10 3,14 6,15'],
    ['m', '0,11 0,1 0,7 3,1 6,1 7,4 7,11 7,6 10,1 13,1 15,4 15,11'],
    ['n', '0,11 0,1 0,7 3,1 7,0 10,3 10,11'],
    ['p', '1,16 1,0 1,5 5,1 9,3 10,6 8,9 5,10 1,8'],
    ['r', '1,11 1,1 1,6 4,2 8,1'],
    ['s', '10,1 6,0 2,1 1,4 3,5 8,6 10,8 8,11 3,11 0,9'],
    ['S', '12,1 8,0 4,1 2,3 2,5 5,8 9,10 11,13 10,16 7,18 3,19 0,17'],
    ['S', '17,0 11,0 7,1 4,4 5,6 10,10 15,14 16,16 14,19 10,21 5,21 0,20'],
    ['A', '0,16 3,7 7,0 10,7 13,16|3,10 10,10'],
    ['A', '0,19 2,10 5,0 7,7 8,17|1,11 7,11'],
    ['A', '0,18 3,8 8,0|8,1 10,8 12,16|2,11 11,10'],
    ['A', '0,17 5,6 7,0|7,0 10,7 15,17|3,11 12,11'],
    ['B', '0,2 0,19|1,0 5,1 9,3 11,5 10,8 8,10 3,11 7,11 9,13 9,16 6,18 0,19'],
    ['B', '1,0 1,10 0,22|2,2 6,2 8,2 9,4 9,7 7,9 2,12 6,11 8,11 10,13 11,16 9,18 6,20 0,21'],
    ['B', '0,0 0,16|0,0 4,0 8,2 9,5 7,7 0,8|0,8 6,8 10,11 9,14 6,16 0,16'],
    ['B', '0,17 0,0 4,0 8,1 11,4 9,7 1,8 7,8 11,11 10,14 7,16 0,17'],
    ['t', '5,0 4,7 4,13 7,15|0,6 10,6'],
    ['u', '0,0 0,8 3,12 6,12 10,7 10,0 10,12'],
    ['v', '0,0 5,11 11,0'],
    ['\\pi', '0,2 14,2|4,2 4,11|10,2 10,11'],
    ['\\theta', '5,0 8,1 10,5 10,10 8,14 5,15 2,14 0,10 0,5 2,1 5,0|1,7 9,7'],
    ['\\int', '9,0 6,0 5,3 4,7 4,12 3,15 0,16']
  ];

  function mathPointCloud(paths) {
    const bounds = pointBounds(paths.flat());
    const scale = Math.max(bounds.width, bounds.height) || 1;
    const centerX = (bounds.left + bounds.right) / 2;
    const centerY = (bounds.top + bounds.bottom) / 2;
    return paths.flatMap((path) => {
      const { width, height } = pointBounds(path);
      const count = clamp(Math.ceil(Math.hypot(width, height) / scale * 26), 2, 28);
      return sampleByLength(path, count).map(({ x, y }) => ({ x: (x - centerX) / scale, y: (y - centerY) / scale }));
    });
  }

  const mathTemplates = handwritingTemplates.map(([symbol, path]) => {
    const strokes = path.split('|').map((line) => line.split(' ').map((point) => {
      const [x, y] = point.split(',').map(Number);
      return { x, y };
    }));
    return { symbol, strokes, count: strokes.length, points: mathPointCloud(strokes) };
  });

  function nearestAverage(from, to) {
    let sum = 0;
    for (const point of from) {
      let nearest = Infinity;
      for (const sample of to) nearest = Math.min(nearest, distance(sample, point));
      sum += nearest;
    }
    return sum / from.length;
  }

  function equationLine(path) {
    const start = path[0], end = path.at(-1);
    const x = end.x - start.x, y = end.y - start.y;
    const length = Math.hypot(x, y);
    if (length < 6 || path.some((point) => distanceToSegment(point, start, end) > Math.max(1.4, length * .12))) return null;
    const axis = Math.abs(y) <= Math.abs(x) * .29 ? 'horizontal' : Math.abs(x) <= Math.abs(y) * .28 ? 'vertical' : null;
    return { start, x, y, length, axis, bounds: pointBounds(path) };
  }

  function equationOperator(lines) {
    if (lines.length === 1) return lines[0]?.axis === 'horizontal' ? '-' : null;
    if (lines.length !== 2 || lines.some((line) => !line?.axis)) return null;
    const [first, second] = lines;
    if (first.axis === 'horizontal' && second.axis === 'horizontal') {
      const a = first.bounds, b = second.bounds;
      const width = (a.width + b.width) / 2;
      const overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const separation = Math.abs((a.top + a.bottom - b.top - b.bottom) / 2);
      const angleError = Math.abs(first.x * second.y - first.y * second.x) / (first.length * second.length);
      return Math.min(a.width, b.width) >= width * .73 && overlap >= width * .64
        && separation >= Math.max(2, width * .15) && separation <= width
        && angleError <= .20 ? '=' : null;
    }
    if (first.axis === second.axis) return null;
    const [across, down] = first.axis === 'horizontal' ? lines : lines.toReversed();
    if (Math.min(across.length, down.length) < Math.max(across.length, down.length) * .43) return null;
    const x = down.start.x - across.start.x, y = down.start.y - across.start.y;
    const cross = across.x * down.y - across.y * down.x;
    const horizontalPosition = (x * down.y - y * down.x) / cross;
    const verticalPosition = (x * across.y - y * across.x) / cross;
    return horizontalPosition >= .26 && horizontalPosition <= .74 && verticalPosition >= .25 && verticalPosition <= .75 ? '+' : null;
  }

  function hasCapitalA(paths, lines, bounds) {
    if (paths.length < 2 || paths.length > 3 || bounds.height < bounds.width * .86) return false;
    const barIndex = lines.findIndex((line) => line?.axis === 'horizontal' && line.bounds.width >= bounds.width * .32);
    if (barIndex < 0) return false;
    const legs = paths.filter((_, i) => i !== barIndex).flat();
    const apex = legs.reduce((highest, point) => point.y < highest.y ? point : highest, legs[0]);
    const lower = legs.filter((point) => point.y > bounds.top + bounds.height * .72);
    if (lower.length < 2) return false;
    const left = lower.reduce((best, point) => point.x < best.x ? point : best);
    const right = lower.reduce((best, point) => point.x > best.x ? point : best);
    const feet = right.x - left.x;
    if (feet < bounds.width * .56 || apex.x - left.x < feet * .08 || right.x - apex.x < feet * .08) return false;
    const bar = lines[barIndex].bounds;
    const barY = (bar.top + bar.bottom) / 2;
    const barPosition = (barY - apex.y) / bounds.height;
    if (barPosition < .33 || barPosition > .78) return false;
    const xAtBar = (foot) => apex.x + (foot.x - apex.x) * (barY - apex.y) / (foot.y - apex.y);
    const xLeft = xAtBar(left), xRight = xAtBar(right);
    if (Math.min(bar.right, xRight) - Math.max(bar.left, xLeft) < (xRight - xLeft) * .51) return false;
    const error = Math.max(2, bounds.height * .105);
    return legs.filter((point) => Math.min(distanceToSegment(point, apex, left), distanceToSegment(point, apex, right)) <= error).length >= legs.length * .90;
  }

  function hasZeroLoop(paths, bounds) {
    if (paths.length > 2 || Math.min(bounds.width, bounds.height) < Math.max(bounds.width, bounds.height) * .18) return false;
    const { left, top, width, height } = bounds;
    const unit = (path) => path.map((point) => ({ x: (point.x - left) / width - .5, y: (point.y - top) / height - .5 }));
    const [first, second] = paths.map(unit);
    let outline = first;
    if (second) {
      const rest = distance(first.at(-1), second[0]) <= distance(first.at(-1), second.at(-1)) ? second : second.toReversed();
      if (distance(first.at(-1), rest[0]) > .30) return false;
      outline = [...first, ...rest];
    }
    if (distance(outline[0], outline.at(-1)) > .33) return false;
    let sweep = 0, travel = 0;
    for (let i = 1; i < outline.length; i++) {
      const a = outline[i - 1], b = outline[i];
      const angle = Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y);
      sweep += angle;
      travel += Math.abs(angle);
    }
    return Math.abs(sweep) >= Math.PI * 1.65 && Math.abs(sweep) <= Math.PI * 2.34 && travel - Math.abs(sweep) <= .9;
  }

  function hasNotEqualStroke(lines) {
    if (lines.length !== 3 || lines.some((line) => !line)) return false;
    const bars = lines.filter(({ axis }) => axis === 'horizontal');
    const slash = lines.find((line) => line.axis === null && line.x * line.y < 0);
    if (!slash || equationOperator(bars) !== '=') return false;
    return bars.every(({ bounds }) => {
      const y = (bounds.top + bounds.bottom) / 2;
      const t = (y - slash.start.y) / slash.y;
      const x = slash.start.x + slash.x * t;
      return t >= 0 && t <= 1 && x >= bounds.left + bounds.width * .12 && x <= bounds.right - bounds.width * .12;
    });
  }

  function hasSummationCorners(paths, bounds) {
    const { left, top, width, height } = bounds;
    if (paths.length > 2 || Math.min(width, height) < 12 || width / height < .38 || width / height > 1.35) return false;
    const [first, second] = paths;
    let outline = first;
    if (second) {
      const gap = (point) => Math.min(distance(point, second[0]), distance(point, second.at(-1)));
      const front = gap(first[0]) < gap(first.at(-1)) ? first.toReversed() : first;
      const end = front.at(-1);
      if (gap(end) > Math.max(width, height) * .12) return false;
      const back = distance(end, second[0]) <= distance(end, second.at(-1)) ? second : second.toReversed();
      outline = [...front, ...back];
    }
    let corners = simplifyPath(outline, Math.max(2, Math.max(width, height) * .068));
    if (corners.length !== 5) return false;
    if (corners[0].y > corners.at(-1).y) corners = corners.toReversed();
    const [topRight, topLeft, middle, bottomLeft, bottomRight] = corners;
    return [topRight, middle, bottomRight].every(({ x }) => x >= left + width * .61)
      && [topLeft, bottomLeft].every(({ x }) => x <= left + width * .31)
      && [topRight, topLeft].every(({ y }) => y <= top + height * .25)
      && [bottomLeft, bottomRight].every(({ y }) => y >= top + height * .78)
      && middle.y >= top + height * .32 && middle.y <= top + height * .70;
  }

  function matchGlyph(paths) {
    const bounds = pointBounds(paths.flat());
    if (Math.max(bounds.width, bounds.height) < 6) return { ...bounds, latex: '.', score: 0 };
    const lines = paths.map(equationLine);
    const operator = equationOperator(lines);
    if (operator) return { ...bounds, latex: operator, score: .005 };
    if (hasSummationCorners(paths, bounds)) return { ...bounds, latex: '\\sum', score: .022 };
    const capitalA = hasCapitalA(paths, lines, bounds);
    const zeroLoop = hasZeroLoop(paths, bounds);
    const notEqual = hasNotEqualStroke(lines);
    const cloud = mathPointCloud(paths);
    const ranking = mathTemplates.filter(({ symbol }) =>
      (symbol !== 'A' || capitalA) && (symbol !== '0' || zeroLoop) && (symbol !== '\\neq' || notEqual)
    ).map((template) => ({
      symbol: template.symbol, template,
      score: (nearestAverage(cloud, template.points) + nearestAverage(template.points, cloud)) / 2
        + .055 * Math.abs(paths.length - template.count)
    })).sort((a, b) => a.score - b.score);
    refineGlyphRanking(paths, ranking);
    const [best] = ranking;
    const family = best.symbol.toLowerCase();
    const next = ranking.find(({ symbol }) => symbol.toLowerCase() !== family);
    if (best.score > .135 || next.score - best.score < .011) return { ...bounds, latex: '?', score: .14 };
    const otherCase = ranking.find(({ symbol, score }) =>
      symbol !== best.symbol && symbol.toLowerCase() === family && score - best.score <= .035);
    return { ...bounds, latex: best.symbol, score: best.score, otherCase: otherCase?.symbol };
  }

  function refineGlyphRanking(paths, ranking) {
    const first = ranking[0];
    const alternative = ranking.find(({ symbol }) => symbol.toLowerCase() !== first.symbol.toLowerCase());
    if (!alternative || alternative.score - first.score > .022) return;
    const shortlist = ranking.slice(0, 8).filter(({ score }) => score <= Math.min(.16, ranking[0].score + .055));
    if (shortlist.length < 2) return;
    const candidate = qDollar.prepare(paths);
    if (!candidate) return;
    for (const match of shortlist) {
      const template = match.template;
      if (template.strokeCloud === undefined) template.strokeCloud = qDollar.prepare(template.strokes);
      if (!template.strokeCloud) continue;
      const error = qDollar.error(candidate, template.strokeCloud);
      match.score += clamp((error - match.score) * .12, -.008, .008);
    }
    ranking.sort((a, b) => a.score - b.score);
  }

  function relatedInk(a, b) {
    const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    const minWidth = Math.min(a.width, b.width), minHeight = Math.min(a.height, b.height);
    const crossed = overlapX >= minWidth * .29 && overlapY >= minHeight * .19;
    const flatA = a.width >= 6 && a.height <= a.width * .29;
    const flatB = b.width >= 6 && b.height <= b.width * .29;
    const stacked = flatA && flatB && overlapX > minWidth * .65 && overlapY >= -(a.width + b.width) / 2;
    const smallA = Math.max(a.width, a.height) < 6, smallB = Math.max(b.width, b.height) < 6;
    const other = smallA ? b : a;
    const dot = smallA !== smallB && overlapX >= -1.5 && overlapY > -Math.max(other.width, other.height) * .67
      && (flatA || flatB || other.height > Math.max(other.width * 1.6, 7));
    if (crossed || stacked || dot) return true;
    const gap = clamp(Math.max(a.height, b.height) * .14, 3, 13);
    if (overlapX < -gap || overlapY < -gap) return false;
    const reaches = (path, target) => [path[0], path.at(-1)].some((point) =>
      target.some((end, i) => i > 0 && distanceToSegment(point, target[i - 1], end) <= gap));
    return reaches(a.path, b.path) || reaches(b.path, a.path);
  }

  function handwritingGroups(boxes) {
    const ordered = boxes.toSorted((a, b) => a.left - b.left);
    const partition = Array(ordered.length + 1);
    partition[ordered.length] = { cost: 0 };
    // Score splits and combinations together so a nearby operator can keep its own strokes.
    for (let i = ordered.length - 1; i >= 0; i--) {
      const parts = [];
      let best;
      for (let j = i; j < Math.min(ordered.length, i + 5); j++) {
        const next = ordered[j];
        if (parts.length && !parts.some((part) => relatedInk(part, next))) break;
        parts.push(next);
        const glyph = matchGlyph(parts.map(({ path }) => path));
        if (glyph.latex === '?' && parts.length > 1) continue;
        const cost = glyph.score + .087 + partition[j + 1].cost;
        if (!best || cost < best.cost) best = { cost, glyph, next: j + 1 };
      }
      partition[i] = best;
    }
    const glyphs = [];
    for (let i = 0; i < ordered.length; i = partition[i].next) glyphs.push(partition[i].glyph);
    const capitals = glyphs.filter(({ latex, otherCase }) => /^[A-Z]$/.test(latex) && !otherCase);
    for (const glyph of glyphs) {
      if (!glyph.otherCase) continue;
      const nearby = capitals.filter((capital) => Math.abs(capital.bottom - glyph.bottom) <= capital.height * .36
        && Math.abs(capital.left - glyph.left) <= capital.height * 4);
      if (!nearby.length) continue;
      const height = nearby.reduce((sum, capital) => sum + capital.height, 0) / nearby.length;
      glyph.latex = glyph.height >= height * .68 ? glyph.latex.toUpperCase() : glyph.latex.toLowerCase();
    }
    return glyphs;
  }

  function handwritingFraction(parts, depth) {
    for (const bar of parts.toSorted((a, b) => b.width - a.width)) {
      if (bar.width < 18 || bar.height > bar.width * .14) continue;
      const y = (bar.top + bar.bottom) / 2;
      const inside = parts.filter((part) => part !== bar && part.left >= bar.left - 2 && part.right <= bar.right + 2
        && Math.abs((part.top + part.bottom) / 2 - y) < Math.max(15, bar.width * .84));
      const above = inside.filter((part) => part.bottom < y - 2);
      const below = inside.filter((part) => part.top > y + 2);
      if (!above.length || !below.length || above.length + below.length !== inside.length) continue;
      const numerator = handwritingLayout(above, depth + 1);
      const denominator = handwritingLayout(below, depth + 1);
      if (![numerator, denominator].every((value) => /[a-z0-9]/i.test(value))) continue;
      return { components: [bar, ...inside], latex: `\\frac{${numerator}}{${denominator}}` };
    }
    return null;
  }

  function handwritingLayout(boxes, depth = 0) {
    const atoms = [];
    let remaining = boxes;
    if (depth < 3) {
      let fraction = handwritingFraction(remaining, depth);
      while (fraction) {
        const { components, latex } = fraction;
        atoms.push({ ...pointBounds(components.flatMap(({ path }) => path)), latex });
        remaining = remaining.filter((part) => !components.includes(part));
        fraction = handwritingFraction(remaining, depth);
      }
    }
    atoms.push(...handwritingGroups(remaining));
    atoms.sort((a, b) => a.left - b.left || a.top - b.top);
    const operators = new Set(['+', '-', '=', '<', '>', '/', '(', ')', '\\pm', '\\div', '\\neq']);
    const baseline = [];
    for (const [i, atom] of atoms.entries()) {
      const base = baseline.at(-1);
      const nearby = base && !operators.has(base.latex) && !operators.has(atom.latex) && atom.latex !== '.' && base.height >= 10
        && atom.left >= base.left + base.width * .46 && atom.left - (base.scriptEnd ?? base.right) <= Math.max(11, base.height * .55)
        && atom.height <= base.height * .83;
      const raised = nearby && atom.bottom <= base.top + base.height * .60;
      const lowered = nearby && atom.top >= base.top + base.height * .61 && atom.bottom >= base.bottom + base.height * .10;
      if (raised || lowered) {
        const key = raised ? 'sup' : 'sub';
        base[key] = [...(base[key] || []), atom.latex];
        base.scriptEnd = atom.right;
      } else {
        if (atom.latex === 'x' && /^[0-9]$/.test(base?.latex) && /^[0-9]$/.test(atoms[i + 1]?.latex)
          && atom.left - base.right > 2 && atoms[i + 1].left - atom.right > 2) atom.latex = '\\times';
        baseline.push(atom);
      }
    }
    return baseline.map(({ latex, sub, sup }) => latex
      + (sub ? `_{${sub.join(' ')}}` : '')
      + (sup ? `^{${sup.join(' ')}}` : '')).join(' ');
  }

  function visibleInkPaths(stroke, masks) {
    const points = stroke.points.map((point) => ({ ...pixels(point), time: point.time }));
    const cuts = [...(stroke.erasures || []), ...(masks || [])].map((mask) => {
      const path = mask.points.map(pixels);
      return { path, bounds: pointBounds(path), radius: mask.width / 2 };
    });
    if (!cuts.length) return [points];
    const length = points.reduce((sum, point, i) => sum + (i ? distance(point, points[i - 1]) : 0), 0);
    const count = clamp(Math.ceil(length / 2) + 1, 2, 600);
    const samples = sampleByLength(points, count);
    const paths = [];
    let start = 0;
    let interrupted = false;
    for (const [i, point] of samples.entries()) {
      const erased = cuts.some(({ path, bounds, radius }) => {
        if (point.x < bounds.left - radius || point.x > bounds.right + radius
          || point.y < bounds.top - radius || point.y > bounds.bottom + radius) return false;
        return path.some((a, j) => distanceToSegment(point, a, path[j + 1] || a) <= radius);
      });
      if (!erased) continue;
      interrupted = true;
      if (i > start) paths.push(samples.slice(start, i));
      start = i + 1;
    }
    if (!interrupted) return [points];
    if (start < samples.length) paths.push(samples.slice(start));
    const stride = length / (count - 1);
    return paths.filter((path) => (path.length - 1) * stride >= Math.max(3, (stroke.width ?? 0) * .6));
  }

  function suggestEquation(strokes, masks = new Map()) {
    if (strokes.length === 1 && strokes[0].object === 'equation') return latexSource(strokes[0].source);
    if (strokes.length > 100) return '';
    const boxes = strokes.filter((stroke) => stroke.opacity !== 0)
      .flatMap((stroke) => visibleInkPaths(stroke, masks.get(stroke)))
      .map((points) => ({ ...pointBounds(points), path: points.length > 72 ? sampleByLength(points, 72) : points }));
    if (boxes.length > 100) return '';
    const source = handwritingLayout(boxes);
    return source.replace(/[\s?]/g, '') ? source : '';
  }

  let ink2TexWorker;
  let ink2TexReady = false;
  let nextInk2TexRequest = 0;
  const ink2TexRequests = new Map();

  function resetInk2Tex(error) {
    ink2TexWorker?.terminate();
    ink2TexWorker = null;
    ink2TexReady = false;
    for (const request of ink2TexRequests.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    ink2TexRequests.clear();
  }

  function recognizeWithInk2Tex(paths) {
    if (!ink2TexWorker) {
      ink2TexWorker = new Worker('./ink2tex/worker.js');
      ink2TexWorker.onmessage = ({ data }) => {
        const request = ink2TexRequests.get(data.id);
        if (!request) return;
        clearTimeout(request.timer);
        ink2TexRequests.delete(data.id);
        if (data.error) request.reject(new Error(data.error));
        else {
          ink2TexReady = true;
          request.resolve(data.latex);
        }
      };
      ink2TexWorker.onerror = () => resetInk2Tex(new Error('Ink2TeX could not start.'));
    }
    const id = ++nextInk2TexRequest;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => resetInk2Tex(new Error('Ink2TeX timed out.')), 20000);
      ink2TexRequests.set(id, { resolve, reject, timer });
      ink2TexWorker.postMessage({ id, paths });
    });
  }

  async function suggestWithInk2Tex(edit, masks) {
    const hint = find('.lui-equation-hint');
    const isCurrent = () => equationDialog.open && equationEdit === edit;
    const useBoardSuggestion = () => {
      if (!edit.userEdited) {
        equationInput.value = suggestEquation(edit.strokes, masks);
        renderEquationPreview();
      }
    };
    try {
      const paths = edit.strokes.flatMap((stroke) => visibleInkPaths(stroke, masks.get(stroke)));
      if (!paths.length || paths.reduce((count, path) => count + path.length, 0) > 4608) {
        hint.textContent = paths.length ? 'Ink2TeX works best with one short equation. Review the built-in suggestion.'
          : 'Select visible handwriting to use Ink2TeX.';
        useBoardSuggestion();
        return;
      }
      hint.textContent = ink2TexReady ? 'Ink2TeX is reading the selected ink…' : 'Loading Ink2TeX locally…';
      const source = latexSource(await recognizeWithInk2Tex(paths));
      if (!isCurrent()) return;
      if (edit.userEdited) {
        hint.textContent = 'Review your LaTeX before replacing the selection.';
        return;
      }
      if (!source || source.length > equationInput.maxLength) {
        hint.textContent = 'Ink2TeX could not read this selection. Review the built-in suggestion.';
        useBoardSuggestion();
        return;
      }
      equationInput.value = source;
      hint.textContent = 'Ink2TeX suggestion · Review the LaTeX before replacing the ink.';
      renderEquationPreview();
    } catch {
      if (!isCurrent()) return;
      hint.textContent = 'Ink2TeX is unavailable. Review the built-in suggestion or enter LaTeX.';
      useBoardSuggestion();
    }
  }

  async function renderEquationPreview() {
    const source = latexSource(equationInput.value);
    const version = ++equationRenderVersion;
    const preview = find('.lui-equation-preview');
    const message = find('#lui-equation-message');
    const confirm = find('[data-action="confirm-equation"]');
    equationPreview = null;
    confirm.disabled = true;
    equationInput.removeAttribute('aria-invalid');
    message.hidden = !source;
    message.textContent = source ? 'Rendering LaTeX…' : '';
    if (!source) {
      preview.replaceChildren();
      return;
    }
    try {
      const math = await loadMathRenderer();
      if (version !== equationRenderVersion || !equationDialog.open) return;
      const svg = equationSvg(math, source);
      if (svg) {
        preview.replaceChildren(svg);
        equationPreview = { source, svg };
        message.hidden = true;
        confirm.disabled = false;
      } else {
        preview.replaceChildren();
        message.textContent = 'Check the LaTeX syntax.';
        equationInput.setAttribute('aria-invalid', 'true');
      }
    } catch {
      if (version !== equationRenderVersion || !equationDialog.open) return;
      preview.replaceChildren();
      message.textContent = 'Could not load the LaTeX renderer. Edit the source to retry.';
    }
  }

  function openEquationDialog(strokes, target = null) {
    if (equationDialog.open || (target ? target.key !== inkKey() : !strokes.length)) return;
    const original = strokes.length === 1 && strokes[0].object === 'equation' ? strokes[0] : null;
    const converting = !target && !original;
    const masks = converting ? subsequentErasures(history(), strokes) : null;
    const useInk2Tex = converting && ink2TexPreview;
    const source = original ? original.source : converting && !useInk2Tex ? suggestEquation(strokes, masks) : '';
    equationEdit = { key: inkKey(), strokes, original, target, userEdited: false };
    find('#lui-equation-title').textContent = original ? 'Edit equation' : target ? 'Insert equation' : 'Convert to Equation';
    find('[data-action="confirm-equation"]').textContent = original ? 'Apply' : target ? 'Insert' : 'Replace selection';
    const hint = find('.lui-equation-hint');
    hint.hidden = !converting;
    hint.textContent = source.includes('?') ? 'Review the suggested LaTeX. Replace each ? with the intended symbol.'
      : source ? 'Review or edit the suggested LaTeX.' : 'Enter the LaTeX for the selected ink.';
    equationInput.value = source;
    find('.lui-equation-preview').replaceChildren();
    setPanel(null);
    window.lecturePanels.showDialog(equationDialog);
    equationInput.focus();
    renderEquationPreview();
    if (useInk2Tex) void suggestWithInk2Tex(equationEdit, masks);
  }

  function confirmEquation() {
    const source = latexSource(equationInput.value);
    if (!equationEdit || equationPreview?.source !== source) return;
    const { key, strokes, original, target } = equationEdit;
    const entries = boardInk.get(key) || [];
    if (key !== inkKey() || !strokes.every(stroke => entries.includes(stroke))) return;
    if (source === original?.source) { equationDialog.close(); return; }
    const { svg } = equationPreview;
    let equation;
    if (original) {
      equation = { ...original, source };
    } else {
      const bounds = strokes.length ? pointBounds(strokes.flatMap(stroke => stroke.points)) : null;
      const fontSize = bounds ? clamp(bounds.height * canvasSize.height * .64, 17, 28) : defaultTextFormat.fontSize;
      const geometry = svg.viewBox.baseVal;
      const height = clamp(geometry.height / 1000 * fontSize + 10, 28, 160);
      const width = geometry.width / geometry.height * (height - 8) + 8;
      equation = {
        tool: 'pen', object: 'equation', source, width: 1, opacity: 100, color: strokes[0]?.color ?? inkColorFor('pen'),
        points: itemBox(target || {x: bounds.left, y: bounds.top}, width, height)
      };
    }
    let next;
    if (target) {
      selectInsertedItem(target);
      next = [...entries, equation];
    } else {
      next = replaceSelectionWith(entries, strokes, equation);
    }
    equationImage(source, paletteColor(equation.color), svg);
    commitBoardEdit(key, next, [equation]);
    equationDialog.close();
    boardStatus(original ? 'Equation updated' : 'Equation placed');
  }

  function replaceSelectionWith(entries, strokes, item) {
    const selection = new Set(strokes);
    const last = entries.findLastIndex(stroke => selection.has(stroke));
    return entries.flatMap((stroke, i) => i === last ? [item] : selection.has(stroke) ? [] : [stroke]);
  }

  function convertHandwritingToText() {
    const key = inkKey();
    const sources = textRecognitionSources();
    const masks = subsequentErasures(history(), sources);
    const visible = sources.map(stroke => ({stroke, paths:visibleInkPaths(stroke, masks.get(stroke))}))
      .filter(entry => entry.paths.length);
    setPanel(null);
    if (!visible.length) return boardStatus('Select visible handwriting to convert.');
    const strokes = visible.map(entry => entry.stroke);
    const paths = visible.flatMap(entry => entry.paths);
    const bounds = pointBounds(strokes.flatMap(stroke => stroke.points));
    window.lectureHandwriting.open(paths, richText.limit, text => {
      const entries = history();
      if (key !== inkKey() || !strokes.every(stroke => entries.includes(stroke))) return;
      const format = {...defaultTextFormat, font:normalizeTextFont(systemFont(defaultTextFormat.font)), color:defaultTextFormat.color ?? strokes[0].color};
      const width = Math.max(format.fontSize * 4, bounds.width * canvasSize.width);
      const points = textLayoutPoints({x:bounds.left, y:bounds.top}, width, text, format);
      const item = {tool:'pen', object:'text', textBox:true, opacity:100, width:1, ...format, text, points};
      commitBoardEdit(key, replaceSelectionWith(entries, strokes, item), [item]);
      boardStatus('Handwriting converted to text');
    });
  }

  const graphemeSegments = new Intl.Segmenter();
  const textWords = new Intl.Segmenter(undefined, { granularity: 'word' });
  const wrappedTextCache = new WeakMap();
  const fontFamily = (font) => textFonts[normalizeTextFont(font)][1];
  const canvasTextFont = (size, { font, bold, italic }) =>
    `${italic === true ? 'italic ' : ''}${bold === true ? '700 ' : ''}${size}px ${fontFamily(font)}`;

  function wrapCanvasText(text, size, style, width) {
    if (style.boldRanges?.length) {
      return richText.layout(text, style, width, run => {
        probeInk.font = canvasTextFont(size, { ...style, bold:run.bold });
        return probeInk.measureText(run.text).width;
      });
    }
    probeInk.font = canvasTextFont(size, style);
    const measure = (line) => probeInk.measureText(line).width;
    return text.split('\n').flatMap((paragraph) => {
      const lines = [];
      let line = '';
      for (const { segment: word } of textWords.segment(paragraph.replaceAll('\t', '    '))) {
        if (line && measure(line + word) > width) {
          lines.push(line.trimEnd());
          line = '';
          if (!word.trim()) continue;
        }
        if (measure(word) <= width) {
          line += word;
          continue;
        }
        for (const { segment: character } of graphemeSegments.segment(word)) {
          if (line && measure(line + character) > width) {
            lines.push(line);
            line = '';
          }
          line += character;
        }
      }
      return [...lines, line];
    });
  }

  function canvasTextLines(item, width) {
    const cached = wrappedTextCache.get(item);
    if (cached?.width === width) return cached.lines;
    const lines = wrapCanvasText(item.text, item.fontSize, item, width);
    wrappedTextCache.set(item, { width, lines });
    return lines;
  }

  function canvasItemAt(point) {
    const entries = history();
    const legacyCuts = subsequentErasures(entries);
    let highlighter = null;
    const radius = deviceSettings.number('selectionHit') / canvasPage.zoom;
    for (let i = entries.length - 1; i >= 0; i--) {
      const item = entries[i];
      if (item.opacity <= 0) continue;
      if (item.object) {
        if (polygonContains(strokeOutline(item), point)) return item;
      } else if (erasableInk(item) && !(highlighter && item.tool === 'marker')) {
        const target = { stroke: item, bounds: eraserTargetBounds(item), cuts: legacyCuts.get(item) || [] };
        if (!probeEraseHit(target, point, point, radius)) continue;
        if (item.tool !== 'marker') return item;
        highlighter = item;
      }
    }
    return highlighter;
  }

  function selectAtPoint(event, editSelected = false) {
    const item = canvasItemAt(pixels(readInkPoint(event, world.getBoundingClientRect())));
    if (editSelected && item && selectedStrokes.length === 1 && selectedStrokes[0] === item) {
      if (item.object === 'text') return openInlineText({ key: inkKey() }, item);
      if (item.object === 'equation') return openEquationDialog([item]);
    }
    if (!item) return clearBoardSelection();
    setBoardSelection([item]);
    paintSelection();
    live.textContent = '1 selected.';
  }

  function editableInk(item) {
    return item.object !== 'image' && item.tool !== 'erase';
  }

  function replaceCanvasItems(key, replacements) {
    const entries = boardInk.get(key);
    if (!entries || key !== inkKey() || [...replacements.keys()].some((item) => !entries.includes(item))) return;
    commitBoardEdit(key, entries.map((item) => replacements.get(item) || item),
      selectedStrokes.map((item) => replacements.get(item) || item), true);
  }

  function selectedTextBox() {
    const [item] = selectedStrokes;
    return selectedStrokes.length === 1 && item.object === 'text' ? item : null;
  }

  function textFormatOf(item = {}) {
    return {
      font: normalizeTextFont(item.font), fontSize: item.fontSize > 0 ? item.fontSize : 24, color: item.color ?? null,
      bold: item.bold === true, boldRanges: item.boldRanges || [], italic: item.italic === true, underline: item.underline === true,
      alignment: normalizeTextAlignment(item.alignment)
    };
  }

  function textLayoutChanged(item, text, format) {
    return !item || text !== item.text || format.font !== normalizeTextFont(item.font) || format.fontSize !== item.fontSize
      || format.bold !== (item.bold === true) || format.italic !== (item.italic === true)
      || JSON.stringify(format.boldRanges || []) !== JSON.stringify(item.boldRanges || []);
  }

  const textBoxWidth = target => Math.min(360, (target.visibleWidth || canvasSize.width) * .86);

  function textLayoutPoints(anchor, width, text, format) {
    const availableWidth = Math.min(width, canvasSize.width * .96);
    const lines = wrapCanvasText(text, format.fontSize, format, Math.max(1, availableWidth - 14));
    return itemBox(anchor, availableWidth, Math.max(28, lines.length * format.fontSize * 1.25 + 14));
  }

  function renderTextFormatButtons(container, format) {
    for (const button of container.querySelectorAll('[data-text-style]')) {
      button.setAttribute('aria-pressed', String(format[button.dataset.textStyle]));
    }
    for (const button of container.querySelectorAll('[data-text-align]')) {
      button.setAttribute('aria-pressed', String(format.alignment === button.dataset.textAlign));
    }
  }

  function displayTextFormat(format) {
    textFont.value = format.font;
    if (!editingPropertyInput(textSize)) textSize.value = Math.max(1, Math.round(format.fontSize));
    const color = paletteColor(format.color);
    if (canvasPropertyEdit?.input !== textColor && textColor.value !== color) textColor.value = color;
    renderTextFormatButtons(inlineTextTools, format);
    if (inlineTextEdit) renderBoldState();
  }

  function renderBoldState() {
    if (!inlineTextEdit || inlineTextTools.hidden) return;
    const range = richText.selection(inlineTextInput,inlineTextEdit.bold);
    const bold = range && range[0] !== range[1] ? richText.coversBold(inlineTextEdit,...range)
      : inlineTextEdit.pendingBold ?? boldAtCaret(inlineTextEdit,range?.[0]);
    inlineTextTools.querySelector('[data-text-style="bold"]').setAttribute('aria-pressed', String(bold));
  }

  function boldAtCaret(edit, offset) {
    return offset ? richText.coversBold(edit,offset-1,offset) : edit.bold;
  }

  function toggleTextBold(fromKeyboard = false) {
    const edit = inlineTextEdit;
    if (!edit) {
      const item = selectedTextBox();
      if (item && !inlineTextTools.hidden) changeTextFormat({bold:!item.bold,boldRanges:[]});
      return;
    }
    const range = richText.selection(inlineTextInput,edit.bold) || edit.selection;
    if (range && range[0] !== range[1]) {
      edit.pendingBold = undefined;
      edit.boldRanges = richText.withBold(edit.text,edit,...range,!richText.coversBold(edit,...range));
      richText.write(inlineTextInput,edit.text,edit.bold,edit.boldRanges);
      inlineTextInput.focus({preventScroll:true});
      richText.select(inlineTextInput,...range);
    } else if (fromKeyboard) {
      edit.pendingBold = !(edit.pendingBold ?? boldAtCaret(edit,range?.[0]));
    } else {
      edit.bold = !edit.bold;
      edit.boldRanges = [];
      edit.pendingBold = undefined;
      richText.write(inlineTextInput,edit.text,edit.bold,edit.boldRanges);
      inlineTextInput.focus({preventScroll:true});
      richText.select(inlineTextInput,range?.[0] ?? edit.text.length);
    }
    renderInlineText();
  }

  function captureInlineText(event) {
    const edit = inlineTextEdit;
    if (!edit) return;
    const next = richText.read(inlineTextInput,edit.bold);
    const range = richText.selection(inlineTextInput,edit.bold);
    if (next.text.length > richText.limit) {
      next.text = next.text.slice(0,richText.limit);
      next.boldRanges = next.boldRanges.filter(run => run.start < richText.limit)
        .map(run => ({...run,end:Math.min(run.end,richText.limit)}));
      richText.write(inlineTextInput,next.text,edit.bold,next.boldRanges);
      richText.select(inlineTextInput,Math.min(range?.[0] ?? richText.limit,richText.limit));
    } else if (!event.isComposing && edit.pendingBold !== undefined && next.text !== edit.text) {
      let start = 0, end = next.text.length, previousEnd = edit.text.length;
      while (start < previousEnd && edit.text[start] === next.text[start]) start++;
      while (end > start && previousEnd > start && next.text[end-1] === edit.text[previousEnd-1]) { end--; previousEnd--; }
      if (end > start) {
        next.boldRanges = richText.withBold(next.text,{...edit,...next},start,end,edit.pendingBold);
        richText.write(inlineTextInput,next.text,edit.bold,next.boldRanges);
        richText.select(inlineTextInput,range?.[1] ?? end);
      }
    }
    Object.assign(edit,next);
    renderInlineText();
  }

  function editingPropertyInput(input) {
    return document.activeElement === input || numberDrag?.input === input || canvasPropertyEdit?.input === input;
  }

  function changeTextFormat(changes) {
    if (inlineTextEdit) {
      Object.assign(inlineTextEdit, changes);
      renderInlineText();
      return;
    }
    const item = selectedTextBox();
    if (!item || inlineTextTools.hidden) return;
    const updated = textFormatReplacement(item, changes);
    if (updated !== item) replaceCanvasItems(inkKey(), new Map([[item, updated]]));
  }

  function textFormatReplacement(item, changes) {
    const original = textFormatOf(item);
    if (Object.keys(changes).every((field) => changes[field] === original[field])) return item;
    const updated = { ...item, ...original, ...changes };
    if (textLayoutChanged(item, item.text, updated)) {
      updated.points = textLayoutPoints(item.points[0], pointBounds(item.points.map(pixels)).width, item.text, updated);
      updated.textBox = true;
    }
    return updated;
  }

  function openInlineText(target, item) {
    if (!target || target.key !== inkKey()) return;
    const box = item && pointBounds(item.points.map(pixels));
    const width = box ? box.width : textBoxWidth(target);
    if (item) setBoardSelection([item]);
    const format = item ? textFormatOf(item) : { ...defaultTextFormat, font:normalizeTextFont(systemFont(defaultTextFormat.font)) };
    inlineTextEdit = {
      ...format, key: target.key, item, text:item?.text || '', color: format.color ?? inkColorFor('pen'),
      width, anchor: item ? item.points[0] : itemBox(target, width, format.fontSize * 1.25 + 14)[0]
    };
    inlineTextBox.hidden = false;
    richText.write(inlineTextInput,inlineTextEdit.text,inlineTextEdit.bold,inlineTextEdit.boldRanges);
    setPanel(null);
    hideInkCursor();
    redrawInk();
    inlineTextInput.focus();
    richText.select(inlineTextInput,inlineTextEdit.text.length);
  }

  function positionCanvasTools(toolbar, anchor, gapAbove = 7) {
    const bounds = surface.getBoundingClientRect();
    const box = anchor.getBoundingClientRect();
    const { width, height } = toolbar.getBoundingClientRect();
    const viewport = window.visualViewport;
    const left = Math.max(bounds.left, viewport?.offsetLeft ?? 0) + 8;
    const right = Math.min(bounds.right, viewport ? viewport.offsetLeft + viewport.width : window.innerWidth) - width - 8;
    const x = clamp(box.left + (box.width - width) / 2, left, Math.max(left, right));
    const zoomBox = zoomControls.getBoundingClientRect();
    const footerTop = x < zoomBox.right + 8 && x + width > zoomBox.left - 8 ? zoomBox.top : bounds.bottom;
    const visibleTop = Math.max(bounds.top, viewport?.offsetTop ?? 0) + 8;
    const visibleBottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
    const bottom = Math.max(visibleTop, Math.min(bounds.bottom, visibleBottom, footerTop) - height - 8);
    const top = Math.min(bottom, Math.max(visibleTop, boardChrome.getBoundingClientRect().bottom + 7));
    const above = box.top - height - gapAbove;
    const below = box.bottom + 7;
    let y = clamp(above >= top || below > bottom ? above : below, top, bottom);
    if (anchor === selectionFrame) {
      const grips = [...anchor.querySelectorAll(selectionHandleSelector)].map(handle => handle.getBoundingClientRect())
        .filter(rect => x < rect.right && x + width > rect.left);
      const positions = [y, ...grips.flatMap(rect => [rect.top - height - 2, rect.bottom + 2])];
      const free = positions.filter(pos => pos >= top && pos <= bottom && grips.every(rect => pos + height <= rect.top || pos >= rect.bottom));
      if (free.length) y = free.reduce((best, pos) => Math.abs(pos - y) < Math.abs(best - y) ? pos : best);
    }
    toolbar.style.left = `${x - bounds.left}px`;
    toolbar.style.top = `${y - bounds.top}px`;
  }

  function positionSelectionTools() {
    if (!selectionPropertiesTrigger.hidden) positionCanvasTools(selectionPropertiesTrigger, selectionFrame, 40);
    if (!inlineTextTools.hidden) positionCanvasTools(inlineTextTools, inlineTextEdit ? inlineTextBox : selectionFrame, inlineTextEdit ? 7 : 40);
    if (!inkSelectionTools.hidden) positionCanvasTools(inkSelectionTools, selectionFrame, 40);
  }

  const equationAlignment = inlineTextTools.querySelector('[aria-label="Text alignment"]').cloneNode(true);
  equationAlignment.setAttribute('aria-label','Equation alignment');
  equationAlignment.hidden = true;
  inkSelectionTools.querySelector('.lui-property-commands').before(equationAlignment);

  function renderSelectionTools() {
    const available = !selectionFrame.hidden && !selectionFrame.hasAttribute('data-outside') && !selectionTransform && !openPanel;
    find('[data-action="board-arrange"]').hidden = !available || Boolean(inlineTextEdit);
    const item = available ? selectedTextBox() : null;
    const inkItems = available && !item ? selectedStrokes.filter(editableInk) : [];
    const format = inlineTextEdit || (selectionPropertiesOpen && item && textFormatOf(item));
    selectionPropertiesTrigger.hidden = Boolean(inlineTextEdit || selectionPropertiesOpen || (!item && !inkItems.length));
    if (!selectionPropertiesTrigger.hidden) selectionPropertiesTrigger.setAttribute('aria-controls', item ? inlineTextTools.id : inkSelectionTools.id);
    inlineTextTools.hidden = !format;
    deleteTextButton.hidden = !(inlineTextEdit?.item || item);
    editTextButton.hidden = !item || Boolean(inlineTextEdit);
    finishTextButton.hidden = !inlineTextEdit;
    hideTextProperties.hidden = Boolean(inlineTextEdit);
    if (format) displayTextFormat(format);
    inkSelectionTools.hidden = Boolean(format || !selectionPropertiesOpen || !inkItems.length);
    if (!inkSelectionTools.hidden) {
      const stroke = inkItems.find(erasableInk);
      const fineBrush = inkItems.some(item => item.tool === 'brush');
      inkPropertyInputs.width.min = fineBrush ? settings.brush.min : .5;
      inkPropertyInputs.width.step = fineBrush ? settings.brush.step : .5;
      const equation = inkItems.length === 1 && inkItems[0].object === 'equation' && inkItems[0];
      equationAlignment.hidden = !equation;
      if (equation) renderTextFormatButtons(equationAlignment, textFormatOf(equation));
      find('.lui-edit-ink-width-field').hidden = !stroke;
      if (canvasPropertyEdit?.input !== inkPropertyInputs.color) inkPropertyInputs.color.value = paletteColor(inkItems[0].color);
      if (!editingPropertyInput(inkPropertyInputs.width)) inkPropertyInputs.width.value = stroke?.width ?? '';
      if (!editingPropertyInput(inkPropertyInputs.opacity)) inkPropertyInputs.opacity.value = inkItems[0].opacity;
    }
    positionSelectionTools();
    const editor = inlineTextEdit ? inlineTextBox : !inlineTextTools.hidden ? inlineTextTools
      : !inkSelectionTools.hidden ? inkSelectionTools : null;
    for (const panel of [inlineTextBox, inlineTextTools, inkSelectionTools]) {
      if (panel !== editor) window.lecturePanels.release(panel);
    }
    if (editor === inlineTextBox) {
      window.lecturePanels.open(editor, reason => {
        finishInlineText(reason !== 'escape');
        if (selectionPropertiesOpen) showSelectionProperties(false);
      }, { also: [inlineTextTools] });
    } else if (editor) window.lecturePanels.open(editor, () => showSelectionProperties(false));
  }

  function showSelectionProperties(open) {
    if (inlineTextEdit || !selectedStrokes.some(editableInk)) return;
    selectionPropertiesOpen = open;
    setPanel(null);
    const toolbar = selectedTextBox() ? inlineTextTools : inkSelectionTools;
    const button = open ? toolbar.querySelector('[data-action="toggle-selection-properties"]') : selectionPropertiesTrigger;
    button.focus({ preventScroll: true });
  }

  function renderInlineText() {
    const preview = canvasPropertyEdit?.editor === inlineTextEdit && canvasPropertyEdit.preview;
    const format = preview ? { ...inlineTextEdit, ...preview } : inlineTextEdit;
    const { anchor, item, width, fontSize, color, underline, alignment } = format;
    const { text } = inlineTextEdit;
    const layoutChanged = textLayoutChanged(item, text, format);
    const points = layoutChanged ? textLayoutPoints(anchor, width, text, format) : item.points;
    inlineTextEdit.points = points;
    inlineTextEdit.layoutChanged = layoutChanged;
    const box = pointBounds(points.map(pixels));
    Object.assign(inlineTextBox.style, {
      left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`,
      color: paletteColor(color), font: canvasTextFont(fontSize, format),
      transform: item?.rotation ? `rotate(${item.rotation}deg)` : ''
    });
    Object.assign(inlineTextInput.style, {
      height: `${box.height}px`, textAlign: alignment, textDecoration: underline ? 'underline' : 'none'
    });
    renderSelectionTools();
  }

  function finishInlineText(save = true) {
    if (!inlineTextEdit) return;
    if (canvasPropertyEdit?.editor === inlineTextEdit) finishCanvasPropertyEdit(save);
    const { key, item, text, font, fontSize, color, bold, boldRanges, italic, underline, alignment, points, layoutChanged } = inlineTextEdit;
    inlineTextEdit = null;
    window.lecturePanels.release(inlineTextBox);
    inlineTextBox.hidden = true;
    inlineTextTools.hidden = true;
    if (key !== inkKey()) return;
    const formatChanged = color !== item?.color || underline !== (item?.underline === true)
      || alignment !== normalizeTextAlignment(item?.alignment);
    if (!save || !text.trim() || (!layoutChanged && !formatChanged)) return redrawInk();
    const updated = { tool: 'pen', object: 'text', opacity: 100, width: 1, ...item,
      text, font, fontSize, color, bold, boldRanges, italic, underline, alignment, points, ...(layoutChanged && { textBox: true }) };
    selectInsertedItem({ key, centered: true });
    const entries = history();
    if (item && !entries.includes(item)) return redrawInk();
    commitBoardEdit(key, item ? entries.map((entry) => entry === item ? updated : entry) : [...entries, updated], [updated], Boolean(item));
  }

  function propertyReplacements({ items, isText, property }, value) {
    const replacements = new Map();
    for (const item of items) {
      const current = property === 'color' ? paletteColor(item.color) : item[property];
      if (current === value) continue;
      const change = { [property]: value };
      replacements.set(item, isText ? textFormatReplacement(item, change) : { ...item, ...change });
    }
    return replacements;
  }

  function readCanvasProperty(input) {
    if (input.type === 'color') return input.value;
    const value = input.valueAsNumber;
    if (!Number.isFinite(value)) return null;
    return clamp(input === textSize ? Math.round(value) : value, Number(input.min), Number(input.max));
  }

  function queueCanvasProperty(input) {
    if (canvasPropertyEdit && canvasPropertyEdit.input !== input) {
      const value = input.value;
      finishCanvasPropertyEdit();
      input.value = value;
    }
    if (!canvasPropertyEdit) {
      const isText = input === textSize || input === textColor;
      if ((isText ? inlineTextTools : inkSelectionTools).hidden) return;
      const property = canvasPropertyInputs.get(input);
      const editor = isText ? inlineTextEdit : null;
      const items = editor ? [] : isText ? [selectedTextBox()].filter(Boolean)
        : selectedStrokes.filter(property === 'width' ? erasableInk : editableInk);
      if (!editor && !items.length) return;
      canvasPropertyEdit = { input, property, isText, editor, items, key: inkKey(), frame: null, nextTick: 0 };
    }
    const edit = canvasPropertyEdit;
    edit.pending = readCanvasProperty(input);
    if (edit.pending !== null && edit.pending !== edit.lastValue && edit.frame === null) {
      edit.frame = requestAnimationFrame(tickCanvasProperty);
    }
  }

  function tickCanvasProperty(time) {
    const edit = canvasPropertyEdit;
    edit.frame = null;
    if (edit.pending === null || edit.pending === edit.lastValue) return;
    if (time < edit.nextTick) {
      edit.frame = requestAnimationFrame(tickCanvasProperty);
      return;
    }
    edit.nextTick = time + 1000 / deviceSettings.number('propertyHz');
    edit.lastValue = edit.pending;
    if (edit.editor) {
      edit.preview = { [edit.property]: edit.pending };
      renderInlineText();
    } else {
      edit.replacements = propertyReplacements(edit, edit.pending);
      redrawInk();
    }
  }

  function finishCanvasPropertyEdit(commit = true) {
    const edit = canvasPropertyEdit;
    if (!edit) return;
    canvasPropertyEdit = null;
    if (edit.frame !== null) cancelAnimationFrame(edit.frame);
    const value = commit ? readCanvasProperty(edit.input) : null;
    const { input, property, editor, key, items } = edit;
    if (editor) {
      if (editor !== inlineTextEdit) return;
      if (value !== null) editor[property] = value;
      input.value = property === 'color' ? paletteColor(editor.color) : Math.round(editor.fontSize);
      renderInlineText();
    } else if (key === inkKey()) {
      const original = items[0][property];
      input.value = value ?? (property === 'color' ? paletteColor(original) : input === textSize ? Math.round(original) : original);
      const replacements = value === null ? null : propertyReplacements(edit, value);
      if (replacements?.size) replaceCanvasItems(key, replacements);
      else if (edit.replacements?.size) redrawInk();
    }
  }

  const imageBox = { width: 290, height: 230 };
  const imageInput = new window.LectureImageInput(root, {
    file: insertImageFile,
    photo(raster, target) {
      putImageOnBoard(target, storeBoardRaster(raster), imageBox.width, imageBox.height);
      boardStatus('Photo placed');
    }
  });

  function waitForCanvasMedia(items, dark, background) {
    const images = new Set(items.map(item => item.asset).filter(Boolean));
    if (background) images.add(background);
    return Promise.all([
      ...Array.from(images, key => boardImages.get(key)?.ready),
      ...items.filter(item => item.object === 'equation').map(item => equationImage(item.source, paletteColor(item.color, dark)).ready)
    ]);
  }

  async function createImageFromSelection() {
    const entries = history();
    const selected = new Set(selectedStrokes);
    const items = entries.filter(item => selected.has(item));
    if (!items.length) return;
    const frame = pointBounds(items.flatMap(strokeOutline));
    const size = { ...canvasSize }, dark = darkPaper;
    const masks = subsequentErasures(entries, items, size);
    const anchor = boardInsertionAnchor();
    const gap = 22;
    const beside = frame.right + gap + imageBox.width <= size.width;
    const target = { ...anchor, centered: false,
      x: (beside ? frame.right + gap : frame.left) / size.width,
      y: (beside ? frame.top : frame.bottom + gap) / size.height };
    setPanel(null);
    const raster = await selectionRaster(items,size,dark,masks).catch(()=>null);
    if (deletedPages.has(target.page)) return;
    if (!raster) return boardStatus('Couldn’t create image. A selected image is unavailable.');
    putImageOnBoard(target, storeBoardRaster(raster), imageBox.width, imageBox.height);
    if (screen === 'canvas' && target.key === inkKey()) boardStatus('Editable image created');
  }

  async function selectionRaster(items,size,dark,masks = new Map()) {
    const frame = pointBounds(items.flatMap(strokeOutline));
    await waitForCanvasMedia(items,dark);
    if (items.some(item => item.object === 'image' && !boardImages.get(item.asset)?.image)) throw new Error('Missing image');
    const margin = items.reduce((pad, item) => Math.max(pad, item.width), 5);
    const width = Math.max(2, frame.width + 2 * margin);
    const height = Math.max(2, frame.height + 2 * margin);
    const raster = document.createElement('canvas');
    const scale = Math.min(1, 1200 / Math.max(width, height));
    raster.width = Math.max(1, Math.round(width * scale));
    raster.height = Math.max(1, Math.round(height * scale));
    const context = raster.getContext('2d');
    context.scale(scale, scale);
    context.translate(margin - frame.left, margin - frame.top);
    // Draw highlights first, matching the canvas layers.
    const ordered = [...items.filter((item) => item.tool === 'marker'), ...items.filter((item) => item.tool !== 'marker')];
    let isolatedInk;
    for (const item of ordered) {
      const cuts = masks.get(item);
      if (item.opacity === 100 && !item.erasures?.length && !cuts?.length) {
        paintStroke(item, context, undefined, size, dark);
        continue;
      }
      if (!isolatedInk) {
        const layer = document.createElement('canvas');
        layer.width = raster.width;
        layer.height = raster.height;
        isolatedInk = layer.getContext('2d');
        isolatedInk.setTransform(context.getTransform());
      }
      paintStroke(item, isolatedInk, cuts, size, dark);
      mergeWetInk(item, context, isolatedInk, size);
    }
    return raster;
  }

  const imageViews = new WeakMap();
  const imageAdjust = window.LectureImageAdjustment;
  const imageSize = imageAdjust.size;
  const editLayout = find('.lui-image-edit-layout');
  const editSource = find('.lui-image-editor-source');
  const editBitmap = find('.lui-image-editor-bitmap');
  const editOutline = find('.lui-image-editor-outline');
  const editResult = find('.lui-image-editor-result');
  editLayout.style.setProperty('--warp-span', String(1 + 2 * imageAdjust.overscan));

  function displayImage(item) {
    const media = boardImages.get(item.asset);
    if (media && !media.image) void media.ready;
    const original = media?.image;
    if (!original || !item.imageAdjustment) return original;
    const edit = item.imageAdjustment;
    if (!imageViews.has(edit)) imageViews.set(edit, imageAdjust.render(original, edit));
    return imageViews.get(edit);
  }

  async function openImageEditor(item) {
    const media = boardImages.get(item.asset);
    if (media && !media.image) await media.ready;
    if (screen !== 'canvas' || !selectedStrokes.includes(item)) return;
    if (!media?.image) return boardStatus('Image unavailable');
    const adjustment = imageAdjust.draft(item.imageAdjustment);
    imageEdit = { item, media, key: inkKey(), adjustment, mode: imageAdjust.identity(adjustment.warp) ? 'crop' : 'perspective' };
    setPanel(null);
    window.lecturePanels.showDialog(imageEditDialog);
    refreshImageSource();
  }

  function refreshImageSource() {
    imageEdit.source = imageAdjust.source(imageEdit.media.image, imageEdit.adjustment);
    changeImageMode(imageEdit.mode);
  }

  function changeImageMode(mode) {
    if (!imageEdit) return;
    const edit = imageEdit;
    edit.mode = mode;
    const perspective = mode === 'perspective';
    const crop = perspective ? edit.adjustment.crop : imageAdjust.unit();
    const preview = imageAdjust.crop(edit.source, crop, imageAdjust.previewEdge);
    editLayout.dataset.mode = mode;
    const sourceSize = imageSize(edit.source);
    const ratio = (sourceSize.width * (crop[1].x - crop[0].x)) / (sourceSize.height * (crop[3].y - crop[0].y));
    editLayout.style.setProperty('--image-ratio', String(ratio));
    find('.lui-image-result-pane').hidden = !perspective;
    editOutline.hidden = perspective;
    find('.lui-image-source-label').textContent = perspective ? 'Adjust corners' : 'Crop area';
    find('.lui-image-edit-instruction').textContent = perspective
      ? 'Drag the image corners on the right. The frame on the left shows the result.'
      : 'Drag the corners to crop the image.';
    for (const option of imageEditDialog.querySelectorAll('[data-image-mode]')) {
      option.setAttribute('aria-pressed', String(option.dataset.imageMode === mode));
    }
    for (const bitmap of perspective ? [editBitmap, editResult] : [editBitmap]) {
      bitmap.width = preview.width;
      bitmap.height = preview.height;
      bitmap.getContext('2d').drawImage(preview, 0, 0);
    }
    if (!perspective) {
      editBitmap.style.transform = '';
      editOutline.width = preview.width;
      editOutline.height = preview.height;
    }
    renderImageCorners();
  }

  function updateImageWarp() {
    if (imageEdit?.mode !== 'perspective' || !imageEditDialog.open) return;
    for (const bitmap of [editBitmap, editResult]) {
      const frame = bitmap.parentElement.getBoundingClientRect();
      if (frame.width && frame.height) bitmap.style.transform = imageAdjust.cssWarp(imageEdit.adjustment.warp, frame.width, frame.height);
    }
  }
  const imageFrameObserver = new ResizeObserver(updateImageWarp);
  imageFrameObserver.observe(editSource);
  imageFrameObserver.observe(editResult.parentElement);

  function renderImageCorners() {
    const { adjustment, mode } = imageEdit;
    const quad = mode === 'crop' ? adjustment.crop : adjustment.warp;
    if (mode === 'crop') {
      const ctx = editOutline.getContext('2d');
      const w = editOutline.width, h = editOutline.height;
      const x = quad[0].x * w, y = quad[0].y * h;
      const width = (quad[1].x - quad[0].x) * w, height = (quad[3].y - quad[0].y) * h;
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#15112592';
      ctx.fillRect(0, 0, w, h);
      ctx.clearRect(x, y, width, height);
      ctx.strokeStyle = '#c9b4ff';
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, width, height);
    } else updateImageWarp();
    for (const handle of editSource.querySelectorAll('[data-image-corner]')) {
      const point = quad[Number(handle.dataset.imageCorner)];
      handle.style.left = point.x * 100 + '%';
      handle.style.top = point.y * 100 + '%';
    }
  }

  function moveImageCorner(index, point) {
    if (!imageEdit) return;
    const { adjustment, mode } = imageEdit;
    const { x, y } = point;
    if (mode === 'crop') {
      const opposite = adjustment.crop[(index + 2) % 4];
      const leftSide = index === 0 || index === 3;
      const topSide = index < 2;
      const minSide = 0.025;
      const left = leftSide ? clamp(x, 0, opposite.x - minSide) : opposite.x;
      const right = leftSide ? opposite.x : clamp(x, opposite.x + minSide, 1);
      const top = topSide ? clamp(y, 0, opposite.y - minSide) : opposite.y;
      const bottom = topSide ? opposite.y : clamp(y, opposite.y + minSide, 1);
      adjustment.crop = [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }];
    } else {
      const margin = imageAdjust.overscan;
      const corner = { x: clamp(x, -margin, 1 + margin), y: clamp(y, -margin, 1 + margin) };
      const warp = adjustment.warp.map((p, i) => i === index ? corner : p);
      if (!imageAdjust.validQuad(warp, margin)) return;
      adjustment.warp = warp;
    }
    renderImageCorners();
  }

  function applyImageEdit() {
    if (!imageEdit || !imageAdjust.valid(imageEdit.adjustment)) return;
    const { item, media, key, adjustment } = imageEdit;
    const result = imageAdjust.render(media.image, adjustment);
    imageViews.set(adjustment, result);
    const previous = imageSize(displayImage(item));
    let points = item.points;
    if (previous.width * result.height !== previous.height * result.width) {
      const box = pointBounds(item.points.map(pixels));
      const scale = Math.max(box.width, box.height) / Math.max(result.width, result.height);
      points = itemBox({ ...normalized(boxCenter(box)), centered: true }, result.width * scale, result.height * scale);
    }
    replaceCanvasItems(key, new Map([[item, { ...item, imageAdjustment: adjustment, points }]]));
    imageEditDialog.close();
    boardStatus('Image updated');
  }

  async function readGalleryImage(file, animate = false) {
    if (animate && (file.type === 'image/gif' || (!file.type && /\.gif$/i.test(file.name)))) {
      const media = await motion.importGif(file);
      const asset = 'gif-' + crypto.randomUUID();
      boardImages.set(asset,media);
      animatedAssets.add(asset);
      return {asset,width:media.image.width,height:media.image.height};
    }
    if (file.type && !/^image\/(?:png|jpeg|webp|gif|avif|bmp|heic|heif)$/.test(file.type)) throw new Error('Unsupported image');
    const image = await createImageBitmap(file);
    const width = image.width;
    const height = image.height;
    const fit = Math.min(1, 1200 / Math.max(image.width, image.height));
    const raster = document.createElement('canvas');
    raster.width = Math.max(1, Math.round(image.width * fit));
    raster.height = Math.max(1, Math.round(image.height * fit));
    raster.getContext('2d').drawImage(image, 0, 0, raster.width, raster.height);
    image.close();
    return { asset: storeBoardRaster(raster), width, height };
  }

  function storeBoardRaster(raster) {
    const asset = `image-${Date.now()}-${++nextImageId}`;
    boardImages.set(asset, { image: raster, data: raster.toDataURL('image/webp', .88) });
    return asset;
  }

  function boardInsertionAnchor() {
    const paper = world.getBoundingClientRect();
    const visible = surface.getBoundingClientRect();
    const headerBottom = find('.lui-board-chrome').getBoundingClientRect().bottom;
    const left = Math.max(paper.left, visible.left);
    const right = Math.min(paper.right, visible.right);
    const top = Math.max(paper.top, headerBottom);
    const bottom = Math.min(paper.bottom, visible.bottom);
    const x = (left + right) / 2;
    const y = (top + bottom) / 2;
    return {
      key: inkKey(), documentId: deck.documentId, page: deck.current, x: clamp((x - paper.left) / paper.width, 0, 1), y: clamp((y - paper.top) / paper.height, 0, 1),
      clientX: x, clientY: y, centered: true, boardWidth: canvasSize.width, boardHeight: canvasSize.height,
      visibleWidth: right > left ? (right - left) * canvasSize.width / paper.width : canvasSize.width,
      visibleHeight: bottom > top ? (bottom - top) * canvasSize.height / paper.height : canvasSize.height
    };
  }

  function selectInsertedItem(target) {
    if (!target.centered || screen !== 'canvas' || target.key !== inkKey()) return;
    tool = 'lasso';
    setPanel(null);
    renderInkPalette();
    hideInkCursor();
  }

  function putImageOnBoard(target, asset, maxWidth, maxHeight) {
    if (deletedPages.has(target.page)) return;
    const { image: raster } = boardImages.get(asset);
    const factor = Math.min(1, maxWidth / raster.width, maxHeight / raster.height);
    const points = itemBox(target, raster.width * factor, raster.height * factor);
    const item = { tool: 'pen', object: 'image', asset, points, color: 'Graphite', opacity: 100, width: 1 };
    selectInsertedItem(target);
    commitBoardEdit(target.key, [...(boardInk.get(target.key) || []), item], [item]);
    if (screen !== 'canvas' || target.key !== inkKey()) {
      persistCanvasPage(target.documentId, target.page, target.key, { width: target.boardWidth, height: target.boardHeight });
    }
  }

  async function insertImageFile(file, target) {
    let imported;
    try { imported = await readGalleryImage(file,true); }
    catch { return boardStatus('Choose a PNG, JPEG, WebP, GIF, or AVIF image.'); }
    putImageOnBoard(target, imported.asset, imageBox.width, imageBox.height);
    if (target.key === inkKey() && screen === 'canvas') boardStatus('Image placed');
  }

  function setPdfError(message) {
    pdfStatus.textContent = '';
    pdfError.textContent = message;
    pdfError.hidden = false;
    pdfInsert.disabled = true;
  }

  async function openPdfFile(file, target) {
    const session = { target, mode: 'place', revision: 0, busy: false };
    pdfImport = session;
    pdfPreview.replaceChildren();
    pdfPreview.hidden = true;
    pdfError.hidden = true;
    pdfInsert.disabled = true;
    find('.lui-pdf-name').textContent = file.name;
    find('.lui-pdf-modes').hidden = true;
    find('.lui-pdf-page-control').hidden = true;
    pdfStatus.textContent = 'Opening PDF…';
    window.lecturePanels.showDialog(pdfDialog);
    try {
      const [engine, bytes] = await Promise.all([window.lectureLoadPdfJs(), file.arrayBuffer()]);
      if (pdfImport !== session) return;
      session.task = engine.getDocument({
        data: new Uint8Array(bytes), ...window.lecturePdfAssets, isEvalSupported: false, enableXfa: false, useWasm: false, useSystemFonts: true
      });
      session.document = await session.task.promise;
      if (pdfImport !== session) return;
      pdfPageInput.max = pdfEndInput.max = session.document.numPages;
      pdfPageInput.value = '1';
      pdfEndInput.value = session.document.numPages;
      pdfPageInput.disabled = pdfEndInput.disabled = false;
      for (const button of pdfModeButtons) button.disabled = false;
      find('output[for="lui-pdf-page"]').textContent = `of ${session.document.numPages}`;
      find('.lui-pdf-page-control').hidden = false;
      find('.lui-pdf-modes').hidden = false;
      await setPdfMode('place');
    } catch (error) {
      if (pdfImport === session) setPdfError(error?.name === 'PasswordException'
        ? 'This PDF is password-protected. Choose an unlocked copy.'
        : 'Could not open this PDF. Check the file and try again.');
    }
  }

  function setPdfMode(mode) {
    const session = pdfImport;
    if (!session?.document || session.busy) return;
    session.mode = mode;
    const append = mode === 'append';
    for (const button of pdfModeButtons) button.setAttribute('aria-pressed', String(button.dataset.pdfMode === mode));
    find('label[for="lui-pdf-page"]').textContent = append ? 'From' : 'Page';
    find('label[for="lui-pdf-end"]').hidden = pdfEndInput.hidden = !append;
    return renderPdfPage();
  }

  const pdfPreviewEdge = 1350, pdfSheetEdge = 2400;
  async function rasterizePdfPage(session, number, longEdge, revision) {
    const page = await session.document.getPage(number);
    try {
      if (!pdfDialog.open || pdfImport !== session || revision !== session.revision) return;
      const native = page.getViewport({ scale: 1 });
      const view = page.getViewport({ scale: longEdge / Math.max(native.width, native.height) });
      const raster = document.createElement('canvas');
      raster.width = Math.max(1, Math.round(view.width));
      raster.height = Math.max(1, Math.round(view.height));
      const task = page.render({ canvasContext: raster.getContext('2d'), viewport: view });
      session.render = task;
      try { await task.promise; }
      finally { if (session.render === task) session.render = null; }
      // PDF points use 72 units per inch. Canvas paper uses CSS pixels at 100%.
      const cssPixelsPerPoint = 96 / 72;
      return { raster, width: Math.max(1, Math.round(native.width * cssPixelsPerPoint)),
        height: Math.max(1, Math.round(native.height * cssPixelsPerPoint)) };
    } finally { page.cleanup(); }
  }

  async function renderPdfPage() {
    const session = pdfImport;
    if (!session?.document || session.busy) return;
    const start = pdfPageInput.valueAsNumber, append = session.mode === 'append';
    const end = append ? pdfEndInput.valueAsNumber : start, total = session.document.numPages;
    const count = end - start + 1;
    pdfInsert.textContent = append ? 'Append range' : 'Insert page';
    pdfInsert.disabled = true;
    const revision = ++session.revision;
    session.render?.cancel();
    if (![start, end].every(n => Number.isInteger(n) && n >= 1 && n <= total) || end < start) {
      pdfPreview.hidden = true;
      setPdfError(append ? `Choose a range from 1 to ${total}, with From at or before To.` : `Choose a page from 1 to ${total}.`);
      return;
    }
    pdfError.hidden = true;
    if (append) pdfInsert.textContent = `Append ${count} ${count === 1 ? 'page' : 'pages'}`;
    try {
      if (session.previewPage !== start) {
        pdfPreview.hidden = true;
        pdfStatus.textContent = `Rendering page ${start}…`;
        const preview = await rasterizePdfPage(session, start, pdfPreviewEdge, revision);
        if (!preview || !pdfDialog.open || pdfImport !== session || revision !== session.revision) return;
        session.previewPage = start;
        session.raster = preview.raster;
        pdfPreview.replaceChildren(preview.raster);
      }
      pdfPreview.hidden = false;
      pdfStatus.textContent = append ? `Preview of page ${start}` : '';
      pdfInsert.disabled = false;
    } catch {
      if (pdfImport === session && revision === session.revision) setPdfError('Could not render this page. Try another page.');
    }
  }

  async function confirmPdfPage() {
    const session = pdfImport;
    if (!session?.raster || session.busy || pdfInsert.disabled) return;
    const { target } = session;
    if (session.mode === 'append') return appendPdfPages(session);
    const asset = storeBoardRaster(session.raster);
    putImageOnBoard(target, asset, Math.min(480, target.visibleWidth * .86), Math.min(525, target.visibleHeight * .82));
    pdfDialog.close();
    boardStatus(`PDF page ${pdfPageInput.value} placed`);
  }

  async function preparePdfSheet({ raster, width, height }) {
    const asset = crypto.randomUUID();
    const details = {
      id: crypto.randomUUID(), paper: 'blank', paperColor: '#ffffff',
      page: { profile: 'custom', width, height, locked: true },
      background: { asset, width, height, placement: 'stretch' },
      thumbnailRevision: previewRevision, previewVersion: crypto.randomUUID()
    };
    details.thumbnail = await canvasPreview(details, [], details.page, raster);
    const data = raster.toDataURL('image/webp', .95);
    // Keep the compressed image for the sheet and release the large drawing buffer between pages.
    raster.width = raster.height = 0;
    const image = new Image();
    // Let the browser decode the full-resolution pixels on demand when a thumbnail needs repainting.
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = reject;
      image.src = data;
    });
    image.onload = image.onerror = null;
    return { details, media: { data, image } };
  }

  async function appendPdfPages(session) {
    const start = pdfPageInput.valueAsNumber, end = pdfEndInput.valueAsNumber;
    const destination = deck;
    const currentSession = () => pdfDialog.open && pdfImport === session && screen === 'canvas'
      && destination === deck && session.target.documentId === deck.documentId;
    session.busy = true;
    pdfInsert.disabled = pdfPageInput.disabled = pdfEndInput.disabled = true;
    for (const button of pdfModeButtons) button.disabled = true;
    pdfError.hidden = true;
    const sheets = [];
    let number = start;
    try {
      for (; number <= end; number++) {
        pdfStatus.textContent = `Preparing page ${number} (${number - start + 1} of ${end - start + 1})…`;
        const rendered = await rasterizePdfPage(session, number, pdfSheetEdge, session.revision);
        if (!rendered || !currentSession()) return;
        sheets.push(await preparePdfSheet(rendered));
        if (!currentSession()) return;
      }
    } catch {
      if (currentSession()) {
        setPdfError(`Could not prepare page ${number}. Try again or choose another range.`);
        session.busy = false;
        pdfInsert.disabled = pdfPageInput.disabled = pdfEndInput.disabled = false;
        for (const button of pdfModeButtons) button.disabled = false;
      }
      return;
    }
    // Publish the complete range together so cancelling or a failed page cannot leave a partial import.
    persistVisibleCanvas();
    for (const { details, media } of sheets) boardImages.set(details.background.asset, media);
    destination.appendPages(sheets.map(sheet => sheet.details));
    const write = saveNotebooks();
    pdfDialog.close();
    resetView();
    renderBoard();
    canvasPage.fitPage();
    const result = await write;
    const saved = result.persisted && sheets.every(({ details }) => result.media.has(details.background.asset));
    if (saved) window.lectureWorkspace.documents.saved({ kind: 'canvas', id: destination.documentId });
    else dirtyCanvases.add(destination.key(sheets[0].details));
    if (screen === 'canvas' && deck === destination) boardStatus(saved
      ? `Appended ${sheets.length} ${sheets.length === 1 ? 'page' : 'pages'}`
      : 'Pages added, but could not be saved. Check device storage.');
  }

  function readInkPoint(event, bounds) {
    const isPen = event.pointerType === 'pen';
    const altitude = Number.isFinite(event.altitudeAngle) ? event.altitudeAngle : Math.atan2(1,
      Math.hypot(Math.tan((event.tiltX || 0) * Math.PI / 180), Math.tan((event.tiltY || 0) * Math.PI / 180)));
    return {
      x: (event.clientX - bounds.left) / bounds.width,
      y: (event.clientY - bounds.top) / bounds.height,
      twist: window.lectureStylus.rotation(event),
      pressure: isPen && Number.isFinite(event.pressure) ? clamp(event.pressure, 0, 1) : .5,
      tilt: isPen ? clamp(1 - altitude / (Math.PI / 2), 0, 1) : 0,
      time: performance.timeOrigin + event.timeStamp
    };
  }


  function isInkColor(color) {
    return typeof color === 'string' && (Object.hasOwn(palette, color) || Boolean(validHexColor(color)));
  }


  function paintBackground(layer, background, paper, data = background && boardImages.get(background.asset)?.data) {
    window.lecturePaper.paintBackground(layer, background, paper, data);
  }

  function paintSheetPaper(sheet, background, details, width, height) {
    sheet.dataset.paper = details.paper;
    paintBackground(background, details.background, paperResolution(details.page, width, height));
    return paintPaperColor(sheet, validHexColor(details.paperColor));
  }

  function renderPaper() {
    const details = deck.current;
    const surfaceWidth = surface.clientWidth;
    const surfaceHeight = surface.clientHeight;
    if (!surfaceWidth || !surfaceHeight) return;
    let left = 0, top = 0, width = surfaceWidth, height = surfaceHeight;
    const sized = Boolean(fixedPaper(details.page));
    const slot = pageStack.rows.get(details);
    if (deck.continuous && slot) {
      ({ left, top, width, height } = slot);
    } else if (sized) {
      const headerSpace = find('.lui-board-chrome').offsetHeight + 14;
      const freeHeight = Math.max(1, surfaceHeight - headerSpace - 18);
      ({ width, height } = sheetSize(details.page, {width, height}));
      left = Math.max(16, (surfaceWidth - width) / 2);
      top = headerSpace + Math.max(0, (freeHeight - height) / 2);
    }
    world.dataset.sized = String(sized || deck.continuous);
    world.style.setProperty('--page-left', `${left}px`);
    world.style.setProperty('--page-top', `${top}px`);
    world.style.setProperty('--page-width', `${width}px`);
    world.style.setProperty('--page-height', `${height}px`);
    darkPaper = paintSheetPaper(world, pageBackground, details, width, height);
    renderInkPalette();
  }

  function renderView() {
    const oldTop = pageStack.rows.get(deck.current)?.top;
    pageStack.layout(deck, surface.clientWidth, surface.clientHeight, find('.lui-board-chrome').offsetHeight);
    canvasPage.world = deck.continuous ? pageStack.element : world;
    canvasPage.origin = deck.continuous ? 0 : .5;
    const newTop = pageStack.rows.get(deck.current)?.top;
    if (oldTop !== undefined && newTop !== undefined) canvasPage.pan.y += (oldTop - newTop) * canvasPage.zoom;
    renderPaper();
    renderViewportTransform();
  }

  const canvasPage = new window.lecturePages.BoardPage(drawingPage, surface, world, {
    wheelTarget: drawingPage,
    paper: () => fixedPaper(deck.current.page) || deck.continuous ? world : null,
    headerHeight: () => find('.lui-board-chrome').offsetHeight,
    pointer: () => activeStroke?.pointerId ?? selectionTransform?.pointerId ?? rulerDrag?.id,
    panOn: event => event.pointerType === 'touch' && (
      (penOnlyActive() && (event.target === surface || event.target === pageStack.element || event.target === world ||
        event.target === inkCanvas || event.target.closest('.lui-stack-sheet, .lui-selection-frame'))) ||
      (deck.continuous && (event.target === pageStack.element || event.target === surface))),
    navigated() {
      if (!deck.continuous || activeStroke || inlineTextEdit || selectionTransform || rulerDrag) return;
      const middle = (surface.clientHeight + pageStack.start) / 2;
      activateVisiblePage(pageStack.pageAt((middle - canvasPage.pan.y) / canvasPage.zoom));
    },
    cancelInteraction() {
      finishInk(false);
      finishSelectionTransform(false);
      rulerDrag = null;
      hideInkCursor();
      setPanel(null);
    },
    changed() {
      refreshInkViewport();
      hideInkCursor();
      renderRuler();
      if (!selectionFrame.hidden) renderSelectionFrame();
      if (inlineTextEdit) positionSelectionTools();
    }
  });
  canvasPage.zoomBar = zoomControls;
  const selectionFrame = canvasPage.selection.element;
  function renderViewportTransform() { canvasPage.render(); }

  function renderRuler() {
    rulerElement.hidden = !ruler.visible;
    if (!ruler.visible) return;
    rulerElement.style.setProperty('--ruler-x', `${ruler.x * 100}%`);
    rulerElement.style.setProperty('--ruler-y', `${ruler.y * 100}%`);
    rulerElement.style.setProperty('--ruler-angle', `${ruler.angle}deg`);
    rulerElement.style.setProperty('--ruler-width', `${rulerLength()}px`);
    const angle = Math.round(ruler.angle);
    const cursors = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];
    rulerElement.style.setProperty('--ruler-resize-cursor', cursors[Math.round(angle / 45) % cursors.length]);
    rulerDegrees.textContent = `${angle % 360}°`;
  }

  function rulerLength(value = ruler.length) {
    const width = world.clientWidth, height = world.clientHeight;
    const minimum = 148;
    const maximum = Math.max(minimum, Math.hypot(width, height) * .9);
    return clamp(value ?? Math.min(410, width * .74), minimum, maximum);
  }

  function rulerGeometry() {
    const angle = ruler.angle * Math.PI / 180;
    return { center: pixels(ruler), dx: Math.cos(angle), dy: Math.sin(angle), length: rulerLength() };
  }

  function rulerGuide(point) {
    if (!ruler.visible) return null;
    const { center, dx, dy, length } = rulerGeometry();
    const halfWidth = length / 2;
    const input = pixels(point);
    const along = (input.x - center.x) * dx + (input.y - center.y) * dy;
    const away = Math.abs((input.y - center.y) * dx - (input.x - center.x) * dy);
    if (away * canvasPage.zoom > 18 || Math.abs(along) > halfWidth) return null;
    return { center, dx, dy, halfWidth };
  }

  function projectToRuler(point, guide) {
    const input = pixels(point);
    const { center, dx, dy, halfWidth } = guide;
    const along = clamp((input.x - center.x) * dx + (input.y - center.y) * dy, -halfWidth, halfWidth);
    return { ...point, x: (center.x + dx * along) / canvasSize.width, y: (center.y + dy * along) / canvasSize.height };
  }

  function hideInkCursor() {
    lastInkPointer = null;
    inkCursor.hidden = true;
    inkCanvas.dataset.cursor = '';
  }

  function renderInkCursor(event = lastInkPointer) {
    if (!event || event.pointerType === 'touch' || (event.pointerType === 'pen' && !window.lectureStylus.preview) || canvasPage.drag || rulerDrag || tool === 'ruler') return hideInkCursor();
    if (tool === 'lasso') {
      hideInkCursor();
      if (selectionTransform?.action === 'move') inkCanvas.dataset.cursor = 'selection-drag';
      else if (isInsideSelection(event)) inkCanvas.dataset.cursor = 'selection-grab';
      return;
    }
    const bounds = surface.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    if (x < 0 || x > bounds.width || y < 0 || y > bounds.height) return hideInkCursor();
    lastInkPointer = event;
    const activeTool = activeStroke?.stroke.tool || tool;
    const width = Math.max(3, settings[activeTool].width * canvasPage.zoom);
    const box = inkCursor.style;
    box.setProperty('--cursor-x', `${x}px`);
    box.setProperty('--cursor-y', `${y}px`);
    box.setProperty('--cursor-width', `${width}px`);
    const height = activeTool === 'marker' ? width / 3 : activeTool === 'fountain' ? width * .58 : width;
    box.setProperty('--cursor-height', `${Math.max(3, height)}px`);
    const nibTwist = activeTool === 'fountain' || activeTool === 'marker' ? window.lectureStylus.rotation(event) : 0;
    box.setProperty('--cursor-angle', `${(settings[activeTool].angle || 0) + nibTwist}deg`);
    box.setProperty('--cursor-color', activeTool === 'erase' ? 'var(--ink)' : paletteColor(inkColorFor(activeTool)));
    inkCursor.dataset.cursorTool = activeTool;
    inkCanvas.dataset.cursor = 'preview';
    inkCursor.hidden = false;
  }

  rulerElement.addEventListener('pointerdown', (event) => {
    const control = event.target.closest('[data-ruler-control]');
    if (!control || event.button !== 0 || !event.isPrimary || rulerDrag || activeStroke || canvasPage.drag || selectionTransform
      || canvasPage.navigating) return;
    const start = pixels(readInkPoint(event, world.getBoundingClientRect()));
    const geometry = rulerGeometry();
    rulerDrag = { id: event.pointerId, mode: control.dataset.rulerControl, start, angle: ruler.angle, ...geometry };
    control.setPointerCapture(event.pointerId);
    hideInkCursor();
  });

  function setRulerCenter(x, y) {
    ruler.x = clamp(x / canvasSize.width, .04, .96);
    ruler.y = clamp(y / canvasSize.height, .08, .95);
  }

  function resizeRuler({ center, dx, dy, length }, direction, change) {
    ruler.length = rulerLength(length + change);
    const shift = (ruler.length - length) * direction / 2;
    setRulerCenter(center.x + dx * shift, center.y + dy * shift);
  }

  function turnRuler(angle) {
    ruler.angle = (angle % 360 + 360) % 360;
  }

  function moveRuler(event) {
    if (rulerDrag?.id !== event.pointerId) return;
    const { center, dx, dy, start, angle, mode } = rulerDrag;
    const point = pixels(readInkPoint(event, world.getBoundingClientRect()));
    const x = point.x - start.x, y = point.y - start.y;
    if (mode === 'move') {
      setRulerCenter(center.x + x, center.y + y);
    } else if (mode === 'rotate') {
      if (distance(center, point) < 9) return;
      const rotation = Math.atan2(point.y - center.y, point.x - center.x) - Math.atan2(start.y - center.y, start.x - center.x);
      turnRuler(angle + rotation * 180 / Math.PI);
    } else {
      const direction = mode === 'start' ? -1 : 1;
      resizeRuler(rulerDrag, direction, (x * dx + y * dy) * direction);
    }
    renderRuler();
  }
  document.addEventListener('pointermove', moveRuler);

  function finishRulerDrag(event) {
    if (rulerDrag?.id === event.pointerId) rulerDrag = null;
  }
  document.addEventListener('pointerup', (event) => {
    moveRuler(event);
    finishRulerDrag(event);
  });
  document.addEventListener('pointercancel', finishRulerDrag);
  rulerElement.addEventListener('lostpointercapture', finishRulerDrag);

  rulerElement.addEventListener('keydown', (event) => {
    const offset = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!offset) return;
    event.preventDefault();
    const [x, y] = offset;
    const mode = event.target.dataset.rulerControl;
    const geometry = rulerGeometry();
    if (mode === 'rotate') turnRuler(ruler.angle + (x || -y) * 5);
    else if (mode === 'move') setRulerCenter(geometry.center.x + x * 10, geometry.center.y + y * 10);
    else {
      const direction = mode === 'start' ? -1 : 1;
      resizeRuler(geometry, direction, (x * geometry.dx + y * geometry.dy) * direction * 12);
    }
    renderRuler();
  });

  const holdSeconds = (milliseconds) => `${(milliseconds / 1000).toFixed(1)} s`;

  function hideRecognitionHold() {
    clearTimeout(holdResultTimer);
    holdIndicator.hidden = true;
  }

  function showRecognitionHold(anchor, state, label, progress = 1) {
    holdIndicator.dataset.state = state;
    holdIndicator.hidden = false;
    const mark = state === 'matched' ? 'done' : state === 'missed' ? 'dismiss' : '';
    if (mark) holdMark.dataset.art = mark;
    else holdMark.removeAttribute('data-art');
    if (holdLabel.textContent !== label) holdLabel.textContent = label;
    holdIndicator.style.setProperty('--hold-progress', `${progress * 100}%`);
    const bounds = surface.getBoundingClientRect();
    const x = anchor.x - bounds.left;
    const y = anchor.y - bounds.top;
    const width = holdIndicator.offsetWidth;
    const height = holdIndicator.offsetHeight;
    const left = x + width + 18 <= bounds.width ? x + 12 : x - width - 12;
    const gap = 9;
    const top = y >= height + gap + 4 ? y - height - gap : y + 12;
    holdIndicator.style.setProperty('--hold-x', `${clamp(left, 5, bounds.width - width - 5)}px`);
    holdIndicator.style.setProperty('--hold-y', `${clamp(top, 5, bounds.height - height - 5)}px`);
  }

  function paintStrokePreview(candidate) {
    if (candidate.previewFrame !== null) cancelAnimationFrame(candidate.previewFrame);
    candidate.previewFrame = null;
    candidate.brushPreview = null;
    clearWetInk();
    paintStroke(candidate.stroke);
  }

  function recentArrow(candidate) {
    const { stroke, hold, key } = candidate;
    const parts = [];
    for (const previous of (boardInk.get(key) || []).slice(-2).reverse()) {
      const last = strokeEndTimes.get(previous);
      if (last === undefined || hold.beganAt - last > 3500 || previous.tool !== stroke.tool || previous.color !== stroke.color) break;
      parts.unshift(previous);
      const shape = recognizeArrow([...parts, stroke].map(arrowSamples));
      if (shape) return { shape, parts };
    }
    return null;
  }

  function completeRecognition(candidate) {
    const { stroke, hold } = candidate;
    const single = recognizeShape(stroke);
    const joined = single?.kind !== 'arrow' && single?.kind !== 'doubleArrow' && recentArrow(candidate);
    const shape = joined?.shape || single;
    hold.completed = true;
    stroke.recognize = true;
    if (shape) {
      hold.freehand = stroke.points;
      stroke.shape = shape.kind;
      stroke.points = shape.points.map(normalized);
      if (joined) {
        hold.arrowParts = joined.parts;
        redrawInk();
      } else paintStrokePreview(candidate);
      const label = shapeNames[shape.kind];
      let anchor = hold.anchor;
      if (shape.kind === 'arrow' || shape.kind === 'doubleArrow') {
        const tip = stroke.points.at(-4);
        const bounds = world.getBoundingClientRect();
        anchor = { x: bounds.left + tip.x * bounds.width, y: bounds.top + tip.y * bounds.height };
      }
      showRecognitionHold(anchor, 'matched', label);
      live.textContent = `${label} recognized.`;
    } else {
      showRecognitionHold(hold.anchor, 'missed', 'No match');
      live.textContent = 'No shape matched.';
    }
  }

  function recognitionFrame(candidate, now) {
    const { hold } = candidate;
    hold.frame = null;
    if (activeStroke !== candidate || hold.completed) return;
    const elapsed = Math.max(0, now - hold.startedAt);
    if (elapsed >= hold.duration) {
      completeRecognition(candidate);
      return;
    }
    if (elapsed >= 90) {
      const remaining = Math.ceil((hold.duration - elapsed) / 100) * 100;
      showRecognitionHold(hold.anchor, 'waiting', holdSeconds(remaining), elapsed / hold.duration);
    }
    hold.frame = requestAnimationFrame((time) => recognitionFrame(candidate, time));
  }

  function trackRecognition(candidate, event) {
    const { stroke, hold } = candidate;
    if (!hold) return true;
    const point = { x: event.clientX, y: event.clientY };
    const radius = hold.completed ? 8 : hold.anchor ? 4 : 6;
    if (distance(point, hold.anchor || hold.origin) < radius) return !hold.completed;

    if (hold.completed) {
      if (hold.freehand) {
        stroke.points = hold.freehand;
        hold.freehand = null;
        delete stroke.shape;
        if (hold.arrowParts) {
          hold.arrowParts = null;
          redrawInk();
        } else paintStrokePreview(candidate);
      }
      hold.completed = false;
      stroke.recognize = false;
    }
    hideRecognitionHold();
    hold.anchor = point;
    hold.startedAt = performance.now();
    if (hold.frame === null) hold.frame = requestAnimationFrame((time) => recognitionFrame(candidate, time));
    return true;
  }

  function finishInk(commit = true) {
    const candidate = activeStroke;
    if (!candidate) return;
    const { pointerId, key, stroke, hold, lassoTimer, eraser, previewFrame } = candidate;
    if (previewFrame !== null) {
      if (commit && !eraser) flushBrushPreview(candidate);
      else cancelAnimationFrame(previewFrame);
    }
    activeStroke = null;
    clearTimeout(lassoTimer);
    if (hold?.frame != null) cancelAnimationFrame(hold.frame);
    if (commit && hold?.completed) holdResultTimer = setTimeout(hideRecognitionHold, 1150);
    else hideRecognitionHold();
    if (commit) {
      if (stroke.tool === 'lasso') lassoSelection(stroke);
      else if (eraser) {
        if (eraser.changes.size) commitBoardEdit(key, applyEraserChanges(boardInk.get(key) || [], eraser));
      }
      else if (hold?.arrowParts) {
        const entries = boardInk.get(key) || [];
        commitBoardEdit(key, [...entries.filter((part) => !hold.arrowParts.includes(part)), stroke]);
      }
      else {
        mergeWetInk(stroke);
        const entries = boardInk.get(key) || [];
        entries.push(stroke);
        if (hold && (!stroke.shape || stroke.shape === 'line')) strokeEndTimes.set(stroke, performance.now());
        boardInk.set(key, entries);
        queueCanvasSave(key);
        boardRedo.delete(key);
        updateHistoryButtons();
      }
    } else if (eraser || hold?.arrowParts) redrawInk();
    else if (stroke.tool === 'lasso') paintSelection();
    else clearWetInk();
    if (inkCanvas.hasPointerCapture(pointerId)) inkCanvas.releasePointerCapture(pointerId);
    delete liveCanvas.dataset.layer;
    window.lecturePreviews.jobs.resume();
    if (viewportJob?.images) publishViewport(viewportJob);
  }

  function renderPenMode() {
    penOnlyInput.disabled = !penDetected;
    penOnlyInput.checked = penOnlyActive();
    penOnlyHelp.hidden = penDetected;
    penOnlyHelp.textContent = tabletPenMode ? 'Connect your pen or hover over the Canvas to enable this option.' : 'Available on Android tablets.';
  }

  function refreshPenAvailability() {
    const available = tabletPenMode && (pointerPenSeen || window.lectureStylus.connected);
    if (penDetected === available) return;
    penDetected = available;
    renderPenMode();
  }

  function detectTabletPen(event) {
    if (!tabletPenMode || pointerPenSeen || !event.isTrusted || event.pointerType !== 'pen') return;
    pointerPenSeen = true;
    refreshPenAvailability();
  }

  function eraserOptions() {
    return `<div class="lui-eraser-options">
      <h3>Eraser mode</h3>
      <div class="lui-eraser-modes" role="group" aria-label="Eraser mode">
        ${Object.entries(eraserModes).map(([mode, [label]]) => `<button type="button" data-erase-mode="${mode}" aria-label="${label} Eraser" aria-pressed="${mode === settings.erase.mode}">${label}</button>`).join('')}
      </div>
      <p class="lui-eraser-hint">${eraserModes[settings.erase.mode][1]}</p>
    </div>`;
  }

  function renderEraserOptions() {
    for (const hint of root.querySelectorAll('.lui-eraser-hint')) hint.textContent = eraserModes[settings.erase.mode][1];
    for (const button of root.querySelectorAll('[data-erase-mode]')) {
      button.setAttribute('aria-pressed', String(button.dataset.eraseMode === settings.erase.mode));
    }
  }

  function renderDrawingSettings() {
    find('.lui-recognition-timing').hidden = !recognitionInput.checked;
    find('output[for="lui-hold-time"]').textContent = holdSeconds(Number(holdTimeInput.value));
    const recognized = history().findLast((stroke) => stroke.recognize);
    const result = find('.lui-recognition-result');
    result.hidden = !recognitionInput.checked || !recognized;
    result.textContent = recognized?.shape ? shapeNames[recognized.shape] : '× No match';
  }

  function renderToolProperties() {
    const active = settings[tool];
    const slider = (key, label, min, max, unit) =>
      `<div class="lui-config-field"><label for="lui-tool-${key}">${label}</label><output for="lui-tool-${key}">${active[key]}${unit}</output><input id="lui-tool-${key}" type="range" min="${min}" max="${max}" step="${key === 'width' ? active.step || 1 : 1}" value="${active[key]}" data-tool-setting="${key}" data-unit="${unit}"></div>`;
    const select = (key, label, values) =>
      `<div class="lui-config-field"><label for="lui-tool-${key}">${label}</label><select id="lui-tool-${key}" data-tool-setting="${key}">${values.map(([id, name]) =>
        `<option value="${id}" ${id === active[key] ? 'selected' : ''}>${name}</option>`).join('')}</select></div>`;
    toolProperties.innerHTML = `<h2 id="lui-tool-properties-title">${active.label} properties</h2>
      <canvas class="lui-tool-preview" width="250" height="64" aria-hidden="true"></canvas>
      ${slider('width', tool === 'erase' ? 'Size' : 'Stroke width', active.min, active.max, ' px')}
      ${tool !== 'erase' ? slider('opacity', 'Opacity', 10, 100, '%') : ''}
      ${tool === 'pencil' ? select('grade', 'Graphite', [['H', 'H'], ['HB', 'HB'], ['2B', '2B']]) : ''}
      ${tool === 'fountain' ? slider('angle', 'Nib angle', -90, 90, '°') : ''}
      ${active.response ? select('response', 'Pressure response', [['light', 'Light'], ['balanced', 'Balanced'], ['firm', 'Firm']]) : ''}
      ${tool === 'brush' ? `<label class="lui-option-check"><input type="checkbox" data-tool-setting="taper" ${active.taper ? 'checked' : ''}> Tapered ends</label>` : ''}
      ${tool === 'erase' ? eraserOptions() : ''}`;
    paintToolPreview();
    positionToolProperties();
  }

  function paintToolPreview() {
    const canvas = toolProperties.querySelector('canvas');
    const { width, height } = canvas;
    const context = canvas.getContext('2d');
    const active = settings[tool];
    context.clearRect(0, 0, width, height);
    if (tool === 'erase') {
      context.strokeStyle = getComputedStyle(toolProperties).color;
      context.beginPath();
      context.arc(width / 2, height / 2, active.width / 2 - 1, 0, Math.PI * 2);
      context.stroke();
      return;
    }
    const points = Array.from({ length: 40 }, (_, i) => {
      const t = i / 39;
      return { x: .12 + .76 * t, y: .5 + .14 * Math.sin(t * Math.PI * 2), pressure: .29 + .6 * Math.sin(t * Math.PI), tilt: 0 };
    });
    const preview = { ...active, tool, color: inkColorFor(tool), points, monoline: tool === 'pen' };
    context.globalAlpha = active.opacity / 100;
    paintSegments(preview, context, { width, height });
    context.globalAlpha = 1;
  }

  function positionToolProperties() {
    const page = find('.lui-board-page').getBoundingClientRect();
    const button = tools.find((item) => item.dataset.tool === tool).getBoundingClientRect();
    const width = toolProperties.offsetWidth;
    const top = dock.getBoundingClientRect().bottom - page.top + 8;
    toolProperties.style.setProperty('--tool-x', `${clamp(button.left - page.left + (button.width - width) / 2, 8, page.width - width - 8)}px`);
    toolProperties.style.setProperty('--tool-y', `${top}px`);
    toolProperties.style.setProperty('--tool-room', `${Math.max(120, page.height - top - 8)}px`);
  }

  function setPanel(panel) {
    if (panel !== 'context' && selectionTransform?.mode === 'menu') finishSelectionTransform(false);
    openPanel = panel;
    inkCanvas.dataset.inkTool = tool;
    const panels = { pages: pageList, insert: insertMenu, menu: boardMenu, context: contextMenu, tool: toolProperties };
    const opened = panels[panel];
    for (const element of Object.values(panels)) element.hidden = element !== opened;
    pagePicker.setAttribute('aria-expanded', String(panel === 'pages'));
    boardMenuButton.setAttribute('aria-expanded', String(panel === 'menu'));
    insertMenuButton.setAttribute('aria-expanded', String(panel === 'insert'));
    for (const button of tools) {
      const selected = button.dataset.tool === tool;
      button.setAttribute('aria-pressed', String(selected));
      if (button.hasAttribute('aria-controls')) button.setAttribute('aria-expanded', String(selected && panel === 'tool'));
    }
    if (panel === 'tool') renderToolProperties();
    renderSelectionTools();
    for (const element of Object.values(panels)) {
      if (element !== opened) window.lecturePanels.release(element);
    }
    if (opened) {
      const trigger = panel === 'tool' ? tools.find(button => button.dataset.tool === tool)
        : panel === 'context' ? (contextAnchor?.centered ? insertMenuButton : find('[data-tool="lasso"]'))
        : panel === 'insert' ? insertMenuButton : panel === 'pages' ? pagePicker : boardMenuButton;
      window.lecturePanels.open(opened, () => {
        setPanel(null);
        trigger.focus({ preventScroll: true });
      });
    }
  }

  function usesGuide(tool) {
    return tool === 'lasso';
  }

  function eraserTargetBounds(stroke) {
    const bounds = pointBounds(strokeOutline(stroke));
    const padding = Math.max(3, stroke.width * (stroke.tool === 'pencil' ? 1.9 : .8));
    return {
      left: bounds.left - padding, right: bounds.right + padding,
      top: bounds.top - padding, bottom: bounds.bottom + padding
    };
  }

  function createEraser(mode) {
    const entries = history();
    const legacyCuts = subsequentErasures(entries);
    return {
      mode,
      items: entries.filter((stroke) => erasableInk(stroke) && stroke.opacity > 0)
        .map((stroke) => ({ stroke, bounds: eraserTargetBounds(stroke), cuts: legacyCuts.get(stroke) || [] })),
      changes: new Map(), revision: 0
    };
  }

  function applyEraserChanges(entries, eraser) {
    return eraser?.changes.size ? entries.flatMap((item) => eraser.changes.get(item) ?? [item]) : entries;
  }

  function probeEraseHit(target, from, to, radius) {
    const left = Math.max(0, Math.floor(Math.max(target.bounds.left, Math.min(from.x, to.x) - radius)));
    const right = Math.min(canvasSize.width, Math.ceil(Math.min(target.bounds.right, Math.max(from.x, to.x) + radius)));
    const top = Math.max(0, Math.floor(Math.max(target.bounds.top, Math.min(from.y, to.y) - radius)));
    const bottom = Math.min(canvasSize.height, Math.ceil(Math.min(target.bounds.bottom, Math.max(from.y, to.y) + radius)));
    if (right <= left || bottom <= top) return false;
    const width = right - left, height = bottom - top;
    if (eraseProbe.width !== width) eraseProbe.width = width;
    if (eraseProbe.height !== height) eraseProbe.height = height;
    probeInk.setTransform(1, 0, 0, 1, -left, -top);
    probeInk.clearRect(left, top, width, height);
    paintStroke(target.stroke, probeInk, target.cuts);
    const alpha = probeInk.getImageData(0, 0, width, height).data;
    for (let i = 3; i < alpha.length; i += 4) {
      if (alpha[i] * target.stroke.opacity < 100) continue;
      const n = (i - 3) / 4;
      if (distanceToSegment({ x: left + n % width + .5, y: top + Math.floor(n / width) + .5 }, from, to) <= radius) return true;
    }
    return false;
  }

  function interpolateInkPoint(a, b, t) {
    if (!t) return a;
    if (t === 1) return b;
    const point = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    if (Number.isFinite(a.twist) || Number.isFinite(b.twist)) {
      const start = a.twist || 0;
      const delta = (((b.twist || 0) - start + 540) % 360) - 180;
      point.twist = (start + t * delta + 360) % 360;
    }
    for (const field of ['pressure', 'tilt', 'time']) {
      if (Number.isFinite(a[field]) && Number.isFinite(b[field])) point[field] = a[field] + (b[field] - a[field]) * t;
    }
    return point;
  }

  function inkPathsForEraser(target) {
    if (target.paths) return target.paths;
    const { stroke, cuts } = target;
    const source = stroke.tool === 'brush' && stroke.taper && !stroke.shape ? brushTaper(stroke, canvasSize) : stroke.points;
    const points = source.map((point) => ({ ...point, ...pixels(point) }));
    const masks = [...(stroke.erasures || []), ...cuts].map((mask) => {
      const path = mask.points.map(pixels);
      return { path, bounds: pointBounds(path), radius: mask.width / 2 };
    });
    if (!masks.length) return target.paths = [points];
    const paths = [];
    let run = [];
    const collect = (point) => {
      const covered = masks.some(({ path, bounds, radius }) => point.x >= bounds.left - radius && point.x <= bounds.right + radius
        && point.y >= bounds.top - radius && point.y <= bounds.bottom + radius
        && path.some((a, index) => distanceToSegment(point, a, path[index + 1] || a) < radius));
      if (!covered) run.push(point);
      else if (run.length) {
        paths.push(run);
        run = [];
      }
    };
    collect(points[0]);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const count = Math.max(1, Math.ceil(distance(a, b) / 2));
      for (let sample = 1; sample <= count; sample++) collect(interpolateInkPoint(a, b, sample / count));
    }
    if (run.length) paths.push(run);
    return target.paths = paths;
  }

  function inkEdges(path) {
    return path.slice(1).map((b, index) => {
      const a = path[index];
      return { a, b, index, path, bounds: pointBounds([a, b]) };
    });
  }

  function boundsOverlap(a, b) {
    return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;
  }

  function crossingPosition(edge, other) {
    if (!boundsOverlap(edge.bounds, other.bounds) || (edge.path === other.path && Math.abs(edge.index - other.index) <= 1)) return null;
    const dx = edge.b.x - edge.a.x, dy = edge.b.y - edge.a.y;
    const ux = other.b.x - other.a.x, uy = other.b.y - other.a.y;
    const determinant = dx * uy - dy * ux;
    if (Math.abs(determinant) < .000001) return null;
    const x = other.a.x - edge.a.x, y = other.a.y - edge.a.y;
    const t = (x * uy - y * ux) / determinant;
    const u = (x * dy - y * dx) / determinant;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? edge.index + t : null;
  }

  function clipInkPath(path, start, end) {
    const at = (position) => {
      const index = Math.floor(position);
      return interpolateInkPoint(path[index], path[index + 1], position - index);
    };
    return [at(start), ...path.slice(Math.floor(start) + 1, Math.ceil(end)), at(end)];
  }

  function segmentEraserParts(target, items) {
    const crossingEdges = items.filter((item) => boundsOverlap(item.bounds, target.bounds))
      .flatMap((item) => item.edges ||= inkPathsForEraser(item).flatMap(inkEdges));
    const makePart = (path) => {
      const stroke = { ...target.stroke, shape: undefined, recognize: false, taper: false,
        points: path.map((point) => ({ ...point, ...normalized(point), pressure: point.pressure ?? .5 })) };
      return { stroke, bounds: eraserTargetBounds(stroke), cuts: target.cuts, erased: false };
    };
    return inkPathsForEraser(target).map((path) => {
      if (path.length === 1) return [makePart(path)];
      const crossings = [0, path.length - 1];
      for (const edge of inkEdges(path)) {
        for (const other of crossingEdges) {
          const at = crossingPosition(edge, other);
          if (at !== null) crossings.push(at);
        }
      }
      crossings.sort((a, b) => a - b);
      const stops = crossings.filter((position, index) => !index || position - crossings[index - 1] > .00001);
      return stops.slice(1).map((position, index) => makePart(clipInkPath(path, stops[index], position)));
    });
  }

  function remainingInkParts(groups) {
    return groups.flatMap((parts) => {
      const strokes = [];
      let joined = null;
      for (const part of parts) {
        if (part.erased) joined = null;
        else if (joined) joined.points.push(...part.stroke.points.slice(1));
        else {
          joined = { ...part.stroke, points: [...part.stroke.points] };
          strokes.push(joined);
        }
      }
      return strokes;
    });
  }

  function eraseInk(eraser, stroke, from, to) {
    const start = pixels(from), end = pixels(to), radius = stroke.width / 2;
    const tip = {
      left: Math.min(start.x, end.x) - radius, right: Math.max(start.x, end.x) + radius,
      top: Math.min(start.y, end.y) - radius, bottom: Math.max(start.y, end.y) + radius
    };
    for (const target of eraser.items) {
      const changed = eraser.changes.get(target.stroke);
      if (changed?.length === 0 || !boundsOverlap(tip, target.bounds)) continue;
      if (!(eraser.mode === 'point' && changed) && !probeEraseHit(target, start, end, radius)) continue;
      if (eraser.mode === 'point') {
        if (!changed) eraser.changes.set(target.stroke, [{ ...target.stroke,
          erasures: [...(target.stroke.erasures || []), { width: stroke.width, points: stroke.points }] }]);
      } else if (eraser.mode === 'whole') {
        eraser.changes.set(target.stroke, []);
      } else {
        const parts = target.parts ||= segmentEraserParts(target, eraser.items);
        const hits = parts.flat().filter((part) => !part.erased && probeEraseHit(part, start, end, radius));
        if (!hits.length) continue;
        for (const part of hits) part.erased = true;
        eraser.changes.set(target.stroke, remainingInkParts(parts));
      }
      eraser.revision++;
    }
  }

  function scheduleEraserPreview(candidate) {
    if (candidate.previewFrame !== null) return;
    candidate.previewFrame = requestAnimationFrame(() => {
      candidate.previewFrame = null;
      if (activeStroke === candidate) redrawInk();
    });
  }

  function flushBrushPreview(candidate) {
    if (candidate.previewFrame !== null) cancelAnimationFrame(candidate.previewFrame);
    candidate.previewFrame = null;
    candidate.brushPreview ??= painter.liveBrush(candidate.stroke, wetInk, canvasSize, darkPaper);
    candidate.brushPreview();
  }

  function appendInkPoint(candidate, point) {
    const { stroke, eraser } = candidate;
    const previous = stroke.points.at(-1);
    stroke.points.push(point);
    if (eraser) eraseInk(eraser, stroke, previous, point);
    else if (stroke.tool === 'brush' && stroke.taper) {
      if (candidate.previewFrame === null) {
        candidate.previewFrame = requestAnimationFrame(() => {
          candidate.previewFrame = null;
          if (activeStroke === candidate) flushBrushPreview(candidate);
        });
      }
    } else if (!usesGuide(stroke.tool)) {
      drawSegment(stroke, previous, point);
    }
  }

  function scheduleLassoHold(event, onHold) {
    if (event.pointerType !== 'pen' && event.pointerType !== 'touch') return;
    const at = { clientX: event.clientX, clientY: event.clientY };
    return setTimeout(() => onHold(at), deviceSettings.number('canvasHoldMs'));
  }

  function startSelectionMove(event) {
    event.preventDefault();
    setPanel(null);
    const edit = beginSelectionTransform('handle', 'move');
    if (!edit) return;
    edit.origin = { x: event.clientX, y: event.clientY };
    edit.pointerId = event.pointerId;
    edit.captureTarget = inkCanvas;
    inkCanvas.setPointerCapture(event.pointerId);
    edit.holdTimer = scheduleLassoHold(event, (point) => {
      if (selectionTransform !== edit || edit.dragged) return;
      finishSelectionTransform(false);
      openLassoMenu(point);
    });
    renderSelectionTools();
    renderInkCursor(event);
  }

  surface.addEventListener('pointerdown', (event) => {
    if (event.isPrimary) lastCanvasInput = event.pointerType;
  }, true);

  surface.addEventListener('click', (event) => {
    if (penOnlyActive() && event.pointerType === 'touch') return;
    if (event.target === surface && !activeStroke && !selectionTransform) clearBoardSelection();
  });

  for (const event of ['pointerover', 'pointerdown', 'pointermove']) root.addEventListener(event, detectTabletPen, true);
  document.addEventListener('lecture-pen-device', event => {
    if (!event.detail) pointerPenSeen = false;
    refreshPenAvailability();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    pointerPenSeen = false;
    refreshPenAvailability();
  });

  surface.addEventListener('pointerdown', (event) => {
    if (canvasPage.navigating) return;
    if (penOnlyActive() && event.pointerType === 'touch') return;
    if (event.target === world) {
      // The camera can expose fresh paper before the next raster frame.
      redrawInk();
    } else if (event.target !== inkCanvas) {
      const sheet = event.target.closest('.lui-stack-sheet');
      if (!sheet || !deck.continuous || !event.isPrimary || activeStroke || selectionTransform || rulerDrag) return;
      activateVisiblePage(deck.pages[Number(sheet.dataset.sheetIndex)]);
    }
    if (inlineTextEdit && event.button === 0 && event.isPrimary) {
      finishInlineText();
      return;
    }
    if (!event.isPrimary && event.pointerType === 'touch') clearTimeout(activeStroke?.lassoTimer);
    if (activeStroke || canvasPage.drag || selectionTransform || rulerDrag || !event.isPrimary) return;
    if (penOnlyActive() && android && event.pointerType !== 'pen' && tool !== 'lasso') return;
    if (event.button !== 0 && event.button !== 5) return;
    if (event.button === 0 && tool === 'lasso' && isInsideSelection(event)) return startSelectionMove(event);
    const inputTool = event.button === 5 ? 'erase' : tool === 'ruler' ? 'pen' : tool;
    if (viewportJob && ['lasso','erase'].includes(inputTool)) redrawInk();
    const { width, opacity, angle, response, grade, taper, mode } = settings[inputTool];
    const color = inkColorFor(inputTool);
    let point = readInkPoint(event, world.getBoundingClientRect());
    const guide = inputTool === 'erase' || inputTool === 'lasso' ? null : rulerGuide(point);
    if (tool === 'ruler' && inputTool !== 'erase' && !guide) return;
    if (guide) point = projectToRuler(point, guide);
    hideRecognitionHold();
    const stroke = {
      tool: inputTool, width, opacity, color, angle, response, grade, taper, points: [point],
      monoline: inputTool === 'pen',
      recognize: false
    };
    const hold = recognitionInput.checked && !guide && inputTool !== 'erase' && inputTool !== 'lasso'
      ? { origin: { x: event.clientX, y: event.clientY }, beganAt: performance.now(), anchor: null, duration: Number(holdTimeInput.value), frame: null, completed: false, freehand: null }
      : null;
    liveCanvas.style.opacity = opacity / 100;
    liveCanvas.dataset.layer = inputTool === 'marker' ? 'highlight' : 'ink';
    const eraser = inputTool === 'erase' ? createEraser(mode) : null;
    window.lecturePreviews.jobs.pause();
    activeStroke = {
      pointerId: event.pointerId, key: inkKey(), stroke, guide, hold, eraser, previewFrame: null,
      lassoOrigin: inputTool === 'lasso' ? { x: event.clientX, y: event.clientY } : null, lassoMoved: false
    };
    if (activeStroke.lassoOrigin) {
      selectionFrame.hidden = true;
      renderSelectionTools();
      const candidate = activeStroke;
      candidate.lassoTimer = scheduleLassoHold(event, (at) => {
        if (activeStroke !== candidate || candidate.lassoMoved || tool !== 'lasso') return;
        finishInk(false);
        openLassoMenu(at);
      });
    }
    inkCanvas.setPointerCapture(event.pointerId);
    if (usesGuide(inputTool)) {
      clearWetInk();
      paintStroke(stroke);
    } else if (eraser) {
      eraseInk(eraser, stroke, point, point);
      if (eraser.revision) scheduleEraserPreview(activeStroke);
    } else drawSegment(stroke, point, point);
  });

  document.addEventListener('pointermove', (event) => {
    if (event.target === inkCanvas || event.target === world || activeStroke?.pointerId === event.pointerId) renderInkCursor(event);
    if (activeStroke?.pointerId !== event.pointerId) return;
    const { stroke, guide, hold, eraser } = activeStroke;
    const previousErase = eraser?.revision;
    const bounds = world.getBoundingClientRect();
    const coalesced = event.getCoalescedEvents?.();
    for (const sample of coalesced?.length ? coalesced : [event]) {
      if (activeStroke.lassoOrigin && !activeStroke.lassoMoved && distance(activeStroke.lassoOrigin, { x: sample.clientX, y: sample.clientY }) >= deviceSettings.number('dragPx')) {
        activeStroke.lassoMoved = true;
        clearTimeout(activeStroke.lassoTimer);
      }
      if (!trackRecognition(activeStroke, sample)) continue;
      const point = readInkPoint(sample, bounds);
      const last = stroke.points.at(-1);
      if (hold && Math.hypot((point.x - last.x) * bounds.width, (point.y - last.y) * bounds.height) < .6) continue;
      appendInkPoint(activeStroke, guide ? projectToRuler(point, guide) : point);
    }
    if (usesGuide(stroke.tool)) {
      clearWetInk();
      paintStroke(stroke);
    }
    if (eraser && eraser.revision !== previousErase) scheduleEraserPreview(activeStroke);
  });

  document.addEventListener('pointerup', (event) => {
    if (activeStroke?.pointerId !== event.pointerId) return;
    if (activeStroke.lassoOrigin && !activeStroke.lassoMoved && distance(activeStroke.lassoOrigin, { x: event.clientX, y: event.clientY }) < deviceSettings.number('dragPx')) {
      finishInk(false);
      selectAtPoint(event);
      return;
    }
    const { stroke, guide, hold } = activeStroke;
    if (hold?.anchor && !hold.completed && performance.now() - hold.startedAt >= hold.duration
      && distance(hold.anchor, { x: event.clientX, y: event.clientY }) < 4) completeRecognition(activeStroke);
    if (hold?.completed) return finishInk();
    let point = readInkPoint(event, world.getBoundingClientRect());
    if (guide) point = projectToRuler(point, guide);
    const last = stroke.points.at(-1);
    if (point.x !== last.x || point.y !== last.y) appendInkPoint(activeStroke, { ...point, pressure: last.pressure, tilt: last.tilt, twist: last.twist });
    finishInk();
  });

  function discardInk(event) {
    if (activeStroke?.pointerId === event.pointerId) finishInk(false);
  }

  document.addEventListener('pointercancel', discardInk);
  surface.addEventListener('contextmenu', (event) => {
    if (isInlineTextControl(event.target) || event.button !== 2 || lastCanvasInput !== 'mouse'
      || (event.pointerType && event.pointerType !== 'mouse')) return;
    finishInlineText();
    if (tool !== 'lasso') {
      const point = pixels(readInkPoint(event, world.getBoundingClientRect()));
      if (!canvasItemAt(point)) return;
      tool = 'lasso';
      setBoardSelection([]);
      renderInkPalette();
      hideInkCursor();
    }
    event.preventDefault();
    finishInk(false);
    if (selectionTransform?.mode === 'handle') finishSelectionTransform(false);
    openLassoMenu(event);
  });

  selectionFrame.addEventListener('pointerdown', event => {
    let handle = event.target.closest(selectionHandleSelector);
    if (!handle || event.button !== 0 || !event.isPrimary || !selectedStrokes.length || activeStroke || canvasPage.drag
      || canvasPage.navigating) return;
    // Overlapping touch targets still select the control nearest the visible glyph.
    const hit = {x:event.clientX,y:event.clientY};
    let nearest = Infinity;
    for (const candidate of selectionFrame.querySelectorAll(selectionHandleSelector)) {
      if (candidate.hidden) continue;
      const rect = candidate.getBoundingClientRect();
      if (hit.x < rect.left || hit.x > rect.right || hit.y < rect.top || hit.y > rect.bottom) continue;
      const offset = distance(hit,{x:rect.left + rect.width / 2,y:rect.top + rect.height / 2});
      if (offset < nearest) { nearest = offset; handle = candidate; }
    }
    event.preventDefault();
    setPanel(null);
    const control = handle.dataset.shapeControl || '';
    const action = handle.dataset.selectionHandle || (control === 'center' ? 'move'
      : control.startsWith('end-') || control.startsWith('vertex-') ? 'geometry' : 'resize');
    const edit = beginSelectionTransform('handle', action);
    if (!edit) return;
    const point = pixels(readInkPoint(event, world.getBoundingClientRect()));
    edit.pointerId = event.pointerId;
    edit.captureTarget = handle;
    edit.startDistance = Math.max(1, distance(point, edit.center));
    edit.startAngle = Math.atan2(point.y - edit.center.y, point.x - edit.center.x);
    const stroke=edit.strokes.length===1 && edit.strokes[0];
    if (control === 'center') {
      edit.origin = { x:event.clientX, y:event.clientY };
      edit.centerControl = true;
    } else if (control.startsWith('vertex-')) {
      const index = Number(control.slice('vertex-'.length));
      const original = pixels(stroke.points[index]);
      edit.vertex = { index, original, start:point, destination:original, moved:false };
    } else if (control.startsWith('end-')) {
      const indices=shapeEndpoints(stroke), side=Number(control.slice('end-'.length));
      const [from,to]=[pixels(stroke.points[indices[1-side]]),pixels(stroke.points[indices[side]])];
      const length=distance(from,to);
      if (!length) { finishSelectionTransform(false); return; }
      const unit={x:(to.x-from.x)/length,y:(to.y-from.y)/length};
      const headDepth=stroke.points.reduce((deep,p,i)=>{
        const tip=i>=indices[1] ? pixels(stroke.points[indices[1]]) : pixels(stroke.points[indices[0]]);
        return Math.max(deep,distance(tip,pixels(p)));
      },0);
      edit.endpoint={indices,side,start:point,length,unit,amount:0,minLength:Math.min(length,Math.max(stroke.width,2*headDepth))};
    } else if (edit.action === 'resize') {
      const frame = shapeGeometry(stroke);
      if (frame) {
        edit.reshape = { frame, start:point, control, pivot:frame.ellipse ? {x:0,y:0} : frame.low };
        if (control.startsWith('corner-')) {
          const index = Number(control.slice('corner-'.length));
          edit.reshape.corner = window.lectureShapes.project(frame,pixels(stroke.points[index]));
          edit.reshape.pivot = window.lectureShapes.project(frame,pixels(stroke.points[(index+2)%4]));
        }
        if (!frame.uniform || edit.reshape.corner) edit.resizeAxes = { x:1, y:1 };
      }
    }
    handle.setPointerCapture(event.pointerId);
    renderSelectionTools();
    hideInkCursor();
  });

  document.addEventListener('pointermove', (event) => {
    const edit = selectionTransform;
    if (edit?.mode !== 'handle' || edit.pointerId !== event.pointerId) return;
    if (!event.buttons) {
      finishSelectionTransform(false);
      return;
    }
    readHandleMovement(edit, event);
    if (edit.action !== 'move' || edit.dragged) showTransformPreview(edit);
  });

  document.addEventListener('pointerup', (event) => {
    const edit = selectionTransform;
    if (edit?.mode !== 'handle' || edit.pointerId !== event.pointerId) return;
    readHandleMovement(edit, event);
    const tap = edit.action === 'move' && !edit.dragged && !edit.centerControl;
    finishSelectionTransform(true);
    if (tap) selectAtPoint(event, true);
    renderInkCursor(event);
  });

  document.addEventListener('pointercancel', (event) => {
    if (selectionTransform?.mode === 'handle' && selectionTransform.pointerId === event.pointerId) finishSelectionTransform(false);
  });
  inkCanvas.addEventListener('pointerenter', event => {
    // Chromium can enter the same element again with a compatibility mouse after pen hover.
    if (event.pointerType !== 'mouse' || lastInkPointer?.pointerType !== 'pen') renderInkCursor(event);
  });
  inkCanvas.addEventListener('pointerleave', event => {
    if (event.pointerType !== 'mouse' || lastInkPointer?.pointerType !== 'pen') hideInkCursor();
  });
  const boardSizeObserver = new ResizeObserver(() => {
    if (screen !== 'canvas') return;
    renderView();
    refreshInkViewport();
    if (openPanel === 'context') positionContextMenu();
    if (openPanel === 'tool') positionToolProperties();
    if (boardConfigDialog.open) window.lecturePaperDialog.refresh();
  });
  boardSizeObserver.observe(surface);
  boardSizeObserver.observe(find('.lui-board-chrome'));
  window.addEventListener('lecture-scheme-change', () => {
    renderPaper();
    redrawInk();
    pageStack.invalidate();
    if (openPanel === 'tool') paintToolPreview();
    if (openPanel === 'context' && contextMenu.dataset.page === 'shapes') renderShapeMenu();
  });

  function refreshIcons() {
    globalThis.lucide?.createIcons({ attrs: { width: 16, height: 16 } });
  }

  function renderBoardName(name) {
    find('#lui-notebook-title').textContent = name;
    boardNameButton.setAttribute('aria-label', `Rename canvas: ${name}`);
    boardNameButton.dataset.tooltip = `Rename canvas · ${name}`;
  }

  function retainInkPositions(previous) {
    const sx = previous.width / world.clientWidth, sy = previous.height / world.clientHeight;
    if (!(sx > 0 && sy > 0) || (sx === 1 && sy === 1)) return;
    replayCache.clear();
    stopViewportJob(); viewportRenderer.reset();
    // Edits share strokes and sometimes individual points. Convert each point
    // once so undo, redo and erasure masks stay in the same paper coordinates.
    const points = new Set(), strokes = new Set(history());
    const collectEdit = edit => {
      for (const stroke of edit.before) strokes.add(stroke);
      for (const stroke of edit.after) strokes.add(stroke);
    };
    for (const edit of boardEdits.get(inkKey()) || []) collectEdit(edit);
    for (const entry of boardRedo.get(inkKey()) || []) {
      if (entry.edit) collectEdit(entry.edit); else strokes.add(entry.stroke);
    }
    for (const stroke of strokes) {
      encodedInk.delete(stroke);
      for (const point of stroke.points) points.add(point);
      for (const mask of stroke.erasures || []) for (const point of mask.points) points.add(point);
    }
    for (const point of points) { point.x *= sx; point.y *= sy; }
  }
  function renderBoard(previousPaperSize, reopening = false) {
    finishInk();
    finishSelectionTransform(false);
    setBoardSelection([]);
    hideInkCursor();
    hideRecognitionHold();
    renderBoardName(deck.document.name);
    updatePageCounter();
    renderView();
    if (deck.continuous) alignStackPage();
    if (previousPaperSize) retainInkPositions(previousPaperSize);
    const region = measureInkViewport();
    // The editor keeps its bitmap layers while Library or Board is in front.
    // Reopen that exact page in place only when its paper, content and camera still match.
    if (reopening && retainedInk && region && retainedInk.key === region.key &&
        retainedInk.page === deck.current && retainedInk.entries === boardInk.get(inkKey()) &&
        retainedInk.version === deck.current.previewVersion && retainedInk.dark === darkPaper) {
      paintSelection();
      updateHistoryButtons();
      retainedInk = null;
    } else redrawInk(region,true);
  }

  function updatePageCounter() {
    const pages = deck.pages;
    const number = pages.indexOf(deck.current) + 1;
    find('.lui-page-position').textContent = `${number} / ${pages.length}`;
    pagePicker.setAttribute('aria-label', `Pages, page ${number} of ${pages.length}`);
  }

  function alignStackPage() {
    const row = pageStack.rows.get(deck.current);
    if (!row) return;
    canvasPage.pan.y = pageStack.start - row.top * canvasPage.zoom;
    canvasPage.render();
  }

  function activateVisiblePage(page) {
    if (!page || page === deck.current) return;
    finishCanvasPropertyEdit();
    persistVisibleCanvas();
    setBoardSelection([]);
    const previous = deck.current;
    deck.select(page);
    pageStack.activate(deck, previous);
    updatePageCounter();
    hideRecognitionHold();
    renderPaper();
    redrawInk(undefined,true);
    queuePreferenceSave();
  }

  function onScreen(next) {
    if (next !== 'canvas' && viewportJob) { stopViewportJob(); rasterKey = null; retainedInk = null; }
    if (next !== 'canvas') viewportRenderer.reset();
    if (next !== 'canvas') imageInput.reset();
    finishInlineText();
    finishInk();
    finishSelectionTransform(false);
    canvasPage.resetInput();
    hideRecognitionHold();
    screen = next;
    if (next !== 'canvas' && !motionLayers.hidden) { trimMotion(); retainedInk = null; }
    setPanel(null);
    if (next === 'canvas') renderBoard(undefined, true);
    if (next === 'canvas') live.textContent = deck.document.name;
    refreshIcons();
  }

  // Existing notebooks use this coordinate unit. Fractional units retain detail on large sheets.
  const inkCoordinateUnit = 4096;
  function encodePoints(points) {
    const samples = new Array(points.length * 3);
    let index = 0;
    for (const {x, y, pressure} of points) {
      samples[index++] = x * inkCoordinateUnit;
      samples[index++] = y * inkCoordinateUnit;
      samples[index++] = Math.round(pressure * 255);
    }
    return samples;
  }

  function decodePoints(samples) {
    if (!Array.isArray(samples) || samples.length % 3 || !samples.every(Number.isFinite)) return [];
    const points = [];
    for (let i = 0; i < samples.length; i += 3) points.push({ x: samples[i] / inkCoordinateUnit, y: samples[i + 1] / inkCoordinateUnit, pressure: clamp(samples[i + 2] / 255, 0, 1) });
    return points;
  }

  function encodeStrokes(strokes) {
    return strokes.map((stroke) => {
      if (encodedInk.has(stroke)) return encodedInk.get(stroke);
      const timeOrigin = Math.round(stroke.points[0]?.time);
      const encoded = {
        ...stroke,
        points: encodePoints(stroke.points),
        ...((stroke.tool === 'fountain' || stroke.tool === 'marker') && stroke.points.some(point => point.twist)
          && { twistSamples: stroke.points.map(point => Math.round(point.twist || 0)) }),
        ...(stroke.tool === 'pencil' && stroke.points.some((point) => point.tilt > 0)
          && { tiltSamples: stroke.points.map((point) => Math.round((point.tilt || 0) * 100)) }),
        ...(Number.isFinite(timeOrigin) && stroke.points.every((point) => Number.isFinite(point.time))
          && { timeOrigin, timeSamples: stroke.points.map((point) => Math.round(point.time - timeOrigin)) }),
        ...(stroke.erasures && { erasures: stroke.erasures.map((mask) => ({ ...mask, points: encodePoints(mask.points) })) })
      };
      encodedInk.set(stroke,encoded);
      return encoded;
    });
  }

  function decodeStrokes(strokes) {
    if (!Array.isArray(strokes)) return [];
    return strokes.flatMap((stroke) => {
      if (!Object.hasOwn(settings, stroke?.tool) || !isInkColor(stroke?.color)) return [];
      if (!Number.isFinite(stroke.width) || stroke.width <= 0 || !Number.isFinite(stroke.opacity) || stroke.opacity < 0 || stroke.opacity > 100) return [];
      const points = decodePoints(stroke.points);
      if (!points.length || (stroke.object && (points.length !== 2 || !['equation', 'image', 'text'].includes(stroke.object)))) return [];
      if (stroke.object === 'equation' && typeof stroke.source !== 'string') return [];
      if (stroke.object === 'image' && typeof stroke.asset !== 'string') return [];
      if (stroke.object === 'text' && (typeof stroke.text !== 'string' || !stroke.text.trim() || stroke.text.length > richText.limit
        || !Number.isFinite(stroke.fontSize) || stroke.fontSize <= 0)) return [];
      if (stroke.rotation !== undefined && !Number.isFinite(stroke.rotation)) return [];
      const { erasures = [], tiltSamples, twistSamples, timeSamples, timeOrigin, imageAdjustment, ...data } = stroke;
      if ((stroke.tool === 'fountain' || stroke.tool === 'marker') && Array.isArray(twistSamples)
        && twistSamples.length === points.length && twistSamples.every(Number.isFinite)) {
        points.forEach((point, index) => { point.twist = ((twistSamples[index] % 360) + 360) % 360; });
      }
      if (stroke.tool === 'pencil' && Array.isArray(tiltSamples) && tiltSamples.length === points.length) {
        for (const [index, point] of points.entries()) {
          if (Number.isFinite(tiltSamples[index])) point.tilt = clamp(tiltSamples[index] / 100, 0, 1);
        }
      }
      if (Array.isArray(timeSamples) && timeSamples.length === points.length && timeSamples.every(Number.isFinite)) {
        const origin = Number.isFinite(timeOrigin) ? timeOrigin : 0;
        points.forEach((point, index) => { point.time = origin + timeSamples[index]; });
      }
      const masks = (Array.isArray(erasures) ? erasures : []).flatMap((mask) => {
        if (!Number.isFinite(mask?.width) || mask.width <= 0) return [];
        const points = decodePoints(mask.points);
        return points.length ? [{ width: mask.width, points }] : [];
      });
      const decoded = { ...data, points, ...(masks.length && { erasures: masks }),
        ...(stroke.object === 'image' && imageAdjust.valid(imageAdjustment) && { imageAdjustment }) };
      // Keep validated pen telemetry packed as well. Re-encoding every
      // timestamp, tilt and twist on the first save of a lecture can block input.
      const samplesFit = (samples, valid) => samples === undefined ||
        (Array.isArray(samples) && samples.length === points.length && samples.every(valid));
      if (!stroke.object && !stroke.erasures && imageAdjustment === undefined &&
          (timeSamples === undefined ? timeOrigin === undefined : Number.isSafeInteger(timeOrigin)) &&
          samplesFit(timeSamples, Number.isSafeInteger) &&
          (tiltSamples === undefined || (stroke.tool === 'pencil' &&
            samplesFit(tiltSamples, n => Number.isInteger(n) && n >= 0 && n <= 100))) &&
          (twistSamples === undefined || (['marker','fountain'].includes(stroke.tool) &&
            samplesFit(twistSamples, n => Number.isInteger(n) && n >= 0 && n < 360))) &&
          points.every((point,i) => Math.round(point.pressure * 255) === stroke.points[i*3+2])) encodedInk.set(decoded,stroke);
      return [decoded];
    });
  }

  async function packLibrary(json) {
    if (!globalThis.CompressionStream) return json;
    const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return `gzip:${btoa(binary)}`;
  }

  async function unpackLibrary(packed) {
    if (!packed.startsWith('gzip:')) return JSON.parse(packed);
    const bytes = Uint8Array.from(atob(packed.slice(5)), (character) => character.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return JSON.parse(await new Response(stream).text());
  }

  function drawingState() {
    return {
      ...drawingPreferences(), inkSlots, selectedInkSlots,
      tools: Object.fromEntries([...Object.keys(selectedInkSlots), 'erase'].map(id => {
        const { width, opacity, angle, response, grade, taper } = settings[id];
        return [id, { width, opacity, angle, response, grade, taper }];
      }))
    };
  }

  function rememberDrawing() { deviceSettings.save('canvasDrawing',structuredClone(drawingState())); }

  function saveNotebooks() {
    libraryEdited = true;
    const state = { notebooks, ink: Array.from(savedBoardInk.entries()), drawing: drawingState() };
    const ids = new Set(state.ink.flatMap(([, entries]) => entries.filter((item) => item.object === 'image').map((item) => item.asset)));
    for (const notebook of notebooks) {
      for (const details of Object.values(notebook.details || {})) {
        for (const page of [details?.firstPage || details, ...(details?.extraPages || [])]) {
          if (page?.background?.asset) ids.add(page.background.asset);
        }
      }
    }
    const media = [...ids].flatMap((id) => boardImages.has(id) ? [[id, boardImages.get(id).data]] : []);
    const assemble = window.lectureSnapshotBlocks.capture(state,media,deviceSettings.number('saveSliceMs'));
    libraryWrite = libraryWrite.then(async () => {
      let savedLocally = false, data;
      try {
        data = await assemble();
        await window.lectureCanvasStorage.write(data.local);
        savedLocally = true;
      } catch { /* The sandbox may block local storage. */ }
      const local = { persisted: savedLocally, media: new Set(savedLocally ? media.map(([id]) => id) : []) };
      if (!window.openai?.setWidgetState || !data) return local;
      try {
        const snapshot = { privateContent: { lectureBoard: await packLibrary(data.widgetJson()) } };
        if (new TextEncoder().encode(JSON.stringify(snapshot)).length > 16 * 1024) return local;
        await window.openai.setWidgetState(snapshot);
        return { ...local, persisted: true };
      } catch { return local; }
    });
    return libraryWrite;
  }

  function restoreBoardImages(media) {
    for (const item of Array.isArray(media) ? media : []) {
      if (!Array.isArray(item) || typeof item[0] !== 'string' || typeof item[1] !== 'string' || !/^data:image\/(?:webp|png|jpeg|gif);base64,/.test(item[1])) continue;
      const [id, data] = item;
      if (boardImages.has(id)) continue;
      if (motion.isGif(data)) {
        animatedAssets.add(id);
        try { boardImages.set(id,motion.lazy(data,()=>pageStack.invalidate())); }
        catch { animatedAssets.delete(id); }
        continue;
      }
      const image = new Image();
      // Retain the bytes even when the user saves before image decoding finishes.
      const ready = new Promise(resolve => { image.addEventListener('load', resolve, { once: true }); image.addEventListener('error', resolve, { once: true }); });
      boardImages.set(id, { image: null, data, ready });
      image.onload = () => {
        retainedInk = null;
        boardImages.set(id, { image, data });
        if (screen === 'canvas') {
          renderPaper();
          redrawInk();
          pageStack.invalidate();
          if (boardConfigDialog.open) window.lecturePaperDialog.refresh();
        }
      };
      image.src = data;
    }
  }

  async function restoreNotebooks(snapshot, readLocal = false) {
    if (libraryEdited) return;
    const revision = ++restoreRevision;
    let state = snapshot?.privateContent;
    try {
      if (typeof state?.lectureBoard === 'string') state = await unpackLibrary(state.lectureBoard);
      else if (!state?.notebooks && readLocal) state = await window.lectureCanvasStorage.read();
    } catch { return; }
    if (revision !== restoreRevision || libraryEdited) return;
    const saved = state?.notebooks;
    if (!Array.isArray(saved)) return;
    notebooks = saved.filter((entry) => {
      if (typeof entry?.id !== 'string' || typeof entry.name !== 'string' || !Array.isArray(entry.groups) || !entry.groups.length) return false;
      const validGroups = entry.groups.every((group) => Array.isArray(group?.boards) && group.boards.length && group.boards.every((board) => Number.isSafeInteger(board) && board > 0));
      return validGroups && entry.groups.some((group) => group.boards.includes(entry.selected));
    });
    for (const item of Array.isArray(state.ink) ? state.ink : []) {
      if (!Array.isArray(item) || typeof item[0] !== 'string' || !Array.isArray(item[1])) continue;
      savedBoardInk.set(item[0], item[1]);
      boardInk.set(item[0], decodeStrokes(item[1]));
    }
    restoreBoardImages(state.media);
    const drawing = deviceSettings.habit('canvasDrawing', state.drawing);
    if (drawing) {
      restoreDrawingPreferences(drawing);
      restoreToolPreferences(drawing.tools);
      if (Array.isArray(drawing.inkSlots)) {
        for (let index = 0; index < inkSlots.length; index++) {
          const color = drawing.inkSlots[index];
          if (isInkColor(color)) inkSlots[index] = validHexColor(color) || color;
        }
      }
      for (const id of Object.keys(selectedInkSlots)) {
        const one = drawing.selectedInkSlots?.[id];
        if (Number.isInteger(one) && one >= 0 && one < inkSlots.length) selectedInkSlots[id] = one;
      }
    }
    if (!isDraft()) {
      current = notebooks.find((notebook) => notebook.id === current.id) || makeNotebook(`draft-${++draftNumber}`, 'Untitled canvas');
      deck = new CanvasPages(current, current.selected);
    }
    if (screen === 'library' && !readLocal) window.lectureCatalog.render();
    if (screen === 'canvas') renderBoard();
    refreshIcons();
  }

  function openBoard(notebook) {
    boardOrigin = screen === 'map' ? 'map' : 'library';
    current = notebook;
    deck = new CanvasPages(notebook, notebook.selected);
    const brush = deviceSettings.habit('canvasBrush','pen');
    tool = lastBrush = Object.hasOwn(selectedInkSlots,brush) ? brush : 'pen';
    previousBrush = 'pencil';
    resetView({initialZoom:deviceSettings.habit('canvasZoom',1)});
    show('canvas');
  }

  function resetView({ preserveZoom = false, initialZoom } = {}) {
    if (!preserveZoom) canvasPage.resetZoom(initialZoom);
    canvasPage.resetInput();
    rulerDrag = null;
    ruler = { ...defaultRuler };
  }

  function openPageList() {
    persistVisibleCanvas();
    for (const button of pageList.querySelectorAll('[data-page-view]')) {
      button.setAttribute('aria-pressed', String((button.dataset.pageView === 'continuous') === deck.continuous));
    }
    pageRows.replaceChildren(...deck.pages.map((page, index) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'lui-page-row';
      row.dataset.pageIndex = index;
      if (page === deck.current) row.setAttribute('aria-current', 'page');
      const thumbnail = document.createElement('span');
      thumbnail.className = 'lui-page-thumbnail';
      thumbnail.style.backgroundColor = validHexColor(page.paperColor) || 'var(--paper)';
      const img = new Image();
      img.alt = '';
      img.loading = 'lazy';
      savedPreview(page, deck.key(page)).then(src => {
        if (src && row.isConnected) { img.src = src; thumbnail.append(img); }
      });
      const label = 'Page ' + (index + 1);
      if (page.pageName) row.setAttribute('aria-label', label + ' · ' + page.pageName);
      const caption = document.createElement('span');
      caption.textContent = page.pageName || label;
      row.append(thumbnail, caption);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'lui-page-remove';
      remove.setAttribute('aria-label', 'Delete ' + label.toLowerCase());
      remove.title = remove.getAttribute('aria-label');
      remove.dataset.removePage = index;
      remove.innerHTML = '<span class="lui-action-art" data-art="trash" aria-hidden="true"></span>';
      const entry = document.createElement('div');
      entry.className = 'lui-page-entry';
      entry.dataset.pageEntry = index;
      const grip = document.createElement('button');
      grip.type = 'button';
      grip.className = 'lui-page-grip';
      grip.setAttribute('aria-label', 'Reorder ' + label.toLowerCase());
      grip.title = 'Drag to reorder or press Up / Down';
      grip.textContent = '⠿';
      entry.append(grip, row, remove);
      return entry;
    }));
    setPanel('pages');
    const selected = pageRows.querySelector('[aria-current="page"]');
    selected.focus({ preventScroll: true });
    selected.scrollIntoView({ block: 'nearest' });
  }

  function savePageOrder() {
    const id=deck.documentId;
    renderBoard();
    saveNotebooks().then(result => {
      if (result.persisted) window.lectureWorkspace.documents.saved({kind:'canvas',id});
      else boardStatus('Couldn’t save the pages. Check device storage.');
    });
  }
  function moveCanvasPage(page,index) {
    persistVisibleCanvas();
    if (deck.move(page,index)) savePageOrder();
  }
  async function duplicatePage(page) {
    persistVisibleCanvas();
    const source = deck.key(page);
    deck.select(page);
    const {paper,paperColor,page:paperSize,background,pageName} = page;
    const duplicate = deck.insertAfterCurrent(structuredClone({id:crypto.randomUUID(),paper,paperColor,page:paperSize,background,pageName}));
    const key = deck.key(duplicate);
    boardInk.set(key,structuredClone(boardInk.get(source) || []));
    dirtyCanvases.add(key);
    renderBoard();
    await persistVisibleCanvas();
  }
  function pageActions(page) {
    const index=deck.pages.indexOf(page);
    if (index < 0) return;
    setPanel(null);
    const {modal,action,el}=window.lectureLinks;
    const panel=modal('Page '+(index+1));
    const name=el('input');
    name.setAttribute('aria-label','Page name');
    name.placeholder='Page name';
    name.value=page.pageName || '';
    name.maxLength=80;
    function run(label,task) { return action(label, () => {panel.close();return task();}); }
    const moveUp=run('Move page up',()=>moveCanvasPage(page,index-1)), moveDown=run('Move page down',()=>moveCanvasPage(page,index+1));
    moveUp.disabled=index===0;
    moveDown.disabled=index===deck.pages.length-1;
    panel.append(name,run('Rename page',()=>{
      page.pageName=name.value.trim();
      savePageOrder();
    }),run('Duplicate page',()=>duplicatePage(page)),
      run('Edit page settings',async()=>{await changePage(page);openBoardConfiguration();}),
      moveUp,moveDown,run('Delete page',()=>askToRemovePage(index)));
  }

  pageRows.addEventListener('contextmenu',event=>{
    const entry=event.target.closest('[data-page-entry]');
    if (!entry) return;
    event.preventDefault();
    pageActions(deck.pages[Number(entry.dataset.pageEntry)]);
  });
  pageRows.addEventListener('keydown',event=>{
    const grip=event.target.closest('.lui-page-grip');
    if (!grip || !['ArrowUp','ArrowDown','ContextMenu'].includes(event.key)) return;
    event.preventDefault();
    const index=Number(grip.parentElement.dataset.pageEntry);
    const page=deck.pages[index];
    if (event.key==='ContextMenu') {pageActions(page);return;}
    const to=clamp(index+(event.key==='ArrowUp'?-1:1),0,deck.pages.length-1);
    moveCanvasPage(page,to);
    openPageList();
    pageRows.querySelector(`[data-page-entry="${to}"] .lui-page-grip`)?.focus();
  });
  pageRows.addEventListener('pointerdown',event=>{
    const grip=event.target.closest('.lui-page-grip');
    if (!grip || !event.isPrimary || event.button!==0) return;
    const row=grip.parentElement, index=Number(row.dataset.pageEntry);
    pageDrag={pointer:event.pointerId,page:deck.pages[index],row,target:row};
    grip.setPointerCapture(event.pointerId);
    row.classList.add('lui-page-dragging');
  });
  pageRows.addEventListener('pointermove',event=>{
    if (pageDrag?.pointer!==event.pointerId) return;
    const bounds=pageRows.getBoundingClientRect();
    const margin=24;
    if (event.clientY<bounds.top+margin) pageRows.scrollTop-=margin;
    else if (event.clientY>bounds.bottom-margin) pageRows.scrollTop+=margin;
    const hit=document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-page-entry]');
    if (!hit || hit===pageDrag.target) return;
    pageDrag.target.classList.remove('lui-page-drop-target');
    pageDrag.target=hit;
    if (hit!==pageDrag.row) hit.classList.add('lui-page-drop-target');
  });
  function finishPageDrag(event,commit) {
    if (pageDrag?.pointer!==event.pointerId) return;
    const {page,row,target}=pageDrag;
    pageDrag=null;
    row.classList.remove('lui-page-dragging');
    target.classList.remove('lui-page-drop-target');
    if (!commit || target===row || !target.isConnected) return;
    moveCanvasPage(page,Number(target.dataset.pageEntry));
    openPageList();
  }
  pageRows.addEventListener('pointerup',event=>finishPageDrag(event,true));
  pageRows.addEventListener('lostpointercapture',event=>finishPageDrag(event,false));
  pageRows.addEventListener('click',event=>{
    if (!event.target.closest('.lui-page-grip')) return;
    pageActions(deck.pages[Number(event.target.parentElement.dataset.pageEntry)]);
  });

  async function changePage(page) {
    if (page === undefined) return;
    finishCanvasPropertyEdit();
    finishSelectionTransform(false);
    persistVisibleCanvas();
    setPanel(null);
    if (page === deck.current) {
      if (deck.continuous) alignStackPage();
      pagePicker.focus();
      return;
    }
    if (page) deck.select(page);
    else deck.insertAfterCurrent();
    resetView({ preserveZoom: true });
    renderBoard();
    pagePicker.focus({ preventScroll: true });
    live.textContent = pagePicker.getAttribute('aria-label');
    if (!page) dirtyCanvases.add(inkKey());
    const saved = await (page ? saveNotebooks() : persistVisibleCanvas());
    if (saved && !saved.persisted) boardStatus('Couldn’t save these pages. Check device storage.');
  }

  function setPageView(mode) {
    setPanel(null);
    deviceSettings.save('canvasPageView',mode);
    if (deck.continuous !== (mode === 'continuous')) {
      persistVisibleCanvas();
      deck.document.pageView = mode;
      resetView();
      renderBoard();
      saveNotebooks().then(result => { if (!result.persisted) boardStatus('Couldn’t save the page view.'); });
    }
    pagePicker.focus({ preventScroll: true });
  }

  function askToRemovePage(index) {
    const page = deck.pages[index];
    if (!page) return;
    pendingPageRemoval = { deck, page };
    find('#lui-delete-page-title').textContent = `Delete page ${index + 1}?`;
    find('.lui-delete-page-message').textContent = deck.pages.length === 1
      ? 'This is the last page. It will be replaced with a blank page in this Canvas.'
      : 'The page and its contents will be removed from this Canvas.';
    deletePageDialog.returnValue = '';
    window.lecturePanels.showDialog(deletePageDialog);
  }

  deletePageDialog.addEventListener('close', () => {
    const target = pendingPageRemoval;
    pendingPageRemoval = null;
    if (!target || target.deck !== deck || screen !== 'canvas' || deletePageDialog.returnValue !== 'delete') return;
    persistVisibleCanvas();
    const key = deck.key(target.page);
    deletedPages.add(target.page);
    deck.remove(target.page);
    for (const store of [boardInk, savedBoardInk, boardEdits, boardRedo, dirtyCanvases]) store.delete(key);
    setPanel(null);
    renderBoard();
    const id = deck.documentId;
    const savePage = deck.current === deck.first && !deck.first.thumbnail && !deck.first.previewSize;
    const saved = savePage
      ? persistCanvasPage(id, deck.current, inkKey(), { width: world.clientWidth, height: world.clientHeight })
      : saveNotebooks();
    saved.then(result => {
      if (!result.persisted) boardStatus('Couldn’t save the page deletion. Check device storage.');
      else if (!savePage) window.lectureWorkspace.documents.saved({kind: 'canvas', id});
    });
    pagePicker.focus({ preventScroll: true });
  });

  function boardStatus(message, duration = 5000) {
    const status = find('.lui-board-status');
    status.textContent = message;
    status.hidden = false;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => { status.hidden = true; }, duration);
  }

  function openBoardRename() {
    finishInk();
    hideInkCursor();
    setPanel(null);
    renameInput.value = deck.document.name;
    renameSubmit.disabled = false;
    window.lecturePanels.showDialog(renameDialog);
    renameInput.focus();
    renameInput.select();
  }

  function renameCurrentBoard() {
    const name = renameInput.value.trim();
    if (!name) return;
    deck.document.name = name;
    renderBoardName(name);
    renameDialog.close();
    live.textContent = `Canvas renamed to ${name}.`;
    if (!isDraft()) {
      const id = deck.documentId;
      saveNotebooks().then(result => { if (result.persisted) window.lectureWorkspace.documents.saved({kind: 'canvas', id}); });
    }
  }

  function drawingPreferences() {
    return {
      penOnly: penOnlyPreference, recognition: recognitionInput.checked,
      holdTime: Number(holdTimeInput.value), eraseMode: settings.erase.mode, defaultTextFormat
    };
  }

  function restoreDrawingPreferences(drawing) {
    penOnlyPreference = drawing.penOnly !== false;
    recognitionInput.checked = drawing.recognition === true;
    if (Number.isFinite(drawing.holdTime)) holdTimeInput.value = drawing.holdTime;
    settings.erase.mode = Object.hasOwn(eraserModes, drawing.eraseMode) ? drawing.eraseMode : 'point';
    const format = textFormatOf(drawing.defaultTextFormat || { font: drawing.defaultTextFont });
    defaultTextFormat = { ...format, fontSize: clamp(Number(format.fontSize) || 24, 1, 96), color: validHexColor(format.color) || null };
    renderPenMode();
  }

  function restoreToolPreferences(preferences) {
    for (const id of [...Object.keys(selectedInkSlots), 'erase']) {
      const saved = preferences?.[id];
      if (!saved) continue;
      const active = settings[id];
      if (Number.isFinite(saved.width)) active.width = clamp(saved.width, active.min, active.max);
      if (id !== 'erase' && Number.isFinite(saved.opacity)) active.opacity = clamp(saved.opacity, 10, 100);
      if (id === 'fountain' && Number.isFinite(saved.angle)) active.angle = clamp(saved.angle, -90, 90);
      if ((id === 'fountain' || id === 'brush') && pressureCurves.has(saved.response)) active.response = saved.response;
      if (id === 'pencil' && pencilGrades.has(saved.grade)) active.grade = saved.grade;
      if (id === 'brush' && typeof saved.taper === 'boolean') active.taper = saved.taper;
    }
  }

  function openBoardConfiguration() {
    finishInk();
    setPanel(null);
    const previousDrawing = drawingPreferences();
    defaultFormatDraft = { ...defaultTextFormat };
    defaultTextFontInput.value = normalizeTextFont(systemFont(defaultTextFormat.font));
    defaultTextSizeInput.value = defaultTextFormat.fontSize;
    defaultTextUsePen.checked = !defaultTextFormat.color;
    defaultTextColorInput.disabled = defaultTextUsePen.checked;
    defaultTextColorInput.value = defaultTextFormat.color ?? paletteColor(inkColorFor('pen'));
    renderTextFormatButtons(defaultTextSettings, defaultFormatDraft);
    canvasPage.configurePaper({
      kindName: 'Canvas', nameLimit: 80, trigger: boardMenuButton,
      details: { ...deck.current, name: deck.document.name, tags: deck.document.tags }, keepImage: true,
      onView(view) { if (view === 'drawing') renderDrawingSettings(); },
      closed(applied) {
        defaultFormatDraft = null;
        if (!applied) restoreDrawingPreferences(previousDrawing);
      },
      apply(changes) {
        const { name, tags, ...paper } = changes;
        Object.assign(deck.current, paper);
        Object.assign(deck.document, { name, tags });
        defaultTextFormat = {
          ...defaultFormatDraft, font: normalizeTextFont(defaultTextFontInput.value),
          fontSize: clamp(Math.round(defaultTextSizeInput.valueAsNumber || 24), 1, 96),
          color: defaultTextUsePen.checked ? null : defaultTextColorInput.value
        };
        deviceSettings.save('textFont',defaultTextFormat.font);
        rememberDrawing();
        renderBoard(canvasSize);
        dirtyCanvases.add(inkKey());
        persistVisibleCanvas();
      }
    });
  }

  function colorDraftFromHex(color, neutralHue = 260) {
    const [red, green, blue] = color.slice(1).match(/../g).map((channel) => parseInt(channel, 16) / 255);
    const brightness = Math.max(red, green, blue);
    const spread = brightness - Math.min(red, green, blue);
    if (!spread) return { hue: neutralHue, saturation: 0, brightness };
    let sector = (green - blue) / spread;
    if (brightness === green) sector = (blue - red) / spread + 2;
    else if (brightness === blue) sector = (red - green) / spread + 4;
    return { hue: (sector * 60 + 360) % 360, saturation: spread / brightness, brightness };
  }

  function pickerColorHex({ hue, saturation, brightness }) {
    const channel = (offset) => {
      const phase = (offset + hue / 60) % 6;
      const intensity = brightness * (1 - saturation * Math.max(0, Math.min(phase, 4 - phase, 1)));
      return Math.round(intensity * 255).toString(16).padStart(2, '0');
    };
    return `#${[5, 3, 1].map(channel).join('')}`;
  }

  function renderColorPicker(updateHex = true) {
    const { hue, saturation, brightness } = colorDraft;
    const color = pickerColorHex(colorDraft);
    colorDialog.style.setProperty('--picker-hue', `hsl(${hue} 100% 50%)`);
    colorDialog.style.setProperty('--picker-x', `${saturation * 100}%`);
    colorDialog.style.setProperty('--picker-y', `${(1 - brightness) * 100}%`);
    colorDialog.style.setProperty('--chip-color', color);
    colorHue.value = Math.min(359, Math.round(hue));
    colorSaturation.value = Math.round(saturation * 100);
    colorBrightness.value = Math.round(brightness * 100);
    if (updateHex) colorHex.value = color.toUpperCase();
    colorHex.removeAttribute('aria-invalid');
    colorError.hidden = true;
    useColor.disabled = false;
  }

  const colorTray=find('.lui-color-tray'), saveSwatch=find('#lui-save-swatch');
  function renderColorTray() {
    const target=colorPickerTarget;
    colorTray.replaceChildren(...inkSlots.map((value,index)=>{
      const button=document.createElement('button'), color=paletteColor(value);
      button.type='button';
      button.className='lui-ink-well';
      button.style.setProperty('--chip-color',color);
      button.setAttribute('aria-pressed',String(target.selected===index));
      button.setAttribute('aria-label','Saved color '+(index+1)+' '+color.toUpperCase());
      button.title=button.getAttribute('aria-label');
      const swatch=document.createElement('span');
      swatch.className='lui-ink-dot';
      button.append(swatch);
      button.onclick=()=>{
        target.selected=index;
        colorDraft=colorDraftFromHex(color,colorDraft.hue);
        renderColorPicker();
        renderColorTray();
        colorTray.children[index].focus({preventScroll:true});
      };
      return button;
    }));
    saveSwatch.parentElement.hidden = target.slot!==null;
    saveSwatch.disabled = target.selected<0;
  }

  function openColorPicker(trigger, color, slot = null, onChoose = null, title = '') {
    colorPickerTarget = { trigger, slot, onChoose, selected:slot ?? inkSlots.findIndex(value=>paletteColor(value)===color) };
    saveSwatch.checked=false;
    renderColorTray();
    colorDraft = colorDraftFromHex(color);
    find('#lui-color-title').textContent = title || (onChoose ? 'More colors' : slot === null ? 'More paper colors' : `Edit ink color ${slot + 1}`);
    find('.lui-color-sliders').open = false;
    renderColorPicker();
    window.lecturePanels.showDialog(colorDialog);
  }

  function readColorHex() {
    const value = colorHex.value.trim().replace(/^#/, '');
    const color = validHexColor(`#${value}`);
    if (!color) {
      useColor.disabled = true;
      colorHex.setAttribute('aria-invalid', 'true');
      colorError.hidden = value.length < 6 && document.activeElement === colorHex;
      return;
    }
    colorDraft = colorDraftFromHex(color, colorDraft.hue);
    renderColorPicker(false);
  }

  function moveColorMarker(event) {
    const bounds = colorSpectrum.getBoundingClientRect();
    colorDraft.saturation = clamp((event.clientX - bounds.left) / bounds.width, 0, 1);
    colorDraft.brightness = 1 - clamp((event.clientY - bounds.top) / bounds.height, 0, 1);
    renderColorPicker();
  }

  function confirmColor() {
    if (!colorPickerTarget || !colorDraft || useColor.disabled) return;
    const { slot, selected, onChoose } = colorPickerTarget;
    const updateSlot = slot ?? (saveSwatch.checked ? selected : -1);
    const color = pickerColorHex(colorDraft);
    colorDialog.close();
    if (updateSlot>=0 && color!==paletteColor(inkSlots[updateSlot])) {
      inkSlots[updateSlot] = color;
      renderInkPalette();
      rememberDrawing();
      saveNotebooks();
    }
    if (onChoose) onChoose(color);
  }

  function chooseTool(selection) {
    finishInk();
    finishSelectionTransform(false);
    hideInkCursor();
    if (selection === tool && settings[selection].max) {
      setPanel(openPanel === 'tool' ? null : 'tool');
      return;
    }
    if (selection !== tool) {
      setBoardSelection([]);
      clearWetInk();
    }
    const hideRuler = selection === 'ruler' && tool === 'ruler' && ruler.visible;
    if (Object.hasOwn(selectedInkSlots, selection) && selection !== lastBrush) {
      previousBrush = lastBrush;
      lastBrush = selection;
      deviceSettings.save('canvasBrush',selection);
    }
    tool = hideRuler ? 'pen' : selection;
    if (selection === 'ruler') ruler.visible = !hideRuler;
    renderInkPalette();
    renderRuler();
    setPanel(null);
    renderSelectionFrame();
  }

  window.lectureStylus.bind(drawingPage, 'canvas', (action,event) => {
    if (action === 'hoverChanged') return renderInkCursor();
    if (action === 'delete') {
      if (!selectedStrokes.length || inlineTextEdit || rulerDrag) return false;
      if (activeStroke && !activeStroke.lassoOrigin) return false;
      finishInk(false);
      finishSelectionTransform(false);
      return deleteCanvasItems(selectedStrokes);
    }
    if (activeStroke || inlineTextEdit || selectionTransform || rulerDrag || canvasPage.navigating) return false;
    if (action === 'copy') return copySelection();
    if (action === 'paste') {
      // Standard browser paste events include files even when async read permission is denied.
      if (!window.lectureClipboard.preferRead && event?.isTrusted && (event.ctrlKey || event.metaKey) &&
          event.code === 'KeyV') return false;
      pasteSelection(keyboardPasteAnchor());
      setPanel(null);
      return;
    }
    if (action === 'undo') return undoCurrentBoard();
    if (action === 'redo') return redoCurrentBoard();
    if (action === 'toggleEraser') return chooseTool(tool === 'erase' ? lastBrush : 'erase');
    if (action === 'previousBrush') return chooseTool(tool === lastBrush ? previousBrush : lastBrush);
    if (action === 'nextBrush') {
      const brushes = Object.keys(selectedInkSlots);
      return chooseTool(brushes[(brushes.indexOf(tool) + 1) % brushes.length]);
    }
    if (action === 'settings' && settings[tool].max) return setPanel('tool');
    const id = inkTargetTool();
    const slot = selectedInkSlots[id];
    if (action === 'palette' || action === 'nextColor') {
      if (slot === undefined) return;
      const next = action === 'palette' ? slot : (slot + 1) % inkWells.length;
      return chooseInkSlot(inkWells[next], next);
    }
    if (action !== 'slideUp' && action !== 'slideDown') return;
    const brush = settings[id];
    if (!brush.max) return;
    const step = brush.step && (brush.width < 1 || (brush.width === 1 && action === 'slideDown')) ? brush.step : 1;
    const width = clamp(Number((brush.width + (action === 'slideUp' ? step : -step)).toFixed(1)), brush.min, brush.max);
    if (width === brush.width) return;
    brush.width = width;
    renderInkCursor();
    boardStatus(brush.label + ' · ' + width + ' px', deviceSettings.number('brushReadoutMs'));
    queuePreferenceSave();
  });

  function chooseInkSlot(button, slot) {
    const id = inkTargetTool();
    if (!Object.hasOwn(selectedInkSlots, id)) return;
    if (selectedInkSlots[id] === slot) {
      finishInk();
      setPanel(null);
      openColorPicker(button, paletteColor(inkSlots[slot]), slot);
    } else {
      selectedInkSlots[id] = slot;
      renderInkPalette();
      if (openPanel === 'tool') paintToolPreview();
      rememberDrawing();
      saveNotebooks();
    }
  }

  useColor.addEventListener('click',confirmColor);
  colorDialog.querySelector('[data-action="cancel-color"]').addEventListener('click',()=>colorDialog.close());
  root.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button || event.composedPath().includes(colorDialog) || button.hasAttribute('data-route')
      || button.closest('[data-screen="mini"], [data-screen="map"]')) return;
    const { action, pageIndex, tool: selection, inkSlot, insertShape: shape, eraseMode, textStyle, textAlign } = button.dataset;
    if (button.dataset.pageView) return setPageView(button.dataset.pageView);
    if (button.dataset.removePage !== undefined) return askToRemovePage(Number(button.dataset.removePage));
    if (action === 'toggle-selection-properties') return showSelectionProperties(!selectionPropertiesOpen);
    if (action === 'context-properties') return showSelectionProperties(true);
    if (action === 'delete-ink-selection') return deleteCanvasItems(selectedStrokes);
    if (action === 'finish-inline-text') return finishInlineText();
    if (action === 'edit-selected-text') {
      const item = selectedTextBox();
      if (item) openInlineText({ key: inkKey() }, item);
      return;
    }
    if (action === 'delete-inline-text') {
      const item = inlineTextEdit?.item || selectedTextBox();
      finishInlineText(false);
      if (item) deleteCanvasItems([item]);
      return;
    }
    if (textAlign && equationAlignment.contains(button)) {
      const [item] = selectedStrokes;
      if (item?.object === 'equation') {
        const box = pointBounds(item.points.map(pixels));
        const width = Math.max(box.width, textBoxWidth(boardInsertionAnchor()));
        const points = width > box.width ? itemBox({ ...normalized(boxCenter(box)), centered:true },width,box.height) : item.points;
        replaceCanvasItems(inkKey(),new Map([[item,{ ...item, points, alignment:textAlign }]]));
      }
      return;
    }
    if (textStyle || textAlign) {
      if (defaultFormatDraft && defaultTextSettings.contains(button)) {
        const format = defaultFormatDraft;
        if (textStyle) format[textStyle] = !format[textStyle];
        else format.alignment = textAlign;
        renderTextFormatButtons(defaultTextSettings, format);
      } else if (!inlineTextTools.hidden) {
        if (textStyle === 'bold') return toggleTextBold();
        const format = inlineTextEdit || selectedTextBox();
        if (format) changeTextFormat(textStyle ? { [textStyle]: format[textStyle] !== true } : { alignment: textAlign });
        if (inlineTextEdit && event.detail) inlineTextInput.focus({ preventScroll: true });
      }
      return;
    }
    finishInlineText();
    if (pageIndex !== undefined) return changePage(deck.pages[Number(pageIndex)]);
    if (selection) return chooseTool(selection);
    if (inkSlot !== undefined) return chooseInkSlot(button, Number(inkSlot));
    if (Object.hasOwn(eraserModes, eraseMode)) {
      settings.erase.mode = eraseMode;
      renderEraserOptions();
      if (openPanel === 'tool') rememberDrawing();
    }
    if (action === 'leave-board' && !window.lectureLinks.back()) show(boardOrigin);
    if (action === 'rename-board' || action === 'menu-rename') openBoardRename();
    if (action === 'cancel-rename') renameDialog.close();
    if (action === 'confirm-rename') renameCurrentBoard();
    if (action === 'board-menu') setPanel(openPanel === 'menu' ? null : 'menu');
    if (action === 'insert-menu') setPanel(openPanel === 'insert' ? null : 'insert');
    if (action === 'board-config') openBoardConfiguration();
    if (action === 'board-insert-shape') {
      finishInk();
      contextAnchor = boardInsertionAnchor();
      setPanel('context');
      showContextPage('shapes');
      find('.lui-shape-grid button').focus({ preventScroll: true });
    }
    if (action === 'board-insert-pdf') {
      finishInk();
      pdfInsertion = boardInsertionAnchor();
      setPanel(null);
      pdfPicker.value = '';
      pdfPicker.click();
    }
    if (action === 'cancel-pdf') pdfDialog.close();
    if (action === 'confirm-pdf') confirmPdfPage();
    if (action === 'context-copy') copySelection();
    if (action === 'context-paste') {
      pasteSelection();
      setPanel(null);
    }
    if (action === 'context-delete') deleteCanvasItems(selectedStrokes);
    if (action === 'context-arrange' || action === 'board-arrange') arrangeCanvasLayers();
    if (action === 'context-resize' || action === 'context-rotate') openTransformOptions(action === 'context-resize' ? 'resize' : 'rotate');
    if (action === 'context-transform-back') {
      finishSelectionTransform(false);
      showContextPage('actions');
    }
    if (action === 'context-transform-apply') {
      finishSelectionTransform(true);
      setPanel(null);
    }
    if (action === 'context-recognize') {
      recognizeSelection();
      setPanel(null);
    }
    if (action === 'context-text') convertHandwritingToText();
    if (action === 'context-equation') openEquationDialog(equationSources());
    if (action === 'board-insert-equation' || action === 'context-insert-equation') {
      finishInk();
      openEquationDialog([], action === 'board-insert-equation' ? boardInsertionAnchor() : contextAnchor);
    }
    if (action === 'cancel-equation') equationDialog.close();
    if (action === 'confirm-equation') confirmEquation();
    if (action === 'context-insert-text' || action === 'board-insert-text') {
      finishInk();
      openInlineText(action === 'board-insert-text' ? boardInsertionAnchor() : contextAnchor);
    }
    if (action === 'context-text-tags') {
      let item=selectedTextBox();
      if (!item) return;
      setPanel(null);
      const key=inkKey();
      window.lectureLinks.tagLocation(item.text,item.textTags,tags=>{
        const entries=history();
        if (key!==inkKey() || !entries.includes(item)) return;
        const updated={...item,textTags:tags};
        commitBoardEdit(key,entries.map(entry=>entry===item?updated:entry),[updated]);
        item=updated;
      });
    }
    if (action === 'context-edit-image' && selectedStrokes.length === 1) openImageEditor(selectedStrokes[0]);
    if (action === 'context-create-image') createImageFromSelection();
    if (button.dataset.imageMode) changeImageMode(button.dataset.imageMode);
    if (imageEdit && action === 'rotate-image') {
      const edit = imageEdit.adjustment;
      edit.turns = (edit.turns + 1) % 4;
      edit.crop = imageAdjust.rotateQuad(edit.crop);
      edit.warp = imageAdjust.rotateQuad(edit.warp);
      refreshImageSource();
    }
    if (imageEdit && action === 'reset-image-edit') {
      imageEdit.adjustment = imageAdjust.draft();
      refreshImageSource();
    }
    if (action === 'apply-image-edit') applyImageEdit();
    if (action === 'cancel-image-edit') imageEditDialog.close();
    if (action === 'context-shapes') showContextPage('shapes');
    if (action === 'context-shape-back') {
      if (contextAnchor?.centered) {
        setPanel('insert');
        find('[data-action="board-insert-shape"]').focus({ preventScroll: true });
      }
      else showContextPage('actions');
    }
    if (shape) {
      insertShape(shape);
      setPanel(null);
    }
    if (action === 'context-image' || action === 'board-insert-image') {
      finishInk();
      const target = action.startsWith('board-') ? boardInsertionAnchor()
        : { ...contextAnchor, boardWidth: canvasSize.width, boardHeight: canvasSize.height };
      setPanel(null);
      imageInput.open(target);
    }
    if (action === 'add-page') return changePage(null);
    if (['zoom-in', 'zoom-out', 'zoom-reset', 'zoom-fit'].includes(action)) {
      finishInk();
      canvasPage.resetInput();
      if (action === 'zoom-fit') canvasPage.fitPage();
      else canvasPage.setZoom(window.lecturePages.stepZoom(canvasPage.zoom, action === 'zoom-in' ? 1 : -1, canvasPage.limits), action === 'zoom-reset');
      if (action === 'zoom-reset' && deck.continuous) alignStackPage();
    }
    if (action === 'undo-ink' || action === 'redo-ink') {
      finishInk();
      finishSelectionTransform(false);
      if (action === 'undo-ink') undoCurrentBoard();
      else redoCurrentBoard();
    }
    if (action === 'toggle-pages') openPageList();
  });

  function startNumberDrag(event) {
    if (event.button !== 0 || !event.isPrimary || numberDrag) return;
    const field = event.target.closest('input[type="number"]') || event.target.closest('.lui-property-value')?.querySelector('input');
    if (!field || field.disabled || field.readOnly) return;
    finishCanvasPropertyEdit();
    if (document.activeElement !== field && document.activeElement?.matches('input[type="number"]')) document.activeElement.blur();
    const min = field.min === '' ? -Infinity : Number(field.min);
    const max = field.max === '' ? Infinity : Number(field.max);
    const value = Number.isFinite(field.valueAsNumber) ? field.valueAsNumber : clamp(0, min, max);
    numberDrag = { input: field, id: event.pointerId, y: event.clientY, original: field.value, value, min, max, step: Number(field.step) || 1, moved: false };
    field.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  function updateNumberDrag(event) {
    if (numberDrag?.id !== event.pointerId) return;
    const { input, y, value, step, min, max } = numberDrag;
    const movement = y - event.clientY;
    if (!numberDrag.moved && Math.abs(movement) < 4) return;
    numberDrag.moved = true;
    const next = Number(clamp(value + Math.round(movement / 5) * step, min, max).toFixed(6));
    if (input.valueAsNumber !== next) {
      input.value = next;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }

  function finishNumberDrag(cancel = false) {
    const { input, id, original, moved } = numberDrag;
    const canvasProperty = canvasPropertyInputs.has(input);
    if (cancel && moved && !canvasProperty) {
      input.value = original;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    numberDrag = null;
    if (!cancel && input.hasPointerCapture(id)) input.releasePointerCapture(id);
    if (canvasPropertyEdit?.input === input) finishCanvasPropertyEdit(!cancel);
    if (cancel) return;
    if (moved) {
      if (!canvasProperty && input.value !== original) input.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      input.focus({ preventScroll: true });
      input.select();
    }
  }

  document.addEventListener('pointermove', updateNumberDrag);
  document.addEventListener('pointerup', (event) => {
    if (numberDrag?.id === event.pointerId) finishNumberDrag();
  });
  for (const eventName of ['pointercancel', 'lostpointercapture']) {
    root.addEventListener(eventName, (event) => {
      if (numberDrag?.id === event.pointerId) finishNumberDrag(true);
    });
  }

  root.addEventListener('pointerdown', (event) => {
    startNumberDrag(event);
    if (inlineTextEdit && event.button === 0 && event.target.closest('button:is([data-text-style], [data-text-align])')) {
      event.preventDefault();
    }
  });

  document.addEventListener('pointerdown', (event) => {
    if (canvasPropertyEdit && event.target !== canvasPropertyEdit.input && !numberDrag) finishCanvasPropertyEdit();
  }, true);

  root.addEventListener('click', (event) => {
    const input = canvasPropertyEdit?.input;
    if (input && (event.target.closest('button') || (event.target === input && input.type === 'color'))) {
      finishCanvasPropertyEdit();
    }
  }, true);

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && numberDrag) {
      finishNumberDrag(true);
      event.preventDefault();
      return;
    }
    if (event.key === 'Enter' && !event.isComposing && event.target.closest?.('.lui-property-value input') && root.contains(event.target)) {
      event.target.blur();
      event.preventDefault();
      return;
    }
    if (event.key !== 'Escape' || event.target.closest?.('dialog[open]')) return;
    if (canvasPropertyEdit?.input === event.target) {
      finishCanvasPropertyEdit(false);
      event.preventDefault();
      return;
    }
    if (inlineTextEdit && !event.isComposing) {
      finishInlineText(false);
      return;
    }
    if (selectionTransform?.mode === 'handle') {
      finishSelectionTransform(false);
      hideInkCursor();
      return;
    }
    if (!root.contains(event.target) && !(screen === 'canvas' && event.target === document.body)) return;
    if (!openPanel) {
      if (selectionPropertiesOpen) showSelectionProperties(false);
      else clearBoardSelection();
      return;
    }
    const trigger = openPanel === 'context' ? (contextAnchor?.centered ? insertMenuButton : find('[data-tool="lasso"]'))
      : openPanel === 'tool' ? tools.find((button) => button.dataset.tool === tool)
      : openPanel === 'insert' ? insertMenuButton
      : openPanel === 'pages' ? pagePicker : boardMenuButton;
    setPanel(null);
    trigger.focus();
  });

  scaleInput.addEventListener('input', readTransformOptions);
  rotationInput.addEventListener('input', readTransformOptions);

  toolProperties.addEventListener('input', (event) => {
    const input = event.target;
    const key = input.dataset.toolSetting;
    if (!key) return;
    settings[tool][key] = input.type === 'range' ? input.valueAsNumber : input.type === 'checkbox' ? input.checked : input.value;
    if (input.type === 'range') toolProperties.querySelector(`output[for="${input.id}"]`).textContent = input.value + input.dataset.unit;
    paintToolPreview();
    renderInkCursor();
  });
  toolProperties.addEventListener('change', (event) => {
    if (event.target.dataset.toolSetting) rememberDrawing();
  });

  equationInput.addEventListener('input', () => {
    if (equationEdit) equationEdit.userEdited = true;
    renderEquationPreview();
  });
  equationInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
      event.preventDefault();
      confirmEquation();
    }
  });
  equationDialog.addEventListener('close', () => {
    if (!equationDialog.open) {
      equationEdit = equationPreview = null;
      equationRenderVersion++;
    }
  });
  inlineTextInput.addEventListener('input', captureInlineText);
  inlineTextInput.addEventListener('compositionend', captureInlineText);
  document.addEventListener('selectionchange', () => {
    if (!inlineTextEdit || document.activeElement !== inlineTextInput) return;
    inlineTextEdit.selection = richText.selection(inlineTextInput,inlineTextEdit.bold);
    renderBoldState();
  });
  inlineTextInput.addEventListener('keydown', event => {
    if (!inlineTextEdit || !window.lectureShortcuts.matches('canvas.bold',event)) return;
    event.preventDefault();
    if (!event.repeat) toggleTextBold(true);
  });
  textFont.addEventListener('change', () => changeTextFormat({ font: normalizeTextFont(textFont.value) }));
  for (const input of canvasPropertyInputs.keys()) {
    input.addEventListener('input', () => queueCanvasProperty(input));
    input.addEventListener('blur', () => {
      if (canvasPropertyEdit?.input === input && numberDrag?.input !== input) finishCanvasPropertyEdit();
    });
  }
  defaultTextUsePen.addEventListener('change', () => { defaultTextColorInput.disabled = defaultTextUsePen.checked; });
  window.visualViewport?.addEventListener('resize', positionSelectionTools);
  window.visualViewport?.addEventListener('scroll', positionSelectionTools);
  surface.addEventListener('keydown', (event) => {
    if (inlineTextEdit && isInlineTextControl(event.target) && event.key === 'Enter'
      && (event.ctrlKey || event.metaKey) && !event.isComposing) {
      event.preventDefault();
      finishInlineText();
    }
  });
  imageEditDialog.addEventListener('close', () => {
    if (imageEditDialog.open) return;
    for (const canvas of [editBitmap, editOutline, editResult]) canvas.width = 1;
    imageEdit = null;
  });
  for (const handle of imageEditDialog.querySelectorAll('[data-image-corner]')) {
    const index = Number(handle.dataset.imageCorner);
    const corner = () => imageEdit.adjustment[imageEdit.mode === 'crop' ? 'crop' : 'warp'][index];
    let grab;
    handle.addEventListener('pointerdown', event => {
      if (!imageEdit || !event.isPrimary || event.button !== 0) return;
      grab = { ...corner(), clientX: event.clientX, clientY: event.clientY, frame: editSource.getBoundingClientRect() };
      handle.setPointerCapture(event.pointerId);
    });
    const drag = event => {
      if (!grab || !imageEdit || !handle.hasPointerCapture(event.pointerId)) return;
      moveImageCorner(index, {
        x: grab.x + (event.clientX - grab.clientX) / grab.frame.width,
        y: grab.y + (event.clientY - grab.clientY) / grab.frame.height
      });
    };
    handle.addEventListener('pointermove', drag);
    handle.addEventListener('pointerup', drag);
    handle.addEventListener('lostpointercapture', () => { grab = null; });
    handle.addEventListener('keydown', (event) => {
      const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (!delta || !imageEdit) return;
      event.preventDefault();
      const { x, y } = corner();
      const step = event.shiftKey ? .04 : .01;
      moveImageCorner(index, { x: x + delta[0] * step, y: y + delta[1] * step });
    });
  }
  pdfPicker.addEventListener('change', () => {
    const target = pdfInsertion;
    const file = pdfPicker.files?.[0];
    pdfInsertion = null;
    if (target && file) void openPdfFile(file, target);
  });
  pdfPicker.addEventListener('cancel', () => { pdfInsertion = null; });
  for (const button of pdfModeButtons) button.addEventListener('click', () => setPdfMode(button.dataset.pdfMode));
  pdfEndInput.addEventListener('input', renderPdfPage);
  pdfPageInput.addEventListener('input', renderPdfPage);
  pdfPageInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void renderPdfPage();
  });
  pdfDialog.addEventListener('close', () => {
    if (pdfDialog.open) return;
    const session = pdfImport;
    pdfImport = null;
    session?.render?.cancel();
    void session?.task?.destroy().catch(() => {});
    pdfPreview.replaceChildren();
    if (screen === 'canvas') insertMenuButton.focus({ preventScroll: true });
  });
  renameInput.addEventListener('input', () => { renameSubmit.disabled = !renameInput.value.trim(); });
  renameInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    renameCurrentBoard();
  });
  renameDialog.addEventListener('close', () => boardNameButton.focus());
  colorDialog.addEventListener('close', () => {
    if (colorDialog.open) return;
    colorPickerTarget?.trigger.focus();
    colorPickerTarget = null;
    colorDraft = null;
  });
  colorSpectrum.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !event.isPrimary) return;
    colorSpectrum.setPointerCapture(event.pointerId);
    moveColorMarker(event);
  });
  colorSpectrum.addEventListener('pointermove', (event) => {
    if (colorSpectrum.hasPointerCapture(event.pointerId)) moveColorMarker(event);
  });
  for (const [input, key, divisor] of [[colorHue, 'hue', 1], [colorSaturation, 'saturation', 100], [colorBrightness, 'brightness', 100]]) {
    input.addEventListener('input', () => {
      colorDraft[key] = input.valueAsNumber / divisor;
      renderColorPicker();
    });
  }
  colorHex.addEventListener('input', readColorHex);
  colorHex.addEventListener('blur', () => { colorError.hidden = !useColor.disabled; });
  colorHex.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    if (useColor.disabled) colorError.hidden = false;
    else confirmColor();
  });
  penOnlyInput.addEventListener('change', () => {
    if (!penDetected) return;
    penOnlyPreference = penOnlyInput.checked;
    renderPenMode();
  });
  recognitionInput.addEventListener('change', renderDrawingSettings);
  holdTimeInput.addEventListener('input', () => {
    find('output[for="lui-hold-time"]').textContent = holdSeconds(Number(holdTimeInput.value));
  });

  window.addEventListener('blur', () => {
    if (numberDrag) finishNumberDrag(true);
    canvasPage.resetInput();
    rulerDrag = null;
    finishInk(false);
    finishSelectionTransform(false);
    hideInkCursor();
    hideRecognitionHold();
  });

  window.addEventListener('openai:set_globals', (event) => restoreNotebooks(event.detail?.globals?.widgetState));
  const previewLongEdge = 1024;
  const previewRevision = 3;
  const previewHairlineRatio = 180;
  const dirtyCanvases = new Set();
  function markPreviewRevision(details, size) {
    details.previewSize = {width: size.width, height: size.height, scheme: document.documentElement.dataset.scheme};
    details.previewVersion = crypto.randomUUID();
  }
  async function canvasPreview(details, entries, size, image = boardImages.get(details.background?.asset)?.image, fullPage = false) {
    const { width, height } = size;
    const scale = fullPage ? window.lectureOutput.rasterScale(width, height) : previewLongEdge / Math.max(width, height);
    const thumbnail = document.createElement('canvas');
    thumbnail.width = Math.max(1, Math.round(width * scale));
    thumbnail.height = Math.max(1, Math.round(height * scale));
    const ctx = thumbnail.getContext('2d', {willReadFrequently: true});
    ctx.scale(thumbnail.width / width, thumbnail.height / height);
    ctx.imageSmoothingQuality = 'high';
    const paper = validHexColor(details.paperColor);
    const dark = paper ? isDarkColor(paper) : (size.scheme || document.documentElement.dataset.scheme) === 'dark';
    ctx.fillStyle = paper || (dark ? '#272632' : '#ffffff');
    ctx.fillRect(0, 0, width, height);
    const bg = details.background;
    if (image) {
      const natural = imageSize(image);
      const fit = bg.placement === 'fit' ? Math.min : Math.max;
      const ratio = fit(width / natural.width, height / natural.height);
      let w = natural.width * ratio, h = natural.height * ratio;
      if (bg.placement === 'stretch') { w = width; h = height; }
      if (bg.placement === 'actual' || bg.placement === 'tile') {
        const page = paperResolution(details.page, width, height);
        const factor = bg.placement === 'tile' ? (bg.tileScale || 100) / 100 : 1;
        w = bg.width * factor * width / page.width;
        h = bg.height * factor * height / page.height;
      }
      const anchor = bg.anchor || 'center';
      const x = anchor.includes('left') ? 0 : anchor.includes('right') ? width - w : (width - w) / 2;
      const y = anchor.includes('top') ? 0 : anchor.includes('bottom') ? height - h : (height - h) / 2;
      if (bg.placement === 'tile' && w > 0 && h > 0) {
        const pattern = ctx.createPattern(image, 'repeat');
        if (pattern) {
          pattern.setTransform(new DOMMatrix().translate(x, y).scale(w / natural.width, h / natural.height));
          ctx.fillStyle = pattern; ctx.fillRect(0, 0, width, height);
        }
      } else ctx.drawImage(image, x, y, w, h);
    }
    if (['dots','grid'].includes(details.paper)) {
      const step = 24;
      const tile = document.createElement('canvas');
      tile.width = tile.height = step;
      const pattern = tile.getContext('2d');
      pattern.fillStyle = dark ? '#ffffff26' : '#16102c26';
      if (details.paper === 'grid') { pattern.fillRect(0, 0, 1, step); pattern.fillRect(0, 0, step, 1); }
      else pattern.fillRect(step / 2, step / 2, 2, 2);
      ctx.fillStyle = ctx.createPattern(tile, 'repeat');
      ctx.fillRect(0, 0, width, height);
    }
    const layer = document.createElement('canvas');
    layer.width = thumbnail.width; layer.height = thumbnail.height;
    const layerContext = layer.getContext('2d', {willReadFrequently: true});
    layerContext.scale(thumbnail.width / width, thumbnail.height / height);
    const previewWidth = Math.max(width,height) / previewHairlineRatio;
    let pending = entries;
    const prefix = !fullPage && animatedAssets.size && entries.some(animatedImage) && !entries.some(s=>s.tool==='marker')
      ? motionPrefix(entries) : entries;
    if (windowsInkRendering && !fullPage && InkViewportRenderer.eligible(prefix)) {
      const colors = Object.fromEntries(Object.keys(palette).map(name => [name,paletteColor(name,dark)]));
      if (await InkViewportRenderer.drawPreview(ctx,prefix,size,colors,previewWidth).catch(() => false)) pending = entries.slice(prefix.length);
    }
    const cuts = subsequentErasures(pending, pending, size);
    const ordered = [...pending.filter(s => s.tool === 'marker'), ...pending.filter(s => s.tool !== 'marker')];
    let sliceStart = performance.now();
    for (const stroke of ordered) {
      if (performance.now() - sliceStart >= deviceSettings.number('previewSliceMs')) {
        if (globalThis.scheduler?.yield) await scheduler.yield();
        else await new Promise(resolve => setTimeout(resolve));
        sliceStart = performance.now();
      }
      if (stroke.tool === 'erase' || stroke.tool === 'lasso' || !stroke.points.length) continue;
      const masks = [...(stroke.erasures || []), ...(cuts.get(stroke) || [])];
      const isolated = masks.length || stroke.opacity !== 100;
      const target = isolated ? layerContext : ctx;
      ctx.globalAlpha = 1;
      if (stroke.object) paintObject(stroke, target, size, dark);
      else {
        // Retain a continuous hairline at the gallery's display scale.
        const visible = fullPage ? stroke : { ...stroke, width: Math.max(stroke.width, previewWidth) };
        paintSegments(visible, target, size, dark);
        for (const mask of masks) {
          paintSegments({ ...mask, tool: 'erase', color: 'Graphite' }, layerContext, size, dark);
        }
      }
      if (isolated) {
        ctx.globalAlpha = stroke.opacity / 100;
        ctx.drawImage(layer, 0, 0, width, height);
        layerContext.clearRect(0, 0, width, height);
      }
    }
    const photo = image || entries.some(item => item.object === 'image');
    const blob = await new Promise((resolve, reject) => thumbnail.toBlob(
      value => value ? resolve(value) : reject(new Error('Canvas preview encoding failed')),
      photo && !fullPage ? 'image/webp' : 'image/png', .95));
    if (fullPage) return blob;
    return motion.dataURL(blob);
  }
  async function decodePreviewInk(encoded) {
    const batch = window.lectureSnapshotBlocks.runSize;
    const entries = [];
    let start = performance.now();
    for (let i=0; i<encoded.length; i+=batch) {
      entries.push(...decodeStrokes(encoded.slice(i,i+batch)));
      if (performance.now()-start >= deviceSettings.number('previewSliceMs')) {
        if (globalThis.scheduler?.yield) await scheduler.yield();
        else await new Promise(resolve=>setTimeout(resolve));
        start = performance.now();
      }
    }
    return entries;
  }

  async function savedPreview(details, id) {
    if (!details) details = {};
    if (details.previewSize) {
      const {previewSize, previewVersion, paper, paperColor, page, background} = details;
      const encoded = savedBoardInk.get(id) || [];
      // Read the committed snapshot, even when the editor has already started the next stroke.
      return window.lecturePreviews.copy('canvas-page/' + id, previewVersion, async () => {
        const entries = await decodePreviewInk(encoded);
        await Promise.all([background?.asset, ...entries.map(s => s.asset)].filter(Boolean).map(key => boardImages.get(key)?.ready));
        return canvasPreview({paper, paperColor, page, background}, entries, previewSize);
      });
    }
    if (details.thumbnailRevision === previewRevision && details.thumbnail) return details.thumbnail;
    const entries = boardInk.get(id) || [];
    if (!entries.length && !details.background) return details.thumbnail;
    const cacheKey = document.documentElement.dataset.scheme;
    return window.lecturePreviews.copy('legacy-canvas/' + id, [previewRevision, cacheKey, details.previewVersion || 0].join('/'), async () => {
      let width = Math.max(innerWidth, innerHeight), height = innerHeight;
      if (fixedPaper(details.page)) {
        ({width, height} = details.page);
      } else if (details.thumbnail) {
        const old = new Image(); old.src = details.thumbnail;
        try { await old.decode(); height = width * old.naturalHeight / old.naturalWidth; } catch {}
      }
      await Promise.all([details.background?.asset, ...entries.map(s => s.asset)].filter(Boolean).map(id => boardImages.get(id)?.ready));
      return canvasPreview(details, entries, {width, height});
    }).catch(() => details.thumbnail);
  }

  let preferenceTimer;
  function queuePreferenceSave() {
    rememberDrawing();
    clearTimeout(preferenceTimer);
    preferenceTimer = setTimeout(flushPreferenceSave, deviceSettings.number('canvasSaveMs'));
  }
  function flushPreferenceSave() {
    if (!preferenceTimer) return;
    clearTimeout(preferenceTimer);
    preferenceTimer = null;
    saveNotebooks();
  }
  let canvasSaveTimer, nextCanvasSaveAt = 0;
  function queueCanvasSave(key) {
    retainedInk = null;
    if (isDraft() || key !== inkKey()) return;
    dirtyCanvases.add(key);
    if (canvasSaveTimer !== undefined) return;
    canvasSaveTimer = setTimeout(() => {
      canvasSaveTimer = undefined;
      if (screen !== 'canvas' || key !== inkKey()) return;
      if (selectionTransform || inlineTextEdit) {
        nextCanvasSaveAt = performance.now() + deviceSettings.number('canvasSaveMs');
        queueCanvasSave(key);
        return;
      }
      // Wet ink is separate from boardInk. Save completed strokes even if
      // the pen is already down again, without finishing its current path.
      saveCompletedInk();
    }, Math.max(0,nextCanvasSaveAt-performance.now()));
  }
  function persistVisibleCanvas() {
    clearTimeout(canvasSaveTimer);
    canvasSaveTimer = undefined;
    finishInlineText();
    finishInk();
    return saveCompletedInk();
  }
  function saveCompletedInk() {
    if (isDraft() || screen !== 'canvas') return;
    const id = inkKey();
    if (!dirtyCanvases.delete(id)) return libraryWrite;
    nextCanvasSaveAt = performance.now() + deviceSettings.number('canvasSaveMs');
    return persistCanvasPage(deck.documentId, deck.current, id, { width: world.clientWidth, height: world.clientHeight });
  }
  function persistCanvasPage(documentId, details, id, size) {
    const entries = boardInk.get(id) || [];
    savedBoardInk.set(id, encodeStrokes(entries));
    details.textTags=[...new Set(entries.flatMap(entry=>entry.object==='text' ? entry.textTags || [] : []))];
    if (size.width && size.height) {
      markPreviewRevision(details, size);
      if (deck.continuous) pageStack.refresh(details);
    }
    const version = details.previewVersion;
    return saveNotebooks().then(result => {
      if (deletedPages.has(details) || details.previewVersion !== version) return result;
      if (result.persisted) {
        window.lectureWorkspace.documents.saved({kind: 'canvas', id: documentId}, id);
        window.lecturePreviews.schedule('canvas-page/' + id, async current => {
          if (!current() || deletedPages.has(details) || details.previewVersion !== version || dirtyCanvases.has(id)) return;
          await savedPreview(details, id);
        });
      } else dirtyCanvases.add(id);
      return result;
    });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && screen === 'canvas' && !isDraft()) leaveCanvas();
  });
  function leaveCanvas() {
    deviceSettings.save('canvasZoom',canvasPage.zoom);
    if (viewportJob) { stopViewportJob(); rasterKey = null; retainedInk = null; }
    persistVisibleCanvas();
    flushPreferenceSave();
    if (!selectionTransform && !canvasPropertyEdit && !inlineTextEdit && rasterKey) {
      retainedInk = {key: rasterKey, page: deck.current, entries: boardInk.get(inkKey()),
        version: deck.current.previewVersion, dark: darkPaper};
    }
    return libraryWrite;
  }

  function canvasRecord(notebook, index, number) {
    const deck = new CanvasPages(notebook, number);
    const details = deck.document;
    const pages = deck.pages;
    const id = deck.documentId;
    const pagePreview = number => savedPreview(pages[number - 1], deck.key(pages[number - 1]));
    const section = notebook.groups[index].name?.trim();
    const record = {
      kind: 'canvas', id, title: details?.name || 'Canvas ' + number,
      tags: [...new Set([...(details.tags || []),...pages.flatMap(page=>page.textTags || [])])], notebook: notebook.name, createdAt: details.createdAt,
      pageVersions:pages.map(p => String(p.previewVersion || p.thumbnailRevision || 0)),
      searchPages: requested => pages.flatMap((page,index) => {
        if (requested && deck.key(page)!==requested) return [];
        const pageId = deck.key(page), entries = savedBoardInk.get(pageId) || [];
        return {page:index+1, pageId, text:entries.map(e => e.object==='text' ? [e.text,...(e.textTags || [])].join(' ') : e.object==='equation' ? e.source : '').filter(t => typeof t === 'string').join('\n')};
      }),
      pages: pages.length, pageIds: pages.map(page => deck.key(page)), pagePreview, paperSize: number => pages[number - 1]?.page,
      previewVersion: JSON.stringify(pages.map(page => [page.id, page.pageName, page.previewVersion])),
      preview: () => pagePreview(1),
      open() { window.lectureWorkspace.documents.open(record); }
    };
    if (section && !/^Group \d+$/i.test(section)) {
      record.legacyGroup = { id: notebook.groups[index].legacyId || notebook.id + '/' + index, name: section };
    }
    return record;
  }

  function canvasCatalog() {
    return notebooks.flatMap(notebook => notebook.groups.flatMap((group, index) =>
      group.boards.map(number => canvasRecord(notebook, index, number))));
  }

  function locateCanvas(id) {
    const split = id.lastIndexOf('/');
    const notebook = notebooks.find(book => book.id === id.slice(0, split));
    const number = Number(id.slice(split + 1));
    const index = notebook?.groups.findIndex(group => group.boards.includes(number)) ?? -1;
    return index >= 0 ? {notebook, index, number} : null;
  }
  async function removeCanvas(id) {
    const target = locateCanvas(id);
    if (!target) return;
    replayCache.clear();
    stopViewportJob(); viewportRenderer.reset();
    const {notebook, number} = target;
    const removed = new CanvasPages(notebook, number);
    const pages = removed.pages;
    const keys = pages.map(page => removed.key(page));
    const savedInk = new Map(keys.filter(key => savedBoardInk.has(key)).map(key => [key, savedBoardInk.get(key)]));
    const previous = notebooks;
    const groups = notebook.groups.flatMap((group, index) => {
      const boards = group.boards.filter(board => board !== number);
      return boards.length ? [{ ...group, boards, legacyId: group.legacyId || notebook.id + '/' + index }] : [];
    });
    const details = { ...notebook.details };
    delete details[number];
    const next = groups.length ? { ...notebook, groups, details,
      selected: notebook.selected === number ? groups[0].boards[0] : notebook.selected } : null;
    notebooks = previous.flatMap(book => book === notebook ? (next ? [next] : []) : [book]);
    for (const key of keys) savedBoardInk.delete(key);
    for (const page of pages) deletedPages.add(page);
    const saved = await saveNotebooks();
    if (!saved.persisted) {
      notebooks = previous;
      for (const [key, strokes] of savedInk) savedBoardInk.set(key, strokes);
      for (const page of pages) deletedPages.delete(page);
      throw new Error('Couldn’t save the Canvas deletion. Check device storage and retry.');
    }
    for (const key of keys) for (const store of [boardInk, boardEdits, boardRedo, dirtyCanvases]) store.delete(key);
    if (current === notebook) {
      current = next || makeNotebook('draft-' + ++draftNumber, 'Untitled canvas');
      deck = new CanvasPages(current, current.selected);
      retainedInk = null;
    }
    await Promise.all(keys.flatMap(key => [window.lecturePreviews.forget('canvas-page/' + key),
      window.lecturePreviews.forget('legacy-canvas/' + key)]));
  }

  function useSharedColorPicker(input,title) {
    input.addEventListener('click',event=>{
      event.preventDefault();
      if (input.disabled) return;
      openColorPicker(input,input.value,null,color=>{
        if (input===defaultTextColorInput) {input.value=color;return;}
        if (input.value===color) return;
        input.value=color;
        input.dispatchEvent(new Event('input',{bubbles:true}));
        input.dispatchEvent(new Event('change',{bubbles:true}));
      },title);
    });
  }
  useSharedColorPicker(textColor,'Text color');
  useSharedColorPicker(inkPropertyInputs.color,'Ink color');
  useSharedColorPicker(defaultTextColorInput,'Default text color');
  window.lectureUI.chooseColor = (trigger, color, callback, title) => openColorPicker(trigger, color, null, callback, title);
  window.lectureUI.paperAssets = { import: readGalleryImage, data: id => boardImages.get(id)?.data, release: id => boardImages.delete(id) };
  function canvasOutput() {
    finishCanvasPropertyEdit();
    persistVisibleCanvas();
    const pages = deck.pages;
    const size = {width: world.clientWidth, height: world.clientHeight};
    return {
      kind: 'canvas', title: deck.document.name, count: pages.length, current: pages.indexOf(deck.current) + 1,
      async page(number) {
        const details = pages[number - 1];
        const entries = boardInk.get(deck.key(details)) || [];
        const view = details.previewSize || size;
        const resolution = paperResolution(details.page, view.width, view.height);
        const dark = details.paperColor ? isDarkColor(details.paperColor) : document.documentElement.dataset.scheme === 'dark';
        await waitForCanvasMedia(entries, dark, details.background?.asset);
        const blob = await canvasPreview(details, entries, resolution, undefined, true);
        return {blob, ...window.lectureOutput.paperPoints(resolution, details.page)};
      }
    };
  }
  const linksButton = document.createElement('button');
  linksButton.className = 'lui-quiet';
  linksButton.append(window.lectureUI.art('library'), 'Links and sharing');
  linksButton.onclick = () => { setPanel(null); window.lectureLinks.panel(); };
  boardMenu.lastElementChild.before(linksButton);
  boardMenu.lastElementChild.before(...window.lectureOutput.buttons(canvasOutput, () => setPanel(null)));
  window.lectureCanvas = {
    async exportBundle({id}) {
      const {notebook,number} = locateCanvas(id), pages = new CanvasPages(notebook,number);
      const ink = pages.pages.map(p => savedBoardInk.get(pages.key(p)) || []);
      const assets = new Set([...pages.pages.map(p => p.background?.asset),...ink.flat().map(s => s.asset)].filter(Boolean));
      const media = await Promise.all([...assets].map(async asset => [asset,boardImages.get(asset)?.data || await window.lectureCanvasStorage.readPageImage(asset)]));
      return {data:structuredClone(pages.document),ink,media};
    },
    async importBundle({id,title,data,ink,media}) {
      const split=id.lastIndexOf('/'), bookId=id.slice(0,split), number=Number(id.slice(split+1));
      if (split<1 || !Number.isSafeInteger(number) || number<1 || !Array.isArray(ink)) throw Error('Invalid Canvas document.');
      let book=notebooks.find(item => item.id===bookId);
      if (!book) {book=makeNotebook(bookId,title);book.groups[0].boards=[number];book.selected=number;notebooks.push(book);}
      else if (!book.groups.some(g => g.boards.includes(number))) book.groups[0].boards.push(number);
      book.details ||= {}; book.details[number]={...data,name:title};
      restoreBoardImages(media);
      const pages=new CanvasPages(book,number);
      pages.pages.forEach((p,i) => {
        const key=pages.key(p), entries=ink[i] || [];
        savedBoardInk.set(key,entries);boardInk.set(key,decodeStrokes(entries));
        boardRedo.delete(key);boardEdits.delete(key);
      });
      const saved=await saveNotebooks();if (!saved.persisted) throw Error('Could not save the synced Canvas.');
      window.lectureWorkspace.documents.saved({kind:'canvas',id});
    },
    handwriting() {
      const entries = history(), sources = entries.filter(s => !s.object && !['marker','erase'].includes(s.tool) && s.opacity !== 0 && s.points?.length);
      const masks = subsequentErasures(entries,sources);
      return sources.flatMap(s => visibleInkPaths(s,masks.get(s)));
    },
    location() {
      if (!deck) return;
      const paper=world.getBoundingClientRect(), view=surface.getBoundingClientRect();
      return {kind:'canvas',id:deck.documentId,title:deck.document.name,at:{pageId:deck.key(),page:deck.pages.indexOf(deck.current)+1,
        zoom:canvasPage.zoom,focusX:(view.left+view.width/2-paper.left)/paper.width,focusY:(view.top+view.height/2-paper.top)/paper.height}};
    },
    whenSaved: () => libraryWrite,
    onScreen, catalog: canvasCatalog, leave: leaveCanvas, remove: removeCanvas,
    async create(folderId = null) {
      const originScope = window.lectureCatalog.scope;
      const name = 'Untitled canvas';
      const notebook = makeNotebook('notebook-' + crypto.randomUUID(), name);
      const details = { name, ...deviceSettings.paper('canvas'), pageView:deviceSettings.habit('canvasPageView','single'), createdAt: Date.now() };
      markPreviewRevision(details, paperResolution(details.page, root.clientWidth, root.clientHeight));
      notebook.details = { 1: details };
      if (folderId) await window.lectureGroups.assign('canvas', notebook.id + '/1', folderId);
      notebooks.push(notebook);
      const saved = await saveNotebooks();
      if (!saved.persisted) {
        notebooks.splice(notebooks.indexOf(notebook), 1);
        if (folderId) await window.lectureGroups.unassign('canvas', notebook.id + '/1');
        throw new Error('Couldn’t create the canvas. Check device storage.');
      }
      window.lectureWorkspace.documents.saved({kind: 'canvas', id: notebook.id + '/1'});
      if (screen === 'library' && window.lectureCatalog.scope === originScope && window.lectureCatalog.folderId === folderId) openBoard(notebook);
    },
    back() {
      if (inlineTextEdit) finishInlineText();
      else if (openPanel) setPanel(null);
      else if (selectedStrokes.length) clearBoardSelection();
      else if (!window.lectureLinks.back()) show(boardOrigin);
      return true;
    }
  };
  renderPenMode();
  window.lectureCanvas.ready = restoreNotebooks(window.openai?.widgetState, true);
  window.lectureWorkspace.documents.register(['canvas'], {
    referenceable: true,
    async list() { await window.lectureCanvas.ready; return canvasCatalog(); },
    async find(refs) {
      await window.lectureCanvas.ready;
      return refs.flatMap(({id}) => {
        const target = locateCanvas(id);
        return target ? [canvasRecord(target.notebook, target.index, target.number)] : [];
      });
    },
    create: (_kind, folder) => window.lectureCanvas.create(folder),
    open({id, at}) {
      const target = locateCanvas(id);
      if (!target) throw new Error('This Canvas is unavailable.');
      target.notebook.selected = target.number;
      openBoard(target.notebook);
      if (at) {
        const page = deck.pages.find(p => deck.key(p) === at.pageId) || deck.pages[(at.page || 1)-1];
        if (page) { deck.select(page); renderBoard(); }
        if (at.zoom) canvasPage.setZoom(at.zoom);
        if (Number.isFinite(at.focusX) && Number.isFinite(at.focusY)) {
          const paper=world.getBoundingClientRect(), view=surface.getBoundingClientRect();
          canvasPage.panBy(view.left+view.width/2-paper.left-at.focusX*paper.width,view.top+view.height/2-paper.top-at.focusY*paper.height);
        } else if (Number.isFinite(at.x) && Number.isFinite(at.y)) { Object.assign(canvasPage.pan, {x:at.x,y:at.y}); canvasPage.render(); }
      }
    },
    remove: removeCanvas
  });
  show('library');
})();
