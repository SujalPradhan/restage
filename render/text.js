// Text layers: layout of point and box text with mixed styles, and per-character animators.
import { bezier } from '../engine/core.js';
import { clamp, finite, vec, css, rgba, hex, lerp, join, drift, random, multiply, mapRect, outward, compose, RAD } from './math.js';
import { pointAt, lengthOf, clean } from './paths.js';

const ruler = document.createElement('canvas').getContext('2d');
const MAX_TEXT = 6000, MAX_UNITS = 3000;
// Letters in these scripts join up or change shape, so they move by word.
const JOINED = /[\u0590-\u08ff\u0900-\u0dff\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\ufb1d-\ufdff\ufe70-\ufeff]/;
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
const STRONG = /[\p{L}]/u;
const directionOf = (s) => (RTL.test(STRONG.exec(s)?.[0] ?? '') ? 'rtl' : 'ltr');
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' }), words = new Intl.Segmenter('en', { granularity: 'word' });
const NOTO = '"Noto Sans Arabic", "Noto Sans JP", "Noto Sans Devanagari"';
const quote = (s) => `"${String(s).replace(/["\\\n]/g, '')}"`;

export function fontFor(style, fonts) {
  const f = fonts?.[style.font], own = f?.status === 'supplied' || f?.status === 'local';
  const family = f?.use ?? style.family ?? 'Lato', weight = own ? 400 : f?.weight ?? style.weight ?? 400, slant = !own && (f?.italic ?? style.italic) ? 'italic ' : '';
  return { prefix: `${slant}${weight} `, families: `${quote(family)}, ${NOTO}, ${f?.fallback ?? 'sans-serif'}`, widen: finite(f?.widen, 1) || 1 };
}

const capital = (s, caps) => (caps ? s.toLocaleUpperCase() : s);
// Fonts whose letters are built from overlapping parts, which must not show in outlined text.
const OVERLAPPING = /^"?(Montserrat|Noto Sans)/;
function dress(style, fonts) {
  const size = clamp(finite(style.size, 40), 0.1, 20000), f = fontFor(style, fonts), small = style.script ? 0.583 : 1;
  const px = size * small;
  return {
    font: `${f.prefix}${px}px ${f.families}`, size, px, spacing: (finite(style.tracking) / 1000) * px,
    sx: (finite(style.scaleX, 100) / 100) * f.widen || 1, sy: finite(style.scaleY, 100) / 100 || 1,
    lift: finite(style.baselineShift) + (style.script === 'super' ? size * 0.333 : style.script === 'sub' ? -size * 0.333 : 0),
    leading: style.leading === null || style.leading === undefined ? size * finite(style.autoLeading, 1.2) : finite(style.leading, size * 1.2),
    fill: style.fill, stroke: style.stroke && finite(style.strokeWidth) > 0 ? style.stroke : null, strokeWidth: finite(style.strokeWidth), strokeOver: style.strokeOver !== false,
    caps: style.caps, justify: style.justify, overlaps: OVERLAPPING.test(f.families),
  };
}
export function prepareContext(ctx, d, direction) {
  ctx.font = d.font; ctx.letterSpacing = `${d.spacing}px`; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.direction = direction; ctx.fontKerning = 'auto';
}
const widths = new Map();
function measure(text, d, direction) {
  const key = `${d.font}|${d.spacing}|${direction}|${text}`;
  let m = widths.get(key);
  if (!m) {
    prepareContext(ruler, d, direction);
    const r = ruler.measureText(text);
    m = { w: r.width, l: -r.actualBoundingBoxLeft, r: r.actualBoundingBoxRight, a: r.actualBoundingBoxAscent, d: r.actualBoundingBoxDescent };
    if (widths.size > 20000) widths.clear();
    widths.set(key, m);
  }
  return m;
}
// Fonts that arrive after the first layout change every width.
export function forgetMeasures() { widths.clear(); }

// Height of a lower-case d, which sets the first baseline inside a text box.
const topOf = (d) => measure('d', { ...d, spacing: 0 }, 'ltr').a * d.sy;

