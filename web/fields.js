import { h, $, $$, icon } from './dom.js';
import { button, popover, toast } from './ui.js';
import { LIBRARY, libraryValue, fromLibrary, getLibrary } from './host.js';
import { addUpload, isLogo, uploadOf, urlOf } from './store.js';

const HEX = /^#?([\da-f]{6}|[\da-f]{3})$/i;
const longHex = (v) => { const m = String(v).match(HEX)?.[1]; return m ? `#${m.length === 3 ? [...m].map((c) => c + c).join('') : m}`.toLowerCase() : null; };

export async function takeImage(file) {
  if (!file.type.startsWith('image/')) throw new Error('That is not a picture. Use a PNG, JPEG, WebP or SVG file.');
  const url = URL.createObjectURL(file), im = new Image();
  im.src = url;
  try { await im.decode(); } catch { throw new Error('This browser cannot read that picture. Try a PNG or JPEG.'); } finally { URL.revokeObjectURL(url); }
  const most = 2560, k = Math.min(1, most / Math.max(im.naturalWidth || 1, im.naturalHeight || 1));
  if (k === 1) return addUpload(file, file.name);
  const c = h('canvas', { width: Math.round(im.naturalWidth * k), height: Math.round(im.naturalHeight * k) });
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
  return addUpload(await new Promise((ok) => c.toBlob(ok, file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.92)), file.name);
}
async function takeSound(file) {
  const a = new Audio(), url = URL.createObjectURL(file);
  try {
    await new Promise((ok, no) => { a.onloadedmetadata = ok; a.onerror = no; a.src = url; });
  } catch { throw new Error('This browser cannot play that file. Try an MP3, M4A or WAV.'); } finally { URL.revokeObjectURL(url); }
  return addUpload(file, file.name);
}

const names = new Map();
getLibrary().then((lib) => {
  for (const x of [...lib.products, ...lib.scenes, ...lib.audio]) names.set(x.src, x);
  for (const b of lib.brands) { names.set(b.logo, { label: `${b.name} logo`, thumb: b.logo }); names.set(b.logoLight, { label: `${b.name} logo, light`, thumb: b.logoLight, light: true }); }
});
export const mediaName = (v) => (!v ? 'None' : uploadOf(v)?.name ?? names.get(fromLibrary(v))?.label ?? (v.startsWith('upload:') ? 'Missing upload' : v.startsWith('media:') ? 'Missing file' : decodeURIComponent(v.split('/').pop()).replace(/\.\w+$/, '')));

// A number as it is read: fewer decimals the larger it is.
export const measure = (slot, v) => { const n = Number(v), size = Math.abs(n); return `${Number(n.toFixed(size < 10 ? 2 : size < 100 ? 1 : 0))}${slot.unit ?? ''}`; };
export function describe(store, slot, value) {
  const group = store.manifest.groups.find((g) => g.id === slot.group)?.label ?? '';
  const name = !group || slot.label.toLowerCase().includes(group.toLowerCase()) || store.manifest.slots.filter((s) => s.label === slot.label).length < 2 ? slot.label : `${group} ${slot.label.toLowerCase()}`;
  if (value === undefined) return name;
  if (slot.toggle) return `${name}: ${value ? 'on' : 'off'}`;
  if (slot.type === 'text') return value ? `${name}: ${value.length > 34 ? `${value.slice(0, 32).trimEnd()}…` : value}` : `${name}: empty`;
  if (slot.type === 'number') return `${name}: ${measure(slot, value)}`;
  return `${name}: ${slot.type === 'color' ? value : mediaName(value)}`;
}

// "Title", "Title and Logo", "Title, Logo and 3 more"
export function listed(names) {
  const some = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names;
  return some.length > 1 ? `${some.slice(0, -1).join(', ')} and ${some.at(-1)}` : some[0] ?? '';
}

