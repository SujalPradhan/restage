// Works out what can be seen in a composition, where and when, without drawing it.
export const isProp = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && (Array.isArray(v.k) || typeof v.expr === 'string');
export const keysOf = (p) => (isProp(p) && Array.isArray(p.k) && p.k.length ? p.k : null);
const mix = (a, b, x) => (typeof a === 'number' && typeof b === 'number' ? a + (b - a) * x : Array.isArray(a) && Array.isArray(b) ? a.map((v, i) => mix(v, b[i] ?? v, x)) : x < 1 ? a : b);
// The value of a property at a time. Easing is ignored: it moves a value sooner or later, not elsewhere.
export function at(p, t) {
  if (!isProp(p)) return p;
  const k = keysOf(p); if (!k) return p.v;
  if (t <= k[0].t) return k[0].v;
  if (t >= k[k.length - 1].t) return k[k.length - 1].v;
  let lo = 0, hi = k.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (k[m].t <= t) lo = m; else hi = m; }
  return k[lo].hold ? k[lo].v : mix(k[lo].v, k[hi].v, (t - k[lo].t) / (k[hi].t - k[lo].t || 1));
}
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const pair = (v, d) => (Array.isArray(v) ? [num(v[0], d[0]), num(v[1], d[1])] : d);
const point = (p, t, d) => (p && !Array.isArray(p) && !isProp(p) && typeof p === 'object' ? [num(at(p.x, t), d[0]), num(at(p.y, t), d[1])] : pair(at(p, t), d));

export const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const ID = [1, 0, 0, 1, 0, 0];
function local(tr, t) {
  if (!tr) return ID;
  const a = point(tr.anchor, t, [0, 0]), p = point(tr.position, t, [0, 0]), s = pair(at(tr.scale, t), [100, 100]);
  const r = (num(at(tr.rotation, t), 0) + num(at(tr.rotationZ, t), 0)) * Math.PI / 180, c = Math.cos(r), n = Math.sin(r), x = s[0] / 100, y = s[1] / 100;
  return mul([c * x, n * x, -n * y, c * y, p[0], p[1]], [1, 0, 0, 1, -a[0], -a[1]]);
}
export function layerMatrix(layer, byId, t) {
  let m = local(layer.transform, t);
  for (let p = byId.get(layer.parent), n = 0; p && n < 40; p = byId.get(p.parent), n++) m = mul(local(p.transform, t), m);
  return m;
}
export function parentsOf(layer, byId) { const out = []; for (let p = byId.get(layer.parent); p && out.length < 40; p = byId.get(p.parent)) out.push(p); return out; }
export function boxOf(b, m) {
  const xs = [], ys = [];
  for (const [x, y] of [[b[0], b[1]], [b[0] + b[2], b[1]], [b[0], b[1] + b[3]], [b[0] + b[2], b[1] + b[3]]]) { xs.push(m[0] * x + m[2] * y + m[4]); ys.push(m[1] * x + m[3] * y + m[5]); }
  const x = Math.min(...xs), y = Math.min(...ys); return [x, y, Math.max(...xs) - x, Math.max(...ys) - y];
}
export const meet = (a, b) => { const x = Math.max(a[0], b[0]), y = Math.max(a[1], b[1]); return [x, y, Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - x), Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - y)]; };
export const areaOf = (b) => b[2] * b[3];
const around = (a, b) => { if (!a) return b; if (!b) return a; const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]); return [x, y, Math.max(a[0] + a[2], b[0] + b[2]) - x, Math.max(a[1] + a[3], b[1] + b[3]) - y]; };

