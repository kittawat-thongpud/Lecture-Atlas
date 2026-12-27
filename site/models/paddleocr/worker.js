importScripts('../ink2tex/runtime/ort.wasm.min.js');

ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL('../ink2tex/runtime/', self.location.href).href;

// PP-OCRv5 uses a 48-pixel line and zero-padding in normalized tensor space.
const inputHeight = 48;
const minimumWidth = 320;
const maximumWidth = 2048;
const inkHeight = 72;
const margin = 5;
const maximumLines = 32;
const lineGapFraction = 0.3;
const languages = new Set(['en', 'th', 'ch']);

function linesFromPaths(paths) {
  const spans = paths.filter(path => path.length).map(path => {
    let top = Infinity, bottom = -Infinity, left = Infinity, right = -Infinity;
    for (const {x, y} of path) {
      top = Math.min(top, y); bottom = Math.max(bottom, y);
      left = Math.min(left, x); right = Math.max(right, x);
    }
    return {top, bottom, left, right, path};
  });
  if (!spans.length) return [];
  const heights = spans.map(s => s.bottom - s.top).sort((a,b) => a - b);
  const gap = Math.max(1, heights[Math.floor(heights.length * 0.75)]) * lineGapFraction;
  const lines = [];
  for (const span of spans.sort((a,b) => a.top - b.top)) {
    let line = lines.at(-1);
    if (!line || span.top - line.bottom > gap) {
      line = {top:span.top, bottom:span.bottom, left:span.left, right:span.right, paths:[]};
      lines.push(line);
    }
    line.bottom = Math.max(line.bottom, span.bottom);
    line.left = Math.min(line.left, span.left);
    line.right = Math.max(line.right, span.right);
    line.paths.push(span.path);
  }
  return lines;
}

function lineTensor(line, language) {
  const scale = inkHeight / Math.max(1, line.bottom - line.top);
  const toPixel = inputHeight / (inkHeight + 2 * margin);
  const width = Math.ceil(((line.right - line.left) * scale + 2 * margin) * toPixel);
  if (width > maximumWidth) throw new Error('This line is too long. Select a shorter passage.');
  const canvas = new OffscreenCanvas(width, inputHeight);
  const ctx = canvas.getContext('2d', {willReadFrequently:true});
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, width, inputHeight);
  ctx.lineWidth = (language === 'ch' && width > inputHeight * 2 ? 1.5 : 3) * toPixel;
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.fillStyle = 'black';
  for (const path of line.paths) {
    ctx.beginPath();
    for (const [i, p] of path.entries()) {
      const x = ((p.x - line.left) * scale + margin) * toPixel;
      const y = ((p.y - line.top) * scale + margin) * toPixel;
      if (path.length === 1) { ctx.arc(x, y, ctx.lineWidth / 2, 0, 2 * Math.PI); ctx.fill(); }
      else if (!i) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    if (path.length > 1) ctx.stroke();
  }
  return pixelTensor(ctx,width);
}
function pixelTensor(ctx,width) {
  const stride = Math.max(minimumWidth, width);
  const plane = stride * inputHeight;
  const values = new Float32Array(3 * plane);
  const pixels = ctx.getImageData(0, 0, width, inputHeight).data;
  for (let y = 0; y < inputHeight; y++) {
    for (let x = 0; x < width; x++) values[y * stride + x] = pixels[4 * (y * width + x)] / 127.5 - 1;
  }
  values.copyWithin(plane, 0, plane);
  values.copyWithin(2 * plane, 0, plane);
  return new ort.Tensor('float32', values, [1, 3, inputHeight, stride]);
}

function readCTC(output, characters) {
  const [, steps, classes] = output.dims;
  if (classes !== characters.length) throw new Error('The text model and its alphabet do not match.');
  const scores = output.data;
  let previous = 0, text = '';
  for (let t = 0; t < steps; t++) {
    const offset = t * classes;
    let best = 0;
    for (let k = 1; k < classes; k++) if (scores[offset + k] > scores[offset + best]) best = k;
    if (best && best !== previous) text += characters[best];
    previous = best;
  }
  return text.trim();
}

