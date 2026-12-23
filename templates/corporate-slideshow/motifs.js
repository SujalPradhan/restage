// Canvas versions of the stock motion clips the original project placed over its scenes.
// Every function takes the clip's own source time in seconds.
import { bezier } from '../../engine/core.js';

const ease = (t, t0, t1, a, b, c) => a + (b - a) * bezier((t - t0) / (t1 - t0), ...c);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/* Transitions. Each returns nested shapes; every shape lets a share of the next scene through. */

const FRAME = 1 / 30, FILM = 1.001 / 24;

function squares(t, w, h) {
  const size = (at) => (at <= 0.081 ? 0
    : at < 0.437 ? ease(at, 0.081, 0.42, 0, 296, [0.519, 0.483, 0.653, 0.899])
      : at < 0.6 ? ease(at, 0.437, 0.593, 296, 266, [0.748, 0.5, 0.192, 0.391])
        : ease(at, 0.616, 0.83, 266, 301, [0.207, 0.058, 0.716, 1])) / 295;
  const cell = w > h ? 295 : 270, rise = cell * 0.986;
  const cx = w * 0.509, cy = h > w ? h * 0.42 : h * 0.361;
  const path = new Path2D();
  const left = Math.ceil(cx / cell), right = Math.ceil((w - cx) / cell), up = Math.ceil(cy / rise), down = Math.ceil((h - cy) / rise);
  for (let i = -left; i <= right; i++) for (let j = -up; j <= down; j++) {
    const ring = Math.abs(i) + Math.abs(j);
    const late = !ring ? 0 : Math.abs(i) === 3 && !j ? 11 : Math.min(ring + 1, 9);
    const s = size(t - late * FRAME) * cell;
    if (s > 0) path.rect(cx + i * cell - s / 2, cy + j * rise - s / 2, s, s);
  }
  return [{ path, share: 1 }];
}

function hexagons(t, w, h) {
  const width = (at) => (at <= 0.448 ? 0
    : at < 0.64 ? ease(at, 0.448, 0.637, 0, 508, [0.415, 0.27, 0.649, 1])
      : at < 0.779 ? ease(at, 0.65, 0.777, 508, 407, [0.653, 0.775, 0.642, 0.97])
        : ease(at, 0.781, 0.924, 407, 508, [0.623, 0.537, 0.609, 0.821]));
  const k = w > h ? 1 : 0.86, dx = 394.5 * k, dy = 452 * k, cx = w * 0.504, cy = h / 2;
  const path = new Path2D(), n = Math.ceil(w / 2 / dx) + 1, m = Math.ceil(h / 2 / dy) + 1;
  for (let i = -n; i <= n; i++) for (let j = -m; j <= m; j++) {
    const odd = Math.abs(i) % 2, y = j + (odd ? 0.5 : 0);
    const ring = Math.abs(i) + Math.max(0, Math.abs(y) - Math.abs(i) / 2);
    const s = (width(t - ring * 3 * FRAME) * k) / 2;
    if (s <= 0) continue;
    const x = cx + i * dx, v = cy + y * dy, r = s * 0.878;
    path.moveTo(x - s, v); path.lineTo(x - s / 2, v - r); path.lineTo(x + s / 2, v - r);
    path.lineTo(x + s, v); path.lineTo(x + s / 2, v + r); path.lineTo(x - s / 2, v + r); path.closePath();
  }
  const seams = clamp((t - 2.47) / 0.32, 0, 1);
  return [{ path, share: 1 }, ...(seams ? [{ path: null, share: seams }] : [])];
}

function wedges(t, w, h, { rings, step, turn }) {
  const far = Math.hypot(w, h) / 2 + 4, path = new Path2D(), top = turn ? Math.PI / 2 : -Math.PI / 2;
  rings.forEach((r0, n) => {
    if (r0 >= far) return;
    const r1 = Math.min(rings[n + 1] ?? far, far) + 0.5;
    const late = (step > 0 ? n : rings.length - 1 - n) * 2 * FILM;
    const a = ease(t - 0.7 * FILM - late, 0.01, 1.176, 0, Math.PI * 2, [0.155, 0.219, 0.053, 1]);
    if (a <= 0) return;
    const open = Math.min(a, Math.PI * 2 - 1e-4);
    path.moveTo(w / 2 + Math.cos(top) * r1, h / 2 + Math.sin(top) * r1);
    path.arc(w / 2, h / 2, r1, top, top - open, true);
    path.arc(w / 2, h / 2, Math.max(r0, 0.01), top - open, top, false);
    path.closePath();
  });
  return [{ path, share: 1 }];
}

