import fs from 'node:fs';
import path from 'node:path';
import { invalid, missing } from './errors.js';

export const LOCALES = { 'en-US': 'English (US)', 'en-GB': 'English (UK)', 'de-DE': 'German', 'fr-FR': 'French', 'es-ES': 'Spanish', 'ja-JP': 'Japanese', ar: 'Arabic', 'hi-IN': 'Hindi' };
const HIDDEN = new Set(['stub']);
const MAX_TEXT = 2000;
const IMAGE_EXT = /\.(png|jpe?g|webp|svg)$/i, AUDIO_EXT = /\.(m4a|mp3|wav|ogg|flac)$/i;

export const language = (locale) => locale.split('-')[0];
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };

export class Catalog {
  constructor(root, assets) { this.root = root; this.assets = assets; }

  ids() {
    return fs.readdirSync(path.join(this.root, 'templates'), { withFileTypes: true })
      .filter((e) => e.isDirectory() && !HIDDEN.has(e.name) && fs.existsSync(path.join(this.root, 'templates', e.name, 'manifest.json')) && fs.existsSync(path.join(this.root, 'templates', e.name, 'template.html')))
      .map((e) => e.name).sort();
  }
  get(id) {
    if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,60}$/.test(id)) throw missing('Template');
    const dir = path.join(this.root, 'templates', id), manifest = readJson(path.join(dir, 'manifest.json'));
    if (!manifest) throw missing('Template');
    const presets = readJson(path.join(dir, 'presets.json')) ?? {};
    return { id, manifest, brands: presets.brands ?? {}, translations: presets.translations ?? {}, brandTranslations: presets.brandTranslations ?? {}, slots: new Map(manifest.slots.map((s) => [s.id, s])) };
  }
  brands() { return readJson(path.join(this.root, 'library', 'index.json'))?.brands?.map((b) => b.id) ?? []; }

  summary(id) {
    const { manifest: m } = this.get(id);
    return { id: m.id, name: m.name, tagline: m.tagline, app: m.source?.app, duration: m.duration, fps: m.fps, formats: m.formats, slots: m.slots.length, url: `/api/templates/${m.id}` };
  }
  detail(id) { const t = this.get(id); return { ...t.manifest, brands: t.brands, translations: t.translations, brandTranslations: t.brandTranslations, locales: Object.entries(LOCALES).map(([code, name]) => ({ code, name })) }; }

  // Checks brand, locale and format names against what the template offers.
  checkChoice(t, { brand, locale, format }) {
    if (brand != null && !(typeof brand === 'string' && (Object.hasOwn(t.brands, brand) || this.brands().includes(brand)))) throw invalid(`Unknown brand. Available: ${[...new Set([...Object.keys(t.brands), ...this.brands()])].join(', ') || 'none'}`, [{ field: 'brand' }]);
    if (locale != null && !(typeof locale === 'string' && Object.hasOwn(LOCALES, locale))) throw invalid(`Unknown locale. Available: ${Object.keys(LOCALES).join(', ')}`, [{ field: 'locale' }]);
    if (format != null && !t.manifest.formats.includes(format)) throw invalid(`Unknown format. Available: ${t.manifest.formats.join(', ')}`, [{ field: 'format' }]);
  }

  // Returns a clean copy of `values`, or throws with one entry per bad slot. A null value means "back to default" where allowed.
  checkValues(t, values, { allowNull = false } = {}) {
    if (values === undefined) return {};
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw invalid('values must be an object of slot ids and values', [{ field: 'values' }]);
    const clean = {}, problems = [];
    for (const [id, value] of Object.entries(values)) {
      const slot = t.slots.get(id);
      if (!slot) { problems.push({ slot: id.slice(0, 80), message: 'Unknown slot' }); continue; }
      if (slot.locked) { problems.push({ slot: id, message: `${slot.label} is locked${slot.lockReason ? `: ${slot.lockReason}` : ''}` }); continue; }
      if (value === null && allowNull) { clean[id] = null; continue; }
      try { clean[id] = this.checkSlot(t, slot, value); } catch (e) { if (typeof e !== 'string') throw e; problems.push({ slot: id, message: e }); }
    }
    if (problems.length) throw invalid(problems.length === 1 ? `${problems[0].slot}: ${problems[0].message}` : `${problems.length} slots have problems`, problems);
    return clean;
  }
  checkSlot(t, slot, value) {
    if (slot.type === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value)) throw 'Must be a number';
      if (slot.toggle && value !== 0 && value !== 1) throw 'Must be 0 or 1';
      if (value < (slot.min ?? -Infinity) || value > (slot.max ?? Infinity)) throw `Must be between ${slot.min} and ${slot.max}`;
      return value;
    }
    if (typeof value !== 'string') throw 'Must be text';
    if (slot.type === 'color') { if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)) throw 'Must be a colour such as #1f6feb'; return value; }
    if (slot.type === 'image' || slot.type === 'audio') {
      if (slot.required && !value) throw `${slot.label} is required`;
      return value && this.checkFile(t, slot, value);
    }
    if (slot.options) { const allowed = slot.options.map((o) => o.value ?? o.id ?? o); if (!allowed.includes(value)) throw `Must be one of ${allowed.join(', ')}`; return value; }
    if (value.length > MAX_TEXT) throw `Must be ${MAX_TEXT} characters or fewer`;
    if (/[\0-\x08\x0b\x0c\x0e-\x1f]/.test(value)) throw 'Contains control characters';
    if (slot.required && !value.trim()) throw `${slot.label} is required`;
    return value.replace(/\r\n?/g, '\n');
  }
  checkFile(t, slot, value) {
    const wrong = `Must be asset:<id> from an upload, or a library path such as library/${slot.type === 'image' ? 'products/watch.png' : 'audio/calm.m4a'}`;
    if (value.startsWith('asset:')) {
      const asset = this.assets.store.get(value.slice(6));
      if (!asset) throw 'Unknown asset';
      if (asset.kind !== slot.type) throw `Needs ${slot.type === 'image' ? 'an image' : 'an audio file'}`;
      return value;
    }
    if (/^[a-z][a-z0-9+.-]*:|^\/|[\\%?#\0]/i.test(value)) throw wrong;
    const dir = path.join(this.root, 'templates', t.id);
    const file = value.startsWith('library/') ? path.join(this.root, value) : path.resolve(dir, value);
    const inside = [path.join(this.root, 'library'), dir].some((d) => file.startsWith(d + path.sep));
    if (!inside || !(slot.type === 'image' ? IMAGE_EXT : AUDIO_EXT).test(file)) throw wrong;
    if (!fs.existsSync(file)) throw 'File not found in the library';
    return path.relative(dir, file).split(path.sep).join('/');
  }

  // The values a render uses. Order: template default, brand preset, draft translation, own values.
  // A brand's changed text only takes that brand's own translation. `untranslated` lists text still in another language.
  resolve(t, { brand, locale = 'en-US', values = {}, written = {} }) {
    const pick = (set, key) => (key && Object.hasOwn(set, key) ? set[key] : {}), preset = pick(t.brands, brand);
    const plain = pick(t.translations, locale), branded = pick(pick(t.brandTranslations, brand), locale), all = {}, untranslated = [];
    for (const { id, type, locked, default: standard } of t.manifest.slots) {
      let value = standard, from = 'en';
      if (!locked) {
        if (Object.hasOwn(preset, id)) value = preset[id];
        const draft = Object.hasOwn(branded, id) ? branded[id] : value === standard && Object.hasOwn(plain, id) ? plain[id] : undefined;
        if (type === 'text' && draft !== undefined) { value = draft; from = language(locale); }
        if (Object.hasOwn(values, id)) { value = values[id]; from = language(written[id] ?? locale); }
      }
      all[id] = value;
      if (type === 'text' && from !== language(locale) && /\p{L}/u.test(value)) untranslated.push(id);
    }
    return { values: all, untranslated };
  }

  // Builds a new selection from `base`. A new brand replaces the slots its preset sets.
  // `shared` holds values written in the base language. `change.values` holds values written for the new locale, even when the wording is the same.
  derive(t, base, change, shared) {
    this.checkChoice(t, change);
    const values = { ...base.values }, written = { ...base.written }, before = base.locale ?? 'en-US', locale = change.locale ?? before;
    const drop = (id) => { delete values[id]; delete written[id]; };
    if (change.brand && change.brand !== base.brand && Object.hasOwn(t.brands, change.brand)) Object.keys(t.brands[change.brand]).forEach(drop);
    for (const [set, wording] of [[shared, before], [change.values, locale]]) {
      for (const [id, v] of Object.entries(this.checkValues(t, set, { allowNull: true }))) {
        if (v === null) { drop(id); continue; }
        if (t.slots.get(id).type === 'text' && (set === change.values || v !== values[id])) written[id] = wording;
        values[id] = v;
      }
    }
    return { brand: change.brand === undefined ? base.brand ?? null : change.brand, locale, format: change.format ?? base.format ?? t.manifest.formats[0], values, written };
  }
}
