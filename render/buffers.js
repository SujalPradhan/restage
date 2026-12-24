// Reusable drawing surfaces. A buffer shows the area [x, y, x + w / s, y + h / s] of some space at s pixels per unit.
import { empty } from './math.js';

const LARGEST = 4096, KEEP = 24;
const canvasOf = (w, h) => (typeof OffscreenCanvas === 'undefined' ? Object.assign(document.createElement('canvas'), { width: w, height: h }) : new OffscreenCanvas(w, h));
const step = (n) => Math.max(64, Math.ceil(n / 64) * 64);

export function createPool() {
  const free = [];
  let made = 0;
  return {
    get made() { return made; },
    // Returns null for an area with nothing in it.
    take(rect, s = 1) {
      if (!rect.every(Number.isFinite) || empty(rect)) return null;
      const w0 = rect[2] - rect[0], h0 = rect[3] - rect[1];
      s = Math.min(s, LARGEST / w0, LARGEST / h0);
      const w = Math.max(1, Math.ceil(w0 * s - 1e-3)), h = Math.max(1, Math.ceil(h0 * s - 1e-3)), W = step(w), H = step(h);
      let best = -1;
      free.forEach((c, n) => { if (c.width >= w && c.height >= h && c.width * c.height <= W * H * 2 && (best < 0 || c.width * c.height < free[best].width * free[best].height)) best = n; });
      let canvas;
      if (best >= 0) [canvas] = free.splice(best, 1); else { canvas = canvasOf(W, H); made++; }
      const ctx = canvas.getContext('2d');
      ctx.reset?.(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      if (!ctx.reset) { ctx.filter = 'none'; ctx.shadowColor = 'transparent'; }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return { canvas, ctx, x: rect[0], y: rect[1], w, h, s };
    },
    like(b) { return this.take([b.x, b.y, b.x + b.w / b.s, b.y + b.h / b.s], b.s); },
    give(b) { if (b?.canvas && !b.gone) { b.gone = true; if (free.length >= KEEP) free.shift(); free.push(b.canvas); } },
  };
}
// Matrix from the buffer's space to its pixels.
export const into = (b) => [b.s, 0, 0, b.s, -b.x * b.s, -b.y * b.s];
export const areaOf = (b) => [b.x, b.y, b.x + b.w / b.s, b.y + b.h / b.s];
// Draws a whole buffer onto another one that shows the same space.
export function stamp(ctx, b, to, alpha = 1, mode = 'source-over') {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = alpha; ctx.globalCompositeOperation = mode;
  const k = to.s / b.s;
  ctx.drawImage(b.canvas, 0, 0, b.w, b.h, (b.x - to.x) * to.s, (b.y - to.y) * to.s, b.w * k, b.h * k);
  ctx.restore();
}
