// Builds the shared scene from what model.js read: sequences become compositions, clips become layers.
import { TICKS } from './model.js';
import { toProp, amount, clock, round, join, multiply, add, isKeyed, first, valueAt, scaled, shift } from './keys.js';
import { toEffect, toMasks, make, find, EFFECT, isFixed, key } from './effects.js';
import { readText, readAppearance, readPaths, readTitle, isTitle } from './text.js';

const sec = (t) => round(t / TICKS, 5);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const IMAGE = /\.(jpe?g|png|gif|bmp|tiff?|tga|webp|heic|dpx|exr|cin)$/i, VIDEO = /\.(mp4|mov|m4v|avi|mxf|mkv|webm|mpe?g|mts|m2ts|wmv|r3d|braw)$/i, AUDIO = /\.(wav|mp3|aac|m4a|aiff?|flac|ogg|wma)$/i;
const OPAQUE = /\.(jpe?g|bmp|mp4|m4v|avi|mpe?g|mts|m2ts|wmv)$/i;
const BLEND = { 1: 'dissolve', 3: 'darken', 4: 'multiply', 5: 'color-burn', 6: 'linearBurn', 7: 'darkerColor', 9: 'lighten', 10: 'screen', 11: 'color-dodge', 12: 'lighter', 13: 'lighterColor', 15: 'overlay', 16: 'soft-light', 17: 'hard-light', 18: 'vividLight', 19: 'linearLight', 20: 'pinLight', 21: 'hardMix', 23: 'difference', 24: 'exclusion', 25: 'subtract', 26: 'divide', 28: 'hue', 29: 'saturation', 30: 'color', 31: 'luminosity' };
// The same modes as numbered by the second, older menu.
const OLDER = { 0: 30, 1: 5, 2: 11, 3: 3, 4: 7, 5: 23, 6: 1, 7: 24, 8: 17, 9: 21, 10: 28, 11: 9, 12: 13, 13: 6, 14: 12, 15: 19, 16: 31, 17: 4, 18: 0, 19: 15, 20: 20, 21: 29, 22: 10, 23: 16, 24: 18, 25: 25, 26: 26 };
const GENERATED = { COLR: 'solid', BLAK: 'solid', TRNV: 'clear' };
const MAX_LAYERS = 100000;

