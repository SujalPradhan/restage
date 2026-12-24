// Premiere effects as After Effects effects. Premiere runs After Effects' own plug-ins, so most keep
// their match name and parameter numbers; only the way values are stored differs.
import { toProp, round, first, isKeyed } from './keys.js';
import { readPaths } from './text.js';

const hex = (c) => `#${[c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
const RENAMED = { 'ADBE Geometry': 'ADBE Geometry2' };
const KNOWN = {
  'ADBE Geometry2': { 1: 'Anchor Point', 2: 'Position', 3: 'Scale Height', 4: 'Scale Width', 9: "Use Composition's Shutter Angle", 11: 'Uniform Scale' },
  'ADBE AECrop': { 5: 'Zoom' }, 'ADBE Gaussian Blur 2': { 3: 'Repeat Edge Pixels' },
  'ADBE Set Matte2': { 3: 'Invert Matte', 5: 'Composite Matte with Original', 6: 'Premultiply Matte Layer' }, 'ADBE Compound Arithmetic': { 5: 'Stretch Second Source to Fit' },
};
// Parameters After Effects keeps as 0..1 where a project may hold 0..100.
const FRACTION = new Set(['ADBE Fill-0005', 'ADBE Stroke-0006', 'ADBE Roughen Edges-0004']);
const GROUP = new Set([11, 12]);
export const key = (match, id) => `${match}-${String(id).padStart(4, '0')}`;
export const make = (match, name, params) => ({ match, name, params: Object.fromEntries(Object.entries(params).map(([id, [label, type, value]]) => [key(match, id), { name: label, type, value }])) });
export const find = (component, id) => component.params.find((p) => p.id === String(id));

export const EFFECT = (c) => c.match.replace(/^(AE|PR)\./, '');
const FIXED = new Set(['ADBE Motion', 'ADBE Opacity', 'ADBE Text', 'ADBE Shape', 'ADBE Legacy Key Track Matte']);
export const isFixed = (c) => FIXED.has(EFFECT(c));

// size: the frame the effect works on. layerOf: Premiere track number -> layer id.
export function toEffect(c, clip, size, layerOf) {
  const stored = EFFECT(c), match = RENAMED[stored] ?? (stored || c.name || 'Unknown'), out = { match, name: c.label && !/^\d+$/.test(c.label) ? c.label : c.name || match, params: {} };
  if (c.off) out.enabled = false;
  const adobe = !c.match.startsWith('PR.');
  c.params.forEach((p, n) => {
    if (GROUP.has(p.control)) return;
    const id = p.id !== undefined && /^\d+$/.test(p.id) ? p.id : String(n + 1), name = key(match, id), label = p.name.trim() || KNOWN[match]?.[id] || '';
    let type = p.control === 3 ? 'angle' : p.kind, options = {};
    if (type === 'color') options = { map: hex, steps: false };
    else if (type === 'point') options = { map: (v) => (Array.isArray(v) ? [v[0] * size[0], v[1] * size[1]] : [0, 0]) };
    else if (type === 'bool') options = { steps: true };
    else if (type === 'choice') { const real = p.control === 7 || p.control === 10; options = { steps: real, map: (v) => (real && adobe ? v + 1 : v) }; if (!real) type = 'number'; }
    else if (type === 'layer') options = { steps: true, map: (v) => layerOf(v) };
    else if (type === 'data') { out.params[name] = { name: label, type: 'other', value: null }; return; }
    else if (FRACTION.has(name) && p.upper > 1) options = { map: (v) => v / 100, rate: 0.01 };
    const value = toProp(p, clip, options);
    if (value !== undefined) out.params[name] = { name: label, type, value };
  });
  return replace(c, out, size);
}

function replace(c, e, size) {
  const middle = [round(size[0] / 2), round(size[1] / 2)], value = (id) => { const p = Object.entries(e.params).find(([k]) => k.endsWith(`-${String(id).padStart(4, '0')}`)); return p?.[1].value; };
  const as = (match, name, params) => ({ ...make(match, name, params), ...(e.enabled === false ? { enabled: false } : {}) });
  const turn = (w, h) => as('ADBE Geometry2', e.name, { 1: ['Anchor Point', 'point', middle], 2: ['Position', 'point', middle], 11: ['Uniform Scale', 'bool', false], 3: ['Scale Height', 'number', h], 4: ['Scale Width', 'number', w], 5: ['Skew', 'number', 0], 6: ['Skew Axis', 'angle', 0], 7: ['Rotation', 'angle', 0], 8: ['Opacity', 'number', 100] });
  switch (EFFECT(c)) {
    case 'ADBE Horizontal Flip': return turn(-100, 100);
    case 'ADBE Vertical Flip': return turn(100, -100);
    case 'ADBE Black & White': return as('ADBE Tint', e.name, { 1: ['Map Black To', 'color', '#000000'], 2: ['Map White To', 'color', '#ffffff'], 3: ['Amount to Tint', 'number', 100] });
    case 'ADBE Replicate': { const n = Math.max(1, Math.min(16, Math.round(first(value(1), 2)) || 2)); return as('ADBE Tile', e.name, { 1: ['Tile Center', 'point', [round(size[0] / n / 2), round(size[1] / n / 2)]], 2: ['Tile Width', 'number', round(100 / n)], 3: ['Tile Height', 'number', round(100 / n)], 4: ['Output Width', 'number', 100], 5: ['Output Height', 'number', 100], 6: ['Mirror Edges', 'bool', false], 7: ['Phase', 'angle', 0], 8: ['Horizontal Phase Shift', 'bool', false] }); }
    case 'Impact_Blur_FX': return as('ADBE Gaussian Blur 2', e.name, { 1: ['Blurriness', 'number', value(3) ?? 0], 2: ['Blur Dimensions', 'choice', 1], 3: ['Repeat Edge Pixels', 'bool', first(value(8), 1) !== 1] });
    default: return e;
  }
}

const pair = (p) => (isKeyed(p) ? { k: p.k.map((k) => ({ ...k, v: [k.v, k.v], ...(k.i ? { i: [k.i, k.i], o: [k.o, k.o] } : {}) })) } : [p, p]);
const MODES = ['add', 'subtract', 'intersect', 'lighten', 'darken', 'difference'];
// Masks of an effect or of the clip, in pixels of the frame they are drawn on.
export function toMasks(components, clip, size) {
  const out = [], queue = [...components];
  while (queue.length && out.length < 200) {
    const c = queue.shift();
    queue.push(...c.subs);
    const stored = EFFECT(c);
    if (stored !== 'ADBE AEMask' && stored !== 'ADBE AEMask2') continue;
    const next = stored === 'ADBE AEMask2', shape = c.params.find((p) => /^(Mask )?Path$/.test(p.name)), of = (id, or) => toProp(find(c, id), clip) ?? or;
    const place = next ? { at: first(toProp(find(c, 9), clip), [0, 0]), by: first(toProp(find(c, 10), clip), [0, 0]), turn: first(of(12, 0), 0), w: first(of(27, 100), 100) / 100, h: first(of(26, 100), 100) / 100 } : null;
    const point = ([x, y], move) => {
      let px = x * size[0], py = y * size[1];
      if (place) {
        if (move) { px -= place.by[0] * size[0]; py -= place.by[1] * size[1]; }
        const a = (place.turn * Math.PI) / 180, sx = px * place.w, sy = py * place.h;
        px = sx * Math.cos(a) - sy * Math.sin(a); py = sx * Math.sin(a) + sy * Math.cos(a);
        if (move) { px += place.at[0] * size[0]; py += place.at[1] * size[1]; }
      }
      return [round(px, 3), round(py, 3)];
    };
    const outline = (p) => ({ v: p.v.map((v) => point(v, true)), i: p.i.map((v) => point(v, false)), o: p.o.map((v) => point(v, false)), closed: p.closed });
    const keyed = (shape?.keys ?? []).map((k) => ({ k, p: readPaths(k.data)?.[0] })).filter((e) => e.p);
    const same = keyed.length > 1 && keyed.every((e) => e.p.v.length === keyed[0].p.v.length);
    const paths = keyed.length > 1 ? [null] : readPaths(shape?.data) ?? [];
    for (const p of paths) {
      const path = p ? outline(p) : { k: toProp({ keys: keyed.map((e, n) => ({ ...e.k, v: n, in: 0, out: 0 })) }, clip).k.map((k, n) => ({ t: k.t, v: outline(keyed[n].p), ...(same ? { linear: true } : { hold: true }) })) };
      out.push({ name: c.label || c.name || `Mask ${out.length + 1}`, mode: (next && MODES[first(of(21, 0), 0)]) || 'add', inverted: first(of(next ? 17 : 10, false), false) === true, path, feather: pair(of(next ? 14 : 7, 0)), opacity: of(next ? 15 : 8, 100), expansion: of(next ? 16 : 9, 0) });
    }
  }
  return out;
}
