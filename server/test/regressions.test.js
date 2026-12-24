import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createApp } from '../app.js';
import { ROOT } from '../config.js';

const T = 'lower-third', AI = { available: async () => false }, wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const open = [];
const folder = (t) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'restage-test-'))); t.after(async () => { for (const app of open.splice(0)) await app.close(); fs.rmSync(d, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }); }); return d; };
const until = async (get, ms = 8000) => { for (const end = Date.now() + ms; ;) { const v = await get(); if (v) return v; if (Date.now() > end) throw new Error('Timed out'); await wait(50); } };

// A stand-in for the browser. It answers setup calls and then goes quiet, or never answers at all. Like the real one, it ends when its pipe closes.
function quietBrowser(dir, mode) {
  const file = path.join(dir, `browser-${mode}.mjs`);
  fs.writeFileSync(file, `#!${process.execPath}
import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(path.join(dir, 'browser.pid'))}, String(process.pid)); setInterval(() => {}, 1000);
let held = ''; fs.createReadStream(null, { fd: 3 }).on('error', () => process.exit()).on('end', () => process.exit()).on('data', (d) => { if (${mode !== 'half'}) return; held += d; const all = held.split('\\0'); held = all.pop();
  for (const m of all.map((x) => JSON.parse(x))) if (!['Runtime.evaluate', 'Target.disposeBrowserContext', 'Browser.close'].includes(m.method)) fs.writeSync(4, JSON.stringify({ id: m.id, result: { browserContextId: 'c', targetId: 't', sessionId: 's' } }) + '\\0'); });
`, { mode: 0o755 });
  return file;
}
async function start(t, data, options = {}) {
  const app = await createApp({ port: 0, data, apiKey: '', hosts: [], webhookHosts: [], ai: AI, ...options });
  open.push(app);
  return { app, ...client(`http://127.0.0.1:${await app.listen()}`) };
}
const client = (base) => ({ base, call: async (method, url, body, type = 'application/json') => { const r = await fetch(base + url, { method, body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body), headers: body === undefined ? {} : { 'content-type': type } }); return { status: r.status, json: await r.json() }; } });
const freePort = async () => { const s = net.createServer().listen(0, '127.0.0.1'); await once(s, 'listening'); const { port } = s.address(); s.close(); await once(s, 'close'); return port; };
async function launch(t, data, env = {}) {
  const port = env.PORT ?? await freePort(), child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], { env: { ...process.env, RESTAGE_AI: 'off', RESTAGE_API_KEY: '', RESTAGE_DATA: data, ...env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => child.kill('SIGKILL'));
  let out = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  const code = await Promise.race([once(child, 'exit').then(([c]) => c), until(() => out.includes('is running'), 10000).then(() => null)]);
  return { child, port, code, out, ...client(`http://127.0.0.1:${port}`) };
}
const listener = async (t) => { const got = [], s = http.createServer((q, r) => { let b = ''; q.on('data', (d) => { b += d; }).on('end', () => { got.push(JSON.parse(b)); r.end(); }); }).listen(0, '127.0.0.1'); await once(s, 'listening'); t.after(() => { s.close(); s.closeAllConnections(); }); return { got, host: `127.0.0.1:${s.address().port}` }; };
const onDisk = (data, id) => JSON.parse(fs.readFileSync(path.join(data, 'renders', `${id}.json`), 'utf8'));

test('hostile files are judged quickly', () => {
  const code = `const { sniff, svgProblem } = await import(process.argv[1]); const say = (n, f) => { const t = performance.now(); const r = f(); const ms = performance.now() - t; if (ms > 1500) { console.log(n, ms); process.exit(1); } return r; };
    for (const s of ['<!---->'.repeat(40) + '<!DOCTYPE svg><svg/>', '<!--'.repeat(5e5), '<!---->'.repeat(3e5) + '<x', '<!-- -->\\n'.repeat(3e5) + '<svg/>', '<!DOCTYPE svg ' + '"" '.repeat(5e5), ' '.repeat(2e6) + '<svg/>', '<?xml ' + '?'.repeat(2e6)]) say('sniff ' + s.slice(0, 20), () => sniff(Buffer.from(s)));
    for (const s of ['<', '< ', '<a-', ' on', ' ona ', 'href=', 'href="', "src='", 'url(', 'url( ', '&#x1', '&#1', '<!DOCTYPE svg PUBLIC "', '<!ENTITY', '<?xml ', '@', '\\n', 'href = ']) say('problem ' + s, () => svgProblem('<svg ' + s.repeat(2e6 / s.length)));
    console.log('done');`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code, new URL('../assets.js', import.meta.url).href], { timeout: 20000, encoding: 'utf8' });
  assert.equal(r.stdout.trim(), 'done');
});