function domes(t, w, h, side) {
  const R = side ? 1630 : 1650, half = (side ? h : w) / 2, sag = R - Math.sqrt(R * R - half * half);
  const reach = ((side ? w : h) + sag) / (side ? 2012 : 1388);
  return [0, 1, 2, 3].map((n) => {
    const at = t + 0.6 * FILM - n * 2 * FILM;
    const d = (side ? ease(at, 0.119, 0.888, 0, 2918, [0.69, 0.012, 0.264, 0.9]) : ease(at, 0.113, 0.859, 0, 1443, [0.63, 0.014, 0.418, 0.873])) * reach;
    const path = new Path2D();
    if (d > 0) side ? path.arc(d - R, h / 2, R, 0, Math.PI * 2) : path.arc(w / 2, d - R, R, 0, Math.PI * 2);
    return { path, share: n === 3 ? 1 : 0.5 };
  });
}

export const MATTES = {
  'Overlay 01.mp4': (t, w, h) => domes(t, w, h, false),
  'Overlay 02.mp4': (t, w, h) => domes(t, w, h, true),
  'Overlay 03.mp4': (t, w, h, turn) => wedges(t, w, h, { rings: [0, 257, 413, 664, 915], step: 1, turn }),
  'Overlay 04.mp4': (t, w, h, turn) => wedges(t, w, h, { rings: [0, 157, 408, 910], step: -1, turn }),
  'Overlay 05.mp4': squares,
  'Overlay 06.mp4': hexagons,
};

/* Three small squares with a lens sliding across them, centred on 0,0. */

const SIDE = 29.5, STARTS = [-60, -14.5, 31];
export function trio(ctx, t) {
  const lens = ease(t, 0.262, 1.441, 105, -109, [0.285, 0.804, 0.734, 0.951]), R = 34;
  const active = t > 0.262 && lens > -95;
  ctx.fillStyle = 'rgba(255,255,255,0.906)';
  ctx.beginPath();
  for (const x0 of STARTS) {
    if (!active || Math.abs(x0 + SIDE / 2 - lens) > R + SIDE / 2) { ctx.rect(x0, -SIDE / 2, SIDE, SIDE); continue; }
    const N = 7;
    for (let s = 0; s < 4 * N; s++) {
      const e = Math.floor(s / N), f = (s % N) / N * SIDE;
      const x = x0 + [f, SIDE, SIDE - f, 0][e] - lens, y = -SIDE / 2 + [0, f, SIDE, SIDE - f][e], d = Math.hypot(x, y);
      const k = d > 0.01 && d < R ? (0.75 * R * Math.sin((Math.PI / 2) * (d / R)) + 0.25 * d) / d : 1;
      s ? ctx.lineTo(lens + x * k, y * k) : ctx.moveTo(lens + x * k, y * k);
    }
    ctx.closePath();
  }
  ctx.fill();
}

/* Tick that draws itself, in the 1920x1080 frame of its clip. */

export function tick(ctx, t) {
  const length = 297 * ease(t, 0, 1.309, 0, 1, [0.398, 0.504, 0.128, 0.968]);
  if (length <= 0.5) return;
  const a = Math.min(length, 96), b = Math.max(0, length - 96), q = Math.SQRT1_2;
  ctx.beginPath(); ctx.moveTo(-84, 2); ctx.lineTo(-84 + a * q, 2 + a * q);
  if (b) ctx.lineTo(-16.1 + b * q, 69.9 - b * q);
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 12; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
}

/* Dot grid: 15 by 9, spacing 28.3 at clip scale. Returned as a sprite whose origin is its first dot. */

export const DOTS = { cols: 15, rows: 9, step: 28.3, x: 1670.5, y: 623.5, pad: 6 };
export function dotSprite(scale) {
  const { cols, rows, step, pad } = DOTS, c = document.createElement('canvas');
  c.width = Math.ceil(((cols - 1) * step + pad * 2) * scale); c.height = Math.ceil(((rows - 1) * step + pad * 2) * scale);
  const g = c.getContext('2d'); g.scale(scale, scale); g.fillStyle = '#fff'; g.shadowColor = 'rgba(255,255,255,.5)'; g.shadowBlur = 1.5 * scale;
  g.beginPath();
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) { const x = pad + i * step, y = pad + j * step; g.moveTo(x + 3.7, y); g.arc(x, y, 3.7, 0, 7); }
  g.fill();
  return c;
}

/* Hairlines: v|h, position, from, to, strength, fade in, fade out. Fractions of the frame; `grow` draws from one end. */

