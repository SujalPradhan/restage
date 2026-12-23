import path from 'node:path';
import { ApiError, invalid, missing } from './errors.js';
import { language } from './catalog.js';
import { Store, isObject } from './store.js';

export function onlyFields(body, allowed) {
  const extra = Object.keys(body).filter((k) => !allowed.includes(k));
  if (extra.length) throw invalid(`Unknown field: ${extra.map((k) => k.slice(0, 40)).join(', ')}. Accepted: ${allowed.join(', ')}`, extra.map((field) => ({ field: field.slice(0, 80) })));
}
const checkName = (name) => {
  if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.length > 120)) throw invalid('name must be 1 to 120 characters', [{ field: 'name' }]);
  return name?.trim();
};

export class Versions {
  constructor(data, catalog) { this.catalog = catalog; this.store = new Store(path.join(data, 'versions'), 'ver', (v) => typeof v.templateId === 'string' && typeof v.locale === 'string' && isObject(v.values) && Array.isArray(v.history)); }

  get(id) { const v = typeof id === 'string' && this.store.get(id); if (!v) throw missing('Version'); return v; }
  view(v) { const { values, untranslated } = this.catalog.resolve(this.catalog.get(v.templateId), v); const { written, ...shown } = v; return { ...shown, resolved: values, untranslated }; }
  list({ templateId, masterId }) {
    return this.store.list().filter((v) => (!templateId || v.templateId === templateId) && (!masterId || v.masterId === masterId))
      .map(({ values, history, written, ...v }) => ({ ...v, changes: history.length }));
  }

  create(body) {
    onlyFields(body, ['name', 'templateId', 'masterId', 'brand', 'locale', 'format', 'values']);
    const master = body.masterId == null ? null : this.get(body.masterId);
    if (master && body.templateId && body.templateId !== master.templateId) throw invalid('templateId does not match the master version', [{ field: 'templateId' }]);
    if (!master && !body.templateId) throw invalid('templateId is required', [{ field: 'templateId' }]);
    const t = this.catalog.get(master?.templateId ?? body.templateId), name = checkName(body.name);
    const next = this.catalog.derive(t, master ?? {}, body), at = new Date().toISOString();
    const changes = Object.entries(next.values).filter(([id, v]) => v !== master?.values[id]).map(([id, to]) => ({ field: `values.${id}`, from: master?.values[id] ?? null, to }));
    return this.store.save({
      id: this.store.newId(), name: name ?? [t.manifest.name, next.brand, next.locale, next.format].filter(Boolean).join(' '), templateId: t.id, masterId: master?.id ?? null,
      ...next, revision: 1, createdAt: at, updatedAt: at, history: [{ at, revision: 1, action: 'created', changes }],
    });
  }

  update(id, body) {
    onlyFields(body, ['name', 'brand', 'locale', 'format', 'values', 'revision']);
    const old = this.get(id), t = this.catalog.get(old.templateId), name = checkName(body.name);
    if (body.revision !== undefined && body.revision !== old.revision) throw new ApiError(409, 'CONFLICT', `This version is at revision ${old.revision}. Load it again before saving.`);
    const next = { name: name ?? old.name, ...this.catalog.derive(t, old, body) };
    const changes = ['name', 'brand', 'locale', 'format'].filter((k) => next[k] !== old[k]).map((field) => ({ field, from: old[field], to: next[field] }));
    for (const slot of new Set([...Object.keys(old.values), ...Object.keys(next.values)])) if (old.values[slot] !== next.values[slot]) changes.push({ field: `values.${slot}`, from: old.values[slot] ?? null, to: next.values[slot] ?? null });
    // The same wording can be confirmed for a new language, which only changes the language it counts as.
    for (const [slot, to] of Object.entries(next.written)) {
      const from = old.written?.[slot] ?? old.locale;
      if (old.values[slot] === next.values[slot] && language(from) !== language(to)) changes.push({ field: `language.${slot}`, from, to });
    }
    if (!changes.length) return old;
    const at = new Date().toISOString(), revision = old.revision + 1;
    return this.store.save({ ...old, ...next, revision, updatedAt: at, history: [...old.history, { at, revision, action: 'updated', changes }] });
  }
}
