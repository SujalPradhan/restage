import { h, $, $$, icon } from './dom.js';
import { getJSON, templateUrl } from './host.js';

export const plural = (n, one, many = `${one}s`) => `${Number(n).toLocaleString('en')} ${n === 1 ? one : many}`;
export const seconds = (s) => (s < 60 ? `${Number(s.toFixed(s < 10 ? 1 : 0))} s` : `${Math.floor(Math.round(s) / 60)} min${Math.round(s) % 60 ? ` ${Math.round(s) % 60} s` : ''}`);

/* The steps a file goes through, in the order they are shown */
const STEPS = [['open', 'File', 'file'], ['read', 'Project', 'project'], ['layers', 'Layers', 'layers'], ['fields', 'Fields', 'sliders'], ['media', 'Media', 'image'], ['fonts', 'Fonts', 'type'], ['preview', 'Video', 'play']];
const WORDS = { run: 'in progress', done: 'done', warn: 'needs a look', fail: 'did not work' };

// `actions` turns a step into a button: { layers: { label, run } }.
export function strip(actions = {}) {
  const nodes = new Map(STEPS.map(([id, title, art]) => {
    const act = actions[id], detail = h('small', {}), state = h('span', { class: 'sr' });
    const node = h(act ? 'button' : 'div', { class: 'node', ...(act ? { type: 'button', title: act.label, onclick: act.run, disabled: true } : {}) }, h('span', { class: 'orb', 'aria-hidden': 'true' }, icon(art)), h('span', { class: 'node-text' }, h('strong', {}, title), state, detail));
    return [id, { li: h('li', { data: { step: id, state: 'wait' } }, node), node, detail, state }];
  }));
  const el = h('ol', { class: 'strip', 'aria-label': 'What happened to the file' }, [...nodes.values()].map((n) => n.li));
  return {
    el,
    set({ id, state, detail }) {
      const n = nodes.get(id); if (!n) return;
      n.li.dataset.state = state; n.state.textContent = WORDS[state] ? `, ${WORDS[state]}. ` : '';
      if (detail !== undefined) { n.detail.textContent = detail ?? ''; n.detail.title = detail ?? ''; }
      if (n.node.matches('button')) n.node.disabled = !['done', 'warn'].includes(state);
    },
    fill(steps) { for (const s of steps ?? []) this.set(s); },
    pressed(id, on) { nodes.get(id)?.node.setAttribute('aria-pressed', String(on)); },
  };
}

// The whole view for "About the original". `about` is { report, scene }.
export function pipelineView({ report, scene }, manifest, duration, seek) {
  const line = strip(); line.fill(report.steps);
  const box = h('div', { class: 'about' }, line.el, facts(report, manifest));
  let lanes = null; const fold = h('details', { ontoggle: () => { if (fold.open && !lanes) { lanes = timeline(scene, { duration, seek }); fold.append(lanes.el); } } }, h('summary', {}, 'Every layer, over time'));
  if (scene) box.append(fold);
  return { el: box, time: (t) => lanes?.time(t) };
}

/* What a manifest offers, in counts and in words */
export function offers(manifest) {
  const own = manifest.slots.filter((s) => !s.locked && !(s.type === 'number' && s.for)), n = (f) => own.filter(f).length;
  return [[n((s) => s.type === 'text'), 'text'], [n((s) => s.type === 'image'), 'picture'], [n((s) => s.type === 'color'), 'colour'], [n((s) => s.type === 'audio'), 'sound'], [n((s) => s.type === 'number' && !s.toggle), 'slider'], [n((s) => s.toggle), 'switch', 'switches']].filter((x) => x[0]).map(([c, one, many]) => plural(c, one, many));
}
export function facts(report, manifest) {
  const s = report.stats ?? {}, number = (n, one, many) => (n ? h('li', {}, h('strong', {}, Number(n).toLocaleString('en')), h('span', {}, n === 1 ? one : many)) : null);
  const names = (g) => manifest.slots.filter((x) => x.group === g.id && !x.locked && !(x.type === 'number' && x.for)).map((x) => { const low = x.label.toLowerCase(), pre = `${g.label.toLowerCase()} `, t = low.startsWith(pre) ? x.label.slice(pre.length) : x.label; return t.charAt(0).toUpperCase() + t.slice(1); });
  const rows = manifest.groups.map((g) => [g, names(g)]).filter(([, l]) => l.length);
  return h('div', { class: 'facts' },
    h('section', {}, h('h3', {}, 'What came from the file'), h('ul', { class: 'numbers' }, number(s.comps, 'scene', 'scenes'), number(s.layers, 'layer', 'layers'), number(s.keyframes, 'keyframe', 'keyframes'), number(s.expressions, 'expression', 'expressions'), number(s.effects, 'effect', 'effects'))),
    h('section', {}, h('h3', {}, 'What you can change'), rows.length ? h('dl', { class: 'offer' }, rows.map(([g, l]) => [h('dt', {}, g.label), h('dd', {}, l.length > 9 ? `${l.slice(0, 8).join(', ')} and ${l.length - 8} more` : l.join(', '))])) : h('p', {}, 'Its shape only. Nothing else was found that can be edited.')));
}

