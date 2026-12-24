// Turns Premiere parameters into Scene properties: keyframes in seconds on the timeline with Adobe easing.
import { TICKS } from './model.js';

export const round = (v, digits = 4) => { const f = 10 ** digits, r = Math.round(v * f) / f; return Object.is(r, -0) ? 0 : r; };
const tidy = (v) => (Array.isArray(v) ? v.map((x) => round(x)) : typeof v === 'number' ? round(v) : v);
const LINEAR = 0, HOLD = 4;
const DEFAULT = [16.6667, 0];

// Seconds on the timeline for a time stored inside a clip.
export const clock = (clip) => (ticks) => (clip.start + (ticks - clip.in) / clip.speed) / TICKS;

// map: stored value -> scene value. steps: values that never blend.
export function toProp(param, clip, { map = (v) => v, steps = false, rate = 1 } = {}) {
  if (!param) return undefined;
  if (!param.keys.length) return param.value === null ? undefined : tidy(map(param.value));
  const at = clock(clip), src = param.keys.filter((k, n, all) => !n || k.ticks > all[n - 1].ticks), values = src.map((k) => map(k.v));
  if (values.length === 1) return tidy(values[0]);
  const flat = typeof values[0] === 'number', plane = Array.isArray(values[0]) && values[0].every((v) => typeof v === 'number');
  const kind = src.map((k) => (k.out || (k.in === HOLD ? HOLD : k.in)));
  const dist = (a, b) => (flat ? b - a : plane ? Math.hypot(...a.map((v, d) => b[d] - v)) : 0);
  const raw = (a, b) => (typeof a === 'number' ? b - a : Array.isArray(a) ? Math.hypot(...a.map((v, d) => b[d] - v)) : 0);
  const keys = src.map((k, n) => {
    const out = { t: round(at(k.ticks), 5), v: tidy(values[n]) };
    if (kind[n] === HOLD || steps) { out.hold = true; return out; }
    if (!flat && !plane) { out.linear = true; return out; }
    const leave = n + 1 < src.length, arrive = n > 0, side = (m, slope) => {
      const a = src[m], b = src[m + 1], span = (b.ticks - a.ticks) / TICKS / clip.speed, moved = dist(values[m], values[m + 1]);
      if (slope === null) return moved / span;
      const before = raw(a.v, b.v);
      return before ? slope * clip.speed * (moved / before) : slope * clip.speed * rate;
    };
    const inLinear = k.in === LINEAR, outLinear = kind[n] === LINEAR;
    if (inLinear && outLinear) out.linear = true;
    out.i = arrive ? [round(Math.min(1, Math.max(0, k.inInfluence || 1 / 6)) * 100), round(side(n - 1, inLinear ? null : k.inSlope))] : DEFAULT;
    out.o = leave ? [round(Math.min(1, Math.max(0, k.outInfluence || 1 / 6)) * 100), round(side(n, outLinear ? null : k.outSlope))] : DEFAULT;
    if (k.path && plane && values[n].length === 2) {
      const zero = map([0, 0]), turn = (x, y) => { const p = map([x, y]); return [round(p[0] - zero[0]), round(p[1] - zero[1])]; };
      const si = turn(k.path[0], k.path[1]), so = turn(k.path[2], k.path[3]);
      if (arrive && (si[0] || si[1])) out.si = si;
      if (leave && (so[0] || so[1])) out.so = so;
    }
    return out;
  });
  for (let n = 0; n + 1 < keys.length; n++) {
    const a = keys[n], b = keys[n + 1];
    if (!a.so && !b.si) continue;
    const d = [b.v[0] - a.v[0], b.v[1] - a.v[1]], off = (h) => (h ? Math.abs(h[0] * d[1] - h[1] * d[0]) : 0) <= 0.5 * Math.hypot(...d);
    if (off(a.so) && off(b.si)) { delete a.so; delete b.si; }
  }
  return keys.every((k) => JSON.stringify(k.v) === JSON.stringify(keys[0].v)) && !keys.some((k) => k.so || k.si) ? keys[0].v : { k: keys };
}

// A property that must be a plain number, or a fallback when the file holds something else.
export function amount(param, clip, or) {
  const p = toProp(param, clip), fine = (v) => typeof v === 'number' && Number.isFinite(v);
  return (isKeyed(p) ? p.k.every((k) => fine(k.v)) : fine(p)) ? p : or;
}
export const isKeyed = (p) => !!p && typeof p === 'object' && Array.isArray(p.k);
export const first = (p, or) => (p === undefined ? or : isKeyed(p) ? p.k[0].v : p);

