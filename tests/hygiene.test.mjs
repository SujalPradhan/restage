// Plants every kind of leak in a throwaway folder and expects each to be caught.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LIMIT, readWords, scan, scanBuffer } from './hygiene.mjs';

const CLI = fileURLToPath(new URL('./hygiene.mjs', import.meta.url));
const ROOT = path.resolve(path.dirname(CLI), '..'), WORDS = process.env.RESTAGE_FORBIDDEN_FILE || path.join(ROOT, '.forbidden-words');
const at = '@', list = { words: ['zorblax', 'qvz', 'jo quill'], allow: [['LICENSE', 'jo quill']] };
const rules = (name, body, l = list) => scanBuffer(name, Buffer.isBuffer(body) ? body : Buffer.from(body), l).map((f) => f.rule);
const temp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hygiene-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const put = (d, n, b) => { fs.mkdirSync(path.dirname(path.join(d, n)), { recursive: true }); fs.writeFileSync(path.join(d, n), b); };

test('words: case, joins, names, spacing and UTF-16', () => {
  for (const s of ['Zorblax', 'myzorblaxapp', 'a QVZ b', 'QVZ_Video', 'qvzVideo', 'theQvz', 'QVZVideo', 'qvz-1', 'QVZ2026', 'Jo Quill', 'jo-quill', 'JoQuill', 'jo_quill']) assert.deepEqual(rules('a.js', s), ['word'], s);
  for (const s of ['xqvzy', 'eqvz', 'qvzs', 'fine text', '']) assert.deepEqual(rules('a.js', s), [], s);
  assert.deepEqual(rules('docs/Zorblax.md', 'ok'), ['word']);
  const pad = Buffer.from([0, 1, 2, 255]);
  assert.deepEqual(rules('x.png', Buffer.concat([pad, Buffer.from('Author Zorblax studio')])), ['word']);
  assert.deepEqual(rules('x.png', Buffer.concat([pad, Buffer.from('Made for the qvz team only')])), ['word']);
  const le = Buffer.from('Zorblax studio', 'utf16le'), be = Buffer.from(le).swap16();
  for (const b of [le, be, Buffer.concat([Buffer.from([7]), le])]) assert.deepEqual(rules('x.ttf', Buffer.concat([Buffer.from([0, 1]), b])), ['word']);
});
test('exceptions cover one word in one file', () => {
  assert.deepEqual(rules('LICENSE', 'Copyright Jo Quill'), []);
  assert.deepEqual(rules('README.md', 'Copyright Jo Quill'), ['word']);
  assert.deepEqual(rules('LICENSE', 'Jo Quill, Zorblax'), ['word']);
});
test('emails, local paths and secrets', () => {
  for (const d of ['studio-mail.com', 'example.com.au', 'myexample.com', 'mail.example.com']) assert.deepEqual(rules('a.md', `mail pat.lee${at}${d} now`), ['email'], d);
  assert.deepEqual(rules('a.md', `mail pat.lee${at}example.com now`), []);
  assert.deepEqual(rules('a.md', `mail pat.lee${at}example.com or pat.lee${at}studio-mail.com`), ['email']);
  assert.deepEqual(rules('a.html', `src="logo${at}2x.png"`), []);
  assert.deepEqual(rules('fonts/OFL-X.txt', `(team${at}example.com)`), []);
  for (const p of [['', 'Users', 'pat', 'x'].join('/'), ['file://', 'home', 'pat', 'x'].join('/'), ['C:', 'Users', 'pat', 'x'].join('\\'), ['', 'private', 'tmp', 'job-1'].join('/'), ['', 'var', 'folders', 'ab'].join('/')]) assert.deepEqual(rules('a.js', p), ['local path'], p);
  assert.deepEqual(rules('a.js', "app.get('/api/users/list')"), []);
  const rnd = crypto.randomBytes(30).toString('hex');
  for (const s of [`sk-${rnd}`, `ghp_${rnd}`, `AKIA${'A1B2C3D4E5F6G7H8'}`, `AIza${rnd}`, ['-----BEGIN', 'PRIVATE KEY-----'].join(' '), `api${'_key'} = "${rnd}"`, `"pass${'word'}": "${rnd}"`, `https://pat:${rnd}${at}host/x`]) assert.ok(rules('a.js', s).includes('secret'), s);
  assert.deepEqual(rules('a.js', 'const apiKey = process.env.API_KEY; const token = "${TOKEN}";'), []);
});
test('large files, project files and reference videos', () => {
  assert.ok(rules('big.bin', Buffer.alloc(LIMIT + 1, 1)).includes('size'));
  assert.deepEqual(rules('ok.bin', Buffer.alloc(LIMIT, 1)), []);
  for (const n of ['a.aep', 'b/c.prproj', 'd.mogrt', 'e.zip', 'ref.mp4', 'video/Reference-1.mov']) assert.deepEqual(rules(n, 'x'), ['source file'], n);
  for (const h of ['RIFX....', 'PK\x03\x04....', '\x1f\x8b....']) assert.deepEqual(rules('innocent.dat', Buffer.from(h, 'latin1')), ['source file']);
  assert.deepEqual(rules('docs/demo.mp4', 'x'), []);
});
test('copies of originals are caught when renamed or re-encoded', (t) => {
  const o = temp(t), p = temp(t);
  const make = (src, f) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', src, '-t', '2', '-pix_fmt', 'yuv420p', f]);
  put(o, 'logo.png', crypto.randomBytes(2000)); fs.cpSync(path.join(o, 'logo.png'), path.join(p, 'mark.png'));
  make('testsrc2=s=320x180:r=25', path.join(o, 'clip.mp4'));
  execFileSync('ffmpeg', ['-v', 'error', '-i', path.join(o, 'clip.mp4'), '-vf', 'scale=640:360', '-crf', '30', path.join(p, 'intro.mp4')]);
  make('mandelbrot=s=320x180:r=25', path.join(p, 'own.mp4'));
  assert.deepEqual(scan(p, { ...list, originals: o }).found.map((f) => [f.file, f.detail]).sort(), [['intro.mp4', 're-encoded original video'], ['mark.png', 'copy of an original asset']]);
});
test('in a repo: ignored files are skipped, tracked ones and history are not', (t) => {
  const d = temp(t), g = (...a) => execFileSync('git', ['-C', d, '-c', 'user.name=x', '-c', `user.email=x${at}example.com`, '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' });
  g('init', '-q'); put(d, '.gitignore', '.forbidden-words\nlocal/\n'); put(d, '.forbidden-words', 'zorblax\n'); put(d, 'local/a.txt', 'zorblax'); put(d, 'new.txt', 'zorblax');
  assert.deepEqual(scan(d, list).found.map((f) => f.file), ['new.txt']);
  g('add', '-A'); g('commit', '-qm', 'one'); g('rm', '-q', 'new.txt'); g('commit', '-qm', 'thanks zorblax');
  assert.deepEqual(scan(d, list).found, []);
  const h = scan(d, { ...list, history: true }).found.map((f) => `${f.rule} ${f.detail}`);
  assert.ok(h.some((x) => /word.*in history/.test(x))); assert.ok(h.some((x) => /^word.*line 1$/.test(x))); assert.ok(h.includes('email commit author'));
  g('add', '-f', '.forbidden-words'); assert.ok(scan(d, list).found.some((f) => f.rule === 'word list'));
});
test('before the first commit: ignored files are skipped, the rest are not', (t) => {
  const d = temp(t); put(d, 'local/a.txt', 'zorblax'); put(d, 'new.txt', 'zorblax');
  assert.deepEqual(scan(d, list).found.map((f) => f.file).sort(), ['local/a.txt', 'new.txt']);
  put(d, '.gitignore', 'local/\n'); assert.deepEqual(scan(d, list).found.map((f) => f.file), ['new.txt']); assert.ok(!fs.existsSync(path.join(d, '.git')));
});
test('the command fails on a leak, on a missing list and on an empty one', (t) => {
  const d = temp(t), w = path.join(temp(t), 'words'), run = (env) => spawnSync(process.execPath, [CLI, d], { env: { ...process.env, RESTAGE_ORIGINALS: '', RESTAGE_FORBIDDEN_FILE: '', ...env }, encoding: 'utf8' });
  put(d, 'a.txt', 'hello');
  assert.equal(run({}).status, 2);
  fs.writeFileSync(w, '# only a note\n'); assert.equal(run({ RESTAGE_FORBIDDEN_FILE: w }).status, 2);
  fs.writeFileSync(w, 'zorblax\nallow b.txt zorblax\n'); assert.deepEqual(readWords(w), { words: ['zorblax'], allow: [['b.txt', 'zorblax']] });
  assert.equal(run({ RESTAGE_FORBIDDEN_FILE: w }).status, 0);
  put(d, 'b.txt', 'zorblax'); assert.equal(run({ RESTAGE_FORBIDDEN_FILE: w }).status, 0);
  put(d, 'a.txt', 'hi zorblax'); const r = run({ RESTAGE_FORBIDDEN_FILE: w });
  assert.equal(r.status, 1); assert.match(r.stdout, /a\.txt: word/); assert.doesNotMatch(r.stdout, /zorblax/i);
});
test('this project is clean', { skip: fs.existsSync(WORDS) ? false : 'no word list here; add .forbidden-words or set RESTAGE_FORBIDDEN_FILE to check for leaked names' }, () => {
  const { found, count } = scan(ROOT, { ...readWords(WORDS), originals: process.env.RESTAGE_ORIGINALS });
  assert.ok(count > 20); assert.ok(!found.length, `\n  ${found.map((f) => `${f.file}: ${f.rule} (${f.detail})`).join('\n  ')}`);
});
