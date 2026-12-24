// After Effects expressions, worked out safely. An expression is text from a file somebody else made, so it is
// never handed to the browser: expr/lang.js reads it and runs it step by step, expr/values.js decides what it
// may touch, and this file gives it the After Effects object model.
//
//   const ex = createExpressions(scene, host);
//   ex.value(prop, t, comp, layer, letter?)  -> the value of any property of the scene at comp time t
//   ex.parent(comp, layer, t)                -> 4x4 matrix (column order) from the layer to its composition's world
//   ex.issues                                -> [{ level, code, message, comp, layer, property, detail }], one per failing expression
//   ex.clear()                               -> call after changing the scene, for example when a field is edited
//
// value() takes a property exactly as it sits in the scene (a constant, { k }, { k, expr }, { expr, v }, or a
// split position { x, y, z }) and answers in scene units: numbers, [x, y] or [x, y, z], "#rrggbb" or "#rrggbbaa",
// a TextStyle, or a path. Properties without an expression are simply evaluated, so a renderer can send every
// property through it. When an expression fails, or two expressions read each other, the value underneath
// (keyframes, or the stored value) is used. Results are kept for the frame, and for good when nothing in them
// depends on time.
//
// comp is a composition object or its id, layer a layer object of that composition.
// letter = { textIndex, textTotal, selectorValue } for the amount of an expression selector.
//
// host, all optional except sourceRect:
//   sourceRect(comp, layer, t, extents) -> { left, top, width, height } in layer pixels, for text and shape layers.
//                                          It may call ex.value().
//   keyed(keys, t) -> value              the renderer's own keyframe evaluator, when it has one
//   data(asset) -> string | undefined    text of a .json, .csv or .txt footage item
//   now() -> ms                          the clock for new Date(); fixed when the scene was opened by default
//
// Inside expressions colours are [r, g, b, a] from 0 to 1, text line ends are "\r", and every other number is the
// file's own unit, as After Effects shows it to an expression.
import { Budget, MAX_STEPS, compileSource, execute } from './expr/lang.js';
import {
  ExprError, Host, LimitError, Native, Obj, STANDARD, UNSET, arith, add, callMember, fromJson, getMember, hasMember, toNum, toStr, unwrap,
} from './expr/values.js';
import * as space from './expr/space.js';

const { isArray } = Array;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const camel = (s) => String(s).replace(/[^\p{L}\p{N}]+(.)?/gu, (_, c) => (c ?? '').toUpperCase()).replace(/^./, (c) => c.toLowerCase());

// ---------------------------------------------------------------- keyframes

function bezierAt(x, x1, y1, x2, y2) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  let lo = 0, hi = 1, s = x;
  for (let i = 0; i < 48; i++) {
    const v = 3 * (1 - s) ** 2 * s * x1 + 3 * (1 - s) * s * s * x2 + s ** 3;
    if (Math.abs(v - x) < 1e-10) break;
    if (v < x) lo = s; else hi = s;
    s = (lo + hi) / 2;
  }
  return 3 * (1 - s) ** 2 * s * y1 + 3 * (1 - s) * s * s * y2 + s ** 3;
}
const isPath = (v) => v !== null && typeof v === 'object' && isArray(v.v);
const plus = (a, b) => a.map((x, i) => x + (b?.[i] ?? 0));

// Points and lengths along the curved path between two position keys.
const curves = new WeakMap();
function curve(a, b) {
  let c = curves.get(a);
  if (!c) {
    const p1 = plus(a.v, a.so), p2 = plus(b.v, a.si), n = 64, pts = [], len = [0];
    for (let i = 0; i <= n; i++) {
      const s = i / n, r = 1 - s;
      pts.push(a.v.map((p, d) => r ** 3 * p + 3 * r * r * s * p1[d] + 3 * r * s * s * p2[d] + s ** 3 * b.v[d]));
      if (i) len.push(len[i - 1] + Math.hypot(...pts[i].map((p, d) => p - pts[i - 1][d])));
    }
    curves.set(a, c = { pts, len, total: len[n] });
  }
  return c;
}
function along(c, dist) {
  if (dist <= 0) return plus(c.pts[0], c.pts[1].map((p, d) => ((p - c.pts[0][d]) * dist) / (c.len[1] || 1)));
  let i = 1;
  while (i < c.len.length - 1 && c.len[i] < dist) i++;
  const f = (dist - c.len[i - 1]) / (c.len[i] - c.len[i - 1] || 1);
  return c.pts[i - 1].map((p, d) => p + (c.pts[i][d] - p) * f);
}
const mixPath = (a, b, f) => {
  if (a.v.length !== b.v.length) return f < 1 ? a : b;
  const mix = (p, q) => (p || q ? a.v.map((_, i) => [0, 1].map((d) => { const x = p?.[i]?.[d] ?? 0; return x + ((q?.[i]?.[d] ?? 0) - x) * f; })) : undefined);
  return { v: mix(a.v, b.v), i: mix(a.i, b.i), o: mix(a.o, b.o), closed: a.closed };
};
// keys: [{ t, v, o, i, linear, hold, so, si }], values already converted to numbers, lists of numbers or paths.
function keyframes(keys, t) {
  const last = keys[keys.length - 1];
  if (t <= keys[0].t) return keys[0].v;
  if (t >= last.t) return last.v;
  let lo = 0, hi = keys.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (keys[m].t <= t) lo = m; else hi = m; }
  const a = keys[lo], b = keys[hi];
  if (a.hold || typeof a.v !== typeof b.v || typeof a.v === 'string' || typeof a.v === 'boolean') return a.v;
  const span = b.t - a.t, x = (t - a.t) / span, linear = a.linear && b.linear;
  const pick = (e, d) => (isArray(e?.[0]) ? e[d] ?? e[0] : e) ?? [100 / 3, 0];
  const mix = (p, q, d, dist) => {
    if (linear) return p + (q - p) * x;
    const [oi, os] = pick(a.o, d), [ii, is] = pick(b.i, d), x1 = clamp(oi / 100, 0, 1), x2 = clamp(1 - ii / 100, 0, 1), rise = (os * oi * span) / 100, fall = (is * ii * span) / 100;
    if (dist !== undefined) return dist < 1e-9 ? 0 : bezierAt(x, x1, rise / dist, x2, 1 - fall / dist);
    const s = bezierAt(x, x1, 0, x2, 1), r = q - p;
    return Math.abs(r) < 1e-12 && !rise && !fall ? p : p + unitless(x, x1, rise, x2, r - fall, r, s);
  };
  if (isPath(a.v)) return mixPath(a.v, b.v, linear ? x : bezierAt(x, clamp(pick(a.o, 0)[0] / 100, 0, 1), 0, clamp(1 - pick(b.i, 0)[0] / 100, 0, 1), 1));
  if (!isArray(a.v)) return typeof a.v === 'number' ? mix(a.v, b.v, 0) : a.v;
  if (a.so || a.si) { const c = curve(a, b); return along(c, (linear ? x : mix(0, 0, 0, c.total)) * c.total); }
  if (isArray(a.o?.[0]) || isArray(b.i?.[0])) return a.v.map((p, d) => mix(p, b.v[d] ?? p, d));
  const dist = Math.hypot(...a.v.map((p, d) => (b.v[d] ?? p) - p)), f = linear ? x : mix(0, 0, 0, dist);
  return a.v.map((p, d) => p + ((b.v[d] ?? p) - p) * f);
}
function unitless(x, x1, y1, x2, y2, y3) {
  let lo = 0, hi = 1, s = x;
  for (let i = 0; i < 48; i++) {
    const v = 3 * (1 - s) ** 2 * s * x1 + 3 * (1 - s) * s * s * x2 + s ** 3;
    if (Math.abs(v - x) < 1e-10) break;
    if (v < x) lo = s; else hi = s;
    s = (lo + hi) / 2;
  }
  return 3 * (1 - s) ** 2 * s * y1 + 3 * (1 - s) * s * s * y2 + s ** 3 * y3;
}

// ---------------------------------------------------------------- units

const hexToList = (h) => {
  let s = h.replace('#', '');
  if (s.length === 3 || s.length === 4) s = [...s].map((c) => c + c).join('');
  const n = [0, 2, 4, 6].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);
  return [n[0] || 0, n[1] || 0, n[2] || 0, Number.isNaN(n[3]) ? 1 : n[3]];
};
const listToHex = (c) => { const h = c.slice(0, 4).map((x) => Math.round(clamp(x, 0, 1) * 255).toString(16).padStart(2, '0')); return `#${h.slice(0, 3).join('')}${h[3] === undefined || h[3] === 'ff' ? '' : h[3]}`; };
const copy = (v) => (isArray(v) ? v.slice() : v);

// ---------------------------------------------------------------- the properties of a layer, as a tree

