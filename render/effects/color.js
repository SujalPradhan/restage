import { register } from './registry.js';
import { css, clamp } from '../math.js';

const paint = (b, p, color, alpha) => { const { ctx } = b; ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-atop'; ctx.globalAlpha = alpha; ctx.fillStyle = css(color.slice(0, 3)); ctx.fillRect(0, 0, b.w, b.h); ctx.restore(); return b; };
// A colour change given as a program for one pixel: vec3 change(vec3 c, vec2 at).
const recolor = (b, env, code, uniforms, declare = '') => env.run(b, [{ body: `${declare}\nvec3 change(vec3 c, vec2 at) { ${code} }\nvec4 effect(vec2 at) { vec4 c = edge0(at); return c.a > 0. ? vec4(clamp(change(c.rgb / c.a, at), 0., 1.) * c.a, c.a) : c; }`, uniforms }]);

register('ADBE Fill', {
  tint: (p) => (p.share(['0005', 'Opacity'], 1, 1) > 0.999 && !p.flag('0006') ? p.color(['0002', 'Color'], '#ff0000') : null),
  // The strength of the colour is the strength of the whole layer.
  draw(b, p) {
    paint(b, p, p.color(['0002', 'Color'], '#ff0000'), 1);
    const { ctx } = b; ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'destination-in'; ctx.globalAlpha = p.share(['0005', 'Opacity'], 1, 1); ctx.fillRect(0, 0, b.w, b.h); ctx.restore();
    return b;
  },
});
register('ADBE Tint', {
  idle: (p) => p.share(['0003', 'Amount to Tint'], 100, 100) <= 0,
  draw: (b, p, env) => recolor(b, env, 'return mix(c, mix(dark, light, grey(c)), amount);', { dark: p.color('0001').slice(0, 3), light: p.color('0002', '#ffffff').slice(0, 3), amount: p.share('0003', 100, 100) }, 'uniform vec3 dark, light; uniform float amount;'),
});
register('ADBE Tritone', {
  draw: (b, p, env) => recolor(b, env, 'float g = grey(c); return mix(g > .5 ? mix(mid, light, g * 2. - 1.) : mix(dark, mid, g * 2.), c, keep);', { light: p.color(['0001', 'Highlights'], '#ffffff').slice(0, 3), mid: p.color(['0002', 'Midtones'], '#7f643f').slice(0, 3), dark: p.color(['0003', 'Shadows']).slice(0, 3), keep: p.share(['0004', 'Blend With Original'], 0, 100) }, 'uniform vec3 dark, mid, light; uniform float keep;'),
});
register('ADBE Invert', {
  draw(b, p, env) {
    const channel = p.num('0001', 1), keep = p.share('0002', 0, 100);
    if (channel === 16) return env.run(b, [{ body: 'uniform float keep; vec4 effect(vec2 at) { vec4 c = edge0(at); float a = mix(1. - c.a, c.a, keep); return vec4(plain(c) * a, a); }', uniforms: { keep } }]);
    return recolor(b, env, 'return mix(mix(c, 1. - c, which), c, keep);', { which: channel === 2 ? [1, 0, 0] : channel === 3 ? [0, 1, 0] : channel === 4 ? [0, 0, 1] : [1, 1, 1], keep }, 'uniform vec3 which; uniform float keep;');
  },
});

// Smooth curve through points from 0 to 255, sampled 33 times.
function curveTable(points) {
  const p = (points ?? []).filter((q) => Array.isArray(q)).map(([x, y]) => [x / 255, y / 255]).sort((a, b) => a[0] - b[0]);
  if (p.length < 2) return Array.from({ length: 33 }, (_, k) => k / 32);
  const n = p.length, d = p.slice(1).map((q, k) => (q[1] - p[k][1]) / Math.max(1e-4, q[0] - p[k][0])), m = p.map((_, k) => (k === 0 ? d[0] : k === n - 1 ? d[n - 2] : (d[k - 1] + d[k]) / 2));
  return Array.from({ length: 33 }, (_, k) => {
    const x = k / 32; if (x <= p[0][0]) return p[0][1]; if (x >= p[n - 1][0]) return p[n - 1][1];
    let i = 0; while (p[i + 1][0] < x) i++;
    const h = p[i + 1][0] - p[i][0], u = (x - p[i][0]) / Math.max(1e-4, h), u2 = u * u, u3 = u2 * u;
    return clamp((2 * u3 - 3 * u2 + 1) * p[i][1] + (u3 - 2 * u2 + u) * h * m[i] + (3 * u2 - 2 * u3) * p[i + 1][1] + (u3 - u2) * h * m[i + 1]);
  });
}
const TABLES = 'uniform float rgb[33], red[33], green[33], blue[33];\n#define LOOK(t, x) mix(t[int(floor((x) * 32.))], t[min(32, int(floor((x) * 32.)) + 1)], fract((x) * 32.))';
const list = (a) => { const f = new Float32Array(a); f.size = 1; return f; };
register('ADBE CurvesCustom', {
  draw(b, p, env) {
    const v = p.raw(['0001', 'Curves']), c = Array.isArray(v) ? v : [v?.rgb, v?.red, v?.green, v?.blue];
    return recolor(b, env, 'c = clamp(c, 0., 1.); c = vec3(LOOK(rgb, c.r), LOOK(rgb, c.g), LOOK(rgb, c.b)); return vec3(LOOK(red, c.r), LOOK(green, c.g), LOOK(blue, c.b));', { rgb: list(curveTable(c[0])), red: list(curveTable(c[1])), green: list(curveTable(c[2])), blue: list(curveTable(c[3])) }, TABLES);
  },
});
const LEVELS = 'return mix(low, high, pow(clamp((c - from) / max(to - from, vec3(.001)), 0., 1.), 1. / max(power, vec3(.01))));';
register(['ADBE Pro Levels2', 'ADBE Pro Levels', 'ADBE Easy Levels2', 'ADBE Easy Levels'], {
  draw(b, p, env) {
    const unit = (v) => (Math.abs(v) > 1.5 ? v / 255 : v), channel = p.num('Channel:', 1), hit = (d) => (channel === 1 ? 1 : +(channel === d + 2));
    const read = (name, d) => [0, 1, 2].map((k) => (hit(k) ? (name === 'Gamma' ? p.num(name, d) : unit(p.num(name, d))) : d));
    return recolor(b, env, LEVELS, { from: read('Input Black', 0), to: read('Input White', 1), power: read('Gamma', 1), low: read('Output Black', 0), high: read('Output White', 1) }, 'uniform vec3 from, to, power, low, high;');
  },
});
const HSL = `vec3 toHsl(vec3 c) { float a = max(c.r, max(c.g, c.b)), b = min(c.r, min(c.g, c.b)), l = (a + b) / 2., d = a - b; if (d < 1e-5) return vec3(0, 0, l); float s = l > .5 ? d / (2. - a - b) : d / (a + b), h = a == c.r ? (c.g - c.b) / d + (c.g < c.b ? 6. : 0.) : a == c.g ? (c.b - c.r) / d + 2. : (c.r - c.g) / d + 4.; return vec3(h / 6., s, l); }
float part(float p, float q, float t) { t = fract(t); return t < 1. / 6. ? p + (q - p) * 6. * t : t < .5 ? q : t < 2. / 3. ? p + (q - p) * (2. / 3. - t) * 6. : p; }
vec3 toRgb(vec3 h) { if (h.y <= 0.) return vec3(h.z); float q = h.z < .5 ? h.z * (1. + h.y) : h.z + h.y - h.z * h.y, p = 2. * h.z - q; return vec3(part(p, q, h.x + 1. / 3.), part(p, q, h.x), part(p, q, h.x - 1. / 3.)); }`;
register('ADBE HUE SATURATION', {
  draw(b, p, env) {
    const on = p.flag(['0007', 'Colorize']), h = p.num(on ? '0008' : '0004') / 360, s = p.num(on ? '0009' : '0005', on ? 25 : 0) / 100, l = p.num(on ? '0010' : '0006') / 100;
    return recolor(b, env, `vec3 h = toHsl(c); if (on > .5) h = vec3(fract(move.x), move.y, h.z); else { h.x = fract(h.x + move.x); h.y = clamp(move.y > 0. ? h.y / max(1. - move.y, .01) : h.y * (1. + move.y), 0., 1.); } vec3 r = toRgb(h); return move.z > 0. ? mix(r, vec3(1), move.z) : r * (1. + move.z);`, { on: +on, move: [h, s, l] }, `uniform float on; uniform vec3 move; ${HSL}`);
  },
});
register(['ADBE Brightness & Contrast 2', 'ADBE Brightness & Contrast'], {
  draw: (b, p, env) => recolor(b, env, 'return (c + light - .5) * gain + .5;', { light: p.num(['0001', 'Brightness']) / 255, gain: Math.max(0, 1 + p.num(['0002', 'Contrast']) / 100) ** 1.2 }, 'uniform float light, gain;'),
});
register(['ADBE Exposure2', 'ADBE Exposure'], {
  draw(b, p, env) {
    const single = p.num('0001', 1) === 1, read = (own, master, d) => (single ? [0, 0, 0].map(() => p.num(master, d)) : own.map((id) => p.num(id, d)));
    return recolor(b, env, 'c = pow(c, vec3(2.2)) * exp2(stops) + shift; return pow(pow(max(c, 0.), vec3(1. / 2.2)), 1. / max(power, vec3(.01)));', { stops: read(['0008', '0013', '0018'], '0003', 0), shift: read(['0009', '0014', '0019'], '0004', 0), power: read(['0010', '0015', '0020'], '0005', 1) }, 'uniform vec3 stops, shift, power;');
  },
});
register('ADBE Lumetri', {
  draw(b, p, env) {
    const n = (name, d = 0) => p.num(name, d) / 100;
    return recolor(b, env, `c = pow(c, vec3(2.2)) * exp2(stops) * (1. + vec3(warm * .3, tone * -.15, warm * -.3)); c = pow(max(c, 0.), vec3(1. / 2.2)); float g = grey(c);
      c += (hi * smoothstep(.4, 1., g) + lo * (1. - smoothstep(0., .6, g))) * .25 + white * .2 * g * g + black * .2 * (1. - g) * (1. - g); c = (c - .5) * (1. + gain * .6) + .5; g = grey(c); c = mix(vec3(g), c, many); float d = 1. - (max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b))); return mix(vec3(g), c, 1. + rich * d * .6);`, {
      stops: p.num('Exposure'), warm: n('Temperature'), tone: n('Tint'), hi: n('Highlights'), lo: n('Shadows'), white: n('Whites'), black: n('Blacks'), gain: n('Contrast'), many: n('Saturation', 100), rich: n('Vibrance'),
    }, 'uniform float stops, warm, tone, hi, lo, white, black, gain, many, rich;');
  },
});
register('ADBE Black&White', { draw: (b, p, env) => recolor(b, env, 'return mix(vec3(grey(c)), grey(c) * tint * 1.4, on);', { tint: p.color('Tint Color', '#e1d3b3').slice(0, 3), on: +p.flag('Tint:') }, 'uniform vec3 tint; uniform float on;') });
register('ADBE Color Balance (HLS)', { draw: (b, p, env) => recolor(b, env, 'vec3 h = toHsl(c); return toRgb(vec3(fract(h.x + move.x), clamp(h.y * (1. + move.z), 0., 1.), clamp(h.z + move.y, 0., 1.)));', { move: [p.num('0001') / 360, p.num('0002') / 100, p.num('0003') / 100] }, `uniform vec3 move; ${HSL}`) });
register('ADBE Threshold2', { draw: (b, p, env) => recolor(b, env, 'return vec3(step(level, grey(c)));', { level: p.num('0001', 127) / 255 }, 'uniform float level;') });
register(['ADBE Posterize'], { draw: (b, p, env) => recolor(b, env, 'return floor(c * levels) / max(1., levels - 1.);', { levels: clamp(p.num('0001', 7), 2, 255) }, 'uniform float levels;') });
register('ADBE Broadcast Colors', { idle: () => true });
export { recolor, HSL };
