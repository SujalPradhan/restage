import fs from 'node:fs';
import path from 'node:path';
import { ApiError, missing } from './errors.js';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.mp4': 'video/mp4', '.webm': 'video/webm', '.vtt': 'text/vtt; charset=utf-8',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json',
};
const SPARE = 100e6;
const PUBLIC = new Set(['web', 'engine', 'templates', 'library', 'fonts', 'docs']);
const PUBLIC_FILES = new Set(['index.html', 'favicon.ico', 'LICENSE', 'NOTICE.md', 'README.md']);

// With `hold` the answer is sent but not ended, so the connection stays open.
export function sendJson(res, status, body, headers = {}, hold = false) {
  const text = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': text.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin', ...headers });
  if (res.req.method === 'HEAD') res.end(); else if (hold) res.write(text); else res.end(text);
}

// Reads what the client is still sending, up to a limit. Resolves to false when there is more.
const drain = (req) => new Promise((ok) => {
  let left = SPARE;
  const end = (all) => { clearTimeout(timer); req.off('data', count); ok(all); }, count = (part) => { left -= part.length; if (left < 0) end(false); };
  const timer = setTimeout(end, 10000, false);
  req.on('data', count).once('end', () => end(true)).once('close', () => end(true)).once('error', () => end(true)).resume();
});

export function sendError(req, res, e) {
  if (res.headersSent) { res.destroy(); return; }
  const known = e instanceof ApiError;
  if (!known) console.error(e);
  const body = { error: { code: known ? e.code : 'INTERNAL', message: known ? e.message : 'Something went wrong on the server', ...(known && e.details ? { details: e.details } : {}) } };
  const early = !req.complete && !req.destroyed;
  sendJson(res, known ? e.status : 500, body, e.allow ? { allow: e.allow } : {}, early);
  // Closing while the client still sends would lose the answer. A client that keeps sending is cut off.
  if (early) drain(req).then((all) => { res.end(); if (!all) req.destroy(); });
}

// Yields the request body and throws once it passes `limit`.
export async function* limited(req, limit) {
  const tooBig = () => new ApiError(413, 'TOO_LARGE', `The request body is over the limit of ${limit >= 1e6 ? `${limit / 1e6} MB` : `${limit / 1e3} KB`}`);
  if (Number(req.headers['content-length']) > limit) throw tooBig();
  let size = 0;
  for await (const part of req.iterator({ destroyOnReturn: false })) { size += part.length; if (size > limit) throw tooBig(); yield part; }
}

export async function readBody(req, limit) {
  const parts = [];
  for await (const p of limited(req, limit)) parts.push(p);
  return Buffer.concat(parts);
}

export async function readJson(req, limit = 1e6) {
  const type = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') throw new ApiError(415, 'CONTENT_TYPE', 'Send JSON with the header Content-Type: application/json');
  let body;
  try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readBody(req, limit))); } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(400, 'BAD_JSON', 'The request body is not valid JSON');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'BAD_JSON', 'The request body must be a JSON object');
  return body;
}

export async function sendFile(req, res, file, headers = {}) {
  let handle;
  try { handle = await fs.promises.open(file); } catch { throw missing('File'); }
  try {
    const st = await handle.stat();
    if (!st.isFile()) throw missing('File');
    const etag = `"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"`;
    const base = { 'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-cache', etag, 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff', 'x-frame-options': 'SAMEORIGIN', ...headers };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, base).end(); return; }
    let start = 0, end = st.size - 1, status = 200;
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    if (m && (m[1] || m[2]) && (!req.headers['if-range'] || req.headers['if-range'] === etag)) {
      if (m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(end, Number(m[2])); } else start = Math.max(0, st.size - Number(m[2]));
      if (start > end || start >= st.size) { res.writeHead(416, { 'content-range': `bytes */${st.size}` }).end(); return; }
      status = 206; base['content-range'] = `bytes ${start}-${end}/${st.size}`;
    }
    res.writeHead(status, { ...base, 'content-length': Math.max(0, end - start + 1) });
    if (req.method === 'HEAD' || !st.size) { res.end(); return; }
    await new Promise((ok) => {
      const s = handle.createReadStream({ start, end, autoClose: false });
      s.on('error', () => { res.destroy(); ok(); }); res.on('close', () => { s.destroy(); ok(); });
      s.pipe(res);
    });
  } finally { await handle.close(); }
}

export async function serveStatic(req, res, root, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw Object.assign(new ApiError(405, 'METHOD', 'Only GET works here'), { allow: 'GET, HEAD' });
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { throw new ApiError(400, 'BAD_PATH', 'The address is not valid'); }
  const parts = rel.split('/').slice(1);
  if (/[\0\\]/.test(rel) || parts.some((p) => p.startsWith('.'))) throw missing('Page');
  if (rel === '/') parts[0] = 'index.html';
  if (!PUBLIC.has(parts[0]) && !(parts.length === 1 && PUBLIC_FILES.has(parts[0]))) throw missing('Page');
  let real;
  try { real = await fs.promises.realpath(path.join(root, ...parts)); } catch { throw missing('Page'); }
  if (!real.startsWith(root + path.sep)) throw missing('Page');
  if ((await fs.promises.stat(real)).isDirectory()) {
    if (!pathname.endsWith('/')) { res.writeHead(308, { location: `./${encodeURIComponent(parts.at(-1))}/` }).end(); return; }
    real = path.join(real, 'index.html');
  }
  await sendFile(req, res, real, { 'x-restage-api': '1' });
}