// Segment horizontal text bands in a flattened PDF page. Work stays on the OCR worker.
function rasterLines(bitmap) {
  const source=new OffscreenCanvas(bitmap.width,bitmap.height), ctx=source.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(bitmap,0,0);bitmap.close();
  const {width,height}=source, pixels=ctx.getImageData(0,0,width,height).data, lines=[];
  const darkThreshold=175, maxGap=Math.max(2,Math.round(height/900));
  let row;
  for(let y=0;y<height;y++){
    let left=width,right=-1;
    for(let x=0;x<width;x++){
      const i=(y*width+x)*4;
      if((pixels[i]+pixels[i+1]+pixels[i+2])/3<darkThreshold){left=Math.min(left,x);right=x;}
    }
    if(right<=left)continue;
    if(!row || y-row.bottom>maxGap){row={top:y,bottom:y,left,right,source};lines.push(row);}
    row.bottom=y;row.left=Math.min(row.left,left);row.right=Math.max(row.right,right);
  }
  // Thai vowels and tone marks can occupy a disconnected band above or below a line.
  const bands=[];
  for(const line of lines) {
    const prev=bands.at(-1);
    if(prev) {
      const heights=[line.bottom-line.top+1,prev.bottom-prev.top+1], tall=Math.max(...heights);
      const overlap=Math.min(prev.right,line.right)-Math.max(prev.left,line.left);
      if(overlap>=0 && Math.min(...heights)<tall*.55 && line.top-prev.bottom<=tall*.45) {
        prev.bottom=line.bottom;prev.left=Math.min(prev.left,line.left);prev.right=Math.max(prev.right,line.right);
        continue;
      }
    }
    bands.push(line);
  }
  return bands.filter(r=>r.bottom>r.top);
}
function rasterTensor(line) {
  const pad=3,w=line.right-line.left+1,h=line.bottom-line.top+1;
  const width=Math.max(1,Math.min(maximumWidth,Math.ceil(w*(inputHeight-2*pad)/h)+2*pad));
  const canvas=new OffscreenCanvas(width,inputHeight),ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.fillStyle='#fff';ctx.fillRect(0,0,width,inputHeight);
  ctx.drawImage(line.source,line.left,line.top,w,h,pad,pad,Math.max(1,width-2*pad),inputHeight-2*pad);
  return pixelTensor(ctx,width);
}
self.onmessage = async ({data:{language,bytes,epoch}}) => {
  try {
    if (!languages.has(language)) throw new Error('Choose a supported language.');
    const encoded=new Uint8Array(bytes);
    const bitmap=encoded[0]===137 ? await createImageBitmap(new Blob([bytes],{type:'image/png'})) : null;
    const paths=bitmap ? null : JSON.parse(new TextDecoder().decode(bytes));
    const lines = bitmap ? rasterLines(bitmap) : linesFromPaths(paths);
    if (!bitmap && lines.length > maximumLines) throw new Error('Select a smaller block of handwriting.');
    const [session, characters] = await Promise.all([
      ort.InferenceSession.create('./' + language + '.onnx', {executionProviders:['wasm']}),
      fetch('./' + language + '.json').then(response => {
        if (!response.ok) throw new Error('The alphabet could not be loaded.');
        return response.json();
      })
    ]);
    const result = [];
    for (const line of lines) {
      const input = bitmap ? rasterTensor(line) : lineTensor(line, language);
      const outputs = await session.run({[session.inputNames[0]]:input});
      const output = outputs[session.outputNames[0]];
      result.push(readCTC(output, characters));
      output.dispose();
      input.dispose();
    }
    self.postMessage({epoch,text: result.join('\n').trim(), incomplete: result.some(line => !line)});
  } catch (error) {
    self.postMessage({epoch,error: error.message});
  }
};