export function textBox(s) {
  if (!s) return [0, 0, 0, 0];
  const lines = String(s.text ?? '').split('\n'), size = s.size || 40, lead = s.leading || size * 1.2;
  const w = Math.max(...lines.map((l) => [...l].length)) * size * (0.54 + (s.tracking || 0) / 1000) * ((s.scaleX || 100) / 100), left = /right/i.test(s.justify) ? -w : /center/i.test(s.justify) ? -w / 2 : 0;
  if (s.box?.length !== 4) return [left, -size * 0.8, w, size + lead * (lines.length - 1)];
  // Boxed text wraps: only the part the words take up counts.
  const [x, y, bw, bh] = s.box, wide = Math.min(w, bw), rows = lines.reduce((n, l) => n + Math.max(1, Math.ceil(([...l].length * size * 0.54) / Math.max(1, bw))), 0);
  return [/right/i.test(s.justify) ? x + bw - wide : /center/i.test(s.justify) ? x + (bw - wide) / 2 : x, y, wide, Math.min(bh || Infinity, size + lead * (rows - 1))];
}
function pathBox(p) {
  if (!p?.v?.length) return null;
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const [x, y] of p.v) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); }
  return [a, b, c - a, d - b];
}
// How much of its box a drawing fills: all of it for plain upright rectangles, the inner part for round and free forms.
export function solidity(items, t, depth = 0) {
  let boxy = 0, other = 0, free = 0;
  for (const s of depth > 24 ? [] : items ?? []) {
    if (!s || s.enabled === false) continue;
    if (s.type === 'group') { const k = solidity(s.items, t, depth + 1), turned = Math.abs(num(at(s.transform?.rotation, t), 0) % 90) > 0.5; if (k === null) continue; if (k === 1 && !turned) boxy++; else if (k > 0) other++; else free++; }
    else if (s.type === 'rect') num(at(s.roundness ?? s.radius, t), 0) > 1 ? other++ : boxy++;
    else if (s.type === 'ellipse') other++;
    else if (s.type === 'path') { const p = at(s.path, t), b = pathBox(p), corner = ([x, y]) => (Math.abs(x - b[0]) < 1 || Math.abs(x - b[0] - b[2]) < 1) && (Math.abs(y - b[1]) < 1 || Math.abs(y - b[1] - b[3]) < 1), flat = (l) => !l || l.every(([x, y]) => Math.abs(x) + Math.abs(y) < 1); if (b && p.v.length === 4 && p.v.every(corner) && flat(p.i) && flat(p.o)) boxy++; else free++; }
    else if (/^(?:star|trim|merge|repeater|pucker|twist|wiggle|zigzag|offset)$/.test(s.type)) free++;
  }
  return free ? 0 : other ? 0.7 : boxy ? 1 : null;
}
// Bounds of shapes at a time, and every fill or stroke in them with the box it paints.
export function shapeInfo(items, t, m = ID, path = ['shapes'], out = [], depth = 0) {
  let box = null; const paints = [];
  if (depth > 24) return null;
  (items ?? []).forEach((s, i) => {
    if (!s || s.enabled === false) return;
    const here = [...path, i];
    if (s.type === 'group') box = around(box, shapeInfo(s.items, t, mul(m, local(s.transform, t)), [...here, 'items'], out, depth + 1));
    else if (s.type === 'rect' || s.type === 'ellipse' || s.type === 'star') {
      const size = s.type === 'star' ? [2, 2].map((k) => k * num(at(s.outerRadius ?? s.radius, t), 50)) : pair(at(s.size, t), [100, 100]), p = pair(at(s.position, t), [0, 0]);
      box = around(box, boxOf([p[0] - size[0] / 2, p[1] - size[1] / 2, size[0], size[1]], m));
    } else if (s.type === 'path') { const b = pathBox(at(s.path, t)); if (b) box = around(box, boxOf(b, m)); } else if (/fill|stroke/i.test(s.type)) paints.push([s, here]);
  });
  for (const [s, here] of paints) {
    const alpha = num(at(s.opacity, t), 100) / 100, wide = /stroke/i.test(s.type) ? num(at(s.width, t), 1) : 0;
    if (alpha > 0.02 && box && (!/stroke/i.test(s.type) || wide > 0)) out.push({ item: s, path: here, box, area: (wide ? 2 * (box[2] + box[3]) * wide : areaOf(box)) * alpha });
  }
  return box;
}

