// Square and vertical arrangements. Each scene keeps its own title side and reading order.
// title: scale, distance of the block from its side margin, top. body: x, first baseline, width, size, lines.
const W = 1920, H = 1080;

const SQUARE = {
  margin: 60, title: 0.86, logo: { w: 170, h: 44 },
  rows: {
    1: { top: 590, body: 108, logo: ['end', 'mid'] }, 2: { top: 500, body: 908, logo: ['start', 'top'] }, 3: { top: 500, body: 908, logo: ['start', 'top'] },
    4: { top: 470, body: 878, logo: ['end', 'top'] }, 5: { top: 590, body: 108, logo: ['start', 'mid'] }, 6: { top: 78, body: 868, logo: ['start', 'low'] },
    7: { top: 590, body: 108, logo: ['end', 'mid'] }, 8: { top: 500, body: 908, logo: ['start', 'top'] }, 9: { top: 70, body: 868, logo: ['end', 'low'] },
  },
  size: 27, lines: 5,
};
const TALL = {
  margin: 64, title: 1.06, logo: { w: 220, h: 56 },
  rows: {
    1: { top: 1110, body: 300, logo: ['end', 'low'] }, 2: { top: 860, body: 1430, logo: ['start', 'top'] }, 3: { top: 860, body: 1430, logo: ['start', 'top'] },
    4: { top: 760, body: 1330, logo: ['end', 'top'] }, 5: { top: 1110, body: 300, logo: ['start', 'low'] }, 6: { top: 250, body: 1330, logo: ['start', 'low'] },
    7: { top: 1110, body: 300, logo: ['end', 'low'] }, 8: { top: 860, body: 1430, logo: ['start', 'top'] }, 9: { top: 250, body: 1330, logo: ['end', 'low'] },
  },
  size: 35, lines: 8,
};

const shiftClip = (c, f) => c && { x0: f.x(c.x0), y0: f.y(c.y0), x1: f.x(c.x1), y1: f.y(c.y1) };
const shiftSlide = (s, k) => s && { ...s, dx: s.dx * k, dy: s.dy * k };

