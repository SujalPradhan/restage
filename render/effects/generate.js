import { register } from './registry.js';
import { RAD, clamp, join } from '../math.js';
import { MEET } from './noise.js';

export const pixel = (b, [x, y]) => [(x - b.x) * b.s, (y - b.y) * b.s];
// For effects that reach past what the layer holds. Those that draw a pattern keep to its bounds.
export const filled = (p, r, env) => join(r, env.frame);
const ink = (c) => c.slice(0, 3);
const paint = (b, env, declare, code, uniforms) => env.run(b, [{ body: `${declare}\nvec4 effect(vec2 at) { ${code} }`, uniforms }]);

register('ADBE Ramp', {
  draw(b, p, env) {
    const from = pixel(b, p.point(['0001', 'Start of Ramp'])), to = pixel(b, p.point(['0003', 'End of Ramp']));
    return paint(b, env, 'uniform vec4 line; uniform vec3 one, two; uniform vec2 home; uniform float round, scatter, keep;', `vec4 c = pick0(at); if (c.a <= 0.) return vec4(0); vec2 d = line.zw - line.xy; float l = max(length(d), .01), k = round > .5 ? length(at - line.xy) / l : dot(at - line.xy, d) / (l * l);
      k = clamp(k + (hash(vec3(floor(at + home), 3)) - .5) * scatter / l, 0., 1.); return vec4(mix(mix(one, two, k), plain(c), keep) * c.a, c.a);`,
    { line: [...from, ...to], home: [Math.round(b.x * b.s), Math.round(b.y * b.s)], one: ink(p.color(['0002', 'Start Color'])), two: ink(p.color(['0004', 'End Color'], '#ffffff')), round: +(p.num(['0005', 'Ramp Shape'], 1) === 2), scatter: p.num(['0006', 'Ramp Scatter']) * b.s, keep: p.share(['0007', 'Blend With Original'], 0, 1) });
  },
});

const corners = ([x0, y0, x1, y1]) => [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => [x + (x0 + x1 - 2 * x) * 0.1, y + (y0 + y1 - 2 * y) * 0.1]);
register('ADBE 4ColorGradient', {
  draw(b, p, env) {
    const at = corners(env.frame), u = { opacity: p.share(['0013', 'Opacity'], 100, 100), mode: p.num(['0014', 'Blending Mode'], 1), power: 1 + 100 / Math.max(5, p.num(['0009', 'Blend'], 100)), noisy: p.share(['0010', 'Jitter'], 0, 100) };
    ['#ffff00', '#00ff00', '#ff00ff', '#0000ff'].forEach((c, n) => { u[`p${n}`] = pixel(b, p.point(`Point ${n + 1}`, at[n])); u[`c${n}`] = ink(p.color(`Color ${n + 1}`, c)); });
    return paint(b, env, `uniform vec2 p0, p1, p2, p3; uniform vec3 c0, c1, c2, c3; uniform float opacity, mode, power, noisy; ${MEET}`, `vec4 c = pick0(at); if (c.a <= 0.) return vec4(0); vec4 w = 1. / pow(vec4(length(at - p0), length(at - p1), length(at - p2), length(at - p3)) + 1., vec4(power)); w /= w.x + w.y + w.z + w.w;
      vec3 g = c0 * w.x + c1 * w.y + c2 * w.z + c3 * w.w + (hash(vec3(at, 5)) - .5) * noisy * .2, q = plain(c); return vec4(mix(q, meet(q, clamp(g, 0., 1.), mode), opacity) * c.a, c.a);`, u);
  },
});

