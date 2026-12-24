import { register } from './registry.js';
import { RAD, clamp, join } from '../math.js';
import { pixel } from './generate.js';

// Edges are percentages of the frame. Zoom stretches what is left over the whole frame.
const edges = (p) => [['0001', 'Left'], ['0002', 'Top'], ['0003', 'Right'], ['0004', 'Bottom']].map((id) => p.share(id, 0, 100));
register('ADBE AECrop', {
  whole: true, idle: (p) => edges(p).every((v) => v <= 0),
  draw(b, p, env) {
    const [left, top, right, bottom] = edges(p), [x0, y0, x1, y1] = env.frame, w = x1 - x0, h = y1 - y0, feather = Math.max(0, p.num(['0006', 'Edge Feather'])) * b.s;
    if (left + right >= 1 || top + bottom >= 1) return env.pool.like(b);
    const from = pixel(b, [x0 + w * left, y0 + h * top]), to = pixel(b, [x1 - w * right, y1 - h * bottom]), zoom = p.flag(['0005', 'Zoom']);
    if (!zoom && !feather) {
      // A side that is not cropped keeps whatever lies past the frame.
      const x = left > 0 ? from[0] : 0, y = top > 0 ? from[1] : 0, r = right > 0 ? to[0] : b.w, d = bottom > 0 ? to[1] : b.h, { ctx } = b;
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.fillStyle = '#000'; ctx.globalCompositeOperation = 'destination-in'; ctx.fillRect(x, y, Math.max(0, r - x), Math.max(0, d - y)); ctx.restore();
      return b;
    }
    return env.run(b, [{ body: `uniform vec4 left_, frame, cut; uniform float soft, zoom;
      vec4 effect(vec2 at) { vec2 q = zoom > .5 ? left_.xy + (at - frame.xy) / frame.zw * (left_.zw - left_.xy) : at; vec4 d = vec4(q - left_.xy, left_.zw - q), k = clamp(d / soft + (soft > 1. ? 0. : .5), 0., 1.); k = mix(vec4(1), k, cut); return pick0(q) * k.x * k.y * k.z * k.w; }`,
    uniforms: { left_: [...from, ...to], frame: [...pixel(b, [x0, y0]), w * b.s, h * b.s], cut: [left, top, right, bottom].map((v) => +(v > 0)), soft: Math.max(1, feather), zoom: +zoom } }]);
  },
});

