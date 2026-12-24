export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'data') Object.assign(el.dataset, v);
    else if (k in el && !k.includes('-') && !['list', 'form', 'role', 'popover', 'width', 'height'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(3).filter((x) => x != null && x !== false));
  return el;
}
export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];

const PATHS = {
  back: '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
  down: '<path d="m7 10 5 5 5-5"/>',
  undo: '<path d="M8.5 5 4.5 9l4 4"/><path d="M5 9h8.5a5.5 5.5 0 0 1 0 11H9"/>',
  redo: '<path d="m15.5 5 4 4-4 4"/><path d="M19 9h-8.5a5.5 5.5 0 0 0 0 11H15"/>',
  clock: '<circle cx="12" cy="12" r="8.25"/><path d="M12 7.5V12l3 2"/>',
  play: '<path d="M8 5.3v13.4c0 .8.9 1.3 1.6.9l10.5-6.7c.6-.4.6-1.4 0-1.8L9.6 4.4C8.9 4 8 4.5 8 5.3Z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6.5" y="5" width="4" height="14" rx="1.3" fill="currentColor" stroke="none"/><rect x="13.5" y="5" width="4" height="14" rx="1.3" fill="currentColor" stroke="none"/>',
  sound: '<path d="M4.5 9.5v5h3l4.5 4v-13l-4.5 4h-3Z"/><path d="M15.5 9.2a4 4 0 0 1 0 5.6M18 6.8a7.5 7.5 0 0 1 0 10.4"/>',
  mute: '<path d="M4.5 9.5v5h3l4.5 4v-13l-4.5 4h-3Z"/><path d="m16 9.5 5 5m0-5-5 5"/>',
  lock: '<rect x="5.5" y="10.5" width="13" height="9.5" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
  check: '<path d="m5.5 12.5 4.2 4.2L18.5 7.5"/>',
  alert: '<path d="M12 8v5"/><circle cx="12" cy="16.3" r=".6" fill="currentColor"/><circle cx="12" cy="12" r="8.5"/>',
  upload: '<path d="M12 15.5V5m0 0L8 9m4-4 4 4M5 15.5v2A2.5 2.5 0 0 0 7.5 20h9a2.5 2.5 0 0 0 2.5-2.5v-2"/>',
  download: '<path d="M12 4.5V15m0 0 4-4m-4 4-4-4M5 15.5v2A2.5 2.5 0 0 0 7.5 20h9a2.5 2.5 0 0 0 2.5-2.5v-2"/>',
  x: '<path d="m7 7 10 10M17 7 7 17"/>',
  up: '<path d="M12 19V5.5m0 0L6.5 11M12 5.5l5.5 5.5"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M15.5 5.5a2 2 0 0 0-2-1h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 1 2"/>',
  trash: '<path d="M5 7h14M10 4.5h4M7 7l.8 11a2 2 0 0 0 2 1.8h4.4a2 2 0 0 0 2-1.8L17 7"/>',
  music: '<path d="M9 17.5V6.5l10-2v11"/><circle cx="6.7" cy="17.5" r="2.3"/><circle cx="16.7" cy="15.5" r="2.3"/>',
  compare: '<rect x="4" y="6" width="16" height="12" rx="3"/><path d="M12 3.5v17"/>',
  sliders: '<path d="M4.5 8h8m5 0h2M4.5 16h2m5 0h8"/><circle cx="15" cy="8" r="2.3"/><circle cx="9" cy="16" r="2.3"/>',
  file: '<path d="M7 4h6.5L18 8.5V18a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z"/><path d="M13 4.2V9h4.8"/>',
  folder: '<path d="M4 8a2 2 0 0 1 2-2h3.2l2 2H18a2 2 0 0 1 2 2v6.5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/>',
  project: '<rect x="4" y="5.5" width="16" height="13" rx="3"/><path d="M8.5 5.5v13M15.5 5.5v13M4 12h16"/>',
  layers: '<path d="m12 4 8 4.2-8 4.2-8-4.2Z"/><path d="m4.6 12.2 7.4 3.9 7.4-3.9M4.6 16l7.4 3.9 7.4-3.9"/>',
  type: '<path d="M5.5 7.5V5.5h13v2M12 5.5v13M9.5 18.5h5"/>',
  arrow: '<path d="M4.5 12h14m0 0-5-5m5 5-5 5"/>',
  drop: '<path d="M12 4s6 6.1 6 10a6 6 0 0 1-12 0c0-3.9 6-10 6-10Z"/>',
  image: '<rect x="4" y="5" width="16" height="14" rx="3"/><circle cx="9" cy="10" r="1.5"/><path d="m5 17 4.5-4 3 2.5 3-3 4 4"/>',
};
export const icon = (name) => {
  const s = document.createElement('span');
  s.className = 'icon'; s.setAttribute('aria-hidden', 'true');
  s.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${PATHS[name]}</svg>`;
  return s;
};
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export const debounce = (fn, ms) => { let t; const f = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; f.cancel = () => clearTimeout(t); return f; };
export const say = (text) => { const l = $('#live'); l.textContent = ''; requestAnimationFrame(() => { l.textContent = text; }); };