/* The layers of the project as bars over time */
const KINDS = { text: ['Words', 'type'], shape: ['Shape', 'drop'], solid: ['Colour', 'drop'], footage: ['Picture or video', 'image'], comp: ['Scene', 'layers'], audio: ['Sound', 'music'], null: ['Helper', 'sliders'], adjustment: ['Adjustment', 'sliders'], camera: ['Camera', 'sliders'], light: ['Light', 'sliders'] };
const TONE = { text: 'text', shape: 'shape', solid: 'shape', footage: 'picture', comp: 'comp', audio: 'sound' };
const MAX_ROWS = 160, MAX_KEYS = 40;

// Times of a layer's own keyframes. The walk is bounded because the project is not ours.
function keyTimes(layer) {
  const out = new Set(), todo = [layer.transform, layer.text, layer.effects, layer.masks, layer.shapes, layer.audioLevels, layer.remap]; let left = 6000;
  while (todo.length && left-- > 0 && out.size < MAX_KEYS * 4) {
    const v = todo.pop(); if (!v || typeof v !== 'object') continue;
    if (!Array.isArray(v) && Array.isArray(v.k)) { for (const k of v.k.slice(0, 200)) if (Number.isFinite(k?.t)) out.add(Math.round(k.t * 100) / 100); continue; }
    for (const x of Array.isArray(v) ? v.slice(0, 400) : Object.values(v)) if (x && typeof x === 'object') todo.push(x);
  }
  return [...out].sort((a, b) => a - b).slice(0, MAX_KEYS);
}