function lay(doc, fonts, scale) {
  const text = String(doc.text ?? '').slice(0, MAX_TEXT), base = { ...doc, size: finite(doc.size, 40) * scale, leading: doc.leading == null ? null : doc.leading * scale, baselineShift: finite(doc.baselineShift) * scale };
  const spans = [], runs = (doc.runs ?? []).filter((r) => r.to > r.from).sort((a, b) => a.from - b.from);
  let at = 0;
  for (const r of runs) {
    const from = Math.max(at, r.from), to = Math.min(text.length, r.to);
    if (to <= from) continue;
    if (from > at) spans.push([at, from, base]);
    const own = { ...base, ...r };
    if (r.size !== undefined) own.size = r.size * scale;
    if (r.leading != null) own.leading = r.leading * scale;
    if (r.baselineShift !== undefined) own.baselineShift = finite(r.baselineShift) * scale;
    spans.push([from, to, own]); at = to;
  }
  if (at < text.length || !spans.length) spans.push([at, text.length, base]);
  const looks = spans.map(([from, to, s]) => ({ from, to, d: dress(s, fonts) }));
  const box = Array.isArray(doc.box) && doc.box.length === 4 ? doc.box.map((n) => finite(n)) : null;
  const indent = finite(doc.startIndent) + 0, room = box ? Math.max(1, box[2] - indent - finite(doc.endIndent)) : Infinity;
  const slice = (from, to) => {
    const out = [];
    for (const l of looks) { const a = Math.max(from, l.from), b = Math.min(to, l.to); if (b > a) out.push({ from: a, to: b, d: l.d }); }
    return out;
  };
  const widthOf = (from, to, dir) => slice(from, to).reduce((w, p) => w + measure(capital(text.slice(p.from, p.to), p.d.caps), p.d, dir).w * p.d.sx, 0);

  const lines = [];
  let start = 0;
  for (const para of text.split(/\n|\u0003/)) {
    const end = start + para.length, dir = doc.direction ?? directionOf(para), first = lines.length, firstIndent = box ? finite(doc.firstIndent) : 0;
    if (!box) lines.push({ from: start, to: end, dir });
    else {
      let from = start, pen = start;
      const units = [];
      for (const { segment, index } of words.segment(para)) {
        const last = units[units.length - 1];
        if (last && /^[\p{P}\u3001\u3002]+$/u.test(segment) && !/\s$/.test(last.s) && !/^[\p{Ps}\p{Pi}]/u.test(segment)) { last.s += segment; last.to += segment.length; } else units.push({ s: segment, from: start + index, to: start + index + segment.length });
      }
      for (const u of units) {
        const wide = () => widthOf(from, u.to, dir) + (lines.length === first ? firstIndent : 0) > room + 0.5;
        if (/^\s+$/.test(u.s)) { pen = u.to; continue; }
        if (pen > from && u.from > from && wide()) { lines.push({ from, to: u.from, dir }); from = u.from; }
        // A word wider than the box breaks inside.
        if (wide() && lines.length < 2000) for (const g of graphemes.segment(u.s)) { const p = u.from + g.index; if (p > from && widthOf(from, p + g.segment.length, dir) > room + 0.5) { lines.push({ from, to: p, dir }); from = p; } }
        pen = u.to;
      }
      lines.push({ from, to: end, dir });
    }
    lines[lines.length - 1].last = true;
    lines[first].first = true;
    start = end + 1;
  }

  let y = 0, hidden = 0;
  lines.forEach((l, n) => {
    let to = l.to; if (box) while (to > l.from && /\s/.test(text[to - 1])) to--;
    l.pieces = slice(l.from, to).map((p) => ({ ...p, text: capital(text.slice(p.from, p.to), p.d.caps) }));
    const look = l.pieces.length ? l.pieces.map((p) => p.d) : [looks.find((k) => l.from >= k.from && l.from <= k.to)?.d ?? looks[0].d];
    l.leading = Math.max(...look.map((d) => d.leading));
    if (n === 0) y = finite(doc.shift) + (box ? box[1] + Math.max(...look.map(topOf)) : 0); else y += l.leading + (l.first ? finite(doc.spaceBefore) + finite(doc.spaceAfter) : 0);
    l.y = y;
    l.hidden = !!box && n > 0 && y > box[1] + box[3] + 1;
    if (l.hidden) hidden++;
    let w = 0;
    for (const p of l.pieces) { p.m = measure(p.text, p.d, l.dir); p.w = p.m.w * p.d.sx; w += p.w; }
    l.width = w;
    const just = look[0].justify ?? doc.justify ?? 'left', extra = l.first && box ? finite(doc.firstIndent) : 0, from = box ? box[0] + indent + extra : 0, space = box ? room - extra : 0;
    const full = box && /^justify/.test(just) && (!l.last || just === 'justifyAll') && l.pieces.length > 0, side = full ? 'left' : /right$/i.test(just) ? 'right' : /center$/i.test(just) ? 'center' : 'left';
    const gaps = full ? l.pieces.reduce((c, p) => c + (p.text.match(/\s/g)?.length ?? 0), 0) : 0;
    l.stretch = gaps && space > w ? (space - w) / gaps : 0;
    l.x = side === 'right' ? from + space - w : side === 'center' ? from + (space - w) / 2 : from;
    if (l.stretch) l.x = from;
    let x = l.x;
    for (const p of l.dir === 'rtl' ? [...l.pieces].reverse() : l.pieces) { p.x = x; x += p.w + (p.text.match(/\s/g)?.length ?? 0) * l.stretch; }
  });
  return { text, lines, box, hidden, scale, width: Math.max(0, ...lines.map((l) => l.width)), height: (lines[lines.length - 1]?.y ?? 0) - (lines[0]?.y ?? 0) };
}