export async function toScene(model, onStep) {
  const comps = {}, assets = {}, issues = new Map(), ids = new Map(), seqs = new Map(model.sequences.map((s) => [s.uid, s])), titles = new Map();
  let compCount = 0, total = 0;
  const say = (level, code, message, where) => { const e = issues.get(code + message); if (e) e.count++; else issues.set(code + message, { level, code, message, ...where, count: 1 }); };
  model.sequences.forEach((s) => ids.set(s.uid, `c${++compCount}`));

  for (const m of model.media) if (isTitle(m.data) >= 0 && titles.size < 3000) {
    try { titles.set(m, await readTitle(m.data)); } catch { titles.set(m, null); }
  }

  const frame = (s) => s.size ?? [1920, 1080];
  const rateOf = (s) => { const r = s.rate > 0 ? round(TICKS / s.rate, 4) : 30; return r >= 1 && r <= 1000 ? r : 30; };
  const lengths = new Map();
  const lengthOf = (s) => {
    if (!lengths.has(s)) { let end = 0; for (const t of [...s.video, ...s.audio, ...s.captions]) for (const c of t.clips ?? t.captions) end = Math.max(end, c.end); lengths.set(s, end); }
    return lengths.get(s);
  };
  const newComp = (name, size, fps, duration, layers, extra) => { const id = `c${++compCount}`; comps[id] = { id, name, width: size[0], height: size[1], fps, duration: Math.max(1 / fps, round(duration, 5)), ...extra, layers }; return id; };

  function assetOf(m) {
    if (!m.asset) {
      const id = m.asset = `a${Object.keys(assets).length + 1}`, parts = m.path.replace(/^\\\\\?\\/, '').split(/[/\\]/).filter(Boolean), file = parts.at(-1) || m.title || 'media';
      const kind = AUDIO.test(file) || (!m.hasVideo && m.hasAudio) ? 'audio' : /\.psd$/i.test(file) ? 'psd' : /\.(ai|eps|pdf|svg)$/i.test(file) ? 'ai' : IMAGE.test(file) ? (m.endless || m.still || !m.ticks ? 'image' : 'sequence') : VIDEO.test(file) || (m.path && m.hasVideo) ? 'video' : 'other';
      const a = assets[id] = { id, name: m.title || file, kind, file };
      if (m.path) { a.path = m.path; a.folder = parts.slice(0, -1).join('/'); }
      if (m.size) [a.width, a.height] = m.size;
      if (kind === 'video' || kind === 'audio' || kind === 'sequence') { if (m.ticks && !m.endless) a.duration = sec(m.ticks); if (m.rate > 0 && kind !== 'audio') a.fps = round(TICKS / m.rate, 4); }
      if (m.par !== 1) a.par = round(m.par);
    }
    return m.asset;
  }

  // Whether a layer hides everything under it: an opaque picture, unfaded, that never leaves the frame uncovered.
  const covers = (l, size) => {
    const m = l.clip?.media, t = l.transform;
    if (!m || l.type === 'text' || l.comp || l.type === 'adjustment' || l.enabled === false || t.opacity !== undefined || t.rotation || l.blend || l.masks || l.effects || l.parent) return false;
    if (m.code !== 'COLR' && m.code !== 'BLAK' && !OPAQUE.test(m.path)) return false;
    const all = (p, or) => (isKeyed(p) ? p.k.map((k) => k.v) : [p ?? or]), box = l.size;
    return all(t.scale, [100, 100]).every((f) => all(t.position, [0, 0]).every((at) => all(t.anchor, [0, 0]).every((a) => [0, 1].every((d) => {
      const from = at[d] - (a[d] * f[d]) / 100;
      return f[d] > 0 && from <= 1 && from + (box[d] * f[d]) / 100 >= size[d] - 1;
    }))));
  };
  const audible = new Map();
  const hasAudio = (uid, depth = 0) => {
    if (audible.has(uid)) return audible.get(uid);
    if (depth > 20) return false;
    audible.set(uid, false);
    const s = seqs.get(uid), r = !!s && s.audio.some((t) => !t.muted && t.clips.some((c) => !c.off && (c.sequence ? hasAudio(c.sequence, depth + 1) : !!c.media)));
    audible.set(uid, r);
    return r;
  };

  function buildSequence(s) {
    const size = frame(s), fps = rateOf(s), id = ids.get(s.uid), duration = Math.max(1 / fps, sec(lengthOf(s))), where = { comp: id };
    let next = 0;
    const layers = [], tracks = s.video.map(() => []), numbers = new Map(), mattes = [];
    const base = (c, name = c.name) => ({ id: ++next, name: String(name || 'Clip').replace(/[\r\n]+/g, ' '), type: 'null', in: sec(c.start), out: sec(c.end), start: sec(c.start) });

    function motionOf(c, media, par) {
      const m = c.components.find((k) => EFFECT(k) === 'ADBE Motion'), fit = c.fit ? Math.min(size[0] / (media[0] * par), size[1] / media[1]) : 1, get = (id) => (m ? find(m, id) : undefined);
      const point = (id, by) => toProp(get(id), c, { map: (v) => (Array.isArray(v) ? [v[0] * by[0], v[1] * by[1]] : [by[0] / 2, by[1] / 2]) }) ?? [round(by[0] / 2), round(by[1] / 2)];
      const t = { anchor: point(6, media), position: point(1, size) }, high = amount(get(2), c, 100), wide = get(4)?.value === false ? amount(get(3), c, 100) : high;
      if (high !== 100 || wide !== 100 || fit !== 1 || par !== 1) t.scale = join([scaled(wide, fit * par), scaled(high, fit)], sec(c.start), sec(c.end));
      const turn = amount(get(5), c, 0);
      if (turn !== 0) t.rotation = turn;
      if (m?.off) return { anchor: [media[0] / 2, media[1] / 2], position: [size[0] / 2, size[1] / 2], ...(fit !== 1 || par !== 1 ? { scale: [round(100 * fit * par), round(100 * fit)] } : {}) };
      return t;
    }
    const still = (t) => !t.scale && !t.rotation && same(t.anchor, t.position);
    function dress(layer, c, media) {
      const o = c.components.find((k) => EFFECT(k) === 'ADBE Opacity');
      if (o && !o.off) {
        const level = amount(find(o, 1), c, 100), mode = find(o, 3)?.value ?? OLDER[find(o, 2)?.value] ?? 0;
        if (level !== undefined && level !== 100) layer.transform.opacity = multiply(layer.transform.opacity, level);
        if (BLEND[mode]) layer.blend = BLEND[mode];
        const masks = toMasks(o.subs, c, media);
        if (masks.length) layer.masks = masks;
      }
      const whole = toMasks(c.masks, c, media);
      if (whole.length) layer.masks = [...(layer.masks ?? []), ...whole];
      const m = c.components.find((k) => EFFECT(k) === 'ADBE Motion'), edges = m ? [8, 9, 10, 11].map((id) => amount(find(m, id), c, 0)) : [];
      if (edges.some((e) => e !== 0)) layer.crop = (make('ADBE AECrop', 'Crop', { 1: ['Left', 'number', edges[0]], 2: ['Top', 'number', edges[1]], 3: ['Right', 'number', edges[2]], 4: ['Bottom', 'number', edges[3]], 5: ['Zoom', 'bool', false], 6: ['Edge Feather', 'number', 0] }));
    }
    function effectsOf(layer, c, media) {
      const list = [];
      for (const k of c.components) {
        if (EFFECT(k) === 'ADBE Legacy Key Track Matte') {
          if (!k.off) mattes.push({ layer, track: first(toProp(find(k, 1), c), 0), type: (first(toProp(find(k, 2), c), 0) ? 'luma' : 'alpha') + (find(k, 3)?.value === true ? 'Inverted' : ''), hide: true });
          continue;
        }
        if (isFixed(k)) continue;
        const e = toEffect(k, c, media, (n) => ({ track: n }));
        const masks = toMasks(k.subs, c, media);
        if (masks.length) { e.masks = masks; say('approx', 'effect-mask', 'An effect is limited to a masked area.', { ...where, layer: layer.id }); }
        if (e.match === 'ADBE Set Matte2' && !k.off) {
          const use = first(toProp(find(k, 2), c), 3), track = first(toProp(find(k, 1), c), 0);
          if ((use === 3 || use === 4) && track > 0) { mattes.push({ layer, track, type: (use === 3 ? 'alpha' : 'luma') + (find(k, 3)?.value === true ? 'Inverted' : ''), effect: e }); }
        }
        list.push(e);
      }
      list.reverse(); // Premiere stores the last applied effect first
      if (layer.crop) { list.push(layer.crop); delete layer.crop; }
      if (list.length) layer.effects = [...(layer.effects ?? []), ...list];
    }

    // Source time at the layer's start, speed, reverse, freeze and time remapping.
    function timing(layer, c, length) {
      const from = c.start / TICKS, inside = c.in / TICKS;
      if (length > 0) layer.limit = length / TICKS;
      if (c.hold) {
        const at = c.hold.mode === 4 || c.hold.ticks ? c.hold.ticks : c.hold.mode === 1 ? c.out : c.in;
        layer.remap = round(at / TICKS, 5); layer.freeze = true;
        return;
      }
      if (c.remap?.keys.length) {
        const k = c.remap.keys, seen = k.map((e) => ({ t: round(from + (e.ticks - c.in) / TICKS, 5), v: round(e.v, 5) }));
        const slope = (n) => (seen[n + 1].v - seen[n].v) / Math.max(1e-6, seen[n + 1].t - seen[n].t);
        seen.forEach((e, n) => {
          const ramp = (m) => m >= 0 && m + 1 < k.length && k[m].in === 7 && k[m + 1].in === 8;
          if (!ramp(n) && !ramp(n - 1)) { e.linear = true; return; }
          if (ramp(n)) { e.o = [33.3333, round(n ? slope(n - 1) : slope(n))]; e.i = [33.3333, e.o[1]]; }
          if (ramp(n - 1)) { e.i = [33.3333, round(n + 1 < seen.length ? slope(n) : slope(n - 1))]; e.o ??= [33.3333, e.i[1]]; }
        });
        layer.remap = seen.length > 1 ? { k: seen } : seen[0].v;
        return;
      }
      if (c.reversed) {
        const end = length > 0 ? length / TICKS : c.out / TICKS;
        if (!(length > 0)) say('approx', 'reverse', 'A reversed clip may start on a slightly different frame.', { ...where, layer: layer.id });
        layer.start = round(from + (end - inside) / c.speed, 5); layer.stretch = round(-100 / c.speed, 5);
        return;
      }
      layer.start = round(from - inside / c.speed, 5);
      if (c.speed !== 1) layer.stretch = round(100 / c.speed, 5);
    }

    // Text and shapes of an Essential Graphics clip, lowest first.
    function graphics(c) {
      const out = [];
      for (const k of c.components) {
        const kind = EFFECT(k);
        if (k.off || (kind !== 'ADBE Text' && kind !== 'ADBE Shape')) continue;
        const by = (name, or) => amount(k.params.find((p) => p.name === name), c, or), px = (name, or) => toProp(k.params.find((p) => p.name === name), c, { map: (v) => (Array.isArray(v) ? [v[0] * size[0], v[1] * size[1]] : [0, 0]) }) ?? or;
        const t = {}, anchor = px('Anchor Point', [0, 0]), position = px('Position', [0, 0]), high = by('Scale', 100), at = k.params.findIndex((p) => p.name === 'Horizontal Scale'), uniform = k.params[at + 1]?.value !== false, wide = uniform ? high : by('Horizontal Scale', 100), turn = by('Rotation', 0), opacity = by('Opacity', 100);
        if (!same(anchor, [0, 0])) t.anchor = anchor;
        t.position = position;
        if (high !== 100 || wide !== 100) t.scale = join([wide, high], sec(c.start), sec(c.end));
        if (turn !== 0) t.rotation = turn;
        if (opacity !== 100) t.opacity = opacity;
        if (k.params.some((p) => ['15', '16', '17', '18'].includes(p.id) && p.value === true)) say('info', 'pinning', 'A graphic is pinned to another one and will not follow it when its size changes.', where);
        const label = k.label.replace(/[\r\n]+/g, ' ').trim();
        if (kind === 'ADBE Text') {
          const source = k.params.find((p) => p.name === 'Source Text') ?? k.params.find((p) => p.kind === 'data'), r = readText(source?.data ?? source?.keys[0]?.data);
          if (!r) { say('missing', 'text-unreadable', 'A text layer could not be read.', where); continue; }
          const { style } = r;
          if (r.background) style.background = background(r.background);
          let doc = style;
          if (source.keys.length > 1) { const at = clock(c), list = source.keys.map((q) => ({ t: round(at(q.ticks), 5), v: readText(q.data)?.style, hold: true })).filter((q) => q.v); if (list.length) doc = { k: list }; }
          out.push({ name: label || style.text.split('\n')[0].slice(0, 60) || 'Text', type: 'text', transform: t, text: { doc }, ...(r.shadow ? { styles: [shadowStyle(r.shadow)] } : {}) });
        } else {
          const path = k.params.find((p) => p.name === 'Path') ?? k.params.find((p) => p.kind === 'data' && readPaths(p.data)?.length), paths = readPaths(path?.data) ?? [];
          let look = null;
          for (const p of k.params) if (p.kind === 'data' && p !== path && (look = readAppearance(p.data))) break;
          if (!paths.length) { say('missing', 'shape-unreadable', 'A drawn shape could not be read.', where); continue; }
          if (!look?.exact) say('approx', 'shape-look', 'The colour of a drawn shape may differ.', where);
          const big = paths.every((p) => p.v.every(([x, y]) => Math.abs(x) <= 4 && Math.abs(y) <= 4)), f = big ? size : [1, 1], px2 = (l) => l.map(([x, y]) => [round(x * f[0], 3), round(y * f[1], 3)]);
          const items = paths.map((p, n) => ({ type: 'path', name: `Path ${n + 1}`, path: { v: px2(p.v), i: px2(p.i), o: px2(p.o), closed: p.closed } }));
          if (look?.stroke && look.strokeWidth > 0) items.push({ type: 'stroke', name: 'Stroke', color: look.stroke, opacity: 100, width: round(look.strokeWidth), cap: 'butt', join: 'miter' });
          if (look?.fill !== null) items.push({ type: 'fill', name: 'Fill', color: look?.fill ?? '#ffffff', opacity: 100, rule: 'nonzero' });
          out.push({ name: label || 'Shape', type: 'shape', transform: t, shapes: [{ type: 'group', name: label || 'Shape', items }] });
        }
      }
      return out;
    }
    const background = (b) => { say('approx', 'text-background', 'The box behind a text is drawn to fit the words.', where); return { color: b.color, opacity: round(b.opacity), pad: round(b.pad), radius: round(b.radius) }; };

    function titleComp(m) {
      if (m.titleComp) return m.titleComp;
      const t = titles.get(m);
      if (!t) return null;
      const list = t.items.map((o, n) => {
        const box = [round(o.w), round(o.h)], centre = [round(o.x + o.w / 2), round(o.y + o.h / 2)], l = { id: n + 1, name: o.name || (o.kind === 'text' ? o.text.split('\n')[0].slice(0, 60) : `Shape ${n + 1}`), type: o.kind === 'text' ? 'text' : 'shape', in: 0, out: 86400, start: 0, transform: { position: centre, ...(o.rotate ? { rotation: round(o.rotate) } : {}) } };
        if (o.kind === 'text') {
          const align = { left: 'left', right: 'right', center: 'center', centre: 'center' }[o.align] ?? 'left';
          l.transform = { position: [align === 'center' ? centre[0] : round(align === 'right' ? o.x + o.w : o.x), round(o.y + o.size * 0.8)], ...(o.rotate ? { rotation: round(o.rotate) } : {}) };
          l.text = { doc: readText(titleText(o, align)).style };
          say('approx', 'title-text', 'Text made with the legacy titler may sit slightly differently.', where);
        } else {
          if (o.kind === 'other') say('approx', 'title-shape', 'A shape in a legacy title is drawn as a rectangle.', where);
          const items = [{ type: 'rect', name: 'Rectangle Path', size: box, position: [0, 0], roundness: o.kind === 'pill' ? round(Math.min(...box) / 2) : 0 }];
          if (o.stroke) items.push({ type: 'stroke', name: 'Stroke', color: o.stroke.color, opacity: round(o.stroke.opacity * 100), width: round(o.stroke.width), cap: 'butt', join: 'miter' });
          if (o.fill) items.push({ type: 'fill', name: 'Fill', color: o.fill.color, opacity: round(o.fill.opacity * 100), rule: 'nonzero' });
          l.shapes = [{ type: 'group', name: l.name, items }];
        }
        if (o.shadow) l.styles = [shadowStyle({ color: o.shadow.color, opacity: o.shadow.opacity * 100, angle: 90 - o.shadow.angle, distance: o.shadow.distance, spread: 0, blur: o.shadow.blur })];
        return l;
      }).reverse();
      const id = newComp(m.title || 'Title', t.size, fps, 86400, list, { wrapper: true });
      return (m.titleComp = id);
    }

    function layerOf(c, track) {
      const parts = graphics(c), layer = base(c), m = c.media;
      if (parts.length === 1 && !/^(graphic|text|clip|shape)?( \d+)?$/i.test(c.name.trim())) parts[0].name = layer.name;
      let media = size;
      if (parts.length) {
        const plain = still(motionOf(c, size, 1)) && !c.masks.length && c.components.every((k) => k.off || (isFixed(k) && EFFECT(k) !== 'ADBE Legacy Key Track Matte' && !k.subs.length));
        if (parts.length === 1 && plain) {
          const own = parts[0].transform.opacity;
          Object.assign(layer, parts[0]); layer.source = c.name;
          layer.transform = { ...parts[0].transform };
          if (own !== undefined) layer.transform.opacity = own;
        } else {
          const from = sec(c.start), inner = parts.map((p, n) => ({ id: n + 1, in: 0, out: sec(c.end - c.start), start: 0, ...shift(p, -from) })).reverse();
          layer.type = 'comp'; layer.size = size;
          layer.comp = newComp(parts.length === 1 ? parts[0].name : c.name, size, fps, sec(c.end - c.start), inner, { wrapper: true });
          layer.limit = sec(c.end - c.start);
          layer.transform = motionOf(c, size, 1);
          if (parts.length === 1) layer.name = parts[0].name;
        }
      } else if (c.adjustment) { layer.type = 'adjustment'; layer.size = size; layer.transform = motionOf(c, size, 1); }
      else if (c.sequence) {
        const n = seqs.get(c.sequence);
        if (n) { media = frame(n); layer.type = 'comp'; layer.comp = ids.get(c.sequence); layer.size = media; timing(layer, c, lengthOf(n)); } else { say('missing', 'sequence', 'A nested sequence is missing from the file.', { ...where, layer: layer.id }); layer.type = 'null'; }
        layer.transform = motionOf(c, media, n && s.par ? n.par / s.par : 1);
        if (hasAudio(c.sequence)) layer.audio = false;
      } else if (m && isTitle(m.data) >= 0 && titles.get(m)) {
        media = titles.get(m).size; layer.type = 'comp'; layer.comp = titleComp(m); layer.limit = 86400; layer.size = media; layer.transform = motionOf(c, media, 1);
      } else if (m && GENERATED[m.code]) {
        media = m.size ?? size; layer.type = 'solid'; layer.size = media;
        const d = m.data;
        layer.color = m.code === 'TRNV' ? '#00000000' : m.code === 'COLR' && d?.length >= 3 ? `#${[d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('')}` : '#000000';
        layer.transform = motionOf(c, media, 1);
      } else if (m) {
        media = m.size ?? size; layer.type = 'footage'; layer.asset = assetOf(m); layer.size = media;
        const kind = assets[layer.asset].kind;
        if (kind === 'other') say('missing', 'generated', 'A clip made by a Premiere generator or an After Effects template inside the project is shown as a placeholder.', { ...where, layer: layer.id });
        if (kind !== 'image' && kind !== 'psd' && kind !== 'ai') timing(layer, c, m.ticks || c.length);
        layer.transform = motionOf(c, media, m.par / (s.par || 1));
        if (m.hasAudio) layer.audio = false;
      } else { say('missing', 'source', 'A clip has lost its source.', { ...where, layer: layer.id }); layer.transform = motionOf(c, size, 1); }
      if (layer.blend === undefined) dress(layer, c, media);
      effectsOf(layer, c, media);
      if (c.off || track.muted) layer.enabled = false;
      if (c.markers.length && c.master?.multicam) say('info', 'multicam', 'A multi-camera clip shows its top angle.', { ...where, layer: layer.id });
      layer.origin = [c.start, c.end];
      return layer;
    }

    s.video.forEach((track, n) => {
      numbers.set(n + 1, n);
      for (const c of track.clips) { if (++total > MAX_LAYERS) break; const layer = layerOf(c, track); layer.clip = c; tracks[n].push(layer); }
    });
    s.video.forEach((track, n) => transitions(track, tracks[n]));

    // Transitions become opacity keys, wipes, moves or a coloured flash.
    function transitions(track, list) {
      for (const t of track.transitions.slice(0, 20000)) {
        const cut = t.start + t.cut, a = sec(t.start), b = sec(t.end), slack = TICKS / 10;
        if (!(b > a)) continue;
        const near = (edge) => list.filter((l) => l.clip && Math.abs(l.clip[edge] - cut) <= slack).sort((x, y) => Math.abs(x.clip[edge] - cut) - Math.abs(y.clip[edge] - cut))[0];
        const incoming = t.into ? near('start') : null, outgoing = t.from ? near('end') : null;
        if (!incoming && !outgoing) continue;
        if (incoming && incoming.in > a) { incoming.in = a; incoming.early = true; }
        if (outgoing && outgoing.out < b) { outgoing.out = b; outgoing.late = true; }
        const name = `${t.match} ${t.name}`, easing = t.effect ? [find(t.effect, 16)?.value ?? 0, find(t.effect, 17)?.value ?? 0] : [0, 0];
        const ramp = (from, to, i = a, o = b) => ({ k: easing[0] || easing[1] ? [{ t: i, v: from, i: [16.6667, 0], o: [Math.max(1, easing[0]), 0] }, { t: o, v: to, i: [Math.max(1, easing[1]), 0], o: [16.6667, 0] }] : [{ t: i, v: from, linear: true }, { t: o, v: to, linear: true }] });
        const fade = (l, p) => { l.transform.opacity = multiply(l.transform.opacity, p); };
        const dissolve = () => {
          const hidden = incoming && outgoing && covers(incoming, size);
          if (!hidden && incoming && outgoing && mix(list, incoming, outgoing, t, a, b, ramp)) return;
          if (incoming) fade(incoming, ramp(0, 100));
          if (outgoing && !hidden) fade(outgoing, ramp(100, 0));
        };
        const way = travel(t);
        if (/dip/i.test(name)) {
          const color = /white/i.test(name) ? '#ffffff' : dipColor(t), mid = round((a + b) / 2, 5);
          const cover = { ...base({ start: t.start, end: t.end, name: t.name || 'Dip' }), type: 'solid', size, color, transform: { anchor: [size[0] / 2, size[1] / 2], position: [size[0] / 2, size[1] / 2], opacity: incoming && outgoing ? { k: [{ t: a, v: 0, linear: true }, { t: mid, v: 100, linear: true }, { t: b, v: 0, linear: true }] } : incoming ? ramp(100, 0) : ramp(0, 100) } };
          if (incoming && outgoing) { incoming.in = mid; outgoing.out = mid; }
          (track.covers ??= []).push(cover);
        } else if (/push|slide|whip/i.test(name) && !/band|center|multi|slash/i.test(name)) {
          const [x, y] = [Math.sin((way * Math.PI) / 180), -Math.cos((way * Math.PI) / 180)].map((v) => round(v)), far = [size[0] * x, size[1] * y];
          const move = (l, from, to) => { const k = [{ t: a, v: from.map((v) => round(v)), linear: true }, { t: b, v: to.map((v) => round(v)), linear: true }]; const old = l.mover; if (old) { old.transform.position.k = [...old.transform.position.k, ...k].sort((p, q) => p.t - q.t); return; } l.mover = { ...base({ start: 0, end: 0, name: t.name || 'Push' }), in: 0, out: duration, start: 0, transform: { position: { k } } }; l.parent = l.mover.id; };
          if (incoming) move(incoming, far.map((v) => -v), [0, 0]);
          if (outgoing && !/slide/i.test(name)) move(outgoing, [0, 0], far);
        } else if (/clock|radial/i.test(name)) {
          const turn = (l, prop, dir) => { framed(l).effects = [...(l.effects ?? []), make('ADBE Radial Wipe', t.name, { 1: ['Transition Completion', 'number', prop], 2: ['Start Angle', 'angle', 0], 3: ['Wipe Center', 'point', [size[0] / 2, size[1] / 2]], 4: ['Wipe', 'choice', dir], 5: ['Feather', 'number', 0] })]; };
          if (incoming) turn(incoming, ramp(100, 0), t.reverse ? 1 : 2);
          if (outgoing) turn(outgoing, ramp(0, 100), t.reverse ? 2 : 1);
        } else if (/wipe/i.test(name)) {
          const wipe = (l, prop, angle) => { framed(l).effects = [...(l.effects ?? []), make('ADBE Linear Wipe', t.name, { 1: ['Transition Completion', 'number', prop], 2: ['Wipe Angle', 'angle', round(angle > 180 ? angle - 360 : angle)], 3: ['Feather', 'number', 0] })]; };
          if (incoming) wipe(incoming, ramp(100, 0), (way + 180) % 360);
          if (outgoing) wipe(outgoing, ramp(0, 100), way);
          if (!/^(ADBE )?(Linear )?Wipe/i.test(t.match)) say('approx', 'transition', `The transition “${t.name}” is shown as a simple wipe.`, where);
        } else {
          dissolve();
          if (!/dissolve|fade/i.test(name) || /additive|film/i.test(name) && incoming && outgoing) say('approx', 'transition', `The transition “${t.name || 'Unnamed'}” is shown as a dissolve.`, where);
        }
      }
    }
    // A transition may need more than the clip holds. Its first or last frame then stands still.
    function hold(l) {
      if (l.limit && l.remap === undefined && (l.early || l.late)) {
        const rate = 100 / (l.stretch ?? 100), at = (t) => (t - l.start) * rate, last = Math.max(0, l.limit - 1 / fps), when = (v) => l.start + v / rate;
        const [lo, hi] = rate > 0 ? [0, last] : [last, 0], from = l.early && (at(l.in) - lo) * rate < 0 ? when(lo) : l.in, to = l.late && (at(l.out) - hi) * rate > 0 ? when(hi) : l.out;
        if ((from !== l.in || to !== l.out) && to > from) { l.remap = { k: [from, to].map((t) => ({ t: round(t, 5), v: round(at(t), 5), linear: true })) }; delete l.stretch; }
      }
      delete l.limit; delete l.early; delete l.late;
      return l;
    }
    // Two see-through layers only dissolve evenly when their light is added up, so that stretch gets a frame of its own.
    function mix(list, incoming, outgoing, t, a, b, ramp) {
      const pair = [incoming, outgoing], track = tracks.indexOf(list) + 1;
      if (pair.some((l) => l.type === 'text' || l.type === 'shape' || l.type === 'adjustment' || l.type === 'null' || l.parent || l.effects?.some((e) => Object.values(e.params).some((p) => p.type === 'layer')))) return false;
      if (incoming.blend !== outgoing.blend || incoming.enabled !== outgoing.enabled || mattes.some((m) => pair.includes(m.layer) || m.track === track)) return false;
      if (outgoing.in > a - 1e-3 || incoming.out < b + 1e-3) return false;
      const inner = pair.map(({ clip, origin, mover, framed: _, blend, enabled, ...l }, n) => shift({ ...hold({ ...l, in: a, out: b }), id: n + 1, in: 0, out: round(b - a, 5), start: round((l.start ?? a) - a, 5), ...(n ? {} : { blend: 'lighter' }), transform: { ...l.transform, opacity: multiply(l.transform.opacity, n ? ramp(100, 0) : ramp(0, 100)) } }, -a));
      const layer = { ...base({ start: 0, end: 0, name: t.name || 'Dissolve' }), type: 'comp', in: a, out: b, start: a, size, comp: newComp(t.name || 'Dissolve', size, fps, b - a, inner, { wrapper: true }), transform: { anchor: [size[0] / 2, size[1] / 2], position: [size[0] / 2, size[1] / 2] } };
      if (incoming.blend) layer.blend = incoming.blend;
      if (incoming.enabled === false) layer.enabled = false;
      outgoing.out = a; incoming.in = b; delete outgoing.late; delete incoming.early;
      list.splice(list.indexOf(outgoing) + 1, 0, layer);
      return true;
    }
    // A wipe acts on the whole frame, so a moved or resized clip goes into a frame of its own first.
    function framed(l) {
      if (l.framed || (still(l.transform) && (l.type !== 'text' && l.type !== 'shape'))) { l.framed = true; return l; }
      hold(l);
      const { id: number, name, in: from, out, blend, clip, parent, mover, origin, enabled, ...rest } = l, opacity = rest.transform.opacity;
      const inner = { id: 1, name, in: 0, out: round(out - from, 5), ...shift({ ...rest, transform: { ...rest.transform, opacity: undefined } }, -from), start: round((rest.start ?? from) - from, 5) };
      delete inner.transform.opacity;
      const comp = newComp(name, size, fps, out - from, [inner], { wrapper: true });
      for (const k of Object.keys(rest)) delete l[k];
      Object.assign(l, { type: 'comp', comp, size, start: from, limit: out - from, transform: { anchor: [size[0] / 2, size[1] / 2], position: [size[0] / 2, size[1] / 2], ...(opacity !== undefined ? { opacity } : {}) }, framed: true });
      for (const m of mattes) if (m.layer === l && m.effect) m.effect = null;
      return l;
    }

    // Mattes name a track; a layer needs one layer, so a clip is cut wherever its matte changes.
    const layersOn = (n) => tracks[n - 1] ?? [];
    for (const m of mattes) {
      const l = m.layer, list = layersOn(m.track).filter((x) => x !== l && x.out > l.in + 1e-4 && x.in < l.out - 1e-4), home = tracks.find((t) => t.includes(l));
      if (!home) continue;
      if (m.hide) for (const x of list) { x.enabled = false; x.isMatte = true; }
      if (l.matte && m.effect) continue;
      const inverted = m.type.endsWith('Inverted');
      if (!list.length) { if (!inverted && m.hide) { l.enabled = false; say('info', 'matte-empty', 'A clip is hidden because its matte track is empty.', { ...where, layer: l.id }); } continue; }
      if (m.effect && list.length > 1) continue;
      const pieces = [], ordered = [...list].sort((x, y) => x.in - y.in);
      let at = l.in;
      for (const x of ordered) {
        const from = Math.max(at, x.in), to = Math.min(l.out, x.out);
        if (to - from < 1e-4) continue;
        if (inverted && from - at > 1e-4) pieces.push([at, from, null]);
        pieces.push([from, to, x]); at = to;
      }
      if (inverted && l.out - at > 1e-4) pieces.push([at, l.out, null]);
      const copies = pieces.map(([from, to, x], n) => { const p = n ? { ...l, id: ++next } : l; return [p, from, to, x]; });
      for (const [p, from, to, x] of copies) { p.in = from; p.out = to; if (x) p.matte = { layer: x.id, type: m.type }; }
      home.splice(home.indexOf(l) + 1, 0, ...copies.slice(1).map((c) => c[0]));
      if (m.effect) for (const [p] of copies) p.effects = p.effects.filter((e) => e !== m.effect);
    }
    // Other effects that name a track get the layer that plays there.
    for (const t of tracks) for (const l of t) for (const e of l.effects ?? []) for (const p of Object.values(e.params)) {
      const pick = (v) => { if (typeof v !== 'object' || v === null) return v; const hit = layersOn(v.track).filter((x) => x !== l && x.out > l.in && x.in < l.out).sort((x, y) => (Math.min(y.out, l.out) - Math.max(y.in, l.in)) - (Math.min(x.out, l.out) - Math.max(x.in, l.in)))[0]; return hit?.id ?? 0; };
      if (p.type === 'layer') p.value = isKeyed(p.value) ? { k: p.value.k.map((k) => ({ ...k, v: pick(k.v) })) } : pick(p.value);
    }

    for (const t of s.captions) for (const c of t.captions) {
      const read = c.blocks.map(readText).filter(Boolean);
      if (!read.length) continue;
      const { style, shadow, background: box } = read[0], k = size[1] / 1080, layer = { ...base(c, read[0].style.text.split('\n')[0].slice(0, 60)), type: 'text', caption: true };
      style.text = read.map((r) => r.style.text).join('\n');
      for (const e of [style, ...(style.runs ?? [])]) for (const f of ['size', 'leading', 'strokeWidth', 'baselineShift']) if (typeof e[f] === 'number') e[f] = round(e[f] * k);
      if (box) style.background = background({ ...box, pad: box.pad * k, radius: box.radius * k });
      layer.transform = { position: [style.justify === 'left' ? round(size[0] * 0.1) : style.justify === 'right' ? round(size[0] * 0.9) : size[0] / 2, round(size[1] * 0.9)] };
      layer.text = { doc: style };
      if (shadow) layer.styles = [shadowStyle({ ...shadow, distance: shadow.distance * k, blur: shadow.blur * k })];
      if (t.muted || c.off) layer.enabled = false;
      say('approx', 'captions', 'Captions are placed at the bottom of the picture.', where);
      layers.push(layer);
    }
    for (let n = tracks.length - 1; n >= 0; n--) { layers.push(...(s.video[n].covers ?? [])); for (const l of tracks[n].reverse()) { layers.push(l); if (l.mover) layers.push(l.mover); } }

    s.audio.forEach((track) => {
      const list = [];
      for (const c of track.clips) {
        if (++total > MAX_LAYERS || (c.sequence ? !hasAudio(c.sequence) : !c.media)) continue;
        const layer = { ...base(c), type: 'audio', clip: c };
        if (c.sequence) { layer.comp = ids.get(c.sequence); timing(layer, c, lengthOf(seqs.get(c.sequence))); } else { layer.asset = assetOf(c.media); timing(layer, c, c.media.ticks || c.length); }
        const level = loudness(c);
        if (level !== 0) layer.audioLevels = pairOf(level);
        if (c.off || track.muted) layer.enabled = false;
        list.push(layer);
      }
      for (const t of track.transitions) {
        const cut = t.start + t.cut, a = sec(t.start), b = sec(t.end), near = (edge) => list.filter((l) => Math.abs(l.clip[edge] - cut) <= TICKS / 10)[0];
        const power = /power/i.test(`${t.match} ${t.name}`), curve = (up) => ({ k: Array.from({ length: 9 }, (_, n) => { const x = up ? n / 8 : 1 - n / 8; return { t: round(a + ((b - a) * n) / 8, 5), v: round(Math.max(-96, 20 * Math.log10(Math.max(1e-5, power ? Math.sin((x * Math.PI) / 2) : x)))), linear: true }; }) });
        const incoming = t.into && near('start'), outgoing = t.from && near('end');
        for (const [l, up] of [[incoming, true], [outgoing, false]]) if (l && b > a) { if (up) l.in = Math.min(l.in, a); else l.out = Math.max(l.out, b); l.audioLevels = pairOf(add(single(l.audioLevels), curve(up))); }
      }
      layers.push(...list);
    });

    for (const l of layers) { if (l.type !== 'audio') hold(l); delete l.limit; delete l.clip; delete l.origin; delete l.mover; delete l.framed; if (l.effects && !l.effects.length) delete l.effects; }
    const marks = s.markers.map((m) => ({ t: sec(m.ticks), label: m.name || m.note, ...(m.note && m.name ? { note: m.note } : {}), ...(m.length ? { duration: sec(m.length) } : {}) }));
    const [i, o] = s.marked ?? [NaN, NaN], from = i >= 0 ? sec(i) : 0, to = o > 0 ? Math.min(sec(o), duration) : duration;
    comps[id] = { id, name: s.name || 'Sequence', width: size[0], height: size[1], fps, duration, background: '#000000', ...(to > from && (from > 0 || to < duration - 1e-3) ? { workArea: [from, to] } : {}), ...(s.par !== 1 ? { par: round(s.par) } : {}), ...(marks.length ? { markers: marks } : {}), layers };
  }

  model.sequences.forEach((s, n) => { buildSequence(s); onStep?.({ id: 'layers', state: 'run', done: n + 1, of: model.sequences.length }); });

  settle(comps);
  breakLoops(comps, say);
  const main = chooseMain(model, ids, comps, seqs);
  if (model.broken) say('info', 'links', 'Some parts of the project point to things that are no longer in the file.');
  return { version: 2, app: 'Premiere Pro', ...(model.version ? { appVersion: model.version } : {}), main, comps, assets, issues: [...issues.values()] };
}

