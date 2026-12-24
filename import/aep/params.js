import { readName, readCurves } from './props.js';
import { NAMES, RENAMED } from './tables.js';

// Effect parameter types as stored in a file.
export const TYPE = { layer: 0, integer: 1, scalar: 2, angle: 3, bool: 4, color: 5, point: 6, popup: 7, none: 9, slider: 10, custom: 11, mask: 12, groupStart: 13, groupEnd: 14, button: 15, point3: 18 };
const FIXED = { 'ADBE Lumetri-0130': 27, 'ADBE Playgnd-0253': 0, 'ADBE Playgnd-0501': 0, '/fm_quality': 1 };
const color = (c, o) => [c.u8(o + 1) / 255, c.u8(o + 2) / 255, c.u8(o + 3) / 255, c.u8(o) / 255];

function readParam(match, chunks, ctx) {
  const c = chunks.find(k => k.type === 'pard'), label = readName(chunks.find(k => k.type === 'pdnm'), ctx);
  if (!c) return null;
  const p = { match, type: c.u8(15), name: c.text(16, 32, ctx.decoder), rest: null };
  if (p.type === TYPE.bool && !p.name.trim() && label) p.name = label;
  if (p.type === TYPE.popup) p.options = label.split('|');
  let last = null;
  switch (p.type) {
    case TYPE.layer: p.rest = c.s32(128); break;
    case TYPE.integer: p.rest = c.s32(140); break;
    case TYPE.scalar: p.rest = c.s32(140) / 65536; break;
    case TYPE.angle: p.rest = c.s32(60) / 65536; break;
    case TYPE.bool: p.rest = c.u8(60); break;
    case TYPE.color: p.rest = color(c, 60); break;
    case TYPE.point: p.percent = [c.s32(68) / 65536, c.s32(72) / 65536]; break;
    case TYPE.point3: p.percent = [c.f64(80), c.f64(88), c.f64(96)]; break;
    case TYPE.popup:
      last = c.u32(56);
      p.rest = c.s16(62);
      if (last > c.s16(60)) p.rest = last;
      break;
    case TYPE.slider: p.rest = c.f32(120); p.range = [c.f32(104), c.f32(108)]; break;
    case TYPE.custom: { const arb = chunks.find(k => k.list === 'aRbs')?.find('aRbp') || chunks.find(k => k.type === 'aRbp'); if (arb && match === 'ADBE CurvesCustom-0001') p.rest = readCurves(arb); break; }
  }
  if (Object.hasOwn(FIXED, match)) p.rest = FIXED[match];
  return p;
}

function readTable(list, ctx) {
  const out = [];
  let cur = null;
  for (const k of list?.kids || []) {
    if (k.type === 'tdmn') out.push(cur = [k.text(0, 40), []]);
    else if (cur) cur[1].push(k);
  }
  return out.slice(1).map(([m, chunks]) => readParam(m, chunks, ctx)).filter(Boolean);
}

// Parameter definitions for every effect in a project. A file spells them out once per effect and may leave later copies empty.
export class Definitions {
  constructor(root, ctx) {
    this.ctx = ctx; this.shared = new Map();
    for (const def of root.sub('EfdG')?.subs('EfDf') || []) {
      const match = def.find('tdmn')?.text(0, 40);
      if (match && !this.shared.has(match)) this.add(match, def.sub('sspc')?.sub('parT'));
    }
    const walk = node => {
      let name = '';
      for (const k of node.kids || []) {
        if (k.type === 'tdmn') name = k.text(0, 40);
        else if (k.list === 'sspc') { if (!this.shared.has(name)) this.add(name, k.sub('parT')); }
        else if (k.kids && k.list !== 'EfdG') walk(k);
      }
    };
    walk(root);
  }
  add(match, list) {
    const table = readTable(list, this.ctx);
    if (table.length) this.shared.set(match, table);
  }
  get(list, match) {
    const own = list ? readTable(list, this.ctx) : [];
    return own.length ? own : this.shared.get(match) || [];
  }
}

// Every parameter of an effect in file order: { match, name, type, prop?, value }.
export function listParams(effect, size) {
  const stored = new Map(effect.props.map(p => [p.match, p])), out = [], seen = new Set();
  for (const def of effect.params) {
    if (def.match.endsWith('-0000') || seen.has(def.match)) continue;
    seen.add(def.match);
    const prop = stored.get(def.match), item = { match: def.match, name: RENAMED[def.match] ?? (prop ? prop.name : def.name || NAMES[def.match] || ''), type: def.type, prop, options: def.options };
    if (def.percent) item.value = def.percent.map((x, d) => x / 100 * (d ? size[1] : size[0]));
    else item.value = def.rest;
    out.push(item);
  }
  for (const prop of effect.props) if (!seen.has(prop.match) && !prop.match.endsWith('-0000')) out.push({ match: prop.match, name: RENAMED[prop.match] ?? prop.name, type: prop.type, prop, value: prop.value });
  return out;
}
