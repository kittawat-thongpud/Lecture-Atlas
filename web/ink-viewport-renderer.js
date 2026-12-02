// Stream geometry once per active page. A camera change supersedes earlier raster work.
class InkViewportRenderer {
  static pointsPerMessage = 2048;
  static minimumPoints = 4096;
  static eligible(entries) {
    let points = 0;
    for (const s of entries) {
      if (s.object || s.tool === 'erase' || s.tool === 'lasso') return false;
      points += s.points.length;
    }
    return points >= this.minimumPoints;
  }
  constructor(preview = false) { this.preview = preview; this.sent = []; this.id = 0; }
  get available() { return !this.disabled && typeof OffscreenCanvas !== 'undefined' && typeof Worker !== 'undefined'; }
  // The gallery and embedded references share one background raster slot.
  static previewQueue = Promise.resolve();
  static drawPreview(context, strokes, size, palette, minimumWidth) {
    const run = this.previewQueue.then(async () => {
      const renderer = new InkViewportRenderer(true);
      const region = {left:0, top:0, width:size.width, height:size.height,
        pixelWidth:context.canvas.width, pixelHeight:context.canvas.height};
      const entries = strokes.map(stroke => ({...stroke,width:Math.max(stroke.width,minimumWidth)}));
      try {
        const pixels = await new Promise(resolve => {
          if (!renderer.request('preview',entries,size,region,palette,resolve,() => resolve(null))) resolve(null);
        });
        if (!pixels) return false;
        const overlay = document.createElement('canvas');
        overlay.width = pixels.width;
        overlay.height = pixels.height;
        overlay.getContext('2d',{willReadFrequently:true}).putImageData(pixels,0,0);
        context.save();
        try {
          context.resetTransform();
          context.drawImage(overlay,0,0);
        } finally { context.restore(); }
        return true;
      } finally { renderer.reset(); }
    });
    this.previewQueue = run.catch(() => {});
    return run;
  }
  cancel() {
    if (this.job) this.worker.postMessage({cancel:true});
    this.job = null;
  }
  reset() {
    this.worker?.terminate(); this.worker = null;
    this.sent = []; this.job = null;
  }
  *chunks(entries, first) {
    const limit = InkViewportRenderer.pointsPerMessage;
    const stride = 5; // x, y, pressure, tilt, twist (lossless in Float64).
    let buffer = new Float64Array(limit*stride), used = 0, fragments = [], end = first;
    for (let i=first; i<entries.length; i++) {
      const {points,erasures,...style} = entries[i];
      const groups = [points,...(erasures || []).map(mask => mask.points)];
      let header = {...style,erasures:erasures?.map(({points,...mask})=>mask)};
      for (const [g,group] of groups.entries()) {
        let offset = 0;
        do {
          const length = Math.min(limit-used,group.length-offset);
          const last = g === groups.length-1 && offset+length === group.length;
          fragments.push({header,mask:g-1,length,last});
          header = undefined;
          for (let j=0;j<length;j++) {
            const point = group[offset++], index = used++ * stride;
            buffer[index]=point.x; buffer[index+1]=point.y; buffer[index+2]=point.pressure;
            buffer[index+3]=point.tilt || 0; buffer[index+4]=point.twist || 0;
          }
          if (last) end = i+1;
          if (used === limit) {
            yield {fragments,buffer,end};
            buffer = new Float64Array(limit*stride); used = 0; fragments = [];
          }
        } while (offset < group.length);
      }
    }
    if (fragments.length) yield {fragments,buffer,end};
  }
  request(key, entries, size, region, palette, publish, failed) {
    if (!this.available) return false;
    if (this.job?.key === key) return true;
    if (!this.worker) {
      try { this.worker = new Worker('ink-viewport-worker.js'); }
      catch { this.disabled = true; return false; }
      this.worker.onerror = () => {
        const retry = this.job?.failed;
        this.reset(); this.disabled = true; retry?.();
      };
      this.worker.onmessage = ({data}) => {
        const job = this.job;
        if (job?.id !== data.id) { for (const bitmap of data.layers || []) bitmap.close(); return; }
        if (data.need) {
          const {fragments,buffer,end} = job.chunks.next().value;
          while (this.sent.length < end) this.sent.push(job.prefix[this.sent.length]);
          this.worker.postMessage({id:job.id,fragments,buffer},[buffer.buffer]);
        } else { this.job = null; job.publish(data.pixels ?? data.layers,job.prefix); }
      };
    }
    const tail = entries.at(-1);
    const includeTail = this.preview || tail.points.length >= InkViewportRenderer.pointsPerMessage;
    const prefix = includeTail ? entries.slice() : entries.slice(0,-1);
    let keep = 0;
    while (keep < prefix.length && keep < this.sent.length && this.sent[keep] === prefix[keep]) keep++;
    this.sent.length = keep;
    const id = ++this.id;
    this.job = {id,key,prefix,chunks:this.chunks(prefix,keep),publish,failed};
    this.worker.postMessage({id,start:true,preview:this.preview,keep,count:prefix.length,size,region,palette});
    return true;
  }
}
