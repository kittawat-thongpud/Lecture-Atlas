// Used for live ink, saved previews and the viewport raster worker.
function createInkPainter(createCanvas, paletteColor) {
  const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  const pressureCurves = new Map([['light', .65], ['balanced', 1.15], ['firm', 1.8]]);
  const pencilGrades = new Map([['H', .72], ['HB', 1], ['2B', 1.28]]);
  const pressureCurve = (response) => pressureCurves.get(response) ?? 1.15;
  const pencilTextures = new Map();

  function pencilTexture(color) {
    if (pencilTextures.has(color)) return pencilTextures.get(color);
    const stamp = createCanvas();
    const size = 32;
    stamp.width = stamp.height = size;
    const context = stamp.getContext('2d');
    const image = context.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const radius = Math.hypot((x + .5) / 16 - 1, (y + .5) / 16 - 1);
        const grain = ((x * 73 ^ y * 151 ^ x * y * 13) & 255) / 255;
        image.data[(y * size + x) * 4 + 3] = Math.round(255 * Math.max(0, 1 - radius) ** 1.3 * (.15 + .85 * grain));
      }
    }
    context.putImageData(image, 0, 0);
    context.globalCompositeOperation = 'source-in';
    context.fillStyle = color;
    context.fillRect(0, 0, size, size);
    pencilTextures.set(color, stamp);
    return stamp;
  }

  function paintPencilSegment(context, from, to, stroke) {
    const texture = pencilTexture(context.strokeStyle);
    const softness = pencilGrades.get(stroke.grade) ?? 1;
    const length = distance(from,to);
    const steps = Math.max(1, Math.ceil(length / .95));
    const angle = Math.atan2(to.y - from.y, to.x - from.x);
    const alpha = context.globalAlpha;
    context.save();
    context.translate(from.x,from.y);
    context.rotate(angle);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const force = from.pressure + (to.pressure - from.pressure) * t;
      const tilt = (from.tilt || 0) * (1 - t) + (to.tilt || 0) * t;
      const width = stroke.width * (.76 + .46 * force + .7 * tilt);
      const height = stroke.width * (.68 + .55 * force + 2.4 * tilt);
      context.globalAlpha = alpha * Math.min(1, (.14 + .78 * force ** .9) * softness * (1 - .36 * tilt));
      context.drawImage(texture, length*t-width/2, -height/2, width, height);
    }
    context.restore();
  }

  function paintBroadNib(context, from, to, stroke) {
    const marker = stroke.tool === 'marker';
    const baseAngle = Number.isFinite(stroke.angle) ? stroke.angle : (marker ? 78 : 45);
    const corners = [from, to].flatMap((point) => {
      const angle = (baseAngle + (point.twist || 0)) * Math.PI / 180;
      const cos = Math.cos(angle), sin = Math.sin(angle);
      const force = marker ? 1 : .38 + .85 * point.pressure ** pressureCurve(stroke.response);
      const length = stroke.width * force / 2;
      const side = length * (marker ? .25 : .19);
      return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => ({
        x: point.x + u * length * cos - v * side * sin,
        y: point.y + u * length * sin + v * side * cos
      }));
    }).sort((a, b) => a.x - b.x || a.y - b.y);
    const hull = (points) => {
      const edge = [];
      for (const point of points) {
        while (edge.length > 1) {
          const a = edge.at(-2);
          const b = edge.at(-1);
          if ((b.x - a.x) * (point.y - a.y) > (b.y - a.y) * (point.x - a.x)) break;
          edge.pop();
        }
        edge.push(point);
      }
      return edge.slice(0, -1);
    };
    const outline = [...hull(corners), ...hull(corners.reverse())];
    context.beginPath();
    context.moveTo(outline[0].x, outline[0].y);
    for (const point of outline.slice(1)) context.lineTo(point.x, point.y);
    context.closePath();
    context.fill();
  }

  function paintBrushSegment(context, from, to, stroke) {
    const curve = pressureCurve(stroke.response);
    const radius = (point) => stroke.width * (.06 + .49 * Math.pow(point.pressure, curve));
    const startRadius = radius(from);
    const endRadius = radius(to);
    const length = distance(from, to) || 1;
    const n = { x: (to.y - from.y) / length, y: (from.x - to.x) / length };
    context.beginPath();
    context.moveTo(from.x + n.x * startRadius, from.y + n.y * startRadius);
    context.lineTo(to.x + n.x * endRadius, to.y + n.y * endRadius);
    context.lineTo(to.x - n.x * endRadius, to.y - n.y * endRadius);
    context.lineTo(from.x - n.x * startRadius, from.y - n.y * startRadius);
    context.closePath();
    context.moveTo(from.x + startRadius, from.y);
    context.arc(from.x, from.y, startRadius, 0, Math.PI * 2);
    context.moveTo(to.x + endRadius, to.y);
    context.arc(to.x, to.y, endRadius, 0, Math.PI * 2);
    context.fill();
  }

  function setInkStyle(stroke, context, dark) {
    context.globalCompositeOperation = stroke.tool === 'erase' ? 'destination-out' : 'source-over';
    const color = paletteColor(stroke.color, dark);
    context.strokeStyle = context.fillStyle = color;
    context.lineCap = 'round';
  }
  function projectInkPoint(point, size) {
    return {x:point.x * size.width, y:point.y * size.height, pressure:point.pressure, tilt:point.tilt, twist:point.twist};
  }
  function drawProjectedSegment(stroke, start, end, context) {
    if (stroke.tool === 'brush') return paintBrushSegment(context, start, end, stroke);
    if (stroke.tool === 'pencil') return paintPencilSegment(context, start, end, stroke);
    if (stroke.tool === 'fountain' || stroke.tool === 'marker') return paintBroadNib(context, start, end, stroke);
    const lineWidth = stroke.width * (stroke.tool === 'pen' && !stroke.monoline ? .45 + (start.pressure + end.pressure) * .55 : 1);
    context.lineWidth = lineWidth;
    context.beginPath();
    if (start.x === end.x && start.y === end.y) {
      context.arc(end.x, end.y, lineWidth / 2, 0, Math.PI * 2);
      context.fill();
    } else {
      context.moveTo(start.x, start.y);
      context.lineTo(end.x, end.y);
      context.stroke();
    }
  }

  const taperLength = width => width * 1.35;
  function extendDistances(points, size, distances) {
    for (let i = distances.length; i < points.length; i++) {
      distances.push(distances.at(-1) + Math.hypot((points[i].x - points[i - 1].x) * size.width, (points[i].y - points[i - 1].y) * size.height));
    }
    return distances;
  }
  function brushTaper(stroke, size, distances = extendDistances(stroke.points, size, [0]), first = 0, last = stroke.points.length - 1) {
    const points = stroke.points;
    const end = distances.at(-1);
    const span = Math.min(taperLength(stroke.width), end / 3);
    if (!span) return points.slice(first, last + 1);
    const stops = [span / 2, span, end - span, end - span / 2];
    const taperAt = (point, at) => ({
      ...point, pressure: point.pressure * (.08 + .92 * Math.min(1, Math.min(at, end - at) / span) ** .8)
    });
    const tapered = [taperAt(points[first], distances[first])];
    for (let i = first + 1; i <= last; i++) {
      const from = points[i - 1], to = points[i];
      for (const at of stops) {
        if (at <= distances[i - 1] || at >= distances[i]) continue;
        const t = (at - distances[i - 1]) / (distances[i] - distances[i - 1]);
        tapered.push(taperAt({
          x: from.x + (to.x - from.x) * t,
          y: from.y + (to.y - from.y) * t,
          pressure: from.pressure + (to.pressure - from.pressure) * t
        }, at));
      }
      tapered.push(taperAt(to, distances[i]));
    }
    return tapered;
  }

  // Only the last taper length can change after the start taper settles.
  // Restore its underlay on crossings, then extend the permanent prefix.
  function liveBrush(stroke, context, size, dark) {
    const distances = [0], points = stroke.points;
    const span = taperLength(stroke.width);
    const patch = createCanvas();
    const underlay = patch.getContext('2d');
    let saved, first = 0, started = false;
    function draw(last, dot) {
      const range = brushTaper(stroke, size, distances, first, last);
      let from = projectInkPoint(range[0], size);
      if (dot) paintBrushSegment(context, from, from, stroke);
      for (let i = 1; i < range.length; i++) {
        const to = projectInkPoint(range[i], size);
        paintBrushSegment(context, from, to, stroke);
        from = to;
      }
    }
    return () => {
      extendDistances(points, size, distances);
      const end = distances.at(-1);
      setInkStyle(stroke, context, dark);
      if (!started) context.clearRect(0, 0, size.width, size.height);
      else if (saved) {
        const {x,y,w,h} = saved;
        context.save();
        context.resetTransform();
        context.clearRect(x,y,w,h);
        context.drawImage(patch,0,0,w,h,x,y,w,h);
        context.restore();
      }
      if (end < 3 * span) return draw(points.length - 1, true);
      let last = first;
      while (distances[last + 1] <= end - span) last++;
      if (!started || last > first) draw(last, !started);
      first = last;
      started = true;
      // Include the segment straddling the taper boundary, even for sparse input.
      const {x,y,width:w,height:h} = rasterBounds(context, size, points.slice(first), stroke.width);
      saved = null;
      if (w > 0 && h > 0) {
        if (patch.width < w) patch.width = w;
        if (patch.height < h) patch.height = h;
        underlay.clearRect(0,0,w,h);
        underlay.drawImage(context.canvas,x,y,w,h,0,0,w,h);
        saved = {x,y,w,h};
      }
      draw(points.length - 1, false);
    };
  }

  function paintSegments(stroke, context, size, dark) {
    const points = stroke.tool === 'brush' && stroke.taper && !stroke.shape ? brushTaper(stroke, size) : stroke.points;
    setInkStyle(stroke, context, dark);
    let previous = projectInkPoint(points[0], size);
    drawProjectedSegment(stroke, previous, previous, context);
    for (let i = 1; i < points.length; i++) {
      const next = projectInkPoint(points[i], size);
      drawProjectedSegment(stroke, previous, next, context);
      previous = next;
    }
  }

  // Includes the diagonal radius of the widest tilted pencil stamp.
  const inkNibPadding = 2.25;

  function rasterBounds(context, size, points, nibWidth) {
    const {canvas} = context;
    if (!points?.length) return {x:0,y:0,width:canvas.width,height:canvas.height};
    const bounds = pointBounds(points);
    const transform = context.getTransform();
    const pad = nibWidth * inkNibPadding;
    const fringe = 2; // Antialiasing in device pixels.
    const x = Math.max(0, Math.floor((bounds.left * size.width - pad) * transform.a + transform.e) - fringe);
    const y = Math.max(0, Math.floor((bounds.top * size.height - pad) * transform.d + transform.f) - fringe);
    const right = Math.min(canvas.width, Math.ceil((bounds.right * size.width + pad) * transform.a + transform.e) + fringe);
    const bottom = Math.min(canvas.height, Math.ceil((bounds.bottom * size.height + pad) * transform.d + transform.f) + fringe);
    return {x,y,width:right-x,height:bottom-y};
  }

  function composite(stroke, layer, scratch, size) {
    const canvas = scratch.canvas;
    const {x,y,width,height} = rasterBounds(scratch, size, stroke.object ? null : stroke.points, stroke.width);
    if (width <= 0 || height <= 0) return;
    layer.save();
    layer.resetTransform();
    layer.globalCompositeOperation = 'source-over';
    layer.globalAlpha = stroke.opacity / 100;
    layer.drawImage(canvas, x, y, width, height, x, y, width, height);
    layer.restore();
    scratch.save();
    scratch.resetTransform();
    scratch.clearRect(x, y, width, height);
    scratch.restore();
  }

  function pointBounds(points) {
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (const { x, y } of points) {
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    return { left, right, top, bottom, width: right - left, height: bottom - top };
  }
  return {liveBrush, paintSegments, drawProjectedSegment, setInkStyle, projectInkPoint, composite, pointBounds,
    inkNibPadding, brushTaper, pressureCurves, pencilGrades};
}
