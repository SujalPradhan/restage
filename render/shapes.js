// Shape layers. Items are read from top to bottom: outlines collect, path operations change every outline above them,
// and fills and strokes paint the outlines above them, the first one ending up on top.
import { IDENTITY, drift, multiply, invert, compose, apply, clamp, finite, vec, css, rgba, join, mapRect, grow, reach } from './math.js';
import * as P from './paths.js';

const MAX_DEPTH = 24, MAX_COPIES = 400, MAX_PAINTS = 6000;
const JOINS = { miter: 'miter', round: 'round', bevel: 'bevel' }, CAPS = { butt: 'butt', round: 'round', square: 'square' };

export function groupMatrix(tf, get) {
  if (!tf) return IDENTITY;
  return compose({
    anchor: vec(get(tf.anchor), [0, 0]), position: vec(get(tf.position), [0, 0]), scale: vec(get(tf.scale), [100, 100]),
    rotation: finite(get(tf.rotation)), skew: finite(get(tf.skew)), skewAxis: finite(get(tf.skewAxis)),
  });
}

const made = new WeakMap();
// Outlines of one primitive, reused while its numbers stay the same.
function outline(item, get) {
  if (item.type === 'path') {
    const raw = get(item.path);
    if (!raw || typeof raw !== 'object') return [];
    let hit = made.get(raw);
    if (!hit) { const p = P.clean(raw); hit = p ? [item.reversed ? P.reverse(p) : p] : []; made.set(raw, hit); }
    return hit;
  }
  const n = (v, d = 0) => finite(get(v), d), [x, y] = vec(get(item.position), [0, 0]);
  let build, key;
  if (item.type === 'star') {
    const o = { points: n(item.points, 5), x, y, rotation: n(item.rotation), inner: n(item.innerRadius, 50), outer: n(item.outerRadius, 100), innerRound: n(item.innerRoundness), outerRound: n(item.outerRoundness), polygon: item.kind === 'polygon', reversed: !!item.reversed };
    key = Object.values(o).join(); build = () => P.star(o);
  } else {
    const [w, h] = vec(get(item.size), [100, 100]), r = n(item.roundness);
    key = [w, h, x, y, r].join(); build = () => (item.type === 'ellipse' ? P.ellipse(w, h, x, y, item.reversed) : P.rectangle(w, h, x, y, r, item.reversed));
  }
  const hit = made.get(item);
  if (hit?.key === key) return hit.list;
  const list = [build()];
  made.set(item, { key, list });
  return list;
}

// An entry { s, m } places a shape { list, rule, minus, within }. Copies made by a repeater share one shape.
const world = (e) => (e.m === IDENTITY ? e.s.list : e.s.list.map((s) => P.bend(s, (p) => apply(e.m, p[0], p[1]))));

