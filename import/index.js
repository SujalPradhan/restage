import { ImportError } from './errors.js';
import { isJunk, isZip, openZip, safePath, sizeOf, sliceOf, toBytes } from './zip.js';
import { baseName, extOf, inspectMedia, matchMedia, mediaKind, stemOf } from './media.js';
import { isFont, readFonts, resolveFonts } from './fonts.js';
import { buildFields, pickMain, rankComps, readControls } from './fields.js';
import { buildPresets, loadLibrary } from './brands.js';
import { count, plain, tidyName } from './names.js';
import { isProp } from './visible.js';

export { ImportError };
const APPS = { aep: 'After Effects', prproj: 'Premiere Pro', mogrt: 'MOGRT' };
const PROJECT = /\.(?:aep|aet|aepx|prproj|mogrt|zip)$/i;
const ACCEPTS = 'Drop an After Effects project (.aep or .aet), a Premiere Pro project (.prproj), a Motion Graphics Template (.mogrt), or a .zip or folder that holds one.';
const text = (b, n = 400) => new TextDecoder('latin1').decode(b.subarray(0, n));
const yieldNow = () => new Promise((ok) => setTimeout(ok, 0));
const damaged = (what) => new ImportError(`${what} is damaged or only partly downloaded.`, { code: 'damaged', hint: 'Open it in the app it came from, save a fresh copy and try that.' });

// Keeps a thrown surprise from reaching the person as a stack trace.
async function guard(what, work) {
  try { return await work(); } catch (e) {
    if (e instanceof ImportError || e?.name === 'AbortError') throw e;
    throw Object.assign(damaged(what), { cause: e });
  }
}

// ---- opening ----
// The data of a File, a Blob, { blob } or { bytes }. A File has a bytes() method of its own.
const dataOf = (f) => (f.bytes instanceof Uint8Array ? f.bytes : f.bytes instanceof ArrayBuffer ? new Uint8Array(f.bytes) : f.blob ?? f);
function asFile(f) {
  const source = dataOf(f), path = safePath(f.path || f.webkitRelativePath || f.name || 'file') ?? 'file';
  return { name: baseName(path), path, size: sizeOf(source), source, asset: f.asset, read: () => toBytes(source), blob: async () => (source instanceof Uint8Array ? new Blob([source]) : source), head: () => sliceOf(source, 0, 512) };
}
const fromZip = (e, folder) => ({ name: e.name, path: folder ? `${folder}/${e.path}` : e.path, size: e.size, read: e.read, blob: e.blob, head: async () => (await e.read()).subarray(0, 512), zipped: true });

async function sniff(file) {
  const ext = extOf(file.name); if (file.zipped && !['aep', 'aet', 'aepx', 'prproj', 'mogrt', 'zip'].includes(ext)) return null;
  if (mediaKind(file.name) || isFont(file.name)) return null;
  const b = await file.head(), t = text(b); if (!b.length) return ['aep', 'aet', 'prproj', 'mogrt', 'zip'].includes(ext) ? 'empty' : null;
  if (t.startsWith('RIFX') || t.startsWith('RIFF')) return /^.{8}Egg!/s.test(t) || ['aep', 'aet'].includes(ext) ? 'aep' : null;
  if (isZip(b)) return ext === 'mogrt' ? 'mogrt' : ext === 'prproj' || ext === 'aep' ? 'broken' : 'zip';
  if (b[0] === 0x1f && b[1] === 0x8b) return ext === 'prproj' || ext === '' ? 'prproj' : null;
  if (/<PremiereData/.test(t)) return 'prproj';
  if (ext === 'aepx' || /<AfterEffectsProject/.test(t)) return 'aepx';
  if (t.startsWith('Rar!') || t.startsWith('7z\xbc\xaf') || ['rar', '7z', 'gz', 'tar', 'dmg'].includes(ext)) return 'archive';
  return ['aep', 'aet', 'prproj', 'mogrt', 'zip'].includes(ext) ? 'broken' : null;
}
const isBackup = (p) => /auto-?save|\bbackup\b|adobe (?:after effects|premiere pro) auto|(?:^|\/)old\//i.test(p);
const version = (n) => Math.max(0, ...[...n.matchAll(/(?:cc|v|cs|ae|pr)?[ _-]?(20\d\d|\d{1,2}(?:\.\d+)?)/gi)].map((m) => Number(m[1])).filter((x) => x < 2100));

