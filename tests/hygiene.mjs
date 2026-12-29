// Fails when a shippable file holds something that must not be published.
//   node tests/hygiene.mjs [folder] [--history]
// Forbidden words come from RESTAGE_FORBIDDEN_FILE or the git-ignored .forbidden-words, one per line.
//   "# note" is a comment. "allow <path> <word>" permits one word in one file. No list means failure.
// RESTAGE_ORIGINALS: folder with the source material; copies of it are reported under any name.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const LIMIT = 25e6;
const LIST = '.forbidden-words';
const SAMPLES = new Set(['event-promo.aep', 'event-promo.zip', 'product-launch.prproj', 'product-launch.zip', 'name-title.mogrt', 'lottie-logo.zip'].map((f) => `samples/${f}`));
const SOURCE_EXT = /\.(aep|aepx|aet|prproj|prtl|mogrt|psd|psb|ai|indd|zip|rar|7z|cfa|pek|xlsx?|docx?)$/i;
const REFERENCE = /(^|\/)(ref|reference|original)[^/]*\.(mp4|mov|m4v|webm|avi|mkv|gif)$/i;
const VIDEO = /\.(mp4|mov|m4v|webm|avi|mkv)$/i;
// Licence texts and font name tables must keep their authors' contact details.
const EMAIL_OK = /^fonts\/[^/]+\.(txt|ttf|otf|woff2?)$/;
const EMAIL = /[a-z0-9._%+-]*[a-z0-9]@(?:[a-z0-9-]+\.)+[a-z]{2,}/gi;
const HOME = /(?:\/|%2F)(?:Users|home)(?:\/|%2F)[A-Za-z0-9._-]+|[A-Za-z]:\\+Users\\+[^\\\s"']+|\/(?:private\/)?(?:tmp|var\/folders)\/[A-Za-z0-9._-]+/g;
const SECRETS = [
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/g], ['AWS key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g], ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/g],
  ['API key', /\bsk-[A-Za-z0-9_-]{20,}/g], ['Google key', /\bAIza[A-Za-z0-9_-]{30,}/g], ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/g], ['JWT', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g],
  ['credential', /(?:api[_-]?key|secret|passw(?:or)?d|(?:access|auth|bearer)[_-]?token)["']?\s*[:=]\s*["'][^"'\s$<{]{12,}["']/gi], ['URL password', /\b[a-z]+:\/\/[^\s/:@"']+:[^\s/@"'$]+@/gi],
];

export function readWords(file) {
  const words = [], allow = [];
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim(); if (!line || line.startsWith('#')) continue;
    const m = /^allow (\S+) (.+)$/.exec(line);
    if (m) allow.push([m[1], m[2].toLowerCase()]); else words.push(line.toLowerCase());
  }
  return { words, allow };
}
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\?[\s_-]+/g, '[\\s_-]*');
// Words of six letters or more match anywhere. Shorter ones need an edge: "abc", "abc_x", "abcVideo", "ABC-1", not "xabcy".
function finder(word) {
  const re = new RegExp(escape(word), 'giu'), low = /[\p{Ll}\p{N}]/u, up = /\p{Lu}/u, any = /[\p{L}\p{N}]/u;
  return (s) => {
    for (const m of s.matchAll(re)) {
      if (word.length >= 6) return m;
      const prev = s[m.index - 1] ?? '', end = m.index + m[0].length, next = s[end] ?? '', after = s[end + 1] ?? '';
      const starts = !any.test(prev) || (low.test(prev) && up.test(m[0][0]));
      const ends = !/\p{L}/u.test(next) || (up.test(next) && (low.test(m[0].at(-1)) || /\p{Ll}/u.test(after)));
      if (starts && ends) return m;
    }
    return null;
  };
}