const layouts = new WeakMap(), loose = new Map();
export function layout(doc, fonts, scale = 1, fresh = false) {
  let by = layouts.get(doc);
  if (!by || by.fonts !== fonts) layouts.set(doc, by = { fonts, map: new Map() });
  let r = by.map.get(scale);
  if (!r) {
    const key = fresh ? `${scale}|${JSON.stringify(doc)}` : null;
    r = key && loose.get(key)?.fonts === fonts ? loose.get(key).r : lay(doc, fonts, scale);
    if (key) { if (loose.size > 300) loose.clear(); loose.set(key, { fonts, r }); }
    by.map.set(scale, r);
  }
  return r;
}

// Splits a layout into the pieces that animators move, with the counts selectors need.
const split = new WeakMap();
function unitsOf(L) {
  let r = split.get(L);
  if (r) return r;
  const units = [], total = { characters: 0, charactersNoSpaces: 0, words: 0, lines: 0 };
  let inWord = false;
  L.lines.forEach((l) => {
    const line = total.lines++; let word = -1; inWord = false;
    const lineUnits = [];
    for (const p of l.pieces) {
      const joined = JOINED.test(p.text), parts = joined ? p.text.split(/(\s+)/).filter(Boolean) : [...graphemes.segment(p.text)].map((g) => g.segment);
      let done = '', gaps = 0;
      for (const s of parts) {
        if (units.length >= MAX_UNITS) break;
        const space = /^\s+$/.test(s), n = joined ? [...graphemes.segment(s)].length : 1, before = done ? measure(done, p.d, l.dir).w * p.d.sx : 0;
        done += s;
        // Kerning moves a character towards the one before it.
        const upTo = measure(done, p.d, l.dir).w * p.d.sx, w = l.dir === 'rtl' ? upTo - before : measure(s, p.d, l.dir).w * p.d.sx;
        if (space) inWord = false; else if (!inWord) { inWord = true; word = total.words++; }
        const x = l.dir === 'rtl' ? p.x + p.w - before - w : p.x + upTo - w + gaps * l.stretch;
        const u = { text: s, space, d: p.d, x, y: l.y, w, dir: l.dir, line, word, char: total.characters, solid: total.charactersNoSpaces, count: n, hidden: l.hidden };
        total.characters += n; if (space) gaps++; else total.charactersNoSpaces += n;
        units.push(u); lineUnits.push(u);
      }
    }
    // The line break counts as a character, as it does in After Effects.
    if (l !== L.lines[L.lines.length - 1]) total.characters++;
  });
  split.set(L, r = { units, total });
  return r;
}

