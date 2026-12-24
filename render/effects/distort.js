import { register } from './registry.js';
import { compose, multiply, RAD, clamp, mapRect, flat3, invert3, multiply3 } from '../math.js';
import { floats } from '../gl.js';

const px = (b, [x, y]) => [(x - b.x) * b.s, (y - b.y) * b.s];
const keepArea = (b, [x0, y0, x1, y1]) => { const { ctx } = b, [l, t] = px(b, [x0, y0]), [r, d] = px(b, [x1, y1]); ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'destination-in'; ctx.fillRect(l, t, r - l, d - t); ctx.restore(); return b; };

function placed(p) {
  const h = p.num(['0003', 'Scale Height', 'Scale'], 100), w = p.flag(['0011', 'Uniform Scale']) ? h : p.num(['0004', 'Scale Width'], 100);
  return compose({ anchor: p.point(['0001', 'Anchor Point']), position: p.point(['0002', 'Position']), scale: [w, h], rotation: p.num(['0007', 'Rotation']), skew: p.num(['0005', 'Skew']), skewAxis: p.num(['0006', 'Skew Axis']) });
}
const veil = (p) => clamp(p.num(['0008', 'Opacity'], 100) / 100);
register(['ADBE Geometry2', 'ADBE Geometry'], {
  matrix: (p) => (veil(p) > 0.999 ? placed(p) : null),
  whole: true,
  area: (p, r) => mapRect(placed(p), r),
  draw(b, p, env) {
    const out = env.pool.like(b), m = multiply(multiply([b.s, 0, 0, b.s, -b.x * b.s, -b.y * b.s], placed(p)), [1 / b.s, 0, 0, 1 / b.s, b.x, b.y]);
    out.ctx.setTransform(...m); out.ctx.globalAlpha = veil(p); out.ctx.imageSmoothingQuality = 'high'; out.ctx.drawImage(b.canvas, 0, 0, b.w, b.h, 0, 0, b.w, b.h);
    return out;
  },
});
register('CC Slant', {
  matrix(p) { const k = p.num(['0001', 'Slant']) / 100, [, y] = p.point(['0004', 'Floor']), h = (p.flag('0002', true) ? p.num(['0003', 'Height'], 100) / 100 : 1) || 1e-6; return [1, 0, -k, h, k * y, y - y * h]; },
});
register('ADBE Offset', {
  whole: true,
  draw(b, p, env) { const [x0, y0, x1, y1] = env.frame, [cx, cy] = p.point('0001', [(x0 + x1) / 2, (y0 + y1) / 2]); return env.run(b, [{ body: 'uniform vec2 from, span, move; uniform float keep; vec4 effect(vec2 at) { return mix(pick0(mod(at - from - move, span) + from), pick0(at), keep); }', uniforms: { from: px(b, [x0, y0]), span: [(x1 - x0) * b.s, (y1 - y0) * b.s], move: [(cx - (x0 + x1) / 2) * b.s, (cy - (y0 + y1) / 2) * b.s], keep: p.share('0002', 0, 1) } }]); },
});

