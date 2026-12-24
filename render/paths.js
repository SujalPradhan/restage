// Path geometry. A shape is a list of outlines { v, i, o, closed }: points with incoming and outgoing handles relative to them.
import { clamp, drift, RAD, join } from './math.js';

const ROUND = 0.5519, MAX_POINTS = 20000;
const add = (p, q, k = 1) => [p[0] + q[0] * k, p[1] + q[1] * k];
const zero = [0, 0];
const good = (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);

export function clean(path) {
  if (!Array.isArray(path?.v) || !path.v.length || !path.v.every(good)) return null;
  const n = path.v.length, side = (h) => (Array.isArray(h) && h.length ? Array.from({ length: n }, (_, k) => (good(h[k]) ? h[k] : zero)) : null);
  return { v: path.v, i: side(path.i), o: side(path.o), closed: !!path.closed };
}

export function rectangle(w, h, x, y, r = 0, reversed = false) {
  const X = w / 2, Y = h / 2;
  r = clamp(r, 0, Math.min(Math.abs(X), Math.abs(Y)));
  let out;
  if (r <= 0) out = { v: [[x + X, y - Y], [x + X, y + Y], [x - X, y + Y], [x - X, y - Y]], i: null, o: null, closed: true };
  else {
    const k = r * ROUND;
    out = {
      v: [[x + X, y - Y + r], [x + X, y + Y - r], [x + X - r, y + Y], [x - X + r, y + Y], [x - X, y + Y - r], [x - X, y - Y + r], [x - X + r, y - Y], [x + X - r, y - Y]],
      i: [[0, -k], zero, [k, 0], zero, [0, k], zero, [-k, 0], zero],
      o: [zero, [0, k], zero, [-k, 0], zero, [0, -k], zero, [k, 0]], closed: true,
    };
  }
  return reversed ? reverse(out) : out;
}
export function ellipse(w, h, x, y, reversed = false) {
  const X = w / 2, Y = h / 2, a = X * ROUND, b = Y * ROUND;
  const out = { v: [[x, y - Y], [x + X, y], [x, y + Y], [x - X, y]], i: [[-a, 0], [0, -b], [a, 0], [0, b]], o: [[a, 0], [0, b], [-a, 0], [0, -b]], closed: true };
  return reversed ? reverse(out) : out;
}
export function star({ points, x, y, rotation, inner, outer, innerRound, outerRound, polygon, reversed }) {
  const count = clamp(Math.round(points), 2, 500), n = polygon ? count : count * 2, turn = (2 * Math.PI) / n, dir = reversed ? -1 : 1;
  const v = [], i = [], o = [];
  let a = -Math.PI / 2 + rotation * RAD;
  for (let k = 0; k < n; k++, a += turn * dir) {
    const far = polygon || k % 2 === 0, r = far ? outer : inner, round = (far ? outerRound : innerRound) / 100;
    const p = [r * Math.cos(a), r * Math.sin(a)], h = ((2 * Math.PI * r) / (count * 4)) * round * dir, len = Math.hypot(...p) || 1;
    const t = [(-p[1] / len) * h, (p[0] / len) * h];
    v.push([p[0] + x, p[1] + y]); o.push(t); i.push([-t[0], -t[1]]);
  }
  const smooth = innerRound || outerRound;
  return { v, i: smooth ? i : null, o: smooth ? o : null, closed: true };
}
export const reverse = (p) => ({ v: [...p.v].reverse(), i: p.o ? [...p.o].reverse() : null, o: p.i ? [...p.i].reverse() : null, closed: p.closed });

export function trace(target, { v, i, o, closed }) {
  const n = v.length;
  target.moveTo(v[0][0], v[0][1]);
  for (let k = 0, end = closed ? n : n - 1; k < end; k++) {
    const p = v[k], q = v[(k + 1) % n], a = o?.[k], b = i?.[(k + 1) % n];
    if ((a && (a[0] || a[1])) || (b && (b[0] || b[1]))) target.bezierCurveTo(p[0] + (a?.[0] ?? 0), p[1] + (a?.[1] ?? 0), q[0] + (b?.[0] ?? 0), q[1] + (b?.[1] ?? 0), q[0], q[1]);
    else if (k < n - 1 || !closed) target.lineTo(q[0], q[1]);
  }
  if (closed) target.closePath();
}
const drawn = new WeakMap();
export function path2d(outlines) {
  let p = drawn.get(outlines);
  if (!p) { p = new Path2D(); for (const s of outlines) if (s.v.length) trace(p, s); drawn.set(outlines, p); }
  return p;
}
const boxes = new WeakMap();
// Bounds of points and handles, which always contain the curve.
export function boundsOf(outlines) {
  let b = boxes.get(outlines);
  if (b !== undefined) return b;
  b = null;
  for (const { v, i, o } of outlines) for (let k = 0; k < v.length; k++) for (const h of [zero, i?.[k], o?.[k]]) if (h) { const x = v[k][0] + h[0], y = v[k][1] + h[1]; b = join(b, [x, y, x, y]); }
  boxes.set(outlines, b);
  return b;
}

