import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../app.js';
import { Catalog, LOCALES } from '../catalog.js';
import { ROOT } from '../config.js';
import { deliver, isPublic } from '../webhook.js';

const T = 'lower-third';
async function start(t, options = {}) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'restage-test-'));
  const app = await createApp({ port: 0, data, apiKey: '', hosts: [], webhookHosts: [], ai: { available: async () => false }, ...options });
  const base = `http://127.0.0.1:${await app.listen()}`;
  t.after(async () => { await app.close(); fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
  const call = async (method, url, body, headers = {}) => {
    const r = await fetch(base + url, { method, body: body === undefined ? undefined : Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body), headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers } });
    const text = await r.text(); let json; try { json = JSON.parse(text); } catch {}
    return { status: r.status, json, text, headers: r.headers };
  };
  // Sends the path and headers exactly as given.
  const raw = (url, headers = {}, method = 'GET') => new Promise((ok, no) => {
    const u = new URL(base), q = http.request({ host: u.hostname, port: u.port, path: url, method, headers: { host: u.host, ...headers } }, (r) => { let b = ''; r.on('data', (d) => { b += d; }).on('end', () => ok({ status: r.statusCode, headers: r.headers, text: b })); });
    q.on('error', no).end();
  });
  return { app, base, call, raw, data, options };
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const until = async (call, url, done, ms = 60000) => { for (const end = Date.now() + ms; Date.now() < end;) { const r = (await call('GET', url)).json; if (done(r)) return r; await new Promise((ok) => setTimeout(ok, 100)); } throw new Error(`Timed out: ${JSON.stringify((await call('GET', url)).json)}`); };

test('locale list matches the engine', () => {
  const block = /LOCALES = \{([\s\S]*?)\n\}/.exec(fs.readFileSync(path.join(ROOT, 'engine/core.js'), 'utf8'))[1];
  assert.deepEqual([...block.matchAll(/^\s*'([\w-]+)': \{ name: '([^']+)'/gm)].map((m) => [m[1], m[2]]), Object.entries(LOCALES));
});

test('static files stay inside the public folders', async (t) => {
  const { raw, data } = await start(t);
  assert.equal((await raw('/')).status, 200);
  assert.equal((await raw('/web')).headers.location, './web/');
  assert.equal((await raw(`/templates/${T}/template.html`)).status, 200);
  for (const p of ['/server/app.js', '/package.json', '/data/', '/.gitignore', '/web/../package.json', '/web/%2e%2e/package.json', '/web/..%2fpackage.json', '/web/%2e%2e%2f%2e%2e%2fetc/passwd', '/web/..%5cpackage.json', '//etc/passwd', '/tests/hygiene.mjs', '/web/%00', `/${path.basename(data)}/`, '/web/.x']) assert.equal((await raw(p)).status, 404, p);
  assert.equal((await raw('/web/%zz')).status, 400);
  assert.equal((await raw('/web/', {}, 'POST')).status, 405);
  const part = await raw('/library/audio/calm.m4a', { range: 'bytes=4-7' });
  assert.deepEqual([part.status, part.text, part.headers['content-range'].split('/')[0]], [206, 'ftyp', 'bytes 4-7']);
  assert.equal((await raw('/library/audio/calm.m4a', { range: 'bytes=999999999-' })).status, 416);
  const { etag } = (await raw('/engine/core.js')).headers;
  assert.equal((await raw('/engine/core.js', { 'if-none-match': etag })).status, 304);
});

test('original videos are listed and served only when they are there', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'restage-originals-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const none = await start(t, { originals: path.join(dir, 'missing') });
  assert.deepEqual((await none.call('GET', '/api/health')).json.originals, []); assert.equal((await none.raw(`/originals/${T}.mp4`)).status, 404);

  fs.writeFileSync(path.join(dir, `${T}.mp4`), '0123456789');
  for (const f of ['other.mp4', 'stub.mp4', 'notes.txt']) fs.writeFileSync(path.join(dir, f), 'private');
  fs.mkdirSync(path.join(dir, 'product-promo.mp4')); fs.symlinkSync(path.join(ROOT, 'package.json'), path.join(dir, 'corporate-slideshow.mp4'));
  // A video element cannot send the key, so a listed video has to load without it.
  const { raw, base, call } = await start(t, { originals: dir, apiKey: 'k' }), url = `/originals/${T}.mp4`;
  assert.deepEqual((await call('GET', '/api/health')).json.originals, [T]);
  const all = await raw(url); assert.deepEqual([all.status, all.text, all.headers['content-type'], all.headers['accept-ranges'], all.headers['cross-origin-resource-policy']], [200, '0123456789', 'video/mp4', 'bytes', 'same-origin']);
  for (const [range, text, sent] of [['bytes=0-', '0123456789', 'bytes 0-9/10'], ['bytes=2-5', '2345', 'bytes 2-5/10'], ['bytes=-3', '789', 'bytes 7-9/10'], ['bytes=8-99', '89', 'bytes 8-9/10']]) { const r = await raw(url, { range }); assert.deepEqual([r.status, r.text, r.headers['content-range'], r.headers['content-length']], [206, text, sent, String(text.length)], range); }
  assert.equal((await raw(url, { range: 'bytes=10-' })).status, 416);
  const head = await raw(url, {}, 'HEAD'); assert.deepEqual([head.status, head.text, head.headers['content-length']], [200, '', '10']);
  assert.equal((await raw(url, {}, 'POST')).status, 405); assert.equal((await raw(url, { host: 'evil.example' })).status, 403);
  for (const p of ['/originals', '/originals/', '/originals/other.mp4', '/originals/stub.mp4', '/originals/notes.txt', '/originals/product-promo.mp4', '/originals/corporate-slideshow.mp4', `/originals/../originals/${T}.mp4x`, '/originals/..%2fpackage.json', '/originals/../package.json']) assert.equal((await raw(p)).status, 404, p);
  // The app only asks for health on pages that carry this mark.
  assert.equal((await fetch(`${base}/web/`, { method: 'HEAD' })).headers.get('x-restage-api'), '1');
});

test('other websites cannot use the API', async (t) => {
  const { raw, base } = await start(t), port = new URL(base).port;
  assert.equal((await raw('/api/health')).status, 200);
  assert.equal((await raw('/api/health', { origin: base, 'sec-fetch-site': 'same-origin' })).status, 200);
  assert.equal((await raw('/api/health', { host: `localhost:${port}`, origin: `http://localhost:${port}` })).status, 200);
  for (const h of [{ host: 'evil.example' }, { host: `evil.example:${port}` }, { origin: 'https://evil.example' }, { origin: 'null' }, { origin: 'http://localhost:1' }, { origin: `http://localhost:${port}` }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }]) assert.equal((await raw('/api/health', h)).status, 403, JSON.stringify(h));
  assert.equal((await raw('/web/', { host: 'evil.example' })).status, 403);
});

