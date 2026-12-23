// Canvas renderer for scene.json: keyframes, parenting, shape layers, trims, mattes, masks,
// line-based text animators, Fill and CC Slant. Matrices are [a, b, c, d, e, f].
import { keyed } from '../../engine/core.js';

export const IDENTITY = [1, 0, 0, 1, 0, 0];
export const multiply = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
export const apply = (m, [x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

function outElastic(p, t) {
  const [k1, k2] = p.k;
  if (t <= k1.t) return k1.v;
  if (t >= k2.t) return k2.v;
  const d = k2.t - k1.t, x = (t - k1.t) / d, turn = (2 * Math.PI) / p.period;
  const ease = (b, c) => {
    if (!c) return b;
    const small = p.amplitude < Math.abs(c), a = small ? c : p.amplitude;
    const s = small ? p.period / 4 : Math.asin(c / a) / turn;
    return a * 2 ** (-10 * x) * Math.sin((x * d - s) * turn) + c + b;
  };
  return Array.isArray(k1.v) ? k1.v.map((b, n) => ease(b, k2.v[n] - b)) : ease(k1.v, k2.v - k1.v);
}

export function evaluate(p, t, links) {
  if (p === null || typeof p !== 'object' || Array.isArray(p)) return p;
  if (p.k) return p.fn === 'outElastic' ? outElastic(p, t) : keyed(p.k, t);
  if (p.link) return links[p.link[1]];
  return p.v;
}

export function transformMatrix(tf = {}, t) {
  const [px, py] = evaluate(tf.position ?? [0, 0], t), [ax, ay] = evaluate(tf.anchor ?? [0, 0], t);
  const [sx, sy] = evaluate(tf.scale ?? [100, 100], t), r = (evaluate(tf.rotation ?? 0, t) * Math.PI) / 180;
  const c = Math.cos(r), s = Math.sin(r), a = (c * sx) / 100, b = (s * sx) / 100, cc = (-s * sy) / 100, d = (c * sy) / 100;
  return [a, b, cc, d, px - a * ax - cc * ay, py - b * ax - d * ay];
}

export function layerMatrix(comp, layer, t) {
  const own = transformMatrix(layer.transform, t);
  return layer.parent === undefined ? own : multiply(layerMatrix(comp, comp.layers.find((l) => l.id === layer.parent), t), own);
}

// Shape layers are continuously rasterised, so CC Slant shears in composition space around its floor.
function shapeMatrix(base, comp, layer, t) {
  let m = layer.warp ? multiply(base, layer.warp) : base;
  for (const e of layer.effects ?? []) {
    if (e.type === 'CC Slant') m = multiply(m, [1, 0, -e.slant / 100, 1, (e.slant / 100) * e.floor[1], 0]);
  }
  return multiply(m, layerMatrix(comp, layer, t));
}

// True when a layer lies wholly within a rectangular matte, so no clip is needed.
function inside(m, size, window, { size: [w, h] = [0, 0], position: [x, y] = [0, 0] }) {
  if (!size) return false;
  const [a, b, c, d, e, f] = window, det = a * d - b * c;
  return [[0, 0], [size[0], 0], [0, size[1]], size].every((p) => {
    const [px, py] = apply(m, p), dx = px - e, dy = py - f;
    return Math.abs((d * dx - c * dy) / det - x) <= w / 2 && Math.abs((a * dy - b * dx) / det - y) <= h / 2;
  });
}

const paths = new WeakMap();
export function pathOf(shape) {
  if (paths.has(shape)) return paths.get(shape);
  const path = new Path2D();
  if (shape.v) {
    const n = shape.v.length, end = shape.closed ? n : n - 1;
    path.moveTo(...shape.v[0]);
    for (let k = 0; k < end; k++) {
      const p = shape.v[k], q = shape.v[(k + 1) % n], o = shape.o?.[k], i = shape.i?.[(k + 1) % n];
      if (o || i) path.bezierCurveTo(p[0] + (o?.[0] ?? 0), p[1] + (o?.[1] ?? 0), q[0] + (i?.[0] ?? 0), q[1] + (i?.[1] ?? 0), ...q);
      else path.lineTo(...q);
    }
    if (shape.closed) path.closePath();
  } else {
    const [w, h] = shape.size, [x, y] = shape.position;
    if (shape.type === 'ellipse') path.ellipse(x, y, w / 2, h / 2, 0, 0, 2 * Math.PI);
    else path.roundRect(x - w / 2, y - h / 2, w, h, shape.roundness || 0);
  }
  paths.set(shape, path);
  return path;
}

function trimmed({ v, closed }, from, to) {
  const pts = closed ? [...v, v[0]] : v, out = new Path2D();
  const lengths = pts.slice(1).map((p, k) => Math.hypot(p[0] - pts[k][0], p[1] - pts[k][1]));
  const total = lengths.reduce((a, b) => a + b, 0), a = from * total, b = to * total;
  let walked = 0;
  lengths.forEach((len, k) => {
    const s = Math.max(0, a - walked) / len, e = Math.min(len, b - walked) / len;
    if (e > s) {
      const at = (f) => [pts[k][0] + (pts[k + 1][0] - pts[k][0]) * f, pts[k][1] + (pts[k + 1][1] - pts[k][1]) * f];
      out.moveTo(...at(s));
      out.lineTo(...at(e));
    }
    walked += len;
  });
  return out;
}

function drawShapes(ctx, items, t, links, tint, matrix) {
  const pending = [];
  let trim, merge;
  for (const s of items) {
    if (s.type === 'trim') trim = [evaluate(s.start, t) / 100, evaluate(s.end, t) / 100];
    if (s.type === 'merge') merge = s.mode;
  }
  ctx.setTransform(...matrix);
  const paint = [];
  for (const s of items) {
    if (s.type === 'group') paint.push(() => drawShapes(ctx, s.items, t, links, tint, s.transform ? multiply(matrix, transformMatrix(s.transform, t)) : matrix));
    else if (s.type === 'path') pending.push(trim ? trimmed(s.path, ...trim) : pathOf(s.path));
    else if (s.type === 'rect' || s.type === 'ellipse') pending.push(pathOf(s));
    else if (s.type === 'fill' || s.type === 'stroke') {
      const list = [...pending];
      paint.push(() => {
        ctx.save();
        ctx.setTransform(...matrix);
        ctx.globalAlpha *= evaluate(s.opacity, t, links) / 100;
        const color = tint ?? evaluate(s.color, t, links);
        if (s.type === 'fill') {
          ctx.fillStyle = color;
          if (merge === 'intersect') list.splice(0, list.length - 1).forEach((p) => ctx.clip(p));
          list.forEach((p) => ctx.fill(p));
        } else if (!trim || trim[1] > trim[0]) {
          Object.assign(ctx, { strokeStyle: color, lineWidth: evaluate(s.width, t), lineCap: s.cap, lineJoin: s.join });
          list.forEach((p) => ctx.stroke(p));
        }
        ctx.restore();
      });
    }
  }
  paint.reverse().forEach((f) => f());
}

function selectorAmount(s, n, count, t) {
  if (s.type === 'amount') return evaluate(s.amount, t).map((x) => x / 100);
  const offset = evaluate(s.offset, t) / 100, from = evaluate(s.start, t) / 100 + offset, to = evaluate(s.end, t) / 100 + offset;
  const covered = Math.min((n + 1) / count, to) - Math.max(n / count, from);
  const a = Math.min(1, Math.max(0, covered * count));
  return [a, a, a];
}

function drawText(ctx, layer, t) {
  const { lines, font, spacing, align, dir, kerning, mirror } = layer.block;
  Object.assign(ctx, { font, letterSpacing: `${spacing}px`, textAlign: align, direction: dir, fontKerning: kerning ? 'auto' : 'none', textBaseline: 'alphabetic' });
  const base = ctx.globalAlpha;
  lines.forEach((line, n) => {
    let dx = 0, dy = 0, alpha = 1;
    for (const { props, selectors, whole } of layer.block.animators ?? []) {
      const a = selectors.reduce((m, s) => (whole ? selectorAmount(s, 0, 1, t) : selectorAmount(s, n, lines.length, t)).map((x, d) => x * m[d]), [1, 1, 1]);
      if (props.position) { dx += props.position[0] * a[0]; dy += props.position[1] * a[1]; }
      if (props.opacity !== undefined) alpha *= 1 + (props.opacity / 100 - 1) * Math.min(1, Math.max(0, a[0]));
    }
    if (alpha <= 0.001) return;
    ctx.globalAlpha = base * alpha;
    if (mirror) {
      ctx.save();
      ctx.transform(-1, 0, 0, 1, 2 * line.x, 0);
      ctx.fillText(line.text, line.x, line.y + dy);
      ctx.restore();
    } else ctx.fillText(line.text, line.x + dx, line.y + dy);
  });
}

export function drawComp(ctx, comp, t, links, base = IDENTITY) {
  for (let n = comp.layers.length - 1; n >= 0; n--) {
    const layer = comp.layers[n];
    if (layer.enabled === false || t < layer.in || t >= layer.out || layer.type === 'null') continue;
    const opacity = evaluate(layer.transform?.opacity ?? 100, t) / 100;
    if (opacity <= 0) continue;
    ctx.save();
    ctx.globalAlpha *= opacity;
    if (layer.matte) {
      const matte = comp.layers.find((l) => l.id === layer.matte.layer), group = matte.shapes[0];
      const m = shapeMatrix(base, comp, matte, t);
      const window = group.transform ? multiply(m, transformMatrix(group.transform, t)) : m, shape = group.items[0];
      if (!inside(multiply(base, layerMatrix(comp, layer, t)), layer.size, window, shape)) {
        ctx.setTransform(...window);
        ctx.clip(pathOf(shape));
      }
    }
    const tint = layer.effects?.find((e) => e.type === 'Fill');
    const color = tint && evaluate(tint.color, t, links);
    if (layer.type === 'shape') drawShapes(ctx, layer.shapes, t, links, color, shapeMatrix(base, comp, layer, t));
    else {
      const m = multiply(base, layerMatrix(comp, layer, t));
      ctx.setTransform(...m);
      for (const mask of layer.masks ?? []) ctx.clip(pathOf(mask.path));
      if (layer.type === 'comp') drawComp(ctx, layer.content, t - (layer.start ?? 0), links, m);
      else if (layer.type === 'solid') { ctx.fillStyle = evaluate(layer.color, t, links); ctx.fillRect(0, 0, ...layer.size); }
      else if (layer.type === 'image') ctx.drawImage(layer.image, 0, 0, ...layer.size);
      else if (layer.type === 'text') { ctx.fillStyle = color; drawText(ctx, layer, t); }
    }
    ctx.restore();
  }
}
