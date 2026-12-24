import { h } from './dom.js';

export const ROOT = new URL('../', import.meta.url);
export const LIBRARY = new URL('library/', ROOT);
export const isImport = (id) => /^import-[\w-]+$/.test(id);
export const templateUrl = (id) => new URL(isImport(id) ? `templates/imported/template.html?id=${id}` : `templates/${id}/template.html`, ROOT);

const pool = new Map();
const TIMEOUT = 20000;

// Templates run in off-screen same-origin frames; the app copies their canvas where it is needed.
// `role` keeps the editing instance apart from the one used for thumbnails and export.
export function instance(id, role = 'main') {
  const key = `${role}/${id}`;
  if (!pool.has(key)) {
    const p = start(id);
    pool.set(key, p);
    p.catch(() => pool.delete(key));
  }
  return pool.get(key);
}
export async function release(id, role) {
  const key = `${role}/${id}`, p = pool.get(key);
  pool.delete(key);
  (await p?.catch(() => null))?.frame.remove();
}

async function start(id) {
  const url = templateUrl(id), limit = isImport(id) ? 60000 : TIMEOUT;
  const frame = h('iframe', { class: 'offstage', tabIndex: -1, title: '', 'aria-hidden': 'true', src: url.href });
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('The template took too long to load.')), limit); });
  try {
    document.body.append(frame);
    await Promise.race([new Promise((ok) => frame.addEventListener('load', ok, { once: true })), late]);
    const ready = frame.contentWindow.Template;
    if (!ready) throw new Error('The template could not be found.');
    const T = await Promise.race([ready, late]);
    return { id, url, frame, T, manifest: T.manifest };
  } catch (e) { frame.remove(); throw e; } finally { clearTimeout(timer); }
}

// Lets go of every copy of a template, so the next one starts from what is stored now.
export const forget = (id) => Promise.all(['main', 'bench'].map((role) => release(id, role)));

const cache = new Map();
export function getJSON(url, fallback) {
  const key = String(url);
  if (!cache.has(key)) cache.set(key, fetch(url).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).catch(() => { cache.delete(key); return fallback; }));
  return cache.get(key);
}
export const getLibrary = () => getJSON(new URL('index.json', LIBRARY), { brands: [], products: [], scenes: [], audio: [] });
export const getPresets = (id) => getJSON(new URL('presets.json', templateUrl(id)), { brands: {}, translations: {} });

export const libraryValue = (src) => `../../library/${src}`;
export const fromLibrary = (value) => (typeof value === 'string' && value.startsWith('../../library/') ? value.slice(14) : null);

// The local server is only looked for on this machine, and marks its pages. Any other host is static and is not asked.
let health;
async function askHealth() {
  if (!/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return {};
  const page = await fetch(location.pathname, { method: 'HEAD' });
  return page.headers.has('x-restage-api') ? (await fetch(new URL('api/health', ROOT))).json() : {};
}
export const getHealth = () => (health ??= askHealth().catch(() => ({})));
export const filmUrl = (id) => new URL(`originals/${id}.mp4`, ROOT).href;
