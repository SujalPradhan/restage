import { h, $, $$, calm, icon, say } from './dom.js';
import { button, clearLayers } from './ui.js';
import { glass } from './glass.js';
import { live } from './stages.js';
import { remove } from './importer.js';
import { versions } from './store.js';

const VOICE = new URL('../library/voice/', import.meta.url), SPEED = 1.5, wait = (ms) => new Promise((r) => setTimeout(r, ms));
const go = (hash) => { if (location.hash === hash) return; history.pushState(null, '', hash); dispatchEvent(new PopStateEvent('popstate')); };
const until = async (test, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = test(); if (v) return v; await wait(60); } return null; };
const seen = (css) => $$(css).find((e) => e.getClientRects().length), at = (stage) => document.body.dataset.stage === stage;

/* Each stop says what to point at and how to get there from any other stop. `use` is what a click on it does. */
const upload = async () => { if (document.body.dataset.view !== 'import' || !at('start')) { go('#/'); await until(() => document.body.dataset.view === 'gallery'); go('#/import'); } await until(() => live.sample && seen('.samples .sample')); };
const project = async () => { if (live.view || (live.id && document.body.dataset.view === 'import' && !at('start'))) return; if (live.id && document.body.dataset.view === 'editor') { go(`#/import/${live.id}`); await until(() => live.review && at('result')); return; } await upload(); live.id = null; live.sample().then(() => live.id && localStorage.setItem('restage.tour', live.id)); await until(() => live.view); };
const stage = (id) => async () => {
  await project();
  if (!live.view) { live.review(id); await until(() => live.view?.at === id); return; }
  for (let i = 0; i < 9 && live.view && !live.view.has(id); i++) { const v = live.view, from = v.at; v.forward(); await until(() => v.at !== from || v.has(id), 12000); }
  if (live.view?.at !== id) live.view?.visit(id);
};
const result = async () => {
  await project(); if (live.view) { if (!live.view.has('preview')) await stage('preview')(); live.view.finish(); }
  await until(() => at('result') && live.review);
};
const inEditor = async () => { if (document.body.dataset.view === 'editor') return; await result(); seen('.go')?.click(); await until(() => document.body.dataset.view === 'editor' && seen('.prompt'), 20000); await wait(500); };
const FIELD = '.editor .panel .rows textarea, .editor .panel .rows input[type=text]:not(.hex)';
// Moving on early finishes the typing at once, ending the tour leaves the box as it is.
async function type(css, text, alive, over) {
  const e = seen(css); if (!e) return; const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value').set;
  for (let i = 1; i <= text.length; i++) { if (over()) return; if (!alive()) i = text.length; set.call(e, text.slice(0, i)); e.dispatchEvent(new Event('input', { bubbles: true })); if (alive()) await wait(55); }
  e.dispatchEvent(new Event('change', { bubbles: true }));
}
// Moves through the video, so both sides are seen moving together.
async function sweep(css, ms, alive) {
  const e = seen(css); if (!e) return; const from = performance.now(), end = Number(e.max), at = (t) => { e.value = t; e.dispatchEvent(new Event('input', { bubbles: true })); };
  if (!calm()) for (let k = 0; k < 1 && alive() && e.isConnected; k = (performance.now() - from) / ms) { at(k * end); await wait(50); }
  if (e.isConnected) at(end);
}
const STOPS = [
  { point: '.bring .slot', ready: async () => { if (document.body.dataset.view !== 'gallery') go('#/'); await until(() => seen('.bring .slot')); }, text: 'This is Restage. It turns After Effects and Premiere projects into videos anyone can edit. It starts here, with Upload your own.' },
  { point: '.importer .dropper', ready: upload, text: 'Click here to choose a project from your computer, or drop one anywhere on the page. It is read in this browser, so nothing is uploaded.' },
  { point: '.samples li', ready: upload, text: 'For this tour we will use our own After Effects project. You can download the original here, and open it in After Effects to compare.' },
  { point: '.inspect', ready: stage('open'), text: 'Step one. It opens the file and works out what it is: an After Effects project, with its picture beside it.' },
  { point: '.inspect', ready: stage('read'), text: 'Step two. It reads the compositions inside, with their names, sizes and lengths, just as the designer set them up.' },
  { point: '.inspect', ready: stage('layers'), text: 'Step three. Here is every layer, in the same order as the After Effects timeline. The bars show when each one is on screen, and the dots are its keyframes.' },
  { point: '.inspect', ready: stage('fields'), text: 'Step four. Layers become fields. The Title layer on the left becomes the Title field on the right, with the designer\'s own words in it.' },
  { point: '.inspect', ready: stage('media'), text: 'Step five. Pictures, video and sound are matched by name. If one were missing, it would say so here.' },
  { point: '.inspect', ready: stage('fonts'), text: 'Step six. Each font in the project is matched, and any swap is listed.' },
  { point: '.inspect', ready: stage('preview'), hold: 6200, text: 'Now watch it being rebuilt in the browser, one layer at a time, from the back to the front.' },
  { point: '.importer .panel', ready: result, text: 'That is the conversion. This list is everything you can edit. Untick anything that should stay as the designer made it.' },
  { point: '.versus .pair', clear: true, ready: async (alive) => { await result(); if (alive()) await live.example?.(alive)?.catch?.(() => {}); }, act: (alive) => sweep('.versus .scrub', 6000, alive), text: 'Does it match? This is a real After Effects project from Airbnb. One side is their own video, the other is ours, at the same moment.' },
  { point: FIELD, clear: true, ready: inEditor, act: (alive, over) => type(FIELD, 'WINTER LIGHTS', alive, over), text: 'Now the easy part. Change the title, and the video updates as you type.' },
  { point: '.editor .prompt', clear: true, ready: inEditor, act: async (alive, over) => { await type('.prompt input', 'Rebrand it for Numbrae and make it vertical', alive, over); if (alive()) await wait(300); if (!over()) seen('.prompt')?.requestSubmit(); }, text: 'Or just say what you want. One sentence gives it a new brand and a new shape.' },
  { point: '.editor .split', clear: true, ready: inEditor, text: 'Press Export, and the finished video is made right here, ready to download. That is the whole journey. Now try it with your own project.' },
];
export const lines = STOPS.map((s) => s.text);