const shadowStyle = (s) => ({ type: 'dropShadow', name: 'Drop Shadow', params: { mode: 'normal', color: s.color, opacity: round(s.opacity), useGlobalAngle: 0, localLightingAngle: round(s.angle), distance: round(s.distance), chokeMatte: round(s.spread ?? 0), blur: round(s.blur), noise: 0, layerConceals: 1 } });
const titleText = (o, align) => { const lane = (v) => ({ mParamValues: [[0, v]] }), color = (c) => (c ? parseInt(c.color.slice(1), 16) : 0); const s = JSON.stringify({ mTextParam: { mAlignment: { left: 0, right: 1, center: 2 }[align], mLeading: o.leading, mStyleSheet: { mText: o.text, mFontName: lane(o.font || 'Arial'), mFontSize: lane(o.size), mFillColor: lane(color(o.fill)), mFillVisible: lane(!!o.fill || !o.stroke), mStrokeColor: lane(color(o.stroke)), mStrokeVisible: lane(!!o.stroke), mStrokeWidth: lane(o.stroke?.width ?? 0), mTracking: lane(o.tracking) } } }); const b = new Uint8Array(8 + s.length * 2), d = new DataView(b.buffer); for (let n = 0; n < s.length; n++) d.setUint16(8 + n * 2, s.charCodeAt(n), true); return b; };

