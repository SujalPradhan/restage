// Ways to combine two pictures: canvas modes where they exist, small programs for the rest.
import { stamp } from './buffers.js';

const CANVAS = new Set(['multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity', 'lighter']);
const CLOSE = { normal: 'source-over', dissolve: 'source-over', dancingDissolve: 'source-over', alphaAdd: 'lighter', luminescentPremul: 'source-over', classicDifference: 'difference', classicColorBurn: 'color-burn', classicColorDodge: 'color-dodge', stencilAlpha: 'destination-in', silhouetteAlpha: 'destination-out' };
const OWN = {
  linearBurn: ['max(b + s - 1., 0.)', 'multiply'], linearLight: ['clamp(b + 2. * s - 1., 0., 1.)', 'hard-light'], subtract: ['max(b - s, 0.)', 'difference'], divide: ['min(b / max(s, vec3(.0039)), 1.)', 'color-dodge'],
  vividLight: ['mix(1. - min((1. - b) / max(2. * s, vec3(.0039)), 1.), min(b / max(2. - 2. * s, vec3(.0039)), 1.), step(.5, s))', 'hard-light'],
  pinLight: ['mix(min(b, 2. * s), max(b, 2. * s - 1.), step(.5, s))', 'hard-light'], hardMix: ['step(1., b + s)', 'hard-light'],
  lighterColor: ['grey(s) > grey(b) ? s : b', 'lighten'], darkerColor: ['grey(s) < grey(b) ? s : b', 'darken'],
};
const LUMA = { stencilLuma: 'destination-in', silhouetteLuma: 'destination-out' };

export const nativeMode = (blend) => (!blend ? 'source-over' : CANVAS.has(blend) ? blend : CLOSE[blend] ?? null);
export const cutsBelow = (blend) => /^(stencil|silhouette)/.test(blend ?? '');

const GREY = 'vec4 effect(vec2 at) { vec4 c = pick0(at); float a = grey(c.rgb); return vec4(a); }';
export function toLuma(b, pool, gl) {
  const out = pool.like(b);
  if (gl.run(b, out, [{ body: GREY }])) return out;
  const c = out.ctx; c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(b.canvas, 0, 0);
  try { const d = c.getImageData(0, 0, out.w, out.h), p = d.data; for (let n = 0; n < p.length; n += 4) { p[n + 3] = ((p[n] * 0.299 + p[n + 1] * 0.587 + p[n + 2] * 0.114) * p[n + 3]) / 255; } c.putImageData(d, 0, 0); } catch { /* The picture keeps its own edges. */ }
  return out;
}

// Puts buffer `b`, which lies on the pixels of `ctx`, onto it.
export function combine(ctx, b, alpha, blend, pool, gl, note) {
  const to = { x: 0, y: 0, s: 1 };
  if (LUMA[blend]) { const l = toLuma(b, pool, gl); stamp(ctx, l, to, alpha, LUMA[blend]); pool.give(l); return; }
  const mode = nativeMode(blend);
  if (mode) return stamp(ctx, b, to, alpha, mode);
  const own = OWN[blend];
  if (!own) { note?.(`blend:${blend}`, `The blending mode "${blend}" is drawn as normal`); return stamp(ctx, b, to, alpha); }
  const under = pool.like(b), out = pool.like(b);
  under.ctx.drawImage(ctx.canvas, b.x, b.y, b.w, b.h, 0, 0, b.w, b.h);
  const ok = gl.run(b, out, [{ body: `uniform float alpha; vec4 effect(vec2 at) { vec4 S = pick0(at) * alpha, B = pick1(at); vec3 s = plain(S), b = plain(B); vec3 r = ${own[0]}; return vec4(S.rgb * (1. - B.a) + B.rgb * (1. - S.a) + r * S.a * B.a, S.a + B.a - S.a * B.a); }`, inputs: ['source', under], uniforms: { alpha } }]);
  if (ok) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.beginPath(); ctx.rect(b.x, b.y, b.w, b.h); ctx.clip(); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'copy'; ctx.drawImage(out.canvas, 0, 0, b.w, b.h, b.x, b.y, b.w, b.h); ctx.restore(); } else stamp(ctx, b, to, alpha, own[1]);
  pool.give(under); pool.give(out);
}
