// The Library is one atomic snapshot. Store large snapshots in independently writable blocks.
globalThis.lectureSnapshotBlocks = (() => {
  const format = 'ink-blocks-v1';
  const prefix = 'ink-block/';
  const target = 64 * 1024;
  const searchWindow = 4096;
  const inkBoundary = ',"points":[';
  function split(json) {
    const blocks = [];
    for (let start = 0; start < json.length;) {
      let end = Math.min(json.length, start + target);
      if (end < json.length) {
        // Anchor near a stroke so a title change doesn't shift every subsequent block.
        const window = json.slice(end - searchWindow, end);
        const boundary = window.lastIndexOf(inkBoundary);
        if (boundary >= 0) end += boundary - searchWindow;
      }
      blocks.push(json.slice(start,end));
      start = end;
    }
    return blocks;
  }
  function join(blocks, count) {
    if (blocks.length !== count || blocks.some(block => typeof block !== 'string')) {
      throw Error('The saved Canvas is missing data.');
    }
    return blocks.join('');
  }
  // Encoded strokes are immutable snapshots. Reuse serialized runs only
  // while every record still matches (undo, erase and reordering can replace them).
  const runSize = 32;
  const runs = new WeakMap();
  const images = new Map();
  function capture({notebooks, ink, drawing}, media, budgetMs) {
    // Capture mutable metadata before entering the asynchronous write queue.
    const header = '{"notebooks":' + JSON.stringify(notebooks) + ',"ink":[';
    const footer = '],"drawing":' + JSON.stringify(drawing);
    return async () => {
      const values = [header];
      let start = performance.now();
      for (const [index,[id,entries]] of ink.entries()) {
        values.push((index ? ',' : '') + '[' + JSON.stringify(id) + ',[');
        for (let i=0; i<entries.length; i+=runSize) {
          const count = Math.min(entries.length-i,runSize);
          const first = entries[i];
          let run = runs.get(first);
          if (!run || run.records.length !== count || !run.records.every((item,j)=>item === entries[i+j])) {
            const records = entries.slice(i,i+count);
            const json = JSON.stringify(records).slice(1,-1);
            run = {records,parts:split(json)};
            if (first && typeof first === 'object') runs.set(first,run);
          }
          if (i) values.push(',');
          for (const part of run.parts) values.push(part);
          if (performance.now()-start >= budgetMs) {
            if (globalThis.scheduler?.yield) await scheduler.yield();
            else await new Promise(resolve=>setTimeout(resolve));
            start = performance.now();
          }
        }
        values.push(']]');
      }
      values.push(footer);
      const widgetJson = () => values.join('') + '}';
      const local = values.slice();
      // A photograph or PDF background is often much larger than the ink.
      // Keep only image chunks still referenced by this revision.
      const active = new Set(media.map(([id])=>id));
      for (const id of images.keys()) if (!active.has(id)) images.delete(id);
      if (media.length) {
        local.push(',"media":[');
        for (const [i,pair] of media.entries()) {
          const [id,data] = pair;
          if (i) local.push(',');
          if (images.get(id)?.data !== data) images.set(id,{data,parts:split(JSON.stringify(pair))});
          for (const part of images.get(id).parts) local.push(part);
        }
        local.push(']');
      }
      local.push('}');
      return {local,widgetJson};
    };
  }
  const key = index => prefix + String(index).padStart(8,'0');
  return {format, prefix, key, split, join, capture, runSize};
})();
