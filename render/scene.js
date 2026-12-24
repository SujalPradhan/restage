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
import { createCompositor, sourceTime } from './compositor.js';
import { layout, pose, boundsOfPose } from './text.js';
import { layerOf } from './space.js';
import { finite, join, luminance, mapRect, multiply, overlap, empty, outward } from './math.js';

const pool = createPool(), gl = createGL();
const SMALLEST = 0.35, SAFE = 0.03;
const textKey = (comp, layer) => `${comp}/${layer}`;

export function createScene(pkg, { fonts = pkg.fonts, media = pkg.media } = {}) {
  const original = pkg.scene, manifest = pkg.manifest, main = manifest.comp ?? original.main, start = finite(manifest.start);
  const skipped = [], told = new Set(), footage = createFootage(original.assets, media);
  const note = (code, message, comp, layer) => {
    const key = `${code}|${comp?.id}|${layer?.id}`;
    if (told.has(key) || skipped.length >= 500) return;
    told.add(key); skipped.push({ level: code === 'fault' || code === 'missing-media' ? 'missing' : 'approx', code, message, ...(comp && { comp: comp.id }), ...(layer && { layer: layer.id }) });
  };
  const blur = createBlur(pool, gl, note);

  function build(scene, pictures) {
    const hidden = new Set(), fits = new Map();
    let C, ex;
    const express = (p, t, comp, layer, letter) => { const v = ex.value(p, t, comp, layer, letter); return v === undefined ? storedAt(p, t) : v; };
    const at = createEvaluator(express);
    // Words that were changed shrink until they stay in the picture, or in their box.
    const fit = (comp, layer) => {
      if (scene === original) return 1;
      if (!fits.has(layer)) fits.set(layer, 1) && fits.set(layer, fitOf(comp, layer));
      return fits.get(layer);
    };
    function fitOf(comp, layer) {
      const old = original.comps[comp.id] && layerOf(original.comps[comp.id], layer.id);
      if (!old?.text || old.text === layer.text) return 1;
      const t = (layer.in + Math.min(layer.out, layer.in + comp.duration)) / 2, was = storedAt(old.text.doc, t), now = at(layer.text.doc, t, comp, layer);
      if (!was || !now) return 1;
      const m = C.space.matrix(comp, layer, t), size = (doc, k) => { const L = layout(doc, fonts, k, true), r = boundsOfPose(pose(L, null, (v) => v, t), true); return { L, r: r && mapRect(m, r) }; };
      const before = size(was, 1), pad = Math.min(comp.width, comp.height) * SAFE, frame = join([pad, pad, comp.width - pad, comp.height - pad], before.r);
      const fine = ({ L, r }) => !r || (L.box ? L.hidden <= before.L.hidden && r[2] - r[0] <= frame[2] - frame[0] && L.height <= Math.max(before.L.height, L.box[3]) : r[0] >= frame[0] - 1 && r[1] >= frame[1] - 1 && r[2] <= frame[2] + 1 && r[3] <= frame[3] + 1);
      for (let k = 1; k > SMALLEST; k *= 0.96) if (fine(size(now, k))) return k;
      return SMALLEST;
    }
    C = createCompositor({ scene, at, fonts, footage, pictures, pool, gl, blur, fit, note, hidden, texts: (p, t, comp, layer, letter) => (p?.expr === undefined ? undefined : express(p, t, comp, layer, letter)) });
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
  // Fills the rest of a differently shaped picture with a soft, darker copy of it.
  function surround(ctx, whole, w, h) {
    const s = 1 / 8, b = pool.take([0, 0, w, h], s), k = Math.max(w / whole.w, h / whole.h) * 1.1, c = b.ctx;
    c.setTransform(...into(b)); c.imageSmoothingQuality = 'high'; c.drawImage(whole.canvas, 0, 0, whole.w, whole.h, (w - whole.w * k) / 2, (h - whole.h * k) / 2, whole.w * k, whole.h * k);
    const soft = blur(b, 34, 34, true) ?? b;
    ctx.save(); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(soft.canvas, 0, 0, soft.w, soft.h, 0, 0, w, h); ctx.fillStyle = 'rgba(0,0,0,.18)'; ctx.fillRect(0, 0, w, h); ctx.restore();
    if (soft !== b) pool.give(soft);
    pool.give(b);
  }

  // Where the words of a slot are at a moment, in pixels of the native picture.
  function spots(state, slot, t) {
    const out = [], wanted = new Set(slot.target.refs.map((r) => textKey(r.comp, r.layer))), comp = state.scene.comps[main], k = manifest.size.w / comp.width;
    state.C.visit(comp, start + t, (c, layer, s, m) => {
      if (layer.type !== 'text' || !wanted.has(textKey(c.id, layer.id)) || !m) return;
      const doc = state.at(layer.text.doc, s, c, layer), size = state.fitFor?.(c, layer) ?? 1, L = layout(doc, fonts, size, true), r = boundsOfPose(pose(L, null, (v) => v, s), true);
      if (r) out.push({ comp: c, layer, L, m, rect: mapRect(multiply([k, 0, 0, k, 0, 0], m), r) });
    });
    return out;
  }

  const PROBE = 480;
  function shoot(state, t, hide = []) {
    const w = PROBE, h = Math.max(1, Math.round((PROBE * manifest.size.h) / manifest.size.w)), b = pool.take([0, 0, w, h], 1);
    footage.frozen = true; hide.forEach((x) => state.hidden.add(x));
    try { drawMain(b.ctx, state, start + t, w, h); return b.ctx.getImageData(0, 0, w, h); } catch { return null; } finally { footage.frozen = false; state.hidden.clear(); pool.give(b); }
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
