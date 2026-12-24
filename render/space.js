// Where layers sit: parents, 3D, cameras and the way a flat layer lands on the screen.
import { RAD, IDENTITY, apply, apply4, clamp, compose, finite, invertRigid, lift, multiply, multiply4, shift4, turn4, vec, join, flat3, multiply3 } from './math.js';

const NEAR = 0.02;
export const layerOf = (comp, id) => { let m = maps.get(comp); if (!m) maps.set(comp, m = new Map(comp.layers.map((l) => [l.id, l]))); return m.get(id); };
const maps = new WeakMap();
function lineage(comp, layer) {
  const out = [layer], seen = new Set([layer.id]);
  for (let l = layer; l.parent !== undefined && l.parent !== null && out.length < 100;) { l = layerOf(comp, l.parent); if (!l || seen.has(l.id)) break; seen.add(l.id); out.push(l); }
  return out;
}
const deep = new WeakMap();
export function isDeep(comp, layer) {
  if (!deep.has(layer)) deep.set(layer, lineage(comp, layer).some((l) => l.threeD && l.type !== 'camera' && l.type !== 'light'));
  return deep.get(layer);
}

// Orientation takes the short way round between two keys.
const unwound = new WeakMap();
function nearest(p) {
  if (!Array.isArray(p?.k) || p.k.length < 2) return p;
  let r = unwound.get(p);
  if (!r) {
    let last = null;
    const k = p.k.map((key) => { const v = Array.isArray(key.v) && last ? key.v.map((x, n) => x - 360 * Math.round((x - last[n]) / 360)) : key.v; last = v; return v === key.v ? key : { ...key, v }; });
    unwound.set(p, r = { ...p, k });
  }
  return r;
}

export function createSpace(at) {
  const flat = new WeakMap(), solid = new WeakMap();
  const memo = (store, layer, t, make) => { let m = store.get(layer); if (!m) store.set(layer, m = new Map()); let v = m.get(t); if (!v) { if (m.size > 40) m.clear(); m.set(t, v = make()); } return v; };
  const getter = (comp, layer, t) => (p) => at(p, t, comp, layer);

  // Direction of travel, for layers that turn along their path.
  function heading(comp, layer, t) {
    const p = layer.transform?.position, get = (s) => vec(at(p, s, comp, layer), [0, 0]), e = 0.004;
    for (const d of [e, e * 10]) { const a = get(t - d), b = get(t + d), x = b[0] - a[0], y = b[1] - a[1]; if (Math.hypot(x, y) > 1e-4) return Math.atan2(y, x) / RAD; }
    const keys = p?.k;
    if (keys?.length > 1) for (const s of t <= keys[0].t ? [keys[0].t + e] : [keys[keys.length - 1].t - e]) { const a = get(s - e), b = get(s + e); if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-5) return Math.atan2(b[1] - a[1], b[0] - a[0]) / RAD; }
    return 0;
  }
  const own2 = (comp, layer, t) => memo(flat, layer, t, () => {
    const tf = layer.transform ?? {}, get = getter(comp, layer, t);
    return compose({ anchor: vec(get(tf.anchor), [0, 0]), position: vec(get(tf.position), [0, 0]), scale: vec(get(tf.scale), [100, 100]), rotation: finite(get(tf.rotation ?? tf.rotationZ)) + (layer.autoOrient === 'path' ? heading(comp, layer, t) : 0), skew: finite(get(tf.skew)), skewAxis: finite(get(tf.skewAxis)) });
  });
  const turns = (get, tf) => { const o = vec(get(nearest(tf.orientation)), [0, 0, 0]); return [[0, o[0]], [1, o[1]], [2, o[2]], [0, finite(get(tf.rotationX))], [1, finite(get(tf.rotationY))], [2, finite(get(tf.rotation ?? tf.rotationZ))]].filter((r) => r[1]).reduce((m, [axis, a]) => multiply4(m, turn4(axis, a)), shift4(0, 0, 0)); };
  const own4 = (comp, layer, t) => (layer.threeD ? memo(solid, layer, t, () => {
    const tf = layer.transform ?? {}, get = getter(comp, layer, t), a = vec(get(tf.anchor), [0, 0, 0]), s = vec(get(tf.scale), [100, 100, 100]);
    let r = turns(get, tf);
    if (layer.autoOrient === 'camera') { const c = eye(comp, t); if (c) r = multiply4([...c.world.slice(0, 12), 0, 0, 0, 1], r); }
    if (layer.autoOrient === 'path') r = multiply4(turn4(2, heading(comp, layer, t)), r);
    return multiply4(multiply4(shift4(...vec(get(tf.position), [0, 0, 0])), r), multiply4([s[0] / 100, 0, 0, 0, 0, s[1] / 100, 0, 0, 0, 0, s[2] / 100, 0, 0, 0, 0, 1], shift4(-a[0], -a[1], -a[2])));
  }) : lift(own2(comp, layer, t)));

  const matrix = (comp, layer, t) => (layer.parent === undefined ? own2(comp, layer, t) : lineage(comp, layer).reduce((m, l) => (m ? multiply(own2(comp, l, t), m) : own2(comp, l, t)), null));
  const world = (comp, layer, t) => lineage(comp, layer).reduce((m, l) => (m ? multiply4(own4(comp, l, t), m) : own4(comp, l, t)), null);

  function eye(comp, t) {
    const layer = comp.layers.find((l) => l.type === 'camera' && l.enabled !== false && t >= Math.min(l.in, l.out) - 1e-4 && t < Math.max(l.in, l.out) - 1e-4);
    if (!layer) return null;
    const get = getter(comp, layer, t), tf = layer.transform ?? {}, c = layer.camera ?? {}, zoom = Math.max(1, finite(get(c.zoom), comp.width * 1.3889)), p = vec(get(tf.position), [comp.width / 2, comp.height / 2, -zoom]);
    let r = turns(get, tf);
    if (layer.autoOrient === 'target') {
      const to = vec(get(tf.anchor), [comp.width / 2, comp.height / 2, 0]), f = [to[0] - p[0], to[1] - p[1], to[2] - p[2]], d = Math.hypot(...f);
      if (d > 1e-6) {
        const [x, y, z] = f.map((v) => v / d), flatLen = Math.hypot(x, z), right = flatLen < 1e-6 ? [1, 0, 0] : [z / flatLen, 0, -x / flatLen], down = [y * right[2] - z * right[1], z * right[0] - x * right[2], x * right[1] - y * right[0]];
        r = multiply4([...right, 0, ...down, 0, x, y, z, 0, 0, 0, 0, 1], r);
      }
    }
    let m = multiply4(shift4(...p), r);
    for (const l of lineage(comp, layer).slice(1)) m = multiply4(own4(comp, l, t), m);
    for (const k of [0, 4, 8]) { const n = Math.hypot(m[k], m[k + 1], m[k + 2]) || 1; m[k] /= n; m[k + 1] /= n; m[k + 2] /= n; }
    return { layer, zoom, world: m };
  }

  // The view of a composition: from its camera, or from straight ahead.
  function lens(comp, t) {
    const e = eye(comp, t), zoom = e?.zoom ?? comp.width * 1.3889, cx = comp.width / 2, cy = comp.height / 2, view = invertRigid(e?.world ?? shift4(cx, cy, -zoom)), c = e?.layer.camera, get = e && getter(comp, e.layer, t);
    return {
      zoom, view, cx, cy, camera: e?.layer ?? null,
      focus: c && get(c.depthOfField) ? { distance: finite(get(c.focusDistance), zoom), aperture: finite(get(c.aperture), 25), level: finite(get(c.blurLevel), 100) / 100 } : null,
      // Row by row 3x3 matrix from the plane of a layer to the picture.
      project(w) {
        const v = multiply4(view, w), z = [v[2], v[6], v[14]];
        return [0, 4, 12].map((n, k) => zoom * v[n] + cx * z[k]).concat([1, 5, 13].map((n, k) => zoom * v[n] + cy * z[k]), z);
      },
      depth: (w, a) => { const p = apply4(w, a[0], a[1], a[2] ?? 0); return apply4(view, ...p)[2]; },
    };
  }
  return { matrix, world, lens, own2 };
}

