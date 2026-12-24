// Evaluates properties: constants, Adobe keyframes, curved motion paths and expressions.
import { bezier } from '../engine/core.js';
import { rgba, hex, lerp } from './math.js';

export const animated = (p) => p !== null && typeof p === 'object' && !Array.isArray(p) && (p.k !== undefined || p.expr !== undefined || p.x !== undefined);
export const moving = (p) => animated(p) && (p.expr !== undefined || p.k?.length > 1 || [p.x, p.y, p.z].some((q) => q && moving(q)));

const cubic = (a, b, c, d, u) => { const r = 1 - u; return r * r * r * a + 3 * r * r * u * b + 3 * r * u * u * c + u * u * u * d; };
const arcs = new WeakMap();
const STEPS = 48;
// Length table of the curve that position follows between two keys.
function arc(a, b) {
  let r = arcs.get(a);
  if (r && r.to === b) return r;
  const p0 = a.v, p3 = b.v, p1 = p0.map((x, d) => x + (a.so?.[d] ?? 0)), p2 = p3.map((x, d) => x + (a.si?.[d] ?? 0));
  const at = (u) => p0.map((x, d) => cubic(x, p1[d], p2[d], p3[d], u));
  // Between two equal positions a curve that only runs out and back along one line is no movement at all.
  const out = a.so ?? [], into = a.si ?? [], back = p0.every((x, d) => Math.abs(x - p3[d]) < 1e-6) && Math.abs((out[0] ?? 0) * (into[1] ?? 0) - (out[1] ?? 0) * (into[0] ?? 0)) < 0.01 && Math.abs((out[2] ?? 0) - (into[2] ?? 0)) < 0.01;
  if (back) { r = { to: b, at, sums: [0], length: 0 }; arcs.set(a, r); return r; }
  const sums = [0];
  let last = p0;
  for (let n = 1; n <= STEPS; n++) { const q = at(n / STEPS); sums.push(sums[n - 1] + Math.hypot(...q.map((x, d) => x - last[d]))); last = q; }
  r = { to: b, at, sums, length: sums[STEPS] };
  arcs.set(a, r);
  return r;
}
function along(path, k) {
  const { sums, length, at } = path;
  if (k <= 0 || k >= 1) {
    const end = k <= 0 ? 0 : 1, p = at(end), q = at(end ? 1 - 1e-3 : 1e-3), d = Math.hypot(...p.map((x, n) => x - q[n])) || 1, far = Math.abs(k - end) * length;
    return far ? p.map((x, n) => x + ((x - q[n]) / d) * far) : p;
  }
  const want = k * length;
  let lo = 0, hi = STEPS;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (sums[mid] <= want) lo = mid; else hi = mid; }
  return at((lo + (want - sums[lo]) / (sums[hi] - sums[lo] || 1)) / STEPS);
}

const pick = (e, d) => {
  const p = (Array.isArray(e?.[0]) ? e[d] ?? e[0] : e) ?? [100 / 3, 0];
  return [Math.min(100, Math.max(0.1, p[0] || 0.1)), Number.isFinite(p[1]) ? p[1] : 0];
};
// Share of the way from a to b, for a distance measured in the units of the key speeds.
function share(a, b, x, d, dist, span) {
  if (a.linear && b.linear) return x;
  const [oi, os] = pick(a.o, d), [ii, is] = pick(b.i, d), x1 = oi / 100, x2 = 1 - ii / 100;
  return bezier(x, x1, (os * x1 * span) / dist, x2, 1 - (is * (ii / 100) * span) / dist);
}

export function between(a, b, k) {
  if (typeof a === 'number') return typeof b === 'number' ? lerp(a, b, k) : a;
  if (typeof a === 'string') {
    if (a[0] !== '#' || typeof b !== 'string' || b[0] !== '#') return a;
    const p = rgba(a), q = rgba(b);
    return hex(p.map((x, n) => lerp(x, q[n], k)));
  }
  if (Array.isArray(a)) return Array.isArray(b) ? a.map((x, n) => (b[n] === undefined ? x : between(x, b[n], k))) : a;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    if (a.v && b.v && a.v.length !== b.v.length) return a;
    const out = {};
    for (const key of Object.keys(a)) out[key] = between(a[key], b[key] ?? (key === 'i' || key === 'o' ? a.v?.map(() => [0, 0]) : a[key]), k);
    for (const key of ['i', 'o']) if (a.v && !a[key] && b[key]) out[key] = between(b[key].map(() => [0, 0]), b[key], k);
    return out;
  }
  return a;
}

