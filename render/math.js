// 2D matrices are [a, b, c, d, e, f] as in canvas. 3D matrices are 16 numbers, column by column.
export const IDENTITY = [1, 0, 0, 1, 0, 0];
export const RAD = Math.PI / 180;
export const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x === x ? x : a);
export const lerp = (a, b, k) => a + (b - a) * k;
export const finite = (v, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'boolean' ? +v : fallback);
export const vec = (v, fallback) => (Array.isArray(v) ? fallback.map((f, n) => finite(v[n], f)) : typeof v === 'number' && Number.isFinite(v) ? fallback.map(() => v) : fallback);

export const multiply = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
export const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export const shift = (x, y) => [1, 0, 0, 1, x, y];
export const zoom = (x, y = x) => [x, 0, 0, y, 0, 0];
export const det = (m) => m[0] * m[3] - m[1] * m[2];
export const scaleOf = (m) => Math.sqrt(Math.abs(det(m)));
// The larger of the two axis scales, which decides how many pixels a drawing needs.
export const reach = (m) => Math.max(Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3]));
export const upright = (m) => Math.abs(m[1]) < 1e-6 && Math.abs(m[2]) < 1e-6;
export function invert(m) {
  const d = det(m);
  if (!(Math.abs(d) > 1e-12)) return null;
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
}

// Anchor, scale, skew, rotation, position, in the order After Effects applies them.
export function compose({ anchor, position, scale, rotation = 0, skew = 0, skewAxis = 0 }) {
  const r = rotation * RAD, c = Math.cos(r), s = Math.sin(r), sx = scale[0] / 100, sy = scale[1] / 100;
  let m = [c, s, -s, c, 0, 0];
  if (skew) {
    const k = Math.tan(clamp(-skew, -89.9, 89.9) * RAD), a = skewAxis * RAD, ca = Math.cos(a), sa = Math.sin(a);
    m = multiply(m, multiply([ca, sa, -sa, ca, 0, 0], multiply([1, 0, k, 1, 0, 0], [ca, -sa, sa, ca, 0, 0])));
  }
  m = [m[0] * sx, m[1] * sx, m[2] * sy, m[3] * sy, 0, 0];
  m[4] = position[0] - m[0] * anchor[0] - m[2] * anchor[1];
  m[5] = position[1] - m[1] * anchor[0] - m[3] * anchor[1];
  return m;
}

// Rectangles are [x0, y0, x1, y1].
export function mapRect(m, r) {
  if (upright(m)) {
    const a = m[0] * r[0] + m[4], b = m[0] * r[2] + m[4], c = m[3] * r[1] + m[5], d = m[3] * r[3] + m[5];
    return [Math.min(a, b), Math.min(c, d), Math.max(a, b), Math.max(c, d)];
  }
  const p = [apply(m, r[0], r[1]), apply(m, r[2], r[1]), apply(m, r[0], r[3]), apply(m, r[2], r[3])], xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
export const grow = (r, x, y = x) => [r[0] - x, r[1] - y, r[2] + x, r[3] + y];
export const overlap = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
export const join = (a, b) => (!a ? b : !b ? a : [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
export const empty = (r) => !(r[2] > r[0] && r[3] > r[1]);
export const outward = (r) => [Math.floor(r[0] + 1e-4), Math.floor(r[1] + 1e-4), Math.ceil(r[2] - 1e-4), Math.ceil(r[3] - 1e-4)];

export const lift = (m) => [m[0], m[1], 0, 0, m[2], m[3], 0, 0, 0, 0, 1, 0, m[4], m[5], 0, 1];
export const IDENTITY4 = lift(IDENTITY);
export function multiply4(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}
export const apply4 = (m, x, y, z) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
export const shift4 = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
export function turn4(axis, degrees) {
  const c = Math.cos(degrees * RAD), s = Math.sin(degrees * RAD);
  if (axis === 0) return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
  if (axis === 1) return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}
// Inverse of a rotation and position without scale.
export function invertRigid(m) {
  const o = [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, 0, 0, 0, 1];
  const p = apply4(o, m[12], m[13], m[14]);
  o[12] = -p[0]; o[13] = -p[1]; o[14] = -p[2];
  return o;
}

// 3x3 matrices, row by row, map a flat layer to the screen with perspective.
export function multiply3(a, b) {
  const o = new Array(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return o;
}
export const flat3 = (m) => [m[0], m[2], m[4], m[1], m[3], m[5], 0, 0, 1];
export function invert3(m) {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, D = a * A + b * B + c * C;
  if (!(Math.abs(D) > 1e-14)) return null;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((x) => x / D);
}

const hexes = new Map();
// "#rgb", "#rrggbb", "#rrggbbaa" or [r, g, b, a] from 0 to 1.
export function rgba(c) {
  if (Array.isArray(c)) return [clamp(c[0]), clamp(c[1]), clamp(c[2]), clamp(c[3] ?? 1)];
  if (typeof c !== 'string') return [0, 0, 0, 1];
  let out = hexes.get(c);
  if (!out) {
    let h = c.replace(/^#/, '');
    if (/^[0-9a-f]{3,4}$/i.test(h)) h = [...h].map((x) => x + x).join('');
    out = /^([0-9a-f]{6}|[0-9a-f]{8})$/i.test(h) ? [0, 2, 4, 6].map((n) => (n < h.length ? parseInt(h.slice(n, n + 2), 16) / 255 : 1)) : [0, 0, 0, 1];
    if (hexes.size > 4000) hexes.clear();
    hexes.set(c, out);
  }
  return out;
}
export function css(c, alpha = 1) {
  if (alpha === 1 && typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)) return c;
  const [r, g, b, a] = rgba(c);
  return `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${a * alpha})`;
}
export const hex = (c) => `#${(c.length > 3 && c[3] < 0.999 ? c.slice(0, 4) : c.slice(0, 3)).map((x) => Math.round(clamp(x) * 255).toString(16).padStart(2, '0')).join('')}`;
export function luminance(c) {
  const [r, g, b] = rgba(c).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// Repeatable randomness: the same inputs always give the same number from 0 to 1.
export function random(...seeds) {
  let h = 0x9e3779b9;
  for (const s of seeds) {
    h = Math.imul(h ^ (Math.floor(finite(s) * 1024) | 0), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    h ^= h >>> 16;
  }
  return (h >>> 0) / 4294967296;
}
// Smooth noise from -1 to 1 along x.
export function drift(x, ...seeds) {
  const n = Math.floor(x), f = x - n, k = f * f * (3 - 2 * f);
  return lerp(random(n, ...seeds), random(n + 1, ...seeds), k) * 2 - 1;
}