let running = null;
export function tour() {
  running?.end(); live.id = null;
  // The last tour's copy of the sample goes, unless something was saved from it.
  const old = localStorage.getItem('restage.tour'); if (old && !versions.all().some((v) => v.templateId === old)) remove(old).catch(() => {});
  let i = -1, playing = true, turn = 0, timer = 0, over = false, mark = null, moving = false, muted = localStorage.getItem('restage.voice') === 'off';
  const ring = h('div', { class: 'tour-ring', 'aria-hidden': 'true' }), text = h('p', {}), no = h('span', { class: 'stage-no' }), audio = Object.assign(new Audio(), { defaultPlaybackRate: SPEED }), bar = h('i', { class: 'tour-bar', 'aria-hidden': 'true' });
  const back = button('Back', { ic: 'back', kind: 'only', hint: 'Back', onclick: () => { hold(); show(i - 1); } }), run = button('Pause', { ic: 'pause', kind: 'only', hint: 'Pause', onclick: () => (playing ? hold() : play()) });
  const next = button('Next', { kind: 'primary', onclick: () => step() }), voice = button('Turn voice off', { ic: 'sound', kind: 'only', onclick: () => { muted = !muted; localStorage.setItem('restage.voice', muted ? 'off' : 'on'); audio.muted = muted; faces(); } });
  const card = glass(h('aside', { class: 'coach', role: 'region', 'aria-label': 'Guided tour', tabIndex: -1 }, h('header', {}, no, h('span', { class: 'grow' }), voice, button('End the tour', { ic: 'x', kind: 'only', onclick: () => end() })), text, h('div', { class: 'coach-nav' }, back, run, h('span', { class: 'grow' }), next), bar), 12);
  // An open sheet covers and blocks the page, so the tour moves into it and rises above it.
  const home = () => { for (const e of [ring, card]) { e.removeAttribute('popover'); if (!over) document.body.append(e); } };
  const board = (d) => { for (const e of [ring, card]) { e.popover = 'manual'; d.append(e); e.showPopover(); } d.addEventListener('close', home, { once: true }); };
  const face = (b, art, label) => { b.replaceChildren(icon(art)); b.setAttribute('aria-label', label); b.title = label; };
  const faces = () => { face(run, playing ? 'pause' : 'play', playing ? 'Pause the tour' : 'Play the tour'); face(voice, muted ? 'mute' : 'sound', muted ? 'Turn voice on' : 'Turn voice off'); back.disabled = i < 1 || moving; next.disabled = moving; next.lastChild.textContent = i === STOPS.length - 1 ? 'Finish' : 'Next'; };
  const hold = () => { playing = false; audio.pause(); clearTimeout(timer); faces(); };
  const play = () => { playing = true; if (audio.src && !audio.ended && audio.currentTime > 0) audio.play().catch(() => {}); else later(900); faces(); };
  const later = (ms) => { clearTimeout(timer); const mine = turn; timer = setTimeout(() => { if (playing && mine === turn && !moving) step(true); }, ms); };
  const step = (own) => { if (moving) return; if (i === STOPS.length - 1) { if (own) return hold(); return end(); } show(i + 1); };

  async function show(n) {
    if (n < 0 || n >= STOPS.length || over) return;
    const mine = ++turn, s = STOPS[n], alive = () => !over && mine === turn; i = n; moving = true; clearTimeout(timer); audio.pause(); faces();
    if (card.popover) { home(); clearLayers(); }
    await s.ready(alive); if (!alive()) return;
    ring.classList.toggle('clear', !!s.clear); mark = await until(() => seen(s.point), 6000); if (!alive()) return; moving = false;
    const box = mark?.closest('dialog'); if (box) board(box);
    const small = innerWidth <= 900; (mark ?? document.body).scrollIntoView?.({ block: !small ? 'nearest' : mark?.offsetHeight > innerHeight / 3 ? 'start' : 'center', behavior: 'instant' }); no.textContent = `${n + 1} of ${STOPS.length}`; text.textContent = s.text; bar.style.setProperty('--p', (n + 1) / STOPS.length); place(); card.hidden = false; faces(); say(s.text);
    const began = Date.now(), least = s.hold ?? 0, spoken = Math.max(3200, s.text.split(' ').length * 330) / SPEED;
    audio.src = new URL(`tour-${String(n + 1).padStart(2, '0')}.m4a`, VOICE).href; audio.muted = muted;
    const acted = s.act ? wait(900).then(() => s.act(alive, () => over)) : null;
    const ended = () => { if (!alive()) return; Promise.resolve(acted).then(() => { if (alive()) later(Math.max(700, least - (Date.now() - began)) + (s.act ? 900 : 0)); }); };
    audio.onended = ended;
    const silent = () => { if (alive()) { audio.removeAttribute('src'); later(Math.max(least, spoken)); } }; audio.onerror = silent;
    if (playing) audio.play().catch((e) => { if (e.name === 'NotAllowedError') silent(); });
  }

  // The card sits beside what it talks about, wherever there is room.
  function place() {
    if (over) return; if (mark && !mark.isConnected) mark = seen(STOPS[i].point) ?? null;
    const r = mark?.getBoundingClientRect(); ring.hidden = !r || moving; if (!r) return;
    const pad = 8, a = { l: Math.max(6, r.left - pad), t: Math.max(6, r.top - pad), r: Math.min(innerWidth - 6, r.right + pad), b: Math.min(innerHeight - 6, r.bottom + pad) };
    Object.assign(ring.style, { left: `${a.l}px`, top: `${a.t}px`, width: `${Math.max(0, a.r - a.l)}px`, height: `${Math.max(0, a.b - a.t)}px` });
    if (innerWidth <= 900) { card.style.left = card.style.top = ''; return; }
    const w = card.offsetWidth, k = card.offsetHeight, g = 16, midX = (a.l + a.r) / 2 - w / 2, midY = (a.t + a.b) / 2 - k / 2, clamp = (v, max) => Math.max(14, Math.min(max, v));
    const spots = [[a.r + g, midY, innerWidth - a.r], [a.l - g - w, midY, a.l], [midX, a.b + g, 0], [midX, a.t - g - k, 0]], fits = card.popover ? -1 : spots.findIndex(([x, y, side], j) => (j < 2 ? side >= w + g + 14 : j === 2 ? y + k <= innerHeight - 14 : y >= 14));
    const [x, y] = card.popover ? [a.r - w, a.b + g] : fits < 0 ? [innerWidth - w - 24, innerHeight - k - 24] : spots[fits];
    card.style.left = `${clamp(x, innerWidth - w - 14)}px`; card.style.top = `${clamp(y, innerHeight - k - 14)}px`;
  }
  const off = new AbortController(), on = (e, f, o = {}) => addEventListener(e, f, { signal: off.signal, ...o });
  on('click', (e) => {
    if (!e.isTrusted || card.contains(e.target)) return;
    if (mark?.contains(e.target) && e.target.closest('.bring .slot, .sample')) { e.preventDefault(); e.stopPropagation(); return step(); }
    hold();
  }, { capture: true });
  on('keydown', (e) => { if (e.key === 'Escape' && !$('dialog[open]')) { e.preventDefault(); end(); } }, { capture: true });
  on('resize', place); on('scroll', place, { capture: true, passive: true }); on('visibilitychange', () => { if (document.hidden) hold(); });
  const follow = setInterval(place, 150);
  function end() { if (over) return; over = true; turn++; clearTimeout(timer); clearInterval(follow); off.abort(); audio.pause(); audio.removeAttribute('src'); ring.remove(); card.remove(); running = null; document.body.classList.remove('touring'); live.view?.play(); }
  card.hidden = true; document.body.classList.add('touring'); document.body.append(ring, card); running = { end, hold, play, show, get at() { return i; }, get moving() { return moving; }, get playing() { return playing; } }; show(0); return running;
}
