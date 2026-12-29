// Everything the screens need from the import code, loaded only when it is used.
const index = () => import('../import/index.js'), library = () => import('../import/library.js');

export const PROJECT = /\.(aep|aet|prproj|mogrt|zip)$/i;
const MAX_FILES = 3000, MAX_DEPTH = 12;
const junk = (path) => /(^|\/)(\.|__MACOSX\/)/.test(path);
const wrap = (file, path) => ({ name: file.name, path: path || file.webkitRelativePath || file.name, blob: file });

export const fromInput = (list) => [...list].filter((f) => !junk(f.webkitRelativePath || f.name)).slice(0, MAX_FILES).map((f) => wrap(f));

// Reads a drop with its folders. The entries have to be taken before the event ends.
export function fromDrop(data) {
  const entries = [...(data.items ?? [])].filter((i) => i.kind === 'file').map((i) => i.webkitGetAsEntry?.()).filter(Boolean), plain = [...data.files];
  if (!entries.some((e) => e.isDirectory)) return Promise.resolve(fromInput(plain));
  const out = [];
  const walk = async (entry, depth) => {
    if (out.length >= MAX_FILES || depth > MAX_DEPTH || junk(entry.fullPath)) return;
    if (entry.isFile) { const f = await new Promise((ok, no) => entry.file(ok, no)).catch(() => null); if (f) out.push(wrap(f, entry.fullPath.replace(/^\//, ''))); return; }
    const reader = entry.createReader();
    for (;;) {
      const some = await new Promise((ok, no) => reader.readEntries(ok, no)).catch(() => []);
      if (!some.length) return;
      for (const e of some) await walk(e, depth + 1);
    }
  };
  return (async () => { for (const e of entries) await walk(e, 0); return out; })();
}
export const holdsFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');

export const runImport = async (files, options) => (await index()).importProject(files, options);
export const runRebuild = async (pkg, change) => (await index()).rebuild(pkg, change);
export const keep = async (pkg) => (await library()).saveImport(pkg);
export const open = async (id) => (await library()).loadImport(id);
export const remove = async (id) => (await library()).deleteImport(id);

// Asks the browser first, so a visitor who never uploaded anything loads none of this.
export async function uploads() {
  try {
    if (indexedDB.databases && !(await indexedDB.databases()).some((d) => d.name === 'restage-imports')) return [];
    return await (await library()).listImports();
  } catch { return []; }
}

// Every field that was found, offered or not, with what the manifest knows about the offered ones.
export function fieldsOf({ manifest, report }) {
  const slots = new Map(manifest.slots.map((s) => [s.id, s]));
  return (report.fields ?? []).map((f) => ({ ...slots.get(f.id), ...f, type: f.type === 'toggle' ? 'number' : f.type, toggle: f.type === 'toggle' }));
}

export const mediaRefs = (pkg) => Object.fromEntries(Object.entries(pkg.media ?? {}).filter(([, m]) => m?.blob).map(([key, m]) => [`media:${key}`, { blob: m.blob, name: m.name }]));

export const SAMPLES = [
  { file: 'event-promo.zip', name: 'Event promo', app: 'After Effects', art: 'layers' },
  { file: 'product-launch.zip', name: 'Product launch', app: 'Premiere Pro', art: 'project' },
  { file: 'name-title.mogrt', name: 'Name title', app: 'Motion graphics template', art: 'sliders' },
  { file: 'lottie-logo.zip', name: 'Lottie logo', app: 'After Effects, by Airbnb', art: 'layers', original: 'lottie-logo.mp4', by: 'Airbnb', close: true, from: 'https://github.com/airbnb/lottie-ios' },
];
export const sampleUrl = (s) => new URL(`../samples/${s.file}`, import.meta.url);
export const hasSample = (s) => fetch(sampleUrl(s), { method: 'HEAD' }).then((r) => r.ok).catch(() => false);
export async function takeSample(s) {
  const r = await fetch(sampleUrl(s)); if (!r.ok) throw new Error('The sample could not be loaded. Check the connection and try again.');
  return [{ name: s.file, path: s.file, blob: await r.blob() }];
}
// The sample as its designer made it: their own video, or a picture of it open in the Adobe app, when there is one.
const originalUrl = (s) => new URL(s.original ? `../samples/${s.original}` : `../samples/adobe/${s.file.replace(/\.\w+$/, '')}.jpg`, import.meta.url);
export const originalOf = (s) => fetch(originalUrl(s)).then((r) => (r.ok ? r.blob() : null)).catch(() => null);
export const inspect = async (id, pkg) => (await index()).inspectStage(id, pkg);
