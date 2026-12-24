import { areaOf, at, bestTime, clarity, isProp, keysOf, layerTime, meet, parentsOf, solidity, survey } from './visible.js';
import { finder, hasExpr, walkTo } from './refs.js';
import { isFileNoise, isGeneric, plain, roleOf, slug, tidyName } from './names.js';

const HEX = /^#[\da-f]{6}(?:[\da-f]{2})?$/i;
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const near = (a, b, by = 9) => HEX.test(a) && HEX.test(b) && rgb(a).every((v, i) => Math.abs(v - rgb(b)[i]) <= by);
export const luminance = (h) => { const [r, g, b] = rgb(h).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const toHex = (v) => (typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : Array.isArray(v) && v.length >= 3 && v.every((x) => typeof x === 'number') ? `#${v.slice(0, 3).map((c) => Math.round(Math.max(0, Math.min(1, c)) * 255).toString(16).padStart(2, '0')).join('')}` : null);
const refKey = (r) => `${r.comp}/${r.layer ?? ''}/${(r.path ?? []).join('.')}${r.part !== undefined ? `:${r.part}` : ''}`;
const squash = (s) => plain(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

const EXTRA = /\b(?:anim(?:ations?)?|beauty pass|dust|scratch(?:es)?|grain|noise|textures?|overlays?|leaks?|glitch|scribbles?|particles?|smoke|grids?|lines?|elements?|bokeh|flares?|matte|mask|vignette|squares? background|ovals?|dots?|halftone|paper|grunge|stains?|splash|ink|transition|artwork|triangles?|hud|shadow|glow|wipe|film|vhs|fold|crumpled)\b/i;
const PICTURE = /\b(?:photos?|images?|img|pictures?|pic|media|videos?|footages?|placeholders?|drop|screens?(?:shots?)?|portraits?|avatars?|products?)\b/i;
const NOT_PICTURE = /\b(?:text|title|control|matte|mask|transition|animation|background color)\b/i;
const HELP = /\b(?:tutorial|help|how to|read ?me|instructions?|guide|credits? page|do not (?:edit|touch)|thumbnail|preview image)\b/i;

// ---- which composition is the video ----
const bare = (s) => String(s ?? '').replace(/\.\w{3,6}$/, '').replace(/\([^()]*\)/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
export function rankComps(scene, hint, file) {
  const own = bare(file);
  const inside = new Map(Object.keys(scene.comps).map((id) => [id, 0]));
  for (const c of Object.values(scene.comps)) for (const l of c.layers) if (l.type === 'comp' && inside.has(l.comp) && l.enabled !== false) inside.set(l.comp, inside.get(l.comp) + 1);
  const size = new Map(), weigh = (id, trail) => {
    if (size.has(id)) return size.get(id); if (trail.has(id) || trail.size > 40) return 0; trail.add(id); let n = 0;
    for (const l of scene.comps[id]?.layers ?? []) if (l.enabled !== false && !l.guide) n += l.type === 'comp' ? weigh(l.comp, trail) + 1 : ['text', 'shape', 'footage', 'solid'].includes(l.type) ? 1 : 0;
    trail.delete(id); size.set(id, n); return n;
  };
  return Object.values(scene.comps).map((c) => {
    const n = weigh(c.id, new Set()), name = c.name.replace(/[_-]+/g, ' '), used = inside.get(c.id); let s = used ? -4 : 3;
    if (c.id === scene.main) s += 3; if (hint && c.name === hint) s += 4; if (own && bare(c.name) === own) s += 10; if (c.controllers?.length) s += 6;
    if (/\b(?:final|render|main|output|master|export|full)\b/i.test(name)) s += 3; if (HELP.test(name)) s -= 6;
    if (/\b(?:logo|placeholder|photo|image|control|settings?|edit|text|title holder|precomp|pre comp|matte)\b/i.test(name)) s -= 1.5;
    if (!n) s -= 12; if (!c.layers.length) s -= 10; if (c.duration < 0.5) s -= 6;
    if (c.wrapper) s -= 8;
    s += Math.min(3, Math.log2(1 + n) / 2) + Math.min(1, c.duration / 20) + Math.min(1, (c.width * c.height) / 2e6);
    return { id: c.id, score: s, root: !used, content: n };
  }).sort((a, b) => b.score - a.score);
}
export const pickMain = (scene, hint, file) => { if (!Object.keys(scene.comps).length) return null; return rankComps(scene, hint, file)[0].id; };

// ---- published controls ----
const KINDS = { __proto__: null, 1: 'toggle', 2: 'number', 4: 'color', 5: 'point', 6: 'text', 9: 'multi', 10: 'group', 13: 'choice', 14: 'image' };
const local = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? ((v.strDB ?? []).find((r) => r.localeString === 'en_US') ?? v.strDB?.[0])?.str ?? '' : v);
// The controls listed in a .mogrt, or in the project's own Essential Graphics panel, in the designer's order.
export function readControls(definition, scene) {
  const owner = Object.values(scene.comps).filter((c) => c.controllers?.length).sort((a, b) => b.controllers.length - a.controllers.length)[0], inside = owner?.controllers ?? [];
  const byId = new Map(inside.map((c) => [c.uuid, c])), listed = definition?.clientControls ?? [], home = new Map();
  if (!listed.length) { let group = null; return inside.map((c) => { if (KINDS[c.type] === 'group') { group = plain(c.name); return null; } return KINDS[c.type] ? { id: c.uuid, kind: KINDS[c.type], name: plain(c.name), group, at: c.path?.length ? c : null } : null; }).filter(Boolean); }
  for (const c of listed) if (c.type === 10 && Array.isArray(c.value)) for (const id of c.value) home.set(id, plain(local(c.uiName)));
  return listed.slice(0, 400).filter((c) => KINDS[c.type] && c.type !== 10).map((c) => {
    const name = plain(local(c.uiName)), kind = KINDS[c.type], twin = byId.get(c.id) ?? inside.find((x) => plain(x.name) === name && x.type === c.type);
    return { id: c.id, kind, name, group: home.get(c.id) ?? null, value: kind === 'text' ? String(local(c.value) ?? '').replace(/\r\n?|\u0003/g, '\n') : c.value, min: c.min, max: c.max, at: twin ?? null, layer: c.layer, comp: c.comp, path: c.path,
      options: Array.isArray(c.options ?? c.items) ? (c.options ?? c.items).map((o) => plain(local(o))) : undefined, font: c.fonteditinfo ? { canResize: !!c.fonteditinfo.capPropFontSizeEdit, name: c.fonteditinfo.fontEditValue } : undefined };
  });
}
const PLACE = { __proto__: null, 'ADBE Position': 'position', 'ADBE Scale': 'scale', 'ADBE Rotate Z': 'rotation', 'ADBE Opacity': 'opacity', 'ADBE Anchor Point': 'anchor', 'ADBE Position_0': 'x', 'ADBE Position_1': 'y' };
const SHAPE = { __proto__: null, 'ADBE Vector Fill Color': 'color', 'ADBE Vector Stroke Color': 'color', 'ADBE Vector Fill Opacity': 'opacity', 'ADBE Vector Stroke Opacity': 'opacity', 'ADBE Vector Stroke Width': 'width', 'ADBE Vector Rect Size': 'size', 'ADBE Vector Ellipse Size': 'size', 'ADBE Vector Rect Roundness': 'roundness', 'ADBE Vector Rect Position': 'position', 'ADBE Vector Ellipse Position': 'position' };
// Turns a published control's stored path into { comp, layer, path } in the scene.
// Values After Effects leaves out of a file because they were never changed.
const UNSET = { __proto__: null, anchor: [0, 0], position: [0, 0], scale: [100, 100], rotation: 0, opacity: 100, rotationX: 0, rotationY: 0, rotationZ: 0 };
const unset = (path) => (path[0] === 'transform' && path.length === 2 ? UNSET[path[1]] : undefined);
export function locate(scene, link) {
  const layer = scene.comps[link?.comp]?.layers.find((l) => l.id === link.layer); if (!layer) return null;
  const nodes = link.path ?? [], ref = (path) => ({ comp: link.comp, layer: layer.id, path });
  if (nodes.length && !nodes[0]?.match) return (walkTo(layer, nodes) ?? unset(nodes)) === undefined ? null : ref(nodes);
  const root = nodes[0]?.match, leaf = nodes.at(-1)?.match;
  if (root === 'ADBE Text Properties' && layer.text) return ref(['text', 'doc']);
  if (root === 'ADBE Effect Parade') {
    const n = nodes[1], list = layer.effects ?? []; let i = n?.index ?? -1; if (list[i]?.match !== n?.match) i = list.findIndex((e) => e.match === n?.match);
    return list[i]?.params && Object.hasOwn(list[i].params, leaf) ? ref(['effects', i, 'params', leaf, 'value']) : null;
  }
  if (root === 'ADBE Transform Group' && PLACE[leaf]) return PLACE[leaf].length === 1 ? ref(['transform', 'position', PLACE[leaf]]) : ref(['transform', PLACE[leaf]]);
  if (root === 'ADBE Root Vectors Group') {
    const path = ['shapes']; let items = layer.shapes, item = null;
    for (const n of nodes.slice(1)) {
      if (/^ADBE Vectors? Group$|^ADBE Vector (?:Graphic|Shape|Filter)/.test(n.match) && n.match !== 'ADBE Vectors Group' && n.index !== null && items?.[n.index]) { item = items[n.index]; path.push(n.index); if (item.items) { path.push('items'); items = item.items; } }
    }
    const k = SHAPE[leaf]; if (item?.items && k) path.pop();
    return item && k && k in item ? ref([...path, k]) : null;
  }
  return layer.type === 'footage' || layer.type === 'comp' ? ref([]) : null;
}

// ---- finding what can be edited ----
const CONTROL = /^ADBE (Color|Slider|Checkbox|Angle|Dropdown|Point|Layer) Control$|^Pseudo\//;
const styleAt = (layer, t) => at(layer.text?.doc, t) ?? {};
const colourParam = (e, key) => Object.keys(e.params ?? {}).find((k) => k === key) ?? Object.keys(e.params ?? {}).find((k) => e.params[k].type === 'color');
const COVERS = { __proto__: null, 'ADBE Fill': ['ADBE Fill-0002'], 'ADBE Ramp': ['ADBE Ramp-0002', 'ADBE Ramp-0004'], 'ADBE 4ColorGradient': ['ADBE 4ColorGradient-0003', 'ADBE 4ColorGradient-0005', 'ADBE 4ColorGradient-0007', 'ADBE 4ColorGradient-0009'] };

function isPlaceholder(scene, id, sv, main) {
  const c = scene.comps[id]; if (id === main || !c) return false;
  const name = c.name.replace(/[_\-.]+/g, ' '), logo = /\blogo\b/i.test(name), drop = /\b(?:drop|insert|replace|place|put|your|add)\b/i.test(name) && PICTURE.test(name);
  if (!(logo || PICTURE.test(name)) || NOT_PICTURE.test(name) || /\blogo (?:animation|reveal|text|intro|opener|scene|comp)\b/i.test(name)) return false;
  const shown = c.layers.filter((l) => l.enabled !== false && !l.guide && !['null', 'adjustment', 'camera', 'light', 'audio'].includes(l.type));
  if (shown.some((l) => l.type === 'comp' && scene.comps[l.comp]?.layers.length > 3)) return false;
  const moving = shown.some((l) => ['position', 'scale', 'opacity', 'rotation'].some((k) => (keysOf(l.transform?.[k])?.length ?? 0) > 1) || l.text?.animators?.length);
  return !moving && (shown.length <= 3 || ((logo || drop || /placeholder/i.test(name)) && shown.length <= 12));
}

export function findFields(scene, mainId, { controls = [] } = {}) {
  const sv = survey(scene, mainId), read = finder(scene), main = scene.comps[mainId], frameArea = areaOf(sv.frame), fields = [], notes = [];
  const layerOf = (r) => scene.comps[r.comp]?.layers.find((l) => l.id === r.layer), valueAt = (r) => { const l = layerOf(r); return l && walkTo(l, r.path); };
  const holders = new Set([...sv.comps.keys()].filter((id) => isPlaceholder(scene, id, sv, mainId)));
  const heldBy = (leaf) => { const i = leaf.chain.findIndex((h) => h.layer.type === 'comp' && holders.has(h.layer.comp)); return i < 0 ? null : { id: leaf.chain[i].layer.comp, at: leaf.chain[i], depth: i }; };
  const seen = [...sv.leaves.values()].filter((l) => l.samples.length && (clarity(l), l.peak > 0.03) && Math.max(...l.samples.map((s) => s.frac)) > 0.04);
  const byTime = new Map(); for (const leaf of seen) for (const s of leaf.samples) { if (!byTime.has(s.T)) byTime.set(s.T, []); byTime.get(s.T).push({ leaf, s }); }
  // How much of a layer is left by its wipes and crops, 0 to 1. Blended and keyed layers hide nothing.
  const left = (e, t) => {
    const list = Object.entries(e.params ?? {}), num = (end) => list.filter(([k]) => end.test(k)).map(([, p]) => (hasExpr(p.value) ? 100 : Number(at(p.value, t)) || 0));
    if (/Linear Wipe|Radial Wipe|Venetian|CC Line Sweep/i.test(e.match ?? '')) return 1 - Math.min(100, Math.max(0, num(/-0001$/)[0] ?? 100)) / 100;
    if (/AECrop/i.test(e.match ?? '')) return num(/-000[1-4]$/).some((n) => n > 0.5) ? 0 : 1;
    return /Set Matte|Key(?:light|ing)?\b/i.test(e.match ?? '') ? 0 : 1;
  };
  const share = (l, t) => ((l.blend && l.blend !== 'normal') || l.matte || l.masks?.length ? 0 : (l.effects ?? []).reduce((n, e) => (e.enabled === false ? n : n * left(e, t)), 1));
  const shareOf = ({ leaf, s }) => { let t = s.T + sv.start, n = share(leaf.layer, s.t); for (const h of leaf.chain) { if (n < 0.02) return 0; n *= share(h.layer, t); t = layerTime(h.layer, t); } return n; }, seeThrough = (l) => l.type === 'footage' && !/\.(?:jpe?g|mp4|m4v|bmp)$/i.test(scene.assets?.[l.asset]?.file ?? scene.assets?.[l.asset]?.name ?? '');
  const dense = ({ leaf, s }) => s.alpha > 0.97 && !s.matte && !seeThrough(leaf.layer) && (['solid', 'footage'].includes(leaf.layer.type) || (leaf.layer.type === 'shape' && s.paints?.some((p) => /^(?:fill|gradientFill)$/.test(p.item.type) && p.area > areaOf(p.box) * 0.97)));
  const opaque = (x) => dense(x) && shareOf(x) > 0.985;
  // The part of its box a layer surely fills.
  const filled = ({ leaf, s }) => { const k = leaf.layer.type === 'shape' ? solidity(leaf.layer.shapes, s.t) || 0 : 1; return [s.box[0] + (s.box[2] * (1 - k)) / 2, s.box[1] + (s.box[3] * (1 - k)) / 2, s.box[2] * k, s.box[3] * k]; };
  const solidAt = (x) => opaque(x) && areaOf(meet(x.s.box, sv.frame)) > frameArea * 0.98 && (x.leaf.layer.type !== 'shape' || solidity(x.leaf.layer.shapes, x.s.t) !== 0.7 || areaOf(meet(filled(x), sv.frame)) > frameArea * 0.98);
  const hiddenBelow = new Map(); let open = 0;
  for (const [T, list] of byTime) { list.sort((a, b) => b.s.z - a.s.z); const cover = list.find(solidAt); hiddenBelow.set(T, cover ? cover.s.z : -1); if (!cover) open++; }
  open += sv.times.length - byTime.size;
  // A layer is out of sight while something solid that lies above it holds its whole box.
  for (const list of byTime.values()) {
    const solids = list.filter((x) => dense(x) && areaOf(meet(x.s.box, sv.frame)) > frameArea * 0.02).map((x) => ({ z: x.s.z, k: shareOf(x), box: solidAt(x) ? x.s.box : filled(x) })).filter((o) => o.k > 0.02); if (!solids.length) continue;
    for (const { leaf, s } of list) for (const o of solids) if (o.z > s.z && areaOf(meet(o.box, s.cut)) > areaOf(s.cut) * 0.995) { if (o.k > 0.985) s.covered = true; else s.dim = Math.max(s.dim ?? 0, o.k); delete leaf.clear; }
  }
  // The property an expression passes on, followed through up to six layers.
  const source = (ref, wants) => {
    let cur = ref, through = null;
    for (let n = 0; n < 6; n++) {
      const l = layerOf(cur), p = l && walkTo(l, cur.path); if (!hasExpr(p)) return { ref: cur, through, free: true };
      const { refs, direct } = read(p.expr, cur.comp, l), fits = refs.filter((r) => wants(r) && refKey(r) !== refKey(cur)), kinds = new Set(fits.map(refKey)), next = direct && wants(direct) ? direct : kinds.size === 1 ? fits[0] : null;
      if (!next || refKey(next) === refKey(cur)) return { ref: cur, through, free: false, refs: fits, own: refs.some((r) => refKey(r) === refKey(cur)) || /\bvalue\b|text\.sourceText|\b(?:substr|substring|slice|split|replace|charAt|toUpperCase|toLowerCase|setText)\s*\(/.test(p.expr), expr: p.expr };
      through = next === direct ? through : 'computed'; cur = { comp: next.comp, layer: next.layer, path: next.path };
    }
    return { ref: cur, through, free: false };
  };
  const spot = (leaf) => leaf.samples.reduce((a, s) => ((clarity(leaf).get(s.T) ?? 0) * (0.2 + s.frac) > (clarity(leaf).get(a.T) ?? 0) * (0.2 + a.frac) ? s : a));

  // Text
  const wantsText = (r) => r.path[0] === 'text' && r.path[1] === 'doc', texts = new Map();
  for (const leaf of seen) {
    if (leaf.layer.type !== 'text' || heldBy(leaf)) continue;
    const own = { comp: leaf.comp, layer: leaf.layer.id, path: ['text', 'doc'] }, s = source(own, wantsText), joined = !s.free && s.refs?.length ? s.refs.map((r) => source({ comp: r.comp, layer: r.layer, path: r.path }, wantsText).ref) : null;
    if (!s.free && !joined && !s.own) { notes.push({ code: 'computed-text', comp: leaf.comp, layer: leaf.layer.id, name: leaf.layer.name }); continue; }
    for (const ref of (joined ?? [s.ref]).filter((r, i, all) => all.findIndex((x) => refKey(x) === refKey(r)) === i)) {
    const from = layerOf(ref), doc = from?.text?.doc, keys = keysOf(doc), best = spot(leaf);
    const steps = keys ? keys.filter((k, i) => plain(k.v?.text) && keys.findIndex((x) => x.v?.text === k.v.text) === i) : [];
    const grows = steps.length > 2 && steps.slice(1).filter((k, i) => k.v.text.startsWith(steps[i].v.text) || steps[i].v.text.startsWith(k.v.text)).length > steps.length * 0.6;
    const list = steps.length > 1 && steps.length <= 40 && !grows && !steps.every((k) => /^[\d.,%\s]+$/.test(k.v.text)) ? steps : [null];
    for (const step of list) {
      const style = step ? step.v : grows ? steps.reduce((a, k) => (k.v.text.length > a.v.text.length ? k : a)).v : at(doc, best.t) ?? {}, words = String(style.text ?? ''); if (!plain(words)) continue;
      const key = `${refKey(ref)}${step ? `#${step.v.text}` : ''}`, f = texts.get(key) ?? texts.set(key, { type: 'text', key, refs: [], leaves: [], value: words, style, name: from.name, fromComp: ref.comp, only: step ? words : undefined, stepT: step?.t }).get(key);
      for (const r of joined?.length > 1 ? [ref] : [ref, own]) if (!f.refs.some((x) => refKey(x) === refKey(r))) f.refs.push(r);
      if (!f.leaves.includes(leaf)) f.leaves.push(leaf);
    }
    }
  }
  // Copies of the same words shown together (shadows, mattes, echoes) are one field.
  const merged = [];
  const boxAt = (f, T) => { for (const l of f.leaves) { const s = l.samples.find((x) => x.T === T); if (s) return s; } return null; };
  for (const f of texts.values()) {
    const words = squash(f.value), base = (n) => squash(tidyName(n)).replace(/\d+$/, '');
    const twin = words && merged.find((g) => {
      if (squash(g.value) !== words || f.only !== undefined || g.only !== undefined) return false;
      const A = new Set(f.leaves.flatMap((l) => l.samples.filter((s) => s.alpha > 0.02).map((s) => s.T))), B = new Set(g.leaves.flatMap((l) => l.samples.filter((s) => s.alpha > 0.02).map((s) => s.T))), both = [...A].filter((T) => B.has(T));
      if (both.length < Math.min(A.size, B.size) * 0.5) return false;
      const T = both[both.length >> 1], a = boxAt(f, T), b = boxAt(g, T); if (!a || !b) return false;
      const gap = Math.hypot(a.box[0] + a.box[2] / 2 - b.box[0] - b.box[2] / 2, a.box[1] + a.box[3] / 2 - b.box[1] - b.box[3] / 2) / Math.hypot(sv.frame[2], sv.frame[3]);
      if (gap < 0.07 || f.leaves.some((l) => l.matte) || g.leaves.some((l) => l.matte)) return gap < 0.25;
      return !/^(?:your|text|title|name|lorem|subtitle|here|heading|insert|sample|job|position|line|word)/i.test(plain(f.value)) || (base(f.name) === base(g.name) && !isGeneric(f.name, f.value) && gap < 0.12);
    });
    if (twin) { for (const r of f.refs) if (!twin.refs.some((x) => refKey(x) === refKey(r))) twin.refs.push(r); twin.leaves.push(...f.leaves); if (isGeneric(twin.name, twin.value) && !isGeneric(f.name, f.value)) twin.name = f.name; } else merged.push(f);
  }
  fields.push(...merged);

  // Pictures and placeholders
  const pics = new Map();
  for (const leaf of seen) {
    const held = heldBy(leaf), a = scene.assets?.[leaf.layer.asset], kind = a?.kind;
    if (held) {
      const c = scene.comps[held.id], inner = c.layers.filter((l) => l.enabled !== false && l.type === 'footage' && ['image', 'video', 'sequence', 'psd', 'ai', 'other'].includes(scene.assets?.[l.asset]?.kind)), one = inner.length === 1 && scene.assets[inner[0].asset];
      const f = pics.get(held.id) ?? pics.set(held.id, { type: 'image', key: held.id, refs: [], leaves: [], comp: held.id, asset: one ? one.id : undefined, value: `media:${one ? one.id : held.id}`, name: c.name, file: one?.file, size: [c.width, c.height], video: one?.kind === 'video', logo: /\blogo\b/i.test(c.name.replace(/[_-]+/g, ' ')) }).get(held.id);
      if (!f.refs.some((r) => r.comp === held.at.comp && r.layer === held.at.layer.id)) f.refs.push({ comp: held.at.comp, layer: held.at.layer.id }); f.leaves.push(leaf); continue;
    }
    if (leaf.layer.type !== 'footage' && !(leaf.layer.type === 'solid' && /\b(?:placeholder|your (?:logo|image|photo)|(?:photo|image|logo) here)\b/i.test(leaf.layer.name))) continue;
    if (kind && !['image', 'video', 'sequence', 'psd', 'ai', 'other'].includes(kind)) continue;
    const id = a && kind !== 'solid' ? a.id : `${leaf.comp}/${leaf.layer.id}`, title = `${a?.name ?? ''} ${a?.file ?? ''} ${leaf.layer.name}`.replace(/[_\-.\d]+/g, ' '), layerLogo = /\blogo\b/i.test(title) || /\blogo\b/i.test(scene.comps[leaf.comp].name.replace(/[_-]+/g, ' ')) && !/\b(?:logo) (?:reveal|animation|intro)\b/i.test(scene.comps[leaf.comp].name) && !EXTRA.test(title);
    const f = pics.get(id) ?? pics.set(id, { type: 'image', key: id, refs: [], leaves: [], asset: a?.id, value: `media:${a?.id ?? id}`, name: isGeneric(leaf.layer.name) ? a?.name ?? leaf.layer.name : leaf.layer.name, file: a?.file, size: a?.width ? [a.width, a.height] : leaf.layer.size, video: kind === 'video' || kind === 'sequence', logo: layerLogo, extra: 0, uses: 0 }).get(id);
    f.refs.push({ comp: leaf.comp, layer: leaf.layer.id }); f.leaves.push(leaf); f.uses++;
    if ((leaf.matte || (leaf.layer.blend && leaf.layer.blend !== 'normal') || EXTRA.test(title) || kind === 'sequence') && !PICTURE.test(`${leaf.layer.name} ${scene.comps[leaf.comp].name}`.replace(/[_\-.\d]+/g, ' ').replace(/footages?/gi, ''))) f.extra++;
  }
  // One file standing in for several scenes is a picture per scene.
  for (const f of [...pics.values()]) {
    if (f.logo || f.comp || f.refs.length < 2) continue;
    const sets = []; f.refs.forEach((r) => { const leaves = f.leaves.filter((l) => l.comp === r.comp && l.layer.id === r.layer), T = leaves.flatMap((l) => l.windows).reduce((a, w) => [Math.min(a[0], w[0]), Math.max(a[1], w[1])], [Infinity, -Infinity]), home = sets.find((x) => overlap(x.T, T) > 0.4); if (home) { home.refs.push(r); home.leaves.push(...leaves); } else sets.push({ T, refs: [r], leaves }); });
    if (sets.length > 1 && sets.length < 40) { pics.delete(f.key); sets.sort((a, b) => a.T[0] - b.T[0]).forEach((x, i) => pics.set(`${f.key}@${i}`, { ...f, key: `${f.key}@${i}`, refs: x.refs, leaves: [...new Set(x.leaves)] })); }
  }
  for (const f of pics.values()) { f.optional = !f.logo && f.uses > 0 && f.extra >= f.uses / 2; fields.push(f); }

  // Colours
  const wantsControl = (r) => { const l = layerOf(r); return r.path[0] === 'effects' && (CONTROL.test(l?.effects?.[r.path[1]]?.match ?? '') || l?.type === 'null' || l?.enabled === false); };
  const swatches = new Map(), controlsUsed = new Map();
  const colourRef = (r) => { const v = valueAt(r); return !!toHex(at(v, 0)) || layerOf(r)?.effects?.[r.path[1]]?.params?.[r.path[3]]?.type === 'color'; };
  const addColour = (leaf, ref, area, use, sample) => {
    const s = source(ref, colourRef); if (!s.free && !s.own) return; if (s.through === 'computed' && s.ref.path[0] !== 'effects') return;
    const l = layerOf(s.ref), p = l && walkTo(l, s.ref.path), driven = refKey(s.ref) !== refKey(ref), e = s.ref.path[0] === 'effects' ? l.effects[s.ref.path[1]] : null, isControl = driven && e && wantsControl(s.ref);
    const all = new Set((keysOf(p)?.map((k) => k.v) ?? [at(p, 0)]).map(toHex).filter(Boolean));
    for (const hex of all) {
      const key = isControl ? refKey(s.ref) : hex.slice(0, 7), f = swatches.get(key) ?? swatches.set(key, { type: 'color', key, refs: [], leaves: [], area: 0, uses: {}, value: hex.slice(0, 7), name: isControl ? e.name : null, control: isControl, layerNames: new Set(), over: new Map() }).get(key);
      f.area += area / all.size; f.uses[use] = (f.uses[use] ?? 0) + area; f.layerNames.add(leaf.layer.name);
      for (const r of driven ? [s.ref, ref] : [ref]) if (!f.refs.some((x) => refKey(x) === refKey(r))) f.refs.push(r);
      if (!f.leaves.includes(leaf)) f.leaves.push(leaf);
      if (sample) f.samples = [...(f.samples ?? []), { leaf, sample }];
    }
  };
  const painted = new Map(); // leaf -> [{ ref, use }] as drawn
  for (const leaf of seen) {
    if (heldBy(leaf) || leaf.layer.type === 'footage') { if (leaf.layer.type !== 'footage') continue; }
    const shownAt = leaf.samples.filter((s) => !s.matte && !s.covered && s.z >= (hiddenBelow.get(s.T) ?? -1)); if (!shownAt.length) continue;
    const links = [...leaf.chain, { comp: leaf.comp, layer: leaf.layer }], cover = (l) => l.map((h) => ({ h, i: (h.layer.effects ?? []).findLastIndex((e) => e.enabled !== false && COVERS[e.match] && Object.keys(e.params ?? {}).length) })).find((x) => x.i >= 0), over = cover(links);
    const total = shownAt.reduce((n, s) => n + s.alpha * Math.min(frameArea, areaOf(meet(s.cut, sv.frame))), 0) / sv.times.length, sample = shownAt[shownAt.length >> 1], share = leaf.layer.type === 'text' ? 0.35 : 1, uses = [];
    if (over) for (const [n, o] of [over, ...(leaf.chains.length > 1 ? leaf.chains.map((c) => cover([...c, links.at(-1)])).filter(Boolean) : [])].entries()) {
      if (n && uses.some(([r]) => r.comp === o.h.comp && r.layer === o.h.layer.id && r.path[1] === o.i)) continue; const over = o;
      const e = over.h.layer.effects[over.i], ids = COVERS[e.match].filter((k) => e.params[k]); if (!ids.length) { const k = colourParam(e); if (k) ids.push(k); }
      for (const k of ids) uses.push([{ comp: over.h.comp, layer: over.h.layer.id, path: ['effects', over.i, 'params', k, 'value'] }, total * share / ids.length, leaf.layer.type === 'text' ? 'text' : 'shape']);
    } else if (leaf.layer.type === 'text') {
      const l = { comp: leaf.comp, layer: leaf.layer.id }, st = styleAt(leaf.layer, spot(leaf).t);
      if (st.fill) uses.push([{ ...l, path: ['text', 'doc', 'fill'] }, total * 0.35, 'text']);
      if (st.stroke && st.strokeWidth) uses.push([{ ...l, path: ['text', 'doc', 'stroke'] }, total * 0.1, 'line']);
      (st.runs ?? []).forEach((r, i) => { if (r.fill && !isProp(leaf.layer.text.doc)) uses.push([{ ...l, path: ['text', 'doc', 'runs', i, 'fill'] }, total * 0.1, 'text']); });
    } else if (leaf.layer.type === 'solid') uses.push([{ comp: leaf.comp, layer: leaf.layer.id, path: ['color'] }, total, 'shape']);
    else if (leaf.layer.type === 'shape') {
      const paints = new Map(); for (const s of shownAt) for (const p of s.paints ?? []) { const k = p.path.join('.'), q = paints.get(k) ?? paints.set(k, { ...p, sum: 0 }).get(k); q.sum += Math.min(1, areaOf(s.box) ? p.area / (areaOf(p.box) || p.area || 1) : 1) * s.alpha * Math.min(frameArea, areaOf(meet(s.cut, sv.frame))); }
      for (const p of paints.values()) {
        const l = { comp: leaf.comp, layer: leaf.layer.id }, use = /stroke/i.test(p.item.type) ? 'line' : 'shape', area = p.sum / sv.times.length * (use === 'line' ? 0.3 : 1);
        if (/^gradient/.test(p.item.type)) { const g = p.item.gradient ?? p.item, stops = at(g.stops, 0) ?? at(p.item.gradient, 0)?.stops ?? at(p.item.colors, 0)?.stops, where = p.item.stops ? ['stops'] : p.item.gradient ? ['gradient', 'stops'] : null; if (where && Array.isArray(stops)) stops.forEach((x, i) => uses.push([{ ...l, path: [...p.path, ...where, i, 'color'] }, area / stops.length, use])); } else uses.push([{ ...l, path: [...p.path, 'color'] }, area, use]);
      }
    }
    painted.set(leaf, uses.map((u) => u[0]));
    for (const [ref, area, use] of uses) addColour(leaf, ref, area, use, sample);
  }
  const bare = open > sv.times.length * 0.15;
  if (bare && main.background) { const f = { type: 'color', key: 'bare', refs: [{ comp: mainId, layer: null, path: ['background'] }], leaves: [], area: frameArea * (open / sv.times.length), uses: { shape: 1 }, value: toHex(main.background)?.slice(0, 7) ?? '#000000', name: 'Background', role: 'Background', ground: true, layerNames: new Set() }; swatches.set('bare', f); }

  // Words and pictures that stay behind something solid for as long as they are there
  for (const f of [...texts.values(), ...pics.values()]) f.buried = f.leaves.length > 0 && f.leaves.every((l) => l.samples.length && l.samples.every((s) => s.covered || s.z < (hiddenBelow.get(s.T) ?? -1)));

  // Expression controls that move something in view
  const reach = new Set(), scanned = new Set(), queue = seen.flatMap((leaf) => [...leaf.chain, { comp: leaf.comp, layer: leaf.layer }].map((h) => ({ ...h, leaf })));
  const visit = (v, comp, layer, leaf, depth = 0) => {
    if (!v || typeof v !== 'object' || depth > 14) return;
    if (isProp(v)) {
      if (!hasExpr(v)) return;
      for (const r of read(v.expr, comp, layer).refs) {
        if (wantsControl(r)) { const k = refKey({ ...r, part: undefined }), c = controlsUsed.get(k) ?? controlsUsed.set(k, { ref: { comp: r.comp, layer: r.layer, path: r.path }, leaves: new Set() }).get(k); c.leaves.add(leaf); }
        const l = layerOf(r), k = refKey({ ...r, part: undefined }); if (l && !scanned.has(k)) { scanned.add(k); visit(walkTo(l, r.path), r.comp, l, leaf, depth + 1); }
      }
      return;
    }
    for (const x of Array.isArray(v) ? v : Object.values(v)) if (x && typeof x === 'object') visit(x, comp, layer, leaf, depth + 1);
  };
  for (const { comp, layer, leaf } of queue) {
    let l = layer; for (let n = 0; l && n < 20; n++, l = sv.known(comp).get(l.parent)) { const k = `${comp}/${l.id}`; if (reach.has(k)) break; reach.add(k); for (const part of [l.transform, l.text, l.shapes, l.masks, l.effects, l.styles, l.remap, l.essential]) visit(part, comp, l, leaf); if (l.matte) { const m = sv.known(comp).get(l.matte.layer); if (m) for (const part of [m.transform, m.text, m.shapes, m.effects]) visit(part, comp, m, leaf); } }
  }
  for (const id of sv.comps.keys()) { const under = seen.filter((l) => l.comp === id || l.chain.some((h) => h.comp === id)).slice(0, 8); for (const l of scene.comps[id].layers) if (l.type === 'adjustment' && l.enabled !== false && !l.guide) for (const leaf of under) for (const part of [l.transform, l.effects]) { scanned.clear(); visit(part, id, l, leaf); } }
  for (const { ref, leaves } of controlsUsed.values()) {
    const l = layerOf(ref), e = l.effects[ref.path[1]], p = e.params[ref.path[3]], kind = e.match.match(/^ADBE (\w+) Control$/)?.[1] ?? { __proto__: null, color: 'Color', bool: 'Checkbox', angle: 'Angle', choice: 'Dropdown', number: 'Slider' }[p?.type]; if (!p) continue;
    const v = at(p.value, 0), name = /^ADBE/.test(e.match) ? e.name : p.name || e.name, foreign = !CONTROL.test(e.match), order = l.effects.length > ref.path[1] ? ref.path[1] : 0, base = { key: refKey(ref), refs: [ref], leaves: [...leaves], name, control: true, order };
    if (foreign && kind !== 'Color') continue;
    if (kind === 'Color') { if (![...swatches.values()].some((s) => s.key === base.key) && toHex(v)) swatches.set(base.key, { ...base, type: 'color', value: toHex(v).slice(0, 7), area: 1, uses: {}, layerNames: new Set() }); } else if (kind === 'Checkbox') fields.push({ ...base, type: 'number', toggle: true, value: v ? 1 : 0 }); else if (kind === 'Slider' || kind === 'Angle') { if (typeof v === 'number' && !hasExpr(p.value)) fields.push({ ...base, type: 'number', value: v, angle: kind === 'Angle', keyed: !!keysOf(p.value) }); } else if (kind === 'Dropdown' && typeof v === 'number') fields.push({ ...base, type: 'number', value: v, options: p.options });
  }

  const swatchList = [...swatches.values()];
  fields.push(...swatchList);

  // Sound
  const tracks = [...sv.audio.values()].map((a) => ({ ...a, asset: scene.assets?.[a.layer.asset], span: a.windows.reduce((n, [x, y]) => n + y - x, 0) })).filter((a) => a.asset).sort((a, b) => b.span - a.span);
  if (tracks.length) fields.push({ type: 'audio', key: 'music', refs: tracks.filter((t) => t.asset.id === tracks[0].asset.id).map((t) => ({ comp: t.comp, layer: t.layer.id })), leaves: [], asset: tracks[0].asset.id, value: `media:${tracks[0].asset.id}`, name: tracks[0].asset.name, file: tracks[0].asset.file, effects: tracks.filter((t) => t.asset.id !== tracks[0].asset.id) });

  // Published controls take over the fields they drive
  const published = [], dead = [];
  const timeIn = (leaf, comp) => { const s0 = spot(leaf); let t = s0.T + sv.start; for (const h of leaf.chain) { if (h.comp === comp) return t; t = layerTime(h.layer, t); } return leaf.comp === comp ? s0.t : t; };
  const carries = (leaf, ref) => [...leaf.chain, { comp: leaf.comp, layer: leaf.layer }].some((h) => h.comp === ref.comp && [h.layer, ...parentsOf(h.layer, sv.known(h.comp))].some((l) => l.id === ref.layer));
  controls.forEach((c, order) => {
    const ref = c.at ? locate(scene, { comp: c.at.comp, layer: c.at.layer, path: c.at.path }) : c.layer !== undefined ? locate(scene, c) : null; if (!ref) { dead.push(c); return; }
    const l = layerOf(ref), p = ref.path.length ? walkTo(l, ref.path) : undefined, base = { published: true, order, name: c.name, home: c.group }, k = refKey(ref);
    const hits = seen.filter((leaf) => (ref.path[0] === 'transform' ? carries(leaf, ref) : (leaf.comp === ref.comp && leaf.layer.id === ref.layer) || leaf.chain.some((h) => h.comp === ref.comp && h.layer.id === ref.layer))), shown = hits.length ? hits : [...(controlsUsed.get(k)?.leaves ?? [])];
    const rest = shown[0] ? timeIn(shown[0], ref.comp) : 0, v = at(p, rest) ?? unset(ref.path);
    const take = (f, x) => { Object.assign(f, base, x); published.push(f); if (!fields.includes(f)) fields.push(f); };
    if (STOCK.test(c.name.replace(/[_\s]+\d+$/, ''))) base.stock = true;
    if (c.kind === 'text') { const f = fields.find((x) => x.type === 'text' && x.refs.some((r) => refKey(r) === k)); if (f?.published) return; if (f) take(f, { font: c.font }); else if (hits.length || plain(v?.text)) take({ type: 'text', key: k, refs: [ref], leaves: hits, value: String(v?.text ?? c.value ?? ''), style: v ?? {}, name: c.name, unseen: !hits.length }, { font: c.font }); else dead.push(c); } else if (c.kind === 'color') {
      const whole = fields.find((x) => x.type === 'color' && x.key === k) ?? null, mixed = whole ? null : fields.find((x) => x.type === 'color' && x.refs.some((r) => refKey(r) === k)), leaves = whole?.leaves.length ? whole.leaves : shown;
      const mine = mixed?.samples?.filter((x) => painted.get(x.leaf)?.some((r) => refKey(r) === k)) ?? [], share = mixed ? mixed.area / mixed.refs.length : 1;
      if (mixed) { mixed.refs = mixed.refs.filter((r) => refKey(r) !== k); mixed.area -= share; mixed.samples = mixed.samples?.filter((x) => !mine.includes(x)); }
      if (!leaves.length && !whole) { dead.push(c); return; }
      take(whole ?? { type: 'color', key: k, refs: [ref], leaves, area: share, samples: mine, uses: { ...(mixed?.uses ?? {}) }, layerNames: new Set(), value: toHex(v)?.slice(0, 7) ?? '#000000' }, {});
    } else if (['toggle', 'number', 'choice', 'multi', 'point'].includes(c.kind)) {
      const own = fields.find((x) => x.key === k), leaves = own?.leaves?.length ? own.leaves : shown; if (!leaves.length) { dead.push(c); return; }
      if (own) own.gone = true;
      if (c.kind === 'point' || (Array.isArray(v) && c.kind !== 'multi') || isSplit(p)) { const pt = isSplit(p) ? [at(p.x, rest), at(p.y, rest)] : Array.isArray(v) ? v : [0, 0]; ['sideways', 'up or down'].forEach((way, i) => take({ type: 'number', key: `${k}:${i}`, refs: [{ ...ref, part: i }], leaves, value: pt[i] ?? 0, place: way, room: i ? main.height : main.width }, { order: order + i / 10 })); } else if (c.kind === 'multi') { const pt = Array.isArray(v) ? v : [Number(v) || 0]; take({ type: 'number', key: k, refs: [{ ...ref, even: true }], leaves, value: pt[0], percent: ref.path.at(-1) === 'scale' }, {}); } else take({ type: 'number', key: k, refs: [ref], leaves, value: c.kind === 'toggle' ? (v ? 1 : 0) : Number(v) || 0, toggle: c.kind === 'toggle', options: c.options, min: c.min, max: c.max, percent: ['opacity', 'scale'].includes(ref.path.at(-1)) }, {});
    } else if (c.kind === 'image') { const f = fields.find((x) => x.type === 'image' && (x.refs.some((r) => r.comp === ref.comp && r.layer === ref.layer) || (l.comp && x.comp === l.comp) || (l.asset && x.asset === l.asset))); if (f) take(f, { optional: false }); else take({ type: 'image', key: l.asset ?? l.comp ?? k, refs: [{ comp: ref.comp, layer: ref.layer }], leaves: hits, comp: l.comp, asset: l.asset, value: `media:${l.asset ?? l.comp}`, size: l.size }, {}); }
  });
  // What lies behind each text colour, so brands can keep it readable.
  const inks = fields.filter((f) => f.type === 'color' && !f.gone && f.refs.length), swatchOf = (leaf) => { const r = painted.get(leaf)?.[0]; return r && inks.find((s) => s.refs.some((x) => refKey(x) === refKey(r))); };
  for (const f of inks) {
    if (!f.uses.text) continue; f.over = new Map();
    for (const { leaf, sample } of (f.samples ?? []).filter((x) => x.leaf.layer.type === 'text')) {
      const under = (byTime.get(sample.T) ?? []).find(({ leaf: o, s }) => s.z < sample.z && !s.matte && s.alpha > 0.6 && ['solid', 'shape', 'footage'].includes(o.layer.type) && areaOf(meet(s.box, sample.box)) > areaOf(sample.box) * 0.6 && (o.layer.type !== 'shape' || s.paints?.some((p) => /fill/i.test(p.item.type))));
      const to = !under ? (bare ? 'bare' : null) : under.leaf.layer.type === 'footage' ? 'picture' : swatchOf(under.leaf)?.key; if (to && to !== f.key) f.over.set(to, (f.over.get(to) ?? 0) + areaOf(sample.box));
    }
  }
  return { survey: sv, fields: fields.filter((f) => !f.gone && (f.refs.length || f.type === 'audio')), published, dead, notes, bare, main, spot };
}
// Names After Effects gives a property when the designer did not.
const STOCK = /^(?:source text|[xyz]? ?position|scale|opacity|rotation|anchor point|slider|checkbox|color|colour|angle|size|slider control|checkbox control|color control)$/i;
const isSplit = (p) => !!p && typeof p === 'object' && !Array.isArray(p) && !isProp(p) && ('x' in p || 'y' in p);

// ---- grouping, naming and ordering ----
const PERSON = /lower.?third|speaker|\bname|news|interview|presenter|title.?bar|banner/i;
const SCENE = /\b(?:scene|slide|intro|outro|opener|opening|ending|end|part|section|page|screen|chapter|logo|title|quote|team|contact|product|step|feature|headline|cover)\b/i;
const median = (l) => l.sort((a, b) => a - b)[l.length >> 1];

function span(f, sv) {
  const T = []; for (const l of f.leaves) { const c = clarity(l); for (const [t, s] of c) if (s > 0.3) T.push(t); }
  if (!T.length) for (const l of f.leaves) for (const w of l.windows) T.push(...w);
  if (f.stepT !== undefined && f.leaves[0]) { const l = f.leaves[0], s = l.samples; if (s.length > 1) { const k = (s.at(-1).T - s[0].T) / (s.at(-1).t - s[0].t || 1), from = s[0].T + (f.stepT - s[0].t) * k; const later = T.filter((t) => t >= from - 1e-6); if (later.length) return [Math.max(0, from), Math.min(later.at(-1), sv.duration)]; } }
  return T.length ? [Math.min(...T), Math.max(...T)] : [0, sv.duration];
}
const overlap = (a, b) => Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0])) / Math.max(1e-6, Math.min(a[1] - a[0], b[1] - b[0]));

