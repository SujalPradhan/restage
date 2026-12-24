import { h, $, $$, calm, icon, say } from './dom.js';
import { button } from './ui.js';
import { strip, timeline } from './pipeline.js';

// How long a stage stays up on its own, in ms.
const STAGES = {
  open: ['Open the file', 'First it works out what the file is.', 1500],
  read: ['Read the project', 'Every composition inside, with its size, length and number of layers.', 1900],
  layers: ['Find the layers', 'In the same order as in the original timeline. Bars show when a layer is on screen, dots are its keyframes.', 2800],
  fields: ['Turn layers into fields', 'The layer in the project, and the field it becomes.', 2600],
  media: ['Match pictures, video and sound', 'Projects only link to their media, so each file is matched by name.', 1700],
  fonts: ['Match the fonts', 'The font in the project, and the one it is drawn with.', 1700],
  preview: ['Rebuild it, layer by layer', 'From the back to the front. Choose a layer to stop there.', 1600],
};
const IDS = Object.keys(STAGES), KINDS = { text: 'type', image: 'image', color: 'drop', number: 'sliders', toggle: 'sliders', audio: 'music' }, LAYERS = { text: 'type', shape: 'drop', solid: 'drop', footage: 'image', comp: 'layers', audio: 'music' };
const MOST = 200;

// What the guided tour can reach on the import page.
export const live = { view: null, sample: null, review: null, compare: null };

const list = (rows, row, cls) => (rows.length ? h('ul', { class: `found ${cls}` }, rows.slice(0, MOST).map((r, i) => { const li = row(r, i); li.style.setProperty('--n', Math.min(i, 14)); return li; }), rows.length > MOST && h('li', { class: 'found-more' }, `And ${(rows.length - MOST).toLocaleString('en')} more`)) : null);
const nothing = (text) => h('p', { class: 'found-none' }, text);
const badge = (ok, text) => h('span', { class: 'badge', data: { ok: String(ok) } }, icon(ok ? 'check' : 'alert'), text);

/* The stages of an import, one at a time. The import waits while a stage is held.
   `skip` ends it early, `auto` moves on by itself. */