const SAMPLES = 16;
const curve = (s, u) => { const r = 1 - u, a = r * r * r, b = 3 * r * r * u, c = 3 * r * u * u, d = u * u * u; return [a * s[0][0] + b * s[1][0] + c * s[2][0] + d * s[3][0], a * s[0][1] + b * s[1][1] + c * s[2][1] + d * s[3][1]]; };
const straight = (s) => s[1] === s[0] && s[2] === s[3];
export function segments({ v, i, o, closed }) {
  const out = [], n = v.length;
  for (let k = 0, end = closed ? n : n - 1; k < end; k++) {
    const p = v[k], q = v[(k + 1) % n], a = o?.[k], b = i?.[(k + 1) % n], bent = (a && (a[0] || a[1])) || (b && (b[0] || b[1]));
    out.push(bent ? [p, add(p, a ?? zero), add(q, b ?? zero), q] : [p, p, q, q]);
  }
  return out;
}
function measure(s) {
  if (straight(s)) return { s, length: Math.hypot(s[3][0] - s[0][0], s[3][1] - s[0][1]) };
  const sums = [0]; let last = s[0];
  for (let n = 1; n <= SAMPLES; n++) { const p = curve(s, n / SAMPLES); sums.push(sums[n - 1] + Math.hypot(p[0] - last[0], p[1] - last[1])); last = p; }
  return { s, length: sums[SAMPLES], sums };
}
function paramAt(m, d) {
  if (!m.sums) return m.length ? d / m.length : 0;
  let k = 0; while (k < SAMPLES - 1 && m.sums[k + 1] < d) k++;
  return (k + (d - m.sums[k]) / (m.sums[k + 1] - m.sums[k] || 1)) / SAMPLES;
}
function cut(s, a, b) {
  if (a <= 0 && b >= 1) return s;
  if (straight(s)) { const p = add(s[0], [s[3][0] - s[0][0], s[3][1] - s[0][1]], a), q = add(s[0], [s[3][0] - s[0][0], s[3][1] - s[0][1]], b); return [p, p, q, q]; }
  const slope = (u) => { const r = 1 - u; return [0, 1].map((d) => 3 * r * r * (s[1][d] - s[0][d]) + 6 * r * u * (s[2][d] - s[1][d]) + 3 * u * u * (s[3][d] - s[2][d])); };
  const p = curve(s, a), q = curve(s, b), k = (b - a) / 3;
  return [p, add(p, slope(a), k), add(q, slope(b), -k), q];
}
const lengths = new WeakMap();
export function lengthOf(outline) {
  let m = lengths.get(outline);
  if (!m) { const parts = segments(outline).map(measure); m = { parts, total: parts.reduce((a, p) => a + p.length, 0) }; lengths.set(outline, m); }
  return m;
}
function chain(list) {
  const v = [], i = [], o = [];
  for (const s of list) {
    if (!v.length) { v.push(s[0]); i.push(zero); o.push(zero); }
    o[o.length - 1] = [s[1][0] - s[0][0], s[1][1] - s[0][1]];
    v.push(s[3]); i.push([s[2][0] - s[3][0], s[2][1] - s[3][1]]); o.push(zero);
  }
  return { v, i, o, closed: false };
}
// The piece of an outline between two distances along it. On a closed outline it may pass the start.
export function piece(outline, from, to) {
  const { parts, total } = lengthOf(outline), out = [];
  if (!(total > 0) || !(to - from > 1e-6)) return null;
  if (to - from >= total - 1e-6) return outline;
  for (const lap of outline.closed ? [0, total] : [0]) {
    let walked = lap;
    for (const m of parts) {
      const a = Math.max(0, from - walked), b = Math.min(m.length, to - walked);
      if (b > a && m.length > 0) out.push(cut(m.s, paramAt(m, a), paramAt(m, b)));
      walked += m.length;
    }
  }
  return out.length ? chain(out) : null;
}
export function pointAt(outline, d) {
  const { parts, total } = lengthOf(outline);
  if (!parts.length) return { x: outline.v[0]?.[0] ?? 0, y: outline.v[0]?.[1] ?? 0, angle: 0 };
  if (outline.closed && total > 0) d = ((d % total) + total) % total;
  let k = 0, walked = 0;
  while (k < parts.length - 1 && walked + parts[k].length < d) walked += parts[k++].length;
  const m = parts[k], u = clamp(paramAt(m, clamp(d - walked, 0, m.length))), p = curve(m.s, u), a = curve(m.s, Math.max(0, u - 0.01)), b = curve(m.s, Math.min(1, u + 0.01));
  const angle = Math.atan2(b[1] - a[1], b[0] - a[0]), over = d - clamp(d, 0, total);
  return { x: p[0] + Math.cos(angle) * over, y: p[1] + Math.sin(angle) * over, angle };
}

