// Checks on manifest.json and presets.json that need no browser. Each returns a list of problems.
import fs from 'node:fs';
import path from 'node:path';

const TYPES = ['text', 'number', 'color', 'image', 'audio', 'select'];
const FORMATS = ['16x9', '1x1', '9x16'];
const LOCALES = ['de-DE', 'fr-FR', 'es-ES', 'ja-JP', 'ar', 'hi-IN'];
const SCRIPT = { 'ja-JP': /[\u3040-\u30ff\u3400-\u9fff]/, ar: /[\u0600-\u06ff]/, 'hi-IN': /[\u0900-\u097f]/ };
const HEX = /^#[0-9a-f]{6}$/i;
// Slot names other parts of the product rely on.
export const REQUIRED = {
  'product-promo': [...[1, 2, 3, 4].flatMap((n) => ['title', 'subtitle', 'body', 'price', 'oldPrice', 'image'].map((k) => `product${n}.${k}`)), 'logo', 'legal', 'background1', 'background2', 'text1', 'text2', 'text3', 'tag1', 'tag2', 'music'],
  'corporate-slideshow': ['opener.title', 'opener.subtitle', 'opener.image', ...['line1', 'line2', 'body', 'image'].map((k) => `scene1.${k}`), 'end.tagline', 'end.image', 'logo', 'legal', 'panelStart', 'panelEnd', 'tint', 'music'],
  'lower-third': ['name', 'role', 'text1', 'text2', 'box1', 'box2', 'stroke', 'background', 'music'],
};

// Every path segment must match in case, because the host is case-sensitive and this disk may not be.
export function fileExists(dir, rel) {
  const full = path.resolve(dir, rel);
  try {
    if (!fs.statSync(full).isFile()) return false;
    let at = path.resolve(dir);
    for (const part of rel.split('/').filter((p) => p && p !== '.')) {
      if (part === '..') { at = path.dirname(at); continue; }
      if (!fs.readdirSync(at).includes(part)) return false;
      at = path.join(at, part);
    }
    return true;
  } catch { return false; }
}
const text = (v) => typeof v === 'string' && v.trim() !== '';

export function manifestProblems(m, { id, dir }) {
  const out = [], bad = (s) => out.push(s), dup = (a) => a.filter((x, i) => a.indexOf(x) !== i);
  if (m.id !== id) bad(`id "${m.id}" is not the folder name "${id}"`);
  for (const k of ['name', 'tagline']) if (!text(m[k])) bad(`${k} is missing`);
  const s = m.source ?? {};
  if (!/After Effects|Premiere Pro/.test(s.app ?? '')) bad('source.app names no known application');
  if (!text(s.file)) bad('source.file is missing'); else if (/[\\/]/.test(s.file)) bad('source.file must be a bare file name');
  if (s.credit !== 'Mixkit') bad('source.credit must be Mixkit');
  if (!/^https:\/\/mixkit\.co\/[a-z0-9-]+\/[a-z0-9-]+-\d+\/?$/.test(s.creditUrl ?? '')) bad('source.creditUrl must be the template\'s own Mixkit page');
  if (!Array.isArray(s.fonts) || !s.fonts.length) bad('source.fonts is empty');
  if (!Array.isArray(s.substitutions)) bad('source.substitutions must be a list');
  if (!(typeof s.notes === 'string' || (Array.isArray(s.notes) && s.notes.every(text)))) bad('source.notes is missing');
  if (!(m.duration > 0)) bad('duration must be positive');
  if (!(m.fps >= 23 && m.fps <= 60)) bad(`fps ${m.fps} is out of range`);
  if (!(m.posterTime >= 0 && m.posterTime < m.duration)) bad('posterTime is outside the clip');
  if (FORMATS.some((f) => !m.formats?.includes(f)) || m.formats.length !== 3) bad(`formats must be ${FORMATS.join(', ')}`);
  const groups = m.groups ?? [], slots = m.slots ?? [], ids = slots.map((x) => x.id);
  for (const g of groups) {
    if (!text(g.id) || !text(g.label)) bad('a group has no id or label');
    if (!(g.time >= 0 && g.time < m.duration)) bad(`group ${g.id}: time is outside the clip`);
    if (!slots.some((x) => x.group === g.id)) bad(`group ${g.id} is empty`);
  }
  for (const d of dup(groups.map((g) => g.id))) bad(`group ${d} appears twice`);
  for (const d of dup(ids)) bad(`slot ${d} appears twice`);
  for (const x of slots) {
    const no = (t) => bad(`slot ${x.id}: ${t}`);
    if (!/^[A-Za-z][\w.]*$/.test(x.id ?? '')) no('bad id');
    if (!text(x.label)) no('no label');
    if (!groups.some((g) => g.id === x.group)) no(`unknown group "${x.group}"`);
    if (!TYPES.includes(x.type)) { no(`unknown type "${x.type}"`); continue; }
    if (!('default' in x)) no('no default');
    if (x.locked && !text(x.lockReason)) no('locked without a reason');
    if (x.type === 'text') {
      if (typeof x.default !== 'string') no('default must be text');
      if (!(x.maxLines >= 1)) no('maxLines is missing');
      if (x.required && !text(x.default)) no('required but its default is blank');
    }
    if (x.type === 'color' && !HEX.test(x.default)) no(`default "${x.default}" is not #rrggbb`);
    if (x.type === 'number') {
      if (![x.default, x.min, x.max, x.step].every(Number.isFinite)) no('default, min, max and step must be numbers');
      else if (!(x.min <= x.default && x.default <= x.max && x.min < x.max && x.step > 0)) no('default, min, max do not agree');
    }
    if (x.type === 'image' || x.type === 'audio') { if (typeof x.default !== 'string') no('default must be a path'); else if (x.default && !fileExists(dir, x.default)) no(`missing file ${x.default}`); }
    if (x.for && !ids.includes(x.for)) no(`belongs to unknown slot "${x.for}"`);
    if (/\.scale$/.test(x.id) && (x.type !== 'number' || x.unit !== '%' || x.for !== x.id.slice(0, -6))) no('a scale must be a percent number linked to its slot');
    if (x.scale && !ids.includes(`${x.id}.scale`)) no('says it can be sized but has no .scale slot');
  }
  if (!slots.some((x) => x.locked)) bad('no locked slot');
  const legal = slots.find((x) => x.id === 'legal'); if (legal && !legal.required) bad('slot legal: must be required');
  for (const r of REQUIRED[id] ?? []) if (!ids.includes(r)) bad(`slot ${r} is missing`);
  return out;
}

