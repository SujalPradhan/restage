import { resolveEase, LINEAR } from './ease.js';
import { NAMES } from './tables.js';
import { TYPE } from './params.js';
import { readTexts } from './text.js';
import { rotoBezier } from './roto.js';

const MAX_DEPTH = 100, MAX_KEYS = 200000;
const PERCENT = new Set(['ADBE Opacity', 'ADBE Scale', 'ADBE Mask Opacity']);
const UNNAMED = new Set(['', '-_0_/-']);
const SKIP = new Set(['engv', 'aRbs']);


// Name kept in a tdsn, fnam or pdnm chunk; '' when After Effects would show its own name.
export function readName(chunk, ctx) {
  if (!chunk) return '';
  const kids = chunk.inner();
  const s = kids ? kids.find(k => k.type === 'Utf8')?.text() ?? '' : chunk.text(0, chunk.size, ctx.decoder);
  return UNNAMED.has(s) ? '' : s;
}

const matchOf = chunk => chunk.text(0, 40);

// Splits a tdgp list into [match name, chunks] pairs.
function runs(list) {
  const out = [];
  let cur = null;
  for (const k of list.kids || []) {
    if (k.type === 'tdmn') { cur = [matchOf(k), []]; if (cur[0] !== 'ADBE Group End') out.push(cur); }
    else if (cur && !SKIP.has(k.type)) cur[1].push(k);
  }
  return out;
}

export function readGroup(list, match, ctx, depth = 0) {
  const flags = list.find('tdsb');
  const node = { match, name: readName(list.find('tdsn'), ctx) || (NAMES[match] ?? match), own: !!readName(list.find('tdsn'), ctx), on: flags ? !!(flags.u8(3) & 1) : true, props: [] };
  if (depth > MAX_DEPTH) { ctx.problems.add('deep'); return node; }
  for (const [name, chunks] of runs(list)) {
    const p = readProperty(name, chunks, ctx, depth + 1);
    if (p) node.props.push(p);
  }
  return node;
}

function readProperty(match, chunks, ctx, depth) {
  const body = chunks.find(k => k.type === 'LIST');
  if (!body) return null;
  switch (body.list) {
    case 'tdgp': {
      const node = readGroup(body, match, ctx, depth);
      const info = chunks.find(k => k.type === 'mkif');
      if (info) node.mask = { inverted: !!info.u8(0), locked: !!info.u8(1), mode: info.u16(6), id: info.u32(8) };
      return node;
    }
    case 'tdbs': {
      const extra = chunks.find(k => k.list === 'aRbs' && k !== body);
      const node = readLeaf(body, match, ctx);
      if (extra && match === 'ADBE CurvesCustom-0001') parallel(node, extra.all('aRbp').map(readCurves), 'curve');
      return node;
    }
    case 'sspc': return readEffect(body, match, ctx, depth);
    case 'otst': return orientation(body, match, ctx);
    case 'btds': return withLeaf(body, match, ctx, node => {
      const store = body.sub('btdk');
      node.fonts = [];
      parallel(node, store ? readTexts(store.bytes(), node.fonts) : [], 'text');
    });
    case 'om-s': return withLeaf(body, match, ctx, node => {
      const box = match === 'ADBE Mask Shape' ? ctx.maskSize : [1, 1];
      parallel(node, (body.sub('omks')?.subs('shap') || []).map(s => node.roto ? rotoBezier(readPath(s, box), box, node.aspect) : readPath(s, box)), 'path');
    });
    case 'GCst': return withLeaf(body, match, ctx, node => parallel(node, (body.sub('GCky')?.all('Utf8') || []).map(k => readGradient(k.text())), 'gradient'));
    case 'mrst': return withLeaf(body, match, ctx, node => parallel(node, (body.sub('mrky')?.subs('Nmrd') || []).map(readMarker), 'marker'));
    case 'OvG2': {
      const group = chunks.find(k => k.list === 'tdgp');
      const node = group ? readGroup(group, match, ctx, depth) : { match, name: NAMES[match] || match, on: true, props: [] };
      node.overrides = body.subs('CPrp').map(k => k.find('Utf8')?.text() || '');
      return node;
    }
    default: ctx.problems.add('odd'); return null;
  }
}

function withLeaf(body, match, ctx, fill) {
  const inner = body.sub('tdbs');
  const node = inner ? readLeaf(inner, match, ctx) : { match, name: NAMES[match] || match, on: true, dims: 0, value: null };
  fill(node);
  return node;
}

