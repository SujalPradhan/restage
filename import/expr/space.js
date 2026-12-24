// 4x4 matrices in column order, in After Effects axes: x right, y down, z away from the viewer.
const RAD = Math.PI / 180;
export const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export function mul(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}
export const move = (x, y, z = 0) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
export const scale = (x, y, z = 1) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];
export function turn(axis, degrees) {
  const c = Math.cos(degrees * RAD), s = Math.sin(degrees * RAD);
  if (axis === 'x') return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
  if (axis === 'y') return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}
export const rotation = ([x = 0, y = 0, z = 0]) => mul(mul(turn('x', x), turn('y', y)), turn('z', z));
export function apply(m, [x = 0, y = 0, z = 0]) {
  const w = m[3] * x + m[7] * y + m[11] * z + m[15] || 1e-9;
  return [(m[0] * x + m[4] * y + m[8] * z + m[12]) / w, (m[1] * x + m[5] * y + m[9] * z + m[13]) / w, (m[2] * x + m[6] * y + m[10] * z + m[14]) / w];
}
export function invert(m) {
  const a = [0, 1, 2, 3].map((r) => [...[0, 1, 2, 3].map((c) => m[c * 4 + r]), ...[0, 1, 2, 3].map((c) => (c === r ? 1 : 0))]);
  for (let c = 0; c < 4; c++) {
    let p = c;
    for (let r = c + 1; r < 4; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    if (Math.abs(a[p][c]) < 1e-12) return null;
    [a[c], a[p]] = [a[p], a[c]];
    const d = a[c][c];
    for (let k = 0; k < 8; k++) a[c][k] /= d;
    for (let r = 0; r < 4; r++) if (r !== c) { const f = a[r][c]; if (f) for (let k = 0; k < 8; k++) a[r][k] -= f * a[c][k]; }
  }
  const o = new Array(16);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) o[c * 4 + r] = a[r][4 + c];
  return o;
}
// The point of a layer's own plane (z = 0) seen at (x, y) through m.
export function unproject(m, x, y) {
  const a = m[0] - x * m[3], b = m[4] - x * m[7], c = x * m[15] - m[12], d = m[1] - y * m[3], e = m[5] - y * m[7], f = y * m[15] - m[13], det = a * e - b * d;
  return Math.abs(det) < 1e-12 ? null : [(c * e - b * f) / det, (a * f - c * d) / det, 0];
}
// Rotation [x, y, 0] that points a layer at `from` towards `to`.
export function lookAt(from, to) {
  const x = (to[0] ?? 0) - (from[0] ?? 0), y = (to[1] ?? 0) - (from[1] ?? 0), z = (to[2] ?? 0) - (from[2] ?? 0);
  return [-Math.atan2(y, z) / RAD, Math.atan2(x, Math.hypot(y, z)) / RAD, 0];
}
// Comp projection of world points for a camera placed by `world` (camera to world) with a zoom in pixels.
export function project(world, zoom, width, height) {
  const view = invert(world) ?? IDENTITY;
  return mul([zoom, 0, 0, 0, 0, zoom, 0, 0, width / 2, height / 2, 1, 1, 0, 0, 0, 0], view);
}