export function presetProblems(p, m, { dir, library }) {
  const out = [], slot = new Map(m.slots.map((s) => [s.id, s]));
  const values = (where, vals) => {
    for (const [id, v] of Object.entries(vals ?? {})) {
      const s = slot.get(id), no = (t) => out.push(`${where}.${id}: ${t}`);
      if (!s) { no('no such slot'); continue; }
      if (s.locked) no('sets a locked slot');
      if (s.type === 'color' && !HEX.test(v)) no(`"${v}" is not #rrggbb`);
      if (s.type === 'number' && !(v >= s.min && v <= s.max)) no(`${v} is outside ${s.min} to ${s.max}`);
      if (s.type === 'text' && typeof v !== 'string') no('is not text');
      if ((s.type === 'image' || s.type === 'audio') && v && !fileExists(dir, v)) no(`missing file ${v}`);
      if (s.required && !text(v)) no('blanks a required slot');
    }
  };
  for (const b of library.brands.map((x) => x.id)) if (!p.brands?.[b]) out.push(`brands.${b}: missing`);
  for (const [b, x] of Object.entries(p.brands ?? {})) { if (!library.brands.some((y) => y.id === b)) out.push(`brands.${b}: not in the library`); values(`brands.${b}`, x.values ?? x); }
  const words = m.slots.filter((s) => s.type === 'text' && !s.locked && /\p{L}{2}/u.test(s.default));
  for (const l of LOCALES) {
    const t = p.translations?.[l]?.values ?? p.translations?.[l]; if (!t) { out.push(`translations.${l}: missing`); continue; }
    values(`translations.${l}`, t);
    const gone = words.filter((s) => !text(t[s.id])).map((s) => s.id); if (gone.length) out.push(`translations.${l}: not translated: ${gone.join(', ')}`);
    const done = words.filter((s) => text(t[s.id])), same = done.filter((s) => t[s.id] === s.default);
    if (done.length && same.length > done.length / 2) out.push(`translations.${l}: mostly unchanged`);
    if (SCRIPT[l]) { const latin = done.filter((s) => !SCRIPT[l].test(t[s.id])); if (latin.length > done.length / 4) out.push(`translations.${l}: not in the right script: ${latin.map((s) => s.id).join(', ')}`); }
  }
  for (const l of Object.keys(p.translations ?? {})) if (!LOCALES.includes(l)) out.push(`translations.${l}: unknown language`);
  return out;
}
