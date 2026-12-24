import { h, $, $$, icon, calm, clock, debounce, say } from './dom.js';
import { arrows, button, byKeyboard, popover, menuItem, toast, sheet } from './ui.js';
import { glass } from './glass.js';
import { instance, getLibrary, getPresets, getHealth, filmUrl, ROOT, templateUrl } from './host.js';
import { Store, versions, urlOf, isLogo, supply, SOURCE_LOCALE } from './store.js';
import { Fields, describe, listed, takeImage } from './fields.js';
import { ambient } from './ambient.js';
import { runExport, exporting, holdSound, languageName } from './export-ui.js';
import { formatsOf, ratio as ratioOf, shapeArt, shapeName } from './shapes.js';
import { mediaRefs } from './importer.js';
import { builtIn, pipelineView } from './pipeline.js';
import { LOCALES } from '../engine/core.js';

const native = (l) => { try { return new Intl.DisplayNames(l, { type: 'language' }).of(l.split('-')[0]); } catch { return ''; } };
const ago = (t) => { const s = (Date.now() - t) / 1000; return s < 60 ? 'Just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : new Date(t).toLocaleDateString('en', { day: 'numeric', month: 'short' }); };

export async function editor(entry, versionId, leave) {
  const [inst, presets, lib] = await Promise.all([instance(entry.id), entry.pkg ? entry.pkg.presets ?? {} : getPresets(entry.id), getLibrary()]);
  if (entry.pkg) supply(mediaRefs(entry.pkg));
  const { T, manifest } = inst, store = new Store(entry.id, manifest, presets);
  const saved = versionId && versions.all().find((v) => v.id === versionId);
  const opened = saved && store.open(saved.state.doc, `Opened ${saved.name}`) && store.entries[store.index - 1];
  const off = new AbortController(), on = (t, e, f) => t.addEventListener(e, f, { signal: off.signal });
  const pops = [], pop = (...a) => { const p = popover(...a); pops.push(p); return p; };
  const brands = lib.brands.filter((b) => presets.brands?.[b.id]), locales = [SOURCE_LOCALE, ...Object.keys(presets.translations ?? {}).filter((l) => LOCALES[l])];
  const brandValues = (id) => presets.brands?.[id]?.values ?? presets.brands?.[id] ?? {};
  const home = manifest.posterTime ?? 0, ratio = (f) => ratioOf(f, manifest);
  let time = home, playing = false, alive = true, raf = 0, dirty = false, last = 0, glide = null, issues = [], commands = null, ai = false, noAI = false;

  /* Stage and playback. The length can change with the values, so it is read from T every time. */
  const canvas = h('canvas', { class: 'screen', role: 'img', 'aria-label': `${manifest.name}, preview` }), ctx = canvas.getContext('2d');
  const stage = h('div', { class: 'stage' }, canvas), wrap = h('div', { class: 'stage-wrap' }, stage);
  const audio = new Audio(); audio.loop = true; audio.volume = 0.8;
  const music = manifest.slots.find((s) => s.type === 'audio');
  const playBtn = button('Play', { ic: 'play', kind: 'only', hint: 'Play (Space)', onclick: () => toggle() });
  const muteBtn = button('Mute', { ic: 'sound', kind: 'only', onclick: () => { audio.muted = !audio.muted; soundIcon(); } });
  const scrub = h('input', { type: 'range', class: 'scrub', min: 0, step: 1 / Math.min(30, manifest.fps), 'aria-label': 'Position', oninput: () => { pause(); glide = null; time = Number(scrub.value); draw(); } });
  const marks = h('div', { class: 'marks', 'aria-hidden': 'true' }), stamp = h('span', { class: 'stamp' });
  const transport = glass(h('div', { class: 'transport' }, playBtn, h('div', { class: 'track' }, marks, scrub), stamp, music && muteBtn, button('Compare with the original', { ic: 'compare', kind: 'only', hint: 'Compare with the original', onclick: () => original() })), 2.5);
  const swap = (b, name, label) => { b.replaceChildren(icon(name)); b.setAttribute('aria-label', label); b.title = label; };
  const soundIcon = () => { const none = !store.value(music?.id); muteBtn.disabled = none; swap(muteBtn, none || audio.muted ? 'mute' : 'sound', none ? 'No soundtrack' : audio.muted ? 'Unmute' : 'Mute'); };
  const sceneTimes = manifest.groups.map((g) => g.time).filter((t, i, l) => t != null && l.indexOf(t) === i);

  const blit = () => {
    if (canvas.width !== T.canvas.width || canvas.height !== T.canvas.height) { canvas.width = T.canvas.width; canvas.height = T.canvas.height; fit(); }
    ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(T.canvas, 0, 0); ambient(canvas);
  };
  // Footage inside a project may need a moment to reach the exact frame, so a still picture is drawn once more when it has.
  function settleFootage() { if (!T.ready || playing || glide) return; const t = time; T.ready(t).then(() => { if (alive && !playing && t === time) { T.seek(t); blit(); } }).catch(() => {}); }
  const draw = () => { dirty = true; if (!raf) raf = requestAnimationFrame(frame); };
  let marked = 0, synced = 0;
  function frame(now) {
    raf = 0; if (!alive) return;
    const dt = Math.min(1.5, Math.max(0, now - last) / 1000); last = now;
    if (glide) {
      const k = Math.min(1, Math.max(0, now - glide.at) / 380), e = 1 - (1 - k) ** 3;
      time = glide.from + (glide.to - glide.from) * e; if (k === 1) glide = null; dirty = true;
    } else if (playing) {
      time += dt;
      if (audio.src && !audio.paused && now - synced > 1000 && Math.abs(audio.currentTime - time % (audio.duration || 1e9)) > 0.2) { synced = now; audio.currentTime = time % (audio.duration || 1e9); }
      if (time >= T.duration) { time = T.duration; pause(); }
      dirty = true;
    }
    if (dirty) {
      dirty = false; time = Math.min(time, T.duration); T.seek(time); blit(); settleFootage();
      if (marked !== T.duration) { marked = T.duration; scrub.max = T.duration; marks.replaceChildren(...sceneTimes.length > 1 ? sceneTimes.map((t) => h('i', { style: `left:${(t / T.duration) * 100}%` })) : []); }
      scrub.value = time; scrub.style.setProperty('--p', `${(time / T.duration) * 100}%`);
      stamp.textContent = `${clock(time)} / ${clock(T.duration)}`; scrub.setAttribute('aria-valuetext', `${time.toFixed(1)} of ${T.duration.toFixed(1)} seconds`);
    }
    if (playing || glide) raf = requestAnimationFrame(frame);
  }
  function play() {
    if (time >= T.duration - 0.05) time = 0;
    playing = true; glide = null; last = performance.now(); swap(playBtn, 'pause', 'Pause');
    if (audio.src) { audio.currentTime = time % (audio.duration || 1e9); audio.play().catch(() => {}); }
    draw();
  }
  function pause() { if (!playing) return; playing = false; audio.pause(); swap(playBtn, 'play', 'Play'); }
  const toggle = () => (playing ? pause() : play());
  function goTo(t) {
    if (t == null) return;
    pause(); t = Math.max(0, Math.min(T.duration, t));
    if (Math.abs(t - time) < 0.02) { glide = null; return; }
    if (calm()) time = t; else glide = { from: time, to: t, at: performance.now() };
    draw();
  }
  const timeOf = (x) => x?.time ?? manifest.groups.find((g) => g.id === (x?.group ?? x?.id))?.time;
  // A group's time sits near the end of its scene, so the picture on screen belongs to the first group that has not passed.
  function pictureNow() {
    const free = (g) => g.slots.filter((s) => s.type === 'image' && !s.locked);
    const list = fields.groups.filter((g) => g.time != null && free(g).length).sort((a, b) => a.time - b.time), g = list.find((x) => x.time + 0.8 >= time) ?? list.at(-1);
    return g && (free(g).find((s) => !isLogo(s)) ?? free(g)[0]);
  }
  canvas.addEventListener('click', toggle);

  function fit() {
    const a = wrap.getBoundingClientRect(), r = canvas.width / canvas.height;
    const w = Math.floor(Math.min(a.width, a.height * r));
    stage.style.width = `${w}px`; stage.style.height = `${Math.round(w / r)}px`;
    transport.style.setProperty('--slack', getComputedStyle(wrap).position === 'sticky' ? '0px' : `${Math.max(0, Math.floor(a.height - w / r))}px`);
  }
  const sizer = new ResizeObserver(fit); sizer.observe(wrap);

  /* Applying values */
  const refreshIssues = debounce(() => {
    if (!alive) return;
    const seen = new Set();
    issues = [...T.check(), ...store.untranslated().map((s) => ({ slot: s.id, level: 'warning', type: 'untranslated', message: `No ${languageName(store.doc.locale)} text yet` }))]
      .filter((i) => { const k = `${i.slot}|${i.type}`; return !seen.has(k) && seen.add(k); }).sort((a, b) => (a.level === 'error' ? 0 : 1) - (b.level === 'error' ? 0 : 1));
    fields.issues(issues); showChecks();
  }, 140);
  async function update() {
    const d = store.doc;
    try {
      if (!await T.apply(store.input(), { format: d.format, locale: d.locale }) || !alive) return;
      draw(); refreshIssues(); refreshThumbs();
    } catch (e) { if (alive) toast(`The preview could not update. ${e.message}`); }
    const src = music && urlOf(store.value(music.id)), full = src ? new URL(src, templateUrl(entry.id)).href : '';
    if ((audio.dataset.src ?? '') !== full) { audio.dataset.src = full; if (full) { audio.src = full; idle().then(() => alive && holdSound(full)); if (playing) audio.play().catch(() => {}); } else { audio.pause(); audio.removeAttribute('src'); } }
    if (music) soundIcon();
  }
  let thumbTurn = 0;
  const idle = () => new Promise((ok) => (window.requestIdleCallback ? requestIdleCallback(ok, { timeout: 500 }) : setTimeout(ok, 60)));
  // A scene picture is redrawn only when its own fields, or fields shared by every scene, have changed.
  const refreshThumbs = debounce(async () => {
    const mine = ++thumbTurn, stop = () => mine !== thumbTurn || !alive;
    while (exporting()) await exporting();
    if (stop()) return;
    const d = structuredClone(store.doc);
    const values = store.input(d), local = (s) => fields.groups.some((g) => s.id.startsWith(`${g.id}.`));
    const shared = manifest.slots.filter((s) => s.type !== 'audio' && !local(s)).map((s) => values[s.id]);
    const due = fields.groups.filter((g) => g.thumb.getContext).map((g) => ({ g, look: JSON.stringify([d.format, d.locale, shared, g.slots.filter(local).map((s) => values[s.id])]) })).filter((x) => x.g.look !== x.look);
    if (!due.length) return;
    try {
      const bench = await instance(entry.id, 'bench');
      if (stop()) return;
      if (exporting()) return refreshThumbs();
      if (!await bench.T.apply(values, { format: d.format, locale: d.locale })) return;
      for (const { g, look } of due) {
        await idle();
        if (stop()) return;
        if (exporting()) return refreshThumbs();
        await bench.T.ready?.(g.time ?? home); bench.T.seek(g.time ?? home);
        const c = bench.T.canvas, x = g.thumb.getContext('2d'), k = Math[c.width > c.height ? 'max' : 'min'](256 / c.width, 144 / c.height);
        x.clearRect(0, 0, 256, 144); x.drawImage(c, (256 - c.width * k) / 2, (144 - c.height * k) / 2, c.width * k, c.height * k);
        g.look = look;
      }
    } catch { /* Thumbnails are decoration; the preview reports real failures. */ }
  }, 600);

  const fields = new Fields({ store, templateUrl: templateUrl(entry.id), jump: (x) => goTo(timeOf(x)) });
  const goField = (slot, t) => { fields.reveal(slot, { focus: true }); goTo(t ?? timeOf(store.slots.get(slot))); };

  /* Header */
  const dots = (b) => h('span', { class: 'dots', 'aria-hidden': 'true' }, (b ? [b.colors.primary, b.colors.secondary, b.colors.accent] : manifest.slots.filter((s) => s.type === 'color').slice(0, 3).map((s) => s.default)).map((c) => h('i', { style: `--c:${c}` })));
  const nameBtn = h('button', { type: 'button', class: 'title', title: 'About the original', onclick: () => original(true) }, h('strong', {}, entry.name), h('small', {}, entry.app));
  const brandBtn = button('Brand', { kind: 'pick' }), langBtn = button('Language', { kind: 'pick' });
  pop(brandBtn, (p) => [menuItem('Template default', { on: !store.doc.brand, art: dots(), pick: () => { setBrand(''); p.close(); } }),
    ...brands.map((b) => menuItem(b.name, { on: store.doc.brand === b.id, art: dots(b), pick: () => { setBrand(b.id); p.close(); } }))], { label: 'Brand', menu: true });
  pop(langBtn, (p) => [...locales.map((l) => menuItem(languageName(l), { on: store.doc.locale === l, note: l === SOURCE_LOCALE ? null : native(l), pick: () => { setLocale(l); p.close(); } })), h('p', { class: 'pop-note', role: 'none' }, 'Translations are drafts and need a linguist.')], { label: 'Language', menu: true });
  const shapes = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Format' }, formatsOf(manifest).map((f) =>
    h('button', { type: 'button', role: 'radio', data: { f }, 'aria-label': shapeName(f, manifest), title: `${shapeName(f, manifest)}${manifest.reframed?.includes(f) ? '. The whole picture, on a soft backdrop' : ''}`, onclick: () => setFormat(f) }, shapeArt(f, manifest), h('span', {}, ratio(f)))));
  arrows(shapes, (b) => setFormat(b.dataset.f));

  function setBrand(id) {
    const kept = keptBy(id), name = brands.find((b) => b.id === id)?.name ?? 'template default';
    const changes = store.commit(store.brandPatch(id), { label: `Brand: ${name}`, source: 'brand' }); if (!changes) return;
    settle();
    const entry = store.entries[store.index - 1], lost = replacedIn(changes);
    if (lost) toast(`${lost}${kept ? ` ${kept}` : ''}`, { label: 'Undo', run: () => store.takeBack(entry) }); else if (kept) toast(kept);
  }
  // What a brand change took away, and what it left in place.
  const replacedIn = (changes) => { const l = changes.filter((c) => c.after === undefined).map((c) => store.slots.get(c.key.slice(2))).filter((s) => s && (s.type === 'color' || isLogo(s))).map((s) => describe(store, s)); return l.length ? `The brand replaced your ${listed(l)}.` : ''; };
  const keptBy = (id) => { const own = manifest.slots.filter((s) => store.doc[`e:${s.id}`] !== undefined && s.id in brandValues(id)), l = [own.some((s) => s.type === 'text') && 'wording', own.some((s) => s.type === 'image' && !isLogo(s)) && 'pictures'].filter(Boolean); return l.length ? `Your ${listed(l)} stayed.` : ''; };
  const settle = () => { if (!playing) goTo(manifest.groups.find((g) => g.id === fields.active)?.time ?? home); };
  const setLocale = (locale) => { if (store.commit({ locale }, { label: `Language: ${languageName(locale)}`, source: 'language' })) settle(); };
  const setFormat = (format) => { if (store.commit({ format }, { label: `Format: ${ratio(format)}`, source: 'format' })) settle(); };

  const undoBtn = button('Undo', { ic: 'undo', kind: 'only', hint: 'Undo', onclick: () => step(-1) }), redoBtn = button('Redo', { ic: 'redo', kind: 'only', hint: 'Redo', onclick: () => step(1) });
  function step(d) {
    const e = d < 0 ? store.undo() : store.redo(); if (!e) return;
    say(`${d < 0 ? 'Undid' : 'Redid'}: ${e.label}`);
    const s = store.slots.get(e.changes.find((x) => /^[et]:/.test(x.key))?.key.split(':').pop());
    if (s && e.changes.length < 4) { fields.reveal(s.id); goTo(timeOf(s)); }
  }
  const historyBtn = button('Versions and history', { ic: 'clock', kind: 'only', hint: 'Versions and history' });
  const historyPop = pop(historyBtn, () => versionPanel(), { label: 'Versions and history', align: 'end', cls: 'history' });

  const checkBtn = h('button', { type: 'button', class: 'btn checks' });
  pop(checkBtn, (p) => issues.length ? ['error', 'warning'].map((l) => [l, issues.filter((i) => (i.level === 'error') === (l === 'error'))]).filter((x) => x[1].length).flatMap(([l, some]) => [h('h4', {}, l === 'error' ? 'Fix before you export' : 'Worth a look'), ...some.map((i) => h('button', { type: 'button', class: 'item', data: { level: i.level }, onclick: () => { p.close(); goField(i.slot, i.time); } }, icon('alert'), h('span', { class: 'grow' }, ...((n) => (i.message.startsWith(n) ? [i.message] : [n, h('small', {}, i.message)]))(store.slots.get(i.slot)?.label ?? 'Video'))))])
    : [h('p', { class: 'pop-note' }, 'Text fits, stays in the safe area and nothing required is missing.')], { label: 'Checks', align: 'end' });
  let hadErrors = 0;
  function showChecks() {
    const errors = issues.filter((i) => i.level === 'error').length;
    checkBtn.dataset.level = errors ? 'error' : issues.length ? 'warning' : 'ok';
    const words = errors ? `${errors} to fix` : issues.length ? `${issues.length} to check` : 'All good';
    checkBtn.replaceChildren(icon(issues.length ? 'alert' : 'check'), h('span', {}, words));
    if (errors !== hadErrors) say(errors ? `${words}. ${issues[0].message}` : 'All checks pass');
    hadErrors = errors;
  }

  const go = (kind) => { pause(); cancel(); runExport(store, kind, { onfix: (slot, t, doc) => { store.commit({ ...store.brandPatch(doc.brand), locale: doc.locale, format: doc.format }, { label: `Showing ${languageName(doc.locale)}, ${ratio(doc.format)}`, source: 'format' }); goField(slot, t); } }); };
  const exportBtn = button('Export', { kind: 'primary', onclick: () => go('one') }), moreBtn = button('More export choices', { ic: 'down', kind: 'primary only' });
  pop(moreBtn, (p) => [['formats', 'All formats', manifest.formats?.length ?? 3], ['languages', 'All languages', locales.length], ['brands', 'All brands', brands.length]].filter((x) => x[2] > 1).map(([k, l, n]) => menuItem(l, { radio: false, note: `${n} videos`, pick: () => { p.close(); go(k); } })), { label: 'More export choices', menu: true, align: 'end' });

  const bar = h('header', { class: 'bar' },
    h('div', { class: 'left' }, glass(h('div', { class: 'cap round' }, h('a', { href: '#/', class: 'btn only', 'aria-label': 'All templates', title: 'All templates', onclick: (e) => { e.preventDefault(); leave(canvas); } }, icon('back'))), 3), nameBtn),
    glass(h('div', { class: 'cap choose' }, brands.length > 0 && brandBtn, locales.length > 1 && langBtn, shapes), 3),
    h('div', { class: 'right' }, checkBtn, glass(h('div', { class: 'cap' }, undoBtn, redoBtn, historyBtn), 3), h('div', { class: 'split' }, exportBtn, moreBtn)));

  /* Versions */
  const sayOpened = (entry) => { settle(); toast(entry.label, { label: 'Undo', run: () => store.takeBack(entry) }); };
  function versionPanel() {
    const list = versions.all().filter((v) => v.templateId === entry.id);
    const input = h('input', { type: 'text', class: 'input', placeholder: 'Name this version', 'aria-label': 'Version name', maxLength: 60, autocomplete: 'off' });
    const keep = (all) => { if (versions.save(all)) return true; toast('This browser is out of space. Delete a version and try again.'); return false; };
    const form = h('form', { class: 'save', onsubmit: (e) => {
      e.preventDefault();
      const small = h('canvas', { width: 256, height: 144 }), g = small.getContext('2d'), k = Math.min(256 / canvas.width, 144 / canvas.height);
      g.fillStyle = '#15181c'; g.fillRect(0, 0, 256, 144); g.drawImage(canvas, (256 - canvas.width * k) / 2, (144 - canvas.height * k) / 2, canvas.width * k, canvas.height * k);
      const name = input.value.trim() || [brands.find((b) => b.id === store.doc.brand)?.name ?? entry.name, languageName(store.doc.locale), ratio(store.doc.format)].join(', ');
      if (keep([{ id: crypto.randomUUID(), templateId: entry.id, name, at: Date.now(), thumb: small.toDataURL('image/jpeg', 0.72), state: { doc: { ...store.doc }, index: store.index } }, ...versions.all()])) { historyPop.refresh(); say(`Saved ${name}`); }
    } }, input, button('Save', { kind: 'primary', type: 'submit' }));
    const row = (v) => h('li', {}, h('button', { type: 'button', class: 'item', onclick: () => { historyPop.close(); if (store.open(v.state.doc, `Opened ${v.name}`)) sayOpened(store.entries[store.index - 1]); else toast(`${v.name} is already open`); } }, v.thumb && h('img', { src: v.thumb, alt: '' }), h('span', { class: 'grow' }, v.name, h('small', {}, ago(v.at)))),
      button(`Duplicate ${v.name}`, { ic: 'copy', kind: 'only quiet', hint: 'Duplicate', onclick: () => { if (keep([{ ...structuredClone(v), id: crypto.randomUUID(), name: `${v.name} copy`, at: Date.now() }, ...versions.all()])) historyPop.refresh(); } }),
      button(`Delete ${v.name}`, { ic: 'trash', kind: 'only quiet', hint: 'Delete', onclick: () => { const before = versions.all(); if (!keep(before.filter((x) => x.id !== v.id))) return; historyPop.refresh(); toast(`Deleted ${v.name}`, { label: 'Undo', run: () => { const now = versions.all(), i = before.findIndex((x) => x.id === v.id); now.splice(Math.min(i, now.length), 0, v); keep(now); historyPop.refresh(); } }); } }));
    const steps = store.entries.map((e, i) => h('li', {}, h('button', { type: 'button', class: `item step ${i >= store.index ? 'undone' : ''}`, 'aria-current': i === store.index - 1 ? 'step' : null, onclick: () => { store.go(i + 1); historyPop.refresh(); } }, h('span', { class: 'grow' }, e.label), h('small', {}, ago(e.at))))).reverse().slice(0, 40);
    const untouched = store.untouched();
    return [form, list.length ? h('ul', { class: 'versions' }, list.map(row)) : null, h('h4', {}, 'Changes'),
      h('ol', { class: 'steps' }, steps, h('li', {}, h('button', { type: 'button', class: 'item step', 'aria-current': store.index === 0 ? 'step' : null, onclick: () => { store.go(0); historyPop.refresh(); } }, h('span', { class: 'grow' }, `${entry.name} original`), h('small', {}, entry.app)))),
      h('div', { class: 'pop-foot' }, button('Reset to original', { kind: 'text', disabled: untouched, onclick: () => { store.reset(); historyPop.close(); toast('Back to the original', { label: 'Undo', run: () => store.undo() }); } }))].filter(Boolean);
  }

  /* The original beside the current version, and where the template came from */
  const film_ = entry.pkg?.media?.preview?.blob; let hasFilm = !!film_, filmLink = null;
  const filmSrc = () => (film_ ? filmLink ??= URL.createObjectURL(film_) : filmUrl(entry.id));
  function original(film = false) {
    pause(); glide = null;
    const src = manifest.source ?? {}, edited = !store.untouched();
    const deck = (label, get) => { const c = h('canvas', { width: 960, height: 540, role: 'img', 'aria-label': label }); return { c, x: c.getContext('2d'), get, el: h('figure', {}, c, h('figcaption', {}, label)) }; };
    let bench = null, going = true, t = 0, on = !calm(), video = null, at = performance.now();
    const rebuilt = deck('Original', () => bench?.T), yours = deck(edited ? 'Yours' : 'Template', () => T);
    const s = sheet('The original', { cls: 'original wide', onclose: () => { going = false; draw(); refreshThumbs(); } });
    const subs = (src.substitutions ?? []).map((f) => (typeof f === 'string' ? f : `${f.from} is replaced by ${f.to}. ${f.reason ?? ''}`)), notes = [src.notes?.length ? src.notes : (entry.pkg?.report?.issues ?? []).map((i) => i.message)].flat();
    let layers = null; const story = h('div', {});
    const pair = (k, v) => v && v.length ? [h('dt', {}, k), h('dd', {}, Array.isArray(v) ? v.map((n) => h('p', {}, n)) : v)] : [];
    const row = h('div', { class: 'decks' }), about = h('small', {});

    // Only shown when the published video is on this computer.
    const pick = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Original to show' }, [['', 'Rebuilt'], ['film', 'Original video']].map(([v, l]) => h('button', { type: 'button', role: 'radio', data: { v }, onclick: () => show(!!v) }, l)));
    arrows(pick, (b) => show(!!b.dataset.v));
    const run = button('Pause', { ic: 'pause', kind: 'only', onclick: () => hold(!on) }), spot = h('span', { class: 'stamp' });
    const seek = h('input', { type: 'range', class: 'scrub', min: 0, step: 1 / 30, 'aria-label': 'Position', oninput: () => { hold(false); t = Number(seek.value); } });
    const length = () => Math.max(film ? video.duration || 0 : bench?.T.duration ?? 0, T.duration);
    function hold(play) { on = play; swap(run, on ? 'pause' : 'play', on ? 'Pause' : 'Play'); if (!on) video?.pause(); }
    function show(next) {
      film = next && hasFilm;
      if (film && !video) {
        video = h('video', { muted: true, playsInline: true, preload: 'auto', disableRemotePlayback: true, 'aria-label': 'Original video', src: filmSrc() });
        video.muted = true;
        video.addEventListener('error', () => { if (!going) return; hasFilm = false; pick.remove(); show(false); about.textContent = 'The original video could not be played here, so this is the rebuilt one.'; });
      }
      if (!film) video?.pause();
      const two = film || edited;
      row.classList.toggle('two', two);
      row.replaceChildren(...[film ? h('figure', {}, video, h('figcaption', {}, 'Original video')) : rebuilt.el, two && yours.el].filter(Boolean));
      s.title(two ? 'Compare with the original' : 'The original');
      about.textContent = film ? 'The published video, played without sound.' : 'The original is rebuilt from the project file and plays its default content.';
      for (const b of pick.children) { const is = !!b.dataset.v === film; b.setAttribute('aria-checked', String(is)); b.tabIndex = is ? 0 : -1; }
    }
    // While the video runs it sets the time and the canvas follows. Past its end, or without it, the clock does.
    function tick(now) {
      if (!going || !alive) return;
      requestAnimationFrame(tick);
      const dt = Math.min(1, Math.max(0, now - at) / 1000); at = now;
      if (film ? video.readyState < 1 : !bench) return;
      const end = film ? video.duration : 0;
      if (on) {
        if (film && t < end - 0.05) { if (!video.seeking && !video.paused) t = video.currentTime; } else t += dt;
        if (t >= length()) t = 0;
      }
      if (film) {
        const want = Math.min(t, end - 0.02);
        if (!video.seeking && Math.abs(video.currentTime - want) > (video.paused ? 0.02 : 0.25)) video.currentTime = want;
        if (on && t < end - 0.05) { if (video.paused && !video.seeking) video.play().catch(() => {}); } else if (!video.paused) video.pause();
      }
      for (const d of [!film && rebuilt, (film || edited) && yours].filter(Boolean)) {
        const from = d.get(), look = `${t} ${from.canvas.width} ${from.canvas.height}`, w = from.canvas.width / 2, hh = from.canvas.height / 2;
        if (d.look === look) continue; d.look = look;
        if (d.c.width !== w || d.c.height !== hh) { d.c.width = w; d.c.height = hh; }
        from.seek(Math.min(t, from.duration)); d.x.clearRect(0, 0, w, hh); d.x.drawImage(from.canvas, 0, 0, w, hh);
      }
      seek.max = length(); seek.value = t; seek.style.setProperty('--p', `${(t / length()) * 100}%`);
      layers?.time(t); spot.textContent = `${clock(t)} / ${clock(length())}`; seek.setAttribute('aria-valuetext', `${t.toFixed(1)} of ${length().toFixed(1)} seconds`);
    }

    s.body.append(...[hasFilm && pick, row, hasFilm && h('div', { class: 'reel' }, run, h('div', { class: 'track' }, seek), spot), h('p', { class: 'file' }, about), story,
      h('dl', {}, pair('Made in', src.app ?? entry.app), pair('File', src.file), pair('Fonts', (src.fonts ?? []).join(', ')), pair('Font changes', subs), pair('Differences', notes), src.credit && [h('dt', {}, 'Source'), h('dd', {}, src.creditUrl ? h('a', { href: src.creditUrl, target: '_blank', rel: 'noopener noreferrer' }, src.credit) : src.credit)])].filter(Boolean));
    const tell = (what) => { if (!what || !going) return; layers = pipelineView(what, manifest, manifest.duration, (x) => { hold(false); t = x; row.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' }); }); story.replaceChildren(layers.el); };
    if (entry.pkg) { tell(entry.pkg); story.append(h('div', { class: 'actions' }, button('Change what can be edited', { ic: 'sliders', onclick: () => { s.close(); location.hash = `#/import/${entry.id}`; } }))); } else builtIn(entry.id, manifest).then(tell);
    if (!on) t = home;
    show(film); hold(on);
    refreshThumbs.cancel(); ++thumbTurn;
    instance(entry.id, 'bench').then(async (b) => { await b.T.apply({}, { format: store.start.format }); if (going && alive) bench = b; }).catch((e) => { if (going && !film) row.replaceWith(h('p', { class: 'lead' }, e.message)); });
    requestAnimationFrame(tick);
  }

  /* Prompt */
  const ask = h('input', { type: 'text', placeholder: 'Tell it what to change', 'aria-label': 'Tell it what to change', autocomplete: 'off', enterkeyhint: 'send', maxLength: 600 });
  const send = button('Make the change', { ic: 'up', kind: 'only primary round', type: 'submit', onclick: (e) => { if (working) { e.preventDefault(); cancel(); say('Request cancelled'); } } });
  const talk = h('div', { class: 'talk' });
  const promptForm = glass(h('form', { class: 'prompt', onsubmit: (e) => { e.preventDefault(); request(ask.value); } }, ask, send), 3.5);
  let working = null;
  // While a request runs the round button cancels it, and Enter sends a new one in its place.
  function busy(job) { working = job; promptForm.classList.toggle('busy', !!job); send.type = job ? 'button' : 'submit'; swap(send, job ? 'x' : 'up', job ? 'Cancel request' : 'Make the change'); }
  function cancel() { if (!working) return; working.abort(); busy(null); suggest(); }
  function suggest() {
    let list = []; try { list = commands?.suggestions?.(known) ?? []; } catch { /* no suggestions */ }
    talk.replaceChildren(h('div', { class: 'chips' }, [list[0], ...list.slice(1).filter((t) => !/bigger|price|music/i.test(t) && (locales.length > 1 || !/translate/i.test(t)) && !(/vertical/i.test(t) && store.start.format === '9x16'))].filter(Boolean).slice(0, 4).map((t) => h('button', { type: 'button', class: 'idea', onclick: () => { ask.value = t; request(t); } }, t))));
  }
  // Requests know the shared shapes. A project's own shape is asked for by name.
  const known = { ...manifest, formats: formatsOf(manifest).filter((f) => f !== 'original') };
  const loadCommands = async () => (commands ??= await import('../engine/commands.js').catch(() => null));
  async function request(text) {
    text = text.trim(); if (!text || working?.text === text) return;
    cancel();
    const plain = text.toLowerCase().replace(/[.!]+$/, '').replace(/^please | please$/g, '');
    if (/^(undo|redo)( that| it| this| the last (change|one))?$/.test(plain)) return rewind(plain.slice(0, 4));
    if (/^(reset|start over|start again|undo everything|undo all|reset (everything|all|it all))$/.test(plain)) { ask.value = ''; reply(store.reset() ? 'Everything is back to the original.' : 'It already matches the original.'); return; }
    if (formatsOf(manifest).includes('original') && /^(make it |go back to |use |change (it )?to |switch to )?(the |its )?(original|own) (shape|format|size)$/.test(plain)) { take({ format: 'original', reply: 'It is back in its original shape.' }, text, { ...store.doc }); return; }
    const job = Object.assign(new AbortController(), { text }), asked = { ...store.doc }, { format, locale } = asked, focus = fields.active ?? undefined;
    busy(job);
    const slow = setTimeout(() => { talk.replaceChildren(h('p', { class: 'working' }, 'Working on it. You can keep editing.')); say('Working on it'); }, 400);
    try {
      let r = null;
      if (ai && !entry.pkg) r = await fetch(new URL('api/interpret', ROOT), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: text, templateId: entry.id, values: store.values(asked), format, locale, focus }), signal: AbortSignal.any([job.signal, AbortSignal.timeout(45000)]) }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
      if (!r && !job.signal.aborted) {
        await loadCommands();
        if (working !== job) return;
        if (!commands) { reply('Requests are not available right now. The fields on the side still work.'); return; }
        r = commands.interpret(text, { manifest: known, values: store.values(asked), format, locale, focus, library: lib, presets });
      }
      clearTimeout(slow);
      if (alive && working === job) take(r, text, asked);
    } catch { if (alive && working === job) reply('That request did not work. Try saying it another way.'); } finally { clearTimeout(slow); if (working === job) busy(null); }
  }
  function rewind(way) {
    const e = store[way](); ask.value = '';
    reply(e ? `${way === 'undo' ? 'Undid' : 'Redid'} ${e.label}.` : `Nothing to ${way}.`);
  }
  // `asked` is the document as it was when the request was sent. Anything edited since then is left alone.
  function take(r, text, asked) {
    if (r.action === 'undo' || r.action === 'redo') return rewind(r.action);
    if (r.locale && !locales.includes(r.locale)) { reply(`This project has no ${languageName(r.locale)} wording. Type it into the fields and it will show in the video.`); return; }
    const patch = {}, skipped = [];
    if (r.brand !== undefined && r.brand !== asked.brand && (r.brand === '' || presets.brands?.[r.brand])) Object.assign(patch, store.brandPatch(r.brand));
    if (r.locale && r.locale !== asked.locale && locales.includes(r.locale)) patch.locale = r.locale;
    if (r.format && r.format !== asked.format && formatsOf(manifest).includes(r.format)) patch.format = r.format;
    const next = { ...asked, ...patch };
    // Brand and language values come from the presets underneath, so only real edits are stored.
    const given = r.brand || r.locale ? [brandValues(next.brand), presets.translations?.[next.locale], presets.brandTranslations?.[next.brand]?.[next.locale]].filter(Boolean) : [];
    for (const [id, raw] of Object.entries(r.values ?? {})) {
      const s = store.slots.get(id); if (!s) continue;
      if (s.locked) { skipped.push(s); continue; }
      const v = s.type === 'number' ? Math.min(s.max ?? Infinity, Math.max(s.min ?? -Infinity, Number(raw))) : String(raw ?? '');
      if (s.type === 'number' && !Number.isFinite(v)) continue;
      if (given.some((g) => g[id] === v)) continue;
      const key = store.keyFor(s, next);
      if (store.resolve(s, next).value !== v) patch[key] = store.resolve(s, { ...next, [key]: undefined }).value === v ? undefined : v;
    }
    const locked = skipped.length && !/locked/i.test(r.reply ?? '') ? ` ${describe(store, skipped[0])} is locked: ${(skipped[0].lockReason ?? 'set in the template').replace(/\.$/, '')}.` : '';
    const newer = Object.keys(patch).filter((k) => store.doc[k] !== asked[k]);
    for (const k of newer) delete patch[k];
    const own = patch.locale && Object.keys(store.doc).some((k) => k.startsWith(`t:${asked.locale}:`)) ? ` Your ${languageName(asked.locale)} wording is kept for ${languageName(asked.locale)}.` : '';
    const changes = store.commit(patch, { label: `“${text.slice(0, 60)}”`, source: 'prompt' });
    // The reply describes the whole request, so it is only used when all of it was applied.
    const named = (keys) => listed(keys.map((k) => ({ brand: 'the brand', locale: 'the language', format: 'the format' })[k] ?? describe(store, store.slots.get(k.split(':').pop()))));
    const said = newer.length ? `${changes ? `Changed ${named(changes.filter((c) => c.after !== undefined).map((c) => c.key))}. ` : ''}You edited ${named(newer)} in the meantime, so I left that as you have it.` : r.reply;
    const choices = Array.isArray(r.choices) ? r.choices.filter((c) => c?.label && c?.prompt).slice(0, 6) : [];
    if (!changes) { reply(`${said || 'Nothing changed. Name a field and what it should say.'}${locked}${own}${noAI && r.understood === false && !choices.length ? ' AI is not available on this copy, so only direct requests work.' : ''}`, [], choices); return; }
    if (ask.value.trim() === text) ask.value = '';
    const lost = patch.brand === undefined ? '' : replacedIn(changes);
    reply(`${said || 'Done.'}${lost ? ` ${lost}` : ''}${locked}${own}`, changes, choices);
    const first = changes.filter((c) => c.after !== undefined).map((c) => c.key.split(':').pop()).find((id) => store.slots.has(id));
    if (first && !document.activeElement?.closest?.('.panel')) { fields.reveal(first); goTo(timeOf(store.slots.get(first))); }
  }
  function reply(text, changes = [], choices = []) {
    const words = (c) => c.key === 'brand' ? `Brand: ${brands.find((b) => b.id === c.after)?.name ?? 'template'}` : c.key === 'locale' ? languageName(c.after) : c.key === 'format' ? ratio(c.after) : describe(store, store.slots.get(c.key.split(':').pop()), c.after);
    const chips = changes.filter((c) => c.after !== undefined).map((c) => { const b = h('button', { type: 'button', class: 'change', title: 'Undo this change', 'aria-label': `Undo ${words(c)}`, onclick: () => { store.commit({ [c.key]: c.before, ...(c.key === 'brand' ? Object.fromEntries(changes.filter((x) => x.after === undefined).map((x) => [x.key, x.before])) : {}) }, { label: `Undid ${words(c)}`, source: 'prompt' }); b.remove(); if (!$('.change', talk)) suggest(); } }, h('span', {}, words(c)), icon('undo')); return b; });
    chips.push(...choices.map((c) => h('button', { type: 'button', class: 'idea', onclick: () => { ask.value = c.prompt; request(c.prompt); } }, c.label)));
    talk.replaceChildren(h('div', { class: 'reply' }, h('p', {}, text), button('Clear reply', { ic: 'x', kind: 'only tiny', onclick: suggest })), chips.length ? h('div', { class: 'chips' }, chips) : '');
    say(text);
  }

  /* Layout and wiring */
  const panel = glass(h('aside', { class: 'panel', 'aria-label': 'Fields' }, fields.el), 9);
  const el = h('div', { class: 'editor' }, bar, h('div', { class: 'work' }, wrap, transport, h('div', { class: 'ask' }, talk, promptForm)), panel);
  function sync() {
    const d = store.doc, b = brands.find((x) => x.id === d.brand), plain = d.locale === SOURCE_LOCALE;
    fields.sync();
    brandBtn.replaceChildren(dots(b), h('span', {}, b?.name ?? 'Brand'), icon('down')); brandBtn.setAttribute('aria-label', `Brand: ${b?.name ?? 'template default'}`);
    langBtn.replaceChildren(h('span', {}, languageName(d.locale)), plain ? '' : h('small', {}, 'Draft'), icon('down')); langBtn.setAttribute('aria-label', `Language: ${languageName(d.locale)}${plain ? '' : ', draft, needs a linguist'}`);
    for (const s of $$('button', shapes)) { const is = s.dataset.f === d.format; s.setAttribute('aria-checked', String(is)); s.tabIndex = is ? 0 : -1; }
    undoBtn.disabled = store.index === 0; redoBtn.disabled = store.index === store.entries.length;
  }
  let warned = false;
  const saveCheck = () => { if (!store.kept && !warned) toast('Your edits are not being saved. This browser\'s storage is full or turned off.'); warned = !store.kept; };
  on(store, 'change', () => { sync(); update(); saveCheck(); });
  on(document, 'keydown', (e) => {
    const typing = e.target.closest?.('input:not([type=range]):not([type=checkbox]),textarea'), k = e.key.toLowerCase();
    if ($('dialog[open]')) return;
    if ((e.metaKey || e.ctrlKey) && !e.altKey && (k === 'z' || k === 'y')) { if (e.target === ask && ask.value) return; e.preventDefault(); step(k === 'y' || e.shiftKey ? 1 : -1); return; }
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === ' ' && !$(':popover-open')) {
      // A control reached with the keyboard keeps Space for itself; one that was clicked, or a format already chosen, gives it to playback.
      const at = e.target.closest?.('button,a,input:not([type=range]),select');
      if (at && (at.matches('input,select') || (byKeyboard() && !at.matches('[aria-checked=true]')))) return;
      at?.blur(); e.preventDefault(); toggle();
    }
    if (e.key === '/') { e.preventDefault(); ask.focus(); }
  });
  on(document, 'visibilitychange', () => { if (document.hidden) pause(); });
  for (const t of ['dragover', 'drop']) on(document, t, (e) => e.preventDefault());
  on(wrap, 'dragover', () => wrap.classList.add('over')); on(wrap, 'dragleave', () => wrap.classList.remove('over'));
  on(wrap, 'drop', async (e) => {
    wrap.classList.remove('over'); const f = e.dataTransfer.files[0]; if (!f) return;
    const s = pictureNow();
    if (!s) return toast('This template has no picture to replace.');
    try { const v = await takeImage(f); store.commit({ [store.keyFor(s)]: v }, { label: describe(store, s, v) }); fields.reveal(s.id); goTo(timeOf(s)); } catch (err) { toast(err.message); }
  });
  Promise.all([loadCommands(), getHealth()]).then(([, x]) => { ai = !!x.ai; noAI = !ai; hasFilm ||= !!x.originals?.includes(entry.id); if (hasFilm) nameBtn.title = 'Watch the original'; if (alive && !working && !$('.reply', talk)) suggest(); });

  // Export then works even if the connection is lost later.
  idle().then(() => import('../engine/export.js')).catch(() => {});
  sync(); showChecks(); await update();
  time = Math.min(time, T.duration); T.seek(time); blit();
  if (opened) requestAnimationFrame(() => alive && sayOpened(opened));
  return { el, title: entry.name, canvas, rest() { pause(); cancel(); }, destroy() { alive = false; if (filmLink) URL.revokeObjectURL(filmLink); pause(); cancel(); audio.removeAttribute('src'); cancelAnimationFrame(raf); off.abort(); sizer.disconnect(); refreshIssues.cancel(); refreshThumbs.cancel(); fields.destroy(); pops.forEach((p) => p.remove()); } };
}