test('a plain document type is accepted, others are refused for the right reason', async (t) => {
  const { call } = await start(t, folder(t)), up = (s) => call('POST', '/api/assets', s, 'image/svg+xml');
  const id = '-//W3C//DTD SVG 1.1//EN', dtd = 'http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd', svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect width="9" height="9"/></svg>';
  for (const head of [`<?xml version="1.0" encoding="utf-8"?>\n<!-- Generator: Drawing tool -->\n<!DOCTYPE svg PUBLIC "${id}" "${dtd}">\n`, `<!DOCTYPE svg PUBLIC '${id}'\n  "${dtd}" >\n<!-- a > b -->`, `<!DOCTYPE svg SYSTEM "${dtd}">`, '<!DOCTYPE svg>', '\ufeff<!-- x -->']) assert.equal((await up(head + svg)).status, 201, head);
  for (const [s, why] of [[`<!DOCTYPE svg [<!ENTITY a "b">]>${svg}`, /an entity declaration/], [`<!DOCTYPE svg PUBLIC "${id}" "${dtd}" [\n<!ENTITY ns "x">\n]>${svg}`, /an entity declaration/], [`<!DOCTYPE svg [<!ELEMENT a ANY>]>${svg}`, /its own declarations/], [`<!DOCTYPE html>${svg}`, /an unusual document type/], [`<!DOCTYPE svg>${svg}<!DOCTYPE svg>`, /a misplaced document type/], [`<!DOCTYPE svg><svg><script/></svg>`, /<script>/], [`<?xml-stylesheet href="x"?>${svg}`, /a processing instruction/]]) {
    const r = await up(s); assert.equal(r.status, 422, s); assert.match(r.json.error.message, why);
  }
});

test('a second copy leaves live renders alone', { timeout: 40000 }, async (t) => {
  const data = folder(t), CHROME_PATH = quietBrowser(data, 'silent'), first = await launch(t, data, { CHROME_PATH });
  const { id, url } = (await first.call('POST', '/api/renders', { templateId: T })).json;
  await until(() => onDisk(data, id).status === 'running');
  const same = await launch(t, data, { CHROME_PATH, PORT: first.port });
  assert.equal(same.code, 1); assert.match(same.out, /in use/); assert.equal(onDisk(data, id).status, 'running');
  const other = await launch(t, data, { CHROME_PATH });
  assert.equal(other.code, 1); assert.match(other.out, new RegExp(`port ${first.port} is using this data folder`)); assert.equal(onDisk(data, id).status, 'running');
  assert.equal((await first.call('GET', url)).json.status, 'running');
});

test('a server that was killed does not block the next one', { timeout: 40000 }, async (t) => {
  const data = folder(t), lock = path.join(data, 'server.lock'), dead = await launch(t, data);
  const made = (await dead.call('POST', '/api/versions', { templateId: T })).json;
  dead.child.kill('SIGKILL'); await once(dead.child, 'exit');
  const { app, call } = await start(t, data); assert.equal((await call('GET', `/api/versions/${made.id}`)).status, 200);
  await app.close(); assert.equal(fs.existsSync(lock), false);
  const stranger = http.createServer((q, r) => r.end('hi')).listen(0, '127.0.0.1'); await once(stranger, 'listening'); t.after(() => { stranger.close(); stranger.closeAllConnections(); });
  // The process number of a dead server can belong to another program by now.
  for (const left of ['', '{', 'null', JSON.stringify({ pid: process.pid, port: await freePort(), token: 'x' }), JSON.stringify({ pid: process.pid, port: stranger.address().port, token: 'x' })]) {
    fs.writeFileSync(lock, left); const next = await start(t, data); assert.notEqual(fs.readFileSync(lock, 'utf8'), left); await next.app.close(); assert.equal(fs.existsSync(lock), false, left);
  }
});

