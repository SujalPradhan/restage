// Works out what After Effects derives from keyframe flags: automatic tangents, linear and automatic speeds, roving times.
// Keys: { u, v, in, out, si, so, ei, eo, auto, smooth, roving } with interpolation 1 linear, 2 bezier, 3 hold.
export const LINEAR = 1, HOLD = 3;
export const INFLUENCE = 100 / 6;
const EPS = 1e-10, SAMPLES = 128, HANDLE = 0.16666666667, MAX_ROVING = 5000;

const zero = n => new Array(n).fill(0);
const cubic = (a, b, c, d, t) => {
  const m = 1 - t, t2 = t * t;
  return ((3 * b * t + m * a) * m + 3 * c * t2) * m + t2 * t * d;
};

function solveCubic(a, b, c, d) {
  let root;
  if (Math.abs(a) >= EPS) {
    const A = b / a, q = (A * A - 3 * (c / a)) / 9, r = (2 * A * A * A - 9 * A * (c / a) + 27 * (d / a)) / 54, third = A / 3, q3 = q * q * q;
    if (q3 < r * r) {
      const s = Math.sqrt(r * r - q3);
      if (r < 0) { const x = Math.pow(s - r, 1 / 3); return q / x + x - third; }
      const x = Math.pow(s + r, 1 / 3);
      return -x - q / x - third;
    }
    if (Math.abs(q) < EPS) return -third;
    const theta = Math.acos(r / Math.sqrt(q3)), scale = -2 * Math.sqrt(q);
    const first = Math.cos(theta / 3) * scale - third;
    if (first > 0 && first < 1) return first;
    const second = Math.cos((theta + 2 * Math.PI) / 3) * scale - third;
    if (second >= 0 && second <= 1) return second;
    root = Math.cos((theta + 4 * Math.PI) / 3) * scale - third;
  } else {
    if (Math.abs(b) < EPS) return Math.abs(c) >= EPS ? -d / c : 0;
    const disc = c * c - 4 * b * d;
    if (disc < 0) return null;
    if (Math.abs(disc) < EPS) return -c / (2 * b);
    const s = Math.sqrt(disc), q = c <= 0 ? s - c : -(s + c), first = 2 * d / q;
    root = q / (2 * b);
    if (first >= 0 && first <= 1) return first;
  }
  return root >= 0 && root <= 1 ? root : null;
}

// Length of the motion path between two keys, measured the way After Effects measures it.
function arc(a, b, out, into, metric) {
  const m = (v, d) => metric.scale[d] * v / (metric.divide?.[d] || 1), n = a.length;
  const p = [];
  for (let d = 0; d < n; d++) p.push([m(a[d], d), m(a[d], d) + m(out[d], d), m(b[d], d) + m(into[d], d), m(b[d], d)]);
  let last = p.map(c => c[0]), total = 0, t = 1 / (SAMPLES - 1);
  for (let i = 1; i < SAMPLES; i++, t += 1 / (SAMPLES - 1)) {
    const at = p.map(c => cubic(c[0], c[1], c[2], c[3], t));
    let sq = 0;
    for (let d = 0; d < n; d++) sq += (at[d] - last[d]) ** 2;
    total += Math.sqrt(sq);
    last = at;
  }
  return total;
}

function onAxis(c, axis, value) {
  const [v0, v1, v2, v3] = c.map(p => p[axis]);
  if (v0 > value || Math.abs(value - v0) < EPS) return 0;
  if (value > v3 || Math.abs(value - v3) < EPS) return 1;
  return solveCubic((v1 - v2) * 3 - v0 + v3, (v0 - (v1 + v1) + v2) * 3, (v1 - v0) * 3, v0 - value) ?? (value - v0) / (v3 - v0);
}

function smoothTangents(keys) {
  keys.forEach((k, i) => {
    if (!k.smooth || !k.so) return;
    const a = keys[Math.max(0, i - 1)].v, b = keys[Math.min(keys.length - 1, i + 1)].v;
    k.so = b.map((x, d) => keys.length > 1 ? (x - a[d]) / 6 : 0);
    k.si = k.so.map(x => -x);
  });
}

const rovingKey = (keys, i) => i > 0 && i < keys.length - 1 && keys[i].roving;
const run = (keys, left) => {
  let a = left, b = left + 1;
  while (a > 0 && keys[a].roving) a--;
  while (b < keys.length - 1 && keys[b].roving) b++;
  return [a, b];
};

