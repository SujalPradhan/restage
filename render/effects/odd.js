import { register } from './registry.js';
import { RAD, clamp } from '../math.js';
import { MEET } from './noise.js';
import { pixel, filled } from './generate.js';

register('ADBE Posterize Time', {
  time: (p, t) => { const fps = p.num(['0001', 'Frame Rate'], 24); return fps > 0 ? Math.floor(t * fps + 1e-4) / fps : t; },
  idle: () => true,
});

// Puts the untouched layer back over, or under, what the earlier effects made of it.
register('CC Composite', {
  draw(b, p, env) {
    const first = env.at?.(env.t), kind = p.num(['0002', 'Composite Original'], 1), alpha = p.share(['0001', 'Opacity'], 100, 100);
    if (!first) return b;
    const out = env.run(b, [{ body: `uniform float alpha, kind, inside; ${MEET} vec4 effect(vec2 at) { vec4 c = pick0(at), o = pick1(at) * alpha; if (kind == 2.) return c + o * (1. - c.a); if (inside > .5) o *= c.a; if (kind < 3.5) return o + c * (1. - o.a);
      vec3 q = plain(c); return vec4(mix(q, meet(q, plain(o), kind - 1.), o.a) * c.a, c.a) + o * (1. - c.a); }`, inputs: ['source', first], uniforms: { alpha, kind, inside: +p.flag(['0003', 'RGB Only']) } }]);
    env.pool.give(first);
    return out;
  },
});

// Two views side by side, or in red and cyan.
register(['ADBE 3D Glasses2', 'ADBE 3D Glasses'], {
  whole: true, area: filled,
  draw(b, p, env) {
    const left = p.layer(['0001', 'Left View']), right = p.layer(['0002', 'Right View']), one = left && env.picture(left), two = right && env.picture(right), [x0, , x1] = env.frame;
    const view = p.num(['0005', '3D View'], 1), far = p.num(['0003', 'Scene Convergence', 'Convergence Offset']) * b.s * (p.num(['0008', 'Units'], 1) === 2 ? (x1 - x0) / 100 : 1) * (p.flag(['0004', 'Swap Left-Right']) ? -1 : 1), drop = p.num(['0007', 'Vertical Alignment']) * b.s;
    const inks = view === 4 || view === 6 ? [0, 1, 0] : view === 5 || view === 7 ? [0, 0, 1] : [0, 1, 1];
    const out = env.run(b, [{ body: `uniform vec4 frame; uniform vec3 inks; uniform vec2 far; uniform float view, calm; vec4 effect(vec2 at) {
      if (view < 1.5) { vec2 q = (at - frame.xy) / frame.zw; bool second = q.x > .5; q.x = fract(q.x * 2.); vec2 s = frame.xy + q * frame.zw; return second ? pick2(s - far) : pick1(s + far); }
      if (view < 2.5) { vec2 q = (at - frame.xy) / frame.zw; bool second = q.y > .5; q.y = fract(q.y * 2.); vec2 s = frame.xy + q * frame.zw; return second ? pick2(s - far) : pick1(s + far); }
      vec4 l = pick1(at + far), r = pick2(at - far); if (view < 3.5) return mod(floor(at.y), 2.) < 1. ? l : r;
      vec4 l2 = vec4(mix(l.rgb, vec3(grey(l.rgb)), calm), l.a), r2 = vec4(mix(r.rgb, vec3(grey(r.rgb)), calm), r.a); return vec4(l2.r, r2.g * inks.g, r2.b * inks.b, max(l.a, r.a)); }`,
    inputs: ['source', one || 'source', two || one || 'source'], uniforms: { frame: [...pixel(b, env.frame.slice(0, 2)), (x1 - x0) * b.s, (env.frame[3] - env.frame[1]) * b.s], inks, far: [far, drop], view, calm: view > 3.5 && view < 8 ? 1 : clamp(p.num(['0006', 'Balance']) / 100, 0, 1) } }]);
    if (one) env.pool.give(one);
    if (two) env.pool.give(two);
    return out;
  },
});

