import { register } from './registry.js';
import { RAD, clamp } from '../math.js';
import { pixel, filled } from './generate.js';

const done = (p) => p.share(['0001', 'Transition Completion'], 0, 100);
// Keeps `k` of every pixel. `code` works k out from `at`, in buffer pixels.
const wipe = (b, env, declare, code, uniforms, inputs) => env.run(b, [{ body: `${declare}\nvec4 effect(vec2 at) { float k = 1.; ${code} return pick0(at) * clamp(k, 0., 1.); }`, uniforms, ...(inputs ? { inputs } : {}) }]);
const direction = (a) => [Math.sin(a * RAD), -Math.cos(a * RAD)];

register('ADBE Linear Wipe', {
  whole: true, idle: (p) => done(p) <= 0,
  draw(b, p, env) {
    const way = direction(p.num(['0002', 'Wipe Angle'], 90)), [x0, y0, x1, y1] = env.frame, soft = p.num(['0003', 'Feather']) * b.s, reach = ((Math.abs(way[0]) * (x1 - x0) + Math.abs(way[1]) * (y1 - y0)) / 2) * b.s + soft / 2, c = done(p);
    return wipe(b, env, 'uniform vec2 middle, way; uniform float edge, soft;', 'k = (dot(at - middle, way) - edge) / soft + .5;', { middle: pixel(b, [(x0 + x1) / 2, (y0 + y1) / 2]), way, edge: (c * 2 - 1) * (reach + 1), soft: Math.max(1, soft) });
  },
});
register('ADBE Radial Wipe', {
  whole: true, idle: (p) => done(p) <= 0,
  draw(b, p, env) {
    const kind = p.num(['0004', 'Wipe'], 1), c = done(p);
    if (c >= 1) return env.pool.like(b);
    return wipe(b, env, 'uniform vec2 centre; uniform float start, gone, kind, soft;', `vec2 d = at - centre; float r = max(length(d), .5), a = fract(atan(d.x, -d.y) / 6.2831853 - start), px = r * 6.2831853; if (kind == 2.) a = 1. - a; if (kind == 3.) { a = min(a, 1. - a) * 2.; px *= .5; }
      k = (a - gone) * px / soft + .5; if (kind != 3.) k = min(k, (1. - a) * px / soft + .5);`, { centre: pixel(b, p.point(['0003', 'Wipe Center'])), start: p.num(['0002', 'Start Angle']) / 360, gone: c, kind, soft: Math.max(1, p.num(['0005', 'Feather']) * b.s) });
  },
});
register('ADBE Venetian Blinds', {
  whole: true, idle: (p) => done(p) <= 0,
  draw(b, p, env) {
    const c = done(p), a = p.num(['0002', 'Direction']) * RAD, wide = Math.max(1, p.num(['0003', 'Width'], 20) * b.s);
    if (c >= 1) return env.pool.like(b);
    return wipe(b, env, 'uniform vec2 from, way; uniform float wide, gone, soft;', 'float x = mod(dot(at - from, way), wide), e = gone * wide; k = min(x - e, wide - x) / soft + .5;', { from: pixel(b, env.frame.slice(0, 2)), way: [Math.cos(a), Math.sin(a)], wide, gone: c, soft: Math.max(1, p.num(['0004', 'Feather']) * b.s) });
  },
});
register('ADBE IRIS_WIPE', {
  whole: true, idle: (p) => p.num('Outer Radius') <= 0,
  draw: (b, p, env) => wipe(b, env, 'uniform vec2 centre, size1; uniform float count, turn, soft;', `vec2 d = at - centre; float s = 3.14159265 / count, a = mod(atan(d.x, -d.y) - turn, s * 2.); a = min(a, s * 2. - a); vec2 q = length(d) * vec2(cos(a), sin(a)), one = vec2(size1.x, 0), two = size1.y * vec2(cos(s), sin(s)), e = two - one;
      k = ((q.x - one.x) * e.y - (q.y - one.y) * e.x) / length(e) / soft + .5;`,
  { centre: pixel(b, p.point('Iris Center')), count: Math.max(3, p.num('Iris Points', 6)), size1: [p.num('Outer Radius') * b.s, Math.max(0.01, (p.flag('Use Inner Radius') ? p.num('Inner Radius') : p.num('Outer Radius') * Math.cos(Math.PI / Math.max(3, p.num('Iris Points', 6)))) * b.s)], turn: p.num('Rotation') * RAD, soft: Math.max(1, p.num('Feather') * b.s) }),
});
register('ADBE Block Dissolve', {
  idle: (p) => done(p) <= 0,
  draw(b, p, env) {
    const c = done(p);
    if (c >= 1) return env.pool.like(b);
    return wipe(b, env, 'uniform vec2 from, cell; uniform float gone, soft;', 'k = (hash(vec3(floor((at - from) / cell), 11)) - gone) / soft + 1.; if (soft < .01) k = k >= 1. ? 1. : 0.;', { from: pixel(b, env.frame.slice(0, 2)), cell: [Math.max(1, p.num(['0002', 'Block Width'], 1) * b.s), Math.max(1, p.num(['0003', 'Block Height'], 1) * b.s)], gone: c, soft: clamp(p.num(['0004', 'Feather']) / 100, 0.001, 1) });
  },
});
register('ADBE Gradient Wipe', {
  idle: (p) => done(p) <= 0,
  draw(b, p, env) {
    const layer = p.layer(['0003', 'Gradient Layer']), map = layer && env.picture(layer), soft = Math.max(0.004, p.share(['0002', 'Transition Softness'], 0, 100));
    const out = wipe(b, env, 'uniform float gone, soft, flip;', 'vec4 m = pick1(at); float g = grey(plain(m)) * m.a; if (flip > .5) g = 1. - g; k = (g - gone) / soft + 1.;', { gone: done(p) * (1 + soft), soft, flip: +p.flag(['0005', 'Invert Gradient']) }, ['source', map || 'source']);
    if (map) env.pool.give(map);
    return out;
  },
});
register('CC Scale Wipe', {
  whole: true, idle: (p) => Math.abs(p.num(['0001', 'Stretch'])) < 0.01,
  area: filled,
  draw: (b, p, env) => env.run(b, [{ body: 'uniform vec2 centre, way; uniform float pull; vec4 effect(vec2 at) { float d = dot(at - centre, way); return pick0(d > 0. ? at - way * (d - d / (1. + pull)) : at); }', uniforms: { centre: pixel(b, p.point(['0002', 'Center'])), way: direction(p.num(['0003', 'Direction'])), pull: Math.max(0, p.num('0001')) } }]),
});
