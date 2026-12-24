// Uploads kept in the browser: save, list, open, delete. The import runs in a worker.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { launch, serve } from './lib/browser.mjs';

let site, browser, page; before(async () => { site = await serve(); browser = await launch(); page = await browser.page(); await page.goto(site.url('library/index.json')); }); after(async () => { await browser?.close(); await site?.close(); });

test('an upload is read in a worker, kept, opened again and deleted', { timeout: 120_000 }, async () => {
  const r = await page.eval(async (base) => {
    const { importProject } = await import(`${base}import/index.js`), lib = await import(`${base}import/library.js`), made = [], W = window.Worker; window.Worker = class extends W { constructor(...a) { super(...a); made.push(a); } };
    const blob = await (await fetch(`${base}samples/product-launch.zip`)).blob(), steps = new Set(), pkg = await importProject([{ name: 'product-launch.zip', blob }], { onStep: (s) => steps.add(s.id) });
    await lib.saveImport(pkg, { thumb: 'data:image/png;base64,AA' }); const list = await lib.listImports(), back = await lib.loadImport(pkg.id);
    const sizes = (p) => Object.entries(p.media).map(([k, m]) => `${k}:${m.blob.size}`).join(), out = { workers: made.length, steps: steps.size, list: list.map((x) => [x.id === pkg.id, x.thumb, x.size > 0]), manifest: JSON.stringify(back.manifest) === JSON.stringify(pkg.manifest), media: sizes(back) === sizes(pkg) && sizes(back) };
    await lib.deleteImport(pkg.id); out.after = (await lib.listImports()).length; out.gone = await lib.loadImport(pkg.id).catch((e) => `${e.name} ${e.code}`);
    navigator.storage.estimate = async () => ({ quota: 10, usage: 0 }); out.full = await lib.saveImport(pkg).catch((e) => `${e.name} ${e.code}`); out.kept = (await lib.listImports()).length;
    out.bad = await importProject([{ name: 'a.aep', blob: new Blob(['junk']) }]).catch((e) => e.name); return out;
  }, site.prefix);
  assert.equal(r.workers, 1); assert.ok(r.steps >= 5); assert.deepEqual(r.list, [[true, 'data:image/png;base64,AA', true]]); assert.ok(r.manifest); assert.ok(r.media); assert.equal(r.after, 0);
  assert.equal(r.gone, 'ImportError not-found'); assert.equal(r.full, 'ImportError storage-full'); assert.equal(r.kept, 0); assert.equal(r.bad, 'ImportError'); assert.deepEqual([...page.exceptions, ...page.consoleErrors], []);
});
test('takes a plain File, { blob } and { bytes }, with the worker and without', { timeout: 120_000 }, async () => {
  const r = await page.eval(async (base) => {
    const { importProject } = await import(`${base}import/index.js`), blob = await (await fetch(`${base}samples/product-launch.zip`)).blob(), name = 'product-launch.zip', bytes = new Uint8Array(await blob.arrayBuffer()), file = new File([blob], name), out = [];
    for (const f of [file, { name, blob }, { name, bytes }]) for (const worker of [true, false]) out.push(await importProject([f], { worker }).then((p) => p.manifest.slots.length, (e) => `${e.name}: ${e.message}`));
    return { out, method: typeof file.bytes };
  }, site.prefix);
  assert.ok(r.out[0] > 5, String(r.out[0])); assert.deepEqual(r.out, Array(6).fill(r.out[0]));
});
