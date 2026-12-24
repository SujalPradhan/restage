import { isProp } from './visible.js';

// Follows expressions such as comp("Edit").layer("Title").text.sourceText back to the property they read.
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:"'\\])\/\/[^\n]*/g, '$1');
const MAX = 20000;

function scan(src, i) {
  // Reads a chain of names, .members and (arguments) starting at i.
  const parts = []; let m = /^[A-Za-z_$][\w$]*/.exec(src.slice(i, i + 80)); if (!m) return null;
  parts.push({ name: m[0] }); let j = i + m[0].length;
  for (let n = 0; n < 24; n++) {
    const rest = src.slice(j, j + 400); let x;
    if ((x = /^\s*\.\s*([A-Za-z_$][\w$]*)/.exec(rest))) parts.push({ name: x[1] });
    else if ((x = /^\s*\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|(\d+))\s*\)/.exec(rest))) parts.push({ arg: x[3] !== undefined ? Number(x[3]) : (x[1] ?? x[2]).replace(/\\(.)/g, '$1') });
    else if ((x = /^\s*\[\s*(\d+)\s*\]/.exec(rest))) parts.push({ at: Number(x[1]) });
    else break;
    j += x[0].length;
  }
  return { parts, end: j };
}

const lower = (s) => String(s).trim().toLowerCase();
const TRANSFORM = { __proto__: null, position: 'position', scale: 'scale', rotation: 'rotation', opacity: 'opacity', anchorpoint: 'anchor', 'anchor point': 'anchor' };
export function finder(scene) {
  const byName = new Map(); for (const [id, c] of Object.entries(scene.comps)) { const k = c.name; if (!byName.has(k)) byName.set(k, []); byName.get(k).push(id); }
  const layerIn = (id, arg) => { const list = scene.comps[id]?.layers ?? []; return typeof arg === 'number' ? list[arg - 1] : list.find((l) => l.name === arg) ?? list.find((l) => lower(l.name) === lower(arg)); };
  const effectIn = (l, arg) => { const list = l?.effects ?? []; const i = typeof arg === 'number' ? arg - 1 : [(e) => e.name === arg, (e) => e.match === arg, (e) => lower(e.name) === lower(arg)].map((f) => list.findIndex(f)).find((x) => x >= 0) ?? -1; return list[i] ? i : -1; };
  const paramIn = (e, arg) => {
    const ids = Object.keys(e.params ?? {}); if (!ids.length) return null;
    if (typeof arg === 'string') return ids.find((k) => k === arg || e.params[k].name === arg) ?? ids.find((k) => lower(e.params[k].name) === lower(arg)) ?? (/ Control$/.test(e.match) ? ids.find((k) => /-0001$/.test(k)) : null) ?? null;
    return ids.find((k) => k.endsWith(`-${String(arg).padStart(4, '0')}`)) ?? ids[arg - 1] ?? null;
  };
  function follow(parts, here, vars, depth = 0) {
    let s = { comp: here.comp, layer: null, path: [] }; const [head, ...rest] = parts; let list = rest;
    if (vars.has(head.name) && depth < 6) return follow([...vars.get(head.name), ...rest], here, vars, depth + 1);
    if (head.name === 'thisLayer') s.layer = here.layer;
    else if (head.name === 'thisProperty') return null;
    else if (head.name === 'thisComp') s.wait = true;
    else if (head.name === 'comp') { const id = (byName.get(list[0]?.arg) ?? [])[0]; if (!id) return null; s.comp = id; s.wait = true; list = list.slice(1); } else if (['effect', 'text', 'transform', 'content'].includes(head.name)) { s.layer = here.layer; list = parts; } else return null;
    for (let i = 0; i < list.length; i++) {
      const p = list[i], arg = list[i + 1]?.arg;
      if (p.at !== undefined) { s.part = p.at; continue; }
      if (p.name === 'layer' && !s.layer) { const l = arg !== undefined && layerIn(s.comp, arg); if (!l) return null; s.layer = l; i++; continue; }
      if (!s.layer) return null;
      if (p.name === 'effect') { const n = arg !== undefined ? effectIn(s.layer, arg) : -1; if (n < 0) return null; s.effect = n; i++; continue; }
      if (s.effect !== undefined && !s.path.length) {
        const id = p.arg !== undefined ? paramIn(s.layer.effects[s.effect], p.arg) : p.name === 'param' && arg !== undefined ? (i++, paramIn(s.layer.effects[s.effect], arg)) : null;
        if (!id) return null; s.path = ['effects', s.effect, 'params', id, 'value']; continue;
      }
      if (p.name === 'text' || p.name === 'transform') continue;
      if (p.name === 'sourceText' && s.layer.text) { s.path = ['text', 'doc']; continue; }
      if (!s.path.length && /^[xy]Position$/.test(p.name ?? '')) { s.path = ['transform', 'position', p.name[0]]; continue; }
      if (!s.path.length && p.name && TRANSFORM[lower(p.name)]) { s.path = ['transform', TRANSFORM[lower(p.name)]]; continue; }
      if (p.name === 'content' || (s.items && p.arg !== undefined)) {
        const pool = s.items ?? s.layer.shapes ?? [], want = p.name === 'content' ? arg : p.arg, n = typeof want === 'number' ? want - 1 : pool.findIndex((x) => x.name === want); if (!pool[n]) return null;
        s.trail = [...(s.trail ?? ['shapes']), ...(s.items ? ['items'] : []), n]; s.items = pool[n].items ?? []; s.item = pool[n]; if (p.name === 'content') i++; continue;
      }
      if (s.item && p.name && Object.hasOwn(s.item, p.name)) { s.path = [...s.trail, p.name]; continue; }
      if (s.path.length) { if (/^(value|valueAtTime|style|fontSize|toString|trim)$/.test(p.name ?? '') || p.arg !== undefined) continue; s.more = true; break; }
      return null;
    }
    return s.path.length ? { comp: s.comp, layer: s.layer.id, path: s.path, part: s.part, more: s.more } : null;
  }
  // { refs, direct }: every property the expression reads, and whether it only passes one of them on.
  return function read(expr, compId, layer) {
    const src = strip(String(expr).slice(0, MAX)), vars = new Map(), refs = [], here = { comp: compId, layer };
    for (const m of src.matchAll(/(?:^|[;\n{,]|\b(?:var|let|const)\s)\s*([A-Za-z_$][\w$]*)\s*=(?!=)\s*/g)) { const c = scan(src, m.index + m[0].length); if (c && /^\s*(?:[;\n,}]|$)/.test(src.slice(c.end, c.end + 40))) vars.set(m[1], c.parts); }
    const names = /[A-Za-z_$][\w$]*/g; let m, last = null;
    while ((m = names.exec(src)) && refs.length < 60) {
      const prev = src.slice(Math.max(0, m.index - 1), m.index); if (prev === '.' || prev === '"' || prev === "'") continue;
      const c = scan(src, m.index); if (!c) continue;
      const r = follow(c.parts, here, vars); if (!r) continue;
      refs.push(r); last = { r, from: m.index, to: c.end }; names.lastIndex = Math.max(names.lastIndex, c.end);
    }
    const plain = !!last && !/\b(?:if|for|while|function|return|linear|ease|wiggle)\b/.test(src) && /^[\s;]*$/.test(src.slice(last.to)) && /(?:^|[;\n])\s*(?:[A-Za-z_$][\w$]*\s*=\s*)?$/.test(src.slice(0, last.from));
    return { refs, direct: plain && !last.r.more ? last.r : null, src };
  };
}
export const walkTo = (layer, path) => path.reduce((o, k) => o?.[k], layer);
export const hasExpr = (p) => isProp(p) && typeof p.expr === 'string' && p.expr.trim() !== '';
