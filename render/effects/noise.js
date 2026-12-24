import { register } from './registry.js';
import { RAD, clamp } from '../math.js';

// The way an effect's own picture meets the layer, numbered as in its Blending Mode menu. The layer keeps its outline.
export const MEET = `vec3 meet(vec3 under, vec3 over, float mode) { vec3 a = under, b = over;
  if (mode < 2.5) return b; if (mode < 3.5) return min(a + b, vec3(1)); if (mode < 4.5) return a * b; if (mode < 5.5) return a + b - a * b;
  if (mode < 6.5) return mix(2. * a * b, 1. - 2. * (1. - a) * (1. - b), step(.5, a)); if (mode < 7.5) return mix(2. * a * b + a * a * (1. - 2. * b), sqrt(a) * (2. * b - 1.) + 2. * a * (1. - b), step(.5, b)); if (mode < 8.5) return mix(2. * a * b, 1. - 2. * (1. - a) * (1. - b), step(.5, b));
  if (mode < 9.5) return min(a / max(1. - b, 1e-3), vec3(1)); if (mode < 10.5) return 1. - min((1. - a) / max(b, 1e-3), vec3(1)); if (mode < 11.5) return min(a, b); if (mode < 12.5) return max(a, b); if (mode < 13.5) return abs(a - b); if (mode < 14.5) return a + b - 2. * a * b; return b; }`;

const FRACTAL = `uniform vec4 map, turn, sub; uniform vec2 size1, off; uniform float kind, grain, invert, contrast, brightness, overflow, detail, share, phase, seed, opacity, mode;
${MEET}
float cell(vec2 p, float z) {
  if (grain < 1.5) { vec3 i = vec3(floor(p), floor(z) + seed); return mix(hash(i), hash(i + vec3(0, 0, 1)), smoothstep(0., 1., z - floor(z))); }
  vec3 q = vec3(p, z), i = floor(q), f = q - i, k = grain < 2.5 ? f : grain < 3.5 ? f * f * (3. - 2. * f) : f * f * f * (f * (f * 6. - 15.) + 10.); i.z += seed;
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), k.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), k.x), k.y), mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), k.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), k.x), k.y), k.z);
}
float layerOf(vec2 p, float z) {
  float v = cell(p, z) - .5;
  if (kind == 2. || kind == 3. || kind == 4.) { v = abs(v) * 2.; return kind == 4. ? sqrt(v) * .8 - .5 : kind == 2. ? v * v - .25 : v * .9 - .4; }
  if (kind == 8.) return max(v, cell(p + 41.3, z) - .5); if (kind == 11.) return .35 - abs(v) * 1.8; if (kind == 16. || kind == 17.) return .4 - sqrt(abs(v)) * 1.1;
  return v;
}
vec4 effect(vec2 at) {
  vec4 c = pick0(at); if (c.a <= 0.) return vec4(0);
  vec2 p = at / map.z + map.xy - off; p = vec2(p.x * turn.x + p.y * turn.y, -p.x * turn.y + p.y * turn.x) / size1;
  float sum = 0., all = 0., w = 1., z = phase;
  for (int n = 0; n < 20; n++) {
    float on = clamp(detail - float(n), 0., 1.); if (on <= 0.) break;
    vec2 q = p;
    if (kind == 7. || kind == 9. || kind == 10.) q += vec2(noise(vec3(p * .7 + 9.1, z + seed)), noise(vec3(p * .7 + 27.9, z + seed))) * (kind == 9. ? 2.4 : 1.2);
    if (kind == 17.) q.x *= .15;
    sum += layerOf(q, z) * w * on; all += w * on; w *= share; z = z * 1.3 + 13.7;
    p = vec2(p.x * sub.x + p.y * sub.y, -p.x * sub.y + p.y * sub.x) / sub.zw + 3.17; if (grain > 1.5) p = vec2(p.x * .8 - p.y * .6, p.x * .6 + p.y * .8);
  }
  float v = 2. * sum / all * contrast + .5 + brightness; if (invert > .5) v = 1. - v;
  if (overflow < 1.5 || overflow > 3.5) v = clamp(v, 0., 1.); else if (overflow < 2.5) v = .5 + .5 * tanh((v - .5) * 2.); else v = abs(mod(v + 1., 2.) - 1.);
  vec3 q = plain(c); return vec4(mix(q, meet(q, vec3(v), mode), opacity) * c.a, c.a); }`;