// Unpacks what was dropped and sorts it into projects, media and fonts.
async function sort(files, { signal, onCount }) {
  const flat = [], bad = []; let zips = 0;
  const take = async (file, depth) => {
    signal?.throwIfAborted(); if (isJunk(file.path)) return;
    const kind = await sniff(file).catch((e) => { if (e?.name === 'AbortError') throw e; bad.push({ file, error: e }); return null; });
    if (kind !== 'zip') { flat.push({ file, kind }); return; }
    if (depth > 1) return;
    zips++; let zip; try { zip = await openZip(file.zipped ? await file.read() : file.source); } catch (e) { if (depth && !(e?.code === 'zip-bomb')) { bad.push({ file, error: e }); return; } throw e; }
    if (zip.entries.some((e) => e.path === 'definition.json') && zip.entries.some((e) => /\.(ae|pr)graphic$/.test(e.path))) { flat.push({ file, kind: 'mogrt' }); return; }
    onCount?.(zip.entries.length); const root = depth ? stemOf(file.path) : '';
    for (const e of zip.entries) await take(fromZip(e, root), depth + 1);
  };
  for (const f of files) await take(asFile(f), 0);
  const projects = flat.filter((x) => APPS[x.kind]).map((x) => ({ ...x.file, kind: x.kind })), rest = flat.filter((x) => !APPS[x.kind]);
  return { projects, bad, zips, odd: rest.filter((x) => x.kind), media: rest.filter((x) => mediaKind(x.file.name)).map((x) => x.file), fonts: rest.filter((x) => isFont(x.file.name)).map((x) => x.file), total: flat.length };
}
function rank(projects, media) {
  const full = projects.filter((p) => p.kind !== 'mogrt'), pack = projects.length - full.length;
  const score = (p) => (isBackup(p.path) ? -50 : 0) - p.path.split('/').length * 2 + Math.min(4, Math.log10(1 + p.size)) + version(p.name) / 1000 + (p.kind === 'mogrt' ? (full.length === 1 && pack === 1 ? 6 : full.length ? -8 : 0) : 0) + (/\b(?:final|main|project)\b/i.test(p.name) ? 1 : 0) + (media.some((m) => m.path.startsWith(p.path.split('/').slice(0, -1).join('/'))) ? 0.5 : 0);
  return [...projects].sort((a, b) => score(b) - score(a) || a.path.localeCompare(b.path));
}
function nothing(found) {
  const kinds = new Set(found.odd.map((x) => x.kind)), first = found.odd[0]?.file.name;
  const bad = found.bad.find((x) => PROJECT.test(x.file.name)) ?? (found.media.length ? null : found.bad[0]);
  if (bad) throw bad.error instanceof ImportError ? bad.error : damaged(`"${bad.file.name}"`);
  if (kinds.has('empty')) throw new ImportError(`"${first}" is empty.`, { code: 'empty', hint: 'It may not have finished downloading or syncing. Check its size and try again.' });
  if (kinds.has('aepx')) throw new ImportError(`"${first}" is an After Effects XML project, which cannot be read here yet.`, { code: 'aepx', hint: 'In After Effects choose File, Save As, and save it as a normal .aep project.' });
  if (kinds.has('broken')) throw new ImportError(`"${first}" is not the kind of file its name says, or it is damaged.`, { code: 'damaged', hint: 'Open it in the app it came from, save a fresh copy and try that.' });
  if (kinds.has('archive')) throw new ImportError(`"${first}" is a kind of archive the browser cannot unpack.`, { code: 'archive', hint: 'Unpack it on your computer, then drop the folder here.' });
  if (found.media.length || found.fonts.length) throw new ImportError('There are pictures, sounds or fonts here, but no project to open.', { code: 'no-project', hint: ACCEPTS });
  throw new ImportError(found.total ? 'There is no project here that this page can open.' : 'Nothing was found in that drop.', { code: 'no-project', hint: ACCEPTS });
}

