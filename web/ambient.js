import { $, calm } from './dom.js';
// Canvases this size stay on the GPU; much smaller ones make every draw wait for a readback.
// Lets the colours of the current picture settle softly into the room behind the glass.
const ctx = $('#ambient').getContext('2d');
let source = null, until = 0, timer = 0;
const tick = () => {
  timer = 0;
  if (!source || document.hidden) return;
  ctx.globalAlpha = calm() ? 1 : 0.14;
  try { ctx.drawImage(source, 0, 0, 320, 200); } catch { return; }
  if (!calm() && performance.now() < until) timer = setTimeout(tick, 90);
};
export function ambient(canvas) { source = canvas; until = performance.now() + 2600; if (!timer) tick(); }