export function conversion({ auto = true, skip }) {
  const pages = new Map(), line = strip(Object.fromEntries(IDS.map((id, i) => [id, { label: STAGES[id][0], run: () => { pause(); visit(i); } }])));
  const body = h('div', { class: 'stage-body' }), title = h('h2', { tabIndex: -1 }), text = h('p', {}), step = h('span', { class: 'stage-no' });
  const back = button('Back', { ic: 'back', kind: 'only', hint: 'Back', onclick: () => { pause(); visit(index - 1); } }), next = button('Next', { onclick: () => { pause(); forward(); } });
  const run = button('Pause', { ic: 'pause', kind: 'primary', onclick: () => (auto ? pause() : play()) }), out = button('Skip to the result', { kind: 'quiet', onclick: () => finish() });
  const el = h('section', { class: 'inspect', 'aria-label': 'What was found' }, h('header', {}, step, title, text), body), nav = h('div', { class: 'stage-nav' }, back, run, next, out);
  const got = h('ul', { class: 'gathered' }), panel = h('aside', { class: 'panel gathering', 'aria-label': 'Found so far' }, h('h2', {}, 'Found so far'), got);
  let index = -1, timer = 0, release = null, over = false, stop = null, urls = [], settle; const done = new Promise((ok) => { settle = ok; });

  const show = () => { run.replaceChildren(icon(auto ? 'pause' : 'play'), h('span', {}, auto ? 'Pause' : 'Play')); run.setAttribute('aria-pressed', String(!auto)); back.disabled = index < 1; const last = index === IDS.length - 1; next.lastChild.textContent = last ? 'See the result' : 'Next'; el.toggleAttribute('data-held', !auto); };
  const wait = (ms) => { clearTimeout(timer); if (auto && !over) timer = setTimeout(forward, ms); };
  function pause() { auto = false; clearTimeout(timer); show(); }
  function play() { auto = true; show(); wait(500); }
  function finish() { if (over) return; over = true; clearTimeout(timer); clear(); release?.(); release = null; settle(); skip?.(); }
  function forward() {
    if (over) return;
    if (index === IDS.length - 1) return finish();
    if (pages.has(IDS[index + 1])) return visit(index + 1);
    clearTimeout(timer); const go = release; release = null; go?.();
  }
  function clear() { stop?.(); stop = null; urls.splice(0).forEach(URL.revokeObjectURL); }
  function visit(i) {
    const id = IDS[i], page = pages.get(id); if (!page || over) return;
    clear(); index = i; el.dataset.step = id; title.textContent = STAGES[id][0]; text.textContent = STAGES[id][1]; step.textContent = `${i + 1} of ${IDS.length}`;
    for (const k of IDS) line.pressed(k, k === id);
    const made = PAGES[id](page), node = made.el ?? made; body.replaceChildren(node); body.scrollTop = 0; stop = made.stop ?? null;
    show(); say(`${STAGES[id][0]}. ${page.detail ?? ''}`); wait(calm() ? STAGES[id][2] : (made.time ?? 0) + STAGES[id][2]);
  }
  function add(id, found, s = {}) {
    if (!pages.has(id)) { const li = h('li', {}, h('strong', {}, s.detail || STAGES[id][0]), h('small', {}, STAGES[id][0])); got.append(li); }
    pages.set(id, { ...found, detail: s.detail }); line.set({ id, state: s.state ?? 'done', detail: s.detail });
  }

  const PAGES = {
    open: ({ rows }) => h('div', { class: 'file-card' }, h('span', { class: 'orb big', 'aria-hidden': 'true' }, icon('file')), h('dl', {}, rows.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', { dir: 'auto' }, v))))),
    read: ({ rows }) => list(rows, ([name, size, length, layers], i) => h('li', { class: i ? '' : 'main' }, h('span', { class: 'orb', 'aria-hidden': 'true' }, icon(i ? 'layers' : 'play')), h('strong', { dir: 'auto' }, name, !i && h('small', {}, 'The finished video')), h('span', {}, size), h('span', {}, length), h('span', {}, layers)), 'comps-found') ?? nothing('No composition was found.'),
    layers: ({ scene }) => { const t = timeline(scene, { duration: scene.comps[scene.main].duration || 1, seek() {}, numbers: true }); return t.el; },
    fields: ({ rows }) => list(rows, ([layer, where, label, type, value]) => h('li', {}, h('span', { class: 'from' }, h('strong', { dir: 'auto', title: layer }, layer), h('small', { dir: 'auto' }, where)), h('i', { class: 'thread', 'aria-hidden': 'true' }), h('span', { class: 'to' }, type === 'color' ? swatch(value) : h('span', { class: 'orb', 'aria-hidden': 'true' }, icon(KINDS[type] ?? 'sliders')), h('span', { class: 'grow' }, h('strong', { dir: 'auto' }, label), h('small', { dir: 'auto' }, value))), h('span', { class: 'sr' }, '')), 'map') ?? nothing('Nothing in this project can be edited.'),
    media: ({ rows }) => list(rows, ([name, kind, ok, blob]) => { let pic = null; if (blob) { const u = URL.createObjectURL(blob); urls.push(u); pic = h('img', { src: u, alt: '' }); } return h('li', {}, h('span', { class: 'thumb' }, pic ?? icon(kind === 'video' ? 'play' : kind === 'audio' || kind === 'sound' ? 'music' : 'image')), h('span', { class: 'grow' }, h('strong', { dir: 'auto' }, name), h('small', {}, kind)), badge(ok, ok ? 'Found' : 'Missing, add it next')); }, 'files-found') ?? nothing('This project uses no media files.'),
    fonts: ({ rows }) => list(rows, ([from, use, ok]) => h('li', {}, h('span', { class: 'orb', 'aria-hidden': 'true' }, icon('type')), h('strong', { dir: 'auto' }, from), h('i', { class: 'thread', 'aria-hidden': 'true' }), h('strong', { class: 'grow', style: `font-family:"${String(use).replace(/["\\;{}<>]/g, '')}",sans-serif` }, use), badge(ok, ok ? 'Same font' : 'Close match')), 'fonts-found') ?? nothing('This project uses no fonts.'),
    preview: ({ T, time, scene }) => rebuild(T, time, scene),
  };
  const swatch = (v) => { const c = h('i', { class: 'chip big' }); c.style.setProperty('--c', /^#[0-9a-f]{3,8}$/i.test(v) ? v : 'transparent'); return c; };

  // Draws the main composition again with one more layer each time.
  function rebuild(T, time, scene) {
    const no = (l) => { const i = scene.comps[l.comp ?? scene.main]?.layers.findIndex((x) => x.id === l.id) ?? -1; return i < 0 ? '' : i + 1; };
    const canvas = h('canvas', { width: T.canvas.width, height: T.canvas.height, role: 'img', 'aria-label': 'The picture so far' }), ctx = canvas.getContext('2d'), on = T.scene?.order?.().filter((l) => l.in <= time && l.out > time) ?? [], n = on.length;
    let alive = true, at = 0, raf = 0;
    const paint = async (k) => {
      T.scene?.reveal?.(k >= n ? null : new Set(on.slice(0, k).map((l) => l.id)));
      const put = () => { if (!alive || at !== k) return; T.seek(time); ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(T.canvas, 0, 0); };
      at = k; put(); await T.ready?.(time)?.catch?.(() => {}); put();
      rows.forEach((r, i) => { r.dataset.on = i < k ? (i === k - 1 ? 'now' : 'yes') : 'no'; }); const now = rows[k - 1]; if (now) { const box = now.parentElement; box.scrollTop = now.offsetTop - box.clientHeight / 2; }
    };
    const rows = on.map((l, i) => h('button', { type: 'button', class: 'build-row', onclick: () => { pause(); clearTimeout(raf); paint(i + 1); } }, h('span', { class: 'no' }, no(l)), icon(LAYERS[l.type] ?? 'layers'), h('span', { class: 'grow', dir: 'auto' }, l.name || l.type)));
    const each = Math.max(70, Math.min(480, 5200 / Math.max(1, n)));
    const tick = (k) => { if (!alive) return; paint(k); if (k < n) raf = setTimeout(tick, each, k + 1); };
    if (n && !calm()) raf = setTimeout(tick, 250, 1); else paint(n);
    return { el: h('div', { class: 'build' }, h('div', { class: 'build-pic' }, canvas), n > 0 && h('div', { class: 'build-list' }, [...rows].reverse())), time: n && !calm() ? each * n + 250 : 0, stop: () => { alive = false; clearTimeout(raf); T.scene?.reveal?.(null); } };
  }

  show();
  return {
    el, nav, panel, line, done, pause, play, finish, forward, get at() { return IDS[index]; }, get over() { return over; }, get held() { return !auto; }, has: (id) => pages.has(id), visit: (id) => visit(IDS.indexOf(id)),
    // Shows what a stage found and resolves when it is time for the next.
    checkpoint(id, found, s) { add(id, found, s); if (over) return null; const held = new Promise((ok) => { release = ok; }); visit(IDS.indexOf(id)); return held; },
    add,
    start(id) { visit(Math.max(0, IDS.indexOf(id))); },
    destroy() { over = true; clearTimeout(timer); clear(); release?.(); release = null; },
  };
}
