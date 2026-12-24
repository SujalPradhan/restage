import { ImportError } from './errors.js';

const NAME = 'restage-imports', FULL = 'This browser has no room left to keep the project.';
let opening;
const open = () => (opening ??= new Promise((ok, no) => {
  const fail = () => { opening = null; no(new ImportError('This browser is not letting the page store files, so the project cannot be kept.', { code: 'storage-off', hint: 'Private windows often block this. Try a normal window.' })); };
  let r; try { r = indexedDB.open(NAME, 1); } catch { return fail(); }
  r.onupgradeneeded = () => { r.result.createObjectStore('packages'); r.result.createObjectStore('list'); };
  r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); opening = null; }; r.result.onclose = () => { opening = null; }; ok(r.result); };
  r.onerror = fail; r.onblocked = fail;
}));
async function run(mode, work) {
  const db = await open();
  return new Promise((ok, no) => {
    const tx = db.transaction(['packages', 'list'], mode), get = work(tx.objectStore('packages'), tx.objectStore('list'));
    const fail = () => { const e = tx.error ?? get?.error; no(e?.name === 'QuotaExceededError' ? new ImportError(FULL, { code: 'storage-full', hint: 'Delete an upload you no longer need, or leave out large videos.' }) : new ImportError('The project could not be saved in this browser.', { code: 'storage', hint: e?.message ?? '' })); };
    tx.oncomplete = () => ok(get?.result); tx.onerror = fail; tx.onabort = fail;
  });
}
const weight = (pkg) => [...Object.values(pkg.media ?? {}).flatMap((m) => m.frames ?? [m.blob]), ...Object.values(pkg.fonts ?? {}).map((f) => f.blob)].reduce((n, b) => n + (b?.size ?? 0), 0);

// Keeps a package. `thumb` is a small picture as a data URL.
export async function saveImport(pkg, { thumb } = {}) {
  const need = weight(pkg), room = await globalThis.navigator?.storage?.estimate?.().catch(() => null);
  if (room?.quota && need > room.quota - (room.usage ?? 0)) throw new ImportError(FULL, { code: 'storage-full', hint: `It needs ${Math.ceil(need / 1e6)} MB. Delete an upload you no longer need, or leave out large videos.` });
  const { id, name, app, at, file } = pkg, kept = thumb ?? pkg.thumb ?? null;
  await run('readwrite', (packages, list) => { packages.put({ ...pkg, thumb: kept }, id); return list.put({ id, name, app, at, file, thumb: kept, size: need, formats: pkg.manifest?.formats, native: pkg.manifest?.native, duration: pkg.manifest?.duration }, id); });
  globalThis.navigator?.storage?.persist?.().catch(() => {});
  return id;
}
export async function listImports() { return (await run('readonly', (_, list) => list.getAll())).sort((a, b) => (b.at ?? 0) - (a.at ?? 0)); }
export async function loadImport(id) {
  const pkg = await run('readonly', (packages) => packages.get(id));
  if (!pkg) throw new ImportError('This upload is no longer in this browser.', { code: 'not-found', hint: 'Uploads stay on the computer and browser where they were added. Drop the file again to bring it back.' });
  return pkg;
}
export const deleteImport = (id) => run('readwrite', (packages, list) => { packages.delete(id); return list.delete(id); });
