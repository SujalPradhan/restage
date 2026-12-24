// Turns an imported project into pictures.
//   const scene = createScene(pkg, { fonts, media });
//   scene.set(values, images)      applies edits. images: { [slot id]: picture or null }
//   await scene.ready(t)           decodes the video frames that show at t
//   drawScene(ctx, t, { scene, w, h })
// What cannot be drawn is listed once per layer in scene.skipped: [{ level, code, message, comp, layer }].
import { applyValues } from '../import/fields.js';
import { createExpressions } from '../import/expr.js';
import { createEvaluator, keysAt, storedAt } from './props.js';
import { createPool, into } from './buffers.js';
import { createGL } from './gl.js';
import { createBlur } from './blur.js';
import { createFootage, cover } from './footage.js';
import { createCompositor, factsOf, sourceTime } from './compositor.js';
import { layout, pose, boundsOfPose } from './text.js';
import { layerOf } from './space.js';
import { finite, join, luminance, mapRect, multiply, overlap, empty, outward } from './math.js';

const pool = createPool(), gl = createGL();
const SMALLEST = 0.35, SAFE = 0.03;
const textKey = (comp, layer) => `${comp}/${layer}`;

const brokenBy = (doc) => /[\n\u0003]/.test(String(doc.text ?? ''));
// Puts the words of one line on at most `rows` lines of similar width: as few as fit in `most`, or all of them.
function balance(doc, rows, most, widthOf) {
  const text = String(doc.text), words = [...text.matchAll(/\S+/g)].slice(0, 400).map((m) => ({ from: m.index, w: widthOf({ ...doc, text: m[0], runs: undefined, box: undefined }) }));
  if (words.length < 2) return text;
  const gap = Math.max(0, (widthOf({ ...doc, box: undefined }) - words.reduce((s, x) => s + x.w, 0)) / (words.length - 1));
  const breaks = (limit) => { const at = []; let w = 0; words.forEach((x, n) => { if (n && w + gap + x.w > limit) { at.push(x.from); w = x.w; } else w += (n ? gap : 0) + x.w; }); return at; };
  let n = breaks(most).length + 1; if (n > rows) n = rows;
  let low = Math.max(...words.map((x) => x.w)), high = words.reduce((s, x) => s + x.w + gap, 0);
  for (let i = 0; i < 24; i++) { const mid = (low + high) / 2; if (breaks(mid).length < n) high = mid; else low = mid; }
  const cut = new Set(breaks(high).map((from) => from - 1));
  return text.split('').map((c, i) => (cut.has(i) ? '\n' : c)).join('');
}