// ---- reading ----
async function readMogrt(file, onStep) {
  const zip = await openZip(file.source && !file.zipped ? file.source : await file.read()), find = (re) => zip.entries.find((e) => re.test(e.path)), extra = { media: [], fonts: [] };
  const listed = find(/^definition\.json$/i), graphic = find(/\.aegraphic$/i), premiere = find(/\.prgraphic$/i); let definition = null, scene;
  if (listed) try { definition = JSON.parse(new TextDecoder().decode(await listed.read()).replace(/^\ufeff/, '')); } catch (e) { if (e instanceof ImportError) throw e; }
  const thumb = find(/^thumb\.(?:png|jpe?g)$/i);
  if (graphic) {
    const inner = await openZip(await graphic.read()), aep = inner.entries.filter((e) => /\.aep$/i.test(e.path)).sort((a, b) => b.size - a.size)[0]; if (!aep) throw new ImportError('This template holds no project to read.', { code: 'mogrt-empty', hint: 'Ask its maker for the After Effects project.' });
    scene = (await import('./aep/index.js')).readAep(await aep.read(), { onStep });
    for (const e of inner.entries) if (mediaKind(e.name)) extra.media.push(fromZip(e, '')); else if (isFont(e.name)) extra.fonts.push(fromZip(e, ''));
  } else if (premiere) {
    const m = await import('./prproj.js'); if (!m.readPrgraphic) throw new ImportError('Templates made in Premiere Pro cannot be opened yet.', { code: 'prgraphic', hint: 'Use the Premiere Pro project (.prproj) instead.' });
    let bytes = await premiere.read(); if (isZip(bytes)) { const inner = await openZip(bytes), p = inner.entries.find((e) => /\.(?:prproj|prgraphic)$/i.test(e.path)) ?? inner.entries[0]; for (const e of inner.entries) if (mediaKind(e.name)) extra.media.push(fromZip(e, '')); if (p) bytes = await p.read(); }
    scene = await m.readPrgraphic(bytes, definition, { onStep });
  } else throw new ImportError('This template holds no project to read.', { code: 'mogrt-empty', hint: 'Ask its maker for the After Effects or Premiere Pro project.' });
  for (const e of zip.entries) if (e !== thumb && mediaKind(e.name)) extra.media.push(fromZip(e, '')); else if (isFont(e.name)) extra.fonts.push(fromZip(e, ''));
  return { scene, definition, extra, thumb: thumb ? await thumb.blob('image/png').catch(() => null) : null };
}
async function readProject(file, onStep) {
  if (file.kind === 'mogrt') return readMogrt(file, onStep);
  const bytes = await file.read();
  if (file.kind === 'aep') return { scene: (await import('./aep/index.js')).readAep(bytes, { onStep }), extra: { media: [], fonts: [] } };
  return { scene: await (await import('./prproj.js')).readPrproj(bytes, { onStep }), extra: { media: [], fonts: [] } };
}

export function countScene(scene) {
  const s = { comps: 0, layers: 0, keyframes: 0, expressions: 0, effects: 0 }, stack = []; let steps = 0;
  for (const c of Object.values(scene.comps)) { if (!c.wrapper) { s.comps++; s.layers += c.layers.length; } for (const l of c.layers) { s.effects += l.effects?.length ?? 0; stack.push(l); } }
  while (stack.length && steps++ < 5e6) { const v = stack.pop(); if (isProp(v)) { s.keyframes += v.k?.length ?? 0; if (v.expr) s.expressions++; continue; } for (const x of Array.isArray(v) ? v : Object.values(v)) if (x && typeof x === 'object') stack.push(x); }
  return s;
}
function groupIssues(issues) {
  const by = new Map();
  for (const i of issues ?? []) { const k = `${i.code}|${i.message}`, g = by.get(k); if (g) g.count += i.count ?? 1; else by.set(k, { level: i.level, code: i.code, message: i.message, count: i.count ?? 1, ...(i.comp && { comp: i.comp }), ...(i.layer !== undefined && { layer: i.layer }) }); }
  const order = { unsupported: 0, missing: 1, approx: 2, info: 3 }; return [...by.values()].sort((a, b) => (order[a.level] ?? 4) - (order[b.level] ?? 4) || b.count - a.count);
}