// ctx: { duration, seek(t) }
export function timeline(scene, ctx) {
  const main = scene.comps?.[scene.main], from = main?.workArea?.[0] ?? 0, total = Math.max(0.1, ctx.duration), pct = (t) => `${(Math.max(0, Math.min(1, t / total)) * 100).toFixed(3)}%`;
  const head = h('i', { class: 'playhead', 'aria-hidden': 'true' }), tree = h('ul', { class: 'layer-rows', role: 'tree', 'aria-label': 'Layers' }), seen = new Set(), rows = [];
  // `at` turns this composition's time into the video's time; lo and hi are what the parent lets through.
  const build = (compId, at, lo, hi, depth, path) => {
    const list = scene.comps?.[compId]?.layers ?? [], out = [];
    for (const [no, l] of list.slice(0, MAX_ROWS).entries()) {
      const a = Math.max(lo, at(Number(l.in) || 0)), b = Math.min(hi, at(Number(l.out) || 0)); if (b - a <= 0.001) continue;
      const kind = KINDS[l.type] ?? ['Layer', 'layers']; seen.add(l.type);
      const nested = l.type === 'comp' && scene.comps?.[l.comp]?.layers?.length > 0 && depth < 6 && !path.includes(l.comp), rate = (Number(l.stretch) || 100) / 100, start = Number(l.start) || 0;
      const name = String(l.name || kind[0]), mid = Math.min(b, a + Math.max(0.4, (b - a) * 0.5));
      const bar = h('span', { class: 'layer-bar', data: { tone: TONE[l.type] ?? 'plain' } });
      bar.style.left = pct(a); bar.style.width = `max(4px, ${((b - a) / total) * 100}%)`;
      for (const t of keyTimes(l)) { const u = at(t); if (u > a && u < b) { const d = h('i', {}); d.style.left = `${((u - a) / (b - a)) * 100}%`; bar.append(d); } }
      const twist = h('span', { class: 'twist' }, nested && icon('down')), kids = nested ? h('ul', { role: 'group', hidden: true }) : null;
      const row = h('div', { class: 'layer-row' }, h('span', { class: 'layer-name', title: name }, twist, ctx.numbers && h('span', { class: 'no' }, no + 1), icon(kind[1]), h('span', {}, name)), h('span', { class: 'layer-track' }, bar));
      row.style.setProperty('--d', depth);
      const li = h('li', { role: 'treeitem', tabIndex: -1, 'aria-expanded': nested ? 'false' : null, 'aria-level': depth + 1, 'aria-label': `${name}, ${kind[0].toLowerCase()}, ${seconds(a)} to ${seconds(b)}` }, row, kids);
      const toggle = (on = kids.hidden) => { if (!nested) return; if (on && !kids.childElementCount) kids.append(...build(l.comp, l.remap ? (t) => a + t * rate : (t) => at(start + t * rate), a, b, depth + 1, [...path, l.comp])); kids.hidden = !on; li.setAttribute('aria-expanded', String(on)); legend(); };
      const item = { li, l, compId, a, b, mid, toggle, nested, kids };
      li._row = item; rows.push(item);
      twist.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
      row.addEventListener('click', (e) => { const r = $('.layer-track', row).getBoundingClientRect(); focus(li); ctx.seek(e.clientX >= r.left ? ((e.clientX - r.left) / r.width) * total : mid); });
      out.push(li);
    }
    if (list.length > MAX_ROWS) out.push(h('li', { role: 'none', class: 'layer-more' }, `And ${list.length - MAX_ROWS} more`));
    return out;
  };
  const focus = (li) => { for (const x of $$('[role=treeitem][tabindex="0"]', tree)) x.tabIndex = -1; li.tabIndex = 0; li.focus({ preventScroll: true }); li.firstElementChild.scrollIntoView({ block: 'nearest' }); };
  tree.addEventListener('keydown', (e) => {
    const li = e.target.closest('[role=treeitem]'); if (!li) return;
    const all = $$('[role=treeitem]', tree).filter((x) => !x.parentElement.closest('[hidden]')), i = all.indexOf(li), it = li._row, open = li.getAttribute('aria-expanded') === 'true';
    const go = { ArrowDown: () => all[i + 1], ArrowUp: () => all[i - 1], Home: () => all[0], End: () => all.at(-1), ArrowRight: () => { if (it.nested && !open) it.toggle(true); else if (open) return all[i + 1]; }, ArrowLeft: () => { if (open) it.toggle(false); else return li.parentElement.closest('[role=treeitem]'); }, Enter: () => ctx.seek(it.mid), ' ': () => ctx.seek(it.mid) }[e.key];
    if (!go) return;
    e.preventDefault(); e.stopPropagation(); const to = go(); if (to) focus(to);
  });
  const key = h('p', { class: 'layer-key', 'aria-hidden': 'true' });
  const legend = () => key.replaceChildren(...[['text', 'Words'], ['footage', 'Pictures and video'], ['shape', 'Shapes and colour'], ['comp', 'Scenes, open them to look inside'], ['audio', 'Sound']].filter(([t]) => seen.has(t) || (t === 'shape' && seen.has('solid'))).map(([t, w]) => h('span', {}, h('i', { data: { tone: TONE[t] } }), w)));
  tree.append(...build(scene.main, (t) => t - from, 0, total, 0, [scene.main]));
  if (tree.firstElementChild) tree.firstElementChild.tabIndex = 0; else tree.append(h('li', { role: 'none', class: 'layer-more' }, 'There are no layers in this composition.'));
  // A single scene that fills the whole video says nothing by itself, so it starts open.
  if (rows.length === 1 && rows[0].nested) rows[0].toggle(true);
  legend();
  const el = h('div', { class: 'layers' }, h('div', { class: 'layer-scroll' }, h('div', { class: 'layer-body' }, tree, h('div', { class: 'head-lane', 'aria-hidden': 'true' }, head))), key);
  return {
    el, time(t) { head.style.left = pct(t); },
    // Marks the layers a field changes, opening nothing.
    mark(refs) { const want = new Set((refs ?? []).map((r) => `${r.comp}/${r.layer}`)); for (const r of rows) r.li.toggleAttribute('data-mark', want.has(`${r.compId}/${r.l.id}`)); },
  };
}