const A = [
  ['h', 0.587, 0.51, 0.565, 0.4, 1.2, 1.9, 3, 4.6, 'back'], ['h', 0.621, 0.484, 0.623, 0.36, 0.4, 1.5, 2.6, 4.5], ['h', 0.714, 0.566, 0.934, 0.32, 0.9, 1.6, 3, 4.5, 'back'],
  ['h', 0.75, 0.717, 0.905, 0.33, 2.2, 3.4, 3.7, 4.7], ['h', 0.785, 0.639, 0.762, 0.43, 1.2, 2.4, 2.7, 3.9], ['h', 0.825, 0.717, 0.867, 0.38, 0.6, 1.4, 2.7, 3.9],
  ['v', 0.564, 0.537, 0.623, 0.33, 1.6, 2.8, 3, 4.7], ['v', 0.639, 0.785, 0.937, 0.38, 1.9, 3, 3, 4.4], ['v', 0.717, 0.683, 0.825, 0.4, 0.9, 1.6, 2.4, 3.6],
  ['v', 0.761, 0.717, 0.786, 0.41, 1.7, 2.6, 2.8, 3.9], ['v', 0.827, 0.714, 0.971, 0.38, 0.1, 0.3, 2.7, 4.2, 'back'],
];
const B = [
  ['h', 0.05, 0, 0.661, 0.57, 0.8, 1.5, 3, 4.5, 'back'], ['h', 0.13, 0.179, 0.597, 0.5, 2.3, 3.4, 3.7, 4.7], ['h', 0.207, 0.006, 0.278, 0.57, 1.2, 2.3, 2.7, 3.8],
  ['h', 0.296, 0.179, 0.511, 0.57, 0.5, 1.3, 2.7, 3.8], ['v', 0.006, 0.207, 0.546, 0.53, 1.9, 3, 3, 4.5], ['v', 0.179, 0, 0.296, 0.57, 0.9, 1.7, 2.3, 3.5],
  ['v', 0.277, 0.05, 0.209, 0.57, 1.7, 2.6, 2.7, 3.8], ['v', 0.4235, 0.05, 0.619, 0.57, 0.1, 0.3, 2.7, 4.3, 'back'],
];
const C = [
  ['h', 0.48, 0.216, 0.332, 0.57, 1.5, 2.3, 9, 9, 'back'], ['h', 0.552, 0.162, 0.456, 0.55, 0.5, 2.3, 9, 9], ['h', 0.747, 0.333, 1, 0.52, 1.5, 2.3, 9, 9, 'back'],
  ['h', 0.823, 0.653, 1, 0.3, 3.3, 5, 9, 9], ['h', 0.896, 0.49, 0.748, 0.6, 1.7, 3.3, 9, 9], ['h', 0.981, 0.654, 0.97, 0.58, 0.8, 2, 9, 9],
  ['v', 0.331, 0.373, 0.554, 0.57, 2.2, 4.1, 9, 9], ['v', 0.49, 0.896, 1, 0.5, 2.9, 4.5, 9, 9], ['v', 0.654, 0.681, 0.981, 0.57, 1.3, 2.7, 9, 9],
  ['v', 0.747, 0.747, 0.899, 0.57, 2.5, 3.8, 9, 9], ['v', 0.886, 0.747, 1, 0.58, 0.6, 0.8, 9, 9, 'back'],
];
const D = [
  ['h', 0.033, 0, 0.555, 0.52, 1.3, 2.3, 9, 9, 'back'], ['h', 0.109, 0.096, 0.493, 0.3, 3.3, 5, 9, 9], ['h', 0.182, 0, 0.191, 0.6, 1.7, 3.3, 9, 9], ['h', 0.268, 0.096, 0.4125, 0.58, 0.8, 2, 9, 9],
  ['v', 0.096, 0, 0.268, 0.57, 1.3, 2.7, 9, 9], ['v', 0.19, 0.033, 0.185, 0.57, 2.5, 3.8, 9, 9], ['v', 0.329, 0.033, 0.575, 0.58, 0.1, 0.3, 9, 9, 'back'],
];
export const HAIRLINES = { 'Lines 01.mp4': A, 'Lines 02.mp4': B, 'Lines 03.mp4': C, 'Lines 04.mp4': D };
export function hairlines(ctx, list, t, w, h) {
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.3; ctx.lineCap = 'butt';
  const level = ctx.globalAlpha;
  for (const [axis, at, a, b, strength, in0, in1, out0, out1, grow] of list) {
    const alpha = strength * clamp((t - in0) / (in1 - in0), 0, 1) * (t > out0 ? clamp(1 - (t - out0) / (out1 - out0), 0, 1) : 1);
    if (alpha <= 0.004) continue;
    const from = grow ? b + (a - b) * ease(t, in0, in0 + 1.15, 0, 1, [0.25, 0.4, 0.4, 1]) : a;
    ctx.globalAlpha = level * alpha;
    ctx.beginPath();
    if (axis === 'h') { ctx.moveTo(from * w, at * h); ctx.lineTo(b * w, at * h); } else { ctx.moveTo(at * w, from * h); ctx.lineTo(at * w, b * h); }
    ctx.stroke();
  }
  ctx.globalAlpha = level;
}