export class Fields {
  // ctx: { store, templateUrl, jump(slot), preview(slot, value), listen(url) }
  constructor(ctx) {
    this.ctx = ctx; this.rows = new Map(); this.pops = [];
    const { groups, slots } = ctx.store.manifest;
    const known = new Set(groups.map((g) => g.id));
    this.groups = [...groups, ...(slots.some((s) => !known.has(s.group)) ? [{ id: undefined, label: 'More', time: ctx.store.manifest.posterTime }] : [])]
      .map((g) => ({ ...g, slots: slots.filter((s) => (known.has(s.group) ? s.group : undefined) === g.id) })).filter((g) => g.slots.length);
    this.lost = h('p', { class: 'notice', hidden: true, data: { level: 'error' } }, 'Your edits are not being saved. This browser\'s storage is full or turned off.');
    this.draft = h('p', { class: 'notice', hidden: true }, 'Draft translation, needs a linguist');
    this.el = h('div', { class: 'groups' }, this.lost, this.draft, this.groups.map((g) => this.group(g)));
    this.el.addEventListener('focusin', (e) => { const id = e.target.closest('[data-slot]')?.dataset.slot; if (id && !this.silent) ctx.jump(ctx.store.slots.get(id)); });
    const home = ctx.store.manifest.posterTime ?? 0, far = (g) => Math.abs((g.time ?? 1e9) - home);
    if (this.groups.length) this.open(this.groups.reduce((a, g) => (far(g) < far(a) ? g : a)).id);
    else this.el.append(h('p', { class: 'notice' }, 'Nothing in this composition can be edited. Its shape can still be changed and it can be exported.'));
    this.sync();
  }
  destroy() { this.pops.forEach((p) => p.remove()); }

  group(g) {
    const id = `g-${g.id ?? 'more'}`;
    const same = this.ctx.store.manifest.groups.find((o) => o.time === g.time)?.id !== g.id, colours = g.slots.filter((s) => s.type === 'color');
    const thumb = !same ? h('canvas', { class: 'thumb', width: 256, height: 144, 'aria-hidden': 'true' })
      : h('span', { class: 'thumb emblem', 'aria-hidden': 'true' }, colours.length > 1 ? h('span', { class: 'dots' }, colours.slice(0, 4).map((s) => h('i', { data: { c: s.id } }))) : icon(g.slots.some((s) => ['image', 'audio'].includes(s.type)) ? 'image' : 'sliders'));
    const flag = h('span', { class: 'flag', hidden: true });
    const head = h('button', { type: 'button', class: 'group-head', id: `${id}-h`, 'aria-controls': id, 'aria-expanded': 'false',
      onclick: () => { const was = g.el.classList.contains('open'); this.open(was ? null : g.id); if (!was) this.ctx.jump(g); } }, thumb, h('span', { class: 'grow' }, g.label), flag, icon('down'));
    const kids = [];
    for (const s of g.slots) {
      if (s.type === 'number' && s.for && g.slots.some((o) => o.id === s.for)) continue;
      const size = g.slots.find((o) => o.type === 'number' && o.for === s.id);
      kids.push(this.row(s, size));
    }
    g.thumb = thumb; g.flag = flag;
    g.el = h('section', { class: 'group' }, h('h3', {}, head), h('div', { class: 'fold', id, role: 'region', 'aria-labelledby': `${id}-h` }, h('div', { class: 'fold-in' }, h('div', { class: 'rows' }, kids))));
    return g.el;
  }
  open(id) {
    this.active = id;
    for (const g of this.groups) {
      const on = g.id === id;
      g.el.classList.toggle('open', on);
      $('.group-head', g.el).setAttribute('aria-expanded', String(on));
      $('.fold', g.el).inert = !on;
    }
  }
  reveal(slotId, { focus = false } = {}) {
    const slot = this.ctx.store.slots.get(slotId);
    const g = this.groups.find((x) => x.slots.includes(slot)) ?? this.groups[0];
    if (!g) return;
    this.open(g.id);
    const row = this.rows.get(slot?.for && this.rows.has(slot.for) && !this.rows.get(slotId) ? slot.for : slotId)?.el;
    if (!row) return;
    if (focus) { this.silent = true; ($('.input,.media,.hex,.switch', row) ?? $('input', row))?.focus({ preventScroll: true }); this.silent = false; }
    setTimeout(() => row.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 260);
    row.classList.remove('hit'); void row.offsetWidth; row.classList.add('hit');
  }

