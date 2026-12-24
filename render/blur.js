// Soft blurs of a buffer. The blur is a bell curve with a spread given in layer pixels.
import { into, areaOf } from './buffers.js';

const LINE = `uniform vec2 way; uniform float sigma, hold; vec4 at0(vec2 p) { return hold > .5 ? edge0(p) : pick0(p); }
vec4 effect(vec2 at) { vec4 sum = at0(at); float all = 1.; for (int n = 1; n < 20; n += 2) { float a = float(n), b = a + 1.; if (a > sigma * 3.2) break; float u = exp(-a * a / (2. * sigma * sigma)), v = exp(-b * b / (2. * sigma * sigma)), w = u + v, d = (a * u + b * v) / max(w, 1e-9); sum += (at0(at + way * d) + at0(at - way * d)) * w; all += 2. * w; } return sum / all; }`;
const FIT = 'uniform vec2 by; uniform float hold; vec4 at0(vec2 p) { return hold > .5 ? edge0(p) : pick0(p); } vec4 effect(vec2 at) { vec2 p = at * by; vec2 d = max(by * .25, vec2(0)); if (by.x <= 1. && by.y <= 1.) return at0(p); return (at0(p + d) + at0(p - d) + at0(p + vec2(d.x, -d.y)) + at0(p + vec2(-d.x, d.y))) * .25; }';

let filters;
const hasFilter = (ctx) => (filters ??= 'filter' in ctx);

export function createBlur(pool, gl, note) {
  return function blur(b, x, y, repeat = false) {
    const sx = Math.min(600, Math.max(0, x * b.s)), sy = Math.min(600, Math.max(0, y * b.s));
    if (sx < 0.1 && sy < 0.1) return null;
    const out = pool.like(b);
    if (gl.ok) {
      const passes = [], hold = +repeat;
      let w = b.w, h = b.h, kx = sx, ky = sy;
      while ((kx > 5 || ky > 5) && passes.length < 8) {
        const nw = kx > 5 ? Math.max(1, Math.ceil(w / 2)) : w, nh = ky > 5 ? Math.max(1, Math.ceil(h / 2)) : h;
        passes.push({ body: FIT, uniforms: { by: [kx > 5 ? 2 : 1, ky > 5 ? 2 : 1], hold }, w: nw, h: nh });
        if (kx > 5) kx /= 2; if (ky > 5) ky /= 2;
        w = nw; h = nh;
      }
      if (kx >= 0.1) passes.push({ body: LINE, uniforms: { way: [1, 0], sigma: kx, hold }, w, h });
      if (ky >= 0.1) passes.push({ body: LINE, uniforms: { way: [0, 1], sigma: ky, hold }, w, h });
      const fx = kx / (sx || 1), fy = ky / (sy || 1);
      if (w !== b.w || h !== b.h) passes.push({ body: FIT, uniforms: { by: [sx ? fx : 1, sy ? fy : 1], hold: 1 }, w: b.w, h: b.h });
      if (gl.run(b, out, passes)) return out;
    }
    const c = out.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    if (hasFilter(c)) {
      c.filter = `blur(${((sx + sy) / 2).toFixed(2)}px)`; c.drawImage(b.canvas, 0, 0, b.w, b.h, 0, 0, b.w, b.h); c.filter = 'none';
      if (Math.abs(sx - sy) > 1) note?.('blur-way', 'Blurs in one direction only are drawn in both');
      return out;
    }
    // Shrinks and enlarges again where neither WebGL nor canvas filters exist.
    const k = 1 / (1 + Math.max(sx, sy) * 1.6), small = pool.take(areaOf(b), b.s * k);
    small.ctx.setTransform(...into(small)); small.ctx.imageSmoothingQuality = 'high'; small.ctx.drawImage(b.canvas, 0, 0, b.w, b.h, b.x, b.y, b.w / b.s, b.h / b.s);
    c.imageSmoothingQuality = 'high'; c.drawImage(small.canvas, 0, 0, small.w, small.h, 0, 0, b.w, b.h);
    pool.give(small);
    note?.('blur-rough', 'Blurs are drawn roughly in this browser');
    return out;
  };
}
