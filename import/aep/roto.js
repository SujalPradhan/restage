// Handles After Effects works out itself for a RotoBezier mask: each vertex points along the line between its neighbours.
export function rotoBezier(path, box, aspect) {
  const n = path.v.length, sx = (aspect || 1) / (box[0] || 1), sy = 1 / (box[1] || 1), P = [];
  if (n < 2) return path;
  path.v.forEach(([x, y], i) => {
    const o = path.o[i], j = (i + 1) % n, q = path.v[j], h = path.i[j];
    P.push([x * sx, y * sy], [(x + o[0]) * sx, (y + o[1]) * sy], [(q[0] + h[0]) * sx, (q[1] + h[1]) * sy]);
  });
  const count = P.length, open = !path.closed;
  const aim = at => {
    const [x, y] = P[at], tension = path.tension?.[at / 3] ?? 1 / 3;
    let prev = at - 3, next = at + 3;
    if (prev < 0) { if (open) { prev = at; next = at + 2; } else prev = count - 3; }
    if (next === count) { if (open) { prev = at - 2; next = at; } else next = 0; }
    const dx = P[next][0] - P[prev][0], dy = P[next][1] - P[prev][1], d = Math.hypot(dx, dy);
    if (d * d < 1e-12) return;
    const k = (1 - tension) / 2, after = Math.hypot(P[next][0] - x, P[next][1] - y) * k, before = Math.hypot(P[prev][0] - x, P[prev][1] - y) * k;
    P[(at - 1 + count) % count] = [x - dx / d * before, y - dy / d * before];
    P[at + 1] = [x + dx / d * after, y + dy / d * after];
  };
  for (let at = open ? 3 : 0; at < count; at += 3) aim(at);
  if (open) aim(0);
  path.i = path.v.map(([x, y], i) => { const h = P[(i * 3 - 1 + count) % count]; return [h[0] / sx - x, h[1] / sy - y]; });
  path.o = path.v.map(([x, y], i) => { const h = P[i * 3 + 1]; return [h[0] / sx - x, h[1] / sy - y]; });
  return path;
}