function operate(item, entries, get, t, note) {
  const n = (v, d = 0) => finite(get(v), d);
  const shapes = [...new Set(entries.map((e) => e.s))].filter((s) => s.list.length);
  const each = (f) => { for (const s of shapes) s.list = s.list.map((o) => (o.v.length > 1 ? f(o) : o)); };
  switch (item.type) {
    case 'trim': {
      const out = P.trim(shapes.map((s) => s.list), n(item.start) / 100, n(item.end, 100) / 100, n(item.offset) / 360, !/^indiv/i.test(item.mode ?? ''));
      shapes.forEach((s, k) => { s.list = out[k]; });
      break;
    }
    case 'round': { const r = n(item.radius); each((s) => P.roundCorners(s, r)); break; }
    case 'offset': {
      const a = n(item.amount), copies = clamp(Math.round(n(item.copies, 1)), 1, 50), gap = n(item.copyOffset);
      if (a || copies > 1) for (const s of shapes) s.list = s.list.flatMap((o) => (o.v.length > 1 ? Array.from({ length: copies }, (_, k) => P.offset(o, a * (k + 1) + gap * k, item.join, n(item.miter, 4))) : [o]));
      break;
    }
    case 'zigzag': { const size = n(item.size), r = n(item.ridges), smooth = item.points === 'smooth' || item.smooth === true; if (size) each((s) => P.zigzag(s, size, r, smooth)); break; }
    case 'pucker': { const a = n(item.amount); if (a) each((s) => P.pucker(s, a)); break; }
    case 'twist': { const a = n(item.angle), c = vec(get(item.center), [0, 0]); if (a) each((s) => P.twist(s, a, c)); break; }
    case 'wiggle': {
      const size = n(item.size), detail = n(item.detail, 10), speed = n(item.speed, n(item.wigglesPerSecond)), together = n(item.correlation, 50) / 100, seed = n(item.seed);
      if (size) each((s) => P.roughen(s, { size: size * (1.3 - together * 0.6), detail, smooth: item.points === 'smooth' || item.smooth === true, phase: t * speed + n(item.temporalPhase) / 360, seed }));
      break;
    }
    case 'merge': {
      const live = entries.filter((e) => e.s.list.length);
      if (live.length > 1 && item.mode !== 'none') {
        const last = live[live.length - 1], inv = last.m === IDENTITY ? null : invert(last.m), back = (l) => (inv ? l.map((s) => P.bend(s, (p) => apply(inv, p[0], p[1]))) : l), own = live.map((e) => back(world(e)));
        for (const e of live) e.s = { list: [] };
        const s = last.s;
        if (item.mode === 'subtract') { s.list = own[0]; s.minus = own.slice(1); } else if (item.mode === 'intersect') { s.list = own[0]; s.within = own.slice(1); } else s.list = own.flat();
        if (item.mode === 'exclude') s.rule = 'evenodd';
        if (item.mode === 'add') { s.rule = 'nonzero'; s.list = s.list.map((o) => (o.closed && P.areaOf(o) < 0 ? P.reverse(o) : o)); }
      }
      break;
    }
    default: note?.(`shape:${item.type}`, `A shape effect (${item.type}) is not drawn`);
  }
}

// Reads a list of items into { entries, paints }. Paints keep references to the outlines they use, so later operations reach them.
function read(items, m, get, t, note, budget, depth = 0) {
  let entries = [], paints = [];
  if (depth > MAX_DEPTH || !Array.isArray(items)) return { entries, paints };
  for (const item of items) {
    if (!item || item.enabled === false || budget.left <= 0) continue;
    switch (item.type) {
      case 'group': {
        const own = groupMatrix(item.transform, get), alpha = clamp(finite(get(item.transform?.opacity), 100) / 100);
        const inner = read(item.items, multiply(m, own), get, t, note, budget, depth + 1);
        entries.push(...inner.entries);
        if (inner.paints.length && alpha > 0) paints.push({ group: inner.paints, alpha, blend: item.blend });
        break;
      }
      case 'path': case 'rect': case 'ellipse': case 'star': entries.push({ s: { list: outline(item, get) }, m }); break;
      case 'fill': case 'stroke': case 'gradientFill': case 'gradientStroke': {
        const alpha = clamp(finite(get(item.opacity), 100) / 100);
        budget.left--;
        if (item.taper || item.wave) note?.('stroke-shape', 'Tapered or wavy strokes are drawn with an even width');
        paints[item.above ? 'unshift' : 'push']({ item, m, alpha, entries: [...entries] });
        break;
      }
      case 'repeater': {
        const count = Math.max(0, finite(get(item.copies), 1)), n = Math.min(MAX_COPIES, Math.ceil(count)), offset = finite(get(item.offset)), tf = item.transform ?? {};
        const anchor = vec(get(tf.anchor), [0, 0]), position = vec(get(tf.position), [0, 0]), scale = vec(get(tf.scale), [100, 100]), rotation = finite(get(tf.rotation));
        const from = finite(get(item.startOpacity ?? tf.startOpacity), 100) / 100, to = finite(get(item.endOpacity ?? tf.endOpacity), 100) / 100;
        const inv = invert(m), old = entries, was = paints, copies = [];
        budget.left -= n * Math.max(1, was.length) - was.length;
        if (!inv || budget.left <= 0) break;
        const spread = (k) => scale.map((s) => { const v = (s / 100) ** k; return (Number.isFinite(v) ? v : Math.abs(s / 100) ** k || 0) * 100; });
        entries = []; paints = [];
        for (let k = 0; k < n; k++) {
          const at = k + offset, step = compose({ anchor, position: [anchor[0] + position[0] * at, anchor[1] + position[1] * at], scale: spread(at), rotation: rotation * at });
          copies.push({ apply: multiply(multiply(m, step), inv), alpha: (n > 1 ? from + (to - from) * (k / (n - 1)) : from) * Math.min(1, count - k) });
        }
        for (const c of copies) for (const e of old) entries.push({ s: e.s, m: multiply(c.apply, e.m) });
        if (was.length) for (const c of item.composite === 'above' ? [...copies].reverse() : copies) paints.push({ group: was, alpha: c.alpha, move: c.apply });
        break;
      }
      case 'wiggleTransform': {
        const x = t * finite(get(item.wigglesPerSecond), 2) + finite(get(item.temporalPhase)) / 360, seed = finite(get(item.seed)), n = (d) => drift(x, d, seed), inv = invert(m);
        const anchor = vec(get(item.anchor), [0, 0]), p = vec(get(item.position), [0, 0]), s = vec(get(item.scale), [100, 100]);
        if (!inv) break;
        const move = multiply(multiply(m, compose({ anchor, position: [anchor[0] + p[0] * n(1), anchor[1] + p[1] * n(2)], scale: s.map((v, d) => 100 + (v - 100) * n(3 + (s[0] === s[1] ? 0 : d))), rotation: finite(get(item.rotation)) * n(5) })), inv);
        for (const e of entries) e.m = multiply(move, e.m);
        if (paints.length) paints = [{ group: paints, alpha: 1, move, own: true }];
        break;
      }
      default: operate(item, entries, get, t, note);
    }
  }
  return { entries, paints };
}

