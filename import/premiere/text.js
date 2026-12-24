// Text and shapes stored inside Premiere parameters: Essential Graphics payloads, captions,
// drawn paths and titles made with the legacy titler.
import { parseXml, inflate } from '../xml.js';

const utf8 = new TextDecoder('utf-8', { fatal: true });
const hex = (r, g, b) => `#${[r, g, b].map((c) => Math.max(0, Math.min(255, Math.round(c) || 0)).toString(16).padStart(2, '0')).join('')}`;
const num = (v, or = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : or);
const round = (v) => Math.round(v * 1000) / 1000;
const clip = (v, a, b) => Math.min(b, Math.max(a, v));

const STYLES = [['Thin', 100], ['Hairline', 100], ['ExtraLight', 200], ['UltraLight', 200], ['SemiBold', 600], ['DemiBold', 600], ['ExtraBold', 800], ['UltraBold', 800], ['Light', 300], ['Book', 400], ['Regular', 400], ['Roman', 400], ['Medium', 500], ['Black', 900], ['Heavy', 900], ['Bold', 700]];
// A PostScript name such as "Montserrat-BoldItalic" says family, style and weight.
export function fontFacts(font) {
  const name = String(font || 'Arial').slice(0, 200), dash = name.lastIndexOf('-');
  let family = dash > 0 ? name.slice(0, dash) : name, style = dash > 0 ? name.slice(dash + 1) : '';
  if (!style) { const m = new RegExp(`^(.{2,}?)(${STYLES.map((s) => s[0]).join('|')})?(Italic|Oblique|It)?$`).exec(name); if (m && (m[2] || m[3])) { family = m[1]; style = (m[2] ?? '') + (m[3] ?? ''); } }
  family = family.replace(/(PSMT|PS|MT|Std|Pro)$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').trim() || name;
  const plain = style.replace(/[\s_]/g, '').toLowerCase(), weight = STYLES.find(([s]) => plain.includes(s.toLowerCase()))?.[1] ?? 400, italic = /italic|oblique|it$/i.test(style);
  return { font: name, family, style: style.replace(/([a-z])([A-Z])/g, '$1 $2') || 'Regular', weight, ...(italic ? { italic: true } : {}) };
}

// Bounded reader for the FlatBuffer Premiere writes since 2020.
class Flat {
  constructor(bytes) { this.b = bytes; this.d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); this.n = bytes.length; }
  u32(at) { return at >= 0 && at + 4 <= this.n ? this.d.getUint32(at, true) : 0; }
  field(table, slot) {
    if (table === null || table < 0 || table + 4 > this.n) return null;
    const v = table - this.d.getInt32(table, true);
    if (v < 0 || v + 4 > this.n) return null;
    const size = this.d.getUint16(v, true), at = v + 4 + slot * 2;
    if (size < 4 || v + size > this.n || at + 2 > v + size) return null;
    const rel = this.d.getUint16(at, true);
    return rel && table + rel < this.n ? table + rel : null;
  }
  at(field) { if (field === null) return null; const o = this.u32(field), to = field + o; return o && to + 4 <= this.n ? to : null; }
  table(t, slot) { return this.at(this.field(t, slot)); }
  vector(t, slot) { const v = this.table(t, slot); if (v === null) return []; const count = Math.min(this.u32(v), 10000, (this.n - v - 4) >> 2), out = []; for (let i = 0; i < count; i++) { const to = this.at(v + 4 + i * 4); if (to !== null) out.push(to); } return out; }
  string(at) { if (at === null) return null; const len = this.u32(at); if (at + 4 + len > this.n) return null; try { return utf8.decode(this.b.subarray(at + 4, at + 4 + len)); } catch { return null; } }
  float(t, slot, or = 0) { const f = this.field(t, slot); if (f === null || f + 4 > this.n) return or; const v = this.d.getFloat32(f, true); return Number.isFinite(v) && Math.abs(v) < 1e7 ? v : or; }
  int(t, slot, or = 0) { const f = this.field(t, slot); return f === null || f + 4 > this.n ? or : this.u32(f); }
  byte(t, slot, or = 0) { const f = this.field(t, slot); return f === null ? or : this.b[f]; }
  color(t, slot) { const c = this.table(t, slot); return c === null ? null : hex(this.byte(c, 0), this.byte(c, 1), this.byte(c, 2)); }
}
const isFlat = (b) => b.length > 16 && b[8] === 0x44 && b[9] === 0x33 && b[10] === 0x22 && b[11] === 0x11;