// Which way a wipe, push or slide travels: 90 is left to right, 180 is top to bottom.
const EDGES = { 1: 180, 2: 270, 4: 0, 8: 90, 16: 225, 32: 315, 64: 45, 128: 135 };
function travel(t) { const bit = [8, 2, 1, 4, 128, 16, 64, 32].find((b) => t.direction & b), a = EDGES[bit] ?? 90; return t.reverse ? (a + 180) % 360 : a; }
function dipColor(t) { const c = t.effect?.params.find((p) => p.kind === 'color' && p.value)?.value; return c ? `#${[c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, '0')).join('')}` : '#000000'; }

// Levels are stored as a share of +15 dB. Scenes use decibels.
const decibels = (v) => round(Math.max(-96, 20 * Math.log10(Math.max(1e-6, v)) + 15), 3);
function loudness(c) {
  let level = c.gain > 0 && c.gain !== 1 ? round(20 * Math.log10(c.gain), 3) : 0;
  for (const k of c.components) {
    if (k.off || !/volume/i.test(k.match) || /channel/i.test(k.match)) continue;
    const mute = k.params.find((p) => p.name === 'Mute'), p = k.params.find((q) => q.name === 'Level');
    if (mute?.value === true || mute?.value === 1) return -96;
    if (!p) continue;
    if (p.keys.length > 1) {
      const at = clock(c), keys = [];
      p.keys.forEach((q, n) => { const t = at(q.ticks), next = p.keys[n + 1], hold = q.in === 4 || q.out === 4; keys.push({ t: round(t, 5), v: decibels(q.v), ...(hold ? { hold: true } : { linear: true }) }); if (next && !hold && next.v !== q.v) for (let i = 1; i < 6; i++) keys.push({ t: round(t + ((at(next.ticks) - t) * i) / 6, 5), v: decibels(q.v + ((next.v - q.v) * i) / 6), linear: true }); });
      level = add(level, { k: keys });
    } else { const v = p.keys[0]?.v ?? p.value; if (typeof v === 'number' && Math.abs(decibels(v)) > 0.01) level = add(level, decibels(v)); }
  }
  return level;
}
const pairOf = (p) => (isKeyed(p) ? { k: p.k.map((k) => ({ ...k, v: [k.v, k.v] })) } : [p, p]);
const single = (p) => (p === undefined ? 0 : isKeyed(p) ? { k: p.k.map((k) => ({ ...k, v: k.v[0] })) } : p[0]);

