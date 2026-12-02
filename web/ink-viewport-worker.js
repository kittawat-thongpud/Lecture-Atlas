'use strict';
importScripts('ink-painter.js');
let palette, job, partial, software = false, strokes = [];
function surface(width,height) {
  const canvas = new OffscreenCanvas(width,height);
  // Keep gallery pencil stamps and thumbnail layers on the same CPU backend.
  // They can finish while the compositor and viewport worker draw the active page.
  if (software) canvas.getContext('2d',{willReadFrequently:true});
  return canvas;
}
const painter = createInkPainter(() => surface(1,1), color => Object.hasOwn(palette,color) ? palette[color] : color);
const pump = new MessageChannel();
const surfaces = new Map();
const boundsByStroke = new WeakMap();
const workSliceMs = 6;
function layer(region, kind) {
  let context = surfaces.get(kind);
  if (!context) {
    // Use the canvas's drawing backend for both the pencil stamps and their
    // destination. Mixing CPU and GPU surfaces forces per-stamp readbacks.
    context = surface(region.pixelWidth,region.pixelHeight).getContext('2d');
    surfaces.set(kind,context);
  }
  const canvas = context.canvas;
  if (canvas.width !== region.pixelWidth) canvas.width = region.pixelWidth;
  if (canvas.height !== region.pixelHeight) canvas.height = region.pixelHeight;
  context.resetTransform();
  context.clearRect(0,0,canvas.width,canvas.height);
  const sx = canvas.width/region.width, sy = canvas.height/region.height;
  context.setTransform(sx,0,0,sy,-region.left*sx,-region.top*sy);
  return context;
}
function draw(task, stroke) {
  const {region,size} = task;
  let bounds = boundsByStroke.get(stroke);
  if (!bounds) { bounds = painter.pointBounds(stroke.points); boundsByStroke.set(stroke,bounds); }
  const pad = stroke.width*painter.inkNibPadding + Math.max(region.width/region.pixelWidth,region.height/region.pixelHeight);
  if (bounds.right*size.width < region.left-pad || bounds.left*size.width > region.left+region.width+pad ||
      bounds.bottom*size.height < region.top-pad || bounds.top*size.height > region.top+region.height+pad) return;
  const which = stroke.tool === 'marker' ? 1 : 0;
  const dest = task.layers[which] ||= layer(region,which);
  const isolated = stroke.opacity !== 100 || stroke.erasures?.length;
  const target = isolated ? (task.scratch ||= layer(region,'scratch')) : dest;
  painter.paintSegments(stroke,target,size);
  for (const mask of stroke.erasures || []) painter.paintSegments({...mask,tool:'erase',color:'Graphite'},target,size);
  if (isolated) painter.composite(stroke,dest,target,size);
}
function step(id) {
  if (job?.id !== id) return;
  // Give a newer camera request a turn between batches, even with warm geometry.
  if (strokes.length < job.count && !job.waiting) {
    job.waiting = true; postMessage({id,need:true});
  }
  const deadline = performance.now() + workSliceMs;
  while (job.at < Math.min(strokes.length,job.count)) {
    draw(job,strokes[job.at++]);
    if (performance.now() >= deadline) {
      if (!job.queued) { job.queued = true; pump.port2.postMessage(id); }
      return;
    }
  }
  if (job.at < job.count) return;
  if (software) {
    let combined = job.layers[0];
    const highlighter = job.layers[1];
    if (highlighter) {
      highlighter.resetTransform();
      highlighter.drawImage(combined.canvas,0,0);
      combined = highlighter;
    }
    // Transferring a GPU bitmap to the gallery's CPU canvas can stall the
    // compositor during zoom. These pixels already reside in worker memory.
    const pixels = combined.getImageData(0,0,combined.canvas.width,combined.canvas.height);
    job = null;
    postMessage({id,pixels},[pixels.data.buffer]);
    return;
  }
  const layers = job.layers.map(ctx => ctx.canvas.transferToImageBitmap());
  job = null;
  postMessage({id,layers},layers);
}
pump.port1.onmessage = ({data}) => {
  if (job?.id === data) { job.queued = false; step(data); }
};
onmessage = ({data}) => {
  const {id} = data;
  if (data.start) {
    software = data.preview;
    strokes.length = data.keep;
    partial = null;
    palette = data.palette;
    job = {...data,at:0,layers:[layer(data.region,0)]};
  } else if (data.cancel) { job = null; return; }
  else if (job?.id !== id) return;
  else {
    job.waiting = false;
    let index = 0;
    const values = data.buffer;
    for (const {header,mask,length,last} of data.fragments) {
      if (header) partial = {...header,points:[],erasures:header.erasures?.map(mask=>({...mask,points:[]}))};
      const dest = mask < 0 ? partial : partial.erasures[mask];
      for (let j=0;j<length;j++) {
        dest.points.push({x:values[index++],y:values[index++],pressure:values[index++],tilt:values[index++],twist:values[index++]});
      }
      if (last) { strokes.push(partial); partial = null; }
    }
  }
  step(id);
};