// The layer as a card turned about its middle. The eye stands one frame diagonal away.
function card(p, env) {
  const [x0, y0, x1, y1] = env.frame, a = p.num(['0001', 'Swivel']) * RAD, t = p.num(['0002', 'Tilt']) * RAD, eye = Math.hypot(x1 - x0, y1 - y0);
  return { eye, back: Math.max(-0.95, p.num(['0003', 'Distance to Image']) / 100) * eye, middle: [(x0 + x1) / 2, (y0 + y1) / 2], across: [Math.cos(a), Math.sin(t) * Math.sin(a), -Math.cos(t) * Math.sin(a)], down: [0, Math.cos(t), Math.sin(t)] };
}
register('ADBE Basic 3D', {
  whole: true, idle: (p) => !(p.num('0001') % 360) && !(p.num('0002') % 360) && !p.num('0003'),
  area(p, r, env) {
    const { eye, back, middle, across, down } = card(p, env), [x0, y0, x1, y1] = env.frame, w = x1 - x0, h = y1 - y0, limit = [x0 - w, y0 - h, x1 + w, y1 + h];
    let out = null;
    for (const [cx, cy] of [[r[0], r[1]], [r[2], r[1]], [r[0], r[3]], [r[2], r[3]]]) {
      const u = cx - middle[0], v = cy - middle[1], k = eye / Math.max(eye * 0.05, eye + back + across[2] * u + down[2] * v), x = middle[0] + (across[0] * u + down[0] * v) * k, y = middle[1] + (across[1] * u + down[1] * v) * k;
      out = join(out, [x, y, x, y]);
    }
    return [clamp(out[0], limit[0], limit[2]) - 1, clamp(out[1], limit[1], limit[3]) - 1, clamp(out[2], limit[0], limit[2]) + 1, clamp(out[3], limit[1], limit[3]) + 1];
  },
  draw(b, p, env) {
    const { eye, back, middle, across, down } = card(p, env);
    return env.run(b, [{ body: `uniform vec3 across, down; uniform vec2 middle; uniform float eye, back, shine;
      vec4 effect(vec2 at) { vec2 q = at - middle; vec2 a = eye * across.xy - q * across.z, d = eye * down.xy - q * down.z, r = q * (eye + back); float n = a.x * d.y - a.y * d.x; if (abs(n) < 1e-4 * eye * eye) return vec4(0);
        vec2 u = vec2(r.x * d.y - r.y * d.x, a.x * r.y - a.y * r.x) / n; if (eye + back + across.z * u.x + down.z * u.y <= 0.) return vec4(0); vec4 c = pick0(middle + u);
        vec3 face = normalize(cross(across, down)); float g = shine * pow(max(0., dot(reflect(normalize(vec3(q, eye)), face), normalize(vec3(-.4, -.5, -1.)))), 24.); return vec4(min(c.rgb + g * c.a, vec3(c.a)), c.a); }`,
    uniforms: { across, down, middle: pixel(b, middle), eye: eye * b.s, back: back * b.s, shine: p.flag(['0004', 'Specular Highlight']) ? 0.6 : 0 } }]);
  },
});

const SUMS = `uniform vec3 on; uniform float kind, over, keep;
vec3 bits(vec3 a, vec3 b) { uvec3 x = uvec3(a * 255. + .5), y = uvec3(clamp(b, 0., 1.) * 255. + .5); return vec3(kind < 6.5 ? x & y : kind < 7.5 ? x | y : x ^ y) / 255.; }
vec3 sum(vec3 a, vec3 b) { if (kind < 1.5) return b; if (kind < 2.5) return a + b; if (kind < 3.5) return a - b; if (kind < 4.5) return a * b; if (kind < 5.5) return abs(a - b); if (kind < 8.5) return bits(a, b); if (kind < 9.5) return max(a, b); if (kind < 10.5) return min(a, b); return a + b - a * b; }`;
register('ADBE Compound Arithmetic', {
  idle: (p) => p.num(['0006', 'Blend With Original']) >= 100,
  draw(b, p, env) {
    const layer = p.layer(['0001', 'Second Source Layer']), other = layer && env.picture(layer), kind = p.num(['0002', 'Operator'], 1), channels = p.num(['0003', 'Operate on Channels'], 1);
    if (!other) return b;
    if (kind > 1) env.note('approx', 'Compound Arithmetic is drawn with the nearest matching operator');
    const out = env.run(b, [{ body: `${SUMS} vec4 effect(vec2 at) { vec4 c = pick0(at), o = pick1(at); vec3 q = plain(c), v = sum(q, on.y > .5 ? vec3(o.a) : plain(o)); float a = on.y > .5 ? sum(vec3(c.a), vec3(o.a)).r : c.a; if (over > 1.5 && over < 2.5) { v = fract(v); a = fract(a); } v = clamp(v, 0., 1.); a = clamp(a, 0., 1.);
      if (on.x < .5) v = q; if (on.z < .5) a = c.a; return mix(vec4(v * a, a), c, keep); }`, inputs: ['source', other], uniforms: { on: channels === 2 ? [1, 0, 1] : channels === 3 ? [0, 1, 1] : [1, 0, 0], kind, over: p.num(['0004', 'Overflow Behavior'], 1), keep: p.share(['0006', 'Blend With Original'], 0, 100) } }]);
    env.pool.give(other);
    return out;
  },
});
