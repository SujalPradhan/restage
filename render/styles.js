// Layer styles: shadows, glows, overlays and outlines around the finished picture of a layer.
import { RAD, clamp, css, finite, rgba, vec } from './math.js';
import { silhouette, shadow, widen } from './effects/light.js';
import { combine } from './blend.js';
import { stamp } from './buffers.js';

const MODES = [null, 'normal', 'dissolve', 'darken', 'multiply', 'color-burn', 'linearBurn', 'darkerColor', 'lighten', 'screen', 'color-dodge', 'lighter', 'lighterColor', 'overlay', 'soft-light', 'hard-light', 'linearLight', 'vividLight', 'pinLight', 'hardMix', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'];
const BY_NUMBER = { 1: null, 5: 'multiply', 11: 'screen' };
const modeOf = (v) => (typeof v === 'string' ? (v === 'normal' ? null : v) : v in BY_NUMBER ? BY_NUMBER[v] : MODES[v] ?? null);
const settings = (style, get) => {
  const raw = (k) => { const p = style.params?.[k]; return p === undefined ? undefined : get(p && typeof p === 'object' && 'value' in p && 'type' in p ? p.value : p); };
  return { raw, num: (k, d = 0) => finite(raw(k), d), color: (k, d) => rgba(raw(k) ?? d), share: (k, d) => clamp(finite(raw(k), d) / 100) };
};

export function styleReach(styles, get) {
  let far = 0;
  for (const s of styles) {
    if (s.enabled === false) continue;
    const p = settings(s, get);
    if (s.type === 'dropShadow') far = Math.max(far, Math.abs(p.num('distance', 5)) + p.num('blur', 5) * 1.5);
    else if (s.type === 'outerGlow') far = Math.max(far, p.num('blur', 5) * 1.5);
    else if (s.type === 'stroke') far = Math.max(far, p.num('size', 3) + 1);
  }
  return Math.min(1500, far + (far ? 2 : 0));
}

export function applyStyles(b, styles, get, env) {
  const { pool, gl } = env, list = Object.fromEntries(styles.filter((s) => s.enabled !== false).map((s) => [s.type, settings(s, get)]));
  const plain = (out, f, mode = 'source-over', alpha = 1) => { const c = out.ctx; c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = mode; c.globalAlpha = alpha; f(c); c.restore(); };
  const lay = (out, pic, alpha, mode) => { const p = { ...pic, x: 0, y: 0, s: 1 }; combine(out.ctx, p, alpha, mode, pool, gl, env.note); };
  // Overlays on the layer itself, kept inside its outline.
  let face = null;
  const inside = (pic, alpha, mode) => { if (!face) { face = pool.like(b); plain(face, (c) => c.drawImage(b.canvas, 0, 0)); } plain(pic, (c) => c.drawImage(b.canvas, 0, 0, b.w, b.h, 0, 0, b.w, b.h), 'destination-in'); lay(face, pic, alpha, mode); pool.give(pic); };
  const g = list.gradientOverlay;
  if (g) {
    const stops = g.raw('gradient')?.stops ?? g.raw('gradient'), pic = pool.like(b), a = -g.num('angle', 90) * RAD, [x0, y0, x1, y1] = env.rect.map((v, n) => (v - (n % 2 ? b.y : b.x)) * b.s), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, k = g.num('scale', 100) / 100, r = ((Math.abs(Math.cos(a)) * (x1 - x0) + Math.abs(Math.sin(a)) * (y1 - y0)) / 2) * k;
    const o = vec(g.raw('offset'), [0, 0]), ox = cx + (o[0] / 100) * (x1 - x0), oy = cy + (o[1] / 100) * (y1 - y0), ink = g.num('type', 1) === 2 ? pic.ctx.createRadialGradient(ox, oy, 0, ox, oy, Math.max(1, r)) : pic.ctx.createLinearGradient(ox - Math.cos(a) * r, oy - Math.sin(a) * r, ox + Math.cos(a) * r, oy + Math.sin(a) * r);
    if (Array.isArray(stops) && stops.length) for (const s of stops.slice(0, 100)) { const at = clamp(finite(s.at)); ink.addColorStop(g.raw('reverse') ? 1 - at : at, css(rgba(s.color), clamp(finite(s.opacity, 1)))); } else { ink.addColorStop(0, '#000'); ink.addColorStop(1, '#fff'); }
    plain(pic, (c) => { c.fillStyle = ink; c.fillRect(0, 0, pic.w, pic.h); }); inside(pic, g.share('opacity', 100), modeOf(g.raw('mode')));
  }
  const o = list.colorOverlay;
  if (o) { const pic = pool.like(b); plain(pic, (c) => { c.fillStyle = css(o.color('color', '#ff0000')); c.fillRect(0, 0, pic.w, pic.h); }); inside(pic, o.share('opacity', 100), modeOf(o.raw('mode'))); }
  for (const [key, light] of [['innerGlow', true], ['innerShadow', false]]) {
    const p = list[key]; if (!p) continue;
    const hole = pool.like(b), a = p.num('localLightingAngle', 120) * RAD, d = light ? 0 : p.num('distance', 5) * b.s;
    plain(hole, (c) => { c.fillStyle = css(p.color('color', light ? '#ffffbe' : '#000000')); c.fillRect(0, 0, hole.w, hole.h); c.globalCompositeOperation = 'destination-out'; c.drawImage(b.canvas, 0, 0, b.w, b.h, -Math.cos(a) * d, Math.sin(a) * d, b.w, b.h); });
    const soft = env.blur(hole, p.num('blur', 5) * 0.4, p.num('blur', 5) * 0.4, true);
    if (soft) { pool.give(hole); inside(soft, p.share('opacity', 75), modeOf(p.raw('mode'))); } else inside(hole, p.share('opacity', 75), modeOf(p.raw('mode')));
  }
  if (list.satin) env.note('style:satin', 'The satin layer style is not drawn');
  if (list.patternOverlay) env.note('style:pattern', 'The pattern overlay layer style is not drawn');
  if (list.bevel) {
    const p = list.bevel, a = p.num('localLightingAngle', 120) * RAD, size = Math.max(1, p.num('blur', 5)), soft = env.blur(b, size * 0.4, size * 0.4, false);
    if (soft) {
      const out = env.run(face ?? b, [{ body: 'uniform vec2 way; uniform vec4 light, dark; uniform float gain; vec4 effect(vec2 at) { vec4 c = pick0(at); float k = (pick1(at + way).a - pick1(at - way).a) * gain; vec3 p = plain(c); float l = clamp(-k, 0., 1.) * light.a, d = clamp(k, 0., 1.) * dark.a; p = p + light.rgb * l - p * light.rgb * l; p = mix(p, p * dark.rgb, d); return vec4(p * c.a, c.a); }', inputs: ['source', soft], uniforms: { way: [Math.cos(a) * size * 0.5 * b.s, -Math.sin(a) * size * 0.5 * b.s], light: [...p.color('highlightColor', '#ffffff').slice(0, 3), p.share('highlightOpacity', 75)], dark: [...p.color('shadowColor', '#000000').slice(0, 3), p.share('shadowOpacity', 75)], gain: p.num('strengthRatio', 100) / 100 } }]);
      pool.give(soft); if (out) { if (face) pool.give(face); face = out; }
    }
  }
  const out = pool.like(b), whole = { x: out.x, y: out.y, s: out.s };
  const s = list.dropShadow, glow = list.outerGlow;
  if (s) {
    const a = s.num('localLightingAngle', 120) * RAD, d = s.num('distance', 5), sigma = s.num('blur', 5) * 0.4, spread = (s.num('chokeMatte', 0) / 100) * s.num('blur', 5);
    const pic = shadow(b, env, { color: s.color('color', '#000000'), alpha: 1, dx: -Math.cos(a) * d, dy: Math.sin(a) * d, sigma: sigma * (1 - s.num('chokeMatte', 0) / 100), spread, only: true });
    if (pic) { plain(pic, (c) => c.drawImage(b.canvas, 0, 0, b.w, b.h, 0, 0, b.w, b.h), 'destination-out'); lay(out, pic, s.share('opacity', 75), null); pool.give(pic); }
  }
  if (glow) {
    const size = glow.num('blur', 5), pic = shadow(b, env, { color: glow.color('color', '#ffffbe'), alpha: 1, dx: 0, dy: 0, sigma: size * 0.4 * (1 - glow.num('chokeMatte', 0) / 100), spread: (glow.num('chokeMatte', 0) / 100) * size, only: true });
    if (pic) { lay(out, pic, glow.share('opacity', 75), null); pool.give(pic); }
  }
  const line = list.stroke, size = line ? line.num('size', 3) : 0, style = line ? line.num('style', 1) : 1;
  if (line && size > 0 && style !== 2) { const pic = widen(b, env, style === 3 ? size / 2 : size, line.color('color', '#ff0000')); if (pic) { lay(out, pic, line.share('opacity', 100), null); pool.give(pic); } }
  stamp(out.ctx, face ?? b, whole);
  if (line && size > 0 && style !== 1) {
    const thin = widen(b, env, -(style === 3 ? size / 2 : size)), ink = silhouette(b, env, line.color('color', '#ff0000'));
    if (thin) { plain(ink, (c) => c.drawImage(thin.canvas, 0, 0, b.w, b.h, 0, 0, b.w, b.h), 'destination-out'); pool.give(thin); lay(out, ink, line.share('opacity', 100), modeOf(line.raw('mode'))); }
    pool.give(ink);
  }
  if (face) pool.give(face);
  return out;
}