// Moves roving keys to where the eased run between their fixed neighbours reaches them.
function rove(keys, info) {
  const last = keys.length - 1, found = new Map();
  if (!keys.some(k => k.roving)) return;
  const fixed = keys.map((k, i) => i).filter(i => !keys[i].roving || i === 0 || i === last);
  for (let f = 0; f + 1 < fixed.length; f++) {
    const a = fixed[f], b = fixed[f + 1];
    if (b - a < 2) continue;
    const part = info.lengths.slice(a, b), total = part.reduce((x, y) => x + y, 0);
    if (!(total > 0)) continue;
    const A = keys[a], B = keys[b], held = A.out === HOLD || B.in === HOLD;
    let curve = null;
    if (!held && !(A.out === LINEAR && B.in === LINEAR)) {
      const dt = (B.u - A.u) / info.base;
      const reachA = dt * A.eo[0][1] / 100, reachB = dt * B.ei[0][1] / 100;
      let p1 = A.out === LINEAR ? [dt * HANDLE, total * HANDLE] : [reachA, reachA * A.eo[0][0] / info.metric.speed];
      let p2 = B.in === LINEAR ? [dt - dt * HANDLE, total - total * HANDLE] : [dt - reachB, total - reachB * B.ei[0][0] / info.metric.speed];
      if (total < p1[1]) p1 = [total / p1[1] * p1[0], total];
      if (p2[1] < 0) p2 = [total / (total - p2[1]) * (p2[0] - dt) + dt, 0];
      curve = [[0, 0], p1, p2, [dt, total]];
    }
    let gone = 0;
    for (let i = a + 1; i < b; i++) {
      gone += part[i - a - 1];
      let u = A.u;
      if (curve) {
        const t = onAxis(curve, 1, gone);
        u = A.u + Math.floor(info.base * cubic(curve[0][0], curve[1][0], curve[2][0], curve[3][0], t) + 0.5);
      } else if (!held) u = Math.trunc((B.u - A.u) * (gone / total) + A.u);
      found.set(i, Math.min(Math.max(u, A.u + i - a), B.u - (b - i)));
    }
  }
  const holders = new Map(keys.map((k, i) => [k.u, i]));
  for (let [i, u] of found) {
    for (let n = 0; n < 10 * keys.length; n++) {
      const h = holders.get(u);
      if (h === undefined || h === i) break;
      u += h > i ? -1 : 1;
    }
    if (u === keys[i].u || (holders.get(u) ?? i) !== i) continue;
    holders.delete(keys[i].u);
    holders.set(u, i);
    keys[i].u = u;
  }
}

// kind: "path" for motion paths, "color", "unit" for shapes and orientation, else per dimension.
// metric: { scale, divide?, speed } of a motion path; base: time units per second.
export function resolveEase(keys, kind, metric, base) {
  if (keys.length > MAX_ROVING) for (const k of keys) k.roving = false;
  const n = keys.length, info = { metric, base, lengths: [] };
  if (kind === 'path') {
    smoothTangents(keys);
    for (let i = 0; i + 1 < n; i++) info.lengths.push(arc(keys[i].v, keys[i + 1].v, keys[i].so, keys[i + 1].si, metric));
    rove(keys, info);
  }
  const sec = (a, b) => (keys[b].u - keys[a].u) / base;
  const sum = (a, b) => { let s = 0; for (let i = a; i < b; i++) s += info.lengths[i]; return s; };
  if (kind === 'color') {
    for (let i = 0; i + 1 < n; i++) info.lengths.push(Math.sqrt(keys[i].v.reduce((s, x, d) => s + (keys[i + 1].v[d] - x) ** 2, 0)) * 255);
  }
  const along = (a, b) => { const t = sec(a, b); return t > 0 ? sum(a, b) / t * (kind === 'path' ? metric.speed : 1) : 0; };
  const slope = (a, b) => {
    const t = sec(a, b), x = [].concat(keys[a].v), y = [].concat(keys[b].v);
    return t ? y.map((v, d) => (v - x[d]) / t) : zero(y.length);
  };
  const segment = left => kind === 'unit' ? [1] : kind === 'path' ? [along(...run(keys, left))] : kind === 'color' ? [along(left, left + 1)] : slope(left, left + 1);
  const linear = (i, dir, size) => {
    const other = i + dir;
    if (other < 0 || other >= n) return zero(size);
    let far = other;
    if (dir < 0) while (rovingKey(keys, far)) far--;
    if ((dir > 0 ? keys[far].in : keys[far].out) === HOLD && !rovingKey(keys, far)) return zero(size);
    return segment(dir > 0 ? i : other);
  };
  const auto = i => {
    if (kind === 'unit') return [1];
    if (n < 2) return zero(1);
    if (kind === 'path') return [along(i > 0 ? run(keys, i - 1)[0] : i, i < n - 1 ? run(keys, i)[1] : i)];
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    if (kind === 'color') return [along(a, b)];
    return sec(a, b) > 0 ? slope(a, b) : zero([].concat(keys[i].v).length);
  };
  const side = (i, dir) => {
    const k = keys[i], raw = dir < 0 ? k.ei : k.eo, type = dir < 0 ? k.in : k.out, back = dir < 0 ? k.out : k.in, size = raw.length;
    const wide = s => raw.map((_, d) => [s.length > 1 ? s[d] ?? 0 : s[0] ?? 0, INFLUENCE]);
    if (type === HOLD) return wide([0]);
    if (type === LINEAR) return wide(linear(i, dir, size));
    let far = i + dir;
    while (rovingKey(keys, far)) far += dir;
    const alone = i + dir < 0 || i + dir >= n;
    const still = alone || (keys[far] && (dir < 0 ? keys[far].out : keys[far].in) === HOLD);
    if (k.auto) return wide(still ? [0] : back === LINEAR ? linear(i, -dir, size) : auto(i));
    return still ? raw.map(e => [0, e[1]]) : raw;
  };
  const done = keys.map((k, i) => [side(i, -1), side(i, 1)]);
  done.forEach(([a, b], i) => { keys[i].ei = a; keys[i].eo = b; });
}