const reachable = (scene, main) => { const seen = new Set([main]), stack = [main]; while (stack.length) for (const l of scene.comps[stack.pop()]?.layers ?? []) if (l.comp && l.enabled !== false && !seen.has(l.comp) && scene.comps[l.comp]) { seen.add(l.comp); stack.push(l.comp); } return seen; };
function usedFonts(scene, comps) {
  const out = Object.create(null), note = (s) => { if (!s?.font) return; const f = out[s.font] ??= { family: s.family, style: s.style, weight: s.weight, italic: s.italic, lower: false, count: 0 }; f.count++; if (!s.caps && /\p{Ll}/u.test(s.text ?? '')) f.lower = true; };
  for (const id of comps) for (const l of scene.comps[id].layers) { const d = l.text?.doc; if (!d) continue; for (const st of isProp(d) ? [...(d.k ?? []).map((k) => k.v), d.v] : [d]) { note(st); for (const r of st?.runs ?? []) if (r.font) note({ ...st, ...r, text: st.text }); } }
  return out;
}

const NEEDS = { video: 'video', sequence: 'pictures', audio: 'sound', image: 'picture', psd: 'picture', ai: 'picture' };
// Fields, fonts, presets and the report, worked out from what has been read so far.
async function assemble(state, step, inspect) {
  const { scene, media, supplied, blocked = [] } = state, main = scene.comps[state.main] ? state.main : pickMain(scene, state.hint, state.file);
  if (!main || !scene.comps[main]) throw new ImportError('This project holds no composition to show.', { code: 'no-comps', hint: 'It may only be a set of clips. Make a composition or sequence, save, and try again.' });
  step?.('fields', 'run'); await yieldNow();
  const controls = readControls(state.definition, scene), built = buildFields(scene, { main, controls, include: state.include, labels: state.labels, id: state.id, name: state.name, app: APPS[state.kind], file: state.file }), { manifest, fields } = built;
  const on = fields.filter((f) => f.included), tally = (t) => on.filter((f) => f.type === t).length, editable = { text: tally('text'), image: on.filter((f) => f.type === 'image' && f.id !== 'backdrop').length, color: tally('color'), number: tally('number'), audio: tally('audio'), toggle: tally('toggle') };
  const bits = [[editable.text, 'text'], [editable.image, 'picture'], [editable.color, 'colour'], [editable.number + editable.toggle, 'setting']].filter(([n]) => n).map(([n, w]) => count(n, w));
  step?.('fields', bits.length ? 'done' : 'warn', bits.join(', ') || 'Nothing to edit was found in this composition');

  await inspect?.('fields', { scene, manifest, report: { fields } });
  const inUse = reachable(scene, main), assets = new Set(); for (const id of inUse) for (const l of scene.comps[id].layers) if (l.asset && l.enabled !== false) assets.add(l.asset);
  const drawn = new Set([...built.found.survey.leaves.values()].map((l) => l.layer.asset).concat([...built.found.survey.audio.values()].map((a) => a.layer.asset)));
  const needs = [...assets].map((id) => scene.assets?.[id]).filter((a) => a && NEEDS[a.kind] && !media[a.id] && drawn.has(a.id)).map((a) => { const b = blocked.find((x) => x.asset === a.id), slot = manifest.slots.find((s) => s.target?.asset === a.id && (s.type === 'image' || s.type === 'audio')), uses = [...inUse].reduce((n, c) => n + scene.comps[c].layers.filter((l) => l.asset === a.id).length, 0);
    return { asset: a.id, file: a.file || a.name, kind: a.kind, uses, ...(slot && { slot: slot.id, label: slot.label }), ...(b && { why: b.why, hint: b.hint }), message: b ? `"${b.name}" cannot be used: ${b.why}.${b.hint ? ` ${b.hint}` : ''}` : `This ${NEEDS[a.kind]} is not in what you dropped. Add "${a.file || a.name}" to see it.` }; }).sort((a, b) => (b.slot ? 1 : 0) - (a.slot ? 1 : 0) || b.uses - a.uses);

  const have = [...assets].filter((id) => media[id]).length, want = [...assets].filter((id) => NEEDS[scene.assets?.[id]?.kind]).length;
  step?.('media', needs.length ? 'warn' : 'done', !want ? 'No media files needed' : needs.length ? `${have} of ${count(want, 'file')} found, ${needs.length} missing` : `${count(want, 'file')} found`);
  await inspect?.('media', { media, report: { needs } });
  step?.('fonts', 'run'); const fonts = await resolveFonts(usedFonts(scene, inUse), supplied, state.fontOptions), list = Object.entries(fonts).map(([postscript, f]) => ({ postscript, family: f.family, style: f.style, status: f.status, use: f.status === 'supplied' || f.status === 'local' ? f.family : f.use, message: f.note })), swapped = list.filter((f) => f.status === 'substitute');
  step?.('fonts', swapped.length ? 'warn' : 'done', !list.length ? 'No text, no fonts' : swapped.length ? `${count(list.length, 'font')}, ${swapped.length} swapped for a close match` : `${count(list.length, 'font')}, all available`);
  await inspect?.('fonts', { report: { fonts: list } });
  Object.assign(manifest.source, { fonts: list.map((f) => `${f.family} ${f.style}`.trim()), substitutions: swapped.map((f) => ({ from: `${f.family} ${f.style}`.trim(), to: f.use, reason: 'The font is not on this computer.' })), title: state.name });

  const issues = groupIssues((scene.issues ?? []).filter((i) => !i.comp || inUse.has(i.comp)));
  if (built.notes.length) issues.push({ level: 'info', code: 'computed-text', count: built.notes.length, message: `${count(built.notes.length, 'text')} ${built.notes.length === 1 ? 'is' : 'are'} worked out by the project itself, like a counter, so ${built.notes.length === 1 ? 'it has' : 'they have'} no box to type in.` });
  if (built.dead.length) issues.push({ level: 'info', code: 'idle-control', count: built.dead.length, message: `${count(built.dead.length, 'control')} the designer listed ${built.dead.length === 1 ? 'does' : 'do'} not change anything in view, so ${built.dead.length === 1 ? 'it is' : 'they are'} left out: ${built.dead.slice(0, 4).map((d) => tidyName(d.name)).join(', ')}${built.dead.length > 4 ? ' and more' : ''}.` });
  manifest.source.notes = [...issues.filter((i) => i.level !== 'info').slice(0, 8).map((i) => i.message), `The ${manifest.native === 'original' ? 'original' : { '16x9': 'landscape', '1x1': 'square', '9x16': 'vertical' }[manifest.native]} shape is the designer's. Other shapes keep the whole picture and fill the rest with a soft blur of it.`];
  const presets = buildPresets(manifest, state.library), order = rankComps(scene, state.hint, state.file);
  return {
    id: state.id, name: state.name, app: APPS[state.kind], file: state.file, size: state.size, at: state.at, scene: scene.main === main ? scene : { ...scene, main }, manifest, presets, media: state.media, fonts, thumb: state.thumb ?? null,
    report: { steps: [], stats: state.stats, comps: order.filter((o) => !scene.comps[o.id].wrapper).map((o) => { const c = scene.comps[o.id]; return { id: c.id, name: c.name, width: c.width, height: c.height, fps: c.fps, duration: c.duration, layers: c.layers.length, root: o.root, ...(o.id === main && { main: true }) }; }), editable, fields, needs, fonts: list, issues, choices: state.choices },
    state: { kind: state.kind, main, hint: state.hint, definition: state.definition ?? null, include: state.include ?? {}, labels: state.labels ?? {}, supplied, blocked, extra: state.extra ?? 0 },
  };
}

