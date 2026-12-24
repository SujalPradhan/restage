import { register } from './registry.js';
import { css, RAD } from '../math.js';
import { SPREAD } from './blur.js';

const flat = (ctx, mode, alpha, f) => { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = mode; ctx.globalAlpha = alpha; f(ctx); ctx.restore(); };
// One colour in the shape of the buffer.
export function silhouette(b, env, color) {
  const out = env.pool.like(b);
  flat(out.ctx, 'copy', 1, (c) => c.drawImage(b.canvas, 0, 0));
  flat(out.ctx, 'source-in', 1, (c) => { c.fillStyle = css(color.slice(0, 3)); c.fillRect(0, 0, out.w, out.h); });
  return out;
}
export function shadow(b, env, { color, alpha, dx, dy, sigma, only = false, spread = 0 }) {
  let s = silhouette(b, env, color);
  if (spread > 0.1) { const wide = widen(s, env, spread, color); if (wide) { env.pool.give(s); s = wide; } }
  if (sigma > 0.05) { const soft = env.blur(s, sigma, sigma, false); if (soft) { env.pool.give(s); s = soft; } }
  const out = env.pool.like(b);
  flat(out.ctx, 'source-over', alpha, (c) => c.drawImage(s.canvas, 0, 0, b.w, b.h, dx * b.s, dy * b.s, b.w, b.h));
  if (!only) flat(out.ctx, 'source-over', 1, (c) => c.drawImage(b.canvas, 0, 0, b.w, b.h, 0, 0, b.w, b.h));
  env.pool.give(s);
  return out;
}
// Grows or shrinks an outline by a distance in layer pixels.
export function widen(b, env, by, color = null, softness = 1) {
  const px = Math.abs(by) * b.s;
  if (px < 0.02) return null;
  const sigma = Math.max(0.6, px), soft = env.blur(b, sigma / b.s, sigma / b.s, false);
  if (!soft) return null;
  const z = px / sigma, at = 0.5 + 0.3413 * z * (1.13 - 0.13 * z), level = by > 0 ? 1 - at : at, gain = sigma / (0.4 * Math.exp((-z * z) / 2)) / softness;
  const out = env.run(b, [{ body: 'uniform float level, gain, flatten; uniform vec3 ink; vec4 effect(vec2 at) { vec4 c = pick0(at), s = pick1(at); float a = clamp((s.a - level) * gain + .5, 0., 1.); vec3 rgb = flatten > .5 ? ink : c.a > .02 ? c.rgb / c.a : s.a > 0. ? s.rgb / s.a : vec3(0); return vec4(rgb * a, a); }', inputs: ['source', soft], uniforms: { level, gain, flatten: +!!color, ink: (color ?? [0, 0, 0]).slice(0, 3) } }]);
  env.pool.give(soft);
  return out;
}