// A straight beam between two points. Length and Time choose the part of the line that shows, both from 0 to 1.
register('ADBE Laser', {
  draw(b, p, env) {
    const from = pixel(b, p.point(['0001', 'Starting Point'])), to = pixel(b, p.point(['0002', 'Ending Point'])), long = p.share(['0003', 'Length'], 0.25, 1), head = p.share(['0004', 'Time'], 0.5, 1) * (1 + long), outer = p.color(['0009', 'Outside Color'], '#ff1919');
    return paint(b, env, 'uniform vec4 line, two; uniform vec3 one; uniform vec2 part, wide; uniform float soft, over;', `vec2 d = line.zw - line.xy; float l = length(d); if (l < .01 || part.y <= part.x) return over > .5 ? pick0(at) : vec4(0); vec2 u = d / l, q = at - line.xy; float x = dot(q, u) / l, y = abs(dot(q, vec2(-u.y, u.x)));
      float half_ = mix(wide.x, wide.y, clamp(x, 0., 1.)) * .5, a = clamp((min(x - part.x, part.y - x)) * l + .5, 0., 1.) * clamp(half_ - y + .5, 0., 1.), k = soft <= .001 ? 0. : smoothstep(1. - soft, 1., y / max(half_, .001));
      vec4 beam = vec4(mix(one, two.rgb, k), 1.) * a * mix(1., two.a * (1. - k * .6), step(.001, k)); vec4 c = over > .5 ? pick0(at) : vec4(0); return beam + c * (1. - beam.a);`,
    { line: [...from, ...to], part: [Math.max(0, head - long), Math.min(1, head)], wide: [p.num(['0005', 'Starting Thickness'], 5) * b.s, p.num(['0006', 'Ending Thickness'], 10) * b.s], soft: p.share(['0007', 'Softness'], 0.5, 1), one: ink(p.color(['0008', 'Inside Color'], '#ffffff')), two: outer, over: +p.flag(['0011', 'Composite On Original']) });
  },
});

const cellsOf = (b, p, size) => {
  const anchor = p.point(['0001', 'Anchor']), kind = p.num(['0002', 'Size From'], 1), corner = p.point(['0003', 'Corner']), w = p.num(['0004', 'Width'], size), h = kind === 2 ? w : p.num(['0005', 'Height'], size);
  return { from: pixel(b, anchor), cell: (kind === 1 ? [Math.abs(corner[0] - anchor[0]), Math.abs(corner[1] - anchor[1])] : [w, h]).map((v) => Math.max(1, v * b.s)) };
};
const ON_TOP = 'vec4 c = pick0(at); vec3 q = plain(c); if (mode < 1.5) return vec4(tint * k, k); float a = mode < 2.5 ? c.a + k - c.a * k : c.a; return mode < 2.5 ? vec4(mix(c.rgb, tint, k), a) : vec4(mix(q, meet(q, tint, mode), k) * a, a);';
const topping = (p) => ({ tint: ink(p.color('Color', '#ffffff')), alpha: p.share('Opacity', 100, 100), mode: p.num(['Blending Mode', 'Transfer Mode'], 1) });
register('ADBE Grid', {
  draw: (b, p, env) => paint(b, env, `uniform vec2 from, cell; uniform vec3 tint; uniform float border, alpha, mode, flip; ${MEET}`, `vec2 e = abs(mod(at - from + cell * .5, cell) - cell * .5); float k = 1. - clamp(min(e.x, e.y) - border * .5 + .5, 0., 1.); if (flip > .5) k = 1. - k; k *= alpha; ${ON_TOP}`,
    { ...cellsOf(b, p, 100), border: p.num('Border', 5) * b.s, flip: +p.flag('Invert Grid'), ...topping(p) }),
});
register('ADBE Checkerboard', {
  draw: (b, p, env) => paint(b, env, `uniform vec2 from, cell; uniform vec3 tint; uniform float alpha, mode; ${MEET}`, `vec2 e = floor((at - from) / cell); float k = mod(e.x + e.y, 2.) < .5 ? alpha : 0.; ${ON_TOP}`, { ...cellsOf(b, p, 50), ...topping(p) }),
});
register('ADBE Circle', {
  draw(b, p, env) {
    const r = p.num('Radius', 75) * b.s, edge = p.num('Edge', 1), e = p.num(['Edge Radius', 'Thickness'], 10) * b.s, inner = edge === 1 ? 0 : edge === 2 ? e : Math.max(0, r - e), side = p.num('Feather Outer Edge') * b.s, inside = p.num('Feather Inner Edge') * b.s;
    return paint(b, env, `uniform vec2 centre, rim, soft; uniform vec3 tint; uniform float alpha, mode, flip; ${MEET}`, `float d = length(at - centre), k = clamp((rim.y - d) / soft.y + .5, 0., 1.) * (rim.x <= 0. ? 1. : clamp((d - rim.x) / soft.x + .5, 0., 1.)); if (flip > .5) k = 1. - k; k *= alpha; ${ON_TOP}`,
      { centre: pixel(b, p.point('Center')), rim: [inner, r], soft: [Math.max(1, inside), Math.max(1, side)], flip: +p.flag('Invert Circle'), ...topping(p) });
  },
});