/* Light leak: three soft bands and one glow, keyed every two seconds. */

const ROSE = [255, 45, 110], HOT = [255, 38, 170], PLUM = [124, 16, 100], MIST = [172, 92, 164], PEARL = [252, 200, 232], LILAC = [240, 168, 255], CYAN = [0, 230, 255], SMOKE = [118, 122, 122], COAL = [52, 52, 52];
const WARM = [
  [ROSE, ROSE, PLUM, -0.5, 0.35, 0.8, 0.4, HOT], [LILAC, PEARL, PEARL, 0, 0.28, 0.85, 0.28, PLUM], [PEARL, LILAC, ROSE, 0.2, 0.75, 0.3, 0.35, ROSE], [PLUM, MIST, ROSE, 0.1, 0.35, 0.55, 0.35, MIST],
  [PEARL, MIST, PLUM, 0.1, 0.15, 0.45, 0.3, PEARL], [HOT, PLUM, PLUM, 0.1, 0.68, 0.25, 0.3, MIST], [LILAC, PEARL, ROSE, -0.2, 0.15, 1, 0.22, PLUM], [PEARL, MIST, PLUM, 0.3, 0.2, 0.6, 0.35, PEARL],
  [ROSE, ROSE, ROSE, 0, 0.3, 0.95, 0.35, PEARL], [PEARL, MIST, PLUM, 0.1, 0.1, 0.45, 0.25, ROSE], [CYAN, CYAN, SMOKE, 0, 0.1, 0.5, 0.3, CYAN], [CYAN, CYAN, COAL, 0, 0.1, 0.5, 0.3, CYAN],
];
const COOL = [
  [PEARL, PLUM, PLUM, 0.1, 0.25, 0.85, 0.3, ROSE], [MIST, MIST, PLUM, -0.1, 0.35, 0.35, 0.3, MIST], [PEARL, PLUM, PLUM, 0.4, 0.15, 0.2, 0.3, ROSE],
  [MIST, PLUM, HOT, -0.3, 0.3, 0.75, 0.4, MIST], [ROSE, PEARL, MIST, 0, 0.4, 0.8, 0.25, PEARL], [CYAN, SMOKE, COAL, 0, 0.05, 0.5, 0.3, CYAN],
];
const hueTurn = ([r, g, b], turn) => {
  if (!turn) return [r, g, b];
  const c = Math.cos(turn), s = Math.sin(turn), m = (1 - c) / 3, q = Math.sqrt(1 / 3) * s;
  return [r * (c + m) + g * (m - q) + b * (m + q), r * (m + q) + g * (c + m) + b * (m - q), r * (m - q) + g * (m + q) + b * (c + m)].map((v) => clamp(v, 0, 255));
};
const css = (c, a = 1) => `rgba(${c.map(Math.round)},${a})`;
const mixed = (a, b, f) => a.map((v, i) => v + (b[i] - v) * f);
export function createLeak() {
  const c = document.createElement('canvas'); c.width = 96; c.height = 54;
  const g = c.getContext('2d');
  return (t, warmTurn, coolTurn) => {
    const table = t >= 30 ? COOL : WARM, at = clamp((t >= 30 ? t - 30.8 : t) / 2, 0, table.length - 1.001), n = Math.floor(at), f = at - n, p = table[n], q = table[n + 1];
    const tint = (k) => mixed(hueTurn(p[k], p[k] === CYAN ? coolTurn : warmTurn), hueTurn(q[k], q[k] === CYAN ? coolTurn : warmTurn), f);
    const num = (k) => p[k] + (q[k] - p[k]) * f, a = num(3), x = num(4) * 96, y = num(5) * 54, r = num(6) * 96;
    g.globalCompositeOperation = 'source-over';
    const lin = g.createLinearGradient(48 - 48 * Math.cos(a), 27 - 48 * Math.sin(a), 48 + 48 * Math.cos(a), 27 + 48 * Math.sin(a));
    lin.addColorStop(0.1, css(tint(0))); lin.addColorStop(0.5, css(tint(1))); lin.addColorStop(0.9, css(tint(2)));
    g.fillStyle = lin; g.fillRect(0, 0, 96, 54);
    const rad = g.createRadialGradient(x, y, 0, x, y, r), glow = tint(7);
    rad.addColorStop(0, css(glow)); rad.addColorStop(0.45, css(glow, 0.7)); rad.addColorStop(1, css(glow, 0));
    g.fillStyle = rad; g.fillRect(0, 0, 96, 54);
    g.lineWidth = 2;
    for (let i = 0; i < 4; i++) { g.strokeStyle = `rgba(0,0,0,${0.5 - i * 0.13})`; g.strokeRect(i * 1.6, i * 1.6, 96 - i * 3.2, 54 - i * 3.2); }
    return c;
  };
}