const EFFECT_HIDES = (l) => (l.effects ?? []).some((e) => e.enabled !== false && e.match === 'ADBE Opacity' && at(Object.values(e.params ?? {})[0]?.value, 0) === 0);
function covered(sel, t) {
  if (!sel || sel.type === 'wiggly' || sel.type === 'expression') return 0;
  if ([sel.amount, sel.start, sel.end, sel.offset].some((p) => isProp(p) && p.expr && !keysOf(p))) return 0;
  const amount = at(sel.amount, t), k = Math.min(...(Array.isArray(amount) ? amount : [num(amount, 100)]).map((v) => Math.abs(num(v, 100)))) / 100;
  if (sel.type === 'amount') return k;
  const n = (p, d) => num(at(p, t), d), scale = sel.units === 'index' ? 0.1 : 1, off = n(sel.offset, 0) * scale;
  const a = Math.max(0, Math.min(100, Math.min(n(sel.start, 0) * scale, n(sel.end, 100) * scale) + off)), b = Math.max(0, Math.min(100, Math.max(n(sel.start, 0) * scale, n(sel.end, 100) * scale) + off));
  return ((b - a) / 100) * k;
}
// How much of a text its animators leave on screen, 0 to 1, and whether they still move it.
function animated(layer, t) {
  let shown = 1, still = true;
  for (const a of layer.text?.animators ?? []) {
    const sels = a.selectors?.length ? a.selectors : [{ type: 'range' }], cover = Math.min(...sels.map((s) => covered(s, t))), p = a.props ?? {};
    if (p.opacity !== undefined) shown *= 1 - cover * (1 - num(at(p.opacity, t), 100) / 100);
    const s = p.scale !== undefined ? Math.abs(pair(at(p.scale, t), [100, 100])[0]) : 100; if (s < 10) shown *= 1 - cover;
    if (cover > 0.02 && ['position', 'rotation', 'scale', 'blur', 'skew'].some((x) => p[x] !== undefined)) still = false;
  }
  return { shown, still };
}

const DRIFT = 2.5;
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const collect = (v, out, depth = 0) => {
  if (!v || typeof v !== 'object' || depth > 14) return out;
  if (isProp(v)) { if (v.k?.length > 1) out.push(v.k); return out; }
  for (const x of Array.isArray(v) ? v : Object.values(v)) if (x && typeof x === 'object') collect(x, out, depth + 1);
  return out;
};
// Stretches of time, in the layer's composition, when one of its properties moves. Slow drifts do not count.
const moves = new WeakMap();
function movesOf(layer) {
  if (moves.has(layer)) return moves.get(layer);
  const out = [];
  for (const part of [layer.transform, layer.text?.animators, layer.masks, layer.shapes, layer.effects, layer.remap]) for (const k of collect(part, [])) {
    if (part === layer.effects && layer.type === 'null') continue;
    for (let i = 1; i < k.length && i < 400; i++) if (!k[i - 1].hold && k[i].t - k[i - 1].t < DRIFT && k[i].t > k[i - 1].t && !same(k[i - 1].v, k[i].v)) out.push([k[i - 1].t, k[i].t]);
  }
  moves.set(layer, out); return out;
}

// A remapped layer as straight pieces: [from, to, source from, source to].
function remapped(l) {
  const k = keysOf(l.remap); if (!k) { const v = num(at(l.remap, 0), 0); return [[l.in, l.out, v, v]]; }
  const out = [], put = (a, b, x, y) => { if (b - a > 1e-6 && out.length < 60) out.push([a, b, num(x, 0), num(y, 0)]); };
  put(Math.min(l.in, k[0].t), k[0].t, k[0].v, k[0].v);
  for (let i = 1; i < k.length; i++) put(k[i - 1].t, k[i].t, k[i - 1].v, k[i - 1].hold ? k[i - 1].v : k[i].v);
  put(k.at(-1).t, Math.max(l.out, k.at(-1).t), k.at(-1).v, k.at(-1).v); return out;
}
export const layerTime = (layer, t) => (layer.remap !== undefined ? num(at(layer.remap, t), 0) : ((t - (layer.start ?? 0)) * 100) / (layer.stretch || 100));
const LEAF = new Set(['text', 'shape', 'solid', 'footage']);