const BASIS = { characters: ['char', 'characters'], charactersNoSpaces: ['solid', 'charactersNoSpaces'], words: ['word', 'words'], lines: ['line', 'lines'] };
const shuffled = new Map();
function order(n, seed) {
  const key = `${n}|${seed}`;
  if (!shuffled.has(key)) { if (shuffled.size > 200) shuffled.clear(); shuffled.set(key, Array.from({ length: n }, (_, k) => k).map((k) => [random(k, seed, 7), k]).sort((a, b) => a[0] - b[0]).map((p) => p[1])); }
  return shuffled.get(key);
}
function eased(x, low, high) {
  const lo = clamp(low / 100, -1, 1), hi = clamp(high / 100, -1, 1);
  if (!lo && !hi) return x;
  return bezier(x, lo > 0 ? lo : 0, lo > 0 ? 0 : -lo, hi > 0 ? 1 - hi : 1, hi > 0 ? 1 : 1 + hi);
}

function rangeAmount(s, get) {
  const n = (v, d) => finite(get(v), d), index = s.units === 'index';
  return (k, total) => {
    const unit = index ? 1 : total / 100, off = n(s.offset, 0) * unit;
    let a = n(s.start, 0) * unit, b = n(s.end, index ? total : 100) * unit;
    if (a > b) [a, b] = [b, a];
    a += off; b += off;
    const span = b - a, shape = s.shape ?? 'square', mid = clamp((k + 0.5 - a) / (span || 1e-9));
    let v;
    if (shape === 'square') {
      v = clamp(Math.min(k + 1, b) - Math.max(k, a));
      const soft = clamp(n(s.smoothness, 100) / 100), edge = 0.5 - soft / 2;
      if (soft < 1) v = v <= edge ? 0 : v >= 1 - edge ? 1 : (v - edge) / Math.max(soft, 1e-6);
    } else if (shape === 'rampUp') v = span ? eased(mid, n(s.easeLow, 0), n(s.easeHigh, 0)) : +(k >= b);
    else if (shape === 'rampDown') v = span ? eased(1 - mid, n(s.easeLow, 0), n(s.easeHigh, 0)) : +(k < a);
    else if (!span || k + 1 <= a || k >= b) v = 0;
    else if (shape === 'triangle') v = eased(1 - Math.abs(mid * 2 - 1), n(s.easeLow, 0), n(s.easeHigh, 0));
    else if (shape === 'round') v = eased(Math.sqrt(Math.max(0, 1 - (mid * 2 - 1) ** 2)), n(s.easeLow, 0), n(s.easeHigh, 0));
    else v = eased((1 - Math.cos(mid * 2 * Math.PI)) / 2, n(s.easeLow, 0), n(s.easeHigh, 0));
    return v * (n(s.amount, 100) / 100);
  };
}