// A bright core, a ring and a line of ghosts through the middle of the frame.
register('ADBE Lens Flare', {
  idle: (p) => p.num(['0002', 'Flare Brightness'], 100) <= 0,
  draw(b, p, env) {
    const [x0, y0, x1, y1] = env.frame, middle = pixel(b, [(x0 + x1) / 2, (y0 + y1) / 2]), kind = p.num(['0004', 'Lens Type'], 1), size = Math.min(x1 - x0, y1 - y0) * b.s * [1, 0.7, 0.85][clamp(kind - 1, 0, 2)];
    return paint(b, env, 'uniform vec2 core, middle; uniform float span, power, keep; float spot(vec2 at, vec2 c, float r) { return smoothstep(r, r * .7, length(at - c)); }', `vec4 c = pick0(at); if (c.a <= 0.) return vec4(0); vec2 q = (at - core) / span, way = middle - core; float d = length(q), a = atan(q.y, q.x);
      float glow = .035 / (d * d * 14. + .03) + exp(-d * 7.) * .55, rays = pow(abs(sin(a * 7. + 1.3)) * .6 + abs(sin(a * 13.)) * .4, 6.) * exp(-d * 5.) * .7; float ring = exp(-pow((d - .33) * 42., 2.)) * .28;
      vec3 f = vec3(1., .86, .68) * (glow + rays) + vec3(.9, .35, .2) * ring; f += vec3(.25, .5, .3) * .16 * spot(at, core + way * .55, span * .05) + vec3(.6, .35, .2) * .14 * spot(at, core + way * 1.35, span * .085) + vec3(.2, .35, .7) * .15 * spot(at, core + way * 1.7, span * .04) + vec3(.5, .3, .6) * .12 * spot(at, core + way * 2.1, span * .13);
      vec3 p = plain(c), g = clamp(f * power, 0., 1.); return vec4(mix(p + g - p * g, p, keep) * c.a, c.a);`,
    { core: pixel(b, p.point(['0001', 'Flare Center'], [x0 + (x1 - x0) * 0.4, y0 + (y1 - y0) * 0.4])), middle, span: size, power: p.num('0002', 100) / 100, keep: p.share(['0003', 'Blend With Original'], 0, 100) });
  },
});

register('ADBE Eyedropper Fill', { draw: (b, p, env) => paint(b, env, 'uniform vec3 tint; uniform float keep;', 'vec4 c = pick0(at); return vec4(mix(tint, plain(c), keep) * c.a, c.a);', { tint: ink(p.color('Color')), keep: p.share('Blend With Original', 0, 100) }) });
register('CC Light Sweep', {
  draw(b, p, env) {
    const a = p.num('Direction', -30) * RAD, way = [Math.cos(a), Math.sin(a)];
    return paint(b, env, 'uniform vec2 centre, way; uniform vec3 tint; uniform float wide, power, kind, over;', 'vec4 c = pick0(at); float d = abs(dot(at - centre, way)) / wide, k = kind < 1.5 ? clamp(1. - d, 0., 1.) : kind < 2.5 ? smoothstep(1., 0., d) : exp(-d * 3.); k *= power; if (over > 2.5) return vec4(tint * k * c.a, k * c.a); return vec4(min(c.rgb + tint * k * c.a, vec3(c.a)), c.a);',
      { centre: pixel(b, p.point('Center')), way, wide: Math.max(1, p.num('Width', 50) * b.s), power: p.num('Sweep Intensity', 50) / 100, kind: p.num('Shape', 2), tint: ink(p.color('Light Color', '#ffffff')), over: p.num('Light Reception', 1) });
  },
});
