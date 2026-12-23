import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { ApiError, invalid, missing } from './errors.js';
import { limited } from './http.js';
import { Store, isObject } from './store.js';
import { onlyFields } from './versions.js';
import { checkWebhook, deliver } from './webhook.js';

const MAX_FILE = 2e9, MAX_BATCH = 48, MAX_QUEUE = 200;
const ENDED = new Set(['done', 'failed', 'cancelled']);
const SELECTION = ['versionId', 'templateId', 'brand', 'locale', 'format', 'values', 'webhookUrl'];

// Runs inside the template page.
async function renderInPage({ values, format, locale, upload }) {
  const template = await window.Template;
  await template.apply(values, { format, locale });
  const audio = template.manifest.slots.find((s) => s.type === 'audio' && values[s.id]);
  const { exportVideo } = await import(new URL('../../engine/export.js', location.href));
  const issues = template.check();
  let sent = 0;
  const { blob, ...info } = await exportVideo(template, {
    audioUrl: audio ? new URL(values[audio.id], location.href).href : undefined,
    onProgress(p) { if (p - sent > 0.01 || p === 1) { sent = p; window.restageProgress(String(p)); } },
  });
  const r = await fetch(upload, { method: 'PUT', body: blob });
  if (!r.ok) throw new Error('The finished file could not be saved');
  return { info, issues };
}

export class Renders {
  constructor({ config, catalog, versions, chrome }) {
    Object.assign(this, { config, catalog, versions, chrome });
    this.dir = path.join(config.data, 'renders'); this.store = new Store(this.dir, 'rnd', (r) => typeof r.templateId === 'string' && typeof r.status === 'string' && isObject(r.values) && (r.webhook === null || typeof r.webhook?.url === 'string'));
    this.queue = []; this.active = new Map(); this.runs = new Set(); this.key = randomBytes(24).toString('hex');
  }

  // Runs once the data folder belongs to this server. Ends what an earlier run left open and makes the webhook calls it still owes.
  open(port) {
    this.port = port; this.store.load();
    const all = this.store.list(), owed = all.filter((r) => ENDED.has(r.status) && r.webhook && !r.webhook.delivered && !r.webhook.attempts);
    for (const r of all) if (!ENDED.has(r.status)) this.end(r, { status: 'failed', error: 'The server stopped before this render finished' });
    for (const r of owed) this.notify(r);
    for (const n of fs.readdirSync(this.dir)) if (n.endsWith('.part')) fs.rmSync(path.join(this.dir, n));
  }

  get(id) { const r = this.store.get(id); if (!r) throw missing('Render'); return r; }
  view(r) {
    const ahead = this.queue.indexOf(r.id);
    return { ...r, ...(ahead >= 0 ? { position: ahead + 1 } : {}), url: `/api/renders/${r.id}`, file: r.status === 'done' ? { ...r.file, url: `/api/renders/${r.id}/file` } : null };
  }
  list({ status, batchId, versionId }) { return this.store.list().filter((r) => (!status || r.status === status) && (!batchId || r.batchId === batchId) && (!versionId || r.versionId === versionId)); }
  file(r) {
    if (r.status !== 'done') throw new ApiError(409, 'NOT_READY', `This render is ${r.status}, there is no file to download`);
    return { path: path.join(this.dir, `${r.id}.mp4`), name: `${[r.templateId, r.brand, r.locale, r.format].filter(Boolean).join('-')}.mp4` };
  }

