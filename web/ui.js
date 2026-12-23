import { h, $$, icon, say } from './dom.js';
import { glass } from './glass.js';

// True while someone is moving around with the keyboard rather than a pointer.
let keyboard = false;
export const byKeyboard = () => keyboard;
addEventListener('keydown', (e) => { if (/^(Tab|Enter|Home|End|Arrow.*)$/.test(e.key)) keyboard = true; }, true);
addEventListener('pointerdown', () => { keyboard = false; }, true);

export const wordmark = () => h('span', { class: 'wordmark' },
  h('span', { 'aria-hidden': 'true', class: 'mark', html: '<svg viewBox="0 0 28 22"><rect x="1" y="1" width="17" height="13" rx="4" fill="currentColor" opacity=".35"/><rect x="8" y="7" width="19" height="14" rx="4" fill="currentColor"/></svg>' }), 'Restage');

export const button = (label, { ic, onclick, kind = '', hint, ...rest } = {}) =>
  h('button', { type: 'button', class: `btn ${kind}`, onclick, title: hint, 'aria-label': kind.includes('only') ? label : null, ...rest }, ic && icon(ic), kind.includes('only') ? null : h('span', {}, label));

// Arrow keys move the choice inside a radio group.
export const arrows = (group, choose) => group.addEventListener('keydown', (e) => {
  const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return;
  e.preventDefault(); const l = $$('[role=radio]', group), n = l[(l.findIndex((b) => b.getAttribute('aria-checked') === 'true') + d + l.length) % l.length];
  choose(n); n.focus();
});

// A glass popover tied to its button. `build` runs on every opening so the content is current.
export function popover(anchor, build, { align = 'center', label, cls = '', menu = false } = {}) {
  const pop = glass(h('div', { class: `pop ${cls}`, popover: 'auto', tabIndex: -1, role: menu ? 'menu' : 'dialog', 'aria-label': label }), 16);
  document.body.append(pop);
  anchor.setAttribute('aria-haspopup', menu ? 'menu' : 'dialog'); anchor.setAttribute('aria-expanded', 'false');
  const place = () => {
    const a = anchor.getBoundingClientRect(), m = 10, w = pop.offsetWidth, hgt = pop.offsetHeight;
    let x = align === 'end' ? a.right - w : align === 'start' ? a.left : a.left + a.width / 2 - w / 2;
    x = Math.max(m, Math.min(innerWidth - w - m, x));
    const below = a.bottom + 8, fits = below + hgt <= innerHeight - m, y = fits ? below : Math.max(m, a.top - hgt - 8 >= m ? a.top - hgt - 8 : innerHeight - hgt - m);
    pop.style.left = `${x}px`; pop.style.top = `${y}px`;
    pop.style.transformOrigin = `${a.left + a.width / 2 - x}px ${y >= a.bottom ? 0 : hgt}px`;
  };
  const items = () => $$('[role^=menuitem]:not([disabled])', pop);
  const api = {
    el: pop, place,
    refresh() { if (!pop.matches(':popover-open')) return; const inside = pop.contains(document.activeElement); pop.replaceChildren(...[build(api)].flat()); place(); if (inside) pop.focus({ preventScroll: true }); },
    open() {
      pop.replaceChildren(...[build(api)].flat()); pop.showPopover(); place(); anchor.setAttribute('aria-expanded', 'true');
      (menu ? items().find((i) => i.getAttribute('aria-checked') === 'true') ?? items()[0] : (keyboard && pop.querySelector('button,input:not([type=file])')) || pop).focus({ preventScroll: true });
    },
    close() { if (pop.isConnected && pop.matches(':popover-open')) pop.hidePopover(); },
    remove() { api.close(); pop.remove(); },
  };
  let shut = 0;
  pop.addEventListener('toggle', (e) => { if (e.newState === 'closed') { shut = performance.now(); anchor.setAttribute('aria-expanded', 'false'); } });
  anchor.addEventListener('click', () => { if (performance.now() - shut > 180) api.open(); });
  if (menu) pop.addEventListener('keydown', (e) => {
    const list = items(), i = list.indexOf(document.activeElement);
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: list.length - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); list[(to + list.length) % list.length]?.focus(); }
    if (e.key === 'Tab') api.close();
  });
  return api;
}

export const menuItem = (label, { on, note, art, pick, radio = true }) =>
  h('button', { type: 'button', role: radio ? 'menuitemradio' : 'menuitem', 'aria-checked': radio ? String(!!on) : null, class: 'item', onclick: pick, tabIndex: -1 },
    art, h('span', { class: 'grow' }, label, note && h('small', {}, note)), radio && on && icon('check'));

export function toast(text, action) {
  const box = document.querySelector('#toasts');
  const t = glass(h('div', { class: 'toast' }, h('span', {}, text), action && button(action.label, { kind: 'text', onclick: () => { action.run(); t.remove(); } })), 14);
  box.replaceChildren(t); say(text);
  setTimeout(() => t.remove(), action ? 8000 : 4000);
}

const sheets = new Set();
// Leaves nothing from one screen on top of the next.
export function clearLayers() {
  for (const s of [...sheets]) s.close();
  for (const p of $$(':popover-open')) p.hidePopover();
  document.querySelector('#toasts').replaceChildren();
}

// Modal sheet. `onclose` runs for Escape and the close button alike. A click outside closes it unless it is `sticky`.
export function sheet(title, { cls = '', onclose, sticky = false } = {}) {
  const body = h('div', { class: 'sheet-body' });
  const heading = h('h2', { tabIndex: -1 }, title);
  const d = glass(h('dialog', { class: `sheet ${cls}`, 'aria-label': title }, h('header', {}, heading, button('Close', { ic: 'x', kind: 'only quiet', onclick: () => close() })), body), 18);
  const close = () => {
    if (!sheets.delete(api)) return;
    if (d.open) d.close();
    $$('video,audio', d).forEach((m) => { m.pause(); m.removeAttribute('src'); m.load(); });
    onclose?.(); d.remove();
  };
  d.addEventListener('close', close);
  d.addEventListener('mousedown', (e) => { if (e.target === d && !sticky) { const r = d.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close(); } });
  const api = { el: d, body, title: (t) => { heading.textContent = t; d.setAttribute('aria-label', t); }, close };
  sheets.add(api); document.body.append(d); d.showModal(); heading.focus();
  return api;
}
