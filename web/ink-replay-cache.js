// Keep settled ink at its original device-pixel resolution for recently used views.
// The last stroke stays outside the cached prefix so one Undo can reuse the same image.
class InkReplayCache {
  // Keep two full-density ink views for a zoom-and-return on tablet displays.
  static maxBytes = 2 * InkViewport.maxRasterPixels * Uint8ClampedArray.BYTES_PER_ELEMENT * 4;
  static minStrokes = 32;
  static refreshTail = 32;
  constructor() { this.views = new Map(); this.bytes = 0; }
  evict(key) {
    const view = this.views.get(key);
    if (!view) return;
    this.views.delete(key);
    this.bytes -= view.bytes;
    for (const image of view.layers) {
      if (image.close) image.close();
      else image.width = image.height = 0;
    }
  }
  clear() { for (const key of this.views.keys()) this.evict(key); }
  match(key, entries) {
    const view = this.views.get(key);
    return view && view.strokes.length <= entries.length && view.strokes.every((s,i) => entries[i] === s) ? view : null;
  }
  static draw(images,layers) {
    images.forEach((image,i) => {
      const ctx = layers[i];
      ctx.save(); ctx.resetTransform(); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(image,0,0); ctx.restore();
    });
  }
  store(key, strokes, layers) {
    const bytes = layers.reduce((sum,layer) => sum + layer.width * layer.height * 4,0);
    if (bytes > InkReplayCache.maxBytes) return false;
    this.evict(key);
    while (this.bytes + bytes > InkReplayCache.maxBytes) this.evict(this.views.keys().next().value);
    this.views.set(key,{layers,bytes,strokes}); this.bytes += bytes;
    return true;
  }
  replay(key, entries, layers, paint) {
    if ((!this.views.has(key) && entries.length < InkReplayCache.minStrokes) || entries.some(s => s.object || s.tool === 'erase')) return false;
    const prefixLength = entries.length - 1;
    const layerCount = entries.some(s => s.tool === 'marker') ? 2 : 1;
    const {width,height} = layers[0].canvas;
    const bytes = width * height * 4 * layerCount;
    if (bytes > InkReplayCache.maxBytes) return false;
    let view = this.views.get(key), count = 0;
    if (this.match(key,entries)) {
      // Move the used view to the back of the eviction order.
      this.views.delete(key); this.views.set(key, view);
      InkReplayCache.draw(view.layers,layers);
      count = view.strokes.length;
    } else if (view) { this.evict(key); view = null; }
    if (!view || prefixLength - count >= InkReplayCache.refreshTail) {
      paint(entries.slice(count,prefixLength));
      const copies = layers.slice(0,layerCount).map(({canvas}) => {
        const image = document.createElement('canvas');
        image.width = width; image.height = height;
        image.getContext('2d').drawImage(canvas,0,0);
        return image;
      });
      this.store(key,entries.slice(0,prefixLength),copies);
      count = prefixLength;
    }
    paint(entries.slice(count));
    return true;
  }
}