// Runs are { at, ...style }. Everything is relative to the text with "\n" line ends.
function toStyle({ text, runs, align, box, leading, rtl, shadow, background }) {
  const clean = text.replace(/\r\n?|\u2028|\u0003/g, '\n');
  const first = runs[0] ?? {}, size = clip(num(first.size, 100), 0.1, 20000);
  const flatten = (r) => {
    const s = clip(num(r.size, size), 0.1, 20000);
    return { ...fontFacts(r.font), size: round(s), leading: leading ? round(Math.max(1, s * 1.2 + leading)) : null, tracking: round(num(r.tracking)), ...(r.fillOn === false ? {} : { fill: r.fill ?? '#ffffff' }), ...(r.strokeOn && r.strokeWidth > 0 ? { stroke: r.stroke ?? '#000000', strokeWidth: round(r.strokeWidth), strokeOver: r.strokeOver === true } : {}), baselineShift: round(num(r.shift)), ...(r.caps ? { caps: r.caps } : {}) };
  };
  const style = { text: clean, ...flatten(first), justify: align, ...(box ? { box } : {}), ...(rtl ? { direction: 'rtl' } : {}) };
  const base = flatten(first), list = [];
  for (let i = 0; i < runs.length && list.length < 2000; i++) {
    const s = flatten(runs[i]), diff = {};
    for (const k of new Set([...Object.keys(s), ...Object.keys(base)])) if (JSON.stringify(s[k]) !== JSON.stringify(base[k])) diff[k] = s[k] ?? null;
    const from = Math.min(runs[i].at, clean.length), to = Math.min(runs[i + 1]?.at ?? clean.length, clean.length);
    if (!Object.keys(diff).length || to <= from) continue;
    const last = list.at(-1);
    if (last && last.to === from) { const { from: _a, to: _b, ...rest } = last; if (JSON.stringify(rest) === JSON.stringify(diff)) { last.to = to; continue; } }
    list.push({ from, to, ...diff });
  }
  if (list.length) style.runs = list;
  return { style, shadow, background };
}

const JUSTIFY = ['left', 'right', 'center', 'justifyLeft', 'justifyRight', 'justifyCenter', 'justifyAll'];
function fromFlat(b) {
  const f = new Flat(b), root = f.at(12), doc = f.table(root, 0);
  if (doc === null) return null;
  const fonts = f.vector(doc, 1).map((s) => f.string(s) ?? ''), runs = [];
  let text = '';
  for (const run of f.vector(doc, 0)) {
    const piece = f.string(f.table(run, 0)) ?? '', s = f.table(run, 1);
    runs.push({ at: text.length, font: fonts[f.int(s, 0)] ?? fonts[0], size: f.float(s, 1, 100), fill: f.color(s, 2) ?? '#ffffff', stroke: f.color(s, 4) ?? '#000000', strokeOn: f.byte(s, 5) === 1, strokeWidth: f.float(s, 6), tracking: f.float(s, 8) });
    text += piece;
  }
  const shadow = f.byte(doc, 11) === 1 ? { color: f.color(doc, 10) ?? '#000000', opacity: f.float(doc, 12), angle: f.float(doc, 13, 135), distance: f.float(doc, 14), spread: f.float(doc, 15), blur: f.float(doc, 16) } : null;
  const background = f.byte(doc, 18) === 1 && f.float(doc, 19) > 0 ? { color: f.color(doc, 17) ?? '#000000', opacity: f.float(doc, 19), pad: f.float(doc, 20), radius: f.float(doc, 34) } : null;
  const w = f.float(doc, 2), h = f.float(doc, 3), box = w >= 1 && h >= 1 && w < 30000 && h < 30000 ? [0, 0, round(w), round(h)] : null;
  return toStyle({ text, runs, align: JUSTIFY[f.int(doc, 4)] ?? 'left', box, leading: f.float(doc, 6), shadow: shadow?.opacity > 0 ? shadow : null, background });
}

