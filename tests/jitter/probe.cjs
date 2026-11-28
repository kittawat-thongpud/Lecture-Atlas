// Installed only in the benchmark page. Times use one renderer clock.
function installProbe(profile = false) {
  let trial;
  let pdfDraws = 0;
  if (profile) {
    function trace(object, method, relevant) {
      const original = object[method];
      object[method] = function (...args) {
        if (!trial || !relevant(args)) return original.apply(this, args);
        const start = performance.now();
        try { return original.apply(this, args); }
        finally { trial.calls.push({method, start, duration:performance.now() - start}); }
      };
    }
    trace(HTMLCanvasElement.prototype, 'toDataURL', () => true);
    trace(JSON, 'stringify', args => Array.isArray(args[0]?.notebooks));
    trace(Storage.prototype, 'setItem', args => args[0] === 'lecture-board-library-v1');
  }
  const drawImage = CanvasRenderingContext2D.prototype.drawImage;
  CanvasRenderingContext2D.prototype.drawImage = function (...args) {
    const result = drawImage.apply(this, args);
    if (this.canvas.matches('.lm-pdf-sheet > canvas')) pdfDraws++;
    if (profile && trial && args[0]?.classList?.contains('lui-live-ink')) {
      trial.layerCopies++;
      trial.layerPixels += args.length === 9 ? args[3] * args[4] : args[0].width * args[0].height;
    }
    return result;
  };
  const visible = el => el && !el.closest('[hidden],dialog:not([open])');
  function ready({selector, text, pdf}) {
    const node = document.querySelector(selector);
    return visible(node) && (!text || node.textContent.trim() === text) && (!pdf || pdfDraws > trial.pdfBefore);
  }
  function check() {
    if (!trial || trial.release === undefined || trial.readyAt !== undefined || !ready(trial.expect)) return;
    trial.readyAt = performance.now();
    requestAnimationFrame(() => {
      // The message runs after this rendering opportunity. It does not measure display scanout.
      afterFrame.port2.postMessage(trial.id);
    });
  }
  const afterFrame = new MessageChannel();
  afterFrame.port1.onmessage = event => {
    if (!trial || trial.id !== event.data) return;
    const end = performance.now();
    observer.disconnect();
    const {release, readyAt, down, dispatched, clickAt, clicks, type} = trial;
    trial.resolve({ releaseMs: release, endMs: end, visibleMs: end - release, readyMs: readyAt - release,
      frameMs: end - readyAt, dispatchMs: dispatched - release, downToUpMs: release - down,
      clickMs: clickAt === undefined ? null : clickAt - release, clicks, type,
      ...(profile && {calls:trial.calls, layerCopies:trial.layerCopies, layerPixels:trial.layerPixels}) });
    trial = null;
  };
  const observer = new MutationObserver(check);
  for (const eventName of ['pointerdown','pointerup','click']) {
    window.addEventListener(eventName, event => {
      if (!trial || !trial.target.contains(event.target)) return;
      if (eventName === 'click') {
        trial.clicks++;
        trial.clickAt ??= performance.now();
      } else if (event.isTrusted && event.isPrimary) {
        if (eventName === 'pointerdown') {
          trial.down = event.timeStamp;
          trial.type = event.pointerType;
        } else {
          trial.release = event.timeStamp;
          trial.dispatched = performance.now();
          queueMicrotask(check);
        }
      }
    }, true);
  }
  const longTasks = [];
  if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) longTasks.push({ start: e.startTime, duration: e.duration });
    }).observe({type:'longtask', buffered:true});
  }
  window.jitterProbe = {
    longTasks,
    arm(target, expect) {
      if (trial || document.hidden || target.disabled) throw Error('Benchmark page or control is not ready');
      let resolve;
      this.sample = new Promise(done => { resolve = done; });
      trial = { id: performance.now(), target, expect, resolve, pdfBefore:pdfDraws, clicks:0, calls:[],
        layerCopies:0, layerPixels:0 };
      if (ready(expect)) throw Error('Expected state already active: ' + JSON.stringify(expect));
      observer.observe(document.body, {subtree:true, childList:true, attributes:true, characterData:true});
    }
  };
}
module.exports = { installProbe };