function scenes(list, sv, scene, depth = 0) {
  let d = depth;
  const deep = (f, n) => f.leaves[0]?.chain[n]?.layer, one = (n) => new Set(list.map((f) => deep(f, n)?.id ?? `leaf${f.key}`)).size === 1 && deep(list[0], n);
  while (d < 14 && list.length > 1 && one(d)) d++;
  const buckets = new Map();
  for (const f of list) { const l = deep(f, d), k = l ? `c${l.id}` : `f${f.key}`; if (!buckets.has(k)) buckets.set(k, { fields: [], names: l ? [scene.comps[l.comp]?.name, l.name] : [] }); buckets.get(k).fields.push(f); }
  const all = [...buckets.values()].map((b) => { const s = b.fields.map((f) => f.span); return { ...b, span: [Math.min(...s.map((x) => x[0])), Math.max(...s.map((x) => x[1]))] }; });
  const lasting = all.filter((b) => b.span[1] - b.span[0] > sv.duration * 0.7), brief = all.filter((b) => !lasting.includes(b)), out = [];
  const spread = brief.length > 1 && Math.max(...brief.map((b) => b.span[0])) - Math.min(...brief.map((b) => b.span[0])) > 0.3;
  for (const b of (spread ? brief : all).sort((a, c) => a.span[0] - c.span[0])) {
    const home = out.find((g) => overlap(g.core, b.span) > 0.6 && Math.abs((g.core[0] + g.core[1]) / 2 - (b.span[0] + b.span[1]) / 2) < Math.max(g.core[1] - g.core[0], b.span[1] - b.span[0]) * 0.6);
    if (home) { home.fields.push(...b.fields); home.names.push(...b.names); home.span = [Math.min(home.span[0], b.span[0]), Math.max(home.span[1], b.span[1])]; } else out.push({ ...b, core: b.span, names: [...b.names] });
  }
  if (spread && lasting.length) out.push({ fields: lasting.flatMap((b) => b.fields), names: lasting.flatMap((b) => b.names), span: [0, sv.duration], lasting: true });
  return { list: out, depth: d };
}