const warp = (b, env, code, uniforms, declare) => env.run(b, [{ body: `${declare}\nvec4 effect(vec2 at) { ${code} }`, uniforms }]);
register(['ADBE Turbulent Displace', 'ADBE Turbulent Noise Displace'], {
  idle: (p) => Math.abs(p.num(['0002', 'Amount'], 50)) < 0.05,
  grow: (p) => Math.abs(p.num('0002', 50)) * 0.8,
  draw(b, p, env) {
    const kind = p.num('0001', 1), size = Math.max(2, p.num(['0003', 'Size'], 100)), [ox, oy] = p.point('0004');
    return warp(b, env, `vec2 p = (at / map.z + map.xy) / map.w - off; vec3 q = vec3(p, phase + seed); vec2 n; float e = .15;
      if (kind == 2. || kind == 5.) n = vec2(clouds(q + vec3(e, 0, 0), detail) - clouds(q - vec3(e, 0, 0), detail), clouds(q + vec3(0, e, 0), detail) - clouds(q - vec3(0, e, 0), detail)) / e * .5;
      else if (kind == 3. || kind == 6.) n = vec2(clouds(q + vec3(0, e, 0), detail) - clouds(q - vec3(0, e, 0), detail), clouds(q - vec3(e, 0, 0), detail) - clouds(q + vec3(e, 0, 0), detail)) / e * .5;
      else n = vec2(clouds(q, detail), clouds(q + 31.7, detail)) * 2. - 1.;
      if (kind == 7.) n.x = 0.; if (kind == 8.) n.y = 0.; vec2 d = n * amount;
      if (pinned > .5) { vec2 u = (at - frame.xy) / frame.zw; d *= smoothstep(0., .06, u.x) * smoothstep(0., .06, u.y) * smoothstep(0., .06, 1. - u.x) * smoothstep(0., .06, 1. - u.y); }
      return pick0(at - d);`, { map: [b.x, b.y, b.s, size * 0.9], off: [ox / size, oy / size], amount: p.num('0002', 50) * b.s * 0.75, detail: p.num('0005', 1), phase: p.num('0006') / 90, seed: (p.num('0010') % 997) * 3.7, kind, pinned: +(p.num('0012', 1) > 1 && !env.vector), frame: [...px(b, env.frame), (env.frame[2] - env.frame[0]) * b.s, (env.frame[3] - env.frame[1]) * b.s] },
    'uniform vec4 map, frame; uniform vec2 off; uniform float amount, detail, phase, seed, kind, pinned;');
  },
});
register('ADBE Wave Warp', {
  idle: (p) => Math.abs(p.num(['0002', 'Wave Height'])) < 0.05,
  grow: (p) => Math.abs(p.num('0002', 10)),
  draw(b, p, env) {
    const a = p.num(['0004', 'Direction'], 90) * RAD, kind = p.num('0001', 1);
    return warp(b, env, `vec2 p = at / scale + from; float x = dot(p, way) / span - phase, f = fract(x), w = sin(x * 6.2831853); if (kind == 2.) w = sign(w); else if (kind == 3.) w = 1. - 4. * abs(f - .5); else if (kind == 4.) w = f * 2. - 1.; else if (kind == 5.) w = sqrt(max(0., 1. - pow(f * 2. - 1., 2.))) * 2. - 1.; else if (kind > 7.) w = noise(vec3(floor(x * 8.), 0, 0)) * 2. - 1.; return pick0(at + vec2(-way.y, way.x) * w * height * scale);`,
      { way: [Math.sin(a), -Math.cos(a)], span: Math.max(1, p.num('0003', 40)), height: p.num('0002', 10), phase: env.t * p.num('0005', 1) + p.num('0007') / 360, kind, scale: b.s, from: [b.x, b.y] }, 'uniform vec2 way, from; uniform float span, height, phase, kind, scale;');
  },
});
register('ADBE Twirl', {
  whole: true, idle: (p) => Math.abs(p.num('0001')) < 0.05,
  draw(b, p, env) { const [x0, y0, x1, y1] = env.frame, radius = (p.num('0002', 30) / 100) * Math.min(x1 - x0, y1 - y0) * b.s; return warp(b, env, 'vec2 d = at - centre; float k = clamp(1. - length(d) / max(radius, 1.), 0., 1.), a = -angle * k * k, s = sin(a), c = cos(a); return pick0(centre + vec2(d.x * c - d.y * s, d.x * s + d.y * c));', { centre: px(b, p.point('0003')), radius, angle: p.num('0001') * RAD }, 'uniform vec2 centre; uniform float radius, angle;'); },
});
register('ADBE Bulge', {
  whole: true,
  draw: (b, p, env) => warp(b, env, 'vec2 d = (at - centre) / radius; float l = length(d); if (l >= 1. || l <= 0.) return pick0(at); return pick0(centre + d * radius * pow(l, height > 0. ? height : height * .5));', { centre: px(b, p.point('0003')), radius: [Math.max(1, p.num('0001', 50) * b.s), Math.max(1, p.num('0002', 50) * b.s)], height: clamp(p.num('0004', 1), -4, 4) }, 'uniform vec2 centre, radius; uniform float height;'),
});
register('ADBE Spherize', { whole: true, draw: (b, p, env) => warp(b, env, 'vec2 d = (at - centre) / radius; float l = length(d); if (l >= 1. || l <= 0.) return pick0(at); return pick0(centre + d / l * asin(l) / 1.5707963 * radius);', { centre: px(b, p.point('0002')), radius: Math.max(1, p.num('0001', 0) * b.s) }, 'uniform vec2 centre; uniform float radius;') });
register('ADBE Ripple', { whole: true, draw: (b, p, env) => warp(b, env, 'vec2 d = at - centre; float l = length(d); if (l > radius || l <= 0.) return pick0(at); return pick0(at + d / l * sin((l / wide - phase) * 6.2831853) * high * (1. - l / radius));', { centre: px(b, p.point('0002')), radius: Math.max(1, (p.num('0001') / 100) * Math.hypot(env.frame[2] - env.frame[0], env.frame[3] - env.frame[1]) * b.s), wide: Math.max(1, p.num('0005', 20) * b.s), high: p.num('0006', 10) * b.s, phase: env.t * p.num('0004', 1) + p.num('0007') / 360 }, 'uniform vec2 centre; uniform float radius, wide, high, phase;') });
register('ADBE Optics Compensation', {
  whole: true, idle: (p) => p.num('0001') < 0.5,
  draw(b, p, env) {
    const angle = clamp(p.num('0001'), 0, 178) * RAD, [x0, y0, x1, y1] = env.frame, way = p.num('0003', 1), span = ((way === 2 ? y1 - y0 : way === 3 ? Math.hypot(x1 - x0, y1 - y0) : x1 - x0) / 2) * b.s;
    return warp(b, env, 'vec2 d = at - centre; float r = length(d) / span, t = tan(angle / 2.), k = r < 1e-4 ? 1. : back > .5 ? atan(r * t) / (angle / 2.) / r : tan(min(r * angle / 2., 1.55)) / t / r; return pick0(centre + d * k);', { centre: px(b, p.point('0004', [(x0 + x1) / 2, (y0 + y1) / 2])), span, angle, back: +p.flag('0002') }, 'uniform vec2 centre; uniform float span, angle, back;');
  },
});
register('ADBE Displacement Map', {
  grow: (p) => [Math.abs(p.num('0003', 5)), Math.abs(p.num('0005', 5))],
  draw(b, p, env) {
    const layer = p.layer('0001'), map = layer && env.picture(layer);
    if (layer && !map) return b;
    const out = env.run(b, [{ body: 'uniform vec2 use, far; float channel(vec4 c, float k) { vec3 q = plain(c); return k < 1.5 ? q.r : k < 2.5 ? q.g : k < 3.5 ? q.b : k < 4.5 ? c.a : k < 5.5 ? grey(q) : k > 8.5 && k < 9.5 ? 1. : k > 9.5 && k < 10.5 ? .5 : k > 10.5 ? 0. : grey(q); } vec4 effect(vec2 at) { vec4 m = pick1(at); return m.a <= 0. ? pick0(at) : pick0(at + (vec2(channel(m, use.x), channel(m, use.y)) * 2. - 1.) * far * m.a); }', inputs: ['source', map ?? 'source'], uniforms: { use: [p.num('0002', 1), p.num('0004', 2)], far: [p.num('0003', 5) * b.s, p.num('0005', 5) * b.s] } }]);
    if (map) env.pool.give(map);
    if (p.num('0007') > 0.5) env.note('displace-wrap', 'Displacement that wraps round the edges is drawn without wrapping');
    return out;
  },
});

