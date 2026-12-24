import { h, $, calm, icon } from './dom.js';
import { wordmark, button, sheet, toast } from './ui.js';
import { glass } from './glass.js';
import { instance, ROOT } from './host.js';
import { ambient } from './ambient.js';
import { versions } from './store.js';
import { dropAnywhere } from './import.js';
import { remove, uploads } from './importer.js';
import { tour } from './tour.js';

// open(id, canvas) goes to a template or upload. bring(files) starts an import; with nothing it opens the import page.
export function gallery(list, open, bring) {
  let live = true; const off = new AbortController();
  const cards = list.map((t) => {
    const canvas = h('canvas', { width: 1920, height: 1080 }), ctx = canvas.getContext('2d');
    const note = h('p', { class: 'tagline' }), pill = glass(h('span', { class: 'pill' }, 'Edit'), 2);
    const link = h('a', { href: `#/${t.id}`, class: 'poster', 'aria-label': `${t.name}, from ${t.app}`, onclick: (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); open(t.id, canvas); } }, canvas, pill);
    const el = h('li', { class: 'card loading' }, link, h('div', { class: 'card-text' }, h('h2', {}, t.name), h('p', { class: 'app' }, t.app), note));
    let inst, raf = 0, from = 0;
    const paint = (s) => { if (!live || !inst) return; inst.T.seek(s); ctx.clearRect(0, 0, 1920, 1080); ctx.drawImage(inst.T.canvas, 0, 0, 1920, 1080); if (raf) ambient(canvas); };
    const rest = () => { cancelAnimationFrame(raf); raf = 0; document.body.classList.remove('lit'); if (inst) paint(inst.manifest.posterTime ?? 1); };
    const loop = (now) => { if (!live) return; paint(((now - from) / 1000) % inst.T.duration); raf = requestAnimationFrame(loop); };
    const play = () => { if (inst && !raf && !calm()) { from = performance.now(); document.body.classList.add('lit'); raf = requestAnimationFrame(loop); } };
    link.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') play(); }); link.addEventListener('pointerleave', rest);
    link.addEventListener('focus', () => { if (link.matches(':focus-visible')) play(); }); link.addEventListener('blur', rest);
    const load = async () => {
      el.classList.add('loading'); $('.failed', el)?.remove();
      try {
        const got = await instance(t.id);
        if (!live) return;
        await got.T.apply({}); inst = got;
        if (!live) return;
        note.textContent = `${inst.manifest.tagline ?? ''}`; el.classList.remove('loading'); rest();
        if (link.matches(':hover')) play();
      } catch (e) {
        if (!live) return;
        el.classList.remove('loading');
        el.append(h('div', { class: 'failed', role: 'alert' }, h('p', {}, e.message), button('Try again', { onclick: load })));
      }
    };
    return { el, load, stop: () => cancelAnimationFrame(raf) };
  });
  (async () => { for (const c of cards) { if (!live) return; await Promise.race([c.load(), new Promise((r) => setTimeout(r, 2500))]); } })();

  const upload = h('li', { class: 'card bring' },
    h('a', { href: '#/import', class: 'slot', 'aria-label': 'Upload your own project', onclick: (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); bring(); } },
      glass(h('span', { class: 'slot-glass' }, h('span', { class: 'fan', 'aria-hidden': 'true' }, [['.aep', 'layers'], ['.mogrt', 'sliders'], ['.prproj', 'project']].map(([t, a]) => h('span', {}, icon(a), h('b', {}, t))))), 8)),
    h('div', { class: 'card-text' }, h('h2', {}, 'Upload your own'), h('p', { class: 'app' }, 'Any project'), h('p', { class: 'tagline' }, 'After Effects, Premiere Pro or a motion graphics template')));

  /* Uploads kept in this browser. A deleted one is only let go of when Undo is no longer offered. */
  const shelf = h('section', { class: 'mine', hidden: true }), going = new Map();
  const letGo = (id) => { clearTimeout(going.get(id)); going.delete(id); localStorage.removeItem(`restage.draft.${id}`); versions.save(versions.all().filter((v) => v.templateId !== id)); return remove(id).catch(() => {}); };
  const showUploads = (all) => {
    const some = all.filter((u) => !going.has(u.id)); shelf.hidden = !some.length;
    shelf.replaceChildren(h('h2', {}, 'Your uploads'), h('ul', {}, some.map((u) => {
      const name = String(u.name || u.file || 'Untitled'), thumb = typeof u.thumb === 'string' && /^data:image\//.test(u.thumb) ? u.thumb : u.thumb instanceof Blob ? URL.createObjectURL(u.thumb) : null;
      return h('li', {}, h('a', { href: `#/${u.id}`, onclick: (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); open(u.id); } }, h('span', { class: 'saved-pic' }, thumb && h('img', { src: thumb, alt: '' })), h('span', { class: 'mine-text' }, h('strong', { title: name }, name), h('small', {}, u.app))),
        button(`Delete ${name}`, { ic: 'trash', kind: 'only quiet', hint: 'Delete', onclick: () => { going.set(u.id, setTimeout(() => letGo(u.id), 8200)); showUploads(all); toast(`Deleted ${name}`, { label: 'Undo', run: () => { clearTimeout(going.get(u.id)); going.delete(u.id); showUploads(all); } }); ($('.mine button') ?? $('.bring a'))?.focus({ preventScroll: true }); } }));
    })));
  };
  uploads().then((all) => { if (live) { showUploads(all); showVersions(all); } });
  dropAnywhere('Drop it to upload', bring, off.signal);

  const old = h('section', { class: 'saved', hidden: true });
  const showVersions = (mine) => {
    const saved = versions.all().filter((v) => [...list, ...mine].some((t) => t.id === v.templateId)).slice(0, 8); old.hidden = !saved.length;
    old.replaceChildren(h('h2', {}, 'Your versions'), h('ul', {}, saved.map((v) => h('li', {}, h('a', { href: `#/${v.templateId}/${v.id}` }, h('span', { class: 'saved-pic' }, v.thumb && h('img', { src: v.thumb, alt: '' })), h('span', {}, v.name))))));
  };
  showVersions([]);
  const watch = () => {
    const demo = sheet('Restage walkthrough', { cls: 'wide walkthrough' });
    const video = h('video', { controls: true, playsInline: true, 'aria-label': 'Narrated Restage walkthrough', src: new URL('docs/walkthrough.mp4', ROOT).href });
    demo.body.append(video);
    video.play().catch(() => {});
  };
  const el = h('div', { class: 'gallery' },
    h('header', { class: 'bar' }, wordmark(), h('div', { class: 'right' }, button('Watch demo', { ic: 'play', 'aria-haspopup': 'dialog', onclick: watch }), button('Take the tour', { ic: 'compare', kind: 'primary', onclick: () => tour() }))),
    h('div', { class: 'intro' }, h('h1', {}, 'Pick a template, or bring your own.')),
    h('ul', { class: 'cards' }, upload, cards.map((c) => c.el)),
    shelf, old);
  return { el, destroy() { live = false; off.abort(); for (const id of [...going.keys()]) letGo(id); document.body.classList.remove('lit'); cards.forEach((c) => c.stop()); } };
}