const nice = (n) => { const p = 10 ** Math.floor(Math.log10(Math.max(1e-6, n))); const x = n / p; return (x <= 1 ? 1 : x <= 2 ? 2 : x <= 5 ? 5 : 10) * p; };
const round = (n, d = 3) => Math.round(n * 10 ** d) / 10 ** d;
function range(f) {
  const v = f.value; let { min, max } = f;
  if (f.options?.length) return { min: 1, max: f.options.length, step: 1 };
  if (f.place) return { min: Math.floor(v - f.room), max: Math.ceil(v + f.room), step: 1, unit: 'px' };
  if (f.angle) return { min: Math.min(-180, v), max: Math.max(360, v), step: 1, unit: '°' };
  if (f.percent) return { min: 0, max: Math.max(100, f.refs[0]?.path?.at(-1) === 'opacity' ? 100 : 300, v), step: 1, unit: '%' };
  if (!(typeof min === 'number' && typeof max === 'number' && max > min)) { min = v < 0 ? -nice(-v * 2) : 0; max = Math.abs(v) <= 1 && v % 1 ? 1 : v === 100 && /size|scale|zoom|width|height/i.test(f.name) ? 200 : v <= 100 && v >= 0 ? 100 : nice(Math.abs(v) * 2); }
  min = Math.min(min, v); max = Math.max(max, v); const wide = max - min;
  return { min: round(min), max: round(max), step: wide <= 2 ? 0.01 : wide <= 20 ? 0.1 : 1 };
}