const packed = (n) => (typeof n === 'number' ? `#${(n & 0xffffff).toString(16).padStart(6, '0')}` : null);
function fromJson(d) {
  const p = d?.mTextParam, sheet = p?.mStyleSheet;
  if (!sheet || typeof sheet.mText !== 'string') return null;
  const lanes = {}, stops = new Set([0]);
  for (const [k, v] of Object.entries(sheet)) if (Array.isArray(v?.mParamValues)) { lanes[k] = v.mParamValues.filter((e) => Array.isArray(e) && Number.isInteger(e[0]) && e[0] >= 0).slice(0, 5000); for (const e of lanes[k]) if (e[0] < sheet.mText.length) stops.add(e[0]); }
  const cursor = {}, runs = [...stops].sort((a, b) => a - b).slice(0, 5000).map((at) => {
    const get = (k) => { const lane = lanes[k] ?? []; let i = cursor[k] ?? 0; while (i + 1 < lane.length && lane[i + 1][0] <= at) i++; cursor[k] = i; return lane[i]?.[1]; };
    return { at, font: get('mFontName'), size: get('mFontSize'), fill: packed(get('mFillColor')), fillOn: get('mFillVisible') !== false, stroke: packed(get('mStrokeColor')), strokeOn: get('mStrokeVisible') === true, strokeWidth: num(get('mStrokeWidth')), strokeOver: get('mFillOverStroke') === false, tracking: num(get('mTracking')) + num(get('mKerning')), shift: num(get('mBaselineShift')), caps: get('mAllCaps') === true ? 'all' : get('mSmallCaps') === true ? 'small' : undefined };
  });
  const shadow = p.mShadowVisible === true ? { color: packed(p.mShadowColor) ?? '#000000', opacity: num(p.mShadowOpacity, 100), angle: num(p.mShadowAngle, 135), distance: num(p.mShadowOffset), spread: num(p.mShadowSize), blur: num(p.mShadowBlur) } : null;
  const background = p.mBackgroundVisible === true ? { color: packed(p.mBackgroundColor) ?? '#000000', opacity: num(p.mBackgroundOpacity, 100), pad: num(p.mBackgroundSize), radius: num(p.mBackgroundCornerRadius) } : null;
  const box = num(p.mWidth) > 0 && num(p.mHeight) > 0 ? [0, 0, round(p.mWidth), round(p.mHeight)] : null;
  return toStyle({ text: sheet.mText, runs, align: JUSTIFY[p.mAlignment] ?? 'left', box, leading: num(p.mLeading), rtl: p.mRTL === true, shadow, background });
}

// Text of an Essential Graphics layer or a caption block: { style, shadow, background } or null.
export function readText(bytes) {
  if (!bytes || bytes.length < 12) return null;
  if (isFlat(bytes)) return fromFlat(bytes);
  for (const from of [8, 0]) {
    try {
      const s = new TextDecoder('utf-16le').decode(bytes.subarray(from)).replace(/\0+$/, '');
      if (s[0] !== '{') continue;
      const d = JSON.parse(s), r = fromJson(d);
      if (r) return r;
      if (typeof d.textEditValue === 'string') return toStyle({ text: d.textEditValue, runs: [{ at: 0, font: d.fontEditValue?.[0], size: num(d.fontSizeEditValue?.[0], 100) }], align: 'left' });
    } catch { /* try the next layout */ }
  }
  return null;
}

