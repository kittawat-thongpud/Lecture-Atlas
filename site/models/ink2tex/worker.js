/*
 * Ink feature extraction is adapted from LocalTeX.
 * Copyright (c) 2026 Yan Tang
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
importScripts('./runtime/ort.wasm.min.js');

ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL('./runtime/', self.location.href).href;

// Ink features and decoder inputs follow LocalTeX's MIT-licensed implementation.
// https://github.com/kenanking/LocalTeX/blob/d3846428c6bc0bc62e44555097007f2df167af71/src/ocr/inktex.rs
const frameMs = 16.7;
const epsilon = 1e-6;
const featureCount = 12;
let model;
let queue = Promise.resolve();

function prepareTimes(points, paths) {
  const times = points.map((point) => point.time);
  const recorded = times.every((time, index) => Number.isFinite(time) && (!index || time >= times[index - 1]));
  if (!recorded) {
    let offset = 0;
    let time = 0;
    for (const path of paths) {
      for (let i = 0; i < path.length; i++) {
        times[offset++] = time;
        time += frameMs;
      }
      time += 80 - frameMs;
    }
    return times;
  }
  const origin = times[0];
  for (let i = 0; i < times.length; i++) times[i] -= origin;
  // Pointer events may deliver several points with the same timestamp.
  for (let start = 0; start < times.length;) {
    let end = start + 1;
    const base = times[start];
    while (end < times.length && times[end] === base) end++;
    if (end - start > 1) {
      const span = Math.min(frameMs, (times[end] ?? (base + frameMs)) - base);
      for (let i = start; i < end; i++) times[i] = base + span * (i - start + 1) / (end - start + 1);
    }
    start = end;
  }
  return times;
}

function inkFeatures(paths) {
  const points = paths.flat();
  const times = prepareTimes(points, paths);
  const xs = points.map(({ x }) => x);
  const ys = points.map(({ y }) => y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const height = Math.max(...ys) - top;
  const scale = Math.max(Math.max(...xs) - left, height) + epsilon;
  const timeSpan = times.at(-1) - times[0] + epsilon;
  const relativeHeight = height / scale + epsilon;
  const features = new Float32Array(points.length * featureCount);
  let pointIndex = 0;
  for (const path of paths) {
    const pathYs = path.map(({ y }) => (y - top) / scale);
    const low = Math.min(...pathYs);
    const high = Math.max(...pathYs);
    let lastX, lastY, lastTime, lastSpeed, lastUnitX = 0, lastUnitY = 0;
    for (const [index, point] of path.entries()) {
      const x = (point.x - left) / scale;
      const y = pathYs[index];
      const time = (times[pointIndex] - times[0]) / timeSpan;
      const dx = index ? x - lastX : 0;
      const dy = index ? y - lastY : 0;
      const dt = index ? time - lastTime : 0;
      const distance = Math.hypot(dx, dy);
      const speed = dt > epsilon ? distance / dt : 0;
      const unitX = distance > epsilon ? dx / distance : 0;
      const unitY = distance > epsilon ? dy / distance : 0;
      const curvature = index && distance > epsilon
        ? Math.atan2(lastUnitX * unitY - lastUnitY * unitX, lastUnitX * unitX + lastUnitY * unitY) / distance : 0;
      const acceleration = index && dt > epsilon ? (speed - lastSpeed) / dt : 0;
      features.set([x, y, time, dx, dy, dt, speed, curvature, acceleration, index ? 0 : 1,
        (low + high) / 2 / relativeHeight, (high - low) / relativeHeight], pointIndex * featureCount);
      pointIndex++;
      lastX = x;
      lastY = y;
      lastTime = time;
      lastSpeed = speed;
      lastUnitX = unitX;
      lastUnitY = unitY;
    }
  }
  for (let col = 3; col <= 8; col++) {
    let sum = 0;
    for (let i = col; i < features.length; i += featureCount) sum += features[i];
    const mean = sum / points.length;
    let variance = 0;
    for (let i = col; i < features.length; i += featureCount) variance += (features[i] - mean) ** 2;
    const stdev = Math.sqrt(variance / points.length) + epsilon;
    for (let i = col; i < features.length; i += featureCount) {
      features[i] = Math.max(-5, Math.min(5, (features[i] - mean) / stdev));
    }
  }
  return features;
}

async function loadModel() {
  const options = { executionProviders: ['wasm'] };
  const [encoder, decoder, vocab] = await Promise.all([
    ort.InferenceSession.create('./encoder.onnx', options),
    ort.InferenceSession.create('./decoder_step.onnx', options),
    fetch('./vocab.json').then((response) => {
      if (!response.ok) throw new Error('Ink2TeX vocabulary is unavailable.');
      return response.json();
    }).then((entries) => Object.values(entries).flat())
  ]);
  const [sos, eos, pad] = ['<SOS>', '<EOS>', '<PAD>'].map((token) => vocab.indexOf(token));
  if (vocab.length !== 258 || Math.min(sos, eos, pad) < 0) throw new Error('Unexpected Ink2TeX vocabulary.');
  return { encoder, decoder, vocab, sos, eos, pad };
}

async function recognize(paths) {
  model ||= loadModel().catch((error) => { model = null; throw error; });
  const { encoder, decoder, vocab, sos, eos, pad } = await model;
  const features = inkFeatures(paths);
  const count = features.length / featureCount;
  const int64 = (value, dims) => new ort.Tensor('int64', BigInt64Array.of(BigInt(value)), dims);
  const encoded = await encoder.run({
    src: new ort.Tensor('float32', features, [1, count, featureCount]),
    src_lengths: int64(count, [1])
  });
  const emptyCache = () => new ort.Tensor('float32', new Float32Array(0), [6, 1, 8, 0, 32]);
  let key = emptyCache();
  let value = emptyCache();
  let last = sos;
  const latex = [];
  try {
    for (let step = 0; step < 149; step++) {
      const { logits, self_k_out, self_v_out } = await decoder.run({
        tgt_last: int64(last, [1, 1]), step: int64(step, [1]),
        self_k: key, self_v: value,
        mem_k: encoded.mem_k, mem_v: encoded.mem_v, memory_key_padding_mask: encoded.mem_mask
      });
      key.dispose();
      value.dispose();
      key = self_k_out;
      value = self_v_out;
      const scores = logits.data;
      last = 0;
      for (let i = 1; i < scores.length; i++) if (scores[i] > scores[last]) last = i;
      logits.dispose();
      if (last === eos) return latex.join('');
      if (last !== sos && last !== pad) latex.push(vocab[last]);
    }
    throw new Error('The selected equation reached the Ink2TeX length limit.');
  } finally {
    key.dispose();
    value.dispose();
    for (const tensor of Object.values(encoded)) tensor.dispose();
  }
}

self.onmessage = ({data:{epoch,bytes}}) => {
  const paths = JSON.parse(new TextDecoder().decode(bytes));
  queue = queue.then(async () => {
    try {
      const latex = await recognize(paths);
      self.postMessage({epoch, text:latex});
    } catch (error) {
      self.postMessage({ epoch, error: error.message });
    }
  });
};
