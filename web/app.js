import { h, $, calm } from './dom.js';
import { button, clearLayers, toast, wordmark } from './ui.js';
import { getJSON, isImport } from './host.js';
import { importer } from './import.js';
import { open as openSaved } from './importer.js';
import { restoreUploads } from './store.js';
import { gallery } from './gallery.js';
import { editor } from './editor.js';
import { exporting } from './export-ui.js';
import { tour } from './tour.js';

const view = $('#view');
const [found] = await Promise.all([getJSON(new URL('templates.json', import.meta.url), []), restoreUploads()]);
const list = [...found];
if (new URLSearchParams(location.search).has('stub')) list.push({ id: 'stub', name: 'Stub', app: 'Contract example' });
let current = null, turn = 0, handed = null;

const mount = (screen, name) => { current?.destroy?.(); current = screen; view.replaceChildren(screen.el); document.body.dataset.view = name; document.title = screen.title ? `${screen.title} · Restage` : 'Restage'; scrollTo(0, 0); };

// Carries the picture from one screen to the next where the browser supports it.
async function swap(screen, name, from, to) {
  if (!document.startViewTransition || calm() || !from) return mount(screen, name);
  from.style.viewTransitionName = 'picture';
  const t = document.startViewTransition(() => { from.style.viewTransitionName = ''; mount(screen, name); const c = to(); if (c) c.style.viewTransitionName = 'picture'; });
  await t.finished.catch(() => {});
  const c = to(); if (c) c.style.viewTransitionName = '';
}

const lost = (name, e) => mount({ el: h('div', { class: 'wait', role: 'alert' }, wordmark(), h('h1', {}, `${name} could not open`), h('p', {}, e.message), h('div', { class: 'actions' }, button('Try again', { kind: 'primary', onclick: () => route() }), button('All templates', { onclick: () => { location.hash = '#/'; } }))) }, 'wait');

async function route(from) {
  const cut = exporting();
  current?.rest?.(); clearLayers();
  if (cut) toast('Export cancelled');
  const mine = ++turn, [, id, version] = location.hash.split('/');
  if (id === 'import') {
    const files = handed; handed = null;
    try {
      const screen = await importer({ id: version, files, go: (hash, canvas) => { history.pushState(null, '', hash); route(canvas); } });
      if (mine !== turn) return screen.destroy();
      await swap(screen, 'import', from?.isConnected ? from : null, () => screen.canvas);
    } catch (e) { if (mine === turn) lost('This upload', e); }
    return;
  }
  let entry = list.find((t) => t.id === id);
  if (!entry && isImport(id ?? '')) {
    const pkg = await openSaved(id).catch(() => null); if (mine !== turn) return;
    if (pkg) entry = { id, name: pkg.name, app: pkg.app, pkg }; else { history.replaceState(null, '', '#/'); setTimeout(() => toast('That upload is no longer in this browser.'), 0); }
  }
  if (!entry) {
    const last = current?.title ? list.findIndex((t) => t.name === current.title) : -1;
    const g = gallery(list, (next, canvas) => { history.pushState(null, '', `#/${next}`); route(canvas); }, (files) => { handed = files ?? null; history.pushState(null, '', '#/import'); route(); });
    await swap(g, 'gallery', from, () => g.el.querySelectorAll('.poster canvas')[last]);
    return;
  }
  const slow = setTimeout(() => { if (mine === turn) mount({ el: h('div', { class: 'wait', role: 'status' }, h('span', { class: 'ring' }), h('p', {}, `Opening ${entry.name}`)) }, 'wait'); }, 350);
  try {
    const screen = await editor(entry, version, (canvas) => { history.pushState(null, '', '#/'); route(canvas); });
    clearTimeout(slow);
    if (mine !== turn) return screen.destroy();
    if (version) history.replaceState(null, '', `#/${id}`);
    await swap(screen, 'editor', from?.isConnected ? from : null, () => screen.canvas);
  } catch (e) {
    clearTimeout(slow); if (mine !== turn) return;
    lost(entry.name, e);
  }
}
addEventListener('popstate', () => route());
if (location.hash === '#/tour') { history.replaceState(null, '', '#/'); await route(); tour(); } else route();