const NAMES = { kind: ['0001', 'Fractal Type'], grain: ['0002', 'Noise Type'] };
register(['ADBE Fractal Noise', 'ADBE AIF Perlin Noise 3D'], {
  whole: true,
  draw(b, p, env) {
    const all = p.num(['0010', 'Scale'], 100), even = p.flag(['0009', 'Uniform Scaling'], true), side = (own, name) => Math.max(0.5, Math.abs(even ? all : p.num([own, name], 100)));
    const [x0, y0, x1, y1] = env.frame, [ox, oy] = p.point(['0013', 'Offset Turbulence'], [(x0 + x1) / 2, (y0 + y1) / 2]), a = p.num(['0008', 'Rotation']) * RAD, r = p.num(['0019', 'Sub Rotation']) * RAD, step = clamp(p.num(['0018', 'Sub Scaling'], 56), 10, 1000) / 100;
    const cycle = p.flag(['0025', 'Cycle Evolution']) ? Math.max(1, p.num(['0026', 'Cycle (in Revolutions)'], 1)) * 360 : 0, evolution = p.num(['0023', 'Evolution']);
    return env.run(b, [{ body: FRACTAL, uniforms: {
      map: [b.x, b.y, b.s, 0], off: [ox, oy], turn: [Math.cos(a), Math.sin(a), 0, 0], size1: [side('0011', 'Scale Width'), side('0012', 'Scale Height')], sub: [Math.cos(r), Math.sin(r), step, step],
      kind: p.num(NAMES.kind, 1), grain: p.num(NAMES.grain, 3), invert: +p.flag(['0003', 'Invert']), contrast: p.num(['0004', 'Contrast'], 100) / 100, brightness: p.num(['0005', 'Brightness']) / 100, overflow: p.num(['0006', 'Overflow'], 4),
      detail: clamp(p.num(['0015', 'Complexity'], 6), 1, 20), share: clamp(p.num(['0017', 'Sub Influence (%)'], 70) / 100, 0, 5), phase: (cycle ? evolution % cycle : evolution) / 90, seed: Math.floor(Math.abs(p.num(['0027', 'Random Seed'])) % 9973), opacity: p.share(['0029', 'Opacity'], 100, 100), mode: p.num(['0030', 'Blending Mode'], 1),
    } }]);
  },
});

const CELLS = `uniform vec4 map; uniform vec2 off; uniform float kind, invert, contrast, overflow, spread, span, phase, seed;
vec4 effect(vec2 at) {
  vec4 c = pick0(at); if (c.a <= 0.) return vec4(0);
  vec2 p = (at / map.z + map.xy - off) / span, i = floor(p); float one = 9., two = 9., tone = 0.;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec2 g = i + vec2(x, y); vec3 k = vec3(g, seed); float a = hash(k + 5.) * 6.2831853 + phase * (hash(k + 9.) > .5 ? 1. : -1.), r = hash(k + 3.) * .5;
    float d = length(g + .5 + vec2(cos(a), sin(a)) * r * spread - p); if (d < one) { two = one; one = d; tone = hash(k + 7.); } else if (d < two) two = d; }
  float v = kind == 1. ? 1. - one * one * 1.6 : kind == 2. || kind == 8. ? clamp(one * 1.1, 0., 1.) * .5 + tone * .5 : kind == 3. || kind == 4. || kind == 9. || kind == 10. ? tone : kind == 5. || kind == 11. ? tone * .7 + one * .3 : kind == 6. ? clamp((two - one) * 1.6, 0., 1.) : kind == 12. ? mix(one, tone, .5) : .5 + .5 * cos(one * 6.2831853);
  v = (v - .5) * contrast + .5; if (invert > .5) v = 1. - v;
  v = overflow == 3. ? abs(mod(v + 1., 2.) - 1.) : overflow == 2. ? .5 + .5 * tanh((v - .5) * 2.) : clamp(v, 0., 1.); return vec4(vec3(v) * c.a, c.a); }`;
register('ADBE Cell Pattern', {
  whole: true,
  draw(b, p, env) {
    const [ox, oy] = p.point(['0007', 'Offset']);
    return env.run(b, [{ body: CELLS, uniforms: { map: [b.x, b.y, b.s, 0], off: [ox, oy], kind: p.num(['0001', 'Cell Pattern'], 1), invert: +p.flag(['0002', 'Invert']), contrast: p.num(['0003', 'Contrast', 'Contextual Slider', 'Sharpness'], 100) / 100, overflow: p.num(['0004', 'Overflow'], 1), spread: clamp(p.num(['0005', 'Disperse'], 1), 0, 1.5), span: Math.max(1, p.num(['0006', 'Size'], 60)), phase: p.num(['0013', 'Evolution']) * RAD, seed: Math.abs(p.num(['0017', 'Random Seed'])) % 9973 } }]);
  },
});

// Grain that changes every frame.
const GRAIN = `uniform vec4 clock; uniform float amount, colour, keep; vec4 effect(vec2 at) { vec4 c = pick0(at); vec3 k = vec3(floor((at + clock.yz) / clock.w), clock.x); vec3 n = vec3(hash(k), hash(k + vec3(0, 0, 101)), hash(k + vec3(0, 0, 211))) * 2. - 1.; if (colour < .5) n = n.rrr; vec3 v = plain(c) + n * amount; return vec4((keep > .5 ? clamp(v, 0., 1.) : fract(v)) * c.a, c.a); }`;
register(['ADBE Noise', 'ADBE Noise2'], {
  idle: (p) => p.num(['0001', 'Amount of Noise']) <= 0,
  draw: (b, p, env) => env.run(b, [{ body: GRAIN, uniforms: { clock: [Math.round(env.t * (env.fps || 30)) % 9973, Math.round(b.x * b.s), Math.round(b.y * b.s), Math.max(1, b.s)], amount: p.share(['0001', 'Amount of Noise'], 0, 100), colour: +p.flag(['0002', 'Noise Type', 'Use Color Noise'], true), keep: +p.flag(['0003', 'Clipping', 'Clip Result Values'], true) } }]),
});