function selectorAmount(s, get, t, extra) {
  const [field, count] = BASIS[s.by] ?? BASIS.characters;
  if (s.type === 'wiggly' || s.type === 'wiggle') {
    const max = finite(get(s.max ?? s.maxAmount), 100) / 100, min = finite(get(s.min ?? s.minAmount), -100) / 100, rate = finite(get(s.speed ?? s.wigglesPerSecond), 2), near = clamp(finite(get(s.correlation), 50) / 100), lock = !!s.lock || !!s.lockDimensions, seed = finite(get(s.seed ?? s.randomSeed)), phase = finite(get(s.temporalPhase)) / 360, across = finite(get(s.spatialPhase)) / 360;
    return (u) => { const at = u[field] * (1 - near) + across, x = t * rate + phase; return [0, 1, 2].map((d) => { const k = clamp(drift(x, 0, seed, lock ? 0 : d) * near + drift(x + at * 13.7, Math.floor(at * 8) + 1, seed, lock ? 0 : d) * (1 - near), -1, 1) * 0.5 + 0.5; return lerp(min, max, k); }); };
  }
  if (s.type === 'amount' || s.type === 'expression') {
    return (u, total, before) => {
      const v = extra?.(s, u[field] + 1, total[count], before) ?? get(s.amount), a = Array.isArray(v) ? v.map((x) => finite(x) / 100) : [finite(v, 100) / 100];
      return [a[0], a[1] ?? a[0], a[2] ?? a[0]];
    };
  }
  const f = rangeAmount(s, get), seed = finite(get(s.seed ?? s.randomSeed));
  return (u, total) => {
    const n = total[count], pick = (k) => (s.random || s.randomize ? order(n, seed)[k] ?? k : k);
    let v = 0;
    if (field === 'char' || field === 'solid') { const c = Math.min(u.count, 64); for (let k = 0; k < c; k++) v += f(pick(u[field] + k), n); v /= c; } else v = u[field] < 0 ? 0 : f(pick(u[field]), n);
    return [v, v, v];
  };
}
const MODES = {
  add: (a, b) => clamp(a + b, -1, 1), subtract: (a, b) => clamp(a - b, -1, 1), intersect: (a, b) => a * b, min: Math.min, max: Math.max, difference: (a, b) => Math.abs(a - b),
};

const mixColor = (a, b, k) => { const p = rgba(a ?? '#000000'), q = rgba(b); return hex(p.map((x, n) => lerp(x, q[n], clamp(k)))); };