export function arrange(S, n, format) {
  if (format === '16x9') return { ...S, logoBox: S.logo?.small ? { x: S.logo.x, y: S.logo.y, w: 200, h: 52 } : S.logo && { x: S.logo.x, y: S.logo.y, w: 700, h: 190 }, bodyWidth: null, bodyLines: 8 };
  const L = format === '1x1' ? SQUARE : TALL, w = 1080, h = format === '1x1' ? 1080 : 1920, sx = w / W, sy = h / H;
  if (n === 0 || n === 10) return center(S, n, format, w, h);
  const row = L.rows[n], right = S.lines[0].align === 'right', k = L.title;
  const parts = [S.panel, ...S.boxes], x0 = Math.min(...parts.map((b) => b.x)), x1 = Math.max(...parts.map((b) => b.x + b.w)), y0 = Math.min(...parts.map((b) => b.y)), y1 = Math.max(...parts.map((b) => b.y + b.h));
  const f = { x: (x) => (right ? w - L.margin - (x1 - x) * k : L.margin + (x - x0) * k), y: (y) => row.top + (y - y0) * k };
  const near = (p) => p.x > x0 - 60 && p.x < x1 + 60 && p.y > y0 - 90 && p.y < y1 + 90;
  const rect = (b) => ({ ...b, x: f.x(b.x), y: f.y(b.y), w: b.w * k, h: b.h * k, stroke: b.stroke * k });
  // Marks that sit side by side keep their spacing and move as one group.
  const spots = (list, small) => {
    const loose = list.filter((p) => !near(p)).sort((a, b) => a.x - b.x), groups = [];
    for (const p of loose) {
      const g = groups.find((q) => Math.abs(q[0].y - p.y) < 20 && p.x - q[q.length - 1].x < 260);
      g ? g.push(p) : groups.push([p]);
    }
    const placed = groups.flatMap((g) => {
      const span = (g[g.length - 1].x - g[0].x) * small, edge = L.margin + 46 * small;
      const from = Math.min(w - edge - span, Math.max(edge, g[0].x * sx));
      return g.map((p) => ({ ...p, x: from + (p.x - g[0].x) * small, y: p.y * sy, s: p.s * small }));
    });
    return [...list.filter(near).map((p) => ({ ...p, x: f.x(p.x), y: f.y(p.y), s: p.s * k })), ...placed];
  };
  const bodyTop = row.body - L.size, bodyEnd = row.body + L.size * 1.25 * (L.lines - 1);
  const clear = (p) => p.y < bodyTop - 24 || p.y > bodyEnd + 24;
  const places = { start: L.margin + L.logo.w / 2, end: w - L.margin - L.logo.w / 2 };
  const heights = format === '1x1' ? { top: 96, mid: 470, low: 760 } : { top: 200, mid: 760, low: 1660 };
  return {
    ...S,
    tints: S.tints.map((q) => ({ ...q, pts: q.pts.map(([x, y]) => [x * sx, y * sy]) })),
    dots: S.dots.map((d) => ({ ...d, x: f.x(d.x), y: f.y(d.y), s: d.s * k })),
    panel: { ...rect(S.panel), g: S.panel.g.map((v, i) => (i % 2 ? f.y(v) : f.x(v))) },
    boxes: S.boxes.map((b) => ({ ...rect(b), clip: shiftClip(b.clip, f), slide: shiftSlide(b.slide, k) })),
    lines: S.lines.map((l) => ({ ...l, x: f.x(l.x), y: f.y(l.y), size: l.size * k, clip: shiftClip(l.clip, f), slide: shiftSlide(l.slide, k) })),
    trios: spots(S.trios, format === '1x1' ? 0.86 : 1.06).filter(clear),
    ticks: spots(S.ticks, 0.6).filter(clear),
    body: { ...S.body, x: L.margin, y: row.body, size: L.size, leading: 1.25 }, bodyWidth: w - L.margin * 2, bodyLines: L.lines,
    logoBox: { x: places[row.logo[0]], y: heights[row.logo[1]], ...L.logo },
  };
}

function center(S, n, format, w, h) {
  const tall = format === '9x16', cx = w / 2, k = tall ? 1 : 0.9;
  const near = (x) => cx + (x - W / 2) * k, mid = (y) => h / 2 + (y - H / 2) * k;
  const inset = { l: S.frame.x, t: S.frame.y, r: W - S.frame.x - S.frame.w, b: H - S.frame.y - S.frame.h };
  const pad = tall ? 18 : 6;
  return {
    ...S,
    dots: S.dots.map((d, i) => (d.x < W / 2 ? { ...d, x: 48, y: h - 48 - 8 * DOT * d.s * 0.92, s: d.s * 0.92 } : { ...d, x: w - 48 - 14 * DOT * d.s * 0.92, y: tall ? 72 : 48, s: d.s * 0.92 })),
    lines: S.lines.map((l) => ({ ...l, x: near(l.x), y: mid(l.y) - (tall ? 40 : 0), size: l.size * (tall ? 1.02 : 0.92) })),
    caption: { ...S.caption, x: near(S.caption.x), y: mid(S.caption.y), size: S.caption.size * k },
    pill: { ...S.pill, x: near(S.pill.x), y: mid(S.pill.y), w: S.pill.w * k, h: S.pill.h * k, stroke: S.pill.stroke * k },
    frame: { ...S.frame, x: inset.l + pad, y: inset.t + pad, w: w - inset.l - inset.r - pad * 2, h: h - inset.t - inset.b - pad * 2 },
    trios: S.trios.map((p) => ({ ...p, x: p.x * (w / W) + 60, y: h - (H - p.y) })),
    logoBox: S.logo && { x: cx, y: h / 2, w: tall ? 700 : 620, h: 180 },
  };
}
const DOT = 28.3;
