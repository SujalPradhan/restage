import { clamp, finite, rgba, vec } from '../math.js';

const tables = new WeakMap();
function table(effect) {
  let t = tables.get(effect.params ?? effect);
  if (!t) {
    t = new Map();
    for (const [id, p] of Object.entries(effect.params ?? {})) {
      const short = id.startsWith(`${effect.match}-`) ? id.slice(effect.match.length + 1) : id, name = String(p?.name ?? '').trim().toLowerCase();
      t.set(short, p); if (!t.has(id)) t.set(id, p);
      if (name && !t.has(`"${name}`)) t.set(`"${name}`, p);
    }
    tables.set(effect.params ?? effect, t);
  }
  return t;
}
// `get(prop)` evaluates a property, `layerOf(value)` finds the layer a layer parameter points to.
export function reader(effect, get, layerOf) {
  const t = table(effect);
  const raw = (id) => {
    for (const k of Array.isArray(id) ? id : [id]) { const p = t.get(k) ?? t.get(`"${String(k).toLowerCase()}`); if (p) { const v = get(p.value); if (v !== undefined && v !== null) return v; } }
    return undefined;
  };
  const num = (id, d = 0) => { const v = raw(id); return finite(Array.isArray(v) ? v[0] : v, d); };
  return {
    raw, num,
    flag: (id, d = false) => { const v = raw(id); return v === undefined ? d : typeof v === 'number' ? v > 0.5 : !!v; },
    share: (id, d = 0, max = 1) => clamp(num(id, d) / max),
    color: (id, d = '#000000') => rgba(raw(id) ?? d),
    point: (id, d = [0, 0]) => vec(raw(id), d),
    layer: (id) => layerOf(raw(id)),
  };
}