// A plain 2D matrix when the perspective over `rect` is too small to see, or null.
export function flatten(h, rect) {
  if (!(h[8] > 0)) return null;
  const far = Math.max(Math.abs(rect[0]), Math.abs(rect[2])), low = Math.max(Math.abs(rect[1]), Math.abs(rect[3]));
  return Math.abs(h[6]) * far + Math.abs(h[7]) * low < Math.abs(h[8]) * 2e-4 ? [h[0] / h[8], h[3] / h[8], h[1] / h[8], h[4] / h[8], h[2] / h[8], h[5] / h[8]] : null;
}
export const onto = (m, h) => multiply3(flat3(m), h);
// The part of a rectangle in front of the viewer, as corners on the screen.
export function corners(h, [x0, y0, x1, y1]) {
  const p = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => [h[0] * x + h[1] * y + h[2], h[3] * x + h[4] * y + h[5], h[6] * x + h[7] * y + h[8]]), near = Math.max(NEAR, Math.max(...p.map((q) => q[2])) * 1e-3), out = [];
  p.forEach((a, n) => {
    const b = p[(n + 1) % 4];
    if (a[2] >= near) out.push([a[0] / a[2], a[1] / a[2]]);
    if ((a[2] >= near) !== (b[2] >= near)) { const k = (near - a[2]) / (b[2] - a[2]); out.push([(a[0] + (b[0] - a[0]) * k) / near, (a[1] + (b[1] - a[1]) * k) / near]); }
  });
  return out;
}
export const boxOf = (points) => points.reduce((r, [x, y]) => join(r, [x, y, x, y]), null);
// How much a layer is enlarged where it is largest inside the view.
export function enlargement(h, rect, view) {
  let most = 0;
  for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
    const x = rect[0] + ((rect[2] - rect[0]) * i) / 4, y = rect[1] + ((rect[3] - rect[1]) * j) / 4, w = h[6] * x + h[7] * y + h[8];
    if (w < NEAR) continue;
    const u = (h[0] * x + h[1] * y + h[2]) / w, v = (h[3] * x + h[4] * y + h[5]) / w;
    if (view && (u < view[0] - 200 || v < view[1] - 200 || u > view[2] + 200 || v > view[3] + 200)) continue;
    most = Math.max(most, Math.hypot(h[0] - u * h[6], h[3] - v * h[6]) / w, Math.hypot(h[1] - u * h[7], h[4] - v * h[7]) / w);
  }
  return clamp(most, 0.02, 8);
}
export { IDENTITY, apply };