// Leaves out layers that last no time, with every link to them.
function settle(comps) {
  for (const c of Object.values(comps)) {
    c.layers = c.layers.filter((l) => l.out - l.in > 1e-5 && Math.abs(l.start) < 1e9);
    const ids = new Set(c.layers.map((l) => l.id));
    for (const l of c.layers) { if (l.matte && !ids.has(l.matte.layer)) delete l.matte; if (l.parent && !ids.has(l.parent)) delete l.parent; }
  }
}

// A composition that contains itself would never finish drawing.
function breakLoops(comps, say) {
  const state = new Map();
  for (const root of Object.keys(comps)) {
    if (state.has(root)) continue;
    const stack = [[root, 0]];
    state.set(root, 1);
    while (stack.length) {
      const top = stack[stack.length - 1], layers = comps[top[0]].layers;
      if (top[1] >= layers.length) { state.set(top[0], 2); stack.pop(); continue; }
      const l = layers[top[1]++];
      if (!l.comp) continue;
      if (!comps[l.comp] || state.get(l.comp) === 1 || stack.length > 60) { delete l.comp; l.type = l.type === 'audio' ? 'audio' : 'null'; l.enabled = false; say('unsupported', 'loop', 'A sequence contains itself, so that clip is left out.', { comp: top[0], layer: l.id }); } else if (!state.has(l.comp)) { state.set(l.comp, 1); stack.push([l.comp, 0]); }
    }
  }
}

function chooseMain(model, ids, comps, seqs) {
  const used = new Set(model.sequences.flatMap((s) => s.video.flatMap((t) => t.clips.map((c) => c.sequence)).filter(Boolean)));
  const weight = (s) => s.video.reduce((n, t) => n + (t.muted ? 0 : t.clips.length), 0), pool = model.sequences.filter((s) => weight(s));
  const active = seqs.get(model.active);
  if (active && weight(active) && !used.has(active.uid)) return ids.get(active.uid);
  const best = (list) => [...list].sort((a, b) => comps[ids.get(b.uid)].duration - comps[ids.get(a.uid)].duration)[0], s = best(pool.filter((x) => !used.has(x.uid))) ?? best(pool) ?? model.sequences[0];
  return s ? ids.get(s.uid) : null;
}