const TRANSFORM = [
  ['anchor', 'Anchor Point', 'ADBE Anchor Point', 0], ['position', 'Position', 'ADBE Position', 0], ['scale', 'Scale', 'ADBE Scale', 100], ['orientation', 'Orientation', 'ADBE Orientation', [0, 0, 0]],
  ['rotationX', 'X Rotation', 'ADBE Rotate X', 0], ['rotationY', 'Y Rotation', 'ADBE Rotate Y', 0], ['rotation', 'Rotation', 'ADBE Rotate Z', 0], ['opacity', 'Opacity', 'ADBE Opacity', 100],
];
const GROUP_TRANSFORM = [
  ['anchor', 'Anchor Point', 'ADBE Vector Anchor', [0, 0]], ['position', 'Position', 'ADBE Vector Position', [0, 0]], ['scale', 'Scale', 'ADBE Vector Scale', [100, 100]], ['skew', 'Skew', 'ADBE Vector Skew', 0],
  ['skewAxis', 'Skew Axis', 'ADBE Vector Skew Axis', 0], ['rotation', 'Rotation', 'ADBE Vector Rotation', 0], ['opacity', 'Opacity', 'ADBE Vector Group Opacity', 100],
];
const COPIES = [
  ['anchor', 'Anchor Point', 'ADBE Vector Repeater Anchor', [0, 0]], ['position', 'Position', 'ADBE Vector Repeater Position', [100, 0]], ['scale', 'Scale', 'ADBE Vector Repeater Scale', [100, 100]], ['rotation', 'Rotation', 'ADBE Vector Repeater Rotation', 0],
  ['startOpacity', 'Start Opacity', 'ADBE Vector Repeater Opacity 1', 100], ['endOpacity', 'End Opacity', 'ADBE Vector Repeater Opacity 2', 100],
];
const V = 'ADBE Vector';
// type: [display name, match name, [scene key, display name, match name, default, type]...]
const SHAPES = {
  group: ['Group', `${V} Group`],
  path: ['Path', `${V} Shape - Group`, ['path', 'Path', `${V} Shape`, null, 'path']],
  rect: ['Rectangle Path', `${V} Shape - Rect`, ['size', 'Size', `${V} Rect Size`, [100, 100]], ['position', 'Position', `${V} Rect Position`, [0, 0]], ['roundness', 'Roundness', `${V} Rect Roundness`, 0]],
  ellipse: ['Ellipse Path', `${V} Shape - Ellipse`, ['size', 'Size', `${V} Ellipse Size`, [100, 100]], ['position', 'Position', `${V} Ellipse Position`, [0, 0]]],
  star: ['Polystar Path', `${V} Shape - Star`, ['points', 'Points', `${V} Star Points`, 5], ['position', 'Position', `${V} Star Position`, [0, 0]], ['rotation', 'Rotation', `${V} Star Rotation`, 0], ['innerRadius', 'Inner Radius', `${V} Star Inner Radius`, 50],
    ['outerRadius', 'Outer Radius', `${V} Star Outer Radius`, 100], ['innerRoundness', 'Inner Roundness', `${V} Star Inner Roundess`, 0], ['outerRoundness', 'Outer Roundness', `${V} Star Outer Roundess`, 0]],
  fill: ['Fill', `${V} Graphic - Fill`, ['color', 'Color', `${V} Fill Color`, '#ff0000', 'color'], ['opacity', 'Opacity', `${V} Fill Opacity`, 100]],
  stroke: ['Stroke', `${V} Graphic - Stroke`, ['color', 'Color', `${V} Stroke Color`, '#ffffff', 'color'], ['opacity', 'Opacity', `${V} Stroke Opacity`, 100], ['width', 'Stroke Width', `${V} Stroke Width`, 2], ['miter', 'Miter Limit', `${V} Stroke Miter Limit`, 4]],
  gradientFill: ['Gradient Fill', `${V} Graphic - G-Fill`, ['from', 'Start Point', `${V} Grad Start Pt`, [0, 0]], ['to', 'End Point', `${V} Grad End Pt`, [100, 0]], ['highlightLength', 'Highlight Length', `${V} Grad HiLite Length`, 0], ['highlightAngle', 'Highlight Angle', `${V} Grad HiLite Angle`, 0], ['opacity', 'Opacity', `${V} Fill Opacity`, 100]],
  gradientStroke: ['Gradient Stroke', `${V} Graphic - G-Stroke`, ['from', 'Start Point', `${V} Grad Start Pt`, [0, 0]], ['to', 'End Point', `${V} Grad End Pt`, [100, 0]], ['opacity', 'Opacity', `${V} Stroke Opacity`, 100], ['width', 'Stroke Width', `${V} Stroke Width`, 2]],
  trim: ['Trim Paths', `${V} Filter - Trim`, ['start', 'Start', `${V} Trim Start`, 0], ['end', 'End', `${V} Trim End`, 100], ['offset', 'Offset', `${V} Trim Offset`, 0]],
  merge: ['Merge Paths', `${V} Filter - Merge`],
  repeater: ['Repeater', `${V} Filter - Repeater`, ['copies', 'Copies', `${V} Repeater Copies`, 3], ['offset', 'Offset', `${V} Repeater Offset`, 0]],
  round: ['Round Corners', `${V} Filter - RC`, ['radius', 'Radius', `${V} RoundCorner Radius`, 10]],
  offset: ['Offset Paths', `${V} Filter - Offset`, ['amount', 'Amount', `${V} Offset Amount`, 10], ['miter', 'Miter Limit', `${V} Offset Miter Limit`, 4]],
  zigzag: ['Zig Zag', `${V} Filter - Zigzag`, ['size', 'Size', `${V} Zigzag Size`, 10], ['ridges', 'Ridges per segment', `${V} Zigzag Detail`, 5]],
  pucker: ['Pucker & Bloat', `${V} Filter - PB`, ['amount', 'Amount', `${V} PuckerBloat Amount`, 0]],
  twist: ['Twist', `${V} Filter - Twist`, ['angle', 'Angle', `${V} Twist Angle`, 0], ['center', 'Center', `${V} Twist Center`, [0, 0]]],
  wiggle: ['Wiggle Paths', `${V} Filter - Roughen`],
};
const MASK = [['path', 'Mask Path', 'ADBE Mask Shape', null, 'path'], ['feather', 'Mask Feather', 'ADBE Mask Feather', [0, 0]], ['opacity', 'Mask Opacity', 'ADBE Mask Opacity', 100], ['expansion', 'Mask Expansion', 'ADBE Mask Offset', 0]];
const SELECTOR = [['start', 'Start', 'ADBE Text Percent Start', 0], ['end', 'End', 'ADBE Text Percent End', 100], ['offset', 'Offset', 'ADBE Text Percent Offset', 0], ['amount', 'Amount', 'ADBE Text Selector Max Amount', 100, 'amount']];
const ANIMATED = { anchor: 'Anchor Point', position: 'Position', scale: 'Scale', skew: 'Skew', skewAxis: 'Skew Axis', rotation: 'Rotation', rotationX: 'X Rotation', rotationY: 'Y Rotation', opacity: 'Opacity', fill: 'Fill Color', stroke: 'Stroke Color', strokeWidth: 'Stroke Width', tracking: 'Tracking Amount', blur: 'Blur', lineSpacing: 'Line Spacing', charOffset: 'Character Offset' };
const ANIMATED_MATCH = { anchor: 'ADBE Text Anchor Point 3D', position: 'ADBE Text Position 3D', scale: 'ADBE Text Scale 3D', skew: 'ADBE Text Skew', rotation: 'ADBE Text Rotation', opacity: 'ADBE Text Opacity', fill: 'ADBE Text Fill Color', stroke: 'ADBE Text Stroke Color', strokeWidth: 'ADBE Text Stroke Width', tracking: 'ADBE Text Tracking Amount', blur: 'ADBE Text Blur' };

// Projects made in another language call a control's value by that language's word.
const WORDS = {
  color: 'color farbe couleur colore cor цвет カラー 颜色 顏色 색상 kolor kleur renk',
  number: 'slider schieberegler curseur deslizador cursore controle\u00a0deslizante ползунок スライダー 滑块 滑桿 슬라이더 suwak kaydırıcı schuifregelaar',
  angle: 'angle winkel ángulo angolo ângulo угол 角度 각도 kąt hoek açı', bool: 'checkbox kontrollkästchen case casilla casella caixa\u00a0de\u00a0seleção флажок チェックボックス 复选框 核取方塊 확인란',
  point: 'point punkt punto ponto точка ポイント 点 點 포인트', layer: 'layer ebene calque capa livello camada слой レイヤー 图层 圖層 레이어', choice: 'menu menü menú меню メニュー 菜单 選單 메뉴',
};
const WORD_TYPE = new Map(Object.entries(WORDS).flatMap(([type, list]) => list.split(' ').map((w) => [w.replace(/\u00a0/g, ' '), type])));