register('ADBE Drop Shadow', {
  idle: (p) => p.num(['0002', 'Opacity'], 127) <= 0 && !p.flag('0006'),
  grow: (p) => Math.abs(p.num(['0004', 'Distance'], 5)) + p.num(['0005', 'Softness']) * SPREAD * 3,
  draw(b, p, env) {
    const a = p.num(['0003', 'Direction'], 135) * RAD, d = p.num(['0004', 'Distance'], 5);
    return shadow(b, env, { color: p.color('0001'), alpha: Math.min(1, p.num('0002', 127) / 255), dx: Math.sin(a) * d, dy: -Math.cos(a) * d, sigma: p.num('0005') * SPREAD, only: p.flag('0006') });
  },
});
register('ADBE Radial Shadow', {
  grow: (p) => p.num(['0004', 'Projection Distance'], 5) * 10 + p.num(['0005', 'Softness']),
  draw(b, p, env) { const [x, y] = p.point(['0003', 'Light Source']), k = p.num('0004', 5) / 100, cx = (env.rect[0] + env.rect[2]) / 2, cy = (env.rect[1] + env.rect[3]) / 2; return shadow(b, env, { color: p.color('0001'), alpha: Math.min(1, p.num('0002', 127) / 255), dx: (cx - x) * k, dy: (cy - y) * k, sigma: p.num('0005') * SPREAD, only: p.flag('Shadow Only') }); },
});
register(['ADBE Glo2', 'ADBE Glow'], {
  idle: (p) => p.num(['0004', 'Glow Intensity'], 1) <= 0,
  grow: (p) => p.num(['0003', 'Glow Radius'], 10) * 1.5,
  draw(b, p, env) {
    const level = p.num('0002', 153) / 255, sigma = p.num('0003', 10) * 0.5, mix = p.num('0007', 1) !== 1, alpha = p.num('0001', 2) === 1;
    const lit = env.run(b, [{ body: 'uniform float level, mixed, byAlpha; uniform vec3 one, two; vec4 effect(vec2 at) { vec4 c = pick0(at); vec3 p = plain(c); float g = byAlpha > .5 ? c.a : max(p.r, max(p.g, p.b)); float k = level >= 1. ? 0. : clamp((g - level) / max(1. - level, .02), 0., 1.); vec4 r = c * smoothstep(0., .25, k); return mixed > .5 ? vec4(mix(two, one, k) * r.a, r.a) : r; }', uniforms: { level, mixed: +mix, byAlpha: +alpha, one: p.color('0012', '#ffffff').slice(0, 3), two: p.color('0013').slice(0, 3) } }]);
    if (!lit) return null;
    const dim = p.num('0014', 1), soft = env.blur(lit, dim === 3 ? 0 : sigma, dim === 2 ? 0 : sigma, false) ?? lit, op = p.num('0006', 3), only = p.num('0005', 2) === 3;
    const out = env.run(b, [{ body: 'uniform float gain, op, only; vec4 effect(vec2 at) { vec4 c = pick0(at), g = min(pick1(at) * gain, vec4(1)); if (only > .5) return g; return op > 2.5 && op < 3.5 ? min(c + g, vec4(1)) : c + g - c * g; }', inputs: ['source', soft], uniforms: { gain: p.num('0004', 1), op, only: +only } }]);
    env.pool.give(lit); if (soft !== lit) env.pool.give(soft);
    return out;
  },
});
register('ADBE Simple Choker', {
  idle: (p) => Math.abs(p.num(['0002', 'Choke Matte'])) < 0.05,
  grow: (p) => Math.max(0, -p.num('0002')) * 2,
  draw: (b, p, env) => widen(b, env, -p.num('0002')),
});
register('ADBE Matte Choker', {
  grow: (p) => p.num('0001') * 2 + 4,
  draw(b, p, env) {
    let out = b;
    for (const [soft, choke, grey] of [['0001', '0002', '0003'], ['0004', '0005', '0006']]) {
      const s = p.num(soft) * 0.4, c = p.num(choke) / 127, g = p.share(grey, 0, 1), wide = s > 0.05 ? env.blur(out, s, s, false) : null;
      if (!wide && Math.abs(c) < 0.01) continue;
      const next = env.run(out, [{ body: 'uniform float level, gain; vec4 effect(vec2 at) { vec4 c = pick0(at), s = pick1(at); float a = clamp((s.a - level) * gain + .5 * step(level, .98), 0., 1.); return vec4((c.a > .02 ? plain(c) : plain(s)) * a, a); }', inputs: ['source', wide ?? 'source'], uniforms: { level: 0.5 + c * 0.49, gain: 1 / Math.max(0.05, g) } }]);
      if (wide) env.pool.give(wide);
      if (!next) break;
      if (out !== b) env.pool.give(out);
      out = next;
    }
    return out;
  },
});
register(['ADBE Set Matte3', 'ADBE Set Matte2', 'ADBE Set Matte'], {
  draw(b, p, env) {
    const layer = p.layer(['0001', 'Take Matte From Layer']), use = p.num(['0002', 'Use For Matte'], 4), invert = p.flag(['0003', 'Invert Matte']), other = layer && env.picture(layer);
    if (layer && !other) return b;
    const out = env.run(b, [{ body: 'uniform float use, invert; vec4 effect(vec2 at) { vec4 c = pick0(at), m = pick1(at); vec3 q = plain(m); float k = use < 1.5 ? q.r * m.a : use < 2.5 ? q.g * m.a : use < 3.5 ? q.b * m.a : use < 4.5 ? m.a : use < 5.5 ? grey(q) * m.a : use > 9.5 ? 1. : max(q.r, max(q.g, q.b)) * m.a; return c * (invert > .5 ? 1. - k : k); }', inputs: ['source', other ?? 'source'], uniforms: { use, invert: +invert } }]);
    if (other) env.pool.give(other);
    return out;
  },
});
register('ADBE Shift Channels', {
  draw(b, p, env) {
    const row = (k) => { const v = p.num(k), r = [0, 0, 0, 0]; if (v >= 1 && v <= 4) r[v === 1 ? 3 : v - 2] = 1; return { r: v === 5 ? [0.299, 0.587, 0.114, 0] : r, one: +(v === 10) }; };
    const a = row('0001'), r = row('0002'), g = row('0003'), l = row('0004');
    return env.run(b, [{ body: 'uniform vec4 ra, rr, rg, rb, ones; vec4 effect(vec2 at) { vec4 c = pick0(at), q = vec4(plain(c), c.a); float a = clamp(dot(ra, q) + ones.x, 0., 1.); return vec4(clamp(vec3(dot(rr, q), dot(rg, q), dot(rb, q)) + ones.yzw, 0., 1.) * a, a); }', uniforms: { ra: a.r, rr: r.r, rg: g.r, rb: l.r, ones: [a.one, r.one, g.one, l.one] } }]);
  },
});
register('ADBE Roughen Edges', {
  idle: (p) => p.num(['0002', 'Border'], 8) <= 0.05,
  draw(b, p, env) {
    const border = p.num('0002', 8), soft = env.blur(b, border * 0.25, border * 0.25, false); if (!soft) return null;
    const type = p.num('0001', 1), scale = Math.max(1, p.num('0005', 100)), [ox, oy] = p.point('0007'), stretch = p.num('0006'), tint = type === 2 || type === 6 || type === 8;
    const out = env.run(b, [{ body: `uniform vec4 map; uniform vec2 off; uniform float influence, detail, sharp, phase, seed, spiky, tinted; uniform vec3 ink;
      vec4 effect(vec2 at) { vec4 c = pick0(at), s = pick1(at); vec2 p = (at / map.z + map.xy) / map.w + off; float n = clouds(vec3(p, phase + seed), detail); n = spiky > .5 ? abs(n * 2. - 1.) * 1.4 : clamp((n - .5) * 2.1 + .5, 0., 1.);
      float e = clamp((s.a - .5) * 2.05, 0., 1.), k = clamp((e - n * influence) * (1.5 + sharp * 5.) + .5, 0., 1.); if (e >= .99) k = 1.; vec3 rgb = tinted > .5 ? mix(ink, plain(c), smoothstep(.0, .5, e - n * influence)) : plain(c); float a = c.a * k; return vec4(rgb * a, a); }`, inputs: ['source', soft],
      uniforms: { map: [b.x, b.y, b.s, (scale * 0.32) / (1 + Math.max(0, stretch))], off: [ox / 100, oy / 100], influence: p.share('0004', 1, 1), detail: p.num('0008', 2), sharp: p.num('0003', 1), phase: p.num('0009') / 90, seed: (p.num('0014') % 997) * 3.7, spiky: +(type === 4), tinted: +tint, ink: p.color('0010').slice(0, 3) } }]);
    env.pool.give(soft);
    return out;
  },
});
register('ADBE Mosaic', {
  whole: true,
  draw(b, p, env) { const [x0, y0, x1, y1] = env.frame, cell = [((x1 - x0) / Math.max(1, p.num('0001', 10))) * b.s, ((y1 - y0) / Math.max(1, p.num('0002', 10))) * b.s]; return env.run(b, [{ body: 'uniform vec2 cell, from; vec4 effect(vec2 at) { vec2 q = (floor((at - from) / cell) + .5) * cell + from; vec4 s = vec4(0); for (int y = 0; y < 3; y++) for (int x = 0; x < 3; x++) s += pick0(q + (vec2(x, y) - 1.) * cell / 3.); return s / 9.; }', uniforms: { cell, from: [(x0 - b.x) * b.s, (y0 - b.y) * b.s] } }]); },
});
register('ADBE Find Edges', { draw: (b, p, env) => env.run(b, [{ body: 'uniform float invert, keep; vec4 effect(vec2 at) { vec4 c = edge0(at); vec3 x = edge0(at + vec2(1, 0)).rgb - edge0(at - vec2(1, 0)).rgb, y = edge0(at + vec2(0, 1)).rgb - edge0(at - vec2(0, 1)).rgb, e = clamp(sqrt(x * x + y * y) * 2., 0., 1.); if (invert < .5) e = 1. - e; return vec4(mix(e * c.a, c.rgb, keep), c.a); }', uniforms: { invert: +p.flag('0001'), keep: p.share('0002', 0, 100) } }]) });