// start, end and offset are shares of the length. `lists` holds one list of outlines per path.
export function trim(lists, start, end, offset, together) {
  start = clamp(start); end = clamp(end);
  if (start > end) [start, end] = [end, start];
  if (end - start >= 1 - 1e-6) return lists;
  if (end - start <= 1e-7) return lists.map(() => []);
  let a = start + offset, b = end + offset;
  const turn = Math.floor(a + 1e-9); a -= turn; b -= turn;
  const range = (outline, from, to) => {
    const { total } = lengthOf(outline);
    if (outline.closed || to <= total + 1e-6) return [piece(outline, from, Math.min(to, outline.closed ? to : total))];
    return [piece(outline, from, total), piece(outline, 0, to - total)];
  };
  if (together) return lists.map((outlines) => outlines.flatMap((s) => { const { total } = lengthOf(s); return range(s, a * total, b * total); }).filter(Boolean));
  const total = lists.flat().reduce((sum, s) => sum + lengthOf(s).total, 0);
  let walked = 0;
  return lists.map((outlines) => outlines.flatMap((s) => {
    const len = lengthOf(s).total, out = [];
    for (const lap of [0, total]) {
      const from = Math.max(0, a * total - walked - lap), to = Math.min(len, b * total - walked - lap);
      if (to > from) out.push(piece(s, from, to));
    }
    walked += len;
    return out;
  }).filter(Boolean));
}

export function roundCorners(outline, radius) {
  const { v, i, o, closed } = outline, n = v.length;
  if (!(radius > 0) || n < 3) return outline;
  const V = [], I = [], O = [], sharp = (k) => !(i && (i[k][0] || i[k][1])) && !(o && (o[k][0] || o[k][1]));
  for (let k = 0; k < n; k++) {
    if (!sharp(k) || (!closed && (k === 0 || k === n - 1))) { V.push(v[k]); I.push(i?.[k] ?? zero); O.push(o?.[k] ?? zero); continue; }
    const p = v[k];
    [v[(k - 1 + n) % n], v[(k + 1) % n]].forEach((q, side) => {
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]), s = d ? Math.min(d / 2, radius) / d : 0, w = add(p, [q[0] - p[0], q[1] - p[1]], s), h = [(p[0] - w[0]) * ROUND, (p[1] - w[1]) * ROUND];
      V.push(w); I.push(side ? h : zero); O.push(side ? zero : h);
    });
  }
  return { v: V, i: I, o: O, closed };
}

export function flatten(outline, per = 12) {
  const out = [];
  for (const s of segments(outline)) {
    const n = straight(s) ? 1 : per;
    for (let k = 0; k < n && out.length < MAX_POINTS; k++) out.push(curve(s, k / n));
  }
  if (!outline.closed || !out.length) out.push(outline.v[outline.v.length - 1]);
  return out;
}
export const areaOf = (outline) => { const p = flatten(outline, 6); let a = 0; for (let k = 0; k < p.length; k++) { const q = p[(k + 1) % p.length]; a += p[k][0] * q[1] - q[0] * p[k][1]; } return a / 2; };

export function offset(outline, amount, joinStyle = 'miter', limit = 4) {
  if (!amount) return outline;
  const raw = flatten(outline, 14), pts = raw.filter((p, k) => { const q = raw[(k + 1) % raw.length]; return (k === raw.length - 1 && !outline.closed) || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-4; }), n = pts.length;
  if (n < 2) return outline;
  const away = outline.closed && areaOf(outline) < 0 ? -amount : amount, normal = [];
  for (let k = 0; k < n; k++) { const p = pts[k], q = pts[(k + 1) % n], d = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; normal.push([(q[1] - p[1]) / d, -(q[0] - p[0]) / d]); }
  const v = [];
  for (let k = 0; k < n; k++) {
    if (!outline.closed && (k === 0 || k === n - 1)) { v.push(add(pts[k], normal[k ? n - 2 : 0], away)); continue; }
    const a = normal[(k - 1 + n) % n], b = normal[k], mid = add(a, b), dot = a[0] * b[0] + a[1] * b[1], outer = (a[0] * b[1] - a[1] * b[0]) * away > 0;
    const d = 1 + dot, miter = d > 1e-3 ? add(pts[k], mid, away / d) : null, sharpness = Math.sqrt(2 / Math.max(d, 1e-6));
    if (miter && (!outer || dot > 0.97 || (joinStyle === 'miter' && sharpness <= limit))) v.push(outer || Math.hypot(mid[0], mid[1]) * Math.abs(away / d) < Math.abs(away) * 4 ? miter : add(pts[k], b, away));
    else if (joinStyle === 'round') { const from = Math.atan2(a[1], a[0]); let sweep = Math.atan2(b[1], b[0]) - from; sweep = Math.atan2(Math.sin(sweep), Math.cos(sweep)); for (let s = 0; s <= 6; s++) v.push(add(pts[k], [Math.cos(from + (sweep * s) / 6), Math.sin(from + (sweep * s) / 6)], away)); }
    else v.push(add(pts[k], a, away), add(pts[k], b, away));
  }
  const out = { v, i: null, o: null, closed: outline.closed };
  // Shrinking past the middle leaves nothing.
  if (outline.closed && away !== 0 && Math.sign(areaOf(out)) !== Math.sign(areaOf(outline))) return { v: [pts[0]], i: null, o: null, closed: true };
  return out;
}