test('of several servers started at once, one gets the folder', { timeout: 40000 }, async (t) => {
  const data = folder(t); fs.writeFileSync(path.join(data, 'server.lock'), JSON.stringify({ pid: 2 ** 30, port: 1, token: 'old' }));
  const all = await Promise.allSettled(Array.from({ length: 6 }, () => start(t, data)));
  assert.equal(all.filter((r) => r.status === 'fulfilled').length, 1); for (const r of all) if (r.status === 'rejected') assert.equal(r.reason.code, 'DATA_IN_USE');
});

for (const [mode, why] of [['half', 'stops answering during a render'], ['silent', 'never answers']]) test(`cancel and the time limit work when the browser ${why}`, { timeout: 40000 }, async (t) => {
  const data = folder(t), { app, call } = await start(t, data, { chrome: quietBrowser(data, mode), concurrency: 1 });
  const go = async () => { const r = (await call('POST', '/api/renders', { templateId: T })).json; await until(async () => (await call('GET', r.url)).json.status === 'running'); await until(() => fs.existsSync(path.join(data, 'browser.pid'))); await wait(300); return r; };
  const ends = async (r, status) => { const t0 = Date.now(); const done = await until(async () => { const x = (await call('GET', r.url)).json; return x.finishedAt && x; }, 6000); assert.equal(done.status, status); assert.ok(Date.now() - t0 < 5000); return done; };
  const a = await go(), pid = Number(fs.readFileSync(path.join(data, 'browser.pid')));
  await call('POST', `${a.url}/cancel`); await ends(a, 'cancelled');
  if (mode === 'half') await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } });
  app.config.renderTimeout = 700;
  assert.match((await ends(await go(), 'failed')).error, /time limit/); await until(() => app.renders.active.size === 0);
});

test('one locale takes its own values in a batch', async (t) => {
  const data = folder(t), { call } = await start(t, data, { chrome: quietBrowser(data, 'silent') }), batch = (b) => call('POST', '/api/renders/batch', { templateId: T, formats: ['16x9', '1x1'], ...b });
  const one = (await batch({ locale: 'de-DE', values: { name: 'Ada', role: 'x' }, localeValues: { 'de-DE': { role: 'Leitung' } } })).json;
  assert.deepEqual(one.renders.map((r) => [r.values.name, r.values.role, r.locale]), [['Ada', 'Leitung', 'de-DE'], ['Ada', 'Leitung', 'de-DE']]);
  assert.equal((await batch({ locale: 'de-DE', localeValues: { ar: {} } })).status, 422); assert.equal((await batch({ locale: 'de-DE', localeValues: { 'de-DE': { nope: 1 } } })).status, 422);
  const v = (await call('POST', '/api/versions', { templateId: T, locale: 'fr-FR' })).json;
  assert.equal((await call('POST', '/api/renders/batch', { versionId: v.id, localeValues: { 'fr-FR': { role: 'Cheffe' } } })).json.renders[0].values.role, 'Cheffe');
});

test('renders ended by a restart still call back', { timeout: 40000 }, async (t) => {
  const { got, host } = await listener(t), send = (s) => s.call('POST', '/api/renders/batch', { templateId: T, formats: ['16x9', '1x1', '9x16'], webhookUrl: `http://${host}/x` }).then((r) => r.json.renders.map((x) => x.id));
  const data = folder(t), chrome = quietBrowser(data, 'silent'), killed = await launch(t, data, { CHROME_PATH: chrome, RESTAGE_WEBHOOK_HOSTS: host }), ids = await send(killed);
  killed.child.kill('SIGKILL'); await once(killed.child, 'exit');
  const second = await start(t, data, { chrome, webhookHosts: [host] }); await until(() => got.length === 3);
  assert.deepEqual(got.map((g) => g.render.id).sort(), ids.sort()); assert.ok(got.every((g) => g.event === 'render.failed' && /server stopped/.test(g.render.error)));
  await until(async () => (await second.call('GET', '/api/renders')).json.renders.every((r) => r.webhook.delivered));
  got.length = 0; const more = await send(second); await second.app.close(); await wait(200); assert.equal(got.length, 0);
  const third = await start(t, data, { chrome, webhookHosts: [host] }); await until(() => got.length === 3); await wait(200);
  assert.deepEqual(got.map((g) => g.render.id).sort(), more.sort()); await third.app.close();
});