function views(buf) {
  if (!buf.includes(0)) { const s = buf.toString('utf8'); if ((s.match(/\ufffd/g)?.length ?? 0) < 20) return { text: s, binary: false }; }
  const pull = (s) => (s.match(/[\x20-\x7e]{6,}/g) ?? []).join('\n');
  const latin = buf.toString('latin1');
  // UTF-16 text hides in font name tables and design files: hi is the offset of the zero byte, lo of the letter.
  const wide = (hi, lo) => { const out = Buffer.alloc(buf.length >> 1); for (let i = 0; i + Math.max(hi, lo) < buf.length; i += 2) if (buf[i + hi] === 0) out[i >> 1] = buf[i + lo]; return pull(out.toString('latin1')); };
  return { text: [pull(latin), wide(0, 1), wide(1, 0), wide(1, 2), wide(2, 1)].join('\n'), binary: true };
}

export function scanBuffer(name, buf, { words, allow }) {
  const out = [], add = (rule, detail) => out.push({ file: name, rule, detail });
  const { text, binary } = views(buf);
  const where = (i) => (binary ? 'binary data' : `line ${text.slice(0, i).split('\n').length}`);
  const allowed = (w) => allow.some(([f, x]) => f === name && x === w);
  words.forEach((w, n) => {
    if (allowed(w)) return;
    const hit = finder(w);
    if (hit(name)) add('word', `#${n + 1} in the file name`);
    let body = text;
    if (binary && w.length < 5) body = text.split('\n').filter((r) => r.length >= 14 && (r.match(/[a-z ]/gi)?.length ?? 0) / r.length > 0.8).join('\n');
    const m = hit(body); if (m) add('word', `#${n + 1}, ${where(m.index)}`);
  });
  if (!EMAIL_OK.test(name)) for (const m of text.matchAll(EMAIL)) {
    if (/\.(png|jpe?g|webp|svg|gif|m?js|css)$/i.test(m[0])) continue;
    if (/@example\.(com|org|net)$/i.test(m[0])) continue;
    if (binary && !/\.(com|org|net|io|co|in|dev|uk|de)$/i.test(m[0])) continue;
    add('email', where(m.index)); break;
  }
  const h = [...text.matchAll(HOME)].find((m) => !/^\/(?:tmp|home)\/$/.test(m[0])); if (h) add('local path', where(h.index));
  for (const [label, re] of SECRETS) { const m = [...text.matchAll(re)][0]; if (m) add('secret', `${label}, ${where(m.index)}`); }
  if (buf.length > LIMIT) add('size', `${(buf.length / 1e6).toFixed(1)} MB, limit ${LIMIT / 1e6}`);
  const head = buf.subarray(0, 12).toString('latin1');
  const sample = SAMPLES.has(name);
  if (!sample && (SOURCE_EXT.test(name) || head.startsWith('RIFX') || head.startsWith('PK\x03\x04') || head.startsWith('8BPS'))) add('source file', 'project, archive or office file');
  if (REFERENCE.test(name)) add('source file', 'looks like a reference video');
  if (!sample && head.startsWith('\x1f\x8b')) add('source file', 'compressed project');
  return out;
}

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
function* walk(dir, base = dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['.git', 'node_modules'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p, base); else yield path.relative(base, p).split(path.sep).join('/');
  }
}
const git = (root, ...a) => spawnSync('git', ['-C', root, ...a], { maxBuffer: 1 << 30 });
const isRepo = (root) => { const r = git(root, 'rev-parse', '--show-toplevel'); return r.status === 0 && fs.realpathSync(r.stdout.toString().trim()) === fs.realpathSync(root); };