// Fill and stroke of an Essential Graphics shape. Only the layouts that name their fields are read exactly.
export function readAppearance(bytes) {
  if (!bytes || bytes.length < 12) return null;
  if (!isFlat(bytes)) {
    try {
      const d = JSON.parse(new TextDecoder('utf-16le').decode(bytes.subarray(8)).replace(/\0+$/, '')), found = {}, stack = [[d, 0]];
      while (stack.length) { const [o, depth] = stack.pop(); for (const [k, v] of Object.entries(o ?? {})) { if (v && typeof v === 'object') { if (depth < 8) stack.push([v, depth + 1]); if (Array.isArray(v.mParamValues)) found[k] ??= v.mParamValues[0]?.[1]; } else found[k] ??= v; } }
      if (found.mFillColor === undefined && found.mStrokeColor === undefined) return null;
      return { fill: found.mFillVisible === false ? null : packed(found.mFillColor), stroke: found.mStrokeVisible === true ? packed(found.mStrokeColor) : null, strokeWidth: num(found.mStrokeWidth), exact: true };
    } catch { return null; }
  }
  const f = new Flat(bytes), doc = f.table(f.at(12), 0), run = f.vector(doc, 0)[0] ?? null, s = f.table(run, 1) ?? f.table(doc, 0);
  const fill = f.color(s, 2) ?? f.color(doc, 2);
  return fill ? { fill, stroke: f.byte(s, 5) === 1 ? f.color(s, 4) : null, strokeWidth: f.float(s, 6), exact: false } : null;
}

// Drawn outlines, in fractions of the frame: [{ v, i, o, closed }] with handles relative to their point.
export function readPaths(bytes) {
  if (!bytes || bytes.length < 8) return null;
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), n = bytes.length, u = (at) => d.getUint32(at, true);
  const collect = (start, count, stride, skip) => {
    const p = { v: [], i: [], o: [], closed: true };
    for (let k = 0; k < count; k++) {
      const at = start + k * stride + skip, c = [0, 4, 8, 12, 16, 20].map((x) => d.getFloat32(at + x, true));
      if (!c.every((x) => Number.isFinite(x) && Math.abs(x) < 1e6)) return null;
      p.v.push([c[0], c[1]]); p.i.push([c[2] - c[0], c[3] - c[1]]); p.o.push([c[4] - c[0], c[5] - c[1]]);
    }
    return p;
  };
  if (u(0) === 0x6e696332 && n >= 16) {
    const count = u(12);
    if (count > 20000 || n < 16 + count * 32) return null;
    const p = collect(16, count, 32, 4);
    return p && count ? [p] : p ? [] : null;
  }
  if (u(0) !== 2) return null;
  const count = u(4);
  if (!count) return [];
  if (count <= 20000 && n === 8 + count * 28 + 1) { const p = collect(8, count, 28, 4); if (p) { p.closed = bytes[n - 1] !== 0; return [p]; } }
  const out = [];
  let at = 8;
  for (let k = 0; k < count && k < 2000; k++) {
    if (at + 13 > n) return null;
    const vertices = u(at + 9);
    at += 13;
    if (vertices > 20000 || at + vertices * 28 > n) return null;
    const p = collect(at, vertices, 28, 4);
    if (!p) return null;
    if (vertices) out.push(p);
    at += vertices * 28;
  }
  if (at < n) for (const p of out) p.closed = bytes[at] !== 0;
  return out;
}

const PRIMITIVES = { 1: 'rect', 7: 'pill', 16: 'rect' };
const HEAD = 'CompressedTitle';
export function isTitle(data) { if (!data || data.length < 40) return -1; for (let i = 0; i < 64 && i + HEAD.length < data.length; i++) { let k = 0; while (k < HEAD.length && data[i + k] === HEAD.charCodeAt(k)) k++; if (k === HEAD.length) return i; } return -1; }

