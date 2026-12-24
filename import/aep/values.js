import { DEFAULTS } from './tables.js';
import { LINEAR, HOLD } from './ease.js';

export const round = x => {
  if (typeof x !== 'number' || !Number.isFinite(x)) return 0;
  const r = Math.abs(x) < 1 ? Number(x.toPrecision(5)) : Number(x.toFixed(4));
  return Math.abs(r) < 1e-9 ? 0 : r;
};
const finite = x => Number.isFinite(x) ? x : 0;
const time = x => finite(Number(x.toFixed(5)));
const byte = x => Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16).padStart(2, '0');

export const hex = c => !c ? '#000000' : '#' + byte(c[0]) + byte(c[1]) + byte(c[2]) + (c[3] !== undefined && c[3] < 0.998 ? byte(c[3]) : '');

export const point = dims => v => Array.isArray(v) ? v.slice(0, dims).map(round) : v;
export const plain = v => Array.isArray(v) ? v.map(round) : typeof v === 'number' ? round(v) : v ?? 0;

export function path(p) {
  if (!p) return { v: [], closed: false };
  const out = { v: p.v.map(plain), closed: p.closed };
  for (const side of ['i', 'o']) if (p[side].some(t => t[0] || t[1])) out[side] = p[side].map(plain);
  return out;
}

// True when the motion path between two keys runs straight.
function straight(a, b, dims) {
  const d = a.v.slice(0, dims).map((x, i) => b.v[i] - x), still = d.every(x => Math.abs(x) < 1e-6);
  for (const t of [a.so, b.si]) {
    if (!t) continue;
    for (let i = 0; i < d.length; i++) {
      if (still && Math.abs(t[i]) > 0.01) return false;
      for (let j = 0; j < i; j++) if (Math.abs(t[i] * d[j] - t[j] * d[i]) > 0.01) return false;
    }
  }
  return true;
}

function ease(pairs, dims, factor) {
  const all = pairs.slice(0, dims || 1).map(([speed, influence]) => [round(influence), finite(Number((speed / factor).toFixed(4)))]);
  if (all.length === 1 || all.every(p => p[0] === all[0][0] && !p[1])) return all[0];
  return all;
}

// Keyframes as the scene format has them. A layer played backwards has its keys turned round.
function scene(keys, map, dims, factor) {
  const back = factor < 0, list = back ? [...keys].reverse() : keys, out = [];
  list.forEach((k, n) => {
    const next = list[n + 1], item = { t: time(k.t), v: map(k.v) };
    const [into, from] = back ? [k.eo, k.ei] : [k.ei, k.eo], [typeIn, typeOut] = back ? [k.out, k.in] : [k.in, k.out];
    if (into.length) item.i = ease(into, dims, factor);
    if (from.length) item.o = ease(from, dims, factor);
    if (typeOut === HOLD && !back) item.hold = true;
    else if (typeOut === LINEAR && typeIn === LINEAR) item.linear = true;
    if (next && k.so && next.so) {
      const a = back ? { v: k.v, so: k.si } : k, b = back ? { v: next.v, si: next.so } : next, wide = dims || k.v.length;
      if (!straight(a, b, wide)) { item.so = a.so.slice(0, wide).map(round); item.si = b.si.slice(0, wide).map(round); }
    }
    out.push(item);
    if (back && next && next.out === HOLD) { out.push({ t: time(k.t + 0.0002), v: map(next.v), hold: true }); }
  });
  return out.sort((a, b) => a.t - b.t);
}

// A stored property as a scene Prop: a constant, keyframes, or an expression over either.
export function prop(node, map = plain, dims = 0, factor = 1) {
  if (!node) return undefined;
  const expr = node.expr && !node.exprOff ? node.expr : '';
  const keys = node.keys?.length ? scene(node.keys, map, dims, factor) : null;
  const value = keys ? keys[0].v : map(node.value);
  if (expr) return keys ? { k: keys, expr, v: value } : { expr, v: value };
  return keys ? { k: keys } : value;
}

export const child = (group, match) => group?.props?.find(p => p.match === match) || null;

// Reads one property of a group, falling back to what After Effects assumes when the file leaves it out.
export function reader(group, factor) {
  const get = (match, map = plain, dims = 0) => {
    const node = child(group, match);
    if (node && (node.value !== null || node.keys)) return prop(node, map, dims, factor);
    const v = DEFAULTS[match];
    return v === undefined ? undefined : map(v);
  };
  get.color = match => get(match, hex, 1);
  get.vec = (match, dims = 2) => get(match, point(dims), dims);
  get.number = match => { const v = child(group, match)?.value ?? DEFAULTS[match]; return Array.isArray(v) ? v[0] : Number(v) || 0; };
  get.choice = (match, names) => names[get.number(match) - 1] ?? names[0];
  return get;
}

export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Copies the entries that differ from their usual value.
export function sparse(values, usual) {
  const out = {};
  for (const [k, v] of Object.entries(values)) if (v !== undefined && !same(v, usual[k])) out[k] = v;
  return out;
}