const LABELS = { open: 'Open the file', read: 'Read the project', layers: 'Find the layers', fields: 'Work out what you can edit', media: 'Match pictures, video and sound', fonts: 'Match fonts', preview: 'Get the picture ready' };
function stepper(onStep) {
  const steps = [], since = {}, now = () => globalThis.performance?.now() ?? Date.now();
  const say = (id, state, detail) => { if (state === 'run') since[id] = now(); const s = { id, state, label: LABELS[id], ...(detail && { detail }), ms: state === 'run' ? 0 : Math.round(now() - (since[id] ?? now())) }, i = steps.findIndex((x) => x.id === id); if (i < 0) steps.push(s); else steps[i] = s; onStep?.({ ...s }); };
  return { steps, say, fail: (message) => { const s = steps.findLast((x) => x.state === 'run'); if (s) say(s.id, 'fail', message); } };
}

// What a stage found, as rows to read. `from` is what the import holds at that point, or a finished package.
export function inspectStage(id, { file, size, app, scene, report, media, manifest }) {
  const sec = (n) => (Number.isFinite(n) ? `${Number(n.toFixed(2))} s` : '');
  if (id === 'open') return { rows: [['File', file], ['Made with', { MOGRT: 'Motion graphics template' }[app] ?? app], ['Size', size > 1e6 ? `${(size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024)).toLocaleString('en')} KB`]] };
  if (id === 'read') return { rows: Object.values(scene.comps).sort((a, b) => Number(b.id === scene.main) - Number(a.id === scene.main)).map((c) => [c.name, `${c.width} x ${c.height}`, sec(c.duration), count(c.layers.length, 'layer')]) };
  if (id === 'layers') return { rows: Object.values(scene.comps).flatMap((c) => c.layers.map((l) => [l.name || l.type, c.name])), scene };
  if (id === 'fields') {
    const slots = new Map(manifest.slots.map((s) => [s.id, s])), names = new Map(Object.values(scene.comps).map((c) => [c.id, new Map(c.layers.map((l, i) => [l.id, `${i + 1}. ${l.name || l.type}`]))]));
    return { rows: report.fields.filter((f) => f.included).map((f) => {
      const from = [...new Set((slots.get(f.id)?.target?.refs ?? []).map((r) => names.get(r.comp)?.get(r.layer) && [names.get(r.comp).get(r.layer), scene.comps[r.comp].name].join('\0')).filter(Boolean))].map((x) => x.split('\0'));
      return [from[0]?.[0] ?? (f.published ? 'Published control' : f.group), from.length > 1 ? `and ${from.length - 1} more` : from[0]?.[1] ?? '', f.label, f.type, mediaName(f.default, scene) ?? ''];
    }) };
  }
  if (id === 'media') return { rows: [...report.needs.map((n) => [n.file, n.kind, false, null]), ...Object.entries(media).map(([key, m]) => [m.name, key === 'preview' ? 'The designer\'s own video' : (m.type || 'file').split('/')[0], true, /^image\//.test(m.type ?? '') ? m.blob : null])] };
  if (id === 'fonts') return { rows: report.fonts.map((f) => [f.postscript, f.use, f.status !== 'substitute']) };
  return { rows: [] };
}

function mediaName(value, scene) {
  if (typeof value === 'string' && value.startsWith('media:')) return scene.assets?.[value.slice(6)]?.file;
  return String(value ?? '');
}

function inWorker(files, { onStep, onInspect, signal, ...options }) {
  return new Promise((ok, no) => {
    const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }), end = (f, v) => { signal?.removeEventListener('abort', stop); w.terminate(); f(v); };
    const stop = () => end(no, signal.reason ?? new DOMException('Stopped', 'AbortError'));
    if (signal?.aborted) return stop(); signal?.addEventListener('abort', stop);
    w.onmessage = async ({ data }) => {
      if (data.type === 'inspect') {
        try { await onInspect(data.id, data.found); if (!signal?.aborted) w.postMessage({ type: 'resume' }); }
        catch (e) { end(no, e); }
      } else if (data.type === 'step') onStep?.(data.step);
      else if (data.type === 'done') end(ok, data.pkg);
      else end(no, data.known ? new ImportError(data.message, data) : damaged('This file'));
    };
    w.onerror = (e) => { e.preventDefault?.(); end(no, Object.assign(new Error('worker'), { worker: true })); };
    w.postMessage({ inspect: !!onInspect, files: files.map((f) => ({ name: f.name, path: f.path || f.webkitRelativePath || f.name, blob: dataOf(f) })), options });
  });
}

// Opens a project and everything dropped with it. Runs in a worker when the page has one.
// options: { onStep, main, choose (path of another project in the drop), signal, worker: false }.
export async function importProject(files, options = {}) {
  const { onStep, main, choose, signal, worker = true, id = `import-${crypto.randomUUID()}`, fontOptions } = options;
  if (worker && typeof document !== 'undefined' && typeof Worker !== 'undefined') try { return await inWorker([...files], { onStep, onInspect: options.onInspect, main, choose, signal, id }); } catch (e) { if (!e?.worker) throw e; }
  const inspect = options.onInspect && (async (id, source) => {
    await options.onInspect(id, inspectStage(id, source)); signal?.throwIfAborted();
  });
  const { steps, say, fail } = stepper(onStep), stop = () => signal?.throwIfAborted();
  try {
    say('open', 'run'); await yieldNow();
    const found = await guard('This file', () => sort([...files], { signal })); if (!found.projects.length) nothing(found);
    const ranked = rank(found.projects, found.media), file = ranked.find((p) => p.path === choose) ?? ranked[0], choices = ranked.length > 1 ? ranked.map((p) => ({ name: p.name, path: p.path, app: APPS[p.kind], size: p.size, used: p === file })) : [];
    const others = [found.media.length && count(found.media.length, 'media file'), found.fonts.length && count(found.fonts.length, 'font')].filter(Boolean);
    say('open', 'done', [`${APPS[file.kind] === 'MOGRT' ? 'Motion Graphics Template' : `${APPS[file.kind]} project`}`, ...others].join(', ')); stop();

    await inspect?.('open', { file: file.name, app: APPS[file.kind], size: file.size });
    say('read', 'run'); await yieldNow();
    const { scene, definition, extra, thumb } = await guard(`"${file.name}"`, () => readProject(file, (s) => { if (typeof s === 'string') onStep?.({ id: 'read', state: 'run', label: LABELS.read, detail: s, ms: 0 }); }));
    if (!scene || !Object.keys(scene.comps ?? {}).length) throw new ImportError('This project holds no composition to show.', { code: 'no-comps', hint: 'It may only be a set of clips. Make a composition or sequence, save, and try again.' });
    if (!Object.values(scene.comps).some((c) => c.layers.length)) throw scene.issues?.some((i) => i.code === 'damaged') ? damaged(`"${file.name}"`) : new ImportError('The compositions in this project are empty.', { code: 'no-layers', hint: 'Add something to a composition or sequence, save, and try again.' });
    say('read', 'done', [scene.app, scene.appVersion].filter(Boolean).join(' ')); stop();
    await inspect?.('read', { scene });
    say('layers', 'run'); await yieldNow(); const stats = countScene(scene); say('layers', 'done', `${count(stats.comps, 'composition')}, ${count(stats.layers, 'layer')}`); stop();

    await inspect?.('layers', { scene });
    const name = plain(definition?.capsuleName || stemOf(file.name)).replace(/[_]+/g, ' ') || 'Imported video', info = definition?.sourceInfoLocalized, hint = info ? (info.en_US ?? Object.values(info)[0])?.name : undefined;
    const state = { id, kind: file.kind, name, file: file.name, size: file.size, at: Date.now(), scene, definition: definition && { clientControls: definition.clientControls, capsuleName: definition.capsuleName }, hint, main, media: {}, stats, choices, thumb, fontOptions, library: await loadLibrary() };
    const pool = [...found.media, ...extra.media]; say('media', 'run'); await yieldNow();
    const matched = await guard('The media', () => matchMedia(Object.values(scene.assets ?? {}), pool, { signal })); state.media = matched.media; state.blocked = matched.blocked; stop();
    state.supplied = await readFonts([...found.fonts, ...extra.fonts]); stop();
    const preview = previewOf(matched.unused, file, ranked); if (preview) { const p = await inspectMedia(await preview.blob(), preview.name).catch(() => ({})); if (p.ok && p.kind === 'video') state.media.preview = { blob: p.blob, name: preview.name, type: p.type, width: p.width, height: p.height, duration: p.duration }; }
    const pkg = await guard(`"${file.name}"`, () => assemble(state, say, inspect)); stop();
    say('preview', 'done', state.media.preview ? 'The designer\'s own video is here to compare with' : 'Ready to play'); pkg.report.steps = steps; return pkg;
  } catch (e) { const known = e instanceof ImportError || e?.name === 'AbortError' ? e : damaged('This file'); if (known !== e) known.cause = e; fail(known.message); throw known; }
}
function previewOf(unused, file, projects) {
  const videos = unused.filter((f) => /\.(?:mp4|mov|m4v|webm)$/i.test(f.name)), stem = stemOf(file.name).toLowerCase(), dir = file.path.split('/').slice(0, -1).join('/');
  return videos.find((v) => /preview|demo|render/i.test(v.name) && v.name.toLowerCase().includes(stem)) ?? videos.find((v) => stemOf(v.name).toLowerCase() === stem) ?? (projects.length === 1 ? videos.find((v) => /preview|demo/i.test(v.name) && v.path.split('/').slice(0, -1).join('/') === dir) : null) ?? null;
}

// Works the package out again after the person picks another composition, adds files, or hides or renames fields.
export async function rebuild(pkg, { main, addFiles, include, labels, onStep, fontOptions } = {}) {
  const { steps, say } = stepper(onStep), old = pkg.state, media = { ...pkg.media }; let { supplied, blocked } = old;
  if (addFiles?.length) {
    const found = await guard('That file', () => sort([...addFiles], {})), open = Object.values(pkg.scene.assets ?? {}).filter((a) => !media[a.id]), given = found.media;
    if (!found.media.length && !found.fonts.length) throw new ImportError(found.projects.length ? 'That is another project, not a file this one is missing.' : 'That is not a picture, video, sound or font this page can use.', { code: 'not-media', hint: 'Drop the missing file, or start a new upload for another project.' });
    const direct = addFiles.map(asFile).filter((f) => f.asset), aimed = direct.length ? Object.values(pkg.scene.assets).filter((a) => direct.some((f) => f.asset === a.id)) : [];
    for (const [assets, files] of [[aimed, direct], [open.filter((a) => !aimed.includes(a)), given]]) if (assets.length && files.length) { const m = await matchMedia(assets, files); Object.assign(media, m.media); const now = new Set(m.blocked.map((b) => b.asset)); blocked = [...blocked.filter((b) => !now.has(b.asset) && !m.media[b.asset]), ...m.blocked]; }
    supplied = [...supplied, ...await readFonts(found.fonts)];
  }
  const state = { ...old, id: pkg.id, name: pkg.name, file: pkg.file, size: pkg.size, at: pkg.at, scene: pkg.scene, media, supplied, blocked, main: main ?? old.main, include: main && main !== old.main ? { ...include } : { ...old.include, ...include }, labels: main && main !== old.main ? { ...labels } : { ...old.labels, ...labels }, stats: pkg.report.stats, choices: pkg.report.choices, thumb: main && main !== old.main ? null : pkg.thumb, fontOptions, library: await loadLibrary() };
  const next = await guard('This project', () => assemble(state, say)); next.report.steps = pkg.report.steps.map((s) => steps.find((x) => x.id === s.id) ?? s); return next;
}
