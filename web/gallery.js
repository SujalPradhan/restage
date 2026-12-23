import { h, $, calm, clock } from './dom.js';
import { wordmark, button } from './ui.js';
import { glass } from './glass.js';
import { instance } from './host.js';
import { ambient } from './ambient.js';
import { versions } from './store.js';

export function gallery(list, open) {
  let live = true;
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

  const saved = versions.all().filter((v) => list.some((t) => t.id === v.templateId)).slice(0, 8);
  const el = h('div', { class: 'gallery' },
    h('header', { class: 'bar' }, wordmark()),
    h('div', { class: 'intro' }, h('h1', {}, 'Pick a template. Make it yours.')),
    h('ul', { class: 'cards' }, cards.map((c) => c.el)),
    saved.length ? h('section', { class: 'saved' }, h('h2', {}, 'Your versions'), h('ul', {}, saved.map((v) => h('li', {}, h('a', { href: `#/${v.templateId}/${v.id}` }, h('span', { class: 'saved-pic' }, v.thumb && h('img', { src: v.thumb, alt: '' })), h('span', {}, v.name)))))) : null);
  return { el, destroy() { live = false; document.body.classList.remove('lit'); cards.forEach((c) => c.stop()); } };
}