// Returns the drawable pieces of a text at a moment: whole runs when nothing moves, single characters when something does.
export function pose(L, animators, get, t, extra, more) {
  const active = (animators ?? []).filter((a) => a.enabled !== false && a.props && Object.keys(a.props).length);
  const whole = () => L.lines.flatMap((l) => {
    if (l.hidden) return [];
    if (!l.stretch) return l.pieces.map((p) => ({ text: p.text, d: p.d, x: p.x, y: l.y, w: p.w, dir: l.dir }));
    return unitsOf(L).units.filter((u) => u.line === L.lines.indexOf(l) && !u.space);
  });
  if (!active.length) return whole();
  const { units, total } = unitsOf(L), states = units.map(() => null);
  let changed = false;
  for (const a of active) {
    const p = {}; for (const [k, v] of Object.entries(a.props)) p[k] = get(v);
    const sel = (a.selectors ?? []).filter((s) => s && s.enabled !== false).map((s) => ({ s, f: selectorAmount(s, get, t, extra), mode: MODES[s.mode] ?? (s.type === 'range' || !s.type ? MODES.add : MODES.intersect) }));
    units.forEach((u, n) => {
      if (u.hidden) return;
      let k = null;
      for (const { f, mode, s } of sel) { const v = f(u, total, k ?? [1, 1, 1]); k = k ? k.map((x, d) => mode(x, v[d])) : s.mode === 'subtract' ? v.map((x) => 1 - x) : v; }
      k ??= [1, 1, 1];
      if (!k[0] && !k[1] && !k[2]) return;
      changed = true;
      const st = states[n] ??= { pos: [0, 0, 0], anchor: [0, 0], scale: [1, 1], rotation: 0, tilt: [0, 0], skew: 0, skewAxis: 0, opacity: 1, inside: 1, edge: 1, track: 0, blur: 0, line: 0, grow: 0 };
      if (p.position !== undefined) { const v = vec(p.position, [0, 0, 0]); for (let d = 0; d < 3; d++) st.pos[d] += v[d] * k[d]; }
      if (p.anchor !== undefined) { const v = vec(p.anchor, [0, 0]); st.anchor[0] += v[0] * k[0]; st.anchor[1] += v[1] * k[1]; }
      if (p.scale !== undefined) { const v = vec(p.scale, [100, 100]); st.scale[0] *= 1 + (v[0] / 100 - 1) * k[0]; st.scale[1] *= 1 + (v[1] / 100 - 1) * k[1]; }
      st.rotation += (finite(p.rotation) + finite(p.rotationZ)) * k[0];
      if (p.rotationX !== undefined) st.tilt[0] += finite(p.rotationX) * k[0];
      if (p.rotationY !== undefined) st.tilt[1] += finite(p.rotationY) * k[0];
      if (p.skew !== undefined) { st.skew += finite(p.skew) * k[0]; st.skewAxis += finite(p.skewAxis) * k[0]; }
      if (p.opacity !== undefined) st.opacity *= clamp(1 + (finite(p.opacity, 100) / 100 - 1) * k[0]);
      if (p.fillOpacity !== undefined) st.inside *= clamp(1 + (finite(p.fillOpacity, 100) / 100 - 1) * k[0]);
      if (p.strokeOpacity !== undefined) st.edge *= clamp(1 + (finite(p.strokeOpacity, 100) / 100 - 1) * k[0]);
      if (p.tracking !== undefined) st.track += finite(p.tracking) * u.d.sx * k[0] * u.count;
      if (p.lineSpacing !== undefined) st.line += vec(p.lineSpacing, [0, 0])[1] * k[0];
      if (p.blur !== undefined) st.blur = Math.max(st.blur, Math.max(...vec(p.blur, [0, 0])) * k[0]);
      if (p.fill !== undefined) st.fill = mixColor(st.fill ?? u.d.fill, p.fill, k[0]);
      if (p.stroke !== undefined) st.stroke = mixColor(st.stroke ?? u.d.stroke ?? p.stroke, p.stroke, k[0]);
      if (p.strokeWidth !== undefined) st.grow += finite(p.strokeWidth) * k[0];
      if (p.charOffset) st.offset = (st.offset ?? 0) + Math.round(finite(p.charOffset) * k[0]);
      if (p.charValue && k[0] > 0.5) st.value = Math.round(finite(p.charValue));
    });
  }
  if (!changed) return whole();

  // Extra tracking pushes the following characters along; aligned lines stay where they are anchored.
  const pushed = new Map(), drop = new Map(); let down = 0;
  L.lines.forEach((l, n) => {
    let sum = 0, tallest = 0; const mine = [];
    units.forEach((u, i) => { if (u.line === n) { mine.push(i); tallest = Math.max(tallest, states[i]?.line ?? 0); sum += states[i]?.track ?? 0; } });
    if (n) down += tallest;
    const just = l.pieces[0]?.d.justify ?? 'left'; let x = /right/i.test(just) ? -sum : /center/i.test(just) ? -sum / 2 : 0;
    for (const i of mine) { pushed.set(i, x); x += states[i]?.track ?? 0; }
    drop.set(n, down);
  });
  const spans = {}, by = { word: 'words', line: 'lines', all: 'all' }[more?.group] ?? 'characters';
  if (by !== 'characters') units.forEach((u) => { const id = by === 'words' ? u.word : by === 'lines' ? u.line : 0, s = spans[id] ??= [Infinity, -Infinity]; s[0] = Math.min(s[0], u.x); s[1] = Math.max(s[1], u.x + u.w); });
  const align = vec(more?.align === undefined ? undefined : get(more.align), [0, 0]);
  return units.flatMap((u, n) => {
    if (u.hidden || u.space) return [];
    const st = states[n], dx = pushed.get(n), dy = drop.get(u.line);
    if (!st) return [{ text: u.text, d: u.d, x: u.x + dx, y: u.y + dy, w: u.w, dir: u.dir }];
    if (st.opacity <= 0.001) return [];
    let text = u.text;
    if (st.value) text = String.fromCodePoint(clamp(st.value, 32, 0x10ffff));
    else if (st.offset) text = shiftChar(text, st.offset);
    const span = spans[by === 'words' ? u.word : by === 'lines' ? u.line : 0], cx = (span ? (span[0] + span[1]) / 2 : u.x + u.w / 2) + (align[0] / 100) * u.w + dx, cy = u.y + dy + (align[1] / 100) * u.d.px;
    const far = st.pos[2] ? 1 / Math.max(0.05, 1 + st.pos[2] / 2666) : 1, scale = [st.scale[0] * far * Math.cos(st.tilt[1] * RAD) * 100, st.scale[1] * far * Math.cos(st.tilt[0] * RAD) * 100];
    const m = compose({ anchor: [cx + st.anchor[0], cy + st.anchor[1]], position: [cx + st.pos[0], cy + st.pos[1]], scale, rotation: st.rotation, skew: st.skew, skewAxis: st.skewAxis });
    return [{ text, d: u.d, x: u.x + dx, y: u.y + dy, w: u.w, dir: u.dir, m, alpha: st.opacity, fill: st.fill, stroke: st.stroke, grow: st.grow, inside: st.inside, edge: st.edge, blur: st.blur }];
  });
}
function shiftChar(s, by) {
  const c = s.codePointAt(0);
  for (const [lo, n] of [[65, 26], [97, 26], [48, 10]]) if (c >= lo && c < lo + n) return String.fromCodePoint(lo + ((((c - lo + by) % n) + n) % n));
  return s;
}