const inferType = (p) => { const v = p !== null && typeof p === 'object' && !isArray(p) ? p.v ?? p.k?.[0]?.v : p; return typeof v === 'string' && /^#[0-9a-f]{6,8}$/i.test(v) ? 'color' : isPath(v) || isPath(p) ? 'path' : v !== null && typeof v === 'object' && typeof v.text === 'string' ? 'text' : 'number'; };

class Node {
  constructor(parent, name, match, prop, more) {
    this.parent = parent; this.name = name; this.match = match; this.prop = prop; this.layer = parent?.layer ?? null; this.key = camel(name); this.type = 'number'; this.dims = 0; this.def = 0; this.children = null;
    this.at = NaN; this.kept = undefined; this.keptMoves = false; this.fixed = false; this.dead = false; this.told = false; this.program = null; this.keys = null; this.host = null; this.split = null;
    Object.assign(this, more);
    parent?.children?.push(this);
  }
  group(name, match, more) { return new Node(this, name, match, undefined, { children: [], type: 'group', ...more }); }
}

class LayerTree {
  constructor(comp, layer, index) {
    this.comp = comp; this.layer = layer; this.index = index; this.threeD = Boolean(layer.threeD) || layer.type === 'camera' || layer.type === 'light'; this.host = null; this.byProp = null; this.seed = hash(textHash(comp.id), Number(layer.id) || index);
  }
  get root() { if (!this.tree) this.build(); return this.tree; }
  build() {
    const { layer } = this, root = this.tree = new Node(null, layer.name ?? '', 'layer', undefined, { children: [], type: 'group' });
    root.layer = this;
    if (layer.remap !== undefined) new Node(root, 'Time Remap', 'ADBE Time Remapping', layer.remap, {});
    if (layer.text) this.text(root.group('Text', 'ADBE Text Properties'), layer.text);
    if (layer.shapes) this.shapes(this.contents = root.group('Contents', 'ADBE Root Vectors Group'), layer.shapes);
    this.masks = root.group('Masks', 'ADBE Mask Parade');
    for (const [i, m] of (layer.masks ?? []).entries()) {
      const g = this.masks.group(m.name ?? `Mask ${i + 1}`, 'ADBE Mask Atom');
      for (const [k, name, match, def, type] of MASK) new Node(g, name, match, m[k], { def, type: type ?? 'number' });
    }
    this.effects = root.group('Effects', 'ADBE Effect Parade');
    for (const e of layer.effects ?? []) {
      const g = this.effects.group(e.name ?? e.match, e.match, { effect: e });
      for (const m of Object.keys(e.params ?? {})) { const p = e.params[m]; if (p && !m.endsWith('-0000')) new Node(g, p.name ?? '', m, p.value, { type: p.type ?? 'number', def: p.type === 'color' ? [0, 0, 0, 1] : 0 }); }
    }
    this.transform = root.group('Transform', 'ADBE Transform Group');
    this.place(this.transform, layer.transform ?? {}, TRANSFORM, this.threeD ? 3 : 2);
    for (const s of layer.styles ?? []) { const g = root.group(s.name ?? s.type, s.type); for (const k of Object.keys(s.params ?? {})) this.loose(g, k, s.params[k]); }
    if (layer.audioLevels !== undefined) new Node(root.group('Audio', 'ADBE Audio Group'), 'Audio Levels', 'ADBE Audio Levels', layer.audioLevels, { dims: 2, def: [0, 0] });
    for (const kind of ['camera', 'light']) if (layer[kind]) { const g = root.group(`${kind === 'camera' ? 'Camera' : 'Light'} Options`, `ADBE ${kind === 'camera' ? 'Camera' : 'Light'} Options Group`); for (const k of Object.keys(layer[kind])) this.loose(g, k, layer[kind][k]); }
    this.byProp = new Map();
    const index = (n) => { if (n.children) n.children.forEach(index); else if (n.prop !== null && typeof n.prop === 'object') this.byProp.set(n.prop, n); };
    index(root);
  }
  loose(g, k, p) { return new Node(g, p?.name && 'value' in p ? p.name : k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()), k, p?.name && 'value' in p ? p.value : p, { type: p?.type ?? inferType(p) }); }
  place(g, t, table, dims) {
    const list = (v) => (isArray(v) ? v : dims === 3 ? [v, v, v] : [v, v]);
    for (const [k, name, match, def] of table) {
      const many = ['anchor', 'position', 'scale'].includes(k), prop = k === 'rotation' ? t.rotation ?? t.rotationZ : t[k];
      if ((k === 'orientation' || k === 'rotationX' || k === 'rotationY') && prop === undefined && dims === 2) continue;
      const n = new Node(g, name, match, prop, many ? { dims, def: list(def) } : { def, dims: k === 'orientation' ? 3 : 0 });
      if (k === 'rotation' && dims === 3) n.key = 'zRotation';
      if (k !== 'position' || match !== 'ADBE Position') continue;
      const parts = prop && typeof prop === 'object' && !isArray(prop) && 'x' in prop ? prop : null;
      const each = ['x', 'y', ...(dims === 3 ? ['z'] : [])].map((c, i) => new Node(g, `${c.toUpperCase()} Position`, `ADBE Position_${i}`, parts?.[c] ?? 0, parts ? {} : { of: n, axis: i }));
      if (parts) n.split = each;
    }
  }
  shapes(g, items, depth = 0) {
    const count = {};
    for (const s of items ?? []) {
      const [label, match, ...props] = SHAPES[s.type] ?? [s.type ?? 'Item', s.type ?? ''], n = count[label] = (count[label] ?? 0) + 1;
      const item = g.group(s.name ?? `${label} ${n}`, s.match ?? match, { nth: `${label} ${n}`.toLowerCase() }), used = new Set(['type', 'name', 'items', 'transform', 'match', 'enabled', 'nth']);
      if (s.type === 'group') { const c = item.group('Contents', `${V}s Group`, { contents: true }); if (depth < 60) this.shapes(c, s.items, depth + 1); }
      for (const [k, name, m, def, type] of props) { used.add(k); new Node(item, name, m, s[k], { def, type: type ?? 'number', dims: isArray(def) ? 2 : 0 }); }
      if (s.dashes) { used.add('dashes'); const d = item.group('Dashes', `${V} Stroke Dashes`), list = isArray(s.dashes) ? s.dashes : Object.values(s.dashes); list.forEach((p, i) => new Node(d, p?.name ?? (i % 2 ? `Gap${i > 1 ? ` ${(i + 1) / 2}` : ''}` : `Dash${i ? ` ${i / 2 + 1}` : ''}`), `${V} Stroke ${i % 2 ? 'Gap' : 'Dash'} ${(i >> 1) + 1}`, p?.name && 'value' in p ? p.value : p, {})); }
      for (const k of Object.keys(s)) if (!used.has(k) && ['number', 'object'].includes(typeof s[k]) && !s[k]?.stops) this.loose(item, k, s[k]);
      if (s.type === 'group' || s.type === 'repeater') this.place(item.group(s.type === 'group' ? 'Transform' : `Transform: ${s.name ?? `Repeater ${n}`}`, `${V} ${s.type === 'group' ? '' : 'Repeater '}Transform${s.type === 'group' ? ' Group' : ''}`, { key: 'transform' }), s.transform ?? {}, s.type === 'group' ? GROUP_TRANSFORM : COPIES, 2);
    }
  }
  text(g, text) {
    new Node(g, 'Source Text', 'ADBE Text Document', text.doc, { type: 'text', def: { text: '' } });
    const list = g.group('Animators', 'ADBE Text Animators');
    for (const [i, a] of (text.animators ?? []).entries()) {
      const item = list.group(a.name ?? `Animator ${i + 1}`, 'ADBE Text Animator'), selectors = item.group('Selectors', 'ADBE Text Selectors'), props = item.group('Properties', 'ADBE Text Animator Properties'), count = {};
      for (const s of a.selectors ?? []) {
        const label = s.type === 'amount' ? 'Expression Selector' : s.type === 'wiggly' ? 'Wiggly Selector' : 'Range Selector', n = count[label] = (count[label] ?? 0) + 1;
        const one = selectors.group(s.name ?? `${label} ${n}`, s.type === 'amount' ? 'ADBE Text Expressible Selector' : s.type === 'wiggly' ? 'ADBE Text Wiggly Selector' : 'ADBE Text Selector', { nth: `${label} ${n}`.toLowerCase() }), used = new Set(['type', 'by', 'shape', 'name', 'mode', 'units', 'match']);
        for (const [k, name, match, def, type] of SELECTOR) if (s[k] !== undefined) { used.add(k); new Node(one, name, s.type === 'amount' ? 'ADBE Text Expressible Amount' : match, s[k], { def, type: s.type === 'amount' ? type : 'number' }); }
        for (const k of Object.keys(s)) if (!used.has(k) && ['number', 'object'].includes(typeof s[k])) this.loose(one, k, s[k]);
      }
      for (const k of Object.keys(a.props ?? {})) new Node(props, ANIMATED[k] ?? k, ANIMATED_MATCH[k] ?? k, a.props[k], { type: k === 'fill' || k === 'stroke' ? 'color' : inferType(a.props[k]) });
    }
    for (const [k, name, match] of [['path', 'Path Options', 'ADBE Text Path Options'], ['more', 'More Options', 'ADBE Text More Options']]) { const p = text[k]; if (p && typeof p === 'object') { const o = g.group(name, match); for (const x of Object.keys(p)) if (['number', 'object'].includes(typeof p[x])) this.loose(o, x, p[x]); } }
  }
}

// ---------------------------------------------------------------- steady randomness

function hash(...parts) { let h = 0x811c9dc5; for (const p of parts) { h = Math.imul(h ^ (p | 0), 0x01000193); h ^= h >>> 15; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; } return h >>> 0; }
const textHash = (s) => { let h = 5381; for (let i = 0; i < Math.min(s.length, 500); i++) h = Math.imul(h, 33) ^ s.charCodeAt(i); return h; };
const unit = (...parts) => hash(...parts, 0x9e3779b9) / 4294967296;
const ease5 = (x) => x * x * x * (x * (x * 6 - 15) + 10);
const wave = (seed, x) => { const i = Math.floor(x), f = ease5(x - i), a = unit(seed, i, Math.floor(i / 4294967296)) * 2 - 1, b = unit(seed, i + 1, Math.floor((i + 1) / 4294967296)) * 2 - 1; return a + (b - a) * f; };
function noise(p) {
  const n = Math.max(1, Math.min(3, p.length)), i = [0, 1, 2].map((d) => (d < n ? Math.floor(p[d]) : 0)), f = [0, 1, 2].map((d) => (d < n ? p[d] - i[d] : 0));
  let total = 0;
  for (let c = 0; c < 1 << n; c++) {
    const o = [c & 1, (c >> 1) & 1, (c >> 2) & 1], h = hash(i[0] + o[0], i[1] + o[1], i[2] + o[2], 77), angle = (h / 4294967296) * Math.PI * 2, tilt = n > 2 ? ((h >>> 8) & 255) / 127.5 - 1 : 0, flat = Math.sqrt(1 - tilt * tilt);
    const g = n === 1 ? [(h & 1 ? 1 : -1) * (0.5 + ((h >>> 4) & 255) / 510), 0, 0] : [Math.cos(angle) * flat, Math.sin(angle) * flat, tilt];
    let w = 1, dot = 0;
    for (let d = 0; d < n; d++) { w *= o[d] ? ease5(f[d]) : 1 - ease5(f[d]); dot += g[d] * (f[d] - o[d]); }
    total += w * dot;
  }
  return clamp(total * (n === 1 ? 2 : 1.5), -1, 1);
}

// ---------------------------------------------------------------- functions every expression can call

