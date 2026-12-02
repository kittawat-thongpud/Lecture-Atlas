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
    for (const [owner, methods] of [
      [window.lectureCanvas,['leave','onScreen']],
      [window.lectureCatalog,['render']],
      [window.lectureWorkspace.documents,['list']],
      [window.lectureGroups,['read','ensureCanvasGroups']],
      [window.lectureCanvasStorage,['write']]
    ]) for (const method of methods) {
      const original = owner[method];
      owner[method] = function (...args) {
        const current = trial;
        if (!current) return original.apply(this,args);
        const start = performance.now();
        const value = original.apply(this,args);
        const call = {method,start,duration:performance.now()-start};
        current.calls.push(call);
        if (value?.then) value.then(() => { call.completedMs = performance.now()-start; }, () => {});
        return value;
      };
    }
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
    if (trial.expect.save && typeof window.lectureCanvas?.whenSaved === 'function') {
      const released = trial.release;
      window.jitterProbe.saveTiming = window.lectureCanvas.whenSaved().then(result => {
        if (result?.persisted === false) throw Error('Edited Canvas was not saved');
        return performance.now()-released;
      });
    }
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
    const current = trial;
    if (current.expect.ink) {
      // Wait for the final bitmap separately from the first responsive frame.
      window.jitterProbe.inkTiming = new Promise((resolve,reject) => {
        let last = end, maxGap = end - current.release;
        function checkInk() {
          const now = performance.now();
          maxGap = Math.max(maxGap, now - last);
          last = now;
          if (now-end > 15000) { reject(Error('Viewport did not finish drawing the requested ink')); return; }
          if (document.querySelector('.lui-ink[data-replaying]')) requestAnimationFrame(checkInk);
          else resolve({settledMs: now-current.release, maxGapMs:maxGap,...blocking(current.release,now)});
        }
        if (document.querySelector('.lui-ink[data-replaying]')) requestAnimationFrame(checkInk);
        else resolve({settledMs:end-current.release,maxGapMs:maxGap,...blocking(current.release,end)});
      });
    }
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
  let longObserver;
  function record(entries) {
    for (const e of entries) longTasks.push({start:e.startTime,duration:e.duration});
  }
  function blocking(start,end) {
    if (!longObserver) return {};
    record(longObserver.takeRecords());
    const durations = longTasks.filter(t => t.start < end && t.start+t.duration > start)
      .map(t => Math.min(end,t.start+t.duration)-Math.max(start,t.start));
    return {longTaskCount:durations.length, longTaskMs:durations.reduce((sum,v)=>sum+v,0)};
  }
  if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
    longObserver = new PerformanceObserver(list => record(list.getEntries()));
    longObserver.observe({type:'longtask', buffered:true});
  }
  window.jitterProbe = {
    longTasks,
    watchStroke() {
      let down, up, previous, frame, maxGap = 0, firstFrame;
      function tick(now) {
        if (previous !== undefined) maxGap = Math.max(maxGap,now-previous);
        previous = now;
        if (up !== undefined && now >= up) firstFrame ??= now;
        frame=requestAnimationFrame(tick);
      }
      const surface=document.querySelector('.lui-surface');
      surface.addEventListener('pointerdown',event=>{
        previous=down=event.timeStamp;
        frame=requestAnimationFrame(tick);
      },{once:true,capture:true});
      surface.addEventListener('pointerup',event=>{up=event.timeStamp;},{once:true,capture:true});
      this.finishStroke=(released,saved)=>{
        cancelAnimationFrame(frame);
        if (up===undefined || firstFrame===undefined || !Number.isFinite(saved)) throw Error('Incomplete stroke trace');
        return {strokeFrameMs:firstFrame-up,strokeToSaveMs:released+saved-up,strokeSequenceGapMs:Math.max(maxGap,released+saved-previous),
          strokeDownToBackMs:released-down};
      };
    },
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
