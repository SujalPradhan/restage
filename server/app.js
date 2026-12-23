import fs from 'node:fs';
import http from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { ApiError, invalid } from './errors.js';
import { ROOT, readConfig } from './config.js';
import { readBody, readJson, sendError, sendFile, sendJson, serveStatic } from './http.js';
import { Assets } from './assets.js';
import { Catalog } from './catalog.js';
import { Chrome, findChrome } from './chrome.js';
import { DataLock } from './lock.js';
import { Originals } from './originals.js';
import { Renders } from './renders.js';
import { Versions } from './versions.js';

const same = (a, b) => timingSafeEqual(createHash('sha256').update(String(a ?? '')).digest(), createHash('sha256').update(b).digest());
const within = (promise, ms, fallback) => Promise.race([promise, new Promise((ok) => setTimeout(ok, ms, fallback).unref())]);

async function loadAi() {
  const file = new URL('./ai.js', import.meta.url);
  if (!fs.existsSync(file)) return null;
  try { return await import(file); } catch (e) { console.error('server/ai.js could not be loaded:', e.message); return null; }
}

export async function createApp(options = {}) {
  const config = { ...readConfig(), ...options }, root = fs.realpathSync(ROOT);
  fs.mkdirSync(config.data, { recursive: true });
  const assets = new Assets(config.data), catalog = new Catalog(root, assets), versions = new Versions(config.data, catalog), originals = new Originals(config.originals, catalog);
  const file = findChrome(config.chrome), chrome = file ? new Chrome({ file, data: config.data, flags: config.chromeFlags }) : null;
  const renders = new Renders({ config, catalog, versions, chrome }), ai = config.ai ?? await loadAi();
  const lock = new DataLock(config.data);
  let open; const ready = new Promise((ok) => { open = ok; });
  const aiReady = async () => !!(ai && await within(Promise.resolve().then(() => ai.available()).catch(() => false), 2500, false));

  const routes = [
    ['GET', '/api/health', async () => ({ ok: true, ai: await aiReady(), render: !!chrome, originals: originals.ids() })],
    ['GET', '/api/templates', () => ({ templates: catalog.ids().map((id) => catalog.summary(id)) })],
    ['GET', '/api/templates/:id', ({ id }) => catalog.detail(id)],
    ['GET', '/api/versions', (_, { query }) => ({ versions: versions.list({ templateId: query.get('templateId'), masterId: query.get('masterId') }) })],
    ['POST', '/api/versions', async (_, { req, res }) => { const v = versions.create(await readJson(req)); sendJson(res, 201, versions.view(v), { location: `/api/versions/${v.id}` }); }],
    ['GET', '/api/versions/:id', ({ id }) => versions.view(versions.get(id))],
    ['PATCH', '/api/versions/:id', async ({ id }, { req }) => { versions.get(id); return versions.view(versions.update(id, await readJson(req))); }],
    ['GET', '/api/assets', () => ({ assets: assets.store.list().map((a) => assets.view(a)) })],
    ['POST', '/api/assets', async (_, { req, res, query }) => {
      const type = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
      const a = assets.create(await readBody(req, assets.limitFor(type)), type, query.get('name'));
      sendJson(res, 201, assets.view(a), { location: `/api/assets/${a.id}` });
    }],
    ['GET', '/api/assets/:id', ({ id }) => assets.view(assets.get(id))],
    ['GET', '/api/assets/:id/file', async ({ id }, { req, res }) => { const a = assets.get(id); await sendFile(req, res, assets.file(a), { 'content-type': a.type, 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox", 'cross-origin-resource-policy': 'same-origin' }); }],
    ['GET', '/api/renders', (_, { query }) => ({ renders: renders.list({ status: query.get('status'), batchId: query.get('batchId'), versionId: query.get('versionId') }).slice(0, 200).map((r) => renders.view(r)) })],
    ['POST', '/api/renders', async (_, { req, res }) => { const r = renders.create(await readJson(req)); sendJson(res, 202, r, { location: r.url }); }],
    ['POST', '/api/renders/batch', async (_, { req, res }) => { const { id } = renders.createBatch(await readJson(req)); sendJson(res, 202, renders.batch(id), { location: `/api/batches/${id}` }); }],
    ['GET', '/api/batches/:id', ({ id }) => renders.batch(id)],
    ['GET', '/api/renders/:id', ({ id }) => renders.view(renders.get(id))],
    ['POST', '/api/renders/:id/cancel', ({ id }) => renders.cancel(id)],
    ['GET', '/api/renders/:id/file', async ({ id }, { req, res }) => { const f = renders.file(renders.get(id)); await sendFile(req, res, f.path, { 'content-disposition': `attachment; filename="${f.name}"` }); }],
    ['PUT', '/api/internal/renders/:id', async ({ id }, { req, internal }) => { if (!internal) throw new ApiError(403, 'FORBIDDEN', 'Not available'); await renders.receive(id, req); return { ok: true }; }],
    ['POST', '/api/interpret', async (_, { req }) => {
      const body = await readJson(req, 16e6);
      if (typeof body.prompt !== 'string' || !body.prompt.trim() || body.prompt.length > 4000) throw invalid('prompt must be 1 to 4000 characters', [{ field: 'prompt' }]);
      catalog.get(body.templateId);
      if (!await aiReady()) throw new ApiError(503, 'AI_UNAVAILABLE', 'The language model is not set up on this server');
      try { return await ai.interpret(body); } catch (e) { console.error('interpret:', e.message); throw new ApiError(502, 'AI_FAILED', 'The request could not be understood right now. Try again.'); }
    }],
  ].map(([method, pattern, run]) => ({ method, run, pattern: new RegExp(`^${pattern.replace(/:id/g, '(?<id>[^/]+)')}$`) }));

  const hosts = () => { const p = server.address()?.port; return new Set([`127.0.0.1:${p}`, `localhost:${p}`, ...(p === 80 ? ['127.0.0.1', 'localhost'] : []), ...config.hosts]); };

  async function handle(req, res) {
    if (!hosts().has((req.headers.host ?? '').toLowerCase())) throw new ApiError(403, 'HOST', 'This server only answers on its own address');
    const cut = req.url.indexOf('?'), pathname = cut < 0 ? req.url : req.url.slice(0, cut), query = new URLSearchParams(cut < 0 ? '' : req.url.slice(cut));
    await ready;
    if (pathname === '/api/health') res.setHeader('x-restage-instance', lock.token);
    if (pathname.startsWith('/originals/')) { await originals.send(req, res, pathname); return; }
    if (pathname !== '/api' && !pathname.startsWith('/api/')) { await serveStatic(req, res, root, pathname); return; }
    const { origin } = req.headers, site = req.headers['sec-fetch-site'];
    let own = origin === undefined; if (!own) try { const o = new URL(origin); own = /^https?:$/.test(o.protocol) && o.host === req.headers.host.toLowerCase(); } catch { own = false; }
    if (!own || (site && site !== 'same-origin' && site !== 'none')) throw new ApiError(403, 'ORIGIN', 'Other websites cannot use this API');
    const internal = same(req.headers['x-restage-internal'], renders.key);
    if (config.apiKey && !internal && pathname !== '/api/health' && !same(req.headers['x-api-key'] ?? req.headers.authorization?.replace(/^Bearer /i, ''), config.apiKey)) throw new ApiError(401, 'API_KEY', 'Send the API key in the X-API-Key header');
    const matches = routes.map((r) => [r, r.pattern.exec(pathname)]).filter(([, m]) => m);
    if (!matches.length) throw new ApiError(404, 'NOT_FOUND', 'There is no such API address');
    const method = req.method === 'HEAD' ? 'GET' : req.method, hit = matches.find(([r]) => r.method === method);
    if (!hit) throw Object.assign(new ApiError(405, 'METHOD', `${req.method} does not work here`), { allow: [...new Set(matches.map(([r]) => r.method))].join(', ') });
    const body = await hit[0].run(hit[1].groups ?? {}, { req, res, query, internal });
    if (body !== undefined) sendJson(res, 200, body);
  }

  const server = http.createServer((req, res) => { res.on('error', () => {}); handle(req, res).catch((e) => { if (!req.destroyed || !res.destroyed) sendError(req, res, e); }); });
  let closing;
  const shut = () => new Promise((ok) => { server.close(ok); server.closeAllConnections(); });
  return {
    server, renders, config,
    async listen() {
      await new Promise((ok, no) => { server.once('error', no); server.listen(config.port, '127.0.0.1', () => { server.off('error', no); ok(); }); });
      const { port } = server.address();
      try { await lock.take(port); } catch (e) { await shut(); throw e; }
      assets.store.load(); versions.store.load(); renders.open(port); open();
      return port;
    },
    close() { return closing ??= (async () => { const closed = new Promise((ok) => server.close(ok)); await renders.stop(); server.closeAllConnections(); await closed; lock.release(); })(); },
  };
}
