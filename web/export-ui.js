import { h, $, icon, clock, say } from './dom.js';
import { sheet, button } from './ui.js';
import { instance, isImport, templateUrl, getLibrary } from './host.js';
import { SOURCE_LOCALE, urlOf } from './store.js';
import { describe, listed } from './fields.js';
import { zip } from './zip.js';
import { formatsOf, shapeName } from './shapes.js';

export const languageName = (l) => { try { return l === 'en-US' ? 'English' : new Intl.DisplayNames('en', { type: 'language' }).of(l.split('-')[0]); } catch { return l; } };
const size = (b) => `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB`;
const save = (blob, name) => { const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };

// Uploads are filed under their own name, reduced to letters, numbers and dashes.
export const fileName = (store) => (isImport(store.id) ? String(store.manifest.name ?? '').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'video' : store.id);

export function plan(store, kind, brands) {
  const base = structuredClone(store.doc), p = store.presets;
  const list = kind === 'formats' ? formatsOf(store.manifest).map((format) => ({ ...base, format }))
    : kind === 'languages' ? [SOURCE_LOCALE, ...Object.keys(p.translations ?? {})].map((locale) => ({ ...base, locale }))
      : kind === 'brands' ? brands.filter((b) => p.brands?.[b.id]).map((b) => { if (b.id === base.brand) return base; const doc = { ...base }; for (const [k, v] of Object.entries(store.brandPatch(b.id))) if (v === undefined) delete doc[k]; else doc[k] = v; return doc; })
        : [base];
  return list.map((doc) => ({ doc, name: [fileName(store), doc.brand, !isImport(store.id) && doc.locale, doc.format].filter(Boolean).join('-').toLowerCase() }));
}

// Soundtracks held in memory, so an export does not need the connection.
const sounds = new Map();
export function holdSound(url) {
  if (url && !url.startsWith('blob:') && !sounds.has(url)) sounds.set(url, fetch(url).then((r) => { if (!r.ok) throw new Error(r.status); return r.blob(); }).then((b) => URL.createObjectURL(b)).catch(() => { sounds.delete(url); return url; }));
  return sounds.get(url) ?? url;
}

// Resolves when the running export has let go of the template; null when there is none.
let busy = null;
export const exporting = () => busy;