  set(slot, value, merge) {
    const { store } = this.ctx;
    store.commit({ [store.keyFor(slot)]: value }, { label: describe(store, slot, value), merge: merge && `${store.keyFor(slot)}` });
    if (slot.time != null) this.ctx.jump(slot);
  }
  row(slot, size) {
    const id = `f-${slot.id}`, build = slot.locked ? this.locked : { text: this.text, color: this.color, image: this.media, audio: this.media, number: slot.toggle ? this.toggle : this.number }[slot.type] ?? this.text;
    const revert = slot.locked ? null : button(`Undo edits to ${slot.label}`, { ic: 'undo', kind: 'only tiny', hint: 'Back to the template value', onclick: () => this.revert(slot, size) });
    const note = h('p', { class: 'note', id: `${id}-n` });
    const r = build.call(this, slot, id);
    const inline = ['color', 'number'].includes(slot.type) || slot.locked;
    const scale = size && !size.locked ? this.slider(size, `${id}-s`) : null;
    const el = h('div', { class: `row ${slot.type} ${inline ? 'inline' : ''} ${slot.locked ? 'locked' : ''}`, data: { slot: slot.id } },
      h('div', { class: 'row-top' }, h('label', { htmlFor: r.labels === false ? null : id, id: `${id}-l` }, this.short(slot)), revert, scale?.el && h('span', { class: 'size', title: 'Size', data: { slot: size.id } }, scale.el)), r.el, note);
    this.rows.set(slot.id, { el, note, revert, sync: () => { r.sync(); scale?.sync(); }, size, slot });
    return el;
  }
  // Drops the group name from a label shown under that group's heading.
  short(slot) {
    const g = this.groups?.find((x) => x.id === slot.group)?.label ?? this.ctx.store.manifest.groups.find((x) => x.id === slot.group)?.label ?? '';
    const rest = slot.label.toLowerCase().startsWith(`${g.toLowerCase()} `) ? slot.label.slice(g.length + 1) : slot.label;
    return rest.charAt(0).toUpperCase() + rest.slice(1);
  }
  revert(slot, size) {
    const { store } = this.ctx, patch = { [store.keyFor(slot)]: undefined };
    if (size) patch[`e:${size.id}`] = undefined;
    store.commit(patch, { label: `${slot.label}: back to template` });
  }