/* The built-in templates, described in the same way as an upload */
const count = (o, test) => { let n = 0; const todo = [o]; while (todo.length) { const v = todo.pop(); if (!v || typeof v !== 'object') continue; n += test(v); todo.push(...(Array.isArray(v) ? v : Object.values(v))); } return n; };
function fromAfterEffects(s) {
  return { main: s.main, comps: Object.fromEntries(Object.entries(s.comps).map(([id, c]) => [id, { ...c, id, name: id.replaceAll('_', ' '), layers: c.layers.map((l) => ({ ...l, name: String(l.name).replaceAll('_', ' ') })) }])) };
}
const CLIPS = { sequence: 'comp', video: 'footage', still: 'footage', graphic: 'text', title: 'shape', matte: 'solid', adjustment: 'adjustment' };
function fromPremiere(s) {
  const layer = (c, id) => ({ id, name: c.kind === 'graphic' ? c.text?.text ?? c.name : c.name, type: CLIPS[c.kind] ?? 'footage', in: c.start, out: c.end, start: c.start - (c.in ?? 0), comp: c.ref, transform: Object.values(c).flatMap((v) => (Array.isArray(v) ? [{ k: v }] : v && typeof v === 'object' ? Object.values(v).filter(Array.isArray).filter((x) => x[0]?.t !== undefined).map((k) => ({ k })) : [])) });
  return { main: s.main, comps: Object.fromEntries(Object.entries(s.sequences).map(([id, q]) => [id, { id, name: id, duration: q.end, layers: q.clips.map((c, i) => [c, i]).sort((a, b) => b[0].track - a[0].track || a[0].start - b[0].start).map(([c, i]) => layer(c, i)) }])) };
}
function fromMogrt(s) {
  const names = new Set(s.comps.map((c) => c.name));
  const type = (l) => (l.null_layer ? 'null' : l.adjustment_layer ? 'adjustment' : l.type === 'TextLayer' ? 'text' : l.type === 'ShapeLayer' ? 'shape' : names.has(l.source) ? 'comp' : 'footage');
  return { main: s.comps[0].name, comps: Object.fromEntries(s.comps.map((c) => [c.name, { id: c.name, name: c.name, duration: c.duration, layers: c.layers.map((l) => ({ id: l.index, name: l.name, type: type(l), in: l.in, out: l.out, start: 0, comp: l.source, transform: Object.values(l.props ?? {}).filter((p) => p.keys).map((p) => ({ k: p.keys })) })) }])) };
}
export async function builtIn(id, manifest) {
  const raw = await getJSON(new URL('scene.json', templateUrl(id)), null); if (!raw) return null;
  const scene = raw.sequences ? fromPremiere(raw) : Array.isArray(raw.comps) ? fromMogrt(raw) : fromAfterEffects(raw), comps = Object.values(scene.comps), layers = comps.reduce((n, c) => n + c.layers.length, 0);
  const stats = { comps: comps.length, layers, keyframes: count(raw, (v) => (Array.isArray(v) && Number.isFinite(v[0]?.t) && v[0].v !== undefined ? v.length : 0)), expressions: count(raw, (v) => (typeof v.expression === 'string' ? 1 : 0)), effects: count(raw, (v) => (Array.isArray(v.effects) ? v.effects.length : 0)) };
  const own = manifest.slots.filter((s) => !s.locked && !(s.type === 'number' && s.for)).length, src = manifest.source ?? {};
  const steps = [['open', src.file ?? manifest.name], ['read', src.app ?? ''], ['layers', `${plural(stats.comps, 'scene')}, ${plural(layers, 'layer')}`], ['fields', `${plural(own, 'thing')} to change`], ['media', 'Demo pictures, yours to replace'], ['fonts', (src.substitutions ?? []).length ? `${src.substitutions.length} replaced` : (src.fonts ?? []).join(', ')], ['preview', seconds(manifest.duration)]].map(([k, detail]) => ({ id: k, state: 'done', detail }));
  return { scene, report: { steps, stats } };
}