// Attaches values stored beside the keyframes, one per key.
function parallel(node, values, kind) {
  node.kind = kind;
  if (node.keys) node.keys.forEach((k, i) => { k.v = values[Math.min(i, values.length - 1)] ?? null; });
  if (node.keys && !values.length) delete node.keys;
  node.value = values[0] ?? null;
}

function readLeaf(list, match, ctx, little = false) {
  const flags = list.find('tdsb'), d4 = list.find('tdb4'), cdat = list.find('cdat');
  const def = ctx.params?.get(match), own = readName(list.find('tdsn'), ctx);
  const node = {
    match, name: own || (def ? def.name || NAMES[match] || '' : NAMES[match] ?? match), on: flags ? !!(flags.u8(3) & 1) : true,
    dims: 0, value: null,
  };
  if (own) node.own = true;
  if (def) node.type = def.type;
  if (flags?.u8(2) & 8) node.split = true;
  if (flags?.u8(0)) node.roto = true;
  if (d4) {
    const type = d4.u8(59);
    node.dims = Math.min(d4.u16(2), 16);
    node.spatial = !!(d4.u8(5) & 8);
    node.color = !!(type & 1);
    node.whole = !!(type & 4);
    node.still = !!(d4.u8(57) & 1);
    node.aspect = d4.f64(24);
    if (node.spatial) node.arc = [d4.f64(24), d4.f64(32), d4.f64(40)];
  }
  const target = list.find('tdpi') || list.find('tdli');
  if (target) node.ref = target.s32(0);
  const size = scaleOf(node, ctx);
  const fix = v => convert(v, node, ctx, size);
  if (cdat && !node.still) {
    const raw = [];
    for (let i = 0; i < Math.max(1, node.dims) && cdat.has(i * 8, 8); i++) raw.push(cdat.f64(i * 8, little));
    if (raw.length) node.value = fix(node.dims > 1 ? raw : raw[0]);
  }
  const expr = list.find('expr') || list.find('Utf8');
  if (expr) {
    const source = expr.text();
    if (source) { node.expr = source; if (d4?.u8(119) & 1) node.exprOff = true; }
  }
  const keys = list.sub('list');
  if (keys) readKeys(node, keys, ctx, fix, size);
  return node;
}

// Pixels per stored unit for values kept as a fraction of the layer.
function scaleOf(node, ctx) {
  if (node.match === 'ADBE Anchor Point') return ctx.size ? [ctx.size[0], ctx.size[1], ctx.size[1]] : null;
  if (!ctx.params || !ctx.pointSize || node.color) return null;
  const point = node.type === undefined ? node.spatial && (node.dims === 2 || node.dims === 3) : node.type === TYPE.point || node.type === TYPE.point3;
  return point ? [ctx.pointSize[0], ctx.pointSize[1], ctx.pointSize[1]] : null;
}

function convert(v, node, ctx, size) {
  if (node.match.startsWith('ADBE Text VF Axis') && Array.isArray(v)) return v[0];
  if (PERCENT.has(node.match)) {
    v = Array.isArray(v) ? v.map(x => x * 100) : v * 100;
    if (node.match === 'ADBE Scale' && v.length > 2 && !ctx.threeD) v[2] = 100;
  }
  if (node.color && v.length === 4) v = [v[1] / 255, v[2] / 255, v[3] / 255, v[0] / 255];
  if (size && Array.isArray(v)) v = v.map((x, d) => x * (size[d] ?? 1));
  if (!Array.isArray(v) && (node.type === TYPE.integer || node.type === TYPE.bool || node.type === TYPE.popup)) v = Math.floor(v + 0.5);
  return v;
}

