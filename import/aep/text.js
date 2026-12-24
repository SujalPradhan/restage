import { readCos, dig } from './cos.js';

const ALIGN = ['left', 'right', 'center', 'justifyLeft', 'justifyRight', 'justifyCenter', 'justifyAll'];
const CAPS = ['', 'small', 'all', 'allSmall'];
const num = (x, rest) => typeof x === 'number' ? x : rest;
const flag = (x, rest) => typeof x === 'boolean' ? x : rest;
const list = x => Array.isArray(x) ? x : [];
const paint = p => { const c = list(dig(p, '0', '1')); return c.length >= 4 ? [num(c[1], 0), num(c[2], 0), num(c[3], 0), num(c[0], 1)] : null; };

function charStyle(s, fonts) {
  return {
    font: fonts[num(s?.[0], 0)] ?? '', size: num(s?.[1], 12), bold: flag(s?.[2], false), italic: flag(s?.[3], false),
    autoLeading: flag(s?.[4], true), leading: num(s?.[5], 0), scaleX: num(s?.[6], 1), scaleY: num(s?.[7], 1),
    tracking: num(s?.[8], 0), baselineShift: num(s?.[9], 0), kern: num(s?.[11], 1), caps: num(s?.[12], 0), baseline: num(s?.[13], 0),
    ligature: flag(s?.[18], true), tsume: num(s?.[36], 0), noBreak: flag(s?.[52], false),
    fill: paint(s?.[53]), stroke: paint(s?.[54]), hasFill: flag(s?.[56], true), hasStroke: flag(s?.[57], false),
    strokeOver: flag(s?.[58], true), strokeWidth: num(s?.[63], 1),
  };
}

function paraStyle(s) {
  return {
    align: ALIGN[num(s?.[0], 0)] || 'left', firstIndent: num(s?.[1], 0), startIndent: num(s?.[2], 0), endIndent: num(s?.[3], 0),
    before: num(s?.[4], 0), after: num(s?.[5], 0), autoLeading: num(s?.[7], 1.2), rtl: num(s?.[33], 0) === 1,
  };
}

const spans = (runs, key, read) => {
  let at = 0;
  return list(runs).map(r => { const from = at; at += Math.max(0, num(dig(r, '1'), 0)); return { from, to: at, ...read(dig(r, '0', '0', key)) }; });
};

function readDoc(doc, fonts) {
  const body = dig(doc, '0');
  const raw = dig(body, '0');
  let text = typeof raw === 'string' ? raw : '';
  if (text.endsWith('\r')) text = text.slice(0, -1);
  return {
    text: text.replace(/\r\n?/g, '\n'),
    chars: spans(dig(body, '6', '0'), '6', s => charStyle(s, fonts)),
    paras: spans(dig(body, '5', '0'), '5', paraStyle),
  };
}

// Reads every document of a text layer; `fonts` receives the PostScript names used.
export function readTexts(bytes, fonts) {
  const data = readCos(bytes);
  for (const f of list(dig(data, '0', '1', '0'))) {
    const name = dig(f, '0', '0', '0');
    fonts.push(typeof name === 'string' ? name : '');
  }
  const frame = dig(data, '0', '8', '0', 0, '0') ?? null, c = list(dig(frame, '1', '0')).map(x => num(x, 0));
  const shared = { vertical: num(dig(frame, '2', '1'), 0) };
  if (c.length >= 14) shared.box = [c[0], c[1], Math.abs(c[12] - c[0]), Math.abs(c[13] - c[1])];
  return list(dig(data, '1', '1')).map(d => ({ ...readDoc(d, fonts), ...shared }));
}

const WEIGHTS = [[/extra ?light|ultra ?light/i, 200], [/semi ?bold|demi/i, 600], [/extra ?bold|ultra ?bold|heavy/i, 800], [/thin|hairline/i, 100], [/light/i, 300], [/medium/i, 500], [/black|poster/i, 900], [/bold/i, 700]];