// Moves the pieces onto a curve. Characters keep their order and turn with the curve.
export function follow(L, path, raw, get) {
  const p = clean(raw); if (!p || p.v.length < 2) return null;
  const { units } = unitsOf(L), { total } = lengthOf(p), just = L.lines[0]?.pieces[0]?.d.justify ?? 'left', line = L.lines[0], back = !!get(path.reverse), upright = path.perpendicular === undefined ? true : !!get(path.perpendicular);
  const first = finite(get(path.first)), last = finite(get(path.last)), room = total + last - first;
  const from = first + (/right/i.test(just) ? room - line.width : /center/i.test(just) ? (room - line.width) / 2 : 0) - line.x;
  return units.filter((u) => u.line === 0 && !u.space).map((u) => {
    const d = from + u.x + u.w / 2, q = pointAt(p, back ? total - d : d), a = upright ? q.angle + (back ? Math.PI : 0) : 0, c = Math.cos(a), s = Math.sin(a), cx = u.x + u.w / 2;
    return { text: u.text, d: u.d, x: u.x, y: u.y, w: u.w, dir: u.dir, m: [c, s, -s, c, q.x - c * cx + s * u.y, q.y - s * cx - c * u.y] };
  });
}

export function boundsOfPose(pieces, ink = false) {
  let box = null;
  for (const p of pieces) {
    const k = measure(p.text, p.d, p.dir), edge = p.d.stroke || p.grow ? (p.d.strokeWidth + (p.grow ?? 0)) / 2 : 0, y = p.y - p.d.lift, pad = ink ? 0 : p.d.px * 0.12 + (p.blur ?? 0) * 1.5;
    if (ink && !/\S/.test(p.text)) continue;
    let r = [p.x + k.l * p.d.sx - edge - pad, y - k.a * p.d.sy - edge - pad, p.x + k.r * p.d.sx + edge + pad, y + k.d * p.d.sy + edge + pad];
    if (p.m) r = mapRect(p.m, r);
    box = join(box, r);
  }
  return box;
}

// The box behind a text: around all lines, with the same room on every side.
export function panelOf(pieces, { color, opacity, pad, radius }) {
  let box = null;
  for (const p of pieces) { const y = p.y - p.d.lift, r = [p.x, y - p.d.px * 0.95 * p.d.sy, p.x + p.w, y + p.d.px * 0.25 * p.d.sy]; box = join(box, p.m ? mapRect(p.m, r) : r); }
  const room = clamp(finite(pad), 0, 4000);
  return { rect: [box[0] - room, box[1] - room, box[2] + room, box[3] + room], color: color ?? '#000000', opacity: clamp(finite(opacity, 100) / 100), radius: clamp(finite(radius), 0, 4000) };
}
export function paintPanel(ctx, { rect: [x0, y0, x1, y1], color, opacity, radius }, tint) {
  const alpha = ctx.globalAlpha;
  ctx.globalAlpha = alpha * opacity; ctx.fillStyle = tint ?? css(color);
  ctx.beginPath(); ctx.roundRect(x0, y0, x1 - x0, y1 - y0, Math.min(radius, (x1 - x0) / 2, (y1 - y0) / 2)); ctx.fill();
  ctx.globalAlpha = alpha;
}

