// Imports files in a process of its own, so a reader that never returns can be stopped.
//   node tests/import-run.mjs < request.json     request: { files: [{ name, path?, file | base64 }], options?, then? }
// Prints one JSON line. `runImport` is the caller's side of it.
// RESTAGE_IMPORT names another copy of import/index.js, for trying the tests against broken code. RESTAGE_IMPORT_LIMIT is the time one file gets, in ms.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const self = fileURLToPath(import.meta.url), MARK = '\u0001result ';
export const ENTRY = process.env.RESTAGE_IMPORT || path.resolve(path.dirname(self), '../import/index.js');

export function runImport(files, { limit = Number(process.env.RESTAGE_IMPORT_LIMIT) || 20_000, options = {}, then } = {}) {
  const request = { files: files.map(({ bytes, ...f }) => (bytes ? { ...f, base64: Buffer.from(bytes).toString('base64') } : f)), options, then };
  return new Promise((ok) => {
    const child = spawn(process.execPath, ['--max-old-space-size=3000', self], { stdio: ['pipe', 'pipe', 'pipe'] }), from = Date.now();
    let out = '', err = '', late = false; const timer = setTimeout(() => { late = true; child.kill('SIGKILL'); }, limit);
    child.stdout.setEncoding('utf8').on('data', (d) => { out += d; }); child.stderr.setEncoding('utf8').on('data', (d) => { err = (err + d).slice(-3000); });
    child.stdin.on('error', () => {}); child.stdin.end(JSON.stringify(request));
    child.on('close', (code, signal) => {
      clearTimeout(timer); const at = out.lastIndexOf(MARK), ms = Date.now() - from;
      if (late) return ok({ hang: true, ms, err }); if (at < 0) return ok({ crash: `${signal ?? code}: ${err || out.slice(-500)}`, ms });
      ok({ ...JSON.parse(out.slice(at + MARK.length)), noise: (out.slice(0, at) + err).trim() });
    });
  });
}

const plain = (e) => ({ name: e?.name, message: e?.message, code: e?.code, hint: e?.hint, stack: String(e?.stack ?? e).slice(0, 900) });
async function describe(pkg) {
  const media = {}; for (const [k, m] of Object.entries(pkg.media ?? {})) media[k] = { ...m, blob: undefined, size: m.blob?.size };
  const { sheet, thumb, ...rest } = pkg; void sheet; void thumb;
  return JSON.parse(JSON.stringify({ ...rest, media, fonts: Object.fromEntries(Object.entries(pkg.fonts ?? {}).map(([k, f]) => [k, { ...f, blob: undefined }])) }));
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(self)) {
  const chunks = []; for await (const c of process.stdin) chunks.push(c);
  const { files, options, then } = JSON.parse(Buffer.concat(chunks)), steps = [], loose = []; process.on('unhandledRejection', (e) => loose.push(plain(e)));
  const load = (list) => list.map((f) => ({ name: f.name, ...(f.path ? { path: f.path } : {}), bytes: new Uint8Array(f.file ? fs.readFileSync(f.file) : Buffer.from(f.base64, 'base64')) }));
  let answer; const from = performance.now(), note = (s) => steps.push({ id: s.id, state: s.state, label: s.label, detail: s.detail, ms: s.ms });
  try {
    const { importProject, rebuild } = await import(pathToFileURL(ENTRY).href), pkg = await importProject(load(files), { ...options, onStep: note });
    answer = { pkg: await describe(pkg), ms: performance.now() - from, steps };
    if (then) answer.next = await describe(await rebuild(pkg, { ...then, ...(then.addFiles ? { addFiles: load(then.addFiles) } : {}) }));
  } catch (e) { answer = { error: plain(e), ms: performance.now() - from, steps }; }
  await new Promise((r) => setTimeout(r, 20));
  process.stdout.write(MARK + JSON.stringify({ ...answer, loose }), () => process.exit(0));
}
