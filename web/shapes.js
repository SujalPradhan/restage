import { h } from './dom.js';
import { FORMATS } from '../engine/core.js';

// Whole-number ratios people would recognise. Anything else is called by its label.
function tidyRatio(w, hgt) {
  for (let b = 1; b <= 16; b++) { const a = Math.round((w / hgt) * b); if (a >= 1 && a <= 21 && Math.abs(a / b - w / hgt) < 0.006) return `${a}:${b}`; }
  return null;
}
// A template that has its own size calls it "original".
export function shapeOf(format, manifest) {
  const known = FORMATS[format];
  if (known) return { w: known.w, h: known.h, label: known.label, ratio: format.replace('x', ':') };
  const w = Number(manifest?.size?.w) || 1920, hgt = Number(manifest?.size?.h) || 1080;
  return { w, h: hgt, label: 'Original', ratio: tidyRatio(w, hgt) ?? 'Original' };
}
export const ratio = (format, manifest) => shapeOf(format, manifest).ratio;
export const shapeName = (format, manifest) => { const s = shapeOf(format, manifest); return s.ratio === s.label ? s.label : `${s.label} ${s.ratio}`; };
export function shapeArt(format, manifest) {
  const el = h('i', { class: `shape s${FORMATS[format] ? format : 'original'}`, 'aria-hidden': 'true' });
  if (!FORMATS[format]) { const s = shapeOf(format, manifest), k = 17 / Math.max(s.w, s.h); el.style.width = `${Math.max(6, Math.round(s.w * k))}px`; el.style.height = `${Math.max(6, Math.round(s.h * k))}px`; }
  return el;
}
export const formatsOf = (manifest) => manifest.formats ?? Object.keys(FORMATS);