// Returns { leaves: Map(key -> leaf), audio, comps, times, duration, start, frame, ids }.
// A leaf is one drawable layer: { comp, layer, chain, windows, samples, matte, order }. Times are seconds in the finished video.
export function survey(scene, mainId, { budget = 1.2e6 } = {}) {
  const main = scene.comps[mainId], frame = [0, 0, main.width, main.height], ids = {}, leaves = new Map(), audio = new Map(), comps = new Map();
  const [from, to] = main.workArea?.length === 2 && main.workArea[1] > main.workArea[0] ? main.workArea : [0, main.duration], length = Math.max(1 / (main.fps || 25), to - from);
  const known = (id) => (ids[id] ??= new Map(scene.comps[id].layers.map((l) => [l.id, l])));
  const listed = (id) => {
    const c = scene.comps[id], all = c.layers, solo = all.some((l) => l.solo && l.enabled !== false), mattes = new Map();
    for (const l of all) if (l.matte && known(id).has(l.matte.layer) && l.enabled !== false && (!solo || l.solo)) mattes.set(l.matte.layer, l);
    return all.flatMap((l) => {
      const drawn = l.enabled !== false && !l.guide && (!solo || l.solo), user = mattes.get(l.id);
      return drawn || user ? [{ layer: l, matte: !drawn, user, drawn }] : [];
    });
  };
  const cache = {}, layersIn = (id) => (cache[id] ??= listed(id));
  let steps = 0;
  // Source time s shows at o + k * s. A `still` source stays on one moment for the whole window.
  const windows = (id, k, o, a, b, chain, matte, busy, depth, still) => {
    if (depth > 16 || steps > 2e5) return;
    const c = scene.comps[id]; if (!c) return;
    const seen = comps.get(id) ?? comps.set(id, { windows: [], chains: [], depth }).get(id);
    if (seen.windows.length < 200) { seen.windows.push([a, b]); seen.chains.push(chain); }
    for (const e of layersIn(id)) {
      steps++;
      const l = e.layer, span = e.drawn ? [l.in, l.out] : [Math.max(l.in, e.user.in), Math.min(l.out, e.user.out)];
      let x = o + k * span[0], y = o + k * span[1]; if (x > y) [x, y] = [y, x];
      if (still !== undefined) { if (still < span[0] || still >= span[1]) continue; x = a; y = b; }
      x = Math.max(a, x); y = Math.min(b, y); if (y - x < 1e-4) continue;
      const mine = [...busy], near = [l, e.user, e.user ? null : known(id).get(l.matte?.layer)]; for (let p = known(id).get(l.parent), n = 0; p && n < 40; p = known(id).get(p.parent), n++) near.push(p);
      if (still === undefined) for (const n of near) if (n) for (const [p, q] of movesOf(n)) { const u = o + k * p, v = o + k * q; if (Math.max(u, v) > x && Math.min(u, v) < y && mine.length < 4000) mine.push(u < v ? [u, v] : [v, u]); }
      const link = [...chain, { comp: id, layer: l }];
      if (l.type === 'comp' && scene.comps[l.comp]) {
        if (chain.some((h) => h.comp === l.comp) || id === l.comp) continue;
        const stretch = (l.stretch || 100) / 100;
        if (l.audio !== false && e.drawn) seen.audible = true;
        const hush = matte || e.matte;
        if (still !== undefined) windows(l.comp, 0, 0, x, y, link, hush, mine, depth + 1, layerTime(l, still));
        else if (l.remap !== undefined) for (const [t0, t1, s0, s1] of remapped(l)) {
          const u = o + k * t0, v = o + k * t1, from = Math.max(x, Math.min(u, v)), to = Math.min(y, Math.max(u, v)); if (to - from < 1e-4) continue;
          const r = (s1 - s0) / (t1 - t0); if (Math.abs(r) < 1e-4) windows(l.comp, 0, 0, from, to, link, hush, mine, depth + 1, s0); else windows(l.comp, k / r, o + k * t0 - (k / r) * s0, from, to, link, hush, mine, depth + 1);
        } else windows(l.comp, k * stretch, o + k * (l.start ?? 0), x, y, link, matte || e.matte, mine, depth + 1);
        continue;
      }
      const sound = scene.assets?.[l.asset];
      if (l.audio !== false && (l.type === 'audio' || sound?.kind === 'audio')) { const key = `${id}/${l.id}`; if (!audio.has(key)) audio.set(key, { comp: id, layer: l, chain, windows: [] }); audio.get(key).windows.push([x, y]); continue; }
      if (!LEAF.has(l.type) || sound?.kind === 'audio') continue;
      const key = `${id}/${l.id}`; let leaf = leaves.get(key);
      if (!leaf) leaves.set(key, leaf = { key, comp: id, layer: l, chain, windows: [], busy: [], samples: [], matte: matte || e.matte, order: leaves.size, chains: [] });
      if (leaf.windows.length < 200) { leaf.windows.push([x, y]); leaf.busy.push(mine); }
      if (!(matte || e.matte)) {
        if (leaf.matte) { leaf.matte = false; leaf.chain = chain; }
        if (leaf.chains.length < 24 && !leaf.chains.some((c) => c.length === chain.length && c.every((h, i) => h.layer === chain[i].layer))) leaf.chains.push(chain);
      }
    }
  };
  windows(mainId, 1, -from, 0, length, [], false, [], 0);

  const wanted = new Set(), fps = main.fps || 25, put = (t) => wanted.add(Math.round(Math.max(0, Math.min(length - 0.5 / fps, t)) * fps) / fps);
  const grid = Math.min(120, Math.max(24, Math.ceil(length * 4)));
  for (let i = 0; i < grid; i++) put((i + 0.5) * length / grid);
  for (const l of leaves.values()) for (const [a, b] of l.windows.slice(0, 6)) { if (wanted.size > 420) break; put((a + b) / 2); if (wanted.size < 300) put(a + (b - a) * 0.8); }
  const each = Math.max(1, [...comps.values()].reduce((n, c) => n + c.windows.length, 0) + steps), stride = Math.max(1, Math.ceil((wanted.size * each) / budget));
  const times = [...wanted].sort((a, b) => a - b).filter((_, i) => i % stride === 0);

  let turn = 0, spent = 0;
  const draw = (id, t, m, alpha, clip, matte, T, depth, seen, unsure, foggy) => {
    if (depth > 16 || spent > budget * 2) return;
    const list = layersIn(id);
    for (let i = list.length - 1; i >= 0; i--) {
      const { layer: l, user, drawn } = list[i], hidden = matte || !drawn; spent++;
      if (t < l.in || t >= l.out || (!drawn && (t < user.in || t >= user.out)) || l.type === 'null' || l.type === 'adjustment' || l.type === 'camera' || l.type === 'light' || l.type === 'audio') continue;
      const own = drawn ? 1 : num(at(user.transform?.opacity, t), 100) / 100, a = alpha * own * Math.max(0, Math.min(1, num(at(l.transform?.opacity, t), 100) / 100));
      const vague = foggy || [l, ...parentsOf(l, known(id))].some((x) => isProp(x.transform?.scale) && x.transform.scale.expr && !x.transform.scale.k);
      const loose = unsure || !!l.threeD || [l.transform?.position, l.transform?.scale, l.transform?.anchor, l.transform?.opacity].some((p) => isProp(p) && p.expr) || known(id).get(l.parent) !== undefined;
      if ((a < 0.004 && !(isProp(l.transform?.opacity) && l.transform.opacity.expr)) || EFFECT_HIDES(l)) continue;
      const mm = mul(m, layerMatrix(l, known(id), t));
      if (l.type === 'comp') {
        const c = scene.comps[l.comp]; if (!c || seen.includes(l.comp)) continue;
        const box = boxOf([0, 0, c.width, c.height], mm);
        draw(l.comp, layerTime(l, t), mm, a, l.collapse ? clip : meet(clip, box), hidden, T, depth + 1, [...seen, l.comp], loose, vague);
        continue;
      }
      const leaf = leaves.get(`${id}/${l.id}`); if (!leaf) continue;
      let b, paints;
      if (l.type === 'text') b = textBox(at(l.text?.doc, t)); else if (l.type === 'shape') { paints = []; b = shapeInfo(l.shapes, t, ID, ['shapes'], paints) ?? [0, 0, 0, 0]; } else { const s = l.size ?? [scene.assets?.[l.asset]?.width, scene.assets?.[l.asset]?.height]; b = [0, 0, num(s?.[0], main.width), num(s?.[1], main.height)]; }
      const full = boxOf(b, mm), cut = meet(full, clip), words = l.type === 'text' ? animated(l, t) : { shown: 1, still: true };
      const frac = areaOf(full) > 0 ? areaOf(cut) / areaOf(full) : l.type === 'shape' && (full[2] > 0 || full[3] > 0) ? 1 : 0;
      leaf.samples.push({ T, t, alpha: a * words.shown, still: words.still, box: full, cut, frac: loose ? Math.max(frac, frac > 0 ? 0.6 : 0.3) : frac, loose, vague, z: turn++, scale: Math.hypot(mm[2], mm[3]), paints, matte: hidden });
    }
  };
  for (const T of times) { turn = 0; draw(mainId, T + from, ID, 1, frame, false, T, 0, [mainId], false); }
  return { leaves, audio, comps, times, duration: length, start: from, frame, ids, known };
}