// A title from the legacy titler: { size, items: [{ kind, x, y, w, h, rotate, fill, stroke, ... }] }, first item lowest.
export async function readTitle(data) {
  const at = isTitle(data);
  if (at < 0) return null;
  const { bytes } = await inflate(data.subarray(at + 16), 'deflate', 6e7);
  const root = parseXml(bytes), layout = root.get('InscriberLayouts/Layout');
  if (!layout) return null;
  const n = (node, path, or = 0) => { const v = Number(node?.value(path)); return Number.isFinite(v) && node?.value(path) !== '' ? v : or; };
  const shaders = new Map(layout.all('Shaders/Shader').map((s) => [s.value('cReference'), s]));
  const styles = new Map(layout.all('Styles/Style').map((s) => [s.attr('ID'), s]));
  const specs = new Map(layout.all('TextDescriptions/TextDescription').map((s) => [s.attr('Reference'), s.kid('TypeSpec')]));
  const paint = (ref) => {
    const s = shaders.get(ref);
    if (!s || s.value('shaderOn') === 'false') return null;
    const c = s.all('ColorSpec').find((k) => k.attr('index') === '0');
    return c ? { color: hex(n(c, 'red'), n(c, 'green'), n(c, 'blue')), opacity: 1 - clip(n(c, 'xpar') / 255, 0, 1) } : null;
  };
  const look = (ref) => {
    const s = styles.get(ref), shader = (id) => s?.all('ShaderList/ShaderRef').find((r) => r.attr('PainterNumber') === String(id))?.value('shaderRef');
    let fill = null, stroke = null, shadow = null;
    for (const f of s?.all('FragmentList/Fragment') ?? []) {
      if (f.value('fragmentOff') === 'true') continue;
      const mix = (f.value('painterMix') ?? '').trim().split(/\s+/).map(Number), type = n(f, 'eFragmentType'), size = n(f, 'size');
      if (f.value('isExtendedShadowFragment') === 'true') { const c = paint(shader(1015)) ?? { color: '#000000', opacity: 0.5 }; shadow = { ...c, distance: n(f, 'offset'), angle: n(f, 'angle'), blur: n(s, 'StyleBase/shadow_softness') }; continue; }
      const c = paint(shader(mix[0]));
      if (size > 0) stroke ??= { ...(c ?? { color: '#ffffff', opacity: 1 }), width: size };
      else if (type === 0 && f.value('annotation') === '65538') fill ??= c;
    }
    return { fill, stroke, shadow };
  };
  const items = [];
  for (const layer of layout.all('Layers/Layer')) {
    for (const o of layer.all('DrawPage/DrawObject')) {
      if (items.length > 2000) break;
      const g = o.kid('GraphicGeometry'), fillets = g?.kid('Fillets');
      items.push({ kind: PRIMITIVES[o.value('GraphicSpec/gPrimitive')] ?? 'other', id: n(o, 'BaseID/ID'), name: o.get('tagName/name')?.text ?? '', x: n(g, 'gCrsrX'), y: n(g, 'gCrsrY'), w: n(g, 'gSizeX'), h: n(g, 'gSizeY'), rotate: n(g, 'gRotate'), radius: Number(fillets?.attr('fillet0')) || 0, ...look(o.value('BaseID/styleRef')) });
    }
    for (const page of layer.all('TextPage')) for (const chain of page.kids) {
      if (items.length > 2000) break;
      const text = [...chain.walk()].filter((k) => k.name === 'TRString').map((k) => k.text).join('');
      if (!text) continue;
      const walkFirst = (name) => { for (const k of chain.walk()) if (k.name === name) return k; };
      const runs = [...chain.walk()].filter((k) => k.name === 'CharacterAttributes'), char = runs[0], spec = specs.get(char?.attr('TextRef')) ?? specs.values().next().value;
      const place = walkFirst('Position') ?? walkFirst('ChainProperty'), property = walkFirst('ChainProperty');
      items.push({ kind: 'text', text: text.replace(/\r\n?/g, '\n').replace(/\n$/, ''), x: n(place, 'x', n(property, 'Position/x')), y: n(place, 'y', n(property, 'Position/y')), w: n(property, 'Size/x'), h: n(property, 'Size/y'), rotate: n(property, 'rotateFixed'), align: walkFirst('Alignment')?.text.trim() ?? 'left', font: spec?.value('fifullName'), size: n(spec, 'size', 100), leading: n(spec, 'leading'), tracking: n(spec, 'txKern'), italic: n(spec, 'txSlant') > 0, ...look(char?.attr('StyleRef') ?? '') });
    }
  }
  return { size: [clip(n(layout, 'LayoutDimension/pXPIXELS', 1920), 1, 16384), clip(n(layout, 'LayoutDimension/pYLINES', 1080), 1, 16384)], items };
}
