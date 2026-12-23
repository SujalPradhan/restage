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
export const uploadOf = (v) => uploads.get(v);
export const urlOf = (v) => (typeof v === 'string' && v.startsWith('upload:') ? uploads.get(v)?.url ?? '' : v);

export const SOURCE_LOCALE = 'en-US';
const START = { brand: '', locale: SOURCE_LOCALE, format: '16x9' };
const isSource = (l) => l.startsWith('en');

// A document is a flat map: brand, locale, format, "e:<slot>" for edits and "t:<locale>:<slot>" for edited translations.
// What is shown is template default < brand preset < draft translation < edits.
export class Store extends EventTarget {
  constructor(id, manifest, presets) {
    super();
    Object.assign(this, { id, manifest, presets, slots: new Map(manifest.slots.map((s) => [s.id, s])) });
    this.load(read(`restage.draft.${id}`, null));
  }
  load(saved) {
    this.doc = { ...START, ...saved?.doc };
    this.entries = saved?.entries ?? []; this.index = Math.min(saved?.index ?? this.entries.length, this.entries.length);
    if (this.doc.brand && !this.presets.brands?.[this.doc.brand]) this.doc.brand = '';
    if (!isSource(this.doc.locale) && !this.presets.translations?.[this.doc.locale]) this.doc.locale = SOURCE_LOCALE;
    this.fire('load');
  }
  fire(source) {
    write(`restage.draft.${this.id}`, this.snapshot());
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
  // Values as the template takes them, with uploads turned into URLs.
  input(doc = this.doc) { return Object.fromEntries(Object.entries(this.values(doc)).map(([k, v]) => [k, urlOf(v)])); }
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
  undo() { return this.go(this.index - 1); }
  redo() { return this.go(this.index + 1); }

  // Edited wording survives a brand change; edited colours, images and sound give way to the brand.
  brandPatch(brand) {
    const p = this.presets.brands?.[brand]?.values ?? this.presets.brands?.[brand] ?? {}, patch = { brand };
    for (const id of Object.keys(p)) if (this.slots.get(id)?.type !== 'text' && this.doc[`e:${id}`] !== undefined) patch[`e:${id}`] = undefined;
    return patch;
  }
  reset() { return this.commit({ ...Object.fromEntries(Object.keys(this.doc).map((k) => [k, undefined])), ...START }, { label: 'Reset to the original template', source: 'reset' }); }
}

export const versions = {
  all: () => read('restage.versions', []),
  save(list) { return write('restage.versions', list); },
};
