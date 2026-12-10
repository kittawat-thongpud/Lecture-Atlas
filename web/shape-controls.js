(() => {
  'use strict';
  const ovalFamily = new Set(['circle', 'oval', 'semicircle']);
  const vertexShapes = new Set(['triangle', 'quadrilateral', 'trapezoid', 'parallelogram', 'diamond', 'pentagon', 'hexagon', 'heptagon', 'octagon', 'star']);
  const quarterTurn = Math.PI / 2;
  const toRadians = Math.PI / 180;
  const dot = (point, axis) => point.x * axis.x + point.y * axis.y;
  const delta = (point, origin) => ({ x: point.x - origin.x, y: point.y - origin.y });
  const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

  function ellipseAngle(points, center) {
    let spreadX = 0, spreadY = 0, cross = 0;
    for (const point of points.slice(0, -1)) {
      const { x, y } = delta(point, center);
      spreadX += x * x;
      spreadY += y * y;
      cross += x * y;
    }
    const angle = Math.atan2(2 * cross, spreadX - spreadY) / 2;
    return angle - Math.round(angle / quarterTurn) * quarterTurn;
  }

  // A symmetric drawing has several equivalent zeroes. Use the nearest upright
  // orientation initially, then retain its axis through subsequent transforms.
  function orientation(kind, vertices, center) {
    const bearing = (a,b) => Math.atan2(b.y-a.y,b.x-a.x);
    const horizontal = (angle, period=Math.PI) => angle - Math.round(angle/period)*period;
    if (kind === 'circle') return 0;
    if (kind === 'oval') return ellipseAngle([...vertices,vertices[0]], center);
    if (kind === 'semicircle') return horizontal(bearing(vertices[0], vertices.at(-1)));
    if (kind === 'rectangle' || kind === 'square') return horizontal(bearing(vertices[0],vertices[1]),quarterTurn);
    if (['diamond','star','pentagon','hexagon','heptagon','octagon'].includes(kind)) {
      const tips = kind === 'star' ? vertices.filter(p => Math.hypot(p.x-center.x,p.y-center.y) >=
        vertices.reduce((sum,v)=>sum+Math.hypot(v.x-center.x,v.y-center.y),0)/vertices.length) : vertices;
      return tips.map(p=>horizontal(bearing(center,p)+quarterTurn,2*Math.PI)).sort((a,b)=>Math.abs(a)-Math.abs(b))[0] || 0;
    }
    const edges = vertices.map((p,i)=>horizontal(bearing(p,vertices[(i+1)%vertices.length])));
    if (kind === 'triangle' && vertices.length === 3) {
      // The base is opposite the apex between the two most similar legs.
      const lengths = vertices.map((p,i)=>Math.hypot(p.x-vertices[(i+1)%3].x,p.y-vertices[(i+1)%3].y));
      const score = i => Math.abs(lengths[(i+1)%3]-lengths[(i+2)%3]);
      const base = [0,1,2].sort((i,j)=>score(i)-score(j) || Math.abs(edges[i])-Math.abs(edges[j]))[0];
      const apex = vertices[(base+2)%3];
      const direction = bearing(vertices[base], vertices[(base+1)%3]);
      return Math.cos(direction)*(apex.y-center.y)-Math.sin(direction)*(apex.x-center.x) > 0
        ? horizontal(direction + Math.PI,2*Math.PI) : direction;
    }
    return edges.sort((a,b)=>Math.abs(a)-Math.abs(b))[0];
  }

  function geometry(shape, points) {
    const kind = shape.shape;
    const ellipse = ovalFamily.has(kind);
    const tip = kind === 'semicircle' ? points.at(-2) : points[Math.floor((points.length - 1) / 2)];
    const vertices = points.slice(0,-1);
    const center = ellipse ? midpoint(points[0], tip) : vertices.reduce((c,p) =>
      ({x:c.x+p.x/vertices.length, y:c.y+p.y/vertices.length}),{x:0,y:0});
    const angle = Number.isFinite(shape.shapeAxis) ? shape.shapeAxis :
      Number.isFinite(shape.rotation) ? shape.rotation * toRadians : orientation(kind, vertices, center);
    const axisX = { x: Math.cos(angle), y: Math.sin(angle) };
    const axisY = { x: -axisX.y, y: axisX.x };
    const local = points.map(point => {
      const offset = delta(point, center);
      return { x: dot(offset, axisX), y: dot(offset, axisY) };
    });
    const low = { x: Math.min(...local.map(p => p.x)), y: Math.min(...local.map(p => p.y)) };
    const high = { x: Math.max(...local.map(p => p.x)), y: Math.max(...local.map(p => p.y)) };
    const at = (x, y) => ({ x: center.x + axisX.x * x + axisY.x * y, y: center.y + axisX.y * x + axisY.y * y });
    const middle = midpoint(low, high);
    const uniform = kind === 'circle' || kind === 'semicircle' || kind === 'square';
    const handles = [];
    if (ellipse) handles.push({ key:'center', label:'Move shape by its center', point:center });
    if (kind === 'rectangle' || kind === 'square') vertices.forEach((point,index) =>
      handles.push({ key:'corner-' + index, label:'Resize corner ' + (index + 1), point }));
    if (uniform) {
      const radius = kind === 'semicircle' ? points[Math.floor((points.length - 2) / 2)] : at(high.x, middle.y);
      handles.push({ key:'radius', label:kind === 'square' ? 'Scale square' : 'Adjust radius', point:radius });
    } else {
      handles.push(
        { key:'width', label:kind === 'oval' ? 'Adjust horizontal radius' : 'Adjust shape width', point:at(high.x, middle.y), outward:axisX },
        { key:'height', label:kind === 'oval' ? 'Adjust vertical radius' : 'Adjust shape height', point:at(middle.x, high.y), outward:axisY }
      );
      if (vertexShapes.has(kind)) points.slice(0, -1).forEach((point,index) =>
        handles.push({ key:'vertex-' + index, label:'Move vertex ' + (index + 1), point }));
    }
    return { kind, center, angle, axisX, axisY, low, high, at, uniform, ellipse, handles };
  }

  function project(frame, point) {
    const offset = delta(point, frame.center);
    return { x: dot(offset, frame.axisX), y: dot(offset, frame.axisY) };
  }

  const stops = (low,high) => [low,(low+high)/2,high];
  function alignment(bounds, targets, size) {
    const axes = [
      ['x','left','right',size.width], ['y','top','bottom',size.height]
    ].map(([key,low,high,extent]) => {
      const origin = stops(bounds[low], bounds[high]);
      const guides = stops(0,extent);
      for (const box of targets) guides.push(...stops(box[low],box[high]));
      guides.sort((a,b)=>a-b);
      return { key, origin, guides, min:Math.min(0,-bounds[low]), max:Math.max(0,extent-bounds[high]) };
    });
    return (shift,tolerance) => {
      const matches = {};
      for (const {key,origin,guides,min,max} of axes) {
        let best = tolerance[key], offset = shift[key];
        for (const start of origin) {
          const value = start + shift[key];
          let lo=0, hi=guides.length;
          while (lo<hi) {
            const mid=(lo+hi)>>>1;
            if (guides[mid]<value) lo=mid+1;
            else hi=mid;
          }
          for (const guide of [guides[lo-1],guides[lo]]) {
            const gap = Math.abs(guide-value);
            if (gap<=best && guide-start>=min && guide-start<=max) {
              best=gap;
              matches[key]=guide;
              offset=guide-start;
            }
          }
        }
        shift[key]=offset;
      }
      return matches;
    };
  }
  window.lectureShapes = { geometry, project, delta, dot, alignment };
})();