const N = (v, run) => { const n = toNum(v, run); if (Number.isNaN(n)) throw new ExprError('A number was expected', 'TypeError'); return n; };
const L = (v, run) => { v = unwrap(v, run); return isArray(v) ? v.map((x) => toNum(x, run)) : [toNum(v, run)]; };
const zip = (a, b, f) => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => f(a[i] ?? 0, b[i] ?? 0));
const length = (v) => Math.hypot(...v);
const easing = {
  linear: (x) => x, ease: (x) => bezierAt(x, 0.33, 0, 0.667, 1), easeIn: (x) => bezierAt(x, 0.333, 0, 0.833, 0.833), easeOut: (x) => bezierAt(x, 0.167, 0.167, 0.667, 1),
};
const ramp = (curveOf) => (a, run) => {
  const t = N(a[0], run);
  let lo = 0, hi = 1, from = a[1], to = a[2];
  if (a.length >= 5) { lo = N(a[1], run); hi = N(a[2], run); [, , , from, to] = a; if (hi < lo) [lo, hi] = [hi, lo]; } else if (a.length < 3) throw new ExprError('linear and ease need 3 or 5 values', 'TypeError');
  from = unwrap(from, run); to = unwrap(to, run);
  if (t <= lo) return copy(from);
  if (t >= hi) return copy(to);
  const x = curveOf((t - lo) / (hi - lo));
  if (!isArray(from) && !isArray(to)) { const p = N(from, run); return p + (N(to, run) - p) * x; }
  return zip(L(from, run), L(to, run), (p, q) => p + (q - p) * x);
};
const between = (a, run, next) => {
  const lo = a.length > 1 ? unwrap(a[0], run) : 0, hi = a.length ? unwrap(a.length > 1 ? a[1] : a[0], run) : 1;
  if (!isArray(lo) && !isArray(hi)) { const p = N(lo, run); return p + (N(hi, run) - p) * next(); }
  return zip(isArray(lo) ? L(lo, run) : [], isArray(hi) ? L(hi, run) : [], (p, q) => p + (q - p) * next());
};
const hue = (p, q, t) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
const frameOf = (run) => run.env.node.layer.comp.fps || 25;
const clock = (t, base, run) => {
  const frames = Math.round(Math.abs(t) * base), f = Math.floor(frames % base), s = Math.floor(frames / base), two = (n) => String(n).padStart(2, '0');
  run.tick(1);
  return `${t < 0 ? '-' : ''}${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}:${two(f)}`;
};
const RADIANS = Math.PI / 180;
const CALLS = {
  linear: ramp(easing.linear), ease: ramp(easing.ease), easeIn: ramp(easing.easeIn), easeOut: ramp(easing.easeOut),
  add: (a, r) => add(unwrap(a[0], r), unwrap(a[1], r), r), sub: (a, r) => arith('-', a[0], a[1], r), mul: (a, r) => arith('*', a[0], a[1], r), div: (a, r) => arith('/', a[0], a[1], r), mod: (a, r) => arith('%', a[0], a[1], r),
  clamp: (a, r) => { const v = unwrap(a[0], r), lo = unwrap(a[1], r), hi = unwrap(a[2], r); if (!isArray(v)) return clamp(N(v, r), Math.min(N(lo, r), N(hi, r)), Math.max(N(lo, r), N(hi, r))); return L(v, r).map((x, i) => { const p = isArray(lo) ? lo[i] : lo, q = isArray(hi) ? hi[i] : hi; return clamp(x, Math.min(p, q), Math.max(p, q)); }); },
  dot: (a, r) => zip(L(a[0], r), L(a[1], r), (p, q) => p * q).reduce((s, x) => s + x, 0),
  cross: (a, r) => { const [x = 0, y = 0, z = 0] = L(a[0], r), [u = 0, v = 0, w = 0] = L(a[1], r); return [y * w - z * v, z * u - x * w, x * v - y * u]; },
  normalize: (a, r) => { const v = L(a[0], r), n = length(v); return v.map((x) => x / n); },
  length: (a, r) => (a.length > 1 ? length(zip(L(a[0], r), L(a[1], r), (p, q) => p - q)) : length(L(a[0], r))),
  lookAt: (a, r) => space.lookAt(L(a[0], r), L(a[1], r)),
  degreesToRadians: (a, r) => N(a[0], r) * RADIANS, radiansToDegrees: (a, r) => N(a[0], r) / RADIANS, degrees_to_radians: (a, r) => N(a[0], r) * RADIANS, radians_to_degrees: (a, r) => N(a[0], r) / RADIANS,
  rgbToHsl: (a, r) => {
    const [x = 0, y = 0, z = 0, w = 1] = L(a[0], r), hi = Math.max(x, y, z), lo = Math.min(x, y, z), d = hi - lo, l = (hi + lo) / 2;
    if (!d) return [0, 0, l, w];
    return [(hi === x ? (y - z) / d + (y < z ? 6 : 0) : hi === y ? (z - x) / d + 2 : (x - y) / d + 4) / 6, l > 0.5 ? d / (2 - hi - lo) : d / (hi + lo), l, w];
  },
  hslToRgb: (a, r) => { const [h = 0, s = 0, l = 0, w = 1] = L(a[0], r); if (!s) return [l, l, l, w]; const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q; return [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h + 2 / 3), w]; },
  hexToRgb: (a, r) => { const s = toStr(a[0], r).trim().replace(/^(0x|#)/i, ''); if (!/^([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(s)) throw new ExprError('That is not a hex colour', 'TypeError'); return hexToList(s); },
  random: (a, r) => between(a, r, () => r.random()),
  gaussRandom: (a, r) => between(a, r, () => 0.5 + Math.sqrt(-2 * Math.log(1 - r.random())) * Math.cos(2 * Math.PI * r.random()) * 0.304),
  seedRandom: (a, r) => { r.env.seed = { from: toNum(a[0], r), still: Boolean(unwrap(a[1], r)) }; r.env.draws = 0; },
  noise: (a, r) => noise(L(a[0], r).map((x) => (Number.isFinite(x) ? x : 0))),
  posterizeTime: (a, r) => { const fps = N(a[0], r); if (fps > 0) { r.env.t = Math.floor(r.env.time() * fps + 1e-6) / fps; } return 0; },
  timeToFrames: (a, r) => { const fps = a[1] === undefined ? frameOf(r) : N(a[1], r), x = (a[0] === undefined ? r.env.time() : N(a[0], r)) * fps; return a[2] !== undefined && unwrap(a[2], r) && x < 0 ? Math.ceil(x - 1e-6) : Math.floor(x + 1e-6); },
  framesToTime: (a, r) => N(a[0], r) / (a[1] === undefined ? frameOf(r) : N(a[1], r)),
  timeToTimecode: (a, r) => clock(a[0] === undefined ? r.env.time() : N(a[0], r), a[1] === undefined ? 30 : Math.max(1, N(a[1], r)), r),
  timeToNTSCTimecode: (a, r) => clock(a[0] === undefined ? r.env.time() : N(a[0], r), 30, r),
  timeToFeetAndFrames: (a, r) => { const f = Math.floor((a[0] === undefined ? r.env.time() : N(a[0], r)) * (a[1] === undefined ? frameOf(r) : N(a[1], r)) + 1e-6); return `${Math.floor(f / 16)}+${String(f % 16).padStart(2, '0')}`; },
  timeToCurrentFormat: (a, r) => clock(a[0] === undefined ? r.env.time() : N(a[0], r), Math.round(a[1] === undefined ? frameOf(r) : N(a[1], r)), r),
  comp: (a, r) => r.env.ctx.compNamed(toStr(a[0], r)),
  footage: (a, r) => r.env.ctx.footageNamed(toStr(a[0], r)),
  createPath: (a, r) => { const pts = (v) => { v = unwrap(v, r); return isArray(v) ? v.map((p) => { const [x = 0, y = 0] = L(p, r); return [x, y]; }) : []; }, v = a[0] === undefined ? [[0, 0], [100, 0], [100, 100], [0, 100]] : pts(a[0]), i = pts(a[1]), o = pts(a[2]); r.tick(v.length * 3); return new HPath({ v, i: i.length ? i : undefined, o: o.length ? o : undefined, closed: a[3] === undefined ? true : Boolean(unwrap(a[3], r)) }); },
};
const FUNCTIONS = new Map(Object.keys(CALLS).map((k) => [k, new Native(k, CALLS[k])]));
const method = (o, k, fn) => { let m = (o.methods ??= new Map()).get(k); if (!m) o.methods.set(k, m = new Native(k, fn)); return m; };

// ---------------------------------------------------------------- After Effects objects

class HPath extends Host {
  constructor(path) { super(); this.path = path; }
  value() { return UNSET; }
  get(k) { return pathMember(this, k, () => this.path); }
}
function pathMember(o, k, at) {
  const time = (a, i, run) => (a[i] === undefined ? undefined : N(a[i], run)), list = (l, p) => (l?.length ? l.map((x) => x.slice()) : p.v.map(() => [0, 0]));
  switch (k) {
    case 'points': return method(o, k, (a, run) => at(time(a, 0, run), run).v.map((x) => x.slice()));
    case 'inTangents': return method(o, k, (a, run) => { const p = at(time(a, 0, run), run); return list(p.i, p); });
    case 'outTangents': return method(o, k, (a, run) => { const p = at(time(a, 0, run), run); return list(p.o, p); });
    case 'isClosed': return method(o, k, (a, run) => Boolean(at(undefined, run).closed));
    case 'pointOnPath': case 'tangentOnPath': case 'normalOnPath': return method(o, k, (a, run) => {
      const p = at(time(a, 1, run), run), { pos, dir } = onPath(p, a[0] === undefined ? 0.5 : clamp(N(a[0], run), 0, 1), run), n = Math.hypot(...dir) || 1, d = dir.map((x) => x / n);
      return k === 'pointOnPath' ? pos : k === 'tangentOnPath' ? d : [d[1], -d[0]];
    });
    default: return undefined;
  }
}
function onPath(p, f, run) {
  const n = p.v.length, count = p.closed ? n : n - 1, pts = [];
  if (n < 2) return { pos: p.v[0]?.slice() ?? [0, 0], dir: [1, 0] };
  run.tick(count * 24);
  for (let s = 0; s < count; s++) {
    const a = p.v[s], b = p.v[(s + 1) % n], c = plus(a, p.o?.[s]), d = plus(b, p.i?.[(s + 1) % n]);
    for (let j = s ? 1 : 0; j <= 24; j++) { const t = j / 24, r = 1 - t; pts.push([0, 1].map((k) => r ** 3 * a[k] + 3 * r * r * t * c[k] + 3 * r * t * t * d[k] + t ** 3 * b[k])); }
  }
  const len = [0];
  for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const want = f * len[len.length - 1];
  let i = 1;
  while (i < len.length - 1 && len[i] < want) i++;
  const x = (want - len[i - 1]) / (len[i] - len[i - 1] || 1), a = pts[i - 1], b = pts[i];
  return { pos: [a[0] + (b[0] - a[0]) * x, a[1] + (b[1] - a[1]) * x], dir: [b[0] - a[0], b[1] - a[1]] };
}

const STYLE = { fontSize: 'size', font: 'font', fillColor: 'fill', strokeColor: 'stroke', strokeWidth: 'strokeWidth', tracking: 'tracking', leading: 'leading', baselineShift: 'baselineShift', horizontalScaling: 'scaleX', verticalScaling: 'scaleY', justification: 'justify', isAllCaps: 'caps', isFauxItalic: 'italic' };
const SETTER = new Map(Object.keys(STYLE).map((k) => [`set${k.replace(/^is/, '').replace(/^./, (c) => c.toUpperCase())}`, k]));
class HStyle extends Host {
  constructor(doc) { super(); this.doc = doc; }
  value() { return this.doc.text === undefined ? UNSET : this.doc.text.replace(/\n/g, '\r'); }
  get(k) {
    const { doc } = this;
    if (Object.hasOwn(STYLE, k)) {
      const v = doc[STYLE[k]];
      if (k === 'fillColor' || k === 'strokeColor') return v ? hexToList(v).slice(0, 3) : [0, 0, 0];
      if (k === 'horizontalScaling' || k === 'verticalScaling') return v ?? 100;
      if (k === 'leading') return v ?? (doc.size ?? 0) * 1.2;
      return k.startsWith('is') ? Boolean(v) : v ?? 0;
    }
    if (k === 'applyFill') return Boolean(doc.fill);
    if (k === 'applyStroke') return Boolean(doc.stroke);
    if (k === 'autoLeading') return doc.leading === null || doc.leading === undefined;
    if (k === 'setText') return method(this, k, (a, run) => new HStyle({ ...doc, text: toStr(a[0], run).replace(/\r\n?/g, '\n'), runs: undefined }));
    if (k === 'setApplyFill' || k === 'setApplyStroke') return method(this, k, (a, run) => { const f = k === 'setApplyFill' ? 'fill' : 'stroke'; return new HStyle({ ...doc, [f]: unwrap(a[0], run) ? doc[f] ?? '#000000' : undefined }); });
    if (SETTER.has(k)) return method(this, k, (a, run) => {
      const name = SETTER.get(k), field = STYLE[name];
      let v = unwrap(a[0], run);
      if (name === 'fillColor' || name === 'strokeColor') v = listToHex(L(v, run).slice(0, 3)); else if (name === 'font') v = toStr(v, run); else if (typeof doc[field] === 'boolean' || name.startsWith('is')) v = Boolean(v); else if (name !== 'justification') v = N(v, run);
      if (a[1] === undefined) return new HStyle({ ...doc, [field]: v });
      const from = Math.max(0, Math.trunc(N(a[1], run))), to = a[2] === undefined ? (doc.text ?? '').length : from + Math.trunc(N(a[2], run));
      if ((doc.runs?.length ?? 0) > 5000) throw new LimitError();
      return new HStyle({ ...doc, runs: [...(doc.runs ?? []), { from, to, [field]: v }] });
    });
    return undefined;
  }
}

class HKey extends Host {
  constructor(ctx, node, i) { super(); this.ctx = ctx; this.node = node; this.i = i; }
  value() { return copy(this.ctx.shown(this.node, this.node.keys[this.i].v)); }
  get(k) {
    if (k === 'time') return this.node.keys[this.i].t;
    if (k === 'index') return this.i + 1;
    if (k === 'value') return this.value();
    if (typeof k === 'number' || /^\d+$/.test(k)) return item(this.value(), +k);
    return undefined;
  }
}
// One number of a value. Reading past the end fails, as older projects rely on to count dimensions.
function item(v, k) {
  const list = isArray(v) ? v : typeof v === 'string' ? v : [v];
  if (k >= list.length) throw new ExprError('That value has fewer numbers', 'RangeError');
  return list[k];
}

class HMarkers extends Host {
  constructor(ctx, list) { super(); this.ctx = ctx; this.list = list; }
  one(i) { const m = this.list[i]; if (!m) throw new ExprError('There is no such marker', 'RangeError'); const text = m.label ?? m.comment ?? ''; return Obj.of({ time: m.t, index: i + 1, comment: String(text).replace(/\n/g, '\r'), duration: m.duration ?? 0, chapter: m.chapter ?? '', url: m.url ?? '', eventCuePointName: '', cuePointName: '', parameters: new Obj(), protectedRegion: Boolean(m.protected) }); }
  get(k) {
    if (k === 'numKeys') return this.list.length;
    if (k === 'key') return method(this, k, (a, run) => { const n = unwrap(a[0], run); return this.one(typeof n === 'string' ? this.list.findIndex((m) => (m.label ?? m.comment) === n) : Math.trunc(N(n, run)) - 1); });
    if (k === 'nearestKey') return method(this, k, (a, run) => this.one(nearest(this.list, a[0] === undefined ? run.env.time() : N(a[0], run))));
    return undefined;
  }
}
const nearest = (list, t) => { let best = 0; list.forEach((k, i) => { if (Math.abs(k.t - t) < Math.abs(list[best].t - t)) best = i; }); return best; };

class HProp extends Host {
  constructor(ctx, node) { super(); this.ctx = ctx; this.node = node; }
  same(o) { return o instanceof HProp && o.node === this.node; }
  value(run) { return this.at(run.env.t, run); }
  at(t, run) {
    run.tick(3);
    const { node } = this, v = this.ctx.final(node, t);
    if (node.type === 'text') return (v.text ?? '').replace(/\n/g, '\r');
    if (node.type === 'path') return v ? new HPath(v) : null;
    if (node.type === 'layer') return this.ctx.layerRef(node.layer.comp, v) ?? v;
    return copy(v);
  }
  // The value underneath the expression, for the property's own functions.
  under(t) { return this.ctx.shown(this.node, undefined, t); }
  speed(t) { const h = 5e-4, a = this.ctx.active.has(this.node) ? this.under(t - h) : this.ctx.final(this.node, t - h), b = this.ctx.active.has(this.node) ? this.under(t + h) : this.ctx.final(this.node, t + h); return isArray(a) ? a.map((x, i) => (b[i] - x) / (2 * h)) : typeof a === 'number' ? (b - a) / (2 * h) : 0; }
  get(k, run) {
    const { node, ctx } = this;
    if (typeof k === 'number' || /^\d+$/.test(k)) return item(this.value(run), +k);
    const time = (a, i, r) => (a[i] === undefined ? r.env.time() : N(a[i], r));
    switch (k) {
      case 'value': return node.type === 'layer' ? this : this.value(run);
      case 'valueAtTime': return method(this, k, (a, r) => { const t = time(a, 0, r); ctx.moves = true; return this.at(t, r); });
      case 'velocity': return this.speed(run.env.time());
      case 'velocityAtTime': return method(this, k, (a, r) => { r.tick(8); return this.speed(time(a, 0, r)); });
      case 'speed': { const v = this.speed(run.env.time()); return isArray(v) ? length(v) : Math.abs(v); }
      case 'speedAtTime': return method(this, k, (a, r) => { r.tick(8); const v = this.speed(time(a, 0, r)); return isArray(v) ? length(v) : Math.abs(v); });
      case 'numKeys': return ctx.keysOf(node).length;
      case 'key': return method(this, k, (a, r) => { const i = Math.trunc(N(a[0], r)) - 1; if (!ctx.keysOf(node)[i]) throw new ExprError('There is no such keyframe', 'RangeError'); return new HKey(ctx, node, i); });
      case 'nearestKey': return method(this, k, (a, r) => { const l = ctx.keysOf(node); if (!l.length) throw new ExprError('There are no keyframes', 'RangeError'); r.tick(l.length >> 3); return new HKey(ctx, node, nearest(l, time(a, 0, r))); });
      case 'wiggle': case 'temporalWiggle': return method(this, k, (a, r) => {
        const freq = N(a[0], r), amp = unwrap(a[1], r), octaves = clamp(a[2] === undefined ? 1 : Math.floor(N(a[2], r)), 1, 12), mult = a[3] === undefined ? 0.5 : N(a[3], r), t = time(a, 4, r), seed = hash(node.layer.seed, textHash(node.match), textHash(node.parent?.name ?? ''), r.env.seed ? Math.round(r.env.seed.from * 1000) : 0);
        ctx.moves = true;
        const swing = (d) => { let s = 0, w = 1; for (let o = 0; o < octaves; o++) { s += wave(hash(seed, d, o), t * freq * 2 ** o + 0.5) * w; w *= mult; } r.tick(octaves); return s; };
        if (k === 'temporalWiggle') return copy(this.under(t + swing(0) * N(amp, r)));
        const v = this.under(t);
        if (isArray(v)) return v.map((x, d) => x + swing(d) * (isArray(amp) ? N(amp[d] ?? 0, r) : N(amp, r)));
        return typeof v === 'number' ? v + swing(0) * N(isArray(amp) ? amp[0] : amp, r) : this.value(r);
      });
      case 'smooth': return method(this, k, (a, r) => {
        const width = a[0] === undefined ? 0.2 : N(a[0], r), n = clamp(a[1] === undefined ? 5 : Math.floor(N(a[1], r)), 1, 1000), t = time(a, 2, r);
        ctx.moves = true;
        let sum = null, total = 0;
        for (let i = 0; i < n; i++) { const x = n === 1 ? 0 : i / (n - 1) - 0.5, w = Math.exp(-x * x * 8), v = arith('*', this.under(t + x * width), w, r); r.tick(4); sum = sum === null ? v : add(sum, v, r); total += w; }
        return arith('/', sum, total, r);
      });
      case 'loopIn': case 'loopOut': case 'loopInDuration': case 'loopOutDuration': return method(this, k, (a, r) => this.loop(k.startsWith('loopIn'), k.endsWith('Duration'), a, r));
      case 'name': return node.name;
      case 'matchName': return node.match;
      case 'propertyIndex': return (node.parent?.children.indexOf(node) ?? 0) + 1;
      case 'propertyGroup': return method(this, k, (a, r) => up(ctx, node, a[0] === undefined ? 1 : N(a[0], r)));
      case 'active': case 'enabled': return true;
      default:
    }
    if (node.type === 'text') {
      if (k === 'style') return new HStyle({ ...ctx.final(node, run.env.t), text: undefined });
      if (k === 'getStyleAt') return method(this, k, (a, r) => { const d = ctx.final(node, time(a, 1, r)), i = Math.trunc(N(a[0] ?? 0, r)); return new HStyle(Object.assign({}, d, ...(d.runs ?? []).filter((x) => i >= x.from && i < x.to), { text: undefined, runs: undefined })); });
      if (k === 'createStyle') return method(this, k, () => new HStyle({}));
      if (/^set[A-Z]/.test(k)) return new HStyle(ctx.final(node, run.env.t)).get(k);
    }
    if (node.type === 'path') return pathMember(this, k, (t, r) => ctx.final(node, t ?? r.env.t) ?? { v: [] });
    if (node.type === 'layer') { const l = this.at(run.env.t, run); return l instanceof Host ? l.get(k, run) : undefined; }
    return undefined;
  }
  loop(isIn, byTime, a, run) {
    const { ctx, node } = this, keys = ctx.keysOf(node), t = run.env.time(), type = a[0] === undefined ? 'cycle' : toStr(a[0], run).toLowerCase(), num = a[1] === undefined ? 0 : N(a[1], run), n = keys.length;
    if (n < 2) return copy(this.under(t));
    let lo, hi;
    const edge = isIn ? keys[0].t : keys[n - 1].t;
    if (byTime) {
      const { layer } = node.layer, span = num > 0 ? num : isIn ? layer.out - edge : edge - layer.in;
      [lo, hi] = isIn ? [edge, edge + span] : [edge - span, edge];
    } else {
      const count = num > 0 ? Math.min(Math.floor(num), n - 1) : n - 1;
      [lo, hi] = isIn ? [edge, keys[count].t] : [keys[n - 1 - count].t, edge];
    }
    if (isIn ? t >= lo : t <= hi) return copy(this.under(t));
    if (type === 'continue') {
      const v = this.under(edge), h = 1e-3, near = this.under(isIn ? edge + h : edge - h);
      return isArray(v) ? v.map((x, i) => x + (((isIn ? near[i] - x : x - near[i]) / h) * (t - edge))) : typeof v === 'number' ? v + ((isIn ? near - v : v - near) / h) * (t - edge) : v;
    }
    const span = hi - lo;
    if (!(span > 1e-9)) return copy(this.under(t));
    const turns = Math.floor((t - lo) / span + 1e-9);
    let phase = Math.max(0, t - lo - turns * span);
    if (type === 'pingpong' && Math.abs(turns) % 2) phase = span - phase;
    const v = this.under(lo + phase);
    if (type !== 'offset') return copy(v);
    return add(v, arith('*', arith('-', this.under(hi), this.under(lo), run), turns, run), run);
  }
}
const up = (ctx, node, n) => { let g = node; for (let i = 0; i < n && g?.parent; i++) { g = g.parent; if (g.contents) g = g.parent; } return g.match === 'layer' ? ctx.hostOf(node.layer) : ctx.wrap(g); };

class HGroup extends Host {
  constructor(ctx, node) { super(); this.ctx = ctx; this.node = node; }
  same(o) { return o instanceof HGroup && o.node === this.node; }
  invoke(a, run) {
    const k = unwrap(a[0], run), hit = find(this.node, k);
    if (!hit) throw new ExprError(`There is no "${String(k).slice(0, 60)}" in "${this.node.name}"`, 'ReferenceError');
    return this.ctx.wrap(hit);
  }
  get(k) {
    const { node, ctx } = this;
    switch (k) {
      case 'name': return node.name;
      case 'matchName': return node.match;
      case 'numProperties': return node.children.length;
      case 'propertyIndex': return (node.parent?.children.indexOf(node) ?? 0) + 1;
      case 'propertyGroup': return method(this, k, (a, r) => up(ctx, node, a[0] === undefined ? 1 : N(a[0], r)));
      case 'active': case 'enabled': return node.effect ? node.effect.enabled !== false : true;
      case 'param': case 'property': return method(this, k, (a, r) => this.invoke(a, r));
      case 'content': { const c = node.children.find((x) => x.contents); if (c) return method(this, k, (a, r) => ctx.wrap(c).invoke(a, r)); break; }
      case 'animator': case 'selector': { const c = node.children.find((x) => x.match === (k === 'animator' ? 'ADBE Text Animators' : 'ADBE Text Selectors')); if (c) return method(this, k, (a, r) => ctx.wrap(c).invoke(a, r)); break; }
      default:
    }
    if (typeof k !== 'string') return undefined;
    const hit = node.children.find((c) => c.key === k) ?? (node.match === 'ADBE Text Animator' ? node.children.find((c) => c.match.endsWith('Properties'))?.children.find((c) => c.key === k) : null) ?? (k === 'rotation' ? node.children.find((c) => c.key === 'zRotation') : null);
    return hit ? ctx.wrap(hit) : undefined;
  }
}
// A child by number, name, match name or, when the project was made in another language, by its kind.
function find(node, k) {
  const list = node.children;
  if (typeof k === 'number') return list[Math.trunc(k) - 1];
  if (typeof k !== 'string') return undefined;
  const hit = list.find((c) => c.name === k) ?? list.find((c) => c.match === k);
  if (hit) return hit;
  const want = k.trim().toLowerCase(), loose = list.find((c) => c.name.trim().toLowerCase() === want) ?? list.find((c) => c.nth === want) ?? list.find((c) => c.key === camel(k));
  if (loose) return loose;
  if (node.effect) {
    const type = WORD_TYPE.get(want), params = list.filter((c) => c.type !== 'other' && c.type !== 'text');
    if (type) return params.find((c) => c.type === type);
    if (/^(ADBE (Slider|Color|Angle|Checkbox|Point|Point3D|Layer|Dropdown) Control|Pseudo\/)/.test(node.match) && params.length === 1) return params[0];
  }
  const inner = list.find((c) => c.contents);
  return inner ? find(inner, k) : undefined;
}

class HLayer extends Host {
  constructor(ctx, tree) { super(); this.ctx = ctx; this.tree = tree; }
  same(o) { return o instanceof HLayer && o.tree === this.tree; }
  invoke(a, run) {
    const k = unwrap(a[0], run), hit = find(this.tree.root, k);
    if (!hit) throw new ExprError(`There is no "${String(k).slice(0, 60)}" on layer "${this.tree.layer.name}"`, 'ReferenceError');
    return this.ctx.wrap(hit);
  }
  get(k, run) {
    const { ctx, tree } = this, { layer, comp } = tree;
    const child = (group, what) => method(this, k, (a, r) => { const n = unwrap(a[0], r), hit = group && find(group, n); if (!hit) throw new ExprError(`There is no ${what} "${String(n).slice(0, 60)}" on layer "${layer.name}"`, 'ReferenceError'); return ctx.wrap(hit); });
    const point = (fn) => method(this, k, (a, r) => { r.tick(20); const p = L(a[0], r), t = a[1] === undefined ? r.env.time() : N(a[1], r); return fn(p, t); });
    switch (k) {
      case 'effect': return child(tree.root && tree.effects, 'effect');
      case 'mask': return child(tree.root && tree.masks, 'mask');
      case 'content': return child(tree.root && tree.contents, 'shape');
      case 'transform': return ctx.wrap(tree.root && tree.transform);
      case 'anchorPoint': case 'position': case 'scale': case 'rotation': case 'opacity': case 'orientation': case 'rotationX': case 'rotationY': case 'rotationZ': case 'xPosition': case 'yPosition': case 'zPosition': case 'xRotation': case 'yRotation': case 'zRotation': case 'pointOfInterest': {
        const key = { rotationX: 'xRotation', rotationY: 'yRotation', rotationZ: 'rotation', zRotation: 'rotation', pointOfInterest: 'anchorPoint' }[k] ?? k;
        return ctx.wrap(tree.root && tree.transform).get(key);
      }
      case 'marker': return new HMarkers(ctx, layer.markers ?? []);
      case 'name': return layer.name ?? '';
      case 'index': return tree.index + 1;
      case 'inPoint': return layer.in ?? 0;
      case 'outPoint': return layer.out ?? comp.duration ?? 0;
      case 'startTime': return layer.start ?? 0;
      case 'width': return ctx.size(tree)[0];
      case 'height': return ctx.size(tree)[1];
      case 'parent': return ctx.parentOf(tree) ? ctx.hostOf(ctx.parentOf(tree)) : null;
      case 'hasParent': return Boolean(ctx.parentOf(tree));
      case 'hasVideo': return layer.type !== 'audio';
      case 'hasAudio': return layer.type === 'audio' || layer.audioLevels !== undefined;
      case 'enabled': return layer.enabled !== false;
      case 'audioActive': return layer.audio !== false && run.env.time() >= layer.in && run.env.time() < layer.out;
      case 'active': return layer.enabled !== false && run.env.time() >= layer.in && run.env.time() < layer.out;
      case 'threeDLayer': return tree.threeD;
      case 'source': return layer.comp !== undefined ? ctx.compHost(ctx.scene.comps[layer.comp]) : ctx.scene.assets?.[layer.asset] ? new HFootage(ctx, ctx.scene.assets[layer.asset]) : null;
      case 'sourceTime': return method(this, k, (a, r) => ((a[0] === undefined ? r.env.time() : N(a[0], r)) - (layer.start ?? 0)) / ((layer.stretch ?? 100) / 100 || 1));
      case 'sourceRectAtTime': return method(this, k, (a, r) => { r.tick(40); const t = a[0] === undefined ? r.env.time() : N(a[0], r); ctx.moves = true; return ctx.rect(tree, t, a[1] !== undefined && Boolean(unwrap(a[1], r))); });
      case 'layer': return method(this, k, (a, r) => { const n = tree.index + Math.trunc(N(a[1] ?? 0, r)); return ctx.layerAt(comp, n); });
      case 'toWorld': return point((p, t) => space.apply(ctx.world(tree, t), p));
      case 'fromWorld': return point((p, t) => space.apply(space.invert(ctx.world(tree, t)) ?? space.IDENTITY, p));
      case 'toWorldVec': return point((p, t) => { const m = ctx.world(tree, t); return zip(space.apply(m, p), space.apply(m, []), (x, y) => x - y); });
      case 'fromWorldVec': return point((p, t) => { const m = space.invert(ctx.world(tree, t)) ?? space.IDENTITY; return zip(space.apply(m, p), space.apply(m, []), (x, y) => x - y); });
      case 'toComp': return point((p, t) => flat(tree, space.apply(ctx.seen(tree, t), p)));
      case 'toCompVec': return point((p, t) => { const m = ctx.seen(tree, t); return flat(tree, zip(space.apply(m, p), space.apply(m, []), (x, y) => x - y)); });
      case 'fromComp': case 'fromCompToSurface': return point((p, t) => flat(tree, space.unproject(ctx.seen(tree, t), p[0], p[1] ?? 0) ?? [0, 0, 0]));
      case 'fromCompVec': return point((p, t) => { const m = ctx.seen(tree, t); return flat(tree, zip(space.unproject(m, p[0], p[1] ?? 0) ?? [0, 0, 0], space.unproject(m, 0, 0) ?? [0, 0, 0], (x, y) => x - y)); });
      case 'propertyGroup': return undefined;
      default:
    }
    if (typeof k !== 'string') return undefined;
    const { root } = tree, hit = root.children.find((c) => c.key === k) ?? root.children.find((c) => c.match === 'ADBE Audio Group')?.children.find((c) => c.key === k) ?? root.children.find((c) => /Options Group$/.test(c.match))?.children.find((c) => c.key === k);
    return hit ? ctx.wrap(hit) : undefined;
  }
}
const flat = (tree, p) => (tree.threeD ? p : p.slice(0, 2));

class HComp extends Host {
  constructor(ctx, comp) { super(); this.ctx = ctx; this.comp = comp; }
  same(o) { return o instanceof HComp && o.comp === this.comp; }
  get(k, run) {
    const { ctx, comp } = this;
    switch (k) {
      case 'layer': return method(this, k, (a, r) => {
        const n = unwrap(a[0], r);
        if (a[1] !== undefined && n instanceof HLayer) return ctx.layerAt(comp, n.tree.index + Math.trunc(N(a[1], r)));
        if (n instanceof HLayer) return n;
        if (typeof n === 'number') return ctx.layerAt(comp, Math.trunc(n) - 1);
        return ctx.layerNamed(comp, toStr(n, r));
      });
      case 'name': return comp.name;
      case 'width': return comp.width;
      case 'height': return comp.height;
      case 'duration': return comp.duration;
      case 'frameDuration': return 1 / (comp.fps || 25);
      case 'frameRate': return comp.fps;
      case 'numLayers': return comp.layers.length;
      case 'pixelAspect': return comp.par ?? 1;
      case 'displayStartTime': return comp.displayStart ?? 0;
      case 'bgColor': return hexToList(comp.background ?? '#000000');
      case 'shutterAngle': return comp.shutterAngle ?? 180;
      case 'shutterPhase': return comp.shutterPhase ?? -90;
      case 'marker': return new HMarkers(ctx, comp.markers ?? []);
      case 'activeCamera': { const c = ctx.camera(comp, run.env.time()); return c ? ctx.hostOf(c) : null; }
      default: return undefined;
    }
  }
}

class HFootage extends Host {
  constructor(ctx, asset) { super(); this.ctx = ctx; this.asset = asset; }
  same(o) { return o instanceof HFootage && o.asset === this.asset; }
  text() { const s = this.ctx.host.data?.(this.asset); if (typeof s !== 'string') throw new ExprError(`The file "${this.asset.file ?? this.asset.name}" is not here`, 'ReferenceError'); return s.slice(0, 1e6); }
  get(k, run) {
    const { asset } = this;
    switch (k) {
      case 'name': return asset.name ?? asset.file ?? '';
      case 'width': return asset.width ?? 0;
      case 'height': return asset.height ?? 0;
      case 'duration': return asset.duration ?? 0;
      case 'frameDuration': return 1 / (asset.fps || run.env.node.layer.comp.fps || 25);
      case 'pixelAspect': return asset.par ?? 1;
      case 'sourceText': return this.text();
      case 'sourceData': {
        const s = this.text().replace(/^\ufeff/, '');
        run.tick(s.length >> 3);
        if (/\.(csv|tsv|txt)$/i.test(asset.file ?? '')) return this.rows();
        try { return fromJson(JSON.parse(s), run); } catch (e) { if (e instanceof LimitError) throw e; throw new ExprError(`"${asset.file ?? asset.name}" is not valid JSON`, 'SyntaxError'); }
      }
      case 'dataValue': return method(this, k, (a, r) => {
        const path = unwrap(a[0], r), csv = /\.(csv|tsv|txt)$/i.test(asset.file ?? '');
        let v = csv ? this.rows().slice(1) : this.get('sourceData', r);
        if (csv) return v[N(path[1], r)]?.[N(path[0], r)];
        for (const p of isArray(path) ? path : [path]) v = isArray(v) ? v[N(p, r)] : v instanceof Obj && typeof p === 'number' ? [...v.m.values()][p] : getMember(v, p, r);
        return v;
      });
      default: return undefined;
    }
  }
  rows() {
    const s = this.text(), tab = /\.tsv$/i.test(this.asset.file ?? '') || (s.includes('\t') && !s.includes(',')), sep = tab ? '\t' : ',';
    return s.split(/\r\n|\r|\n/).filter(Boolean).slice(0, 20000).map((l) => { const out = []; let cell = '', q = false; for (let i = 0; i < l.length; i++) { const c = l[i]; if (q) { if (c === '"') { if (l[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; } else if (c === '"') q = true; else if (c === sep) { out.push(cell); cell = ''; } else cell += c; } out.push(cell); return out.map((x) => (x.trim() !== '' && Number.isFinite(+x) ? +x : x)); });
  }
}

// ---------------------------------------------------------------- one expression at work

class Env {
  constructor(ctx, node, t, letter) { this.ctx = ctx; this.node = node; this.t = t; this.letter = letter; this.seed = null; this.draws = 0; this.dollar = null; this.prop = ctx.wrap(node); this.self = node.layer ? ctx.hostOf(node.layer) : null; }
  time() { this.ctx.moves = true; return this.t; }
  now() { this.ctx.moves = true; return this.ctx.clock(); }
  random(run) {
    run.tick(1);
    const s = this.seed, still = s?.still;
    if (!still) this.ctx.moves = true;
    return unit(this.node.layer.seed, textHash(this.node.match), s ? Math.round(s.from * 1000) : 0, still ? 0 : Math.round(this.t * 1e4), this.draws++);
  }
  lookup(name, run) {
    const { node, ctx } = this;
    switch (name) {
      case 'time': return this.time();
      case 'value': { const v = ctx.shown(node, undefined, this.t); return node.type === 'text' ? (v.text ?? '').replace(/\n/g, '\r') : node.type === 'path' ? new HPath(v) : copy(v); }
      case 'thisComp': return ctx.compHost(node.layer.comp);
      case 'thisLayer': return this.self;
      case 'thisProperty': return this.prop;
      case 'thisProject': return Obj.of({ bitsPerChannel: 8, linearBlending: false, fullPath: '' });
      case 'colorDepth': return 8;
      case 'textIndex': case 'textTotal': case 'selectorValue': if (this.letter) { const v = this.letter[name]; return name === 'selectorValue' ? copy(v ?? [100, 100, 100]) : v ?? 1; } break;
      case '$': if (!this.dollar) { this.dollar = new Obj(); this.dollar.m.set('engineName', 'JavaScript'); this.dollar.m.set('version', '1'); } return this.dollar;
      default:
    }
    const fn = FUNCTIONS.get(name) ?? STANDARD.get(name);
    if (fn) return fn;
    if (name === 'name') return this.self.get(name, run);
    const own = this.prop.get(name, run) ?? this.self.get(name, run) ?? (name === 'layer' || name === 'numLayers' || name === 'activeCamera' || name === 'frameDuration' ? ctx.compHost(node.layer.comp).get(name, run) : undefined);
    if (own !== undefined) return own;
    if (name === 'constructor' || name === '__proto__') return UNSET;
    const v = this.lookup('value', run);
    if (typeof v === 'string' && hasMember(v, name, run)) return new Native(name, (a, r) => callMember(v, name, a, r));
    return UNSET;
  }
}

// Work allowed for one moment of the whole scene. Past it, each further expression keeps its stored value.
const MAX_FRAME = 3e7;

class Context {
  constructor(scene, host) {
    this.scene = scene; this.host = host; this.trees = new Map(); this.comps = new Map(); this.programs = new Map(); this.active = new Map(); this.issues = []; this.seen_ = new Set();
    this.moves = false; this.low = Infinity; this.budget = null; this.frame = NaN; this.spent = 0; this.opened = Date.now();
  }
  clock() { return this.host.now?.() ?? this.opened; }

  compOf(c) { return typeof c === 'object' && c !== null ? c : this.scene.comps[c]; }
  layersOf(comp) {
    let l = this.trees.get(comp);
    if (!l) { l = comp.layers.map((x, i) => new LayerTree(comp, x, i)); l.byLayer = new Map(l.map((x) => [x.layer, x])); l.byId = new Map(l.map((x) => [x.layer.id, x])); l.byName = new Map(); for (const x of l) if (!l.byName.has(x.layer.name)) l.byName.set(x.layer.name, x); this.trees.set(comp, l); }
    return l;
  }
  hostOf(tree) { return (tree.host ??= new HLayer(this, tree)); }
  wrap(node) { return (node.host ??= node.children ? new HGroup(this, node) : new HProp(this, node)); }
  compHost(comp) { let h = this.comps.get(comp); if (!h) this.comps.set(comp, h = new HComp(this, comp)); return h; }
  compNamed(name) {
    const all = (this.compNames ??= Object.values(this.scene.comps)), c = all.find((x) => x.name === name) ?? all.find((x) => x.name?.trim() === name.trim());
    if (!c) throw new ExprError(`There is no composition "${name.slice(0, 60)}"`, 'ReferenceError');
    return this.compHost(c);
  }
  footageNamed(name) {
    const a = Object.values(this.scene.assets ?? {}).find((x) => x.name === name || x.file === name);
    if (!a) throw new ExprError(`There is no footage "${name.slice(0, 60)}"`, 'ReferenceError');
    return new HFootage(this, a);
  }
  layerAt(comp, i) { const l = this.layersOf(comp)[i]; if (!l) throw new ExprError(`There is no layer ${i + 1} in "${comp.name}"`, 'RangeError'); return this.hostOf(l); }
  layerNamed(comp, name) {
    const l = this.layersOf(comp), hit = l.byName.get(name) ?? l.find((x) => x.layer.name?.trim() === name.trim());
    if (!hit) throw new ExprError(`There is no layer "${name.slice(0, 60)}" in "${comp.name}"`, 'ReferenceError');
    return this.hostOf(hit);
  }
  layerRef(comp, id) { const l = this.layersOf(comp).byId.get(id); return l ? this.hostOf(l) : null; }
  parentOf(tree) { return tree.layer.parent === undefined || tree.layer.parent === null ? null : this.layersOf(tree.comp).byId.get(tree.layer.parent) ?? null; }
  size({ layer, comp }) {
    const src = layer.comp !== undefined ? this.scene.comps[layer.comp] : this.scene.assets?.[layer.asset];
    return layer.size ?? (src?.width ? [src.width, src.height] : layer.type === 'null' ? [100, 100] : [comp.width, comp.height]);
  }
  rect(tree, t, extents) {
    const { layer, comp } = tree;
    let r = layer.type === 'text' || layer.type === 'shape' ? this.host.sourceRect?.(comp, layer, t, extents) : null;
    if (!r) { const [width, height] = this.size(tree); r = { left: 0, top: 0, width, height }; }
    const o = Obj.of({ top: r.top, left: r.left, width: r.width, height: r.height });
    o.frozen = true;
    return o;
  }

  // ---- space
  local(tree, t) {
    const get = (key, def) => { const n = tree.transform.children.find((c) => c.key === key); return n ? this.final(n, t) : def; };
    tree.root;
    const a = get('anchorPoint', [0, 0, 0]), p = get('position', [0, 0, 0]);
    if (tree.layer.type === 'camera' || tree.layer.type === 'light') {
      let m = space.move(p[0], p[1], p[2] ?? 0);
      if (tree.layer.transform?.anchor !== undefined && tree.layer.autoOrient !== false) m = space.mul(m, space.rotation(space.lookAt(p, a)));
      return space.mul(space.mul(m, space.rotation(get('orientation', [0, 0, 0]))), space.rotation([get('xRotation', 0), get('yRotation', 0), get('zRotation', 0)]));
    }
    const s = get('scale', [100, 100, 100]), z = get('rotation', undefined) ?? get('zRotation', 0);
    let m = space.move(p[0], p[1], p[2] ?? 0);
    if (tree.threeD) m = space.mul(space.mul(m, space.rotation(get('orientation', [0, 0, 0]))), space.rotation([get('xRotation', 0), get('yRotation', 0), z])); else m = space.mul(m, space.turn('z', z));
    return space.mul(space.mul(m, space.scale(s[0] / 100, s[1] / 100, (s[2] ?? 100) / 100)), space.move(-a[0], -a[1], -(a[2] ?? 0)));
  }
  world(tree, t) {
    let m = this.local(tree, t), n = 0;
    for (let p = this.parentOf(tree); p && n < 100; p = this.parentOf(p), n++) m = space.mul(this.local(p, t), m);
    return m;
  }
  camera(comp, t) { return this.layersOf(comp).find(({ layer }) => layer.type === 'camera' && layer.enabled !== false && t >= layer.in && t < layer.out) ?? null; }
  seen(tree, t) {
    const m = this.world(tree, t);
    if (!tree.threeD) return m;
    const { comp } = tree, c = this.camera(comp, t), usual = (comp.width * 50) / 36;
    if (!c) return space.mul(space.project(space.move(comp.width / 2, comp.height / 2, -usual), usual, comp.width, comp.height), m);
    c.root;
    const z = c.tree.children.find((g) => g.key === 'cameraOptions')?.children.find((x) => x.key === 'zoom');
    return space.mul(space.project(this.world(c, t), z ? this.final(z, t) || usual : usual, comp.width, comp.height), m);
  }

  // ---- values, in the units expressions use
  convert(node, v) {
    if (node.type === 'color') return typeof v === 'string' ? hexToList(v) : isArray(v) ? v : [0, 0, 0, 1];
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (node.type === 'text') return typeof v === 'string' ? { text: v } : v ?? { text: '' };
    if (node.dims && isArray(v) && v.length !== node.dims) { const fill = node.key === 'scale' ? 100 : 0; return v.length > node.dims ? v.slice(0, node.dims) : [...v, ...new Array(node.dims - v.length).fill(fill)]; }
    return v;
  }
  keysOf(node) {
    if (!node.keys) { const k = node.prop !== null && typeof node.prop === 'object' ? node.prop.k : null; node.keys = isArray(k) ? k.map((x) => ({ ...x, v: this.convert(node, x.v) })) : []; }
    return node.keys;
  }
  // The value under any expression: keyframes, or the stored value. With `v` given, converts that value instead.
  shown(node, v, t) {
    if (v !== undefined) return v;
    if (node.split) return node.split.map((n) => this.shown(n, undefined, t));
    if (node.of) return this.active.has(node.of) ? this.shown(node.of, undefined, t)[node.axis] : this.final(node.of, t)[node.axis];
    const p = node.prop;
    if (p !== null && typeof p === 'object' && !isArray(p)) {
      if (isArray(p.k) && p.k.length) { this.moves = true; return this.host.keyed && node.type !== 'color' ? this.convert(node, this.host.keyed(p.k, t)) : keyframes(this.keysOf(node), t); }
      if ('expr' in p || (p.v !== undefined && !isPath(p))) return this.convert(node, p.v ?? node.def);
      return this.convert(node, p);
    }
    return this.convert(node, p ?? node.def);
  }
  final(node, t, letter) {
    if (node.split) return node.split.map((n) => this.final(n, t));
    if (node.of) return this.final(node.of, t)[node.axis];
    const { prop } = node, expr = prop !== null && typeof prop === 'object' ? prop.expr : undefined;
    if (typeof expr !== 'string' || node.dead) return this.shown(node, undefined, t);
    if (node.fixed) return node.kept;
    if (node.at === t && !letter) { this.moves ||= node.keptMoves; return node.kept; }
    const { active } = this, busy = active.get(node);
    if (busy !== undefined) { if (busy < active.size - 1) this.low = Math.min(this.low, busy); return this.shown(node, undefined, t); }
    const depth = active.size, first = depth === 0;
    if (first) { this.budget = new Budget(); if (this.frame !== t) { this.frame = t; this.spent = 0; } }
    const { budget } = this, before = budget.left, moved = this.moves, low = this.low, calls = budget.depth;
    active.set(node, depth);
    this.moves = false; this.low = Infinity;
    let v, ok = false;
    try {
      budget.depth += 1;
      node.program ??= this.program(expr);
      const env = new Env(this, node, t, letter);
      v = this.settle(node, execute(node.program, env, budget), env, t);
      ok = true;
    } catch (e) {
      if (e instanceof LimitError) {
        if (!first && before - budget.left < MAX_STEPS / 2) throw e;
        node.dead = true;
        budget.left = MAX_STEPS; budget.until = 0;
      } else if (!node.program) node.dead = true;
      else if (!(e instanceof ExprError) && !(e instanceof RangeError)) this.fault = e;
      this.tell(node, e);
    } finally {
      active.delete(node);
      budget.depth = calls;
      if (first && (this.spent += MAX_STEPS - budget.left) > MAX_FRAME) { node.dead = true; this.tell(node, new LimitError()); }
      const { moves } = this, clean = this.low > depth;
      if (ok && clean && !letter) { node.at = t; node.kept = v; node.keptMoves = moves; if (!moves) node.fixed = true; }
      this.moves = moved || moves;
      this.low = this.low >= depth ? low : Math.min(low, this.low);
    }
    return ok ? v : this.shown(node, undefined, t);
  }
  program(source) { let p = this.programs.get(source); if (!p) this.programs.set(source, p = compileSource(source)); return p; }
  tell(node, e) {
    if (node.told) return;
    node.told = true;
    const { comp, layer } = node.layer;
    this.issues.push({ level: 'approx', code: 'expression', message: `An expression on "${layer.name}" could not be worked out, so its saved value is used`, comp: comp.id, layer: layer.id, property: node.name, detail: e.message });
  }
  // Checks the result against the property, as After Effects does, and fills in what the expression left out.
  settle(node, v, env, t) {
    const { type } = node, under = () => this.shown(node, undefined, t);
    if (v === UNSET) return under();
    if (type === 'text') {
      if (v instanceof HStyle) { const d = under(), clean = Object.fromEntries(Object.entries(v.doc).filter(([, x]) => x !== undefined)); return { ...d, ...(clean.text !== undefined && clean.text !== d.text ? { runs: undefined } : {}), ...clean }; }
      const x = v instanceof HProp && v.node.type === 'text' ? this.final(v.node, env.t).text : unwrap(v, { env, tick() {} });
      if (x === undefined || x === null || x instanceof Host) throw new ExprError('The expression gave no text', 'TypeError');
      const s = toStr(x, new Quiet(env)).replace(/\r\n?/g, '\n'), d = under();
      return s === d.text ? d : { ...d, text: s, runs: undefined };
    }
    if (type === 'layer' && v instanceof HLayer) return v.tree.layer.id;
    if (type === 'path') { const p = v instanceof HPath ? v.path : v instanceof HProp && v.node.type === 'path' ? this.final(v.node, env.t) : null; if (!p) throw new ExprError('The expression did not give a path', 'TypeError'); return p; }
    const quiet = new Quiet(env);
    v = unwrap(v, quiet);
    if (v instanceof HPath || v instanceof Host || v instanceof Obj) throw new ExprError('The expression gave an object, not a value', 'TypeError');
    const base = under(), num = (x) => { const n = typeof x === 'string' && x.trim() === '' ? NaN : toNum(x, quiet); if (!Number.isFinite(n)) throw new ExprError('The expression did not give a number', 'TypeError'); return n; };
    if (type === 'amount') { const l = isArray(v) ? v.slice(0, 3).map(num) : num(v); return isArray(l) && l.length === 1 ? l[0] : l; }
    if (isArray(base)) {
      if (!isArray(v)) throw new ExprError(`The expression gave 1 number where ${base.length} are needed`, 'TypeError');
      const min = type === 'color' ? 3 : Math.min(2, base.length);
      while (v.length > min && v[v.length - 1] === undefined) v = v.slice(0, -1);
      if (v.length < min) throw new ExprError(`The expression gave ${v.length} numbers where ${base.length} are needed`, 'TypeError');
      return base.map((x, i) => (i < v.length ? num(v[i]) : type === 'color' ? 1 : x));
    }
    if (isArray(v)) { if (v.length !== 1) throw new ExprError(`The expression gave ${v.length} numbers where 1 is needed`, 'TypeError'); [v] = v; }
    if (v === undefined || v === null) throw new ExprError('The expression gave no value', 'TypeError');
    return num(v);
  }
  // Back to scene units.
  answer(node, v) { return node.type === 'color' && isArray(v) ? listToHex(v) : v; }
}
// Enough of a run to turn a finished result into plain values.
class Quiet { constructor(env) { this.env = env; } tick() {} call() { throw new ExprError('The expression gave an object, not a value', 'TypeError'); } }

// ---------------------------------------------------------------- public

export { ExprError, LimitError };
export const compile = (source) => compileSource(source);
// Runs a compiled expression that needs nothing from After Effects. `names` are extra plain values it can read.
export function run(program, names = {}) {
  const env = { self: null, lookup: (n) => (Object.hasOwn(names, n) ? names[n] : STANDARD.get(n) ?? UNSET), random: () => 0.5, now: () => 0 };
  const v = execute(program, env);
  return v === UNSET ? undefined : unwrap(v, new Quiet(env));
}

export function createExpressions(scene, host = {}) {
  let ctx = new Context(scene, host);
  const loose = new WeakMap();
  const nodeOf = (prop, comp, layer) => {
    const c = ctx.compOf(comp), tree = ctx.layersOf(c).byLayer.get(layer) ?? ctx.layersOf(c).byId.get(layer?.id ?? layer);
    if (!tree) return null;
    tree.root;
    let n = tree.byProp.get(prop) ?? loose.get(prop);
    if (!n) { n = new Node(null, 'Value', '', prop, { type: inferType(prop) }); n.layer = tree; n.parent = tree.tree; loose.set(prop, n); }
    return n;
  };
  return {
    value(prop, t, comp, layer, letter) {
      if (prop === null || typeof prop !== 'object' || isArray(prop)) return prop;
      const n = nodeOf(prop, comp, layer);
      if (!n) return prop.v;
      const v = ctx.final(n, t, letter);
      return ctx.answer(n, isArray(v) ? v.slice() : v);
    },
    parent(comp, layer, t) { const c = ctx.compOf(comp), tree = ctx.layersOf(c).byLayer.get(layer); return tree ? ctx.world(tree, t) : space.IDENTITY; },
    get issues() { return ctx.issues; },
    // The first fault in this code itself, for tests; expressions never cause one.
    get fault() { return ctx.fault; },
    clear() { const { issues } = ctx; ctx = new Context(scene, host); ctx.issues = issues; },
  };
}