function frames(file) {
  const p = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]); const seconds = parseFloat(p.stdout);
  if (!(seconds > 0)) return null;
  const at = [0.25, 0.5, 0.75].map((k) => spawnSync('ffmpeg', ['-v', 'error', '-ss', String(seconds * k), '-i', file, '-frames:v', '1', '-vf', 'scale=48:27', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']).stdout);
  return { seconds, at };
}
const near = (a, b) => a.length === b.length && a.length > 0 && a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length < 6;

// The files git would publish: tracked or not ignored. A folder that is not a repo yet is listed by its .gitignore.
function listed(root, repo) {
  const args = ['ls-files', '-co', '--exclude-standard', '-z'], split = (r) => { if (r.status) throw new Error(String(r.stderr)); return [...new Set(r.stdout.toString().split('\0').filter(Boolean))]; };
  if (repo) return split(git(root, ...args)); if (!fs.existsSync(path.join(root, '.gitignore'))) return [...walk(root)];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'restage-list-'));
  try { git(dir, 'init', '-q'); return split(spawnSync('git', [`--git-dir=${path.join(dir, '.git')}`, `--work-tree=${root}`, ...args], { cwd: root, maxBuffer: 1 << 30 })); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

export function scan(root, { words, allow, originals, history = false }) {
  const repo = isRepo(root), found = [];
  const names = listed(root, repo);
  if (repo && git(root, 'ls-files', '--error-unmatch', LIST).status === 0) found.push({ file: LIST, rule: 'word list', detail: 'the word list is tracked by git' });
  const known = new Map(), clips = [];
  if (originals) for (const n of walk(originals)) { const f = path.join(originals, n), b = fs.readFileSync(f); if (b.length > 512) known.set(sha(b), n); if (VIDEO.test(n)) clips.push([n, frames(f)]); }
  let count = 0;
  for (const name of names) {
    if (path.basename(name) === LIST || path.basename(name) === '.DS_Store' && !repo) continue;
    const file = path.join(root, name); let st; try { st = fs.lstatSync(file); } catch { continue; }
    if (st.isSymbolicLink()) { found.push({ file: name, rule: 'local path', detail: 'symbolic link' }); continue; }
    const buf = fs.readFileSync(file); count++;
    found.push(...scanBuffer(name, buf, { words, allow }));
    if (known.has(sha(buf))) found.push({ file: name, rule: 'source file', detail: 'copy of an original asset' });
    else if (clips.length && VIDEO.test(name)) { const f = frames(file); if (f && clips.some(([, c]) => c && f.at.filter((x, i) => near(x, c.at[i])).length >= 2)) found.push({ file: name, rule: 'source file', detail: 're-encoded original video' }); }
  }
  if (history && repo) {
    const log = git(root, 'log', '--all', '--format=%H%x00%an <%ae> %cn <%ce>%x00%B%x01').stdout.toString();
    for (const c of log.split('\x01')) {
      const [h, who, body] = c.trim().split('\0'); if (!h) continue; const at = `commit ${h.slice(0, 8)}`;
      for (const m of who.matchAll(EMAIL)) if (!/noreply\.github\.com$/.test(m[0])) { found.push({ file: at, rule: 'email', detail: 'commit author' }); break; }
      found.push(...scanBuffer(at, Buffer.from(body), { words, allow }));
    }
    for (const line of git(root, 'rev-list', '--objects', '--all').stdout.toString().split('\n')) {
      const [h, ...rest] = line.split(' '), name = rest.join(' '); if (!name || git(root, 'cat-file', '-t', h).stdout.toString().trim() !== 'blob') continue;
      found.push(...scanBuffer(name, git(root, 'cat-file', 'blob', h).stdout, { words, allow }).map((x) => ({ ...x, detail: `${x.detail}, in history` })));
    }
  }
  return { count, repo, found };
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const args = process.argv.slice(2), root = path.resolve(args.find((a) => !a.startsWith('--')) ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
  const file = process.env.RESTAGE_FORBIDDEN_FILE || path.join(root, LIST);
  if (!fs.existsSync(file)) { console.error(`No forbidden-word list. Set RESTAGE_FORBIDDEN_FILE or add ${LIST}.`); process.exit(2); }
  const list = readWords(file);
  if (!list.words.length) { console.error('The forbidden-word list is empty.'); process.exit(2); }
  const originals = process.env.RESTAGE_ORIGINALS;
  const { count, repo, found } = scan(root, { ...list, originals, history: args.includes('--history') });
  for (const f of found) console.log(`${f.file}: ${f.rule} (${f.detail})`);
  console.log(`${count} files, ${list.words.length} words, ${repo ? 'git' : 'folder walk'}${originals ? ', compared with originals' : ''}: ${found.length ? `${found.length} problems` : 'clean'}`);
  process.exit(found.length ? 1 : 0);
}