function ease(x, x1, y1, x2, y2) {
  let lo = 0, hi = 1, s = x;
  for (let n = 0; n < 50; n++) { const r = 1 - s, v = 3 * r * r * s * x1 + 3 * r * s * s * x2 + s ** 3; if (Math.abs(v - x) < 1e-9) break; if (v < x) lo = s; else hi = s; s = (lo + hi) / 2; }
  const r = 1 - s;
  return 3 * r * r * s * y1 + 3 * r * s * s * y2 + s ** 3;
}
// Value of a one-dimensional property at a time.
export function valueAt(prop, t) {
  if (!isKeyed(prop)) return prop;
  const k = prop.k;
  if (t <= k[0].t) return k[0].v;
  if (t >= k.at(-1).t) return k.at(-1).v;
  let n = 1;
  while (k[n].t <= t) n++;
  const a = k[n - 1], b = k[n], span = b.t - a.t, x = (t - a.t) / span, d = b.v - a.v;
  if (a.hold || !d) return a.v;
  if (a.linear && b.linear) return a.v + d * x;
  const [oi, os] = a.o ?? [100 / 3, 0], [ii, is] = b.i ?? [100 / 3, 0];
  return a.v + d * ease(x, oi / 100, (os * (oi / 100) * span) / d, 1 - ii / 100, 1 - (is * (ii / 100) * span) / d);
}

// Reads a keyed property at the given extra times as straight steps.
function sample(props, combine, from, to) {
  const times = new Set();
  for (const p of props) if (isKeyed(p)) p.k.forEach((k, n) => {
    times.add(k.t);
    const next = p.k[n + 1];
    if (!next) return;
    if (k.hold) { times.add(round(Math.max(k.t, next.t - 0.0005), 5)); return; }
    if (k.linear && next.linear && props.filter(isKeyed).length === 1) return;
    const steps = Math.min(24, Math.max(2, Math.ceil((next.t - k.t) * 15)));
    for (let i = 1; i < steps; i++) times.add(round(k.t + ((next.t - k.t) * i) / steps, 5));
  });
  let list = [...times].sort((a, b) => a - b).filter((t) => t >= from - 1 && t <= to + 1);
  if (list.length > 4000) list = list.filter((_, n) => n % Math.ceil(list.length / 4000) === 0);
  return { k: list.map((t) => ({ t, v: tidy(combine(props.map((p) => valueAt(p, t)))), linear: true })) };
}

// Joins one-dimensional properties into one with several numbers.
export function join(props, from = -1e9, to = 1e9) {
  if (!props.some(isKeyed)) return props;
  const model = props.find(isKeyed).k, same = props.every((p) => !isKeyed(p) || (p.k.length === model.length && p.k.every((k, n) => k.t === model[n].t && !!k.hold === !!model[n].hold && !!k.linear === !!model[n].linear)));
  if (!same) return sample(props, (v) => v, from, to);
  return { k: model.map((m, n) => {
    const at = (p) => (isKeyed(p) ? p.k[n] : null), out = { t: m.t, v: props.map((p) => at(p)?.v ?? p) };
    if (m.hold) return { ...out, hold: true };
    if (m.linear) out.linear = true;
    out.i = props.map((p) => at(p)?.i ?? DEFAULT); out.o = props.map((p) => at(p)?.o ?? DEFAULT);
    return out;
  }) };
}

const scaled = (p, f) => (isKeyed(p) ? { k: p.k.map((k) => ({ ...k, v: round(k.v * f), ...(k.i ? { i: [k.i[0], round(k.i[1] * f)] } : {}), ...(k.o ? { o: [k.o[0], round(k.o[1] * f)] } : {}) })) } : round(p * f));
// Product of two percentages.
export function multiply(a, b) {
  if (a === undefined) return b;
  if (b === undefined) return a;
  if (!isKeyed(b)) return b === 100 ? a : scaled(a, b / 100);
  if (!isKeyed(a)) return a === 100 ? b : scaled(b, a / 100);
  return sample([a, b], ([x, y]) => (x * y) / 100, -1e9, 1e9);
}
export function add(a, b) {
  if (!isKeyed(a) && !isKeyed(b)) return round(a + b);
  if (isKeyed(a) && isKeyed(b)) return sample([a, b], ([x, y]) => x + y, -1e9, 1e9);
  const [k, c] = isKeyed(a) ? [a, b] : [b, a];
  return { k: k.k.map((e) => ({ ...e, v: round(e.v + c) })) };
}
export { scaled };
// Moves every keyframe inside a plain object by some seconds.
export function shift(value, by) {
  if (Array.isArray(value)) return value.map((v) => shift(v, by));
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value.k)) return { ...value, k: value.k.map((k) => ({ ...k, t: round(k.t + by, 5) })) };
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shift(v, by)]));
}
