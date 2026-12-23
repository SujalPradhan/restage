// Turns scene.json into a list of sections in 1920x1080 coordinates.
import { DOTS } from './motifs.js';

const W = 1920, H = 1080;
const still = (v) => (Array.isArray(v) && v[0] && typeof v[0] === 'object' ? v[v.length - 1].v : v);
const moves = (v) => Array.isArray(v) && v[0] && typeof v[0] === 'object';
const place = (m = {}) => ({ x: still(m.position ?? [0.5, 0.5])[0] * W, y: still(m.position ?? [0.5, 0.5])[1] * H, s: still(m.scale ?? 100) / 100, r: ((m.rotation ?? 0) * Math.PI) / 180 });
const WEIGHT = { ExtraLight: 200, Light: 300, Regular: 400, Medium: 500, SemiBold: 600, Bold: 700, Black: 900 };

// Keyed position as an offset from rest plus a 0..1 progress curve with the original easing.
function slide(motion, start) {
  const p = motion?.position;
  if (!moves(p)) return null;
  const a = p[0].v, b = p[p.length - 1].v;
  return { dx: (a[0] - b[0]) * W, dy: (a[1] - b[1]) * H, keys: p.map((k, i) => ({ ...k, t: k.t + start, v: i ? 1 : 0 })) };
}
const shift = (keys, by) => (moves(keys) ? keys.map((k) => ({ ...k, t: k.t + by })) : keys);
const boxOf = (c) => { const s = c.shapes[0], m = place(c.motion); return { x: m.x + (s.x - W / 2) * m.s, y: m.y + (s.y - H / 2) * m.s, w: s.w * m.s, h: s.h * m.s, stroke: (s.stroke ?? 0) * m.s, pill: s.type === 'pill' }; };

function readSection(all, name) {
  const S = { tints: [], dots: [], boxes: [], lines: [], trios: [], ticks: [], hairlines: [], groupScale: null };
  const walk = (seq, dx, dy, t0, wrap) => {
    const clips = [...all[seq].clips].sort((a, b) => a.track - b.track);
    const mask = clips.find((c) => c.kind === 'adjustment')?.crop;
    const clip = mask && { x0: dx + (W * (mask.left ?? 0)) / 100, y0: dy + (H * (mask.top ?? 0)) / 100, x1: dx + W * (1 - (mask.right ?? 0) / 100), y1: dy + H * (1 - (mask.bottom ?? 0) / 100) };
    for (const c of clips) {
      const m = place(c.motion), t = t0 + c.start;
      const alpha = shift(c.opacity, t0) ?? wrap.alpha;
      if (c.kind === 'sequence') {
        if (c.ref.startsWith('Nested Shot')) S.fade = c.opacity && [c.opacity, all[c.ref].clips[0].opacity];
        else if (c.ref.startsWith('Nested Logo')) S.logo = { x: m.x, y: m.y, small: m.s < 1 };
        else walk(c.ref, dx + m.x - W / 2, dy + m.y - H / 2, t - (c.in ?? 0), { alpha, slide: slide(c.motion, t0) ?? wrap.slide, clip: clip ?? wrap.clip, open: c.crop ? { left: shift(c.crop.left, t0), right: shift(c.crop.right, t0) } : wrap.open, grow: moves(c.motion?.scale) ? shift(c.motion.scale, t0) : wrap.grow, wide: wrap.wide || !!c.crop });
      } else if (c.kind === 'matte') {
        const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => { const x = (a * W * m.s) / 2, y = (b * H * m.s) / 2; return [m.x + x * Math.cos(m.r) - y * Math.sin(m.r), m.y + x * Math.sin(m.r) + y * Math.cos(m.r)]; });
        S.tints.push({ pts, alpha: (c.opacity ?? 100) / 100 });
      } else if (c.kind === 'title') {
        const b = boxOf(c); b.x += dx; b.y += dy;
        if (c.name === 'Square') { const r = c.ramps.find((q) => q.fromColor !== '#8af3f2') ?? c.ramps[0]; S.panel = { ...b, g: [m.x + (r.from[0] - 0.5) * W * m.s, m.y + (r.from[1] - 0.5) * H * m.s, m.x + (r.to[0] - 0.5) * W * m.s, m.y + (r.to[1] - 0.5) * H * m.s] }; }
        else if (b.pill) S.pill = { ...b, open: wrap.open, grow: wrap.grow, start: t };
        else if (b.w > 1500) S.frame = { ...b, start: t, wipe: c.wipe && { keys: shift(c.wipe.completion, t0), angle: c.wipe.angle } };
        else S.boxes.push({ ...b, slide: slide(c.motion, t0), clip: clip ?? wrap.clip });
      } else if (c.kind === 'graphic' && c.text) {
        const q = c.text, line = { x: dx + q.position[0] * W + m.x - W / 2, y: dy + q.position[1] * H + m.y - H / 2, size: q.size, align: q.align, weight: WEIGHT[q.font.split('-')[1]] ?? 400, slide: slide(c.motion, t0) ?? wrap.slide, clip: clip ?? wrap.clip, alpha, start: t, sample: q.text };
        if (q.size < 30) S.body = line; else if (wrap.wide) S.caption = { ...line }; else S.lines.push(line);
      } else if (c.kind === 'video') {
        const v = { start: t, end: t0 + c.end, from: c.in ?? 0, speed: c.speed ?? 1, alpha: shift(c.opacity, t0) };
        if (c.file === 'Glitch.mp4') S.dots.push({ x: m.x + (DOTS.y - H / 2) * m.s, y: m.y - (DOTS.x + (DOTS.rows - 1) * DOTS.step - W / 2) * m.s, s: m.s, ...v });
        else if (c.file.startsWith('Lines')) S.hairlines.push({ file: c.file, ...v });
        else {
          const list = c.file.startsWith('Check') ? S.ticks : S.trios, x = dx + m.x, y = dy + m.y;
          let spot = list.find((g) => Math.abs(g.x - x) < 2 && Math.abs(g.y - y) < 2);
          if (!spot) list.push((spot = { x, y, s: m.s, clips: [] }));
          spot.clips.push(v);
        }
      }
    }
  };
  walk(name, 0, 0, 0, { alpha: undefined, open: null, grow: null, wide: false });
  S.lines.sort((a, b) => a.y - b.y);
  return S;
}

export function readFilm(scene) {
  const all = scene.sequences, main = all[scene.main].clips, names = [...new Set(main.filter((c) => c.kind === 'sequence').map((c) => c.ref))].sort();
  const sections = names.map((name) => {
    const cuts = main.filter((c) => c.ref === name);
    return { name, start: Math.min(...cuts.map((c) => c.start)), end: Math.max(...cuts.map((c) => c.end)), fadeOut: cuts.find((c) => c.opacity)?.opacity, ...readSection(all, name) };
  });
  const over = main.filter((c) => c.kind === 'video' && c.file.startsWith('Overlay'));
  sections.forEach((s) => { s.cuts = over.filter((c) => c.start >= s.start - 0.01 && c.start < s.start + 1.5).map((c) => ({ file: c.file, start: c.start, end: c.end, from: c.in, speed: c.speed ?? 1, turn: !!c.motion?.rotation })); });
  const flash = main.find((c) => c.kind === 'matte');
  const leaks = main.filter((c) => c.file?.startsWith('Leaks')).map((c) => ({ start: c.start, end: c.end, from: c.in, alpha: c.opacity }));
  return { sections, flash: { start: flash.start, end: flash.end, color: flash.color, alpha: flash.opacity }, leaks, end: all[scene.main].end };
}