export function readShapes(layer, get, t, note) { return read(layer.shapes, IDENTITY, get, t, note, { left: MAX_PAINTS }).paints; }

export function paintCount(paints) { return paints.reduce((n, p) => n + (p.group ? paintCount(p.group) : p.entries.some((e) => e.s.list.length) ? 1 : 0), 0); }

export function shapeBounds(paints, get, move = IDENTITY) {
  let box = null;
  for (const p of paints) {
    if (p.group) { box = join(box, shapeBounds(p.group, get, p.move ? multiply(move, p.move) : move)); continue; }
    const pad = /troke$/.test(p.item.type) ? (finite(get(p.item.width), 1) / 2) * (p.item.join === 'miter' || !p.item.join ? 1.8 : 1.05) * reach(multiply(move, p.m)) : 0;
    for (const e of p.entries) { const b = P.boundsOf(e.s.list); if (b) box = join(box, grow(mapRect(multiply(move, e.m), b), pad)); }
  }
  return box;
}

function gradient(ctx, item, get, alpha) {
  const from = vec(get(item.from), [0, 0]), to = vec(get(item.to), [100, 0]), stops = get(item.stops);
  let g;
  if (item.kind === 'radial') {
    const r = Math.max(0.01, Math.hypot(to[0] - from[0], to[1] - from[1])), far = clamp(finite(get(item.highlight)) / 100, -0.99, 0.99) * r, a = Math.atan2(to[1] - from[1], to[0] - from[0]) + (finite(get(item.highlightAngle)) * Math.PI) / 180;
    g = ctx.createRadialGradient(from[0] + Math.cos(a) * far, from[1] + Math.sin(a) * far, 0, from[0], from[1], r);
  } else g = ctx.createLinearGradient(from[0], from[1], to[0], to[1]);
  for (const s of Array.isArray(stops) ? stops.slice(0, 200) : []) g.addColorStop(clamp(finite(s.at)), css(rgba(s.color), clamp(finite(s.opacity, 1)) * alpha));
  return g;
}

function stylize(ctx, item, get) {
  ctx.lineWidth = Math.max(0, finite(get(item.width), 1)) || 1e-6;
  ctx.lineCap = CAPS[item.cap] ?? 'butt'; ctx.lineJoin = JOINS[item.join] ?? 'miter'; ctx.miterLimit = Math.max(1, finite(get(item.miter), 4));
  const list = (Array.isArray(item.dashes) ? item.dashes : item.dashes?.list ?? []).map((d) => Math.max(0, finite(get(d?.value ?? d?.length ?? d))));
  ctx.setLineDash(list.some((d) => d > 0) ? list.map((d) => Math.max(d, 0.01)) : []);
  ctx.lineDashOffset = finite(get(item.dashOffset ?? item.dashes?.offset));
}