// Outlines a letter and removes what lies inside it.
let scratch;
function outline(ctx, p, m, color, width) {
  const k = measure(p.text, p.d, p.dir), r = outward(mapRect(m, [k.l - width * 2, -k.a - width * 2, k.r + width * 2, k.d + width * 2])), [x, y] = r, w = r[2] - x, h = r[3] - y;
  if (!(w > 0 && h > 0) || w > 4096 || h > 4096) return false;
  scratch ??= document.createElement('canvas').getContext('2d');
  const s = scratch, { canvas } = s;
  if (canvas.width < w || canvas.height < h) { canvas.width = Math.max(canvas.width, w); canvas.height = Math.max(canvas.height, h); } else { s.setTransform(1, 0, 0, 1, 0, 0); s.clearRect(0, 0, w, h); }
  prepareContext(s, p.d, p.dir);
  s.setTransform(m[0], m[1], m[2], m[3], m[4] - x, m[5] - y);
  s.strokeStyle = color; s.lineWidth = width; s.lineJoin = 'miter'; s.miterLimit = 4; s.strokeText(p.text, 0, 0);
  s.globalCompositeOperation = 'destination-out'; s.fillStyle = '#000'; s.fillText(p.text, 0, 0); s.globalCompositeOperation = 'source-over';
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(canvas, 0, 0, w, h, x, y, w, h); ctx.restore();
  return true;
}

export function paintText(ctx, pieces, base, tint, note) {
  let last = null, dir = null;
  const alpha = ctx.globalAlpha;
  for (const p of pieces) {
    const { d } = p;
    if (!/\S/.test(p.text)) continue;
    if (last !== d || dir !== p.dir) { prepareContext(ctx, d, p.dir); last = d; dir = p.dir; }
    let m = p.m ? multiply(base, p.m) : base;
    m = multiply(m, [d.sx, 0, 0, d.sy, p.x, p.y - d.lift]);
    ctx.setTransform(...m);
    const shown = alpha * (p.alpha ?? 1);
    const fill = tint ?? p.fill ?? d.fill, stroke = p.stroke ?? d.stroke, wide = Math.max(0, d.strokeWidth * (d.stroke || p.stroke ? 1 : 0) + (p.grow ?? 0));
    if (p.blur > 0.2) { if ('filter' in ctx) ctx.filter = `blur(${(p.blur * 0.3 * Math.hypot(m[0], m[1])).toFixed(2)}px)`; else note?.('text-blur', 'Blur on single letters is not drawn in this browser'); }
    const line = () => { if (stroke && wide > 0 && p.edge !== 0) { ctx.globalAlpha = shown * (p.edge ?? 1); if (d.overlaps && outline(ctx, p, m, tint ?? css(stroke), fill && p.inside !== 0 ? wide : wide * 1.6)) return; ctx.strokeStyle = tint ?? css(stroke); ctx.lineWidth = wide; ctx.lineJoin = 'miter'; ctx.miterLimit = 4; ctx.setLineDash([]); ctx.strokeText(p.text, 0, 0); } };
    if (!d.strokeOver) line();
    if (fill && p.inside !== 0) { ctx.globalAlpha = shown * (p.inside ?? 1); ctx.fillStyle = tint ?? css(fill); ctx.fillText(p.text, 0, 0); }
    if (d.strokeOver) line();
    if (p.blur > 0.2 && 'filter' in ctx) ctx.filter = 'none';
  }
  ctx.globalAlpha = alpha;
}
export const strokes = (pieces) => pieces.some((p) => p.d.stroke || p.stroke || p.grow);