const FORMAT = [['16x9', 16 / 9], ['1x1', 1], ['9x16', 9 / 16]];
export function shapeOf(w, h) {
  const hit = FORMAT.find(([, r]) => Math.abs(w / h / r - 1) < 0.006), k = Math.min(1, 1920 / Math.max(w, h)), even = (n) => Math.max(2, Math.round((n * k) / 2) * 2);
  return { id: hit?.[0] ?? 'original', size: { w: even(w), h: even(h) } };
}

// Builds the manifest the editor reads. Returns { manifest, fields, needs data }.
export function buildFields(scene, { main, controls = [], include = {}, labels = {}, id = 'import', name = 'Imported video', app = scene.app, file = '' } = {}) {
  const found = findFields(scene, main, { controls }), { survey: sv, fields } = found, comp = found.main, title = `${name} ${comp.name}`, person = PERSON.test(title.replace(/[_-]+/g, ' '));
  for (const f of fields) f.span = span(f, sv);
  const scaleOf = (f) => { const l = f.leaves[0]; return l ? (found.spot(l).scale || 1) : 1; };
  const texts = fields.filter((f) => f.type === 'text'), images = fields.filter((f) => f.type === 'image'), colours = fields.filter((f) => f.type === 'color'), knobs = fields.filter((f) => f.type === 'number'), sound = fields.filter((f) => f.type === 'audio');
  for (const f of texts) { f.px = round((f.style.size || 40) * (f.leaves[0] && found.spot(f.leaves[0]).vague ? 1 : scaleOf(f)), 1); if (!f.published && (f.buried || f.px < Math.min(comp.width, comp.height) * 0.007)) f.optional = true; }
  for (const f of texts) if (f.unseen) f.optional = true;
  for (const f of images) if (f.buried && !f.published && !f.logo) f.optional = true;

  // Groups
  const groups = [], content = [...texts.filter((f) => !f.optional), ...images.filter((f) => !f.optional)];
  const homes = [...new Set(content.filter((f) => f.published && f.home).map((f) => f.home))];
  const add = (gid, label, list, extra = {}) => { if (list.length) groups.push({ id: gid, label, fields: list, ...extra }); };
  for (const h of homes) { const list = content.filter((f) => f.published && f.home === h); add(slug(h), tidyName(h), list, { designer: true }); }
  let loose = content.filter((f) => !(f.published && f.home));
  const mine = loose.filter((f) => f.published); if (mine.length && (mine.length < 9 || !loose.some((f) => !f.published))) { add('text', mine.some((f) => f.type === 'image') ? (mine.some((f) => f.type === 'text') ? 'Text and pictures' : 'Pictures') : person && mine.length < 4 ? 'Speaker' : 'Text', mine, { designer: true }); loose = loose.filter((f) => !f.published); }
  if (loose.length) {
    const brief = person || sv.duration < 5, found2 = brief ? [{ fields: [...loose], names: [], span: [0, sv.duration] }] : []; const split = (list, depth, level) => { const r = scenes(list, sv, scene, depth); for (const g of r.list) if (level < 3 && g.fields.length > 10 && r.list.length === 1) { const inner = scenes(g.fields, sv, scene, r.depth + 1); if (inner.list.length > 1) { found2.push(...inner.list); continue; } found2.push(g); } else found2.push(g); }; if (!brief) split(loose, 0, 0);
    if (found2.length === 1 && loose.length > 5 && !person) {
      const all = found2[0].fields, parts = new Map(), depth = scenes(all, sv, scene, 0).depth;
      for (const f of all) { const l = f.leaves[0]?.chain[depth]?.layer, c = l && scene.comps[l.comp], k = c && !isGeneric(c.name) && !isFileNoise(c.name) && c.name; if (k && f.comp !== c.id) parts.set(k, [...(parts.get(k) ?? []), f]); }
      const nests = [...parts].filter(([, l]) => l.length > 1 && l.length < all.length), left = all.filter((f) => !nests.some(([, l]) => l.includes(f))), pics = left.filter((f) => f.type === 'image'), words = left.filter((f) => f.type === 'text');
      if (nests.length || (pics.length && words.length > 3)) found2.splice(0, 1, ...[...(words.length && pics.length && words.length > 3 ? [['Text', words], ['Pictures', pics]] : [[left.length && pics.length === left.length ? 'Pictures' : pics.length ? 'Text and pictures' : 'Text', left]]), ...nests].filter(([, l]) => l.length).map(([label, l]) => ({ fields: l, names: [], fixed: tidyName(label), span: [Math.min(...l.map((f) => f.span[0])), Math.max(...l.map((f) => f.span[1]))] })));
    }
    found2.sort((a, b) => (a.lasting ? 1 : 0) - (b.lasting ? 1 : 0) || (a.fixed ? 0 : a.span[0] - b.span[0]));
    const seenNames = new Map(); let n = 0;
    for (const g of found2) {
      const pick = g.names.filter(Boolean).filter((x) => !isGeneric(x) && !isFileNoise(x) && !/\b(?:control|render|pre ?comp|main comp|matte|placeholder|image|photo|text|media|footage)s?\b/i.test(x.replace(/[_-]+/g, ' '))).sort((a, b) => (SCENE.test(b.replace(/[_-]+/g, ' ')) ? 1 : 0) - (SCENE.test(a.replace(/[_-]+/g, ' ')) ? 1 : 0) || a.length - b.length)[0];
      g.label = found2.length === 1 ? null : g.lasting ? 'Throughout' : g.fields.every((f) => f.logo) ? 'Logo' : pick && tidyName(pick).length <= 28 ? tidyName(pick) : null;
      // A nested composition's name does not fit a group that also holds text or pictures from outside it.
      if (!g.lasting && g.label && pick && g.label === tidyName(pick) && g.fields.some((f) => ![f.leaves[0]?.layer, ...(f.leaves[0]?.chain ?? []).map((c) => c.layer)].some((l) => l && (l.name === pick || scene.comps[l.comp]?.name === pick)))) g.label = found2.filter((x) => !x.lasting).length > 1 ? null : g.fields.every((f) => f.type === 'text') ? 'Main text' : g.fields.every((f) => f.type === 'image') ? 'Pictures' : 'Text and pictures';
      if (g.label) seenNames.set(g.label, (seenNames.get(g.label) ?? 0) + 1);
    }
    const flow = found2.filter((g) => !g.lasting), numbered = flow.length > 2 && flow.filter((g) => g.label && !/^logo$/i.test(g.label)).length < flow.length * 0.6;
    for (const g of found2) {
      const hasText = g.fields.some((f) => f.type === 'text'), hasPic = g.fields.some((f) => f.type === 'image'), what = hasText && hasPic ? 'Text and pictures' : hasText ? (person && g.fields.length < 4 ? 'Speaker' : 'Text') : 'Pictures'; let label = g.label, gid;
      if (g.fixed) { add(slug(g.fixed), g.fixed, g.fields, { span: g.span, flat: true }); continue; }
      if (!g.lasting) n++;
      if (found2.length === 1) { label = groups.length ? `More ${what.toLowerCase()}` : what; gid = groups.length ? 'more' : slug(what); } else if (g.lasting) gid = 'whole'; else if (!label || seenNames.get(label) > 1 || (numbered && !/logo|intro|outro|open|end/i.test(label))) { label = `Scene ${n}`; gid = `scene${n}`; } else gid = /^(?:scene|slide|part|section|page) \d+$/i.test(label) ? slug(label).replace(/^\w+?(?=\d)/, 'scene') : `scene${n}`;
      add(gid, label, g.fields, { span: g.span });
    }
  }
  const byPart = (g) => { if (g.fields.length < 13) return [g]; const parts = new Map(); for (const f of g.fields) { const k = /^(\p{L}+ \d+) \S/u.exec(tidyName(f.name ?? ''))?.[1] ?? g.label; parts.set(k, [...(parts.get(k) ?? []), f]); } return parts.size < 2 || parts.size > 12 || [...parts.values()].some((l) => l.length < 2 && parts.size > 4) ? [g] : [...parts].map(([label, l]) => ({ ...g, id: slug(label), label, fields: l })); };
  groups.splice(0, groups.length, ...groups.flatMap((g) => (g.designer ? byPart(g) : [g])));
  const ids = new Set(); for (const g of groups) { const base = g.id; for (let k = 2; ids.has(g.id); k++) g.id = `${base}${/\d$/.test(base) ? 'b' : ''}${k}`; ids.add(g.id); }

  // Labels
  for (const g of groups) {
    const order = (f) => (g.designer ? f.order : 0), list = g.fields; g.time = bestTime(list.flatMap((f) => f.leaves.map((leaf) => ({ leaf, weight: (f.type === 'text' ? 1 : 0.6) / f.leaves.length }))), sv.times);
    // Steps of time: a field that is only seen after another has gone comes later. Within a step, words by size, then pictures.
    for (const f of list) { const x = f.leaves[0] && found.spot(f.leaves[0]); f.top = x ? x.box[1] + x.box[3] / 2 : 0; if (f.type === 'text') f.tier = Math.round(Math.log(Math.max(1, f.px)) / Math.log(1.7)); }
    const byStart = [...list].sort((a, b) => a.span[0] - b.span[0]); let step = 0, until = byStart[0]?.span; for (const f of byStart) { if (overlap(until, f.span) < 0.25 && f.span[0] > until[0]) { step++; until = f.span; } else until = [until[0], Math.max(until[1], Math.min(f.span[1], until[1]))]; f.step = step; }
    list.sort((a, b) => (g.designer ? order(a) - order(b) : 0) || a.step - b.step || (a.type === b.type ? 0 : a.type === 'text' ? -1 : 1) || (b.tier ?? 0) - (a.tier ?? 0) || a.top - b.top || (b.px ?? 0) - (a.px ?? 0));
    const free = []; for (const f of list) {
      if (f.published && f.type === 'text') {
        const said = tidyName(f.name), role = roleOf(f.value, { person }); f.label = said || 'Text';
        if (/^(?:main |header |sub)?(?:text|title|line)(?: (?:\d+|[A-D]))?$/i.test(said) && ['Name', 'Role', 'Email', 'Web address', 'Phone number', 'Social handle'].includes(role) && (person || list.length < 4)) { f.said = said; f.label = role; } else if (f.stock) { f.label = null; free.push(f); } continue;
      }
      if (f.published) { f.label = tidyName(f.name) || 'Picture'; continue; }
      if (f.type === 'image') {
        const noun = f.logo ? 'Logo' : f.video && !f.comp ? 'Video' : /\b(?:portrait|avatar)\b/i.test(f.name ?? '') ? 'Portrait' : 'Photo', words = tidyName(f.name ?? '').replace(/\((.*)\)/, ''), no = /(\d+)\s*$/.exec(words)?.[1];
        f.label = f.logo ? 'Logo' : isGeneric(f.name) || isFileNoise(f.name ?? '') || PICTURE.test(words) ? `${noun}${no && !isFileNoise(f.name) ? ` ${no}` : ''}` : words; continue;
      }
      const named = !isGeneric(f.name, f.value) && !isFileNoise(f.name) ? tidyName(f.name, { max: 30 }) : null, lone = !named && f.fromComp !== main && !isGeneric(scene.comps[f.fromComp]?.name ?? '', f.value) && scene.comps[f.fromComp].layers.filter((l) => l.type === 'text').length === 1 ? tidyName(scene.comps[f.fromComp].name, { max: 30 }) : null;
      const role = roleOf(f.value, { person }), usable = [named, lone].find((x) => x && x.split(' ').length <= 5 && !/\b(?:pre ?comp|comp|render|matte|scene|animation|main)\b/i.test(x) && x.toLowerCase() !== g.label.toLowerCase());
      f.label = usable ?? role ?? null; if (!f.label) free.push(f);
    }
    free.sort((a, b) => b.px - a.px); const lead = Math.max(0, ...list.filter((f) => f.label).map((f) => f.px ?? 0)), top = Math.max(lead, free[0]?.px ?? 0), big = lead > (free[0]?.px ?? 0) * 1.15 || list.some((f) => /^(?:main )?(?:title|headline|name)$/i.test(f.label ?? ''));
    const second = free.find((f) => f.px < top * 0.86)?.px ?? 0;
    free.forEach((f) => { f.label = !big && f.px >= top * 0.86 && (f === free[0] || free.length < 7 || f.span[0] !== free[0].span[0]) ? (free.filter((x) => x.px >= top * 0.86).length > 3 ? 'Line' : 'Title') : f.px >= top * 0.45 || f.px >= second * 0.95 ? (free.length > 5 ? 'Line' : 'Subtitle') : 'Small text'; });
    const prices = list.filter((f) => f.label === 'Price'), worth = (f) => Number(f.value.replace(/[^\d.]/g, '')); if (prices.length === 2 && worth(prices[0]) !== worth(prices[1])) (worth(prices[0]) > worth(prices[1]) ? prices[0] : prices[1]).label = 'Old price';
    const uses = new Map(); for (const f of list) { const k = f.label.toLowerCase(); uses.set(k, [...(uses.get(k) ?? []), f]); }
    for (const [, same] of uses) if (same.length > 1) { const taken = new Set(list.map((f) => f.label.toLowerCase())); let n = 1; const base = same[0].label.replace(/ \d+$/, ''); for (const f of same) { while (taken.has(`${base} ${n}`.toLowerCase())) n++; f.label = `${base} ${n}`; taken.add(f.label.toLowerCase()); } }
  }

  // Colours
  const rest = colours.filter((f) => !f.published && !f.control), chosen = colours.filter((f) => f.published || f.control).sort((a, b) => (b.published ? 1 : 0) - (a.published ? 1 : 0) || a.order - b.order), frame = areaOf(sv.frame);
  const vivid = (h) => { const c = rgb(h); return Math.max(...c) - Math.min(...c) > 40; }, alike = (a, b) => near(a.value, b.value, 5) && (vivid(a.value) || !!a.uses.text === !!b.uses.text);
  for (let i = 0; i < chosen.length; i++) { const f = chosen[i], twin = !f.published && chosen.slice(0, i).find((g) => !g.published && g.value === f.value && tidyName(g.name) === tidyName(f.name)); if (!twin) continue; twin.refs.push(...f.refs); twin.leaves.push(...f.leaves); twin.area += f.area; for (const [k, v] of Object.entries(f.uses)) twin.uses[k] = (twin.uses[k] ?? 0) + v; for (const g of colours) if (g.over?.has(f.key)) g.over.set(twin.key, g.over.get(f.key)); chosen.splice(i--, 1); }
  rest.sort((a, b) => b.area - a.area); const simple = [];
  for (const f of rest) { const twin = !f.ground && (simple.find((g) => !g.ground && alike(g, f)) ?? chosen.find((g) => !g.keepOwn && alike(g, f))); if (twin) { twin.refs.push(...f.refs); twin.leaves.push(...f.leaves); twin.area += f.area; for (const [k, v] of Object.entries(f.uses)) twin.uses[k] = (twin.uses[k] ?? 0) + v; twin.also = [...(twin.also ?? []), f.value]; for (const g of colours) if (g.over?.has(f.key)) { g.over.set(twin.key, g.over.get(f.key)); } } else simple.push(f); }
  const ground = simple.find((f) => f.ground) ?? simple.find((f) => f.area > frame * 0.3 && f.leaves.some((l) => l.samples.some((s) => areaOf(meet(s.box, sv.frame)) > frame * 0.85)));
  let accents = 0, letters = 0, lines = 0; const cap = Math.max(4, 8 - chosen.length);
  const words = simple.filter((f) => f !== ground && (f.uses.text ?? 0) > ((f.uses.shape ?? 0) + (f.uses.line ?? 0)) * 0.8), wordShare = words.length;
  simple.forEach((f, i) => {
    f.optional = i >= cap || (f.area < frame * 0.00002 && i > 3);
    const called = new Set([...f.layerNames].map((n) => tidyName(n).replace(/ \d+$/, ''))), own = called.size === 1 && f.uses.shape && [...called][0];
    if (f !== ground && !words.includes(f) && own && own.length < 22 && !isGeneric(own) && !/\b(?:matte|mask|layer|control|solid)\b/i.test(own)) f.label = own; else if (f === ground) f.label = 'Background'; else if (words.includes(f)) { letters++; f.label = wordShare === 1 ? 'Text' : letters === 1 ? 'Main text' : letters === 2 ? 'Second text' : `Text ${letters}`; } else if (!f.uses.shape && f.uses.line) { lines++; f.label = lines === 1 ? 'Lines' : `Lines ${lines}`; } else { accents++; f.label = accents === 1 ? 'Main colour' : accents === 2 ? 'Second colour' : accents === 3 ? 'Accent colour' : `Accent colour ${accents - 2}`; }
  });
  for (const f of knobs) for (const t of texts) if (t.said) f.name = tidyName(f.name).replace(new RegExp(`^${t.said}(?= |$)`, 'i'), t.label);
  const upper = (s) => s.trim().replace(/^\p{Ll}/u, (c) => c.toUpperCase()), crisp = (s) => upper(tidyName(s).replace(/\bcolour control\b/i, 'colour').replace(/^(?:fill|tint)(?: \d+)?$/i, 'Highlight')) || 'Colour';
  const renamed = texts.filter((f) => f.said).map((f) => [f.said, f.label]);
  for (const f of chosen) { f.label = crisp(f.name); if (f.stock) f.label = f.uses.text && !f.uses.shape ? 'Text' : 'Colour'; for (const [was, now] of renamed) f.label = f.label.replace(new RegExp(`^${was}(?= |$)`, 'i'), now); if (/^colour(?: \d+)?$/i.test(f.label)) f.label = f.uses.text && !f.uses.shape ? 'Text' : f.label; }
  const settings = knobs.filter((f) => !f.published || true).sort((a, b) => (b.published ? 1 : 0) - (a.published ? 1 : 0) || a.order - b.order);
  settings.forEach((f, i) => { f.label = tidyName(f.name) || 'Setting'; if (f.place) f.label = `${/position|move/i.test(f.label) ? f.label.replace(/\s*(?:position|move)\b/i, '') || 'Move' : f.label} ${f.place}`; if (f.toggle) f.label = f.label.replace(/\s*\bon (?:or )?off\b/i, '') || f.label; f.label = upper(f.label); if (f.toggle && !/^(?:show|hide|use|enable|turn|add|with|is|has)\b|\b(?:skew|slant|blur|loop|reverse|flip|invert|mirror|on|off|3D)\b/i.test(f.label)) f.label = `Show ${/^[A-Z\d]{2,}/.test(f.label) ? f.label : f.label.charAt(0).toLowerCase() + f.label.slice(1)}`; f.optional = (f.stock && settings.filter((x) => x.stock).length > 6) || !f.published && (i > 15 || /^(?:slider|checkbox|angle) control|range selector|typing effect/i.test(f.name.replace(/_/g, ' ')) || f.keyed); });
  const clash = (list) => { const u = new Map(); for (const f of list) { const k = f.label.toLowerCase(), n = (u.get(k) ?? 0) + 1; u.set(k, n); if (n > 1) f.label = /\d$/.test(f.label) ? `${f.label} (${n === 2 ? 'second' : n})` : `${f.label} ${n}`; } }; clash([...chosen, ...simple]); clash(settings);
  const extras = [...images, ...texts].filter((f) => f.optional && !groups.some((g) => g.fields.includes(f))); for (const f of extras) f.label = f.type === 'text' ? (f.published ? tidyName(f.name) || 'Text' : f.buried ? 'Covered text' : 'Tiny text') : isFileNoise(f.name ?? '') || isGeneric(f.name) ? (f.video ? 'Overlay video' : 'Texture') : tidyName(f.name); clash(extras);

  const timeFor = (list) => bestTime(list.flatMap((f) => f.leaves.slice(0, 12).map((leaf) => ({ leaf, weight: 1 / Math.min(12, f.leaves.length) }))), sv.times);
  const home = bestTime(content.flatMap((f) => f.leaves.map((leaf) => ({ leaf, weight: (f.type === 'text' ? 1 : 0.8) / f.leaves.length }))).concat([...sv.leaves.values()].filter((l) => l.samples.length && !l.matte).slice(0, 400).map((leaf) => ({ leaf, weight: 0.02 }))), sv.times);
  const palette = [...chosen, ...simple]; add('colours', 'Colours', palette, { time: palette.length ? home : 0 });
  const setGroups = [...new Set(settings.filter((f) => f.home).map((f) => f.home))]; for (const h of setGroups) { const list = settings.filter((f) => f.home === h), g = groups.find((x) => x.designer && x.label === tidyName(h)); if (g) g.fields.push(...list); else add(/^edit$/i.test(h) ? 'layout' : slug(h), /^edit$/i.test(h) ? 'Layout' : /\bon\b.{0,3}\boff\b/i.test(h) ? 'Show or hide' : tidyName(h), list, { time: home }); }
  add('settings', 'Settings', settings.filter((f) => !f.home), { time: home }); for (const [gid, label, list] of [['unused', 'Hidden or tiny text', extras.filter((f) => f.type === 'text')], ['extras', 'Textures and overlays', extras.filter((f) => f.type !== 'text')]]) add(gid, label, list, { time: list.length ? timeFor(list) : 0 });
  const track = sound[0] ?? { type: 'audio', key: 'music', refs: [], leaves: [], value: '' }; track.label = 'Soundtrack'; const last = [track];
  if (found.bare) last.unshift({ type: 'image', key: 'backdrop', refs: [], leaves: [], value: '', label: 'Picture behind', backdrop: true });
  add('sound', found.bare ? 'Backdrop and sound' : 'Sound', last, { time: home });

  // Slots
  const slots = [], used = new Set(), all = [], single = groups.filter((g) => g.fields.some((f) => f.type === 'text' || (f.type === 'image' && !f.optional && !f.backdrop))).length === 1;
  const unique = (s) => { let x = s; for (let n = 2; used.has(x) || used.has(`${x}.scale`); n++) x = `${s}${/\d$/.test(s) ? '_' : ''}${n}`; used.add(x); return x; };
  let shown = 0;
  for (const g of groups) for (const f of g.fields) {
    const scoped = ['text', 'image'].includes(f.type) && !single && !g.flat && !f.logo && !f.optional && !f.backdrop, base = f.key === 'music' ? 'music' : f.backdrop ? 'backdrop' : f.logo ? 'logo' : f.toggle ? `${slug(f.label.replace(/^Show /, ''))}.show` : f === ground ? 'background' : f.type === 'color' ? slug(f.label.replace(/ colour$/i, '')) : slug(f.label);
    f.id = unique(f.type === 'color' && used.has(base) && !used.has(`${base}Colour`) ? `${base}Colour` : scoped ? `${g.id}.${base}` : base); if (f.type === 'text' && ++shown > 150) f.optional = true;
  }
  const keyId = new Map(colours.map((f) => [f.key, f.id])); for (const f of simple) for (const k of rest) if (k !== f && f.also?.includes(k.value) && !k.id) keyId.set(k.key, f.id);
  for (const g of groups) for (const f of g.fields) {
    const s = { id: f.id, group: g.id, label: (Object.hasOwn(labels, f.id) && plain(labels[f.id]).slice(0, 60)) || f.label, type: f.type, default: f.value }, on = Object.hasOwn(include, f.id) ? !!include[f.id] : !f.optional;
    if (f.leaves.length && f.type !== 'audio') { const clear = Math.max(0, ...f.leaves.map((l) => clarity(l).get(g.time) ?? 0)), best = Math.max(0, ...f.leaves.flatMap((l) => [...clarity(l).values()])); if (clear < best * 0.5 || (f.stepT !== undefined && (g.time < f.span[0] || g.time > f.span[1]))) s.time = round(f.stepT !== undefined ? (f.span[0] + f.span[1]) / 2 : timeFor([f])); }
    if (f.type === 'text') {
      const lines = f.value.split('\n').length, box = f.style.box, fit = box ? Math.max(lines, Math.min(lines * 2 + 1, Math.floor(box[3] / (f.style.leading || f.style.size * 1.2 || 48)))) : lines;
      Object.assign(s, { maxLines: Math.max(1, box || f.value.length > 40 ? Math.max(2, fit) : fit), size: f.px, scale: true, target: { kind: 'text', refs: f.refs.map(({ comp: c, layer }) => ({ comp: c, layer })) } }); if (s.maxLines > 1) s.multiline = true; if (box) s.box = true; if (f.only !== undefined) s.target.only = f.only; if (f.style.caps) s.caps = true; if (f.unseen) s.help = 'Not in view in this video';
    } else if (f.type === 'image') { Object.assign(s, { target: f.backdrop ? { kind: 'backdrop' } : { kind: 'image', refs: f.refs, ...(f.asset && { asset: f.asset }), ...(f.comp && { comp: f.comp }) } }); if (f.size?.[0]) s.size = f.size.map((n) => Math.round(n)); if (f.video) s.media = 'video'; if (f.backdrop) s.help = 'Shown behind everything. Leave empty for the plain background.'; } else if (f.type === 'color') { s.target = { kind: 'color', refs: f.refs, ...(f.also && { also: f.also }) }; s.role = f === ground || (/\b(?:background|bg)\b/i.test(f.label) && !f.uses.text) ? 'background' : f.uses.text && f.uses.text > (f.uses.shape ?? 0) + (f.uses.line ?? 0) ? 'text' : f.uses.shape || f.uses.line ? 'shape' : /text|title|name/i.test(f.label) ? 'text' : /back|bg/i.test(f.label) ? 'background' : 'shape'; s.share = round(Math.min(1, f.area / frame), 4); const over = [...(f.over ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0]; if (over) s.over = over === 'picture' ? 'picture' : keyId.get(over); if (!s.over) delete s.over; } else if (f.type === 'number') { Object.assign(s, f.toggle ? { min: 0, max: 1, step: 1, toggle: true } : range(f)); s.default = f.toggle ? s.default : round(f.value); if (f.options?.length) s.options = f.options; s.target = { kind: f.toggle ? 'toggle' : 'number', refs: f.refs }; } else { s.target = { kind: 'audio', refs: f.refs, ...(f.asset && { asset: f.asset }) }; }
    all.push({ id: s.id, label: s.label, type: f.toggle ? 'toggle' : f.type, group: g.label, default: s.default, included: on, published: !!f.published, count: f.refs.length });
    if (!on) continue; slots.push(s);
    if (f.type === 'text') slots.push({ id: `${s.id}.scale`, group: g.id, label: `${s.label} size`, type: 'number', default: 100, min: 40, max: 160, step: 5, unit: '%', for: s.id, target: { kind: 'size', refs: s.target.refs, ...(f.only !== undefined && { only: f.only }) } });
  }
  const live = groups.filter((g) => slots.some((s) => s.group === g.id)).map((g) => ({ id: g.id, label: g.label, time: round(Math.min(g.time ?? home, sv.duration)) })), form = shapeOf(comp.width, comp.height), others = FORMAT.map((x) => x[0]).filter((x) => x !== form.id);
  const manifest = { id, name, tagline: '', imported: true, source: { app, file, comp: comp.name, fonts: [], substitutions: [], notes: [] }, comp: main, start: round(sv.start, 6), duration: round(sv.duration, 6), fps: Math.min(60, round(comp.fps || 25)), posterTime: round(home), formats: [form.id, ...others], size: form.size, native: form.id, reframed: others, groups: live, slots };
  return { manifest, fields: all, found, images, texts, colours: palette, notes: found.notes, dead: found.dead };
}

// ---- applying edits ----
function edit(node, path, i, change) {
  if (node === undefined || node === null) return node;
  if (isProp(node) && path[i] !== 'k' && path[i] !== 'v' && path[i] !== 'expr') {
    const out = { ...node }; if (Array.isArray(node.k)) out.k = node.k.map((k) => ({ ...k, v: edit(k.v, path, i, change) }));
    if (node.v !== undefined) out.v = edit(node.v, path, i, change); else if (!node.k) out.v = change(undefined); return out;
  }
  if (i >= path.length) return change(node);
  const k = path[i]; if (typeof node !== 'object' || !Object.hasOwn(node, k)) return node;
  const next = edit(node[k], path, i + 1, change); if (next === node[k]) return node;
  if (Array.isArray(node)) { const out = [...node]; out[k] = next; return out; }
  return { ...node, [k]: next };
}
const CHARS = /\r\n?/g;
// Carries mixed styling over to new words: line by line, then word by word, else the first style is used.
export function restyle(style, text) {
  const out = { ...style, text }, runs = style.runs; if (!runs?.length) return out; if (text === style.text) return out;
  const pieces = (s, re) => { const r = []; for (const m of s.matchAll(re)) r.push([m.index, m.index + m[0].length]); return r; };
  for (const re of [/[^\n]+/g, /\S+/g]) {
    const a = pieces(String(style.text ?? ''), re), b = pieces(text, re); if (a.length !== b.length || a.length < 2) continue;
    const at0 = (p) => runs.find((r) => r.from <= p && p < r.to), even = a.every(([x, y]) => { const r = at0(x); return r === at0(y - 1); }); if (!even) continue;
    out.runs = b.flatMap(([x], i) => { const r = at0(a[i][0]); return r ? [{ ...r, from: i ? x : 0, to: i + 1 < b.length ? b[i + 1][0] : text.length }] : []; }); return out;
  }
  const lead = runs.find((r) => r.from <= 0 && r.to > 0); if (lead) { const { from, to, ...look } = lead; Object.assign(out, look, { text }); } delete out.runs; return out;
}
const resize = (s, k) => ({ ...s, ...(s.size && { size: s.size * k }), ...(s.leading && { leading: s.leading * k }), ...(s.baselineShift && { baselineShift: s.baselineShift * k }), ...(s.runs && { runs: s.runs.map((r) => ({ ...r, ...(r.size && { size: r.size * k }), ...(r.leading && { leading: r.leading * k }) })) }) });

// The scene with the given values in place. Untouched compositions and layers stay the same objects.
export function applyValues(scene, manifest, values = {}) {
  let comps = scene.comps; const fresh = new Map(), touched = new Map();
  const change = (ref, path, fn) => {
    const base = comps[ref.comp]; if (!base) return;
    if (ref.layer === null || ref.layer === undefined) { const next = edit(base, path, 0, fn); if (next !== base) comps = { ...comps, [ref.comp]: next }; return; }
    if (!touched.has(ref.comp)) touched.set(ref.comp, new Map(base.layers.map((l, i) => [l.id, i])));
    const i = touched.get(ref.comp).get(ref.layer); if (i === undefined) return; let layer = base.layers[i]; const blank = unset(path); if (blank !== undefined && layer.transform?.[path[1]] === undefined) layer = { ...layer, transform: { ...layer.transform, [path[1]]: blank } };
    const next = edit(layer, path, 0, fn); if (next === layer) return;
    if (!fresh.has(ref.comp)) { const layers = [...base.layers]; fresh.set(ref.comp, layers); comps = { ...comps, [ref.comp]: { ...base, layers } }; } fresh.get(ref.comp)[i] = next;
  };
  const known = (s) => s.target && !s.locked && Object.hasOwn(values, s.id) && values[s.id] !== undefined && values[s.id] !== null && String(values[s.id]) !== String(s.default);
  // Sizes match on the original words, so they go before the words change.
  for (const s of manifest.slots.filter(known).sort((a, b) => (a.target.kind === 'size' ? 0 : 1) - (b.target.kind === 'size' ? 0 : 1))) {
    const v = values[s.id], t = s.target, only = (st) => t.only === undefined || st?.text === t.only;
    if (t.kind === 'text') { const text = String(v).replace(CHARS, '\n'); for (const r of t.refs) change(r, r.path ?? ['text', 'doc'], (st) => (st && only(st) ? restyle(st, text) : st)); } else if (t.kind === 'size') { const k = Math.max(5, Math.min(1000, Number(v) || 100)) / 100; for (const r of t.refs) change(r, ['text', 'doc'], (st) => (st && only(st) ? resize(st, k) : st)); } else if (t.kind === 'color') {
      const hex = toHex(String(v).trim()); if (!hex) continue; const from = [s.default, ...(t.also ?? [])];
      for (const r of t.refs) {
        const layer = r.layer == null ? scene.comps[r.comp] : scene.comps[r.comp]?.layers.find((l) => l.id === r.layer), now = r.path.reduce((o, k) => (isProp(o) ? undefined : o?.[k]), layer), keyed = keysOf(now), hit = keyed?.some((k) => from.some((c) => near(toHex(k.v) ?? '', c)));
        change(r, r.path, (c) => { const old = toHex(c); if (hit && !from.some((x) => near(old ?? '', x))) return c; return Array.isArray(c) ? [...rgb(hex).map((n) => n / 255), ...c.slice(3)] : hex.slice(0, 7) + (typeof c === 'string' && c.length === 9 ? c.slice(7) : ''); });
      }
    } else if (t.kind === 'number' || t.kind === 'toggle') {
      const n = Number(v); if (!Number.isFinite(n)) continue; const by = n - Number(s.default), k = Number(s.default) ? n / Number(s.default) : null;
      for (const r of t.refs) {
        const layer = scene.comps[r.comp]?.layers.find((l) => l.id === r.layer), now = r.path.reduce((o, x) => o?.[x], layer), split = r.part !== undefined && isSplit(now), path = split ? [...r.path, 'xy'[r.part]] : r.path;
        const grow = t.kind === 'number' && s.unit === '%' && k !== null; change(r, path, (c) => { if (Array.isArray(c)) return r.even ? c.map((x, i) => (i > 1 ? x : k === null ? n : x * k)) : c.map((x, i) => (i === (r.part ?? 0) ? x + by : x)); return typeof c === 'boolean' ? n > 0 : t.kind === 'toggle' ? (n > 0 ? 1 : 0) : typeof c === 'number' ? (grow ? c * k : c + by) : n; });
      }
    }
  }
  return comps === scene.comps ? scene : { ...scene, comps };
}