  base(body) {
    if (!this.chrome) throw new ApiError(503, 'NO_BROWSER', 'Server rendering needs Google Chrome. Install it or set CHROME_PATH.');
    if ((body.versionId == null) === (body.templateId == null)) throw invalid('Send either versionId or templateId', [{ field: 'versionId' }, { field: 'templateId' }]);
    const version = body.versionId == null ? null : this.versions.get(body.versionId);
    return { version, template: this.catalog.get(version?.templateId ?? body.templateId), webhookUrl: checkWebhook(body.webhookUrl, this.config.webhookHosts) };
  }
  plan({ version, template, webhookUrl }, change, { batchId = null, index = 0, shared } = {}) {
    const pick = this.catalog.derive(template, version ?? {}, change, shared), { values, untranslated } = this.catalog.resolve(template, pick);
    this.catalog.checkValues(template, Object.fromEntries(template.manifest.slots.filter((s) => s.required && !s.locked).map((s) => [s.id, values[s.id]])));
    return {
      id: this.store.newId(), status: 'queued', progress: 0, batchId, index, templateId: template.id, versionId: version?.id ?? null, versionRevision: version?.revision ?? null,
      brand: pick.brand, locale: pick.locale, format: pick.format, values, untranslated, issues: [], webhook: webhookUrl ? { url: webhookUrl, attempts: 0, delivered: false } : null,
      file: null, error: null, createdAt: new Date().toISOString(), startedAt: null, finishedAt: null,
    };
  }
  enqueue(jobs) {
    if (this.queue.length + jobs.length > MAX_QUEUE) throw new ApiError(429, 'QUEUE_FULL', `The queue holds up to ${MAX_QUEUE} renders. Try again when some have finished.`);
    for (const j of jobs) { this.store.save(j); this.queue.push(j.id); }
    this.pump();
    return jobs.map((j) => this.view(this.store.get(j.id)));
  }
  create(body) { onlyFields(body, SELECTION); return this.enqueue([this.plan(this.base(body), body)])[0]; }

  createBatch(body) {
    onlyFields(body, [...SELECTION, 'locales', 'formats', 'brands', 'localeValues']);
    const base = this.base(body);
    const axis = (many, one) => {
      const v = body[many];
      if (v === undefined) return [body[one]];
      if (body[one] !== undefined) throw invalid(`Send ${one} or ${many}, not both`, [{ field: many }]);
      if (!Array.isArray(v) || !v.length || v.length > MAX_BATCH || v.some((x) => typeof x !== 'string')) throw invalid(`${many} must be a list of names`, [{ field: many }]);
      return [...new Set(v)];
    };
    const brands = axis('brands', 'brand'), locales = axis('locales', 'locale'), formats = axis('formats', 'format'), extra = body.localeValues ?? {}, only = body.locale ?? base.version?.locale ?? 'en-US';
    if (typeof extra !== 'object' || Array.isArray(extra)) throw invalid('localeValues must be an object of locales and values', [{ field: 'localeValues' }]);
    const unused = Object.keys(extra).find((l) => !(body.locales ? locales.includes(l) : l === only));
    if (unused !== undefined) throw invalid(`localeValues has ${unused.slice(0, 20)}, which this batch does not render`, [{ field: 'localeValues' }]);
    if (brands.length * locales.length * formats.length > MAX_BATCH) throw invalid(`A batch can hold up to ${MAX_BATCH} renders`);
    const batchId = `bat_${randomBytes(8).toString('hex')}`;
    const jobs = brands.flatMap((brand) => locales.flatMap((locale) => formats.map((format) => [brand, locale, format]))).map(([brand, locale, format], index) => this.plan(base, { brand, locale, format, values: body.locales ? extra[locale] : { ...body.values, ...extra[only] } }, { batchId, index, shared: body.locales ? body.values : undefined }));
    return { id: batchId, renders: this.enqueue(jobs) };
  }
  batch(id) {
    const all = this.store.list().filter((r) => r.batchId === id).sort((a, b) => a.index - b.index);
    if (!all.length) throw missing('Batch');
    const count = (s) => all.filter((r) => r.status === s).length;
    return { id, total: all.length, queued: count('queued'), running: count('running'), done: count('done'), failed: count('failed'), cancelled: count('cancelled'), progress: all.reduce((n, r) => n + (ENDED.has(r.status) ? 1 : r.progress), 0) / all.length, renders: all.map((r) => this.view(r)) };
  }

  cancel(id) {
    const r = this.get(id);
    if (ENDED.has(r.status)) throw new ApiError(409, 'ENDED', `This render is already ${r.status}`);
    if (r.status === 'queued') { this.queue.splice(this.queue.indexOf(id), 1); this.end(r, { status: 'cancelled' }); } else this.active.get(id).abort(new ApiError(409, 'CANCELLED', 'Cancelled'));
    return this.view(this.get(id));
  }