export function zigzag(outline, size, ridges, smooth) {
  ridges = clamp(Math.round(ridges), 0, 200);
  const v = [], i = [], o = [], parts = segments(outline);
  if (parts.length * (ridges + 1) > MAX_POINTS) return outline;
  let sign = 1;
  parts.forEach((s, n) => {
    const m = measure(s), step = m.length / (ridges + 1);
    for (let k = 0; k <= ridges + (n === parts.length - 1 && !outline.closed ? 1 : 0); k++) {
      const u = clamp(paramAt(m, step * k)), a = curve(s, Math.max(0, u - 0.01)), b = curve(s, Math.min(1, u + 0.01)), d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, t = [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
      v.push(add(curve(s, u), [t[1], -t[0]], size * sign)); const h = smooth ? step / 2 : 0;
      i.push([-t[0] * h, -t[1] * h]); o.push([t[0] * h, t[1] * h]); sign = -sign;
    }
  });
  return { v, i, o, closed: outline.closed };
}

const middle = (v) => v.reduce((a, p) => add(a, p, 1 / v.length), zero);
export function pucker(outline, amount) {
  const { v, i, o, closed } = outline, c = middle(v), k = amount / 100, pull = (p, s) => [p[0] + (c[0] - p[0]) * s, p[1] + (c[1] - p[1]) * s];
  const V = v.map((p) => pull(p, k)), handle = (h) => v.map((p, n) => { const q = pull(add(p, h?.[n] ?? zero), -k); return [q[0] - V[n][0], q[1] - V[n][1]]; });
  return { v: V, i: handle(i), o: handle(o), closed };
}
export function twist(outline, angle, center) {
  const dense = subdivide(outline, 3), b = boundsOf([dense]), radius = Math.max(1, Math.hypot(b[2] - b[0], b[3] - b[1]) / 2);
  const spin = (p) => { const d = [p[0] - center[0], p[1] - center[1]], a = angle * RAD * Math.max(0, 1 - Math.hypot(...d) / radius), s = Math.sin(a), c = Math.cos(a); return [center[0] + d[0] * c - d[1] * s, center[1] + d[0] * s + d[1] * c]; };
  return bend(dense, spin);
}
export function subdivide(outline, times) {
  const parts = segments(outline);
  if (parts.length * times > MAX_POINTS) return outline;
  const list = parts.flatMap((s) => Array.from({ length: times }, (_, k) => cut(s, k / times, (k + 1) / times)));
  const out = chain(list);
  if (outline.closed && out.v.length > 1) { out.i[0] = out.i.pop(); out.v.pop(); out.o.pop(); out.closed = true; }
  return out;
}
export function bend({ v, i, o, closed }, f) {
  const V = v.map(f), handle = (h) => h && h.map((d, n) => { const q = f(add(v[n], d)); return [q[0] - V[n][0], q[1] - V[n][1]]; });
  return { v: V, i: handle(i), o: handle(o), closed };
}
// Moves points along and across the outline by smooth noise that changes over time.
export function roughen(outline, { size, detail, smooth, phase, seed }) {
  const { total } = lengthOf(outline), n = clamp(Math.round(((total / 100) * detail) / 2), 3, 600), v = [];
  for (let k = 0; k < n; k++) {
    const p = pointAt(outline, (total * k) / (outline.closed ? n : n - 1));
    v.push([p.x + drift(phase, k, seed, 1) * size, p.y + drift(phase, k, seed, 2) * size]);
  }
  if (!smooth) return { v, i: null, o: null, closed: outline.closed };
  const t = v.map((_, k) => { const a = v[(k - 1 + n) % n], b = v[(k + 1) % n]; return [(b[0] - a[0]) / 6, (b[1] - a[1]) / 6]; });
  return { v, i: t.map((h) => [-h[0], -h[1]]), o: t, closed: outline.closed };
}