export function keysAt(keys, t) {
  const first = keys[0], last = keys[keys.length - 1];
  if (!(t > first.t)) return first.v;
  if (t >= last.t) return last.v;
  let lo = 0, hi = keys.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (keys[mid].t <= t) lo = mid; else hi = mid; }
  const a = keys[lo], b = keys[hi];
  if (a.hold) return a.v;
  const span = b.t - a.t;
  if (!(span > 0)) return b.v;
  const x = (t - a.t) / span;
  if (typeof a.v === 'number') {
    if (typeof b.v !== 'number') return a.v;
    if (a.linear && b.linear) return lerp(a.v, b.v, x);
    const [oi, os] = pick(a.o, 0), [ii, is] = pick(b.i, 0), x1 = oi / 100, x2 = 1 - ii / 100;
    return bezier(x, x1, a.v + (a.linear ? (b.v - a.v) * x1 : os * x1 * span), x2, b.v - (b.linear ? (b.v - a.v) * (1 - x2) : is * (1 - x2) * span), a.v, b.v);
  }
  if (Array.isArray(a.v) && typeof a.v[0] === 'number' && Array.isArray(b.v)) {
    if (a.so || a.si) {
      const path = arc(a, b);
      return path.length < 1e-6 ? a.v : along(path, share(a, b, x, 0, path.length, span));
    }
    if (Array.isArray(a.o?.[0]) || Array.isArray(b.i?.[0])) {
      return a.v.map((p, d) => { const q = b.v[d] ?? p; return Math.abs(q - p) < 1e-9 && !pick(a.o, d)[1] && !pick(b.i, d)[1] ? p : keysAt([{ ...a, v: p, o: pick(a.o, d) }, { ...b, v: q, i: pick(b.i, d) }], t); });
    }
    const dist = Math.hypot(...a.v.map((p, d) => (b.v[d] ?? p) - p));
    if (dist < 1e-9) return a.v;
    const k = share(a, b, x, 0, dist, span);
    return a.v.map((p, d) => lerp(p, b.v[d] ?? p, k));
  }
  // Speeds are measured along the whole change: 1 for shapes, steps of 255 for colours.
  let dist = 1;
  if (typeof a.v === 'string' && a.v[0] === '#' && typeof b.v === 'string') { const q = rgba(b.v); dist = Math.hypot(...rgba(a.v).map((c, n) => c - q[n])) * 255 || 1; }
  return between(a.v, b.v, share(a, b, x, 0, dist, span));
}

// Value of a property at a time, with its expression left out.
export function storedAt(p, t) {
  for (let n = 0; n < 8 && p !== null && typeof p === 'object' && !Array.isArray(p); n++) {
    if (p.k?.length) return keysAt(p.k, t);
    if (p.x !== undefined && (typeof p.x === 'number' || animated(p.x))) return [p.x, p.y, ...(p.z === undefined ? [] : [p.z])].map((q) => storedAt(q, t));
    if (p.expr === undefined && p.k === undefined) return p;
    p = p.v;
  }
  return p;
}

// `express(prop, t, comp, layer)` gives the value of a property that has an expression.
export function createEvaluator(express) {
  const seen = new WeakMap();
  return function at(p, t, comp, layer) {
    if (p === null || typeof p !== 'object' || Array.isArray(p) || !animated(p)) return p;
    if (p.expr === undefined && p.k?.length === 1) return p.k[0].v;
    if (p.expr !== undefined && express) return express(p, t, comp, layer);
    let memo = seen.get(p);
    if (memo?.t === t) return memo.v;
    const v = p.x !== undefined && p.k === undefined && p.expr === undefined
      ? [p.x, p.y, ...(p.z === undefined ? [] : [p.z])].map((q) => at(q, t, comp, layer)) : storedAt(p, t);
    if (!memo) seen.set(p, memo = {});
    memo.t = t; memo.v = v;
    return v;
  };
}
