import { h, $, icon, clock, say } from './dom.js';
import { sheet, button } from './ui.js';
import { instance, templateUrl, getLibrary } from './host.js';
import { SOURCE_LOCALE } from './store.js';
import { zip } from './zip.js';
import { FORMATS } from '../engine/core.js';

export const ratio = (f) => f.replace('x', ':');
export const languageName = (l) => { try { return l === 'en-US' ? 'English' : new Intl.DisplayNames('en', { type: 'language' }).of(l.split('-')[0]); } catch { return l; } };
const size = (b) => `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB`;
const save = (blob, name) => { const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };

export function plan(store, kind, brands) {
  const base = structuredClone(store.doc), p = store.presets;
  const list = kind === 'formats' ? (store.manifest.formats ?? Object.keys(FORMATS)).map((format) => ({ ...base, format }))
    : kind === 'languages' ? [SOURCE_LOCALE, ...Object.keys(p.translations ?? {})].map((locale) => ({ ...base, locale }))
      : kind === 'brands' ? brands.filter((b) => p.brands?.[b.id]).map((b) => { const doc = { ...base }; for (const [k, v] of Object.entries(store.brandPatch(b.id))) if (v === undefined) delete doc[k]; else doc[k] = v; return doc; })
        : [base];
  return list.map((doc) => ({ doc, name: [store.id, doc.brand, doc.locale, doc.format].filter(Boolean).join('-').toLowerCase() }));
}

// Resolves when the running export has let go of the template; null when there is none.
let busy = null;
export const exporting = () => busy;

export async function runExport(store, kind = 'one', { onfix } = {}) {
  const lib = await getLibrary();
  const jobs = plan(store, kind, lib.brands);
  const label = (d) => (kind === 'formats' ? `${FORMATS[d.format].label} ${ratio(d.format)}` : kind === 'languages' ? languageName(d.locale) : lib.brands.find((b) => b.id === d.brand)?.name ?? store.manifest.name);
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
    const bad = jobs.filter((j) => j.issues.some((i) => i.level === 'error'));
    if (bad.length && !await new Promise((ok) => {
      s.title('Some things need fixing');
      const all = bad.flatMap((j) => j.issues.filter((i) => i.level === 'error').map((i) => ({ ...i, job: j })));
      s.body.replaceChildren(h('ul', { class: 'plain' }, all.slice(0, 6).map((i) => h('li', {}, icon('alert'), h('span', {}, `${jobs.length > 1 ? `${label(i.job.doc)}: ` : ''}${i.message.startsWith(store.slots.get(i.slot)?.label ?? 'Video') ? '' : `${store.slots.get(i.slot)?.label ?? 'Video'}. `}${i.message}`))), all.length > 6 && h('li', {}, `And ${all.length - 6} more`)),
        h('div', { class: 'actions' }, button('Go and fix', { kind: 'primary', onclick: () => { ok(false); s.close(); onfix?.(all[0].slot, all[0].time, all[0].job.doc); } }), button('Export anyway', { onclick: () => ok(true) })));
      stop.signal.addEventListener('abort', () => ok(false));
    })) return;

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
    let spoken = 0, frame = 0;
    const began = performance.now();
    for (const [n, j] of jobs.entries()) {
      if (stop.signal.aborted) { j.stateEl.textContent = 'Cancelled'; continue; }
      try {
        await put(j.doc);
        view.width = T.canvas.width / 2; view.height = T.canvas.height / 2; view.style.aspectRatio = `${view.width}/${view.height}`;
        const music = store.manifest.slots.find((x) => x.type === 'audio'), sound = music && store.input(j.doc)[music.id];
        j.result = await exportVideo(T, { audioUrl: sound ? new URL(sound, templateUrl(store.id)).href : undefined, signal: stop.signal, onProgress: (p) => {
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
        const warn = j.issues.length ? `, ${j.issues.length} to check` : '';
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
      : button('Download all', { ic: 'download', kind: 'primary', onclick: async () => save(await zip(made.map((j) => ({ name: j.file, blob: j.result.blob }))), `${store.id}-${kind}.zip`) });
    s.body.replaceChildren(...[stage, one && h('p', { class: 'file' }, made[0].file, h('small', {}, `${made[0].result.width} x ${made[0].result.height}, ${clock(made[0].result.seconds)}, ${size(made[0].result.blob.size)}`)), list, h('div', { class: 'actions' }, down, button('Done', { onclick: () => s.close() }))].filter(Boolean));
    down.focus();
  } catch (e) { if (!stop.signal.aborted) problem('The export did not finish', e.message, true); } finally { end(); }
}
