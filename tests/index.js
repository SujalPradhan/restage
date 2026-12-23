// Lets `node --test --test-concurrency=1 tests/` work: Node treats a folder as a module, so each suite is started from here, one at a time.
// `npm test` finds the same files by itself and shows every test.
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), files = fs.readdirSync(here, { recursive: true }).map(String).filter((f) => f.endsWith('.test.mjs')).sort();
const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
const total = { pass: 0, fail: 0, skipped: 0 };

for (const file of files) test(file, { timeout: 1_200_000 }, async (t) => {
  const child = spawn(process.execPath, ['--test', '--test-reporter=tap', path.join(here, file)], { env, stdio: ['ignore', 'pipe', 'pipe'], signal: t.signal, killSignal: 'SIGTERM' });
  let out = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  const code = await new Promise((ok, no) => { child.on('close', ok); child.on('error', no); });
  const n = Object.fromEntries(Object.keys(total).map((k) => [k, Number(out.match(new RegExp(`^# ${k} (\\d+)`, 'm'))?.[1] ?? 0)])); for (const k in total) total[k] += n[k];
  t.diagnostic(`${file}: ${n.pass} pass, ${n.fail} fail, ${n.skipped} skipped`);
  if (file === files.at(-1)) t.diagnostic(`all suites: ${total.pass} pass, ${total.fail} fail, ${total.skipped} skipped`);
  if (code) throw new Error([...out.matchAll(/^ *not ok \d+ - (.*)\n([\s\S]*?)^ *\.\.\./gm)].map(([, name, body]) => `${name}\n${body.match(/error: (?:\|-\n)?([\s\S]*?)\n +code:/)?.[1]?.slice(0, 1500) ?? ''}`).join('\n') || out.slice(-1500));
});
