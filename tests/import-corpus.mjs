// Imports every project in a folder of your own and prints a table.
//   RESTAGE_CORPUS=<folder> node tests/import-corpus.mjs [words in the path] [--json file]
// Fails when a file hangs, crashes or throws anything but a readable refusal, or a project under 20 MB takes more than 5 s.
// A .zip is imported as it is. A project next to a .zip of the same name as its folder is that zip unpacked, so it is left out.
import fs from 'node:fs';
import path from 'node:path';
import { runImport } from './import-run.mjs';

const root = process.env.RESTAGE_CORPUS, args = process.argv.slice(2), at = args.indexOf('--json'), json = at < 0 ? null : args.splice(at, 2)[1];
if (!root) { console.log('Skipped: set RESTAGE_CORPUS to a folder with .aep, .prproj, .mogrt or .zip files.'); process.exit(0); }
if (!fs.existsSync(root)) { console.error(`No such folder: ${root}`); process.exit(2); }

const LIMIT = 60_000, SLOW = 5, BIG = 20e6;
const all = fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(root, path.join(e.parentPath, e.name))).filter((f) => !/(^|\/)(\.|__MACOSX)/.test(f)), zips = new Set(all.filter((f) => f.endsWith('.zip')).map((f) => f.slice(0, -4)));
const unpacked = (f) => { for (let d = path.dirname(f); d !== '.'; d = path.dirname(d)) if (zips.has(d)) return true; return false; };
const files = all.filter((f) => /\.(aep|aet|prproj|mogrt|zip)$/i.test(f) && !unpacked(f) && args.every((a) => f.includes(a))).sort();
if (!files.length) { console.error('Nothing to import there.'); process.exit(2); }

const rows = [], kinds = (m) => { const n = {}; for (const s of m.slots) if (!s.id.endsWith('.scale')) n[s.type] = (n[s.type] ?? 0) + 1; return n; };
async function one(f) {
  const file = path.join(root, f), size = fs.statSync(file).size, r = await runImport([{ name: path.basename(f), file }], { limit: LIMIT }), row = { file: f, size, seconds: (r.ms ?? 0) / 1000 };
  if (r.hang) row.bad = `still running after ${LIMIT / 1000} s`; else if (r.crash) row.bad = `process died: ${r.crash.trim().split('\n').at(-1)}`;
  else if (r.error) { if (r.error.name === 'ImportError') row.refused = r.error.message; else row.bad = r.error.stack.split('\n').slice(0, 2).join(' '); }
  else {
    const { report, manifest } = r.pkg, main = report.comps.find((c) => c.main) ?? report.comps[0]; Object.assign(row, { app: r.pkg.app, comps: report.stats.comps, layers: report.stats.layers, main: main && `${main.name} ${main.width}x${main.height} ${main.duration.toFixed(1)}s`, fields: kinds(manifest), needs: report.needs.length, issues: report.issues.map((i) => ({ level: i.level, code: i.code, count: i.count ?? 1, message: i.message })) });
    if (r.loose.length) row.bad = `an error escaped: ${r.loose[0].message}`;
  }
  if (!row.bad && size < BIG && row.seconds > SLOW) row.bad = `took ${row.seconds.toFixed(1)} s`;
  rows.push(row); const n = row.fields ?? {}, count = (l) => (row.issues ?? []).filter((i) => i.level === l).length;
  console.log([f.length > 52 ? `…${f.slice(-51)}` : f.padEnd(52), row.seconds.toFixed(2).padStart(6), row.app ? `${row.comps}/${row.layers}`.padStart(8) : ''.padStart(8), row.app ? `${n.text ?? 0}t ${n.image ?? 0}i ${n.color ?? 0}c ${n.number ?? 0}n ${n.audio ?? 0}a`.padEnd(22) : ''.padEnd(22), row.app ? `needs ${row.needs}, ${count('approx')} approx, ${count('missing')} missing, ${count('unsupported')} unsupported` : '', row.refused ? `refused: ${row.refused}` : '', row.bad ? `FAILED: ${row.bad}` : ''].join(' ').trimEnd());
}
console.log(['file'.padEnd(52), '     s', 'comp/lay', 'fields'.padEnd(22), 'issues'].join(' '));
const queue = [...files]; await Promise.all([1, 2].map(async () => { while (queue.length) await one(queue.shift()); }));

const bad = rows.filter((r) => r.bad), refused = rows.filter((r) => r.refused), time = rows.map((r) => r.seconds).sort((a, b) => a - b), codes = {};
for (const r of rows) for (const i of r.issues ?? []) { const k = `${i.level} ${i.code}`; (codes[k] ??= { files: 0, message: i.message }).files++; }
console.log(`\n${rows.length} files: ${rows.length - bad.length - refused.length} opened, ${refused.length} refused, ${bad.length} failed. Median ${time[time.length >> 1].toFixed(2)} s, longest ${time.at(-1).toFixed(2)} s.`);
for (const [k, v] of Object.entries(codes).sort((a, b) => b[1].files - a[1].files).slice(0, 40)) console.log(`${String(v.files).padStart(4)} files  ${k}: ${v.message}`);
if (json) fs.writeFileSync(json, JSON.stringify(rows, null, 1));
process.exit(bad.length ? 1 : 0);
