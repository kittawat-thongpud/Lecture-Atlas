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

  function geometry(shape, points, bounds) {
    const kind = shape.shape;
    const ellipse = ovalFamily.has(kind);
    const tip = kind === 'semicircle' ? points.at(-2) : points[Math.floor((points.length - 1) / 2)];
    const center = ellipse ? midpoint(points[0], tip) : midpoint({x:bounds.left,y:bounds.top}, {x:bounds.right,y:bounds.bottom});
    let angle = (shape.rotation || 0) * toRadians;
    if (Number.isFinite(shape.shapeAxis)) angle = shape.shapeAxis;
    else if (kind === 'oval') angle = ellipseAngle(points, center);
    else if (kind === 'rectangle' || kind === 'square') {
      const side = delta(points[1], points[0]);
      const edge = Math.atan2(side.y,side.x);
      angle = edge - Math.round((edge - angle) / quarterTurn) * quarterTurn;
    }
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

  window.lectureShapes = { geometry, project, delta, dot };
})();
