// Serves the project under a sub-path and drives headless Chrome over the DevTools protocol.
// Env: CHROME_PATH (browser binary), RESTAGE_TEST_TMP (scratch folder).
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = fs.realpathSync.native(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'));
export const TMP = process.env.RESTAGE_TEST_TMP || path.join(os.tmpdir(), 'restage-tests');
fs.mkdirSync(TMP, { recursive: true });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.woff2': 'font/woff2',
  '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8',
};

// Behaves like a static host: case-sensitive paths, no API, 404 for anything outside the prefix.
// mounts: { 'templates/fixture/': '/abs/dir' }. rules: [{ match: RegExp, delay, status, body, type }], may be edited while running.
export async function serve({ root = ROOT, prefix = '/restage/', mounts = {}, rules = [] } = {}) {
  const outside = [], missing = [];
  const server = http.createServer(async (req, res) => {
    const send = (code, body = '', head = {}) => { res.writeHead(code, { 'cache-control': 'no-store', ...head }); res.end(req.method === 'HEAD' ? '' : body); };
    let p;
    try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return send(400); }
    const rule = rules.find((r) => r.match.test(p));
    if (rule?.delay) await sleep(rule.delay);
    if (rule?.status) return send(rule.status, rule.body ?? '', { 'content-type': rule.type ?? 'text/plain' });
    if (rule?.body !== undefined) return send(200, rule.body, { 'content-type': rule.type ?? 'text/plain' });
    if (!p.startsWith(prefix)) { if (p !== '/favicon.ico') outside.push(`${req.method} ${p}`); return send(404, 'Not found'); }
    const rel = p.slice(prefix.length);
    if (!['GET', 'HEAD'].includes(req.method)) { missing.push(`${req.method} ${p}`); return send(405); }
    let file = path.join(root, rel), base = root;
    for (const [m, dir] of Object.entries(mounts)) if (rel.startsWith(m)) { file = path.join(dir, rel.slice(m.length)); base = fs.realpathSync.native(dir); }
    try {
      let st = fs.statSync(file);
      if (st.isDirectory()) {
        if (!p.endsWith('/')) return send(301, '', { location: p + '/' });
        file = path.join(file, 'index.html'); st = fs.statSync(file);
      }
      const real = fs.realpathSync.native(file);
      if (!real.startsWith(base + path.sep) || real.normalize() !== path.resolve(file).normalize() && !Object.values(mounts).some((d) => file.startsWith(d))) throw new Error('case or escape');
      const type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
      let from = 0, to = st.size - 1, code = 200; const head = { 'content-type': type, 'accept-ranges': 'bytes' };
      if (range && (range[1] || range[2])) {
        if (range[1]) { from = +range[1]; if (range[2]) to = Math.min(to, +range[2]); } else from = Math.max(0, st.size - +range[2]);
        if (from > to) return send(416, '', { 'content-range': `bytes */${st.size}` });
        code = 206; head['content-range'] = `bytes ${from}-${to}/${st.size}`;
      }
      res.writeHead(code, { 'cache-control': 'no-store', 'content-length': st.size ? to - from + 1 : 0, ...head });
      if (req.method === 'HEAD' || !st.size) return res.end();
      const out = fs.createReadStream(file, { start: from, end: to }); out.on('error', () => res.destroy()).pipe(res); res.on('close', () => out.destroy());
    } catch { missing.push(`${req.method} ${p}`); send(404, 'Not found'); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return { origin, prefix, url: (rel = '') => origin + prefix + rel, outside, missing, rules, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

function chromePath() {
  const list = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  const hit = list.find((p) => p && fs.existsSync(p));
  if (!hit) throw new Error('Chrome not found. Set CHROME_PATH.');
  return hit;
}

// One browser at a time across parallel test files.
const LOCK = path.join(TMP, 'chrome.lock');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
async function lock(wait = 600_000) {
  const end = Date.now() + wait;
  for (;;) {
    try { fs.writeFileSync(LOCK, String(process.pid), { flag: 'wx' }); return; } catch {}
    let pid = 0; try { pid = +fs.readFileSync(LOCK, 'utf8'); } catch {}
    if (pid && !alive(pid)) { try { fs.unlinkSync(LOCK); } catch {} continue; }
    if (Date.now() > end) throw new Error(`Another test run (pid ${pid}) holds the browser`);
    await sleep(200);
  }
}
const unlock = () => { try { if (+fs.readFileSync(LOCK, 'utf8') === process.pid) fs.unlinkSync(LOCK); } catch {} };

const open = new Set();
const reap = () => { for (const b of open) { try { b.proc.kill('SIGKILL'); } catch {} try { fs.rmSync(b.dir, { recursive: true, force: true }); } catch {} } open.clear(); unlock(); };
process.on('exit', reap);
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(s, () => { reap(); process.exit(130); });

// Draws canvases on the processor, so the same frame always gives the same pixels.
export const STEADY = ['--disable-accelerated-2d-canvas'];

export async function launch({ args = [], window = [1440, 900] } = {}) {
  await lock();
  const dir = fs.mkdtempSync(path.join(TMP, 'chrome-'));
  const downloads = path.join(dir, 'downloads'); fs.mkdirSync(downloads);
  const proc = spawn(chromePath(), ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${path.join(dir, 'profile')}`, '--no-first-run', '--no-default-browser-check',
    '--mute-audio', '--hide-scrollbars', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    `--window-size=${window.join(',')}`, ...args, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const self = { proc, dir }; open.add(self);
  const endpoint = await new Promise((ok, no) => {
    let buf = ''; const timer = setTimeout(() => no(new Error('Chrome did not start: ' + buf.slice(-500))), 30_000);
    proc.stderr.on('data', (d) => { buf += d; const m = buf.match(/ws:\/\/\S+/); if (m) { clearTimeout(timer); ok(m[0]); } });
    proc.once('exit', (c) => { clearTimeout(timer); no(new Error(`Chrome exited with ${c}: ${buf.slice(-500)}`)); });
  }).catch((e) => { reap(); throw e; });
  const ws = new WebSocket(endpoint);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('DevTools connection failed')); });
  let id = 0; const pending = new Map(), handlers = new Set();
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id) { const p = pending.get(d.id); pending.delete(d.id); clearTimeout(p?.timer); d.error ? p?.no(new Error(`${p.method}: ${d.error.message}`)) : p?.ok(d.result); } else for (const h of handlers) h(d);
  };
  const settle = ws.onclose = () => { for (const p of pending.values()) { clearTimeout(p.timer); p.no(new Error(`${p.method}: browser closed`)); } pending.clear(); };
  const send = (method, params = {}, sessionId, timeout = 60_000) => new Promise((ok, no) => {
    const n = ++id;
    const timer = setTimeout(() => { pending.delete(n); no(new Error(`${method} timed out after ${timeout} ms`)); }, timeout);
    pending.set(n, { ok, no, method, timer }); ws.send(JSON.stringify({ id: n, method, params, sessionId }));
  });
  const files = [];
  handlers.add((d) => {
    if (d.method === 'Browser.downloadWillBegin') files.push({ guid: d.params.guid, name: d.params.suggestedFilename, url: d.params.url, state: 'inProgress', path: path.join(downloads, d.params.guid) });
    if (d.method === 'Browser.downloadProgress') { const f = files.find((x) => x.guid === d.params.guid); if (f) { f.state = d.params.state; f.bytes = d.params.receivedBytes; } }
  });
  await send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: downloads, eventsEnabled: true });
  const browser = {
    pid: proc.pid, send, handlers, downloads: files,
    page: (o) => newPage(browser, o),
    async download({ after = files.length, timeout = 60_000 } = {}) {
      const end = Date.now() + timeout;
      for (;;) {
        const f = files[after];
        if (f?.state === 'completed') return f;
        if (f?.state === 'canceled') throw new Error(`Download of ${f.name} was cancelled`);
        if (Date.now() > end) throw new Error('No download finished in time');
        await sleep(100);
      }
    },
    async close() {
      if (!open.has(self)) return;
      const gone = new Promise((r) => (proc.exitCode === null && !proc.killed ? proc.once('exit', r) : r()));
      send('Browser.close').catch(() => {});
      await Promise.race([gone, sleep(3000)]);
      if (proc.exitCode === null) { proc.kill('SIGKILL'); await Promise.race([gone, sleep(3000)]); }
      ws.close(); settle(); proc.stderr.destroy(); open.delete(self);
      for (let i = 0; i < 5; i++) { try { fs.rmSync(dir, { recursive: true, force: true }); break; } catch { await sleep(200); } }
      unlock();
    },
  };
  return browser;
}

const KEYS = {
  Enter: [13, '\r'], Tab: [9], Escape: [27], Backspace: [8], Delete: [46], Space: [32, ' ', ' '], ArrowLeft: [37], ArrowUp: [38], ArrowRight: [39], ArrowDown: [40], Home: [36], End: [35], PageUp: [33], PageDown: [34],
};
const EDIT = { 'Meta+a': 'selectAll', 'Meta+z': 'undo', 'Meta+Shift+z': 'redo', 'Meta+c': 'copy', 'Meta+v': 'paste', 'Meta+x': 'cut', Backspace: 'deleteBackward', Delete: 'deleteForward', ArrowLeft: 'moveLeft', ArrowRight: 'moveRight' };

async function newPage(browser, { width = 1440, height = 900, scale = 1, mobile = false, media = {} } = {}) {
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
  const cdp = (m, p, t) => browser.send(m, p, sessionId, t);
  const urls = new Map(), page = { cdp, consoleErrors: [], warnings: [], exceptions: [], failed: [], dialogs: [], requests: [] };
  const text = (a) => a.map((x) => x.value ?? x.description ?? x.type).join(' ');
  const listen = (d) => {
    if (d.sessionId !== sessionId) return;
    const p = d.params;
    if (d.method === 'Runtime.consoleAPICalled') { if (p.type === 'error' || p.type === 'assert') page.consoleErrors.push(text(p.args)); if (p.type === 'warning') page.warnings.push(text(p.args)); }
    if (d.method === 'Runtime.exceptionThrown') page.exceptions.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text);
    if (d.method === 'Log.entryAdded' && p.entry.level === 'error' && p.entry.source !== 'network') page.consoleErrors.push(`${p.entry.text} ${p.entry.url ?? ''}`);
    if (d.method === 'Network.requestWillBeSent') { urls.set(p.requestId, p.request.url); page.requests.push(p.request.url); }
    if (d.method === 'Network.loadingFailed' && !p.canceled) page.failed.push(`${p.errorText} ${urls.get(p.requestId) ?? ''}`);
    if (d.method === 'Network.responseReceived' && p.response.status >= 400 && !p.response.url.endsWith('/favicon.ico')) page.failed.push(`${p.response.status} ${p.response.url}`);
    if (d.method === 'Page.javascriptDialogOpening') { page.dialogs.push(`${p.type}: ${p.message}`); cdp('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}); }
  };
  browser.handlers.add(listen);
  await Promise.all(['Page', 'Runtime', 'Network', 'Log', 'DOM', 'Accessibility'].map((d) => cdp(`${d}.enable`)));
  const features = Object.entries(media).map(([name, value]) => ({ name, value }));
  if (features.length) await cdp('Emulation.setEmulatedMedia', { features });
  page.resize = (w, h, m = mobile) => cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: scale, mobile: m });
  await page.resize(width, height);

  const run = async (expression, { timeout = 30_000 } = {}) => {
    try {
      const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: false }, timeout);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.exception?.value ?? r.exceptionDetails.text);
      return r.result.value;
    } catch (e) { if (/timed out/.test(e.message)) await cdp('Runtime.terminateExecution', {}, 3000).catch(() => {}); throw e; }
  };
  const call = (f, args) => (typeof f === 'function' ? `(${f})(...${JSON.stringify(args)})` : f);
  page.eval = (f, ...args) => run(call(f, args));
  page.evalFor = (timeout, f, ...args) => run(call(f, args), { timeout });
  page.goto = async (url, { timeout = 30_000 } = {}) => {
    const mark = `m${Math.random()}`; await page.eval(`window.__leaving = ${JSON.stringify(mark)}`);
    const r = await cdp('Page.navigate', { url }, timeout); if (r.errorText) throw new Error(`${r.errorText} ${url}`); if (!r.loaderId) return;
    await page.waitFor(`window.__leaving !== ${JSON.stringify(mark)} && document.readyState === 'complete'`, { timeout, what: `load of ${url}` });
  };
  page.reload = async () => { await page.eval('window.__leaving = 1'); await cdp('Page.reload'); await page.waitFor("!window.__leaving && document.readyState === 'complete'", { what: 'reload' }); };
  page.waitFor = async (f, { timeout = 15_000, args = [], what } = {}) => {
    const end = Date.now() + timeout; let last;
    for (;;) {
      try { const v = await run(call(f, args), { timeout: Math.max(1000, end - Date.now()) }); if (v) return v; last = undefined; } catch (e) { last = e; }
      if (Date.now() > end) throw new Error(`Timed out waiting for ${what ?? String(f).slice(0, 160)}${last ? `: ${last.message}` : ''}`);
      await sleep(50);
    }
  };

  // Target: a CSS selector, or { role, name, css, nth, frame }. Names are the browser's computed accessible names.
  const matches = (want, got) => want === undefined || (want instanceof RegExp ? want.test(got ?? '') : (got ?? '').trim() === want);
  page.all = async (target) => {
    if (typeof target === 'string') target = { css: target };
    if (target.role) {
      const { nodes } = await cdp('Accessibility.getFullAXTree', target.frame ? { frameId: target.frame } : {});
      const hits = nodes.filter((n) => !n.ignored && n.backendDOMNodeId && [].concat(target.role).includes(n.role?.value) && matches(target.name, n.name?.value));
      const out = [];
      for (const n of hits) {
        const { object } = await cdp('DOM.resolveNode', { backendNodeId: n.backendDOMNodeId }).catch(() => ({}));
        if (!object) continue;
        const props = Object.fromEntries((n.properties ?? []).map((p) => [p.name, p.value.value]));
        out.push({ objectId: object.objectId, role: n.role.value, name: n.name?.value ?? '', value: n.value?.value, ...props });
      }
      return out;
    }
    const r = await cdp('Runtime.evaluate', { expression: `[...document.querySelectorAll(${JSON.stringify(target.css)})]` });
    const { result } = await cdp('Runtime.getProperties', { objectId: r.result.objectId, ownProperties: true });
    return result.filter((p) => /^\d+$/.test(p.name)).map((p) => ({ objectId: p.value.objectId }));
  };
  const say = (t) => JSON.stringify(t, (k, v) => (v instanceof RegExp ? String(v) : v));
  page.on = (el, f, ...args) => cdp('Runtime.callFunctionOn', { objectId: el.objectId, functionDeclaration: `function(...a){return (${f})(this,...a)}`, arguments: args.map((value) => ({ value })), returnByValue: true, awaitPromise: true })
    .then((r) => { if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; });
  const visible = (el) => page.on(el, (e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }); }).catch(() => false);
  page.find = async (target, { timeout = 8000, hidden = false } = {}) => {
    const end = Date.now() + timeout;
    for (;;) {
      const list = []; for (const e of await page.all(target)) if (hidden || await visible(e)) list.push(e);
      const hit = list[target.nth ?? 0]; if (hit) return hit;
      if (Date.now() > end) throw new Error(`Not found: ${say(target)}`);
      await sleep(80);
    }
  };
  page.has = async (target) => { for (const e of await page.all(target)) if (await visible(e)) return true; return false; };
  // Scrolls into view, waits until it stops moving, then checks that nothing covers it.
  page.point = async (target, { timeout = 8000, at = [0.5, 0.5] } = {}) => {
    const end = Date.now() + timeout; let why;
    do {
      const el = target.objectId ? target : await page.find(target, { timeout: Math.max(0, end - Date.now()) });
      const spot = () => page.on(el, (e, fx, fy) => {
        const b = e.getBoundingClientRect(), x = b.x + b.width * fx, y = b.y + b.height * fy, hit = document.elementFromPoint(x, y);
        const ok = hit && (hit === e || e.contains(hit) || hit.closest('label')?.control === e);
        return { x, y, ok: !!ok, disabled: !!e.disabled || e.getAttribute('aria-disabled') === 'true', cover: hit ? `${hit.tagName.toLowerCase()}.${hit.className?.baseVal ?? hit.className}` : 'nothing (off screen)' };
      }, ...at);
      try {
        await page.on(el, (e) => { const b = e.getBoundingClientRect(); if (b.top < 0 || b.left < 0 || b.bottom > innerHeight || b.right > innerWidth || !e.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2))) e.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); });
        const a = await spot(); await sleep(60); const b = await spot();
        if (b.disabled) why = 'it is disabled'; else if (Math.hypot(a.x - b.x, a.y - b.y) > 0.5) why = 'it keeps moving'; else if (!b.ok) why = `it is covered by ${b.cover}`; else return b;
      } catch (e) { why = e.message; }
      await sleep(80);
    } while (Date.now() < end);
    throw new Error(`Cannot click ${say(target)}: ${why}`);
  };
  const mouse = (type, x, y, extra = {}) => cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
  page.click = async (target, { count = 1, ...o } = {}) => {
    const { x, y } = await page.point(target, o);
    await mouse('mouseMoved', x, y, { button: 'none', buttons: 0, clickCount: 0 });
    for (let i = 1; i <= count; i++) { await mouse('mousePressed', x, y, { clickCount: i }); await mouse('mouseReleased', x, y, { clickCount: i }); }
  };
  page.hover = async (target) => { const { x, y } = await page.point(target); await mouse('mouseMoved', x, y, { button: 'none', buttons: 0, clickCount: 0 }); };
  page.drag = async (from, to, steps = 8) => {
    await mouse('mouseMoved', from.x, from.y, { button: 'none', buttons: 0, clickCount: 0 }); await mouse('mousePressed', from.x, from.y);
    for (let i = 1; i <= steps; i++) await mouse('mouseMoved', from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
    await mouse('mouseReleased', to.x, to.y);
  };
  page.press = async (combo) => {
    const parts = combo.split('+'), key = parts.pop(), bits = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };
    const modifiers = parts.reduce((n, m) => n | bits[m], 0), [code, txt, real] = KEYS[key] ?? [key.toUpperCase().charCodeAt(0), key];
    const shifted = modifiers & 8 && key.length === 1 ? key.toUpperCase() : key;
    const o = { key: real ?? shifted, code: key.length === 1 && /[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : key, windowsVirtualKeyCode: code, modifiers };
    const plain = txt && !(modifiers & 7), commands = EDIT[combo] ? [EDIT[combo]] : undefined;
    await cdp('Input.dispatchKeyEvent', { type: plain ? 'keyDown' : 'rawKeyDown', ...o, ...(plain ? { text: txt.length === 1 && modifiers & 8 ? shifted : txt } : {}), commands });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...o });
  };
  page.type = (s) => cdp('Input.insertText', { text: s });
  page.keys = async (s) => { for (const c of s) { if (c === ' ') await page.press('Space'); else if (/^[\x21-\x7e]$/.test(c)) await cdp('Input.dispatchKeyEvent', { type: 'char', text: c }); else await page.type(c); } };
  page.fill = async (target, s) => { await page.click(target); await page.press('Meta+a'); if (s === '') await page.press('Backspace'); else await page.type(s); };
  page.upload = async (target, paths) => { const el = await page.find(target, { hidden: true }); await cdp('DOM.setFileInputFiles', { objectId: el.objectId, files: [].concat(paths) }); };
  page.shot = async (file, o = {}) => { const { data } = await cdp('Page.captureScreenshot', { format: 'png', ...o }); const b = Buffer.from(data, 'base64'); if (file) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, b); } return b; };
  page.problems = ({ ignore = [] } = {}) => [
    ...page.exceptions.map((x) => `exception: ${x}`), ...page.consoleErrors.map((x) => `console: ${x}`), ...page.failed.map((x) => `request: ${x}`),
  ].filter((x) => !ignore.some((r) => r.test(x)));
  page.reset = () => { for (const k of ['consoleErrors', 'warnings', 'exceptions', 'failed', 'dialogs', 'requests']) page[k].length = 0; };
  page.close = async () => { browser.handlers.delete(listen); await browser.send('Target.closeTarget', { targetId }).catch(() => {}); };
  return page;
}
