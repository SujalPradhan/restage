// Draws compositions the way After Effects stacks them. Three kinds of space are used:
//   layer space   pixels of one layer
//   comp space    pixels of the composition a layer sits in
//   surface       pixels of the canvas being drawn on; a target is { ctx, view } with `view` the part of it that matters
import { IDENTITY, clamp, empty, finite, flat3, grow, invert, join, mapRect, multiply, multiply3, multiply4, lift, outward, overlap, reach, css, shift, upright, vec } from './math.js';
import { storedAt } from './props.js';
import { areaOf, into, stamp } from './buffers.js';
import { createSpace, isDeep, layerOf, flatten, onto, corners, boxOf, enlargement } from './space.js';
import { readShapes, shapeBounds, paintShapes, paintCount, clipShape } from './shapes.js';
import { layout, pose, follow, boundsOfPose, paintText, panelOf, paintPanel, strokes } from './text.js';
import { path2d, clean } from './paths.js';
import { find, CONTROL } from './effects/index.js';
import { reader } from './effects/params.js';
import { combine, cutsBelow, nativeMode, toLuma } from './blend.js';
import { warp, MOST } from './warp.js';
import { applyStyles, styleReach } from './styles.js';
import { cover, placeholder } from './footage.js';

const ROOM = 48e6, DEPTH = 24, EPS = 1e-4, HUGE = 1e7;
const EVERYWHERE = [-HUGE, -HUGE, HUGE, HUGE];
const INVISIBLE = new Set(['null', 'audio', 'camera', 'light']);
// A layer played backwards has its in point after its out point.
const on = (l, t) => t >= Math.min(l.in, l.out) - EPS && t < Math.max(l.in, l.out) - EPS;
// Going backwards, a moment on a frame boundary shows the frame before it.
export const sourceTime = (layer, t, get) => (layer.remap !== undefined ? finite(get(layer.remap)) : ((t - finite(layer.start) - Math.min(0, finite(layer.stretch, 100)) / 300000) * 100) / (finite(layer.stretch, 100) || 100));

// Effects whose result depends on nothing but the layer and their own values.
const STEADY = /^(ADBE (Gaussian Blur( 2)?|Fast Blur|Box Blur2|Camera Lens Blur|Motion Blur|Radial Blur|Fill|Tint|Tritone|Invert|CurvesCustom|(Pro|Easy) Levels2?|HUE SATURATION|Geometry2?|Offset|Turbulent (Noise )?Displace|Twirl|Bulge|Spherize|Ramp|4ColorGradient|Drop Shadow|Glo2|Glow|(Simple|Matte) Choker|Roughen Edges|Mosaic|Fractal Noise|Cell Pattern)|CC (Slant|RepeTile|Radial (Fast )?Blur))$/;
// The parts of a value that change over time, or null when it cannot be told from them how it looks.
function moving(v, out = [], depth = 0) {
  if (!out || !v || typeof v !== 'object') return out;
  if (depth > 40 || out.length > 300 || /^wiggl/.test(v.type)) return null;
  if (Array.isArray(v.k) || v.expr !== undefined) { if (v.k?.length !== 1 || v.expr !== undefined) out.push(v); return out; }
  for (const x of Object.values(v)) if (!(out = moving(x, out, depth + 1))) return null;
  return out;
}
const letters = (text) => (text?.animators ?? []).some((a) => (a.selectors ?? []).some((s) => s?.type === 'expression' || s?.amount?.expr !== undefined));
const looks = new WeakMap();
// What decides the look of a layer before it is placed, or null when more than its own values do.
function lookOf(layer) {
  let r = looks.get(layer);
  if (r === undefined) {
    const effects = (layer.effects ?? []).filter((e) => e.enabled !== false && !CONTROL.test(e.match));
    r = /^(shape|solid|text|comp|null|camera)$/.test(layer.type) && !layer.autoOrient && !letters(layer.text) && effects.every((e) => STEADY.test(e.match)) ? moving([layer.shapes, layer.text, layer.masks, layer.styles, effects, layer.remap, layer.camera, layer.fillOpacity]) : null;
    looks.set(layer, r);
  }
  return r;
}

const facts = new WeakMap();
// What a composition needs before any time is known.
export function factsOf(comp) {
  let f = facts.get(comp);
  if (!f) {
    const solo = comp.layers.some((l) => l.solo && l.enabled !== false), drawn = comp.layers.filter((l) => l.enabled !== false && !l.guide && !INVISIBLE.has(l.type) && (!solo || l.solo));
    const live = (l) => (l.effects ?? []).filter((e) => e.enabled !== false && !CONTROL.test(e.match));
    f = {
      drawn: [...drawn].reverse(), deep: comp.layers.some((l) => l.threeD && l.type !== 'camera' && l.type !== 'light'),
      apart: drawn.some((l) => (l.blend && l.blend !== 'normal') || l.type === 'adjustment' || l.keepAlpha),
      whole: drawn.some((l) => l.type === 'adjustment' && live(l).some((e) => find(e.match)?.whole)),
      slow: drawn.filter((l) => l.type === 'adjustment' && live(l).some((e) => find(e.match)?.time)),
    };
    facts.set(comp, f);
  }
  return f;
}