  pump() {
    while (!this.stopped && this.active.size < this.config.concurrency && this.queue.length) {
      const id = this.queue.shift(), control = new AbortController(); this.active.set(id, control);
      const run = this.run(this.store.get(id), control).catch((e) => console.error(e)).finally(() => { this.active.delete(id); this.runs.delete(run); this.pump(); });
      this.runs.add(run);
    }
  }
  async run(r, control) {
    Object.assign(r, { status: 'running', startedAt: new Date().toISOString() }); this.store.save(r);
    const limit = this.config.renderTimeout, timer = setTimeout(() => control.abort(new ApiError(504, 'TIMEOUT', `Stopped after the time limit of ${limit / 1000} seconds`)), limit);
    try {
      const { info, issues } = await this.chrome.withPage({ headers: { 'x-restage-internal': this.key }, signal: control.signal }, async (page) => {
        await page.send('Runtime.addBinding', { name: 'restageProgress' });
        page.on('Runtime.bindingCalled', ({ payload }) => { const p = Number(payload); if (p > r.progress && p <= 1) r.progress = Math.round(p * 1000) / 1000; });
        const nav = await page.send('Page.navigate', { url: `http://127.0.0.1:${this.port}/templates/${r.templateId}/template.html` });
        if (nav.errorText) throw new Error('The template page could not be opened');
        for (let i = 0; ; i++) {
          if (await page.evaluate('location.href !== "about:blank" && document.readyState !== "loading" && !!window.Template').catch(() => false)) break;
          if (i > 300) throw new Error('The template did not start');
          await new Promise((ok) => setTimeout(ok, 50));
        }
        return page.evaluate(`(${renderInPage})(${JSON.stringify({ values: this.pageValues(r), format: r.format, locale: r.locale, upload: `/api/internal/renders/${r.id}` })})`);
      });
      const file = path.join(this.dir, `${r.id}.mp4`);
      fs.renameSync(`${file}.part`, file);
      this.end(r, { status: 'done', progress: 1, issues, file: { size: fs.statSync(file).size, type: info.mime, seconds: info.seconds, frames: info.frames, fps: info.fps, width: info.width, height: info.height, audio: info.audio } });
    } catch (e) {
      fs.rmSync(path.join(this.dir, `${r.id}.mp4.part`), { force: true });
      if (e.code === 'CANCELLED') this.end(r, { status: 'cancelled' });
      else this.end(r, { status: 'failed', error: String(e.message ?? e).replace(/^(Uncaught )?\w*Error: /, '').slice(0, 300) });
    } finally { clearTimeout(timer); }
  }
  pageValues(r) {
    const { slots } = this.catalog.get(r.templateId);
    return Object.fromEntries(Object.entries(r.values).map(([id, v]) => [id, typeof v === 'string' && v.startsWith('asset:') && ['image', 'audio'].includes(slots.get(id)?.type) ? `../../api/assets/${v.slice(6)}/file` : v]));
  }
  end(r, change) {
    Object.assign(r, change, { finishedAt: new Date().toISOString() }); this.store.save(r);
    if (r.webhook && !this.stopped) this.notify(r);
  }
  // The outcome is saved only while this server runs. Without one, the next start calls again.
  notify(r) {
    deliver(r.webhook.url, { event: `render.${r.status}`, render: this.view(r) }, { allowed: this.config.webhookHosts, secret: this.config.webhookSecret, delays: this.config.webhookDelays })
      .then((result) => { if (this.stopped) return; Object.assign(r.webhook, result); this.store.save(r); }).catch((e) => console.error(e));
  }

  async receive(id, req) {
    if (!this.active.has(id)) throw missing('Render');
    await pipeline(limited(req, MAX_FILE), fs.createWriteStream(path.join(this.dir, `${id}.mp4.part`)));
  }
  async stop() { this.stopped = true; for (const c of this.active.values()) c.abort(new Error('The server stopped before this render finished')); await this.chrome?.close(); await Promise.all(this.runs); }
}