const TILES = `uniform vec4 cell, source; uniform vec2 flip, slide; vec4 effect(vec2 at) { vec2 q = (at - cell.xy) / cell.zw, n = floor(q); q += slide * n.yx; n = floor(q); vec2 f = q - n; if (flip.x > .5 && mod(n.x, 2.) > .5) f.x = 1. - f.x; if (flip.y > .5 && mod(n.y, 2.) > .5) f.y = 1. - f.y; return edge0(clamp(source.xy + f * source.zw, source.xy + .5, source.xy + source.zw - .5)); }`;
const spread = (p, r) => [r[0] - p.num('0002'), r[1] - p.num('0004'), r[2] + p.num('0001'), r[3] + p.num('0003')];
register('CC RepeTile', {
  whole: true, area: spread,
  draw(b, p, env) {
    const kind = p.num('0005', 2), r = env.rect, cell = [...px(b, r), (r[2] - r[0]) * b.s, (r[3] - r[1]) * b.s];
    const out = env.run(b, [{ body: TILES, uniforms: { cell, source: cell, flip: kind === 4 || kind === 7 ? [1, 1] : kind === 5 ? [1, 0] : kind === 6 ? [0, 1] : [0, 0], slide: [kind === 11 ? 0.5 : 0, 0] } }]);
    return out && keepArea(out, spread(p, r));
  },
});
const tileArea = (p, env) => { const [x0, y0, x1, y1] = env.frame, w = ((x1 - x0) * p.num('0004', 100)) / 200, h = ((y1 - y0) * p.num('0005', 100)) / 200, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2; return [cx - w, cy - h, cx + w, cy + h]; };
register('ADBE Tile', {
  whole: true, area: (p, r, env) => tileArea(p, env),
  draw(b, p, env) {
    const [x0, y0, x1, y1] = env.frame, w = x1 - x0, h = y1 - y0, tw = (w * Math.max(0.5, p.num('0002', 100))) / 100, th = (h * Math.max(0.5, p.num('0003', 100))) / 100, [cx, cy] = p.point('0001', [(x0 + x1) / 2, (y0 + y1) / 2]), phase = p.num('0007') / 360, mirror = +p.flag('0006');
    const out = env.run(b, [{ body: TILES, uniforms: { cell: [...px(b, [cx - tw / 2, cy - th / 2]), tw * b.s, th * b.s], source: [...px(b, [x0, y0]), w * b.s, h * b.s], flip: [mirror, mirror], slide: p.flag('0008') ? [phase, 0] : [0, phase] } }]);
    return out && keepArea(out, tileArea(p, env));
  },
});

