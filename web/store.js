import { formatsOf } from './shapes.js';

const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };

/* Uploads live in IndexedDB. Values refer to them as "upload:<id>" so saved versions survive a reload. */
const uploads = new Map();
const db = () => new Promise((ok, no) => {
  const r = indexedDB.open('restage', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('uploads');
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
export async function restoreUploads() {
  try {
    const d = await db();
    await new Promise((ok, no) => {
      const r = d.transaction('uploads').objectStore('uploads').openCursor();
      r.onsuccess = () => { const c = r.result; if (!c) return ok(); uploads.set(`upload:${c.key}`, { url: URL.createObjectURL(c.value.blob), name: c.value.name }); c.continue(); };
      r.onerror = () => no(r.error);
    });
  } catch { /* Uploads then last for this visit only. */ }
}
export async function addUpload(blob, name) {
  const id = crypto.randomUUID(), ref = `upload:${id}`;
  uploads.set(ref, { url: URL.createObjectURL(blob), name });
  try { const d = await db(); d.transaction('uploads', 'readwrite').objectStore('uploads').put({ blob, name }, id); } catch { /* as above */ }
  return ref;
}
export const uploadOf = (v) => uploads.get(v) ?? supplied.get(v);
export const urlOf = (v) => (typeof v === 'string' && v.startsWith('upload:') ? uploads.get(v)?.url ?? '' : supplied.get(v)?.url ?? (String(v).startsWith('media:') ? '' : v));

/* Pictures and sound that came with an uploaded project, under the names its fields use. One project at a time. */
const supplied = new Map();
export function supply(media) {
  for (const m of supplied.values()) URL.revokeObjectURL(m.url);
  supplied.clear();
  for (const [ref, { blob, name }] of Object.entries(media)) supplied.set(ref, { url: URL.createObjectURL(blob), name: String(name ?? ''), kind: blob.type.split('/')[0] });
}

export const SOURCE_LOCALE = 'en-US';
const isSource = (l) => l.startsWith('en');
const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
export const isLogo = (slot) => slot.type === 'image' && /logo/i.test(slot.id);

// A document is a flat map: brand, locale, format, "e:<slot>" for edits and "t:<locale>:<slot>" for edited translations.
// What is shown is template default < brand preset < draft translation < edits.
export class Store extends EventTarget {
  constructor(id, manifest, presets) {
    super();
    Object.assign(this, { id, manifest, presets, start: { brand: '', locale: SOURCE_LOCALE, format: formatsOf(manifest)[0] }, slots: new Map(manifest.slots.map((s) => [s.id, s])) });
    this.load(read(`restage.draft.${id}`, null));
  }
  load(saved) {
    this.doc = this.tidy(saved?.doc);
    const steps = saved?.entries, whole = isMap(saved?.doc) && Object.keys(saved.doc).every((k) => saved.doc[k] === this.doc[k])
      && Array.isArray(steps) && steps.every((e) => isMap(e) && Array.isArray(e.changes) && e.changes.every((c) => isMap(c) && typeof c.key === 'string'));
    this.entries = whole ? steps : []; this.index = Math.max(0, Math.min(Number.isInteger(saved?.index) ? saved.index : Infinity, this.entries.length));
    this.fire('load');
  }
  // Keeps what this template can use. Stored data may be old or damaged.
  tidy(doc) {
    const out = { ...this.start }; if (!isMap(doc)) return out;
    if (Object.hasOwn(this.presets.brands ?? {}, doc.brand)) out.brand = doc.brand;
    if (Object.hasOwn(this.presets.translations ?? {}, doc.locale)) out.locale = doc.locale;
    if (formatsOf(this.manifest).includes(doc.format)) out.format = doc.format;
    for (const [k, v] of Object.entries(doc)) {
      const slot = this.slots.get(/^(?:e|t:[\w-]+):(.+)$/.exec(k)?.[1]);
      if (slot && !slot.locked && (slot.type === 'number' ? Number.isFinite(v) : typeof v === 'string')) out[k] = v;
    }
    return out;
  }
  // Puts a saved version in place of the current work, as one step that can be undone.
  open(doc, label) { return this.commit({ ...Object.fromEntries(Object.keys(this.doc).map((k) => [k, undefined])), ...this.tidy(doc) }, { label, source: 'version' }); }
  fire(source) {
    this.kept = write(`restage.draft.${this.id}`, this.snapshot());
    this.dispatchEvent(new CustomEvent('change', { detail: { source } }));
  }
  snapshot() { return { doc: this.doc, entries: this.entries.slice(-80), index: Math.max(0, this.index - Math.max(0, this.entries.length - 80)) }; }

  keyFor(slot, doc = this.doc) { return slot.type === 'text' && !isSource(doc.locale) ? `t:${doc.locale}:${slot.id}` : `e:${slot.id}`; }
  resolve(slot, doc = this.doc) {
    if (slot.locked) return { value: slot.default, from: 'locked' };
    const brand = this.presets.brands?.[doc.brand]?.values ?? this.presets.brands?.[doc.brand] ?? {};
    const own = doc[this.keyFor(slot, doc)];
    if (own !== undefined) return { value: own, from: 'edit' };
    const edited = doc[`e:${slot.id}`];
    const base = edited ?? (slot.id in brand ? brand[slot.id] : slot.default);
    if (slot.type === 'text' && !isSource(doc.locale)) {
      const drafts = this.presets.brandTranslations?.[doc.brand]?.[doc.locale];
      const draft = edited === undefined ? (slot.id in brand && brand[slot.id] !== slot.default ? drafts?.[slot.id] : this.presets.translations?.[doc.locale]?.[slot.id]) : undefined;
      if (draft !== undefined) return { value: draft, from: 'draft' };
      if (/\p{L}{4}/u.test(base ?? '') && Object.values(this.presets.translations ?? {}).some((t) => t[slot.id] !== undefined)) return { value: base, from: 'untranslated' };
    }
    return { value: base, from: edited !== undefined ? 'edit' : slot.id in brand ? 'brand' : 'default' };
  }
  value(id, doc) { const s = this.slots.get(id); return s && this.resolve(s, doc).value; }
  values(doc = this.doc) { return Object.fromEntries(this.manifest.slots.map((s) => [s.id, this.resolve(s, doc).value])); }
  // Values as the template takes them, with uploads turned into URLs. A project's own media keeps its name, which the template knows.
  input(doc = this.doc) { return Object.fromEntries(Object.entries(this.values(doc)).map(([k, v]) => [k, String(v).startsWith('media:') ? v : urlOf(v)])); }
  // True when nothing differs from the template as it came.
  untouched() { return !Object.keys(this.doc).some((k) => k.includes(':')) && Object.entries(this.start).every(([k, v]) => this.doc[k] === v); }
  untranslated(doc = this.doc) { return this.manifest.slots.filter((s) => this.resolve(s, doc).from === 'untranslated'); }

  commit(next, { label, source = 'form', merge = null } = {}) {
    const changes = Object.entries(next).filter(([k, v]) => this.doc[k] !== v).map(([key, after]) => ({ key, before: this.doc[key], after }));
    if (!changes.length) return null;
    this.apply(changes, 'after');
    const last = this.entries[this.index - 1], now = Date.now();
    this.entries.length = this.index;
    if (merge && last?.merge === merge && now - last.at < 1200 && last.changes.length === 1 && changes.length === 1 && last.changes[0].key === changes[0].key) {
      Object.assign(last.changes[0], { after: changes[0].after }); Object.assign(last, { label, at: now });
    } else { this.entries.push({ label, source, merge, at: now, changes }); this.index++; }
    this.fire(source);
    return changes;
  }
  apply(changes, side) { for (const c of changes) { if (c[side] === undefined) delete this.doc[c.key]; else this.doc[c.key] = c[side]; } }
  go(n) {
    n = Math.max(0, Math.min(this.entries.length, n));
    if (n === this.index) return null;
    const entry = n < this.index ? this.entries[this.index - 1] : this.entries[this.index];
    while (this.index > n) this.apply([...this.entries[--this.index].changes].reverse(), 'before');
    while (this.index < n) this.apply(this.entries[this.index++].changes, 'after');
    this.fire('history');
    return entry;
  }
  // Takes back one step, and only that one if others came after it.
  takeBack(entry) {
    if (this.entries[this.index - 1] === entry) return this.undo();
    return this.commit(Object.fromEntries(entry.changes.filter((c) => this.doc[c.key] === c.after).map((c) => [c.key, c.before])), { label: `Undid ${entry.label}` });
  }
  undo() { return this.go(this.index - 1); }
  redo() { return this.go(this.index + 1); }

  // Wording and pictures survive a brand change. Edited colours and logos give way to the brand.
  brandPatch(brand) {
    const p = this.presets.brands?.[brand]?.values ?? this.presets.brands?.[brand], patch = { brand };
    if (brand === this.doc.brand) return patch;
    for (const s of this.slots.values()) if ((s.type === 'color' || isLogo(s)) && this.doc[`e:${s.id}`] !== undefined && (!p || s.id in p)) patch[`e:${s.id}`] = undefined;
    return patch;
  }
  reset() { return this.commit({ ...Object.fromEntries(Object.keys(this.doc).map((k) => [k, undefined])), ...this.start }, { label: 'Reset to the original template', source: 'reset' }); }
}

export const versions = {
  all() {
    const list = read('restage.versions', []);
    return (Array.isArray(list) ? list : []).filter((v) => isMap(v) && typeof v.id === 'string' && typeof v.templateId === 'string' && isMap(v.state?.doc))
      .map((v) => ({ ...v, name: String(v.name ?? 'Untitled'), at: Number(v.at) || 0, thumb: /^data:image\//.test(v.thumb) ? v.thumb : null }));
  },
  save(list) { return write('restage.versions', list); },
};
