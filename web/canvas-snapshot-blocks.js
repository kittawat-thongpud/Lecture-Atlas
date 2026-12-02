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
  const key = index => prefix + String(index).padStart(8,'0');
  return {format, prefix, key, split, join};
})();