export function createScene(pkg, { fonts = pkg.fonts, media = pkg.media } = {}) {
  const original = pkg.scene, manifest = pkg.manifest, main = manifest.comp ?? original.main, start = finite(manifest.start);
  const skipped = [], told = new Set(), footage = createFootage(original.assets, media);
  const note = (code, message, comp, layer) => {
    const key = `${code}|${comp?.id}|${layer?.id}`;
    if (told.has(key) || skipped.length >= 500) return;
    told.add(key); skipped.push({ level: code === 'fault' || code === 'missing-media' ? 'missing' : 'approx', code, message, ...(comp && { comp: comp.id }), ...(layer && { layer: layer.id }) });
  };
  const blur = createBlur(pool, gl, note), shown = { comp: main, ids: null, turn: 0 };

  function build(scene, pictures) {
    const hidden = new Set(), fits = new Map();
    let C, ex;
    const express = (p, t, comp, layer, letter) => { const v = ex.value(p, t, comp, layer, letter); return v === undefined ? storedAt(p, t) : v; };
    const at = createEvaluator(express);
    // Words that were changed take the line count of the original, then shrink until they stay in the picture, or in their box.
    const fit = (comp, layer) => {
      if (scene === original) return null;
      if (!fits.has(layer)) fits.set(layer, null) && fits.set(layer, fitOf(comp, layer));
      return fits.get(layer);
    };
    function fitOf(comp, layer) {
      const old = original.comps[comp.id] && layerOf(original.comps[comp.id], layer.id);
      if (!old?.text || old.text === layer.text) return null;
      const t = (layer.in + Math.min(layer.out, layer.in + comp.duration)) / 2, was = storedAt(old.text.doc, t), now = at(layer.text.doc, t, comp, layer);
      if (!was || !now) return null;
      const m = C.space.matrix(comp, layer, t), size = (doc, k) => { const L = layout(doc, fonts, k, true), r = boundsOfPose(pose(L, null, (v) => v, t), true); return { L, r: r && mapRect(m, r) }; };
      const before = size(was, 1), rows = brokenBy(was) ? before.L.lines.length : 1, most = before.L.width, done = new WeakMap(), middle = (r) => (r[1] + r[3]) / 2, inkOf = (L) => boundsOfPose(pose(L, null, (v) => v, t), true);
      const wrap = (doc) => (rows > 1 && !brokenBy(doc) && layout(doc, fonts, 1, true).width > most ? { ...doc, text: balance(doc, rows, most, (d) => layout(d, fonts, 1, true).width) } : doc);
      const result = (scale) => ({
        scale,
        dress(doc) {
          if (!done.has(doc)) {
            let d = wrap(doc);
            // A title of several lines keeps its middle.
            if (rows > 1 && !d.box) { const a = inkOf(before.L), b = inkOf(layout(d, fonts, scale, true)); if (a && b) d = { ...d, shift: middle(a) - middle(b) }; }
            done.set(doc, d);
          }
          return done.get(doc);
        },
      });
      const wrapped = wrap(now), pad = Math.min(comp.width, comp.height) * SAFE, frame = join([pad, pad, comp.width - pad, comp.height - pad], before.r);
      const fine = ({ L, r }) => !r || (wrapped !== now && L.width > most * 1.02 ? false : (L.box ? L.hidden <= before.L.hidden && r[2] - r[0] <= frame[2] - frame[0] && L.height <= Math.max(before.L.height, L.box[3]) : r[0] >= frame[0] - 1 && r[1] >= frame[1] - 1 && r[2] <= frame[2] + 1 && r[3] <= frame[3] + 1));
      let k = 1;
      while (k > SMALLEST && !fine(size(result(k).dress(now), k))) k = Math.max(SMALLEST, k * 0.96);
      return result(k);
    }
    C = createCompositor({ scene, at, fonts, footage, pictures, pool, gl, blur, fit, note, hidden, shown, texts: (p, t, comp, layer, letter) => (p?.expr === undefined ? undefined : express(p, t, comp, layer, letter)) });
    ex = createExpressions(scene, { sourceRect: C.sourceRect, keyed: keysAt });
    return { scene, C, at, hidden, fitFor: fit, get issues() { return ex.issues; }, pictures };
  }
  let now = build(original, null), base = now;

  function picturesOf(values, images) {
    const out = { layers: new Map(), assets: new Map(), comps: new Map(), backdrop: null };
    for (const s of manifest.slots) {
      const g = s.target; if (s.type !== 'image' || !g) continue;
      const value = values[s.id]; if (value === undefined || value === s.default) continue;
      const pic = value === '' || value === null ? null : images?.[s.id]; if (pic === null && value) continue;
      if (pic === undefined) continue;
      if (g.kind === 'backdrop') out.backdrop = pic; else if (g.comp) out.comps.set(g.comp, pic); else if (g.refs?.length) for (const r of g.refs) out.layers.set(`${r.comp}/${r.layer}`, pic); else if (g.asset) out.assets.set(g.asset, pic);
    }
    return out;
  }

  const self = {
    skipped, manifest, footage,
    get size() { return manifest.size; },
    set(values, images) {
      let next = original;
      try { next = applyValues(original, manifest, values); } catch (e) { note('fault', `An edit could not be applied (${String(e?.message ?? e).slice(0, 100)})`); }
      now = build(next, picturesOf(values, images));
      return self;
    },
    async ready(t) {
      const jobs = new Map(), time = start + t, comp = now.scene.comps[main];
      if (!comp) return;
      now.C.visit(comp, time, (c, layer, s) => {
        if (layer.type !== 'footage' || !footage.typeOf(layer.asset)) return;
        const use = `${c.id}/${layer.id}`;
        if (!jobs.has(use)) jobs.set(use, footage.ready(layer.asset, Math.max(0, sourceTime(layer, s, (p) => now.at(p, s, c, layer))), use));
      });
      await Promise.all(jobs.values());
    },
    // Draws only these layers of the composition that order() lists, or all of them again with null.
    reveal(ids = null) { shown.comp = heart().comp?.id; shown.ids = ids; shown.turn++; },
    // The layers that are drawn, from back to front, with their times in the main composition.
    order() {
      const { comp, scale, shift, from, to } = heart(), when = (t) => Math.min(to, Math.max(from, shift + t * scale));
      return comp ? factsOf(comp).drawn.map((l) => { const a = when(l.in), b = when(l.out); return { id: l.id, name: l.name, type: l.type, in: Math.min(a, b), out: Math.max(a, b), comp: comp.id }; }) : [];
    },
    // Stills of the whole project, so the first frames are complete.
    warm: () => footage.warm(Object.keys(original.assets ?? {}).filter((id) => footage.typeOf(id) === 'still')),
    draw(ctx, t, { w, h }) {
      const size = manifest.size;
      if (Math.abs(size.w / size.h - w / h) < 0.004) return drawMain(ctx, now, start + t, w, h);
      const k = Math.min(w / size.w, h / size.h), pw = size.w * k, ph = size.h * k, whole = pool.take([0, 0, Math.round(pw), Math.round(ph)], 1);
      drawMain(whole.ctx, now, start + t, whole.w, whole.h);
      surround(ctx, whole, w, h);
      ctx.drawImage(whole.canvas, 0, 0, whole.w, whole.h, Math.round((w - whole.w) / 2), Math.round((h - whole.h) / 2), whole.w, whole.h);
      pool.give(whole);
      return undefined;
    },
    check: (env) => check(env),
    close: () => footage.close(),
    get issues() { return now.issues; },
    get buffers() { return pool.made; },
  };

  // The composition that holds the layers: the main one, or the one inside when it only wraps another.
  function heart() {
    let comp = now.scene.comps[main], scale = 1, shift = 0, from = -Infinity, to = Infinity;
    for (let n = 0; n < 4 && comp; n++) {
      const rest = factsOf(comp).drawn.filter((l) => l.type !== 'adjustment' || l.masks?.length || (l.size && (l.size[0] < comp.width || l.size[1] < comp.height))), [l] = rest, inner = rest.length === 1 && l.type === 'comp' && l.remap === undefined && now.scene.comps[l.comp];
      if (!inner) break;
      const ends = [l.in, l.out].map((t) => shift + t * scale);
      from = Math.max(from, Math.min(...ends)); to = Math.min(to, Math.max(...ends));
      shift += finite(l.start) * scale; scale *= (finite(l.stretch, 100) || 100) / 100; comp = inner;
    }
    return { comp, scale, shift, from, to };
  }

  function drawMain(ctx, state, t, w, h) {
    const comp = state.scene.comps[main]; if (!comp) return;
    ctx.save();
    try { state.C.drawComp({ ctx, view: [0, 0, w, h] }, comp, t, { comp, base: [w / comp.width, 0, 0, h / comp.height, 0, 0], depth: 0, lens: null, world: null }); } catch (e) { note('fault', `This frame could not be drawn (${String(e?.message ?? e).slice(0, 120)})`, comp); }
    ctx.restore();
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'destination-over';
    if (state.pictures?.backdrop) cover(ctx, state.pictures.backdrop, w, h);
    ctx.fillStyle = /^#[0-9a-f]{6}/i.test(comp.background ?? '') ? comp.background.slice(0, 7) : '#000000'; ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
  }
  // Fills the rest of a differently shaped picture with the colours of the picture, too soft to read anything in.
  function surround(ctx, whole, w, h) {
    const s = 1 / 16, spread = Math.max(w, h) * 0.12, b = pool.take([0, 0, w, h], s), k = Math.max(w / whole.w, h / whole.h) * 1.1, c = b.ctx;
    c.setTransform(...into(b)); c.imageSmoothingQuality = 'high'; c.drawImage(whole.canvas, 0, 0, whole.w, whole.h, (w - whole.w * k) / 2, (h - whole.h * k) / 2, whole.w * k, whole.h * k);
    const soft = blur(b, spread, spread, true) ?? b;
    ctx.save(); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(soft.canvas, 0, 0, soft.w, soft.h, 0, 0, w, h); ctx.globalCompositeOperation = 'saturation'; ctx.fillStyle = 'rgba(128,128,128,.15)'; ctx.fillRect(0, 0, w, h); ctx.globalCompositeOperation = 'source-over'; ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.fillRect(0, 0, w, h); ctx.restore();
    if (soft !== b) pool.give(soft);
    pool.give(b);
  }

  // Where the words of a slot are at a moment, in pixels of the native picture.
  function spots(state, slot, t) {
    const out = [], wanted = new Set(slot.target.refs.map((r) => textKey(r.comp, r.layer))), comp = state.scene.comps[main], k = manifest.size.w / comp.width;
    state.C.visit(comp, start + t, (c, layer, s, m) => {
      if (layer.type !== 'text' || !wanted.has(textKey(c.id, layer.id)) || !m) return;
      const doc = state.at(layer.text.doc, s, c, layer), edit = state.fitFor?.(c, layer), L = layout(edit?.dress(doc) ?? doc, fonts, edit?.scale ?? 1, true), r = boundsOfPose(pose(L, null, (v) => v, s), true);
      if (r) out.push({ comp: c, layer, L, m, rect: mapRect(multiply([k, 0, 0, k, 0, 0], m), r) });
    });
    return out;
  }

  const PROBE = 480;
  function shoot(state, t, hide = []) {
    const w = PROBE, h = Math.max(1, Math.round((PROBE * manifest.size.h) / manifest.size.w)), b = pool.take([0, 0, w, h], 1);
    const { ids } = shown; shown.ids = null; shown.turn++; footage.frozen = true; hide.forEach((x) => state.hidden.add(x));
    try { drawMain(b.ctx, state, start + t, w, h); return b.ctx.getImageData(0, 0, w, h); } catch { return null; } finally { shown.ids = ids; shown.turn++; footage.frozen = false; state.hidden.clear(); pool.give(b); }
  }
  // Contrast of words against what lies behind them, measured by drawing the picture with and without them.
  function contrastOf(state, slot, t, rects) {
    const refs = slot.target.refs.map((r) => textKey(r.comp, r.layer)), a = shoot(state, t), b = shoot(state, t, refs);
    if (!a || !b) return null;
    const k = PROBE / manifest.size.w, seen = [];
    for (const r of rects) {
      const [x0, y0, x1, y1] = outward(overlap(r.map((v) => v * k), [0, 0, a.width, a.height]));
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const n = (y * a.width + x) * 4, d = Math.abs(a.data[n] - b.data[n]) + Math.abs(a.data[n + 1] - b.data[n + 1]) + Math.abs(a.data[n + 2] - b.data[n + 2]); if (d > 6) seen.push([d, n]); }
    }
    if (seen.length < 6) return null;
    seen.sort((p, q) => q[0] - p[0]);
    const top = seen.slice(0, Math.max(6, seen.length >> 2)), mean = (d) => [0, 1, 2].map((c) => top.reduce((s, [, n]) => s + d[n + c], 0) / top.length / 255), x = luminance(mean(a.data)), y = luminance(mean(b.data));
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }

  const beyond = (r, b) => { const w = b[2] - b[0], h = b[3] - b[1], line = Math.min(w, h); return Math.max(b[0] - r[0], r[2] - b[2]) > Math.max(w * 0.25, line * 0.5) || Math.max(b[1] - r[1], r[3] - b[3]) > Math.max(h * 0.4, line * 0.4); };
  function check({ values }) {
    const issues = [], changed = (s) => values[s.id] !== undefined && String(values[s.id]) !== String(s.default), looks = manifest.slots.some((s) => s.type !== 'audio' && s.type !== 'text' && changed(s));
    const size = manifest.size, times = new Set();
    for (const slot of manifest.slots) {
      if (slot.type !== 'text' || slot.target?.kind !== 'text' || !String(values[slot.id] ?? '').trim()) continue;
      const own = changed(slot) || changed({ id: `${slot.id}.scale`, default: 100 });
      if (!own && !looks) continue;
      const t = slot.time ?? manifest.groups.find((g) => g.id === slot.group)?.time ?? manifest.posterTime ?? 0, seen = spots(now, slot, t);
      if (own && seen.length) {
        const before = spots(base, slot, t), room = before.reduce((r, s) => join(r, s.rect), [size.w * 0.005, size.h * 0.005, size.w * 0.995, size.h * 0.995]);
        const over = seen.some((s) => s.rect[0] < room[0] - 2 || s.rect[2] > room[2] + 2 || s.rect[1] < room[1] - 2 || s.rect[3] > room[3] + 2 || s.L.hidden > (before.find((b) => b.layer.id === s.layer.id)?.L.hidden ?? 0));
        if (over) issues.push({ slot: slot.id, level: 'error', type: 'overflow', message: `${slot.label} does not fit. Use fewer words.` });
        else if (seen.some((s) => { const b = before.find((x) => x.layer.id === s.layer.id && x.comp.id === s.comp.id); return b && (beyond(s.rect, b.rect) || (!s.L.box && s.L.lines.length > b.L.lines.length)); })) issues.push({ slot: slot.id, level: 'warning', type: 'overflow', message: `${slot.label} takes much more room than the original. Check what is next to it.` });
      }
      if (times.size > 11 && !times.has(t)) continue;
      times.add(t);
      const rects = seen.map((s) => s.rect).filter((r) => !empty(overlap(r, [0, 0, size.w, size.h])));
      if (!rects.length) continue;
      const c = contrastOf(now, slot, t, rects);
      if (c !== null && c < 2) { const was = contrastOf(base, slot, t, spots(base, slot, t).map((s) => s.rect)); if (was === null || was > c * 1.15) issues.push({ slot: slot.id, level: 'warning', type: 'contrast', message: `${slot.label} is hard to read against what is behind it` }); }
    }
    for (const s of manifest.slots) if (s.type === 'image' && String(values[s.id] ?? '').startsWith('media:') && !footage.typeOf(s.target?.asset ?? values[s.id].slice(6)) && !s.target?.comp) issues.push({ slot: s.id, level: 'warning', type: 'missing-media', message: `${s.label} is not in the upload. Add a picture.` });
    return issues;
  }
  return self;
}
export const drawScene = (ctx, t, env) => env.scene.draw(ctx, t, env);