export async function runExport(store, kind = 'one', { onfix } = {}) {
  const lib = await getLibrary();
  const jobs = plan(store, kind, lib.brands);
  const label = (d) => (kind === 'formats' ? shapeName(d.format, store.manifest) : kind === 'languages' ? languageName(d.locale) : lib.brands.find((b) => b.id === d.brand)?.name ?? store.manifest.name);
  const stop = new AbortController(), before = busy;
  let end;
  const mine = busy = new Promise((ok) => { end = () => { if (busy === mine) busy = null; ok(); }; });
  const urls = [];
  const s = sheet('Export', { cls: 'export', sticky: true, onclose: () => { stop.abort(); urls.forEach((u) => URL.revokeObjectURL(u)); } });
  const problem = (title, text, retry) => { if (stop.signal.aborted && !s.el.isConnected) return; s.title(title); s.body.replaceChildren(h('p', { class: 'lead' }, text), h('div', { class: 'actions' }, retry && button('Try again', { kind: 'primary', onclick: () => { s.close(); runExport(store, kind, { onfix }); } }), button('Close', { onclick: () => s.close() }))); say(`${title}. ${text}`); };
  try {
    s.body.append(h('p', { class: 'lead' }, 'Getting ready'));
    await before;
    const { exportVideo, canExport } = await import('../engine/export.js').catch(() => ({}));
    if (!exportVideo) return problem('Export is not available', 'The video encoder could not be loaded. Check the connection and try again.', true);
    const able = canExport();
    if (!able.ok) return problem('Export is not available', able.reason);
    const { T } = await instance(store.id, 'bench');
    const put = (doc) => T.apply(store.input(doc), { format: doc.format, locale: doc.locale });

    for (const j of jobs) { await put(j.doc); j.issues = T.check(); if (stop.signal.aborted) return; }
    const choose = (title, intro, items, buttons) => new Promise((ok) => {
      s.title(title);
      s.body.replaceChildren(...[intro && h('p', { class: 'lead' }, intro), h('ul', { class: 'plain' }, items.map((t) => h('li', {}, icon('alert'), h('span', {}, t)))), h('div', { class: 'actions' }, buttons.map(([label, value, kind]) => button(label, { kind, onclick: () => ok(value) })))].filter(Boolean));
      stop.signal.addEventListener('abort', () => ok(false));
    });
    const fix = (slot, time, doc) => { s.close(); onfix?.(slot, time, doc); };

    const empty = jobs.flatMap((j) => j.issues.filter((i) => i.type === 'missing').map((i) => ({ ...i, job: j }))).filter((i, n, l) => l.findIndex((x) => x.slot === i.slot) === n);
    if (empty.length) { if (await choose('Something is missing', 'This has to be filled in before you can export.', empty.map((i) => `${describe(store, store.slots.get(i.slot))} is empty`), [['Go and fix', true, 'primary']])) fix(empty[0].slot, empty[0].time, empty[0].job.doc); return; }
    const bad = jobs.filter((j) => j.issues.some((i) => i.level === 'error'));
    if (bad.length) {
      const all = bad.flatMap((j) => j.issues.filter((i) => i.level === 'error').map((i) => ({ ...i, job: j }))), name = (i) => store.slots.get(i.slot)?.label ?? 'Video';
      const items = all.slice(0, 6).map((i) => `${jobs.length > 1 ? `${label(i.job.doc)}: ` : ''}${i.message.startsWith(name(i)) ? '' : `${name(i)}. `}${i.message}`);
      const answer = await choose('Some things need fixing', '', all.length > 6 ? [...items, `And ${all.length - 6} more`] : items, [['Go and fix', 'fix', 'primary'], ['Export anyway', 'go']]);
      if (answer === 'fix') fix(all[0].slot, all[0].time, all[0].job.doc);
      if (answer !== 'go') return;
    }
    // Wording that has no translation goes out in English, so each language says which.
    for (const j of jobs) j.english = store.untranslated(j.doc);
    const gaps = jobs.filter((j) => j.english.length);
    if (kind === 'languages' && gaps.length) {
      const answer = await choose('Some wording is still in English', '', gaps.map((j) => `${label(j.doc)}: ${listed(j.english.map((x) => describe(store, x)))}`), [['Go and fix', 'fix', 'primary'], ['Export anyway', 'go']]);
      if (answer === 'fix') fix(gaps[0].english[0].id, undefined, gaps[0].doc);
      if (answer !== 'go') return;
    }

    const one = jobs.length === 1;
    s.title(one ? 'Making your video' : `Making ${jobs.length} videos`);
    const view = h('canvas', { class: 'proof', 'aria-hidden': 'true' }), vc = view.getContext('2d');
    const bar = h('progress', { max: 1, value: 0, 'aria-label': 'Export progress' }), words = h('span', { class: 'grow' }, '0%');
    const cancel = button('Cancel', { onclick: () => stop.abort() });
    const list = one ? null : h('ul', { class: 'results' });
    for (const j of jobs) {
      j.stateEl = h('small', {}, 'Waiting'); j.actions = h('span', { class: 'row-actions' });
      j.pic = h('canvas', { class: 'thumb', width: 96, height: 60, 'aria-hidden': 'true' });
      j.el = h('li', {}, j.pic, h('span', { class: 'grow' }, label(j.doc), j.stateEl), j.actions);
      list?.append(j.el);
    }
    const stage = h('div', { class: 'proof-box' }, view), foot = h('div', { class: 'progress' }, words, cancel);
    s.body.replaceChildren(...[stage, bar, foot, list].filter(Boolean));
    const still = (j) => (j.english.length ? `. Still in English: ${listed(j.english.map((x) => describe(store, x)))}` : '');
    let spoken = 0, frame = 0;
    const began = performance.now();
    for (const [n, j] of jobs.entries()) {
      if (stop.signal.aborted) { j.stateEl.textContent = 'Cancelled'; continue; }
      try {
        await put(j.doc);
        view.width = T.canvas.width / 2; view.height = T.canvas.height / 2; view.style.aspectRatio = `${view.width}/${view.height}`;
        const music = store.manifest.slots.find((x) => x.type === 'audio'), sound = music && urlOf(store.value(music.id, j.doc));
        j.result = await exportVideo(T, { audioUrl: sound ? await holdSound(new URL(sound, templateUrl(store.id)).href) : undefined, signal: stop.signal, onProgress: (p) => {
          const all = (n + p) / jobs.length, left = all > 0.06 ? (performance.now() - began) / 1000 * (1 - all) / all : 0;
          bar.value = all; j.stateEl.textContent = `${Math.round(p * 100)}%`;
          words.textContent = `${Math.round(all * 100)}%${left > 1 ? `, about ${left < 60 ? `${Math.ceil(left)} s` : `${Math.ceil(left / 60)} min`} left` : ''}`;
          if (frame++ % 3 === 0) { vc.fillStyle = '#000'; vc.fillRect(0, 0, view.width, view.height); vc.drawImage(T.canvas, 0, 0, view.width, view.height); }
          if (all - spoken >= 0.25 && all < 1) { spoken = all; say(`${Math.round(all * 100)} percent`); }
        } });
        T.seek(store.manifest.posterTime ?? T.duration / 2);
        const g = j.pic.getContext('2d'), k = Math.min(96 / T.canvas.width, 60 / T.canvas.height), w = T.canvas.width * k, hh = T.canvas.height * k;
        g.drawImage(T.canvas, (96 - w) / 2, (60 - hh) / 2, w, hh);
        if (!s.el.isConnected) continue;
        j.file = `${j.name}.${j.result.ext}`; j.url = URL.createObjectURL(j.result.blob); urls.push(j.url);
        const warn = `${j.issues.length ? `, ${j.issues.length} to check` : ''}${still(j)}`;
        j.stateEl.textContent = `${clock(j.result.seconds)}, ${size(j.result.blob.size)}${warn}`;
        j.actions.replaceChildren(button(`Play ${label(j.doc)}`, { ic: 'play', kind: 'only quiet', onclick: () => show(j) }), button(`Download ${label(j.doc)}`, { ic: 'download', kind: 'only quiet', onclick: () => save(j.result.blob, j.file) }));
      } catch (e) {
        if (stop.signal.aborted) { j.stateEl.textContent = 'Cancelled'; continue; }
        j.error = e; j.stateEl.textContent = e.message; j.el.dataset.level = 'error';
      }
    }
    if (!s.el.isConnected) return;
    const made = jobs.filter((j) => j.result);
    if (!made.length) { if (stop.signal.aborted) return s.close(); return problem('The export did not finish', jobs[0].error?.message ?? 'Something went wrong.', true); }
    const video = h('video', { controls: true, playsInline: true, loop: true, class: 'proof' });
    function show(j, play = true) { video.src = j.url; video.style.aspectRatio = `${j.result.width}/${j.result.height}`; video.setAttribute('aria-label', j.file); if (play) video.play().catch(() => {}); }
    s.title(one ? 'Your video is ready' : made.length === jobs.length ? `${made.length} videos are ready` : `${made.length} of ${jobs.length} videos are ready`);
    say(s.el.getAttribute('aria-label'));
    stage.replaceChildren(video); show(made[0], one);
    const down = one ? button('Download', { ic: 'download', kind: 'primary', onclick: () => save(made[0].result.blob, made[0].file) })
      : button('Download all', { ic: 'download', kind: 'primary', onclick: async () => save(await zip(made.map((j) => ({ name: j.file, blob: j.result.blob }))), `${fileName(store)}-${kind}.zip`) });
    s.body.replaceChildren(...[stage, one && h('p', { class: 'file' }, made[0].file, h('small', {}, `${made[0].result.width} x ${made[0].result.height}, ${clock(made[0].result.seconds)}, ${size(made[0].result.blob.size)}${still(made[0])}`)), list, h('div', { class: 'actions' }, down, button('Done', { onclick: () => s.close() }))].filter(Boolean));
    down.focus();
  } catch (e) { if (!stop.signal.aborted) problem('The export did not finish', e.message, true); } finally { end(); }
}