function readKeys(node, list, ctx, fix, size) {
  const head = list.find('lhd3'), data = list.find('ldat');
  if (!head || !data) return;
  const step = head.u32(16), wanted = head.u32(8);
  if (step < 8 || !wanted) return;
  const count = Math.min(wanted, Math.floor(data.size / step), MAX_KEYS);
  if (count < wanted) ctx.problems.add('cut');
  const n = node.dims, factor = PERCENT.has(node.match) ? 100 : size ? size[1] : 1, keys = [];
  const pairs = (o, m, d) => [data.f64(o + d * 8) * factor, data.f64(o + m * 8 + d * 8) * 100];
  for (let i = 0; i < count; i++) {
    const o = i * step, f = data.u16(o + 6), a = data.u8(o + 4), b = data.u8(o + 5);
    const k = { u: data.s32(o), v: null, in: a > 1 && a < 4 ? a : LINEAR, out: b > 1 && b < 4 ? b : LINEAR, ei: [], eo: [] };
    if (f & 32) k.roving = true;
    if (f & 16) k.auto = true;
    const one = at => { k.ei = [pairs(at, 1, 0)]; k.eo = [pairs(at + 16, 1, 0)]; };
    const nums = (at, m) => Array.from({ length: m }, (_, d) => data.f64(at + d * 8));
    if (step === 64 || step === 80) one(o + 24);
    else if (step === 152) { one(o + 24); k.v = fix(nums(o + 56, 4)); }
    else if (step === 48) { k.v = fix(data.f64(o + 8)); one(o + 16); }
    else if (node.spatial && (step === 104 || step === 128)) {
      const m = step === 104 ? 2 : 3, tangent = at => { const t = nums(at, m); return size ? t.map((x, d) => x * size[d]) : t; };
      if (data.u8(o + 11) & 2) k.smooth = true;
      one(o + 24);
      k.v = fix(nums(o + 56, m));
      k.si = tangent(o + 56 + m * 8);
      k.so = tangent(o + 56 + m * 16);
    } else if (step === 88 || step === 128) {
      const m = step === 88 ? 2 : 3, at = o + 8;
      k.v = fix(nums(at, m));
      for (let d = 0; d < m; d++) { k.ei.push(pairs(at + m * 8, m, d)); k.eo.push(pairs(at + m * 24, m, d)); }
      if (node.match.startsWith('ADBE Text VF Axis')) { k.ei.length = 1; k.eo.length = 1; }
    }
    keys.push(k);
  }
  node.keys = keys;
  const kind = step === 152 ? 'color' : node.spatial && (step === 104 || step === 128) ? 'path' : step === 64 || step === 80 ? 'unit' : '';
  if (step !== 16) resolveEase(keys, kind, { scale: node.arc || [1, 1, 1], divide: size, speed: size ? size[1] : 1 }, ctx.time.base);
  for (const k of keys) k.t = k.u / ctx.time.base * ctx.time.factor + ctx.time.origin;
}

function orientation(body, match, ctx) {
  const inner = body.sub('tdbs');
  const node = inner ? readLeaf(inner, match, ctx, true) : { match, name: NAMES[match] || match, on: true, dims: 3, value: null };
  const angles = (body.sub('otky')?.all('otda') || []).map(k => [0, 8, 16].map(o => { const a = k.f64(o); return a >= 0 && a < 360 ? a : ((a % 360) + 360) % 360; }));
  if (node.keys) node.keys.forEach((k, i) => { k.v = angles[i] ?? [0, 0, 0]; });
  if (angles.length) node.value = angles[0];
  return node;
}

function readPath(shap, box) {
  const head = shap.find('shph'), list = shap.sub('list'), feather = shap.find('fth5');
  const open = !!(head && head.u8(3) & 8);
  const l = Math.fround((head?.f32(4) ?? 0) * box[0]), t = Math.fround((head?.f32(8) ?? 0) * box[1]);
  const r = Math.fround((head?.f32(12) ?? 0) * box[0]), b = Math.fround((head?.f32(16) ?? 0) * box[1]);
  const fixed = c => Math.trunc(Math.fround(c * 65536 + (c < 0 ? -0.5 : 0.5))) / 65536;
  const f = Math.fround, w = f(r - l), h = f(b - t);
  const points = [], lhd = list?.find('lhd3'), data = list?.find('ldat');
  if (lhd && data) {
    const step = Math.max(8, lhd.u32(16)), count = Math.min(lhd.u32(8), Math.floor(data.size / step), MAX_KEYS);
    for (let i = 0; i < count; i++) points.push([fixed(f(f(w * data.f32(i * step)) + l)), fixed(f(f(h * data.f32(i * step + 4)) + t))]);
  }
  const v = [], ins = [], outs = [], n = Math.floor(points.length / 3);
  const away = (p, q) => [p[0] - q[0], p[1] - q[1]];
  for (let i = 0; i < n; i++) {
    const at = points[i * 3], before = points[(i * 3 + n * 3 - 1) % (n * 3)];
    v.push(at); outs.push(away(points[i * 3 + 1], at)); ins.push(away(before, at));
  }
  const path = { v, i: ins, o: outs, closed: !open };
  const tension = shap.find('omtn');
  if (tension) path.tension = Array.from({ length: Math.min(n, tension.size >> 2) }, (_, i) => tension.f32(i * 4));
  if (feather?.size >= 32) {
    path.feather = [];
    for (let o = 0; o + 32 <= feather.size && path.feather.length < MAX_KEYS; o += 32) {
      path.feather.push({ segment: feather.u32(o, true), hold: feather.u32(o + 4, true) === 2, at: feather.f64(o + 8), radius: feather.f64(o + 16), corner: feather.f32(o + 24), tension: feather.f32(o + 28) });
    }
  }
  return path;
}