test('an API key is required when set', async (t) => {
  const { raw } = await start(t, { apiKey: 'k1' });
  assert.equal((await raw('/api/health')).status, 200);
  assert.equal((await raw('/api/templates')).status, 401);
  assert.equal((await raw('/api/templates', { 'x-api-key': 'k2' })).status, 401);
  assert.equal((await raw('/api/templates', { 'x-restage-internal': '' })).status, 401);
  assert.equal((await raw('/api/templates', { 'x-api-key': 'k1' })).status, 200);
  assert.equal((await raw('/api/templates', { authorization: 'Bearer k1' })).status, 200);
});

test('requests with bad shapes are refused', async (t) => {
  const { call } = await start(t);
  assert.equal((await call('GET', '/api/nope')).status, 404);
  assert.equal((await call('GET', '/api/templates/..%2F..')).status, 404);
  assert.equal((await call('GET', '/api/templates/__proto__')).status, 404);
  const wrong = await call('DELETE', '/api/versions'); assert.equal(wrong.status, 405); assert.match(wrong.headers.get('allow'), /GET, POST/);
  assert.equal((await call('POST', '/api/versions', '{', {})).status, 400);
  assert.equal((await call('POST', '/api/versions', '[]')).status, 400);
  assert.equal((await call('POST', '/api/versions', '{}', { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await call('POST', '/api/versions', { templateId: T, name: 'x'.repeat(1.1e6) })).status, 413);
  assert.equal((await call('POST', '/api/versions', { templateId: T, colour: 1 })).status, 422);
  assert.equal((await call('POST', '/api/interpret', { prompt: 'x', templateId: T })).status, 503);
  assert.equal((await call('POST', '/api/interpret', { prompt: '', templateId: T })).status, 422);
});

test('slot values are checked', async (t) => {
  const { call } = await start(t), send = (values) => call('POST', '/api/versions', { templateId: T, values });
  const locked = await send({ 'role.offset': 10 });
  assert.equal(locked.status, 422); assert.match(locked.json.error.message, /is locked: /); assert.equal(locked.json.error.details[0].slot, 'role.offset');
  for (const values of [{ nope: 'x' }, { name: 5 }, { name: '' }, { name: '  ' }, { name: null, nope: 1 }, { name: 'x'.repeat(2001) }, { name: 'a\u0000b' }, { box1: 'red' }, { box1: '#12' }, { hold: '5' }, { hold: 99 }, { hold: null, skew: 0.5 }, { skew: 2 }, { skew: true }, [], 'x',
    { background: 'https://example.com/a.png' }, { background: 'data:image/png;base64,AAAA' }, { background: '/etc/passwd' }, { background: '../../package.json' }, { background: '../../../secret.png' }, { background: 'library/../server/x.png' }, { background: 'library/products/%2e%2e/x.png' }, { background: 'library/products/none.png' }, { background: 'library/audio/calm.m4a' }, { music: 'library/products/watch.png' }, { background: 'asset:ast_0000000000000000' }, { background: 'asset:../x' }]) assert.equal((await send(values)).status, 422, JSON.stringify(values).slice(0, 80));
  assert.equal((await call('POST', '/api/versions', `{"templateId":"${T}","values":{"__proto__":"x"}}`)).status, 422);
  const many = await send({ nope: 1, name: 5, box1: 'red' }); assert.equal(many.json.error.details.length, 3);
  const good = await send({ name: 'Åsa\r\nBerg', hold: 2.5, skew: 1, background: 'library/scenes/lab.jpg', music: 'library/audio/calm.m4a' });
  assert.equal(good.status, 201); assert.equal(good.json.values.name, 'Åsa\nBerg'); assert.equal(good.json.values.background, '../../library/scenes/lab.jpg');
  for (const body of [{ brand: 'zzz' }, { brand: 'constructor' }, { locale: 'xx' }, { locale: 'toString' }, { format: '4x3' }]) assert.equal((await call('POST', '/api/versions', { templateId: T, ...body })).status, 422, JSON.stringify(body));
});

test('versions keep their parent and a history', async (t) => {
  const { call, data, app } = await start(t);
  const master = (await call('POST', '/api/versions', { templateId: T, name: 'Master', brand: 'velquist', values: { name: 'Ada Quist', box1: '#111111' } })).json;
  assert.deepEqual([master.revision, master.masterId, master.locale, master.format, master.history.length], [1, null, 'en-US', '16x9', 1]);
  const child = (await call('POST', '/api/versions', { masterId: master.id, brand: 'ortavo', locale: 'de-DE' })).json;
  assert.equal(child.masterId, master.id); assert.equal(child.templateId, T);
  assert.equal(child.values.name, 'Ada Quist'); assert.equal(child.values.box1, undefined); assert.equal(child.resolved.box1, '#0e2a47');
  assert.match(child.resolved.role, /Nachhaltigkeit/); assert.deepEqual(child.untranslated, ['name']);
  const edited = (await call('PATCH', `/api/versions/${master.id}`, { values: { name: 'Ada K', box1: null }, format: '9x16', revision: 1 })).json;
  assert.equal(edited.revision, 2); assert.equal(edited.values.box1, undefined);
  assert.deepEqual(edited.history[1].changes, [{ field: 'format', from: '16x9', to: '9x16' }, { field: 'values.name', from: 'Ada Quist', to: 'Ada K' }, { field: 'values.box1', from: '#111111', to: null }]);
  assert.equal((await call('PATCH', `/api/versions/${master.id}`, { name: 'x', revision: 1 })).status, 409);
  assert.equal((await call('PATCH', `/api/versions/${master.id}`, { values: { name: 'Ada K' } })).json.revision, 2);
  assert.equal((await call('PATCH', `/api/versions/${master.id}`, { values: { 'role.offset': 1 } })).status, 422);
  assert.equal((await call('PATCH', `/api/versions/${master.id}`, { templateId: T })).status, 422);
  assert.equal((await call('PATCH', '/api/versions/ver_0000000000000000', {})).status, 404);
  assert.equal((await call('GET', `/api/versions?masterId=${master.id}`)).json.versions.length, 1);
  await app.close();
  const again = await createApp({ port: 0, data, ai: { available: async () => false } }); await again.listen();
  t.after(() => again.close());
  assert.deepEqual((await (await fetch(`http://127.0.0.1:${again.server.address().port}/api/versions/${master.id}`)).json()).history, edited.history);
});

test('translations follow the brand', () => {
  const slot = (id, value, more) => ({ id, type: 'text', label: id, default: value, ...more });
  const slots = [slot('a', 'Watch'), slot('b', 'Buy now'), slot('c', 'Terms'), slot('d', 'Hello'), slot('e', '49'), slot('f', 'Fixed', { locked: true }), { id: 'ink', type: 'color', label: 'Ink', default: '#000' }];
  const t = {
    manifest: { slots, formats: ['16x9'] }, slots: new Map(slots.map((s) => [s.id, s])), brands: { one: { a: 'Speaker', b: 'Buy now', c: 'One terms', ink: '#111' }, two: { a: 'Inhaler' } },
    translations: { 'de-DE': { a: 'Uhr', b: 'Jetzt kaufen', c: 'Bedingungen' } }, brandTranslations: { one: { 'de-DE': { a: 'Lautsprecher', ink: '#fff' } } },
  };
  const c = new Catalog(ROOT, null), run = (base, change, shared) => c.resolve(t, c.derive(t, base, change, shared));
  c.brands = () => ['three'];
  assert.deepEqual(run({}, { locale: 'de-DE' }), { values: { a: 'Uhr', b: 'Jetzt kaufen', c: 'Bedingungen', d: 'Hello', e: '49', f: 'Fixed', ink: '#000' }, untranslated: ['d', 'f'] });
  assert.deepEqual(run({}, { locale: 'de-DE', brand: 'one' }), { values: { a: 'Lautsprecher', b: 'Jetzt kaufen', c: 'One terms', d: 'Hello', e: '49', f: 'Fixed', ink: '#111' }, untranslated: ['c', 'd', 'f'] });
  const two = run({}, { locale: 'de-DE', brand: 'two' }); assert.equal(two.values.a, 'Inhaler'); assert.ok(two.untranslated.includes('a'));
  assert.equal(run({}, { locale: 'de-DE', brand: 'three' }).values.a, 'Uhr');
  assert.deepEqual(run({}, { locale: 'en-GB', brand: 'one' }).untranslated, []);
  const mine = run({}, { locale: 'de-DE', brand: 'one', values: { a: 'Box' } }); assert.equal(mine.values.a, 'Box'); assert.ok(!mine.untranslated.includes('a'));
  assert.ok(run({}, { locale: 'de-DE' }, { a: 'Box' }).untranslated.includes('a'));
  const english = c.derive(t, {}, { values: { d: 'Hi' } }), german = c.derive(t, english, { locale: 'de-DE' });
  assert.ok(c.resolve(t, german).untranslated.includes('d')); assert.ok(!run(german, { locale: 'en-US' }).untranslated.includes('d'));
  assert.ok(!run(german, { values: { d: 'Hallo' } }).untranslated.includes('d'));
});

test('uploads are checked and served safely', async (t) => {
  const { call } = await start(t), up = (body, type, name = 'a') => call('POST', `/api/assets?name=${name}`, Buffer.from(body), { 'content-type': type });
  const ok = await up(PNG, 'image/png', '..%2Fx.png'); assert.equal(ok.status, 201); assert.equal(ok.json.width, 1); assert.equal(ok.json.name, '..x.png');
  const file = await call('GET', ok.json.url);
  assert.equal(file.headers.get('content-type'), 'image/png'); assert.match(file.headers.get('content-security-policy'), /sandbox/); assert.equal(file.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await call('POST', '/api/versions', { templateId: T, values: { background: ok.json.ref } })).status, 201);
  assert.equal((await call('POST', '/api/versions', { templateId: T, values: { music: ok.json.ref } })).status, 422);
  for (const [b, type, status] of [[PNG, 'image/jpeg', 415], [PNG, 'text/html', 415], [PNG, 'constructor', 415], [PNG, '__proto__', 415], ['<html><script>1</script>', 'image/svg+xml', 415], ['hello', 'audio/mpeg', 415], ['', 'image/png', 400]]) assert.equal((await up(b, type)).status, status, type);
  const bomb = Buffer.from(PNG); bomb.writeUInt32BE(60000, 16); bomb.writeUInt32BE(60000, 20); assert.equal((await up(bomb, 'image/png')).status, 422);
  assert.equal((await up(Buffer.alloc(26e6), 'image/png')).status, 413);
  const svg = (inner, attrs = '') => up(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9" ${attrs}>${inner}</svg>`, 'image/svg+xml');
  assert.equal((await svg('<defs><linearGradient id="g"/></defs><rect width="9" height="9" fill="url(#g)"/><use href="#g"/>')).status, 201);
  for (const s of ['<script>alert(1)</script>', '<svg:script/>', '<foreignObject/>', '<rect onload="x()"/>', '<rect\nonclick = "x()"/>', '<image href="https://x.example/a.png"/>', '<image xlink:href="file:///etc/passwd"/>', '<a href="java&#115;cript:alert(1)"/>', '<style>@import "x"</style>', '<rect fill="url( \'http://x.example/\' )"/>', '<animate attributeName="href"/>', '<image href="data:image/svg+xml;base64,AA"/>']) assert.equal((await svg(s)).status, 422, s);
  assert.equal((await svg('', 'onload="x()"')).status, 422);
  assert.equal((await up('<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "b">]><svg/>', 'image/svg+xml')).status, 422);
});

test('webhook addresses must be public', async (t) => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.1.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', 'nope']) assert.equal(isPublic(ip), false, ip);
  for (const ip of ['93.184.216.34', '2606:2800:220:1::1']) assert.equal(isPublic(ip), true, ip);
  const { call } = await start(t, { chrome: process.execPath });
  for (const url of ['http://127.0.0.1/', 'http://localhost:9/', 'http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'http://[::ffff:10.0.0.1]/', 'http://169.254.169.254/latest', 'http://printer.local/', 'http://intranet/', 'http://localhost./', 'ftp://example.com/', 'file:///etc/passwd', 'https://a:b' + '@example.com/', 'nope', 5, 'http://127.0.0.1:4173/api/renders']) assert.equal((await call('POST', '/api/renders', { templateId: T, webhookUrl: url })).status, 422, String(url));
});

test('a webhook name that resolves to a private address is not called', async (t) => {
  let calls = 0; const hook = http.createServer((q, r) => { calls++; r.end(); }).listen(0, '127.0.0.1');
  await new Promise((ok) => hook.on('listening', ok)); t.after(() => hook.close());
  const host = `localhost:${hook.address().port}`, send = (allowed) => deliver(`http://${host}/`, {}, { allowed, secret: '', delays: [] });
  const blocked = await send([]); assert.equal(blocked.delivered, false); assert.match(blocked.error, /not public/); assert.equal(calls, 0);
  assert.equal((await send([host])).delivered, true); assert.equal(calls, 1);
});

test('render requests are checked', async (t) => {
  const { call, raw } = await start(t, { chrome: process.execPath });
  const v = (await call('POST', '/api/versions', { templateId: T })).json;
  for (const body of [{}, { templateId: T, versionId: v.id }, { templateId: T, values: { 'role.offset': 2 } }, { templateId: T, format: 'x' }, { templateId: T, locales: ['de-DE'] }]) assert.equal((await call('POST', '/api/renders', body)).status, 422, JSON.stringify(body));
  for (const body of [{ templateId: T, locales: [] }, { templateId: T, locales: 'de-DE' }, { templateId: T, locales: ['de-DE'], locale: 'ar' }, { templateId: T, locales: ['de-DE', 'zz'] }, { templateId: T, locales: ['de-DE'], localeValues: { ar: {} } }, { templateId: T, locales: ['de-DE'], localeValues: { 'de-DE': { nope: 1 } } }]) assert.equal((await call('POST', '/api/renders/batch', body)).status, 422, JSON.stringify(body));
  assert.equal((await call('POST', '/api/renders', { versionId: 'ver_1' })).status, 404);
  assert.equal((await call('GET', '/api/renders/rnd_..%2F')).status, 404);
  assert.equal((await call('GET', '/api/renders')).json.renders.length, 0);
  assert.equal((await raw('/api/internal/renders/rnd_0000000000000000', {}, 'PUT')).status, 403);
});

test('a browser that cannot start fails the render', async (t) => {
  const { call } = await start(t, { chrome: process.execPath });
  const r = (await call('POST', '/api/renders', { templateId: T })).json;
  const done = await until(call, r.url, (x) => x.status === 'failed'); assert.match(done.error, /Chrome/);
  assert.equal((await call('GET', `${r.url}/file`)).status, 409);
});

test('renders, cancels, times out and calls back', { timeout: 110000 }, async (t) => {
  const got = [], hook = http.createServer((q, r) => { let b = ''; q.on('data', (d) => { b += d; }).on('end', () => { got.push(JSON.parse(b)); r.statusCode = got.length === 1 ? 500 : 204; r.end(); }); }).listen(0, '127.0.0.1');
  await new Promise((ok) => hook.on('listening', ok)); t.after(() => hook.close());
  const host = `127.0.0.1:${hook.address().port}`, { call, base, app } = await start(t, { apiKey: 'k1', webhookHosts: [host], webhookDelays: [50, 50], concurrency: 1 });
  if (!app.renders.chrome) { t.skip('Chrome is not installed'); return; }
  const api = (m, u, b) => call(m, u, b, { 'x-api-key': 'k1' });
  const up = await call('POST', '/api/assets', PNG, { 'content-type': 'image/png', 'x-api-key': 'k1' });
  const b = (await api('POST', '/api/renders/batch', { templateId: T, locales: ['en-US', 'ar'], formats: ['1x1', '9x16'], values: { background: up.json.ref }, webhookUrl: `http://${host}/x` })).json;
  assert.equal(b.total, 4);
  const last = b.renders.at(-1); assert.ok(last.position >= 1);
  assert.equal((await api('POST', `${last.url}/cancel`)).json.status, 'cancelled');
  assert.equal((await api('POST', `${last.url}/cancel`)).status, 409);
  const third = b.renders[2].url; await until(api, third, (r) => r.status === 'running' && r.progress > 0);
  await api('POST', `${third}/cancel`);
  const end = await until(api, `/api/batches/${b.id}`, (x) => x.done + x.failed + x.cancelled === 4);
  assert.deepEqual([end.done, end.cancelled, end.progress], [2, 2, 1]);
  const first = end.renders[0]; assert.deepEqual([first.file.width, first.file.height, first.file.frames, first.issues.filter((i) => i.type === 'image')], [1080, 1080, 260, []]);
  const f = await fetch(base + first.file.url, { headers: { 'x-api-key': 'k1' } }), bytes = Buffer.from(await f.arrayBuffer());
  assert.equal(bytes.length, first.file.size); assert.equal(bytes.subarray(4, 8).toString(), 'ftyp'); assert.match(f.headers.get('content-disposition'), /lower-third-en-US-1x1\.mp4/);
  await until(api, last.url, (r) => r.webhook.delivered && r.webhook.attempts === 2);
  await until(api, first.url, (r) => r.webhook.delivered && r.webhook.attempts === 1);
  assert.ok(got.some((g) => g.event === 'render.cancelled')); assert.ok(got.some((g) => g.event === 'render.done' && g.render.id === first.id));
  app.config.renderTimeout = 300;
  const slow = (await api('POST', '/api/renders', { templateId: T })).json;
  assert.match((await until(api, slow.url, (r) => r.status === 'failed')).error, /time limit/);
});

test('the OpenAPI file matches the server', () => {
  const doc = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/openapi.json'), 'utf8')), page = fs.readFileSync(path.join(ROOT, 'docs/api.html'), 'utf8');
  const served = [...fs.readFileSync(path.join(ROOT, 'server/app.js'), 'utf8').matchAll(/^ {4}\['([A-Z]+)', '(\/api\/[^']+)'/gm)].map((m) => `${m[1]} ${m[2].replace(':id', '{id}')}`).filter((r) => !r.includes('/internal/'));
  const written = Object.entries(doc.paths).flatMap(([p, ops]) => Object.keys(ops).map((m) => `${m.toUpperCase()} ${p}`));
  assert.ok(served.length > 15); assert.deepEqual(written.sort(), served.sort());
  for (const p of Object.keys(doc.paths)) assert.ok(page.includes(p), `${p} is missing from api.html`);
  JSON.stringify(doc, (k, v) => { if (k === '$ref') assert.ok(v.slice(2).split('/').reduce((o, x) => o?.[x], doc), v); return v; });
  assert.deepEqual(doc.components.schemas.VersionCreate.properties.locale.enum, Object.keys(LOCALES));
});
