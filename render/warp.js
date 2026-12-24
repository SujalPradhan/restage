// Draws a buffer through one or more matrices. Several matrices are averaged, which gives motion blur and perspective in one step.
import { floats } from './gl.js';
import { flat3, invert3, multiply3, multiply } from './math.js';
import { corners } from './space.js';

export const MOST = 32;
const BODY = `uniform mat3 m[${MOST}]; uniform float count; vec4 effect(vec2 at) { vec4 sum = vec4(0); int n = int(count); for (int k = 0; k < ${MOST}; k++) { if (k >= n) break; mat3 h = m[k]; vec4 c = vec4(0); for (int i = 0; i < 4; i++) { vec3 q = vec3(at + vec2(float(i & 1) - .5, float(i >> 1) - .5) * .5, 1) * h; if (q.z > 0.) c += pick0(q.xy / q.z); } sum += c * .25; } return sum / count; }`;

// matrices: 3x3, from the space of `b` to the pixels of `out`'s surface.
export function warp(b, out, matrices, gl, pool) {
  const from = flat3([1 / b.s, 0, 0, 1 / b.s, b.x, b.y]), to = flat3([1, 0, 0, 1, -out.x, -out.y]), all = [], ways = [];
  for (const h of matrices.slice(0, MOST)) { const f = multiply3(multiply3(to, h), from), back = invert3(f); if (!back) continue; ways.push(f); const k = 1 / (Math.max(...back.map(Math.abs)) || 1); all.push(...back.map((v) => v * k)); }
  if (!ways.length) return;
  if (gl.ok) {
    while (all.length < MOST * 9) all.push(0);
    if (gl.run(b, out, [{ body: BODY, uniforms: { m: floats(all, 9), count: ways.length } }])) return;
  }
  const { ctx } = out;
  ctx.globalCompositeOperation = ways.length > 1 ? 'lighter' : 'source-over';
  ctx.globalAlpha = 1 / ways.length;
  for (const f of ways) mesh(ctx, b, f);
}

// Without WebGL a perspective picture is drawn as a net of small triangles.
function mesh(ctx, b, f) {
  if (Math.abs(f[6]) + Math.abs(f[7]) < 1e-9) { ctx.setTransform(f[0] / f[8], f[3] / f[8], f[1] / f[8], f[4] / f[8], f[2] / f[8], f[5] / f[8]); ctx.drawImage(b.canvas, 0, 0, b.w, b.h, 0, 0, b.w, b.h); return; }
  const N = 14, at = (x, y) => { const w = f[6] * x + f[7] * y + f[8]; return w > 1e-4 ? [(f[0] * x + f[1] * y + f[2]) / w, (f[3] * x + f[4] * y + f[5]) / w] : null; };
  if (!corners(f, [0, 0, b.w, b.h]).length) return;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const x0 = (b.w * i) / N, x1 = (b.w * (i + 1)) / N, y0 = (b.h * j) / N, y1 = (b.h * (j + 1)) / N, p = [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];
    if (p.some((q) => !q)) continue;
    for (const [a, c, d, flip] of [[p[0], p[1], p[3], false], [p[2], p[3], p[1], true]]) {
      const w = x1 - x0, h = y1 - y0, s = flip ? -1 : 1, m = [((c[0] - a[0]) / w) * s, ((c[1] - a[1]) / w) * s, ((d[0] - a[0]) / h) * s, ((d[1] - a[1]) / h) * s, a[0], a[1]], cx = (a[0] + c[0] + d[0]) / 3, cy = (a[1] + c[1] + d[1]) / 3;
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.beginPath();
      for (const q of [a, c, d]) { const l = Math.hypot(q[0] - cx, q[1] - cy) || 1; ctx.lineTo(q[0] + ((q[0] - cx) / l) * 0.6, q[1] + ((q[1] - cy) / l) * 0.6); }
      ctx.clip(); ctx.setTransform(...multiply(m, [1, 0, 0, 1, flip ? -x1 : -x0, flip ? -y1 : -y0])); ctx.drawImage(b.canvas, 0, 0, b.w, b.h, 0, 0, b.w, b.h); ctx.restore();
    }
  }
}