// Maps the unit square onto four corners, given clockwise from the top left.
export function squareTo([a, b, c, d]) {
  const sx = a[0] - b[0] + c[0] - d[0], sy = a[1] - b[1] + c[1] - d[1], x1 = b[0] - c[0], x2 = d[0] - c[0], y1 = b[1] - c[1], y2 = d[1] - c[1], D = x1 * y2 - x2 * y1 || 1e-9;
  const g = (sx * y2 - x2 * sy) / D, h = (x1 * sy - sx * y1) / D;
  return [b[0] - a[0] + g * b[0], d[0] - a[0] + h * d[0], a[0], b[1] - a[1] + g * b[1], d[1] - a[1] + h * d[1], a[1], g, h, 1];
}
const cornersOf = (p, env) => { const [x0, y0, x1, y1] = env.frame; return [p.point(['0001', 'Upper Left'], [x0, y0]), p.point(['0002', 'Upper Right'], [x1, y0]), p.point(['0004', 'Lower Right'], [x1, y1]), p.point(['0003', 'Lower Left'], [x0, y1])]; };
register('ADBE Corner Pin', {
  whole: true,
  area: (p, r, env) => { const c = cornersOf(p, env), xs = c.map((q) => q[0]), ys = c.map((q) => q[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; },
  draw(b, p, env) {
    const [x0, y0, x1, y1] = env.frame, to = flat3([b.s, 0, 0, b.s, -b.x * b.s, -b.y * b.s]), back = invert3(multiply3(to, squareTo(cornersOf(p, env))));
    if (!back) return b;
    const m = multiply3(multiply3(to, flat3([x1 - x0, 0, 0, y1 - y0, x0, y0])), back);
    return env.run(b, [{ body: 'uniform mat3 m[1]; uniform vec4 frame; vec4 effect(vec2 at) { vec3 q = vec3(at, 1) * m[0]; if (q.z == 0.) return vec4(0); vec2 p = q.xy / q.z; return any(lessThan(p, frame.xy - .5)) || any(greaterThan(p, frame.zw + .5)) ? vec4(0) : pick0(p); }', uniforms: { m: floats(m, 9), frame: [...px(b, [x0, y0]), ...px(b, [x1, y1])] } }]);
  },
});
register(['ADBE BEZMESH', 'ADBE MESH WARP'], { draw: (b, p, env) => { env.note('mesh', 'Bezier and mesh warps are drawn without the bend'); return b; } });
register('ADBE Mirror', {
  whole: true, area: (p, r, env) => env.frame,
  draw(b, p, env) { const a = p.num('0002') * RAD; return warp(b, env, 'float d = dot(at - centre, way); return pick0(d > 0. ? at - 2. * d * way : at);', { centre: px(b, p.point('0001')), way: [Math.cos(a), Math.sin(a)] }, 'uniform vec2 centre, way;'); },
});
register('ADBE Polar Coordinates', {
  whole: true,
  draw(b, p, env) { const [x0, y0, x1, y1] = env.frame; return warp(b, env, 'vec2 u = (at - f.xy) / f.zw, d = (u - .5) * f.zw; vec2 q = kind < 1.5 ? vec2(fract(atan(d.x, -d.y) / 6.2831853), length(d) / (f.w * .5)) : vec2(.5) + vec2(sin(u.x * 6.2831853), -cos(u.x * 6.2831853)) * u.y * .5; return mix(pick0(at), pick0(f.xy + q * f.zw), k);', { f: [...px(b, [x0, y0]), (x1 - x0) * b.s, (y1 - y0) * b.s], kind: p.num('0002', 1), k: p.share('0001', 0, 1) }, 'uniform vec4 f; uniform float kind, k;'); },
});