// A line wider than a closed curve covers it whole. Browsers leave a hole there unless the curve is made of straight pieces.
function thick(list, width) {
  return list.map((o) => {
    if (!o.closed || (!o.i && !o.o)) return o;
    const b = P.boundsOf([o]);
    return b && Math.max(b[2] - b[0], b[3] - b[1]) < width ? { v: P.flatten(o, 8), closed: true } : o;
  });
}

const FAR = 1e5;
function outside(paths, m) { const p = new Path2D(); p.rect(-FAR, -FAR, FAR * 2, FAR * 2); for (const l of paths) p.addPath(P.path2d(l), new DOMMatrix(m)); return p; }

export function paintShapes(ctx, paints, base, get, tint) {
  for (let n = paints.length - 1; n >= 0; n--) {
    const p = paints[n];
    if (!(p.alpha > 0)) continue;
    const before = ctx.globalAlpha;
    ctx.globalAlpha = before * p.alpha;
    if (p.group) { paintShapes(ctx, p.group, p.move ? multiply(base, p.move) : base, get, tint); ctx.globalAlpha = before; continue; }
    const { item, m } = p, inv = invert(m), used = p.entries.filter((e) => e.s.list.length), stroke = item.type === 'stroke' || item.type === 'gradientStroke';
    if (inv && used.length && (!stroke || finite(get(item.width), 1) > 0)) {
      ctx.save();
      const full = multiply(base, m); ctx.setTransform(...full);
      const paint = tint ?? (item.type.startsWith('gradient') ? gradient(ctx, item, get, 1) : css(get(item.color)));
      if (stroke) { ctx.strokeStyle = paint; stylize(ctx, item, get); } else ctx.fillStyle = paint;
      if (item.blend && item.blend !== 'normal') ctx.globalCompositeOperation = item.blend;
      const plain = [], special = [], drawn = (list) => P.path2d(stroke ? thick(list, ctx.lineWidth) : list);
      for (const e of used) (e.s.minus || e.s.within ? special : plain).push(e);
      const rule = item.rule === 'evenodd' ? 'evenodd' : plain.find((e) => e.s.rule)?.s.rule ?? 'nonzero';
      if (plain.length) {
        let path;
        if (plain.length === 1 && plain[0].m === m) path = drawn(plain[0].s.list);
        else { path = new Path2D(); for (const e of plain) path.addPath(drawn(e.s.list), new DOMMatrix(e.m === m ? IDENTITY : multiply(inv, e.m))); }
        if (stroke) ctx.stroke(path); else ctx.fill(path, rule);
      }
      for (const e of special) {
        ctx.save();
        const local = multiply(inv, e.m), path = new Path2D(); path.addPath(drawn(e.s.list), new DOMMatrix(local));
        for (const l of e.s.within ?? []) { const q = new Path2D(); q.addPath(P.path2d(l), new DOMMatrix(local)); ctx.clip(q); }
        for (const l of e.s.minus ?? []) ctx.clip(outside([l], local), 'evenodd');
        if (stroke) ctx.stroke(path); else ctx.fill(path, item.rule === 'evenodd' ? 'evenodd' : 'nonzero');
        ctx.restore();
      }
      ctx.restore();
    }
    ctx.globalAlpha = before;
  }
}

// A shape that is one opaque fill can act as a clip instead of a matte picture. Returns { path, rule, m } or null.
export function clipShape(paints, get) {
  let alpha = 1, m = IDENTITY, list = paints;
  for (let n = 0; n < MAX_DEPTH; n++) {
    if (list.length !== 1) return null;
    const p = list[0];
    alpha *= p.alpha;
    if (p.group) { if (p.move) m = multiply(m, p.move); list = p.group; continue; }
    if (p.item.type !== 'fill' || alpha < 0.999 || rgba(get(p.item.color))[3] < 0.999 || p.entries.some((e) => e.s.minus || e.s.within)) return null;
    const path = new Path2D();
    for (const e of p.entries) if (e.s.list.length) path.addPath(P.path2d(e.s.list), new DOMMatrix(multiply(m, e.m)));
    return { path, rule: p.item.rule === 'evenodd' ? 'evenodd' : p.entries.find((e) => e.s.rule)?.s.rule ?? 'nonzero' };
  }
  return null;
}