// How well a leaf can be judged at each moment: whole, opaque, on screen and at rest score 1.
export function clarity(leaf) {
  if (leaf.clear) return leaf.clear;
  const peak = Math.max(0, ...leaf.samples.map((s) => s.alpha)), out = new Map();
  for (const s of leaf.samples) {
    const i = Math.max(0, leaf.windows.findIndex(([a, b]) => s.T >= a - 1e-6 && s.T <= b + 1e-6)), [a, b] = leaf.windows[i] ?? [0, 0], busy = leaf.busy[i] ?? [];
    let score = peak ? (s.alpha / peak) * Math.min(1, s.frac) : 0;
    if (busy.some(([x, y]) => s.T > x + 1e-6 && s.T < y - 1e-6)) score *= 0.55;
    if (!s.still) score *= 0.6;
    const first = Math.min(...busy.map(([x]) => x)); if (s.T <= first && first < a + (b - a) * 0.5) score *= 0.25;
    if (s.T - a < 0.12 || b - s.T < 0.12) score *= 0.8;
    if (s.covered) score = 0; else if (s.dim) score *= 1 - s.dim;
    out.set(s.T, Math.max(score, out.get(s.T) ?? 0));
  }
  leaf.peak = peak; leaf.clear = out; return out;
}
// The moment when most of the given leaves are at their clearest.
export function bestTime(entries, times) {
  let top = -1; const score = times.map((T) => { const s = entries.reduce((n, { leaf, weight }) => n + (clarity(leaf).get(T) ?? 0) * weight, 0); top = Math.max(top, s); return s; });
  let best = null;
  for (let i = 0; i < times.length; i++) if (score[i] >= top * 0.985) { let j = i; while (j + 1 < times.length && score[j + 1] >= top * 0.985) j++; const span = times[j] - times[i]; if (!best || span > best.span + 1e-6) best = { span, at: times[(i + j) >> 1] }; i = j; }
  return best?.at ?? 0;
}