export function createCompositor({ scene, at, fonts, footage, pictures, pool, gl, blur, fit, note, texts, hidden, shown }) {
  const space = createSpace(at), kept = new Map();
  let held = 0;
  const drop = (layer) => { const k = kept.get(layer); if (k?.b) { held -= k.b.canvas.width * k.b.canvas.height; pool.give(k.b); } kept.delete(layer); };
  // Keeps the finished picture of a steady layer once the same picture has been asked for twice.
  function keep(layer, key, t, make) {
    const old = kept.get(layer);
    if (old?.key === key) { old.t = t; if (old.b) return old.b; } else if (old) drop(layer);
    const b = make(); if (!b) return b;
    if (old?.key !== key) { kept.set(layer, { key, t }); return b; }
    const size = b.canvas.width * b.canvas.height;
    if (held + size > ROOM) for (const [l, k] of kept) if (Math.abs(k.t - t) > 0.5) drop(l);
    if (held + size <= ROOM) { old.b = b; held += size; }
    return b;
  }
  // The state of a layer at a moment in words: equal states look the same. Null when there is no telling, or when keeping it would not pay.
  function stateOf(comp, layer, t, inside = false, depth = 0) {
    const own = lookOf(layer);
    if (!own || depth > 6) return null;
    if (!inside && !layer.effects?.length && !layer.styles?.length && !layer.masks?.length) return null;
    const values = (list) => list.map((p) => JSON.stringify(at(p, t, comp, layer))).join(';');
    let out = values(own);
    if (inside) { const way = moving(layer.transform); if (!way || (layer.motionBlur && comp.shutter)) return null; out += `/${values(way)}`; }
    if (layer.type === 'comp') {
      const inner = scene.comps[layer.comp];
      if (!inner || pictures?.comps.has(inner.id)) return inner ? 'picture' : null;
      // Seen through the camera around it, its look changes with that camera.
      if (layer.collapse && factsOf(inner).deep) return null;
      const time = clamp(sourceTime(layer, t, getter(comp, layer, t)), -HUGE, layer.remap === undefined ? HUGE : inner.duration - 0.5 / (inner.fps || 25));
      for (const l of inner.layers) { if (l.type === 'audio' || (!on(l, time) && !inner.layers.some((o) => o.parent === l.id))) continue; const s = stateOf(inner, l, time, true, depth + 1); if (s === null || out.length > 20000) return null; out += `|${l.id}${on(l, time) ? '' : '-'}:${s}`; }
    }
    return out;
  }
  const getter = (comp, layer, t) => (p) => at(p, t, comp, layer);
  const noteFor = (comp, layer) => (code, message) => note(code, message, comp, layer);

  // ---- content: what a layer shows before masks, effects and position
  function textPieces(comp, layer, t, get) {
    const doc = get(layer.text.doc);
    if (!doc || typeof doc !== 'object' || !String(doc.text ?? '').length) return null;
    const edit = fit?.(comp, layer), L = layout(edit?.dress(doc) ?? doc, fonts, edit?.scale ?? 1, layer.text.doc?.expr !== undefined), { path, animators, more } = layer.text;
    const mask = path?.mask !== undefined && path?.mask !== null && layer.masks?.find((m, n) => m.id === path.mask || n + 1 === path.mask);
    if (mask) { const pieces = follow(L, path, get(mask.path), get); if (pieces) { if (animators?.length) note('text-path', 'Letter animation on a curved text line is not drawn', comp, layer); return pieces; } }
    const letter = (s, index, total, before) => texts?.(s.amount, t, comp, layer, { textIndex: index, textTotal: total, selectorValue: before.map((x) => x * 100) });
    return pose(L, animators, get, t, letter, more);
  }
  const flatBox = (w, h, color) => ({ rect: [0, 0, w, h], flat: color, tintable: true, draw(T, m, tint) { T.ctx.setTransform(...m); T.ctx.fillStyle = tint ?? css(color); T.ctx.fillRect(0, 0, w, h); } });
  const picturedBox = (picture, w, h) => ({ rect: [0, 0, w, h], draw(T, m) { T.ctx.setTransform(...m); cover(T.ctx, picture, w, h); } });

  function content(comp, layer, t, stage) {
    if (hidden?.size && hidden.has(`${comp.id}/${layer.id}`)) return null;
    const get = getter(comp, layer, t);
    switch (layer.type) {
      case 'text': {
        const pieces = textPieces(comp, layer, t, get), rect = pieces?.length ? boundsOfPose(pieces) : null;
        const panel = rect && get(layer.text.doc)?.background, plate = panel ? panelOf(pieces, panel) : null, all = plate ? join(rect, plate.rect) : rect;
        return rect && { rect: all, ink: plate ? all : boundsOfPose(pieces, true) ?? rect, vector: true, tintable: true, overlap: !!plate || strokes(pieces), draw: (T, m, tint) => { T.ctx.setTransform(...m); if (plate) paintPanel(T.ctx, plate, tint); paintText(T.ctx, pieces, m, tint, noteFor(comp, layer)); } };
      }
      case 'shape': {
        const paints = readShapes(layer, get, t, noteFor(comp, layer)), rect = shapeBounds(paints, get);
        return rect && { rect, vector: true, tintable: true, paints, overlap: paintCount(paints) > 1, draw: (T, m, tint) => paintShapes(T.ctx, paints, m, get, tint) };
      }
      case 'solid': case 'adjustment': { const [w, h] = layer.size ?? [comp.width, comp.height]; return flatBox(w, h, layer.color ?? '#ffffff'); }
      case 'footage': {
        const asset = scene.assets?.[layer.asset], own = pictures?.layers.get(`${comp.id}/${layer.id}`) ?? pictures?.assets.get(layer.asset), [w, h] = layer.size ?? [asset?.width || comp.width, asset?.height || comp.height];
        if (own !== undefined) return own ? picturedBox(own, w, h) : null;
        if (asset?.kind === 'solid') return flatBox(w, h, asset.color ?? '#808080');
        if (asset?.kind === 'audio') return null;
        const has = footage.typeOf(layer.asset) && !footage.broken.has(layer.asset), picture = has ? footage.picture(layer.asset, Math.max(0, sourceTime(layer, t, get)), `${comp.id}/${layer.id}`) : null;
        if (picture) return picturedBox(picture, w, h);
        if (has) return null;
        // Only a missing file that would have shown as a picture gets a stand-in.
        const matte = layer.matte && layerOf(comp, layer.matte.layer);
        if (stage.decor || (matte && absent(matte)) || asset?.kind === 'sequence' || (asset?.kind === 'video' && asset.alpha) || decorates(comp, layer)) { note('missing-overlay', 'A missing overlay file is left out', comp, layer); return null; }
        note('missing-media', 'A missing file is shown as a labelled box', comp, layer);
        return { rect: [0, 0, w, h], draw(T, m) { T.ctx.setTransform(...m); placeholder(T.ctx, w, h, asset?.file || asset?.name || layer.name); } };
      }
      case 'comp': {
        const inner = scene.comps[layer.comp];
        if (!inner || stage.depth >= DEPTH) return null;
        const own = pictures?.comps.get(inner.id), rect = [0, 0, inner.width, inner.height];
        if (own !== undefined) return own ? picturedBox(own, inner.width, inner.height) : null;
        const f = factsOf(inner), time = clamp(sourceTime(layer, t, get), -HUGE, layer.remap === undefined ? HUGE : inner.duration - 0.5 / (inner.fps || 25)), collapse = !!layer.collapse;
        if (!f.drawn.some((l) => on(l, time))) return null;
        const plain = finite(get(layer.transform?.opacity), 100) > 99.8 && !layer.blend && !layer.effects?.length && !layer.styles?.length && !layer.matte;
        const within = stage.decor || decorates(comp, layer) ? { ...stage, decor: true } : stage;
        return {
          rect: collapse ? (plain ? EVERYWHERE : extent(inner, time, { comp: inner, depth: stage.depth + 1, decor: within.decor }) ?? EVERYWHERE) : rect, vector: collapse, collapse, overlap: f.drawn.length > 1 || (collapse && f.apart), inner, time,
          draw: (T, m, tint, view3) => nested(T, inner, time, m, collapse, within, view3),
        };
      }
      default: return null;
    }
  }

  // Whether a layer serves as a matte, an overlay or a recoloured outline instead of a picture.
  const RECOLOUR = /^ADBE (Fill|Tint|Tritone|Set Matte[23]?)$/;
  const decorates = (comp, layer) => (layer.blend && layer.blend !== 'normal') || layer.keepAlpha || finite(layer.transform?.opacity, 100) < 60 || (layer.effects ?? []).some((e) => e.enabled !== false && RECOLOUR.test(e.match)) || comp.layers.some((l) => l.matte?.layer === layer.id);
  // Whether a layer shows nothing but files that are not here.
  function absent(layer, depth = 0) {
    if (layer.type === 'footage') return !['solid', 'audio'].includes(scene.assets?.[layer.asset]?.kind) && !pictures?.assets.has(layer.asset) && (!footage.typeOf(layer.asset) || footage.broken.has(layer.asset));
    const inner = layer.type === 'comp' && depth < DEPTH && scene.comps[layer.comp];
    return !!inner && !pictures?.comps.has(inner.id) && factsOf(inner).drawn.length > 0 && factsOf(inner).drawn.every((l) => absent(l, depth + 1));
  }

  // The area the layers of a collapsed composition cover, or null when that is not easy to say.
  function extent(comp, t, stage) {
    const f = factsOf(comp); let box = null;
    if (f.deep || stage.depth >= DEPTH) return null;
    for (const layer of f.drawn) {
      if (!on(layer, t) || layer.type === 'adjustment') { if (layer.type === 'adjustment' && on(layer, t)) return null; continue; }
      const c = content(comp, layer, t, stage); if (!c) continue;
      if (c.rect === EVERYWHERE) return null;
      const m = space.matrix(comp, layer, t), frame = [0, 0, comp.width, comp.height], env = { t, vector: !!c.vector, frame: c.vector ? frame : c.rect, rect: c.vector ? mapRect(m, c.ink ?? c.rect) : c.rect, fps: comp.fps || 25 }, r = areasOf(chainOf(comp, layer, t, env), env.rect, env).rect;
      box = join(box, c.vector ? r : mapRect(m, r));
    }
    return box;
  }

  // Draws a composition inside another one. `m` leads from its pixels to the surface.
  function nested(T, comp, t, m, collapse, stage, view3) {
    const frame = [0, 0, comp.width, comp.height], next = { comp, base: m, depth: stage.depth + 1, decor: stage.decor, lens: null, world: null };
    if (view3) { next.lens = view3.lens; next.world = view3.world; next.base = view3.base; }
    if (collapse) return drawComp(T, comp, t, next);
    const view = overlap(T.view, grow(mapRect(m, frame), 0.5));
    if (empty(view)) return undefined;
    const f = factsOf(comp);
    if (f.apart) {
      const s = Math.min(2, reach(m)), whole = f.whole || !upright(m), back = invert(m);
      if (!back) return undefined;
      let area = frame, k = s;
      if (!whole) { area = overlap(frame, mapRect(back, outward(view))); area = snap(area, m); k = m[0]; } else if (upright(m) && m[0] > 0) { area = snap(frame, m); k = m[0]; }
      const b = pool.take(area, Math.abs(k) || s);
      if (!b) return undefined;
      drawComp({ ctx: b.ctx, view: [0, 0, b.w, b.h] }, comp, t, { ...next, base: into(b) });
      T.ctx.save(); T.ctx.setTransform(...m); clipFrame(T, m, frame); T.ctx.imageSmoothingQuality = 'high'; T.ctx.drawImage(b.canvas, 0, 0, b.w, b.h, b.x, b.y, b.w / b.s, b.h / b.s); T.ctx.restore();
      pool.give(b);
      return undefined;
    }
    T.ctx.save(); clipFrame(T, m, frame);
    drawComp({ ctx: T.ctx, view }, comp, t, next);
    T.ctx.restore();
    return undefined;
  }
  // Aligns an area with whole pixels of the surface.
  function snap(area, m) {
    if (!upright(m) || !(m[0] > 0) || Math.abs(m[0] - m[3]) > 1e-6 * Math.abs(m[0])) return area;
    const r = outward(mapRect(m, area));
    return [(r[0] - m[4]) / m[0], (r[1] - m[5]) / m[3], (r[2] - m[4]) / m[0], (r[3] - m[5]) / m[3]];
  }
  function clipFrame(T, m, frame) {
    if (upright(m)) { const r = mapRect(m, frame); if (r[0] <= T.view[0] + 0.01 && r[1] <= T.view[1] + 0.01 && r[2] >= T.view[2] - 0.01 && r[3] >= T.view[3] - 0.01) return; }
    T.ctx.setTransform(...m); T.ctx.beginPath(); T.ctx.rect(...frame); T.ctx.clip();
  }

  // ---- position
  // Returns { m } (layer to comp) or { h } (3x3, layer to comp, with perspective), or null when the layer cannot be seen.
  function place(stage, layer, t, rect) {
    const { comp } = stage;
    if (!stage.world && !isDeep(comp, layer)) return { m: space.matrix(comp, layer, t) };
    const lens = stage.lens ??= space.lens(comp, t), w = stage.world ? multiply4(stage.world, space.world(comp, layer, t)) : space.world(comp, layer, t), h = lens.project(w), m = flatten(h, rect === EVERYWHERE ? [0, 0, 2000, 2000] : rect);
    if (m) return { m, w };
    return corners(h, rect === EVERYWHERE ? [0, 0, comp.width, comp.height] : rect).length > 2 ? { h, w } : null;
  }

  // ---- masks
  const live = (layer) => (layer.masks ?? []).filter((m) => m && m.enabled !== false && m.mode !== 'none');
  const pathIn = (raw) => { const p = raw && typeof raw === 'object' ? clean(raw) : null; return p && p.v.length > 1 ? path2d([{ ...p, closed: true }]) : null; };
  const readMasks = (list, get) => list.map((m) => ({ mode: m.mode ?? 'add', inverted: !!m.inverted, path: pathIn(get(m.path)), feather: vec(get(m.feather), [0, 0]), opacity: clamp(finite(get(m.opacity), 100) / 100), expansion: finite(get(m.expansion)) }));
  // One plain mask is a clip; anything else becomes a coverage picture.
  function maskOf(comp, layer, get) {
    const list = live(layer).filter((m) => layer.text?.path?.mask === undefined || layer.text.path.mask !== m.id);
    if (!list.length) return null;
    const read = readMasks(list, get);
    const [only] = read;
    if (read.length === 1 && only.feather[0] <= 0.1 && only.feather[1] <= 0.1 && only.opacity > 0.999 && !only.expansion && (only.mode === 'add' || only.mode === 'subtract')) return { clip: only.path, out: only.inverted !== (only.mode === 'subtract') };
    return { list: read };
  }
  function coverage(b, mask, m) {
    const cov = pool.like(b), c = cov.ctx, full = (ctx) => { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillRect(0, 0, b.w, b.h); };
    c.fillStyle = '#fff';
    mask.list.forEach((k, n) => {
      if (n === 0 && !/^(add|lighten|difference)$/.test(k.mode)) full(c);
      const op = { subtract: 'destination-out', intersect: 'destination-in', darken: 'destination-in', difference: 'xor' }[k.mode] ?? 'source-over', s = pool.like(b), d = s.ctx;
      d.fillStyle = d.strokeStyle = '#fff';
      if (k.path) {
        const shape = new Path2D(k.path);
        d.setTransform(...m);
        if (k.expansion >= 0) { d.fill(shape); if (k.expansion > 0) { d.lineWidth = k.expansion * 2; d.lineJoin = 'round'; d.stroke(shape); } } else { d.fill(shape); d.globalCompositeOperation = 'destination-out'; d.lineWidth = -k.expansion * 2; d.lineJoin = 'round'; d.stroke(shape); }
        d.globalCompositeOperation = 'source-over';
      }
      let soft = s;
      const scale = reach(m) / b.s;
      if (k.feather[0] > 0.1 || k.feather[1] > 0.1) soft = blur(s, k.feather[0] * 0.36 * scale, k.feather[1] * 0.36 * scale, false) ?? s;
      if (k.inverted) { const { ctx } = soft; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-out'; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, b.w, b.h); }
      c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = op; c.globalAlpha = op === 'destination-in' ? 1 : k.opacity;
      c.drawImage(soft.canvas, 0, 0, b.w, b.h, 0, 0, b.w, b.h);
      c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
      if (soft !== s) pool.give(soft);
      pool.give(s);
    });
    return cov;
  }
  const maskReach = (mask) => (mask?.list ? Math.max(0, ...mask.list.map((k) => Math.max(...k.feather, 0) * 1.1 + Math.max(0, k.expansion))) : 0);
  function clipMask(ctx, mask, m) {
    ctx.setTransform(...m);
    if (!mask.out) { ctx.clip(mask.clip ?? new Path2D()); return; }
    if (!mask.clip) return;
    const p = new Path2D(); p.rect(-1e5, -1e5, 2e5, 2e5); p.addPath(mask.clip); ctx.clip(p, 'evenodd');
  }

  // ---- effects
  const effectsOf = (layer) => (layer.effects ?? []).filter((e) => e.enabled !== false && !CONTROL.test(e.match));
  function chainOf(comp, layer, t, base) {
    const get = getter(comp, layer, t), out = [];
    for (const e of effectsOf(layer)) {
      const def = find(e.match);
      if (!def) { note(`effect:${e.match}`, `The effect "${e.name || e.match}" is not drawn`, comp, layer); continue; }
      if (def.time) continue;
      const p = reader(e, get, (id) => (id === null || id === undefined ? null : layerOf(comp, id) ?? null));
      try { if (!def.draw && !def.matrix) continue; if (!def.idle?.(p, base)) out.push({ def, p, e }); } catch (err) { fault(err, comp, layer); }
    }
    return out;
  }
  const fault = (err, comp, layer) => note('fault', `Part of a layer could not be drawn (${String(err?.message ?? err).slice(0, 120)})`, comp, layer);
  function areasOf(fx, rect, env) {
    let r = rect, far = 0, whole = false;
    const before = [];
    for (const { def, p } of fx) {
      before.push(r);
      try {
        const g = def.grow?.(p, env), [gx, gy] = Array.isArray(g) ? g : [finite(g), finite(g)];
        r = def.area ? def.area(p, r, env) : grow(r, Math.min(4000, gx), Math.min(4000, gy));
        far += Math.min(4000, Math.max(gx, gy)); whole ||= !!def.whole;
      } catch { whole = true; }
    }
    return { rect: r, far, whole, before };
  }
  function runChain(b, fx, env, comp, layer, redo) {
    const { before } = areasOf(fx, env.rect, env); let cur = b;
    fx.forEach(({ def, p, e }, n) => {
      const mine = { ...env, rect: before[n], seed: finite(layer.id) + n * 31, note: noteFor(comp, layer), at: (time) => redo?.(time) ?? null };
      mine.run = (from, passes) => { const o = pool.like(from); if (gl.run(from, o, passes)) return o; pool.give(o); note('webgl', 'Some effects need WebGL, which is not available here', comp, layer); return null; };
      mine.picture = (other) => { if (other !== layer) return pictureOf(comp, other, env.t, cur, env); const o = pool.like(cur); stamp(o.ctx, cur, o); return o; };
      const only = e.masks?.length ? readMasks(live(e), getter(comp, layer, env.t)) : [], was = only.length ? pool.like(cur) : null;
      if (was) stamp(was.ctx, cur, was);
      try {
        if (def.draw) { const r = def.draw(cur, p, mine); if (r && r !== cur) { pool.give(cur); cur = r; } } else {
          const mm = def.matrix(p, mine), o = mm && pool.like(cur);
          if (o) { o.ctx.setTransform(...multiply(multiply(into(cur), mm), [1 / cur.s, 0, 0, 1 / cur.s, cur.x, cur.y])); o.ctx.drawImage(cur.canvas, 0, 0, cur.w, cur.h, 0, 0, cur.w, cur.h); pool.give(cur); cur = o; }
        }
      } catch (err) { fault(err, comp, layer); }
      // Outside its own masks an effect leaves the picture as it was.
      if (was) {
        const cov = coverage(was, { list: only }, multiply(into(was), env.space ?? IDENTITY));
        stamp(cur.ctx, cov, cur, 1, 'destination-in'); stamp(was.ctx, cov, was, 1, 'destination-out'); stamp(cur.ctx, was, cur, 1, 'lighter');
        pool.give(cov); pool.give(was);
      }
    });
    return cur;
  }
  // Another layer laid over the area of `b`, for effects that read one.
  function pictureOf(comp, other, t, b, env) {
    if (!other || env.nest > 3) return null;
    const c = content(comp, other, t, { comp, depth: 1 });
    const out = pool.like(b);
    if (!c) return out;
    const vector = c.vector, m = vector ? space.matrix(comp, other, t) : null, [x0, y0, x1, y1] = env.frame, w = c.rect[2] - c.rect[0], h = c.rect[3] - c.rect[1];
    c.draw({ ctx: out.ctx, view: [0, 0, out.w, out.h] }, multiply(into(out), m ?? [(x1 - x0) / w, 0, 0, (y1 - y0) / h, x0, y0]));
    return out;
  }

  // ---- one layer
  // Draws a layer at full strength onto T, or with `alpha` and `mode` when it needs no company.
  function paint(T, stage, layer, t, c, P, fx, alpha, mode, tint, pre) {
    const { comp, base } = stage, get = getter(comp, layer, t), { ctx } = T, mask = maskOf(comp, layer, get), styles = layer.styles?.length ? layer.styles : null;
    const tracks = layer.motionBlur && comp.shutter ? shutter(stage, layer, t, c) : null, soft = P.w && stage.lens?.focus ? defocus(stage.lens, P.w, layer, get) : 0;
    if (!fx.length && !styles && !mask?.list && P.m && !tracks && !soft) {
      const m = multiply(base, multiply(P.m, pre));
      ctx.save();
      ctx.globalAlpha *= alpha; ctx.globalCompositeOperation = mode;
      if (mask) clipMask(ctx, mask, m);
      c.draw(T, m, tint, c.collapse && P.w ? { lens: stage.lens, world: P.w, base } : c.collapse && c.inner && factsOf(c.inner).deep ? { lens: stage.lens ??= space.lens(comp, t), world: lift(P.m), base } : null);
      ctx.restore();
      return;
    }
    // Effects of text and shape layers work in comp space, those of other layers in layer space.
    const outside = !!(c.vector && P.m), C = outside ? multiply(P.m, pre) : pre, toSurface = outside ? base : P.m ? multiply(base, P.m) : null, H = P.h ? onto(base, P.h) : null, frame = outside ? [0, 0, comp.width, comp.height] : c.collapse ? [0, 0, c.inner.width, c.inner.height] : layer.type === 'text' || layer.type === 'shape' ? [0, 0, comp.width, comp.height] : c.rect;
    const env = { t, fps: comp.fps || 25, pool, gl, blur, vector: outside, frame, rect: null, nest: (stage.nest ?? 0) + 1, space: C };
    let rect = c.rect === EVERYWHERE ? EVERYWHERE : mapRect(C, fx.length ? c.ink ?? c.rect : c.rect);
    env.rect = rect === EVERYWHERE ? frame : rect;
    const start = rect, { rect: after, far, whole } = areasOf(fx, env.rect, env), extra = styles ? styleReach(styles, get) : 0;
    rect = grow(start === EVERYWHERE ? join(after, frame) : after, extra);
    let region = rect, s;
    const spare = far + extra + maskReach(mask);
    if (H) { s = Math.min(1.5, enlargement(H, rect, T.view)); } else {
      const back = invert(toSurface); if (!back) return;
      s = Math.min(2, reach(toSurface));
      const seen = grow(mapRect(back, tracks ? grow(T.view, tracks.far) : T.view), spare + 2 / s);
      if (empty(overlap(rect, seen))) return;
      if (!whole) region = overlap(rect, seen); else region = join(overlap(rect, seen), start === EVERYWHERE ? frame : start);
      if (whole && start === EVERYWHERE) region = join(region, frame);
      region = snap(region, toSurface);
      if (upright(toSurface) && toSurface[0] > 0 && toSurface[0] <= 2) s = toSurface[0];
    }
    // `bare` leaves the effects out.
    const make = (time, bare = false) => {
      const own = time === t ? c : content(comp, layer, time, stage); if (!own) return null;
      const b = pool.take(region, s); if (!b) return null;
      const m = multiply(into(b), outside && time !== t ? multiply(space.matrix(comp, layer, time), pre) : C), msk = time === t ? mask : maskOf(comp, layer, getter(comp, layer, time)), S = { ctx: b.ctx, view: [0, 0, b.w, b.h] };
      b.ctx.save();
      if (msk?.clip !== undefined) clipMask(b.ctx, msk, m);
      own.draw(S, m, tint, c.collapse && c.inner && factsOf(c.inner).deep ? { lens: stage.lens ??= space.lens(comp, t), world: P.w ?? lift(P.m ?? IDENTITY), base: into(b) } : null);
      b.ctx.restore();
      if (msk?.list) { const cov = coverage(b, msk, m); b.ctx.setTransform(1, 0, 0, 1, 0, 0); b.ctx.globalAlpha = 1; b.ctx.globalCompositeOperation = 'destination-in'; b.ctx.drawImage(cov.canvas, 0, 0, b.w, b.h, 0, 0, b.w, b.h); b.ctx.globalCompositeOperation = 'source-over'; pool.give(cov); }
      return bare ? b : runChain(b, fx, env, comp, layer, (when) => make(when, true));
    };
    const finished = () => {
      let b = make(t);
      if (b && styles) { const r = applyStyles(b, styles, get, { ...env, note: noteFor(comp, layer), run: (from, passes) => { const o = pool.like(from); if (gl.run(from, o, passes)) return o; pool.give(o); return null; } }); if (r && r !== b) { pool.give(b); b = r; } }
      return b;
    };
    const state = stage.world ? null : stateOf(comp, layer, t);
    let b = state !== null ? keep(layer, [...region, s, tint, frame, C, state, layer.type === 'comp' ? shown?.turn : 0].join(), t, finished) : finished();
    if (!b) return;
    const done = () => { if (kept.get(layer)?.b !== b) pool.give(b); };
    if (soft) { const r = blur(b, soft, soft, false); if (r) { done(); b = r; } }
    if (!H && !tracks) {
      ctx.save(); ctx.globalAlpha *= alpha; ctx.globalCompositeOperation = mode; ctx.setTransform(...toSurface); ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(b.canvas, 0, 0, b.w, b.h, b.x, b.y, b.w / b.s, b.h / b.s);
      ctx.restore(); done(); return;
    }
    const ways = tracks ? tracks.list.map((k) => (outside ? onto(base, multiply3(k.h, flat3(invert(P.m) ?? IDENTITY))) : onto(base, k.h))) : [H], area = areaOf(b);
    let box = null; for (const h of ways) box = join(box, boxOf(corners(h, area)));
    box = box && overlap(outward(grow(box, 1)), T.view);
    const out = box && pool.take(outward(box), 1);
    if (out) { warp(b, out, ways, gl, pool); ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha *= alpha; ctx.globalCompositeOperation = mode; ctx.drawImage(out.canvas, 0, 0, out.w, out.h, out.x, out.y, out.w, out.h); ctx.restore(); pool.give(out); }
    done();
  }

  // Positions of a layer while the shutter is open, or null when it hardly moves.
  function shutter(stage, layer, t, c) {
    const { comp } = stage, { angle = 180, phase = -90 } = comp.shutter, step = 1 / (comp.fps || 25), open = t + (finite(phase) / 360) * step, length = (clamp(finite(angle), 0, 720) / 360) * step, rect = c.rect === EVERYWHERE ? [0, 0, comp.width, comp.height] : c.rect;
    if (!length) return null;
    const wayAt = (s) => {
      if (stage.world || isDeep(comp, layer)) { const lens = stage.world ? stage.lens : space.lens(comp, s), w = stage.world ? multiply4(stage.world, space.world(comp, layer, s)) : space.world(comp, layer, s); return lens.project(w); }
      return flat3(space.matrix(comp, layer, s));
    };
    const at_ = (h) => corners(onto(stage.base, h), rect), a = at_(wayAt(open)), z = at_(wayAt(open + length)), mid = at_(wayAt(open + length / 2));
    if (a.length !== z.length || a.length !== mid.length) return null;
    const far = Math.max(0, ...a.map((p, n) => Math.hypot(p[0] - mid[n][0], p[1] - mid[n][1]) + Math.hypot(z[n][0] - mid[n][0], z[n][1] - mid[n][1])));
    if (far < 0.8) return null;
    const n = clamp(Math.ceil(far / 3), 3, MOST);
    return { far, list: Array.from({ length: n }, (_, k) => ({ h: wayAt(open + (length * (k + 0.5)) / n) })) };
  }
  // Softness of a layer that is out of the camera's focus, in layer pixels.
  function defocus(lens, w, layer, get) {
    const d = lens.depth(w, vec(get(layer.transform?.anchor), [0, 0, 0])), { distance, aperture, level } = lens.focus;
    if (!(d > 1) || !(distance > 1)) return 0;
    const px = ((aperture * Math.abs(d - distance)) / d) * (lens.zoom / distance) * level * 0.25, scale = lens.zoom / d;
    return px < 0.4 ? 0 : Math.min(120, px / scale);
  }

  // The outline of a matte that is a plain opaque shape, as a clip.
  function quickMatte(stage, layer, t) {
    if (layer.matte.type !== 'alpha') return null;
    const mt = layerOf(stage.comp, layer.matte.layer);
    if (!mt || !on(mt, t) || !['shape', 'solid'].includes(mt.type) || mt.matte || live(mt).length || effectsOf(mt).length || mt.styles?.length || mt.motionBlur) return null;
    const get = getter(stage.comp, mt, t);
    if (finite(get(mt.transform?.opacity), 100) < 99.9) return null;
    const c = content(stage.comp, mt, t, stage); if (!c) return null;
    const P = place(stage, mt, t, c.rect); if (!P?.m) return null;
    const m = multiply(stage.base, P.m);
    if (mt.type === 'solid') { const path = new Path2D(); path.rect(...c.rect); return { path, rule: 'nonzero', m }; }
    const s = clipShape(c.paints, get);
    return s && { ...s, m };
  }

  function drawLayer(T, stage, layer, t, { asMatte = false } = {}) {
    const { comp, base } = stage;
    if (!on(layer, t) || (stage.path ?? []).includes(layer)) return;
    const get = getter(comp, layer, t);
    let alpha = clamp(finite(get(layer.transform?.opacity), 100) / 100);
    if (layer.fillOpacity !== undefined && !layer.styles?.length) alpha *= clamp(finite(get(layer.fillOpacity), 100) / 100);
    if (alpha < 0.002) return;
    // Posterised time holds the content of a layer, not its position.
    let when = t;
    for (const e of effectsOf(layer)) { const d = find(e.match); if (d?.time) when = finite(d.time(reader(e, get, () => null), when), when); }
    const c = content(comp, layer, when, stage);
    if (!c) return;
    const P = place(stage, layer, t, c.rect);
    if (!P) return;
    const blend = asMatte ? null : layer.blend, env = { t, vector: !!(c.vector && P.m), frame: c.vector ? [0, 0, comp.width, comp.height] : c.rect === EVERYWHERE ? [0, 0, comp.width, comp.height] : c.rect, rect: c.rect, fps: comp.fps || 25 };
    let fx = chainOf(comp, layer, when, env), tint = null, pre = IDENTITY;
    while (fx.length && fx[0].def.matrix && P.m && !fx[0].e.masks?.length) {
      const mm = fx[0].def.matrix(fx[0].p, env);
      if (!mm || !mm.every(Number.isFinite)) break;
      if (env.vector) P.m = multiply(mm, P.m); else pre = multiply(mm, pre);
      fx = fx.slice(1);
    }
    while (c.tintable && fx.length && fx[0].def.tint && !fx[0].e.masks?.length) { const k = fx[0].def.tint(fx[0].p, env); if (!k) break; tint = css(k); fx = fx.slice(1); }

    // Where the layer lands on the surface.
    let box = T.view;
    if (c.rect !== EVERYWHERE) {
      const inside = areasOf(fx, env.vector ? mapRect(P.m, c.rect) : mapRect(pre, c.rect), env).rect, r = grow(inside, layer.styles?.length ? styleReach(layer.styles, get) : 0), way = env.vector ? base : P.m ? multiply(base, P.m) : null;
      box = way ? mapRect(way, r) : boxOf(corners(onto(base, P.h), r));
      if (layer.motionBlur && comp.shutter) box = T.view;
      if (!box) return;
      box = overlap(grow(box, 1), T.view);
      if (empty(box)) return;
    }
    const mode = layer.keepAlpha && !blend ? 'source-atop' : nativeMode(blend), clip = layer.matte ? quickMatte(stage, layer, t) : null, matte = clip ? null : layer.matte, deeper = { ...stage, path: [...(stage.path ?? []), layer], lens: stage.lens };
    if (!matte && mode && !cutsBelow(blend) && (alpha > 0.998 && mode === 'source-over' ? true : !c.overlap && !fx.length && !layer.styles?.length ? true : needsBuffer(fx, layer))) {
      T.ctx.save();
      if (clip) { T.ctx.setTransform(...clip.m); T.ctx.clip(clip.path, clip.rule); }
      paint({ ctx: T.ctx, view: box }, deeper, layer, when, c, P, fx, alpha, mode, tint, pre);
      T.ctx.restore();
      return;
    }
    const D = pool.take(outward(cutsBelow(blend) ? T.view : box), 1);
    if (!D) return;
    const local = { ctx: D.ctx, view: [0, 0, D.w, D.h] }, moved = { ...deeper, base: multiply(shift(-D.x, -D.y), base) };
    if (clip) { D.ctx.save(); D.ctx.setTransform(...multiply(shift(-D.x, -D.y), clip.m)); D.ctx.clip(clip.path, clip.rule); }
    paint(local, moved, layer, when, c, P, fx, 1, 'source-over', tint, pre);
    if (clip) D.ctx.restore();
    if (matte) cutBy(D, moved, matte, t);
    combine(T.ctx, D, alpha * T.ctx.globalAlpha, layer.keepAlpha && !blend ? null : blend, pool, gl, noteFor(comp, layer));
    pool.give(D);
  }
  // With effects or styles the layer is one picture anyway, so strength and mode can be applied to it at once.
  const needsBuffer = (fx, layer) => fx.length > 0 || !!layer.styles?.length;

  function cutBy(D, stage, matte, t) {
    const mt = layerOf(stage.comp, matte.layer), M = pool.like(D), inverted = matte.type.endsWith('Inverted');
    if (!mt) { note('matte', 'A track matte points to a layer that is not there', stage.comp); pool.give(M); return; }
    if (absent(mt) && !pictures?.layers.has(`${stage.comp.id}/${mt.id}`)) { note('missing-matte', 'A missing matte file leaves its layer uncut', stage.comp, mt); pool.give(M); return; }
    drawLayer({ ctx: M.ctx, view: [0, 0, M.w, M.h] }, stage, mt, t, { asMatte: true });
    const cut = matte.type.startsWith('luma') ? toLuma(M, pool, gl) : M;
    stamp(D.ctx, cut, { x: D.x, y: D.y, s: 1 }, 1, inverted ? 'destination-out' : 'destination-in');
    if (cut !== M) pool.give(cut);
    pool.give(M);
  }

  // An adjustment layer changes everything drawn so far, inside its own outline.
  function adjust(T, stage, layer, t) {
    if (!on(layer, t)) return;
    const { comp, base } = stage, get = getter(comp, layer, t), alpha = clamp(finite(get(layer.transform?.opacity), 100) / 100), frame = [0, 0, comp.width, comp.height];
    if (alpha < 0.002) return;
    const env = { t, fps: comp.fps || 25, pool, gl, blur, vector: false, adjustment: true, frame, rect: frame, nest: 1, space: space.matrix(comp, layer, t) }, fx = chainOf(comp, layer, t, env), back = invert(base);
    if (!fx.length || !back) return;
    const { far, whole } = areasOf(fx, frame, env), seen = overlap(frame, mapRect(back, T.view));
    if (empty(seen)) return;
    const region = snap(whole ? frame : overlap(frame, grow(seen, far + 1)), base);
    let b = pool.take(region, upright(base) && base[0] > 0 ? base[0] : reach(base));
    if (!b) return;
    b.ctx.setTransform(...multiply(into(b), back)); b.ctx.drawImage(T.ctx.canvas, 0, 0);
    b = runChain(b, fx, env, comp, layer);
    const size = layer.size ?? [comp.width, comp.height], P = place(stage, layer, t, [0, 0, ...size]), full = alpha > 0.998 && !layer.matte && !live(layer).length && P?.m && upright(P.m) && !layer.effects.some((e) => e.enabled !== false && find(e.match)?.edges);
    const r = P?.m && mapRect(P.m, [0, 0, ...size]), covers = full && r[0] <= 0.5 && r[1] <= 0.5 && r[2] >= comp.width - 0.5 && r[3] >= comp.height - 0.5;
    const put = (ctx, m) => { ctx.setTransform(...m); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(b.canvas, 0, 0, b.w, b.h, b.x, b.y, b.w / b.s, b.h / b.s); };
    if (covers && (!layer.blend || layer.blend === 'normal')) {
      T.ctx.save(); T.ctx.setTransform(...base); T.ctx.beginPath(); T.ctx.rect(...frame); T.ctx.clip(); T.ctx.globalCompositeOperation = 'copy'; put(T.ctx, base); T.ctx.restore();
    } else {
      const D = pool.take(outward(T.view), 1), moved = { ...stage, base: multiply(shift(-D.x, -D.y), base) }, V = pool.like(D);
      drawLayer({ ctx: V.ctx, view: [0, 0, V.w, V.h] }, moved, { ...layer, type: 'solid', color: '#ffffff', effects: undefined, styles: undefined, blend: undefined, size }, t);
      put(D.ctx, moved.base);
      stamp(D.ctx, V, { x: D.x, y: D.y, s: 1 }, 1, 'destination-in');
      if (!layer.blend || layer.blend === 'normal') { stamp(T.ctx, V, { x: 0, y: 0, s: 1 }, 1, 'destination-out'); stamp(T.ctx, D, { x: 0, y: 0, s: 1 }, 1, 'lighter'); } else combine(T.ctx, D, 1, layer.blend, pool, gl, noteFor(comp, layer));
      pool.give(D); pool.give(V);
    }
    pool.give(b);
  }

  // Draws all layers of a composition, bottom first. stage = { comp, base, depth, lens, world }.
  function drawComp(T, comp, t, stage) {
    const f = factsOf(comp), st = { ...stage, comp };
    if (empty(T.view)) return;
    // An adjustment layer that holds time holds it for everything below.
    let held = null;
    if (f.slow.length) { let now = t; held = new Map(); for (const l of [...f.drawn].reverse()) { held.set(l, now); if (f.slow.includes(l) && on(l, now)) for (const e of effectsOf(l)) { const d = find(e.match); if (d?.time) now = finite(d.time(reader(e, getter(comp, l, now), () => null), now), now); } } }
    const drawn = shown?.ids && shown.comp === comp.id ? f.drawn.filter((l) => shown.ids.has(l.id)) : f.drawn, list = f.deep || stage.world ? sorted(st, drawn, t) : drawn;
    for (const layer of list) {
      const now = held?.get(layer) ?? t;
      try { if (layer.type === 'adjustment') adjust(T, st, layer, now); else drawLayer(T, now === t ? st : { ...st, lens: st.world ? st.lens : null }, layer, now); } catch (err) { fault(err, comp, layer); T.ctx.globalAlpha = 1; T.ctx.globalCompositeOperation = 'source-over'; }
    }
  }
  // 3D layers next to each other are drawn from far to near.
  function sorted(st, list, t) {
    const lens = st.lens ??= space.lens(st.comp, t), out = [];
    let run = [];
    const flush = () => { out.push(...run.map((l, n) => [l, n, lens.depth(st.world ? multiply4(st.world, space.world(st.comp, l, t)) : space.world(st.comp, l, t), vec(at(l.transform?.anchor, t, st.comp, l), [0, 0, 0]))]).sort((a, b) => (Math.abs(a[2] - b[2]) > 0.01 ? b[2] - a[2] : a[1] - b[1])).map((r) => r[0])); run = []; };
    for (const l of list) { if (!on(l, t)) continue; if (l.type !== 'adjustment' && (st.world || isDeep(st.comp, l))) run.push(l); else { flush(); out.push(l); } }
    flush();
    return out;
  }

  // Walks the layers that show at a moment, without drawing. seen(comp, layer, t, m) gets the matrix to the main picture, or null in 3D.
  function visit(comp, t, seen, m = IDENTITY, depth = 0) {
    if (depth > DEPTH) return;
    for (const layer of factsOf(comp).drawn.concat(comp.layers.filter((l) => l.enabled === false && comp.layers.some((o) => o.matte?.layer === l.id)))) {
      if (!on(layer, t)) continue;
      const get = getter(comp, layer, t);
      if (finite(get(layer.transform?.opacity), 100) < 0.2) continue;
      let here = null;
      try { here = isDeep(comp, layer) ? flatten(space.lens(comp, t).project(space.world(comp, layer, t)), layer.size ? [0, 0, ...layer.size] : [0, 0, 1000, 1000]) : space.matrix(comp, layer, t); } catch { /* The layer has no usable position. */ }
      const full = m && here && multiply(m, here);
      seen(comp, layer, t, full);
      const inner = layer.type === 'comp' && scene.comps[layer.comp];
      if (inner) visit(inner, clamp(sourceTime(layer, t, get), -HUGE, layer.remap === undefined ? HUGE : inner.duration - 0.5 / (inner.fps || 25)), seen, full, depth + 1);
    }
  }

  // Bounds of text and shape layers for expressions.
  function sourceRect(comp, layer, t, extents) {
    const get = getter(comp, layer, t);
    let r = null;
    if (layer.type === 'text') {
      const pieces = textPieces(comp, { ...layer, text: { ...layer.text, animators: null, path: null } }, t, get), box = extents && storedAt(layer.text.doc, t)?.box;
      r = box ? [box[0], box[1], box[0] + box[2], box[1] + box[3]] : pieces?.length ? boundsOfPose(pieces, true) : null;
    } else if (layer.type === 'shape') r = shapeBounds(readShapes(layer, get, t), get);
    return r ? { left: r[0], top: r[1], width: r[2] - r[0], height: r[3] - r[1] } : { left: 0, top: 0, width: 0, height: 0 };
  }

  return { drawComp, visit, sourceRect, textPieces, space, content };
}
