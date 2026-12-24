import { register } from './registry.js';
import { RAD } from '../math.js';

// After Effects blur amounts are about three times the spread of the matching bell curve.
export const SPREAD = 0.3;
const ways = (d) => [d === 2 ? 1 : d === 3 ? 0 : 1, d === 3 ? 1 : d === 2 ? 0 : 1];
const soft = (amount, dimension, repeat, k = SPREAD) => ({
  idle: (p) => p.num(amount) <= 0.05,
  grow: (p) => (repeat(p) ? 0 : p.num(amount) * k * 3),
  draw(b, p, env) { const s = p.num(amount) * k, [x, y] = ways(p.num(dimension, 1)); return env.blur(b, s * x, s * y, repeat(p)); },
});
register(['ADBE Gaussian Blur 2', 'ADBE Gaussian Blur'], soft(['0001', 'Blurriness'], ['0002', 'Blur Dimensions'], (p) => p.flag('0003')));
register('ADBE Fast Blur', soft(['0001', 'Blurriness'], ['0002', 'Blur Dimensions'], (p) => p.flag('0003')));
register('ADBE Box Blur2', soft(['0001', 'Blur Radius'], ['0003', 'Blur Dimensions'], (p) => p.flag('0004'), 0.58));
register('ADBE Camera Lens Blur', soft(['0001', 'Blur Radius'], 'none', (p) => p.flag('Repeat Edge Pixels'), 0.5));
register(['ADBE Bilateral', 'ADBE Smart Blur'], soft(['0001', 'Radius'], 'none', () => true, 0.12));

const LINE = 'uniform vec2 way; vec4 effect(vec2 at) { vec4 sum = vec4(0); float n = 0.; for (int k = 0; k < 48; k++) { float x = (float(k) + .5) / 48. * 2. - 1.; sum += pick0(at + way * x); } return sum / 48.; }';
register('ADBE Motion Blur', {
  idle: (p) => p.num(['0002', 'Blur Length']) < 0.1,
  grow: (p) => { const a = p.num('0001') * RAD, d = p.num('0002'); return [Math.abs(Math.sin(a)) * d, Math.abs(Math.cos(a)) * d]; },
  draw(b, p, env) {
    const a = p.num('0001') * RAD, d = p.num('0002') * b.s, way = [Math.sin(a) * d, -Math.cos(a) * d];
    // The second pass fills the gaps between the samples of the first.
    return env.run(b, [{ body: LINE, uniforms: { way } }, { body: LINE, uniforms: { way: way.map((v) => v / 48) } }]);
  },
});

const TURN = `uniform vec2 centre; uniform float amount, kind; vec4 effect(vec2 at) { vec4 sum = vec4(0); vec2 d = at - centre;
  for (int k = 0; k < 64; k++) { float x = (float(k) + .5) / 64.; if (kind > .5) sum += pick0(centre + d * (1. - amount * x)); else { float a = amount * (x - .5), s = sin(a), c = cos(a); sum += pick0(centre + vec2(d.x * c - d.y * s, d.x * s + d.y * c)); } } return sum / 64.; }`;
const around = (read) => ({
  whole: true, idle: (p) => Math.abs(read(p).amount) < 1e-3,
  area: (p, r, env) => (read(p).zoom ? env.frame : [Math.min(r[0], env.frame[0]), Math.min(r[1], env.frame[1]), Math.max(r[2], env.frame[2]), Math.max(r[3], env.frame[3])]),
  draw(b, p, env) { const { centre, amount, zoom } = read(p); return env.run(b, [{ body: TURN, uniforms: { centre: [(centre[0] - b.x) * b.s, (centre[1] - b.y) * b.s], amount, kind: +zoom } }]); },
});
register('ADBE Radial Blur', around((p) => { const zoom = p.num(['0003', 'Type'], 1) === 2, a = p.num(['0001', 'Amount'], 10); return { zoom, amount: zoom ? a / 200 : a * RAD, centre: p.point(['0002', 'Center']) }; }));
register('CC Radial Blur', around((p) => { const type = p.num('0001', 1), zoom = type <= 3, a = p.num('0002'); return { zoom, amount: zoom ? a / 200 : a * RAD, centre: p.point('0004') }; }));
register('CC Radial Fast Blur', around((p) => ({ zoom: true, amount: p.num(['0002', 'Amount'], 50) / 100, centre: p.point(['0001', 'Center']) })));

register(['ADBE Sharpen', 'ADBE Unsharp Mask2', 'ADBE Unsharp Mask'], {
  idle: (p) => p.num('0001') <= 0,
  draw: (b, p, env) => env.run(b, [{ body: 'uniform float amount; vec4 effect(vec2 at) { vec4 c = edge0(at), s = edge0(at + vec2(1, 0)) + edge0(at - vec2(1, 0)) + edge0(at + vec2(0, 1)) + edge0(at - vec2(0, 1)); return vec4(clamp(c.rgb + (c.rgb * 4. - s.rgb) * amount, vec3(0), vec3(c.a)), c.a); }', uniforms: { amount: Math.min(2, p.num('0001') / 100) } }]),
});