test('wording that is the same in both languages can be confirmed', async (t) => {
  const { call } = await start(t, folder(t));
  const v = (await call('POST', '/api/versions', { templateId: T, values: { name: 'Ada Quist' } })).json, de = (await call('POST', '/api/versions', { masterId: v.id, locale: 'de-DE' })).json;
  assert.deepEqual(de.untranslated, ['name']);
  assert.deepEqual((await call('PATCH', `/api/versions/${de.id}`, { name: 'Other' })).json.untranslated, ['name']);
  const done = (await call('PATCH', `/api/versions/${de.id}`, { values: { name: 'Ada Quist' } })).json;
  assert.deepEqual(done.untranslated, []); assert.equal(done.revision, 3); assert.deepEqual(done.history.at(-1).changes, [{ field: 'language.name', from: 'en-US', to: 'de-DE' }]);
  assert.deepEqual((await call('GET', `/api/versions/${de.id}`)).json.untranslated, []);
  assert.equal((await call('PATCH', `/api/versions/${de.id}`, { values: { name: 'Ada Quist' } })).json.revision, 3);
  assert.deepEqual((await call('POST', '/api/versions', { masterId: v.id, locale: 'fr-FR', values: { name: 'Ada Quist' } })).json.untranslated, []);
});

test('a client that closes after its request still gets the answer', async (t) => {
  const { base } = await start(t, folder(t)), { port } = new URL(base);
  const send = (type, size, url) => new Promise((ok) => {
    const s = net.connect(port, '127.0.0.1'); let answer = '', error = null; s.setEncoding('utf8').on('data', (d) => { answer += d; }).on('error', (e) => { error = e.code; }).on('close', () => ok({ answer, error }));
    s.write(`POST ${url} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\nContent-Type: ${type}\r\nContent-Length: ${size}\r\n\r\n`);
    const part = Buffer.alloc(65536, 32); let left = size;
    const more = () => { while (left > 0) { const n = Math.min(left, part.length); left -= n; if (!s.write(part.subarray(0, n))) { s.once('drain', more); return; } } }; more();
  });
  for (const args of [['application/json', 1.2e6, '/api/versions'], ['image/png', 40e6, '/api/assets'], ['text/plain', 3e6, '/api/versions'], ['application/json', 3e6, '/api/nope']]) for (let i = 0; i < 3; i++) {
    const { answer, error } = await send(...args); assert.equal(error, null, String(args)); assert.match(answer, /^HTTP\/1\.1 4\d\d /); assert.ok(JSON.parse(answer.split('\r\n\r\n')[1]).error.code);
  }
});

test('damaged records are skipped', async (t) => {
  const data = folder(t), put = (dir, id, text) => { fs.mkdirSync(path.join(data, dir), { recursive: true }); fs.writeFileSync(path.join(data, dir, `${id}.json`), text); };
  const at = '2026-01-01T00:00:00.000Z', log = t.mock.method(console, 'error', () => {});
  ['null', '[]', '5', '{', '{}', '', JSON.stringify({ id: 'ver_0000000000000009', createdAt: at }), JSON.stringify({ id: 'ver_0000000000000007', createdAt: at, templateId: T, locale: 'en-US', values: {} })].forEach((x, i) => { put('versions', `ver_000000000000000${i}`, x); put('renders', `rnd_000000000000000${i}`, x); put('assets', `ast_000000000000000${i}`, x); });
  const { call } = await start(t, data);
  for (const what of ['versions', 'renders', 'assets']) { const r = await call('GET', `/api/${what}`); assert.equal(r.status, 200, what); assert.deepEqual(r.json[what], []); }
  assert.equal(log.mock.callCount(), 24); assert.match(log.mock.calls[0].arguments[0], /Skipped unreadable record \w+_0{15}0\.json/);
});