// Family, style and weight as far as a PostScript name tells them.
export function fontOf(name) {
  const cut = name.indexOf('-'), base = cut < 0 ? name : name.slice(0, cut), style = cut < 0 ? '' : name.slice(cut + 1);
  const family = base.replace(/(?:PS)?MT$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').trim() || base;
  const weight = WEIGHTS.find(([re]) => re.test(style))?.[1] ?? 400;
  return { font: name, family, style: style.replace(/(?:PS)?MT$/, '').replace(/([a-z])([A-Z])/g, '$1 $2') || 'Regular', weight, italic: /ital|obli/i.test(style) || /It$/.test(style) };
}

function flat(c, p, hex, round) {
  const f = fontOf(c.font), out = { font: f.font, family: f.family, style: f.style, weight: c.bold && f.weight < 700 ? 700 : f.weight };
  if (f.italic || c.italic) out.italic = true;
  out.size = round(c.size);
  out.leading = c.autoLeading ? null : round(c.leading);
  out.tracking = round(c.tracking);
  if (c.hasFill && c.fill) out.fill = hex(c.fill);
  if (c.hasStroke && c.stroke) { out.stroke = hex(c.stroke); out.strokeWidth = round(c.strokeWidth); out.strokeOver = c.strokeOver; }
  out.baselineShift = round(c.baselineShift);
  if (c.scaleX !== 1) out.scaleX = round(c.scaleX * 100);
  if (c.scaleY !== 1) out.scaleY = round(c.scaleY * 100);
  if (c.caps) out.caps = CAPS[c.caps] || '';
  if (c.baseline === 1) out.script = 'super';
  if (c.baseline === 2) out.script = 'sub';
  if (p && p.autoLeading !== 1.2) out.autoLeading = round(p.autoLeading);
  return out;
}

const KEEP = new Set(['from', 'to']);
const changed = (a, b) => {
  const out = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!KEEP.has(k) && a[k] !== b[k]) out[k] = b[k] ?? null;
  return out;
};

// A document as the TextStyle the scene format uses.
export function textStyle(doc, hex, round) {
  const chars = doc.chars.length ? doc.chars : [{ from: 0, to: doc.text.length, ...charStyle(null, ['']) }], para = doc.paras[0] || paraStyle(null);
  const base = flat(chars[0], para, hex, round), length = doc.text.length;
  const out = { text: doc.text, ...base, justify: para.align };
  if (doc.box) out.box = doc.box.map(round);
  if (para.rtl) out.direction = 'rtl';
  if (doc.vertical) out.vertical = true;
  for (const [key, from] of [['firstIndent', 'firstIndent'], ['startIndent', 'startIndent'], ['endIndent', 'endIndent'], ['spaceBefore', 'before'], ['spaceAfter', 'after']]) if (para[from]) out[key] = round(para[from]);
  const runs = [], cuts = [...new Set([...chars, ...doc.paras].flatMap(r => [r.from, r.to]))].filter(x => x < length).sort((a, b) => a - b);
  let c = 0, p = 0;
  cuts.forEach((from, i) => {
    const to = cuts[i + 1] ?? length;
    while (c + 1 < chars.length && chars[c].to <= from) c++;
    while (p + 1 < doc.paras.length && doc.paras[p].to <= from) p++;
    const diff = changed(base, flat(chars[c], doc.paras[p] || para, hex, round));
    if (doc.paras[p] && doc.paras[p].align !== para.align) diff.justify = doc.paras[p].align;
    const last = runs[runs.length - 1];
    if (last && last.to === from && JSON.stringify(last.diff) === JSON.stringify(diff)) last.to = to;
    else runs.push({ from, to, diff });
  });
  const real = runs.filter(r => Object.keys(r.diff).length);
  if (real.length) out.runs = real.map(r => ({ from: r.from, to: r.to, ...r.diff }));
  return out;
}