const OPERATORS = { 1: 'lighter', 2: 'lighten', 3: 'darken', 4: 'screen', 5: 'destination-over', 6: 'source-over', 7: 'source-over' };
register('ADBE Echo', {
  whole: true, area: filled, idle: (p) => p.num('Number Of Echoes', 1) < 1,
  draw(b, p, env) {
    const step = p.num(['0001', 'Echo Time (seconds)'], -1 / 30), count = clamp(Math.round(p.num(['0002', 'Number Of Echoes'], 1)), 0, 30), first = p.share(['0003', 'Starting Intensity'], 1, 1), fade = p.share(['0004', 'Decay'], 1, 1), way = p.num(['0005', 'Echo Operator'], 1);
    if (!env.at) return b;
    const out = env.pool.like(b), order = Array.from({ length: count + 1 }, (_, n) => n);
    if (way === 6) order.reverse();
    out.ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (const n of order) {
      const e = n ? env.at(env.t + n * step) : b;
      if (!e) continue;
      out.ctx.globalCompositeOperation = OPERATORS[way] ?? 'source-over'; out.ctx.globalAlpha = first * fade ** n;
      out.ctx.drawImage(e.canvas, 0, 0, e.w, e.h, (e.x - b.x) * b.s, (e.y - b.y) * b.s, (e.w / e.s) * b.s, (e.h / e.s) * b.s);
      if (n) env.pool.give(e);
    }
    return out;
  },
});

register('CC Sphere', {
  whole: true, area: (p, r, env) => { const [x, y] = p.point(['0007', 'Offset'], [(env.frame[0] + env.frame[2]) / 2, (env.frame[1] + env.frame[3]) / 2]), d = p.num(['0006', 'Radius'], 200); return [x - d, y - d, x + d, y + d]; },
  draw(b, p, env) {
    const [x0, y0, x1, y1] = env.frame, a = [['0002', 'Rotation X'], ['0003', 'Rotation Y'], ['0004', 'Rotation Z']].map((id) => p.num(id) * RAD), l = p.num(['0013', 'Light Direction'], -60) * RAD, h = (p.num(['0012', 'Light Height'], 40) / 100) * (Math.PI / 2);
    return env.run(b, [{ body: `uniform vec4 frame; uniform vec3 turn, light, tint, gloss; uniform vec2 centre; uniform float radius, side;
      vec3 spin(vec3 v) { float s = sin(-turn.z), c = cos(turn.z); v.xy = vec2(v.x * c - v.y * s, v.x * s + v.y * c); s = sin(-turn.y); c = cos(turn.y); v.xz = vec2(v.x * c + v.z * s, -v.x * s + v.z * c); s = sin(-turn.x); c = cos(turn.x); v.yz = vec2(v.y * c - v.z * s, v.y * s + v.z * c); return v; }
      vec4 look(vec3 n) { vec3 v = spin(n); vec2 u = vec2(fract(atan(v.x, v.z) / 6.2831853 + .5), acos(clamp(-v.y, -1., 1.)) / 3.14159265); vec4 c = pick0(frame.xy + u * frame.zw); float d = max(0., dot(n, light)), g = pow(max(0., dot(reflect(-light, n), vec3(0, 0, 1))), 18.) * gloss.z; return vec4(clamp(c.rgb * (gloss.x + gloss.y * d) * tint + g * c.a, 0., 1.), c.a); }
      vec4 effect(vec2 at) { vec2 q = (at - centre) / radius; float r = dot(q, q), e = clamp((1. - sqrt(r)) * radius + .5, 0., 1.); if (e <= 0.) return vec4(0); float z = sqrt(max(0., 1. - r)); vec4 front = side == 3. ? vec4(0) : look(vec3(q, z)), back = side == 2. ? vec4(0) : look(vec3(q, -z)); return (front + back * (1. - front.a)) * e; }`,
    uniforms: { frame: [...pixel(b, [x0, y0]), (x1 - x0) * b.s, (y1 - y0) * b.s], centre: pixel(b, p.point(['0007', 'Offset'], [(x0 + x1) / 2, (y0 + y1) / 2])), radius: Math.max(1, p.num(['0006', 'Radius'], 200) * b.s), turn: a, side: p.num(['0008', 'Render'], 1), tint: p.color(['0011', 'Light Color'], '#ffffff').slice(0, 3).map((c) => (c * p.num(['0010', 'Light Intensity'], 100)) / 100), light: [Math.sin(l) * Math.cos(h), -Math.cos(l) * Math.cos(h), Math.sin(h)], gloss: [p.num(['0016', 'Ambient'], 10) / 100, p.num(['0017', 'Diffuse'], 100) / 100, p.num(['0018', 'Specular'], 10) / 100] } }]);
  },
});
register('ADBE FreePin3', { draw: (b, p, env) => { env.note('puppet', 'Puppet pins are drawn without the bend'); return b; } });
