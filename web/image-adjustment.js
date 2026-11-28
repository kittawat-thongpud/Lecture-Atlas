// Crop coordinates refer to the oriented source. Perspective corners place that crop
// inside a fixed output frame of the same size. Both use normalized coordinates.
(() => {
  'use strict';
  const maxEdge = 1200;
  const previewEdge = 430;
  const overscan = 0.25;
  const unit = () => [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
  const size = image => ({ width: image.naturalWidth || image.width, height: image.naturalHeight || image.height });
  const rectangle = q => q[0].x === q[3].x && q[1].x === q[2].x && q[0].y === q[1].y && q[2].y === q[3].y;
  const unitCorners = unit();
  const identity = q => q.every(({ x, y }, i) => x === unitCorners[i].x && y === unitCorners[i].y);

  function validQuad(q, margin = 0) {
    return Array.isArray(q) && q.length === 4
      && q.every(p => p && [p.x, p.y].every(v => Number.isFinite(v) && v >= -margin && v <= 1 + margin))
      && q.every((a, i) => {
        const b = q[(i + 1) % 4], c = q[(i + 2) % 4];
        return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) > 0.0003;
      });
  }

  function valid(edit) {
    if (!edit || !Number.isInteger(edit.turns) || edit.turns < 0 || edit.turns > 3) return false;
    if (!edit.crop) return validQuad(edit.quad);
    return validQuad(edit.crop) && rectangle(edit.crop) && edit.crop[1].x > edit.crop[0].x
      && edit.crop[2].y > edit.crop[0].y && validQuad(edit.warp, overscan)
      && (!edit.sourceQuad || validQuad(edit.sourceQuad));
  }

  function rotateQuad(q) {
    return q.map((_, i) => {
      const { x, y } = q[(i + 3) % 4];
      return { x: 1 - y, y: x };
    });
  }

  function draft(saved) {
    if (saved?.crop) return structuredClone(saved);
    const edit = { turns: saved?.turns || 0, crop: unit(), warp: unit() };
    if (!saved) return edit;
    // Older versions stored a source quadrilateral and rotated the resulting image.
    if (!rectangle(saved.quad)) edit.sourceQuad = structuredClone(saved.quad);
    else {
      edit.crop = structuredClone(saved.quad);
      for (let turn = 0; turn < edit.turns; turn++) edit.crop = rotateQuad(edit.crop);
    }
    return edit;
  }

  function raster(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(height));
    return canvas;
  }

  // Row-major homography mapping the unit square onto four clockwise corners.
  function squareToQuad([a, b, c, d]) {
    const dx1 = b.x - c.x, dx2 = d.x - c.x, dx3 = a.x - b.x + c.x - d.x;
    const dy1 = b.y - c.y, dy2 = d.y - c.y, dy3 = a.y - b.y + c.y - d.y;
    const det = dx1 * dy2 - dx2 * dy1;
    const g = (dx3 * dy2 - dx2 * dy3) / det, h = (dx1 * dy3 - dx3 * dy1) / det;
    return [b.x - a.x + g * b.x, d.x - a.x + h * d.x, a.x,
      b.y - a.y + g * b.y, d.y - a.y + h * d.y, a.y, g, h, 1];
  }

  function inverse([a, b, c, d, e, f, g, h, i]) {
    // The common determinant cancels during the final perspective divide.
    return [
      e * i - f * h, c * h - b * i, b * f - c * e,
      f * g - d * i, a * i - c * g, c * d - a * f,
      d * h - e * g, b * g - a * h, a * e - b * d
    ];
  }

  function sample(input, target, matrix) {
    const ctx = target.getContext('2d');
    const output = ctx.createImageData(target.width, target.height);
    const { width, height, data } = input;
    const [a, b, c, d, e, f, g, h, i] = matrix;
    const dst = output.data;
    for (let y = 0, pos = 0; y < target.height; y++) {
      const v = (y + 0.5) / target.height;
      for (let x = 0; x < target.width; x++, pos += 4) {
        const u = (x + 0.5) / target.width;
        const w = g * u + h * v + i;
        const srcX = (a * u + b * v + c) / w, srcY = (d * u + e * v + f) / w;
        if (!(srcX >= 0 && srcX <= 1 && srcY >= 0 && srcY <= 1)) continue;
        const sx = Math.min(width - 1, Math.max(0, srcX * width - 0.5));
        const sy = Math.min(height - 1, Math.max(0, srcY * height - 0.5));
        const ix = Math.floor(sx), iy = Math.floor(sy), fx = sx - ix, fy = sy - iy;
        const p = (iy * width + ix) * 4, q = p + (ix < width - 1 ? 4 : 0);
        const row = iy < height - 1 ? width * 4 : 0;
        const w0 = (1 - fx) * (1 - fy) * data[p + 3], w1 = fx * (1 - fy) * data[q + 3];
        const w2 = (1 - fx) * fy * data[p + row + 3], w3 = fx * fy * data[q + row + 3];
        const alpha = w0 + w1 + w2 + w3;
        if (!alpha) continue;
        for (let channel = 0; channel < 3; channel++) {
          dst[pos + channel] = (w0 * data[p + channel] + w1 * data[q + channel]
            + w2 * data[p + row + channel] + w3 * data[q + row + channel]) / alpha;
        }
        dst[pos + 3] = alpha;
      }
    }
    ctx.putImageData(output, 0, 0);
  }

  function pixels(canvas) {
    return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  }

  function crop(image, quad, limit = maxEdge) {
    const { width, height } = size(image);
    const [a, b, c, d] = quad.map(p => ({ x: p.x * width, y: p.y * height }));
    const length = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
    const frameW = (length(a, b) + length(d, c)) / 2, frameH = (length(a, d) + length(b, c)) / 2;
    const scale = Math.min(1, limit / Math.max(frameW, frameH));
    const target = raster(frameW * scale, frameH * scale);
    if (rectangle(quad)) target.getContext('2d').drawImage(image, a.x, a.y, frameW, frameH, 0, 0, target.width, target.height);
    else {
      const source = raster(width, height);
      source.getContext('2d').drawImage(image, 0, 0);
      sample(pixels(source), target, squareToQuad(quad));
    }
    return target;
  }

  function source(image, edit) {
    const base = edit.sourceQuad ? crop(image, edit.sourceQuad) : image;
    if (!edit.turns) return base;
    const { width, height } = size(base);
    const rotated = edit.turns % 2 ? raster(height, width) : raster(width, height);
    const ctx = rotated.getContext('2d');
    ctx.translate(rotated.width / 2, rotated.height / 2);
    ctx.rotate(edit.turns * Math.PI / 2);
    ctx.drawImage(base, -width / 2, -height / 2);
    return rotated;
  }

  function render(image, saved) {
    const edit = draft(saved);
    const cropped = crop(source(image, edit), edit.crop);
    if (identity(edit.warp)) return cropped;
    const output = raster(cropped.width, cropped.height);
    sample(pixels(cropped), output, inverse(squareToQuad(edit.warp)));
    return output;
  }

  // Use the browser compositor while dragging. The stored raster uses the inverse
  // of this same matrix, sampled once at image resolution when the edit is applied.
  function cssWarp(quad, width, height) {
    const [a, b, c, d, e, f, g, h] = squareToQuad(quad);
    return 'matrix3d(' + [
      a, d * height / width, 0, g / width,
      b * width / height, e, 0, h / height,
      0, 0, 1, 0,
      c * width, f * height, 0, 1
    ].join(',') + ')';
  }

  window.LectureImageAdjustment = { unit, size, valid, validQuad, identity, rotateQuad, draft,
    source, crop, render, cssWarp, previewEdge, overscan };
})();