const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const unescape = s => s.replace(/&(#x?[0-9a-f]{1,6}|\w{1,6});/gi, (m, e) => {
  if (e[0] !== '#') return ENTITIES[e] ?? m;
  const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n <= 0x10ffff ? String.fromCodePoint(n) : m;
});

// Reads the property-map XML gradients are stored in as nested [key, value] pairs.
function readMap(xml) {
  const root = { items: [] }, stack = [root], tags = /<(\/?)([\w.]+)([^<>]*?)(\/?)>([^<]*)/g;
  for (let m; (m = tags.exec(xml));) {
    const [, close, tag, , self, text] = m, top = stack[stack.length - 1];
    if (tag === 'prop.pair' || tag === 'prop.list' || tag === 'prop.map' || tag === 'array') {
      if (close) { if (stack.length > 1) stack.pop(); continue; }
      const node = { key: null, items: [] };
      top.items.push(node);
      if (!self && stack.length < MAX_DEPTH) stack.push(node);
    } else if (!close) {
      if (tag === 'key') { top.key = unescape(text); }
      else if ((tag === 'float' || tag === 'int') && !self) top.items.push(Number(text) || 0);
      else if (tag === 'string') top.items.push(unescape(text));
    }
  }
  return root;
}

const under = (node, key, depth = 0) => {
  for (const x of node?.items || []) {
    if (typeof x !== 'object') continue;
    if (x.key === key) return x;
    const deep = depth < MAX_DEPTH ? under(x, key, depth + 1) : null;
    if (deep) return deep;
  }
  return null;
};
const numbers = (node, out = [], depth = 0) => {
  for (const x of node?.items || []) {
    if (typeof x === 'number') out.push(x);
    else if (typeof x === 'object' && depth < MAX_DEPTH) numbers(x, out, depth + 1);
  }
  return out;
};

export function readGradient(xml) {
  const data = readMap(xml), stops = (name, field) => {
    const list = under(under(data, name), 'Stops List'), out = [];
    const walk = (node, depth) => {
      for (const x of node?.items || []) {
        if (typeof x !== 'object') continue;
        if (x.key === field) out.push(numbers(x)); else if (depth < 20) walk(x, depth + 1);
      }
    };
    walk(list, 0);
    return out;
  };
  return {
    colors: stops('Color Stops', 'Stops Color').map(a => ({ at: a[0] ?? 0, mid: a[1] ?? 0.5, color: [a[2] ?? 0, a[3] ?? 0, a[4] ?? 0] })),
    alphas: stops('Alpha Stops', 'Stops Alpha').map(a => ({ at: a[0] ?? 0, mid: a[1] ?? 0.5, alpha: a[2] ?? 1 })),
  };
}

function readMarker(list) {
  const head = list.find('NmHd'), texts = list.all('Utf8').map(k => k.text());
  const [comment = '', chapter = '', url = '', frame = '', cue = ''] = texts, params = {};
  for (let i = 5; i + 1 < texts.length; i += 2) Object.defineProperty(params, texts[i], { value: texts[i + 1], enumerable: true, configurable: true });
  return { comment, chapter, url, frame, cue, params, flags: head?.u8(3) ?? 0, duration: (head?.u32(8) ?? 0) / (head?.u32(12) || 600), label: head?.u8(16) ?? 0 };
}

// Curves: one list of [input, output] points per channel (rgb, red, green, blue, alpha).
export function readCurves(chunk) {
  const at = 4 + 5 * 256, out = [];
  for (let c = 0; c < 5; c++) {
    const o = at + c * 72, points = [];
    for (let i = 0, n = Math.min(chunk.u32(o + 64), 16); i < n; i++) points.push([chunk.s16(o + i * 4), chunk.s16(o + i * 4 + 2)]);
    out.push(points);
  }
  return out;
}

function readEffect(list, match, ctx, depth) {
  const own = list.sub('parT'), group = list.sub('tdgp');
  const params = ctx.defs.get(own, match);
  const inside = { ...ctx, params: new Map(params.map(p => [p.match, p])) };
  const node = group ? readGroup(group, match, inside, depth) : { match, on: true, props: [] };
  node.name = readName(group?.find('tdsn'), ctx) || readName(list.find('fnam'), ctx) || NAMES[match] || match;
  node.effect = true;
  node.params = params;
  return node;
}