  text(slot, id) {
    const many = (slot.maxLines ?? 1) > 1, val = () => String(this.ctx.store.value(slot.id) ?? '');
    const el = h(many ? 'textarea' : 'input', { id, dir: 'auto', class: 'input', rows: many ? 1 : null, type: many ? undefined : 'text', autocomplete: 'off', spellcheck: true, 'aria-describedby': `${id}-n`, 'aria-required': slot.required ? 'true' : null, oninput: () => this.set(slot, el.value, true) });
    return { el, sync: () => { if (el.value !== val()) el.value = val(); } };
  }
  color(slot, id) {
    let own = false, last;
    const mine = (v, merge) => { own = true; this.set(slot, v, merge); own = false; };
    const pick = h('input', { type: 'color', id, oninput: () => this.set(slot, pick.value, true) });
    const hex = h('input', { type: 'text', class: 'hex', maxLength: 7, spellcheck: false, autocomplete: 'off', 'aria-label': `${slot.label}, hex code`,
      oninput: () => { const v = longHex(hex.value); hex.toggleAttribute('data-bad', !v); if (v && hex.value.length > 4) mine(v, true); },
      onchange: () => { const v = longHex(hex.value); if (v && v !== longHex(this.ctx.store.value(slot.id))) this.set(slot, v); hex.removeAttribute('data-bad'); this.sync(); hex.value = longHex(this.ctx.store.value(slot.id)) ?? hex.value; } });
    return { el: h('span', { class: 'swatch' }, hex, pick), sync: () => { const v = longHex(this.ctx.store.value(slot.id)) ?? '#000000'; pick.value = v; pick.style.setProperty('--c', v); if (document.activeElement !== hex || (!own && v !== last)) hex.value = v; last = v; } };
  }
  slider(slot, id) {
    const out = h('output', { htmlFor: id });
    const el = h('input', { type: 'range', id, min: slot.min ?? 0, max: slot.max ?? 100, step: slot.step ?? 1, 'aria-label': slot.label, oninput: () => this.set(slot, Number(el.value), true) });
    return { el: [el, out], sync: () => { const v = Number(this.ctx.store.value(slot.id)); el.value = v; el.style.setProperty('--p', `${((v - el.min) / (el.max - el.min || 1)) * 100}%`); out.textContent = measure(slot, v); el.setAttribute('aria-valuetext', out.textContent); } };
  }
  number(slot, id) { const s = this.slider(slot, id); return { el: h('span', { class: 'size wide' }, s.el), sync: s.sync }; }
  toggle(slot, id) {
    const el = h('input', { type: 'checkbox', role: 'switch', class: 'switch', id, onchange: () => this.set(slot, el.checked ? 1 : 0) });
    return { el, sync: () => { el.checked = Number(this.ctx.store.value(slot.id)) > 0; } };
  }
  locked(slot) {
    const v = slot.default, show = slot.type === 'color' ? h('i', { class: 'chip', style: `--c:${v}` }) : h('span', {}, ['image', 'audio'].includes(slot.type) ? mediaName(v) : slot.type === 'number' ? measure(slot, v) : v);
    return { el: h('span', { class: 'fixed' }, show, icon('lock')), labels: false, sync() {} };
  }
  media(slot, id) {
    const sound = slot.type === 'audio', { store, templateUrl } = this.ctx;
    const art = h('span', { class: `art ${sound ? 'sound' : ''}` }), name = h('span', { class: 'grow name' });
    const btn = h('button', { type: 'button', class: 'media', id, 'aria-describedby': `${id}-n` }, art, name, icon('down'));
    const file = h('input', { type: 'file', accept: sound ? 'audio/*' : 'image/*', class: 'sr', tabIndex: -1, 'aria-label': `Upload ${slot.label}`, onchange: async () => { const f = file.files[0]; file.value = ''; if (f) this.take(slot, f); } });
    const choose = (v) => { this.set(slot, v); pop.close(); };
    const tile = (v, label, src, light) => h('button', { type: 'button', class: `tile ${light ? 'on-dark' : ''}`, 'aria-pressed': String(store.value(slot.id) === v), title: label, onclick: () => choose(v) }, h('img', { src, alt: label, loading: 'lazy' }));
    const pop = popover(btn, () => {
      const box = h('div', { class: sound ? 'sounds' : 'picker' });
      getLibrary().then((lib) => {
        const up = button(sound ? 'Upload a sound' : 'Upload', { ic: 'upload', kind: sound ? 'item' : 'tile up', onclick: () => file.click() });
        if (sound) {
          const own = [slot.default, ...lib.audio.map((a) => libraryValue(a.src))].filter((v, i, l) => v && l.indexOf(v) === i);
          box.append(...['', ...own].map((v) => h('button', { type: 'button', class: 'item', 'aria-pressed': String(store.value(slot.id) === v), onclick: () => choose(v) }, icon(v ? 'music' : 'mute'), h('span', { class: 'grow' }, v ? mediaName(v) : 'No sound'), store.value(slot.id) === v && icon('check'))), up);
        } else {
          const part = (t, list) => list.length && [h('h4', {}, t), h('div', { class: 'tiles' }, list)];
          const logos = lib.brands.flatMap((b) => [tile(libraryValue(b.logo), `${b.name} logo`, new URL(b.logo, LIBRARY).href), tile(libraryValue(b.logoLight), `${b.name} logo, light`, new URL(b.logoLight, LIBRARY).href, true)]);
          const from = (l) => l.map((x) => tile(libraryValue(x.src), x.label, new URL(x.thumb ?? x.src, LIBRARY).href));
          const logo = isLogo(slot), product = /product/i.test(slot.id);
          const parts = [['Products', from(lib.products)], ['Scenes', from(lib.scenes)]];
          if (!product) parts.reverse();
          box.append(...[h('div', { class: 'tiles' }, up, !slot.required && button(logo ? 'No logo' : 'No picture', { ic: 'x', kind: 'tile up', onclick: () => choose('') })), ...(logo ? [part('Logos', logos)] : parts.map((p) => part(...p)))].flat(2).filter(Boolean));
        }
        pop.place();
      });
      return box;
    }, { align: 'end', label: `Choose ${slot.label.toLowerCase()}`, cls: sound ? 'narrow' : 'wide' });
    this.pops.push(pop);
    const el = h('div', { class: 'drop' }, btn, file);
    for (const t of ['dragenter', 'dragover']) el.addEventListener(t, (e) => { e.preventDefault(); el.classList.add('over'); });
    for (const t of ['dragleave', 'drop']) el.addEventListener(t, () => el.classList.remove('over'));
    el.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); const f = e.dataTransfer.files[0]; if (f) this.take(slot, f); });
    let shown;
    return { el, sync: () => {
      const v = store.value(slot.id); name.textContent = mediaName(v);
      if (v === shown) return; shown = v;
      if (sound) art.replaceChildren(icon(v ? 'music' : 'mute'));
      else {
        const lib = names.get(fromLibrary(v)), at = v && (uploadOf(v)?.kind ?? 'image') === 'image' && urlOf(v), src = lib?.thumb ? new URL(lib.thumb, LIBRARY).href : at && new URL(at, templateUrl).href;
        art.classList.toggle('on-dark', /light/i.test(String(v)));
        art.replaceChildren(src ? h('img', { src, alt: '' }) : icon('image'));
      }
    } };
  }
  async take(slot, file) {
    try { this.set(slot, await (slot.type === 'audio' ? takeSound : takeImage)(file)); } catch (e) { toast(e.message); }
  }

  sync() {
    const { store } = this.ctx;
    this.lost.hidden = store.kept;
    this.draft.hidden = ![...store.slots.values()].some((s) => store.resolve(s).from === 'draft');
    for (const d of $$('.emblem [data-c]', this.el)) d.style.setProperty('--c', store.value(d.dataset.c));
    for (const { el, note, revert, sync, slot, size } of this.rows.values()) {
      sync();
      const { from } = store.resolve(slot);
      const edited = [store.keyFor(slot), size && `e:${size.id}`].some((k) => k && store.doc[k] !== undefined);
      revert?.classList.toggle('show', edited); if (revert) revert.tabIndex = edited ? 0 : -1;
      el._base = slot.locked ? slot.lockReason ?? 'Locked in the template' : from === 'untranslated' ? 'No translation yet' : slot.help ?? '';
      if (!el.dataset.level) note.textContent = el._base;
    }
  }
  // Counts what the header counts: errors while there are any, then the rest.
  issues(list) {
    const errors = list.filter((i) => i.level === 'error'), counted = errors.length ? errors : list;
    for (const { el, note, slot, size } of this.rows.values()) {
      const own = list.filter((i) => i.slot === slot.id || (size && i.slot === size.id)), worst = own.find((i) => i.level === 'error') ?? own[0];
      if (worst) el.dataset.level = worst.level; else delete el.dataset.level;
      note.textContent = worst ? worst.message : el._base;
      $('.input', el)?.setAttribute('aria-invalid', String(worst?.level === 'error'));
    }
    for (const g of this.groups) {
      const own = counted.filter((i) => g.slots.some((s) => s.id === i.slot));
      g.flag.hidden = !own.length; g.flag.dataset.level = errors.length ? 'error' : 'warning';
      g.flag.textContent = own.length || ''; g.flag.setAttribute('aria-label', `${own.length} to ${errors.length ? 'fix' : 'check'}`);
    }
  }
}
