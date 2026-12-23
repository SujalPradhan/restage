import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { alive } from './lock.js';

const PATHS = {
  darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'],
  linux: ['/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/usr/bin/microsoft-edge', '/usr/bin/chromium', '/usr/bin/chromium-browser'],
  win32: ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'],
};
export const findChrome = (given) => (given ? [given] : PATHS[process.platform] ?? []).find((p) => fs.existsSync(p)) ?? null;

const IDLE = 20000, PATIENCE = 3000;

// One headless browser, started on demand and closed when idle. It is driven over a pipe, so no debugging port is open.
export class Chrome {
  constructor({ file, data, flags = [] }) {
    this.file = file; this.data = data; this.flags = flags; this.users = 0;
    for (const n of fs.existsSync(data) ? fs.readdirSync(data) : []) { const m = /^chrome-(\d+)-/.exec(n); if (m && !alive(Number(m[1]))) fs.rm(path.join(data, n), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }, () => {}); }
  }

  async start() {
    const profile = fs.mkdtempSync(path.join(this.data, `chrome-${process.pid}-`));
    const child = spawn(this.file, ['--headless=new', '--remote-debugging-pipe', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
      '--disable-background-networking', '--disable-component-update', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
      '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1', ...this.flags, 'about:blank'], { detached: process.platform !== 'win32', stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    const waiting = new Map(), listeners = new Set(), b = { child, listeners, gone: false };
    let last = 0, held = [];
    const end = (why) => {
      if (b.gone) return;
      b.gone = true; if (this.browser === b) { this.browser = null; this.opening = null; }
      for (const { no } of waiting.values()) no(new Error(why)); waiting.clear();
      for (const l of listeners) l({ method: 'gone' });
      b.cleaned = fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
    };
    child.on('error', () => end('Chrome could not start')); child.on('exit', () => end('Chrome closed unexpectedly'));
    child.stdio[3].on('error', () => {});
    child.stdio[4].on('error', () => {}).on('data', (part) => {
      for (let i; (i = part.indexOf(0)) >= 0; part = part.subarray(i + 1)) {
        const m = JSON.parse(Buffer.concat([...held, part.subarray(0, i)]).toString()); held = [];
        if (!m.id) { for (const l of listeners) l(m); continue; }
        const w = waiting.get(m.id); waiting.delete(m.id);
        if (m.error) w?.no(new Error(m.error.message)); else w?.ok(m.result);
      }
      if (part.length) held.push(part);
    });
    b.send = (method, params = {}, sessionId) => new Promise((ok, no) => {
      if (b.gone) { no(new Error('Chrome is not running')); return; }
      waiting.set(++last, { ok, no }); child.stdio[3].write(`${JSON.stringify({ id: last, method, params, sessionId })}\0`);
    });
    b.exited = new Promise((ok) => { child.on('exit', ok); child.on('error', ok); });
    // Helper processes share the group, so none is left behind.
    b.kill = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } };
    this.browser = b;
    const timer = setTimeout(b.kill, 30000);
    try { await b.send('Browser.getVersion'); } finally { clearTimeout(timer); }
    if (!this.users) this.rest();
    return b;
  }

  // Runs `work(page)` in a private page. An abort ends it at any stage and closes the page.
  async withPage({ headers, signal }, work) {
    clearTimeout(this.idle); this.users++;
    let b, context, listener, fail;
    const failed = new Promise((_, no) => { fail = no; }); failed.catch(() => {});
    const stop = () => fail(signal.reason); signal.addEventListener('abort', stop, { once: true }); if (signal.aborted) stop();
    const run = async () => {
      b = await (this.opening ??= this.start().catch((e) => { if (!this.browser) this.opening = null; throw e; }));
      signal.throwIfAborted();
      context = b.send('Target.createBrowserContext');
      const { browserContextId } = await context;
      signal.throwIfAborted();
      const { targetId } = await b.send('Target.createTarget', { url: 'about:blank', browserContextId });
      const { sessionId } = await b.send('Target.attachToTarget', { targetId, flatten: true });
      const send = (m, p) => b.send(m, p, sessionId), handlers = {};
      listener = (m) => {
        if (m.method === 'gone') fail(new Error('Chrome closed unexpectedly'));
        if (m.sessionId !== sessionId) return;
        if (m.method === 'Inspector.targetCrashed') fail(new Error('The render page ran out of memory or crashed'));
        handlers[m.method]?.(m.params);
      };
      b.listeners.add(listener);
      await Promise.all([send('Page.enable'), send('Runtime.enable'), send('Network.enable'), send('Inspector.enable')]);
      await send('Network.setExtraHTTPHeaders', { headers });
      const page = {
        send, on: (name, fn) => { handlers[name] = fn; },
        async evaluate(expression) {
          const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
          if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n')[0] ?? r.exceptionDetails.text);
          return r.result.value;
        },
      };
      return work(page);
    };
    try { return await Promise.race([run(), failed]); } finally {
      signal.removeEventListener('abort', stop); b?.listeners.delete(listener);
      if (context && !b.gone) await this.discard(b, context);
      if (!--this.users) this.rest();
    }
  }
  // Closes a private page. A browser that does not answer is killed, together with any other page in it.
  async discard(b, context) {
    let timer;
    const closed = context.then(({ browserContextId }) => b.send('Target.disposeBrowserContext', { browserContextId })).then(() => true, () => true);
    const answered = await Promise.race([closed, new Promise((ok) => { timer = setTimeout(ok, PATIENCE, false); })]);
    clearTimeout(timer);
    if (!answered) { b.kill(); await b.exited; }
  }
  rest() { clearTimeout(this.idle); this.idle = setTimeout(() => this.close(), IDLE).unref(); }

  async close() {
    clearTimeout(this.idle);
    const b = this.browser; if (!b) return;
    this.browser = null; this.opening = null;
    b.send('Browser.close').catch(() => {});
    const timer = setTimeout(b.kill, PATIENCE);
    await b.exited; clearTimeout(timer); await b.cleaned;
  }
}
