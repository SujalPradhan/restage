// Time to draw one frame in a normal browser window. RESTAGE_FRAME_MS changes the budget (median, default 16). RESTAGE_TEMPLATES=a,b limits the run.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, ROOT, serve } from './lib/browser.mjs';
import { drawCost, FORMATS, openTemplate } from './lib/template-checks.mjs';

const l = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/templates.json'), 'utf8')), ids = process.env.RESTAGE_TEMPLATES?.split(',') ?? (l.templates ?? l).map((t) => t.id ?? t);
const BUDGET = Number(process.env.RESTAGE_FRAME_MS ?? 16);
let site, browser, page;
before(async () => { site = await serve({ mounts: { 'templates/probe/': fileURLToPath(new URL('./fixtures/probe/', import.meta.url)) } }); browser = await launch(); page = await browser.page(); });
after(async () => { await browser?.close(); await site?.close(); });

test('a slow template is caught', async () => { await openTemplate(page, site, 'probe', '?bug=slow'); assert.ok((await drawCost(page, '16x9')).median > BUDGET); });
test('a plain template passes', async () => { await openTemplate(page, site, 'probe'); assert.ok((await drawCost(page, '16x9')).median <= BUDGET); });
for (const id of ids) test(`${id} draws a frame within ${BUDGET} ms`, async (t) => {
  await openTemplate(page, site, id); const over = [];
  for (const f of FORMATS) { const c = await drawCost(page, f); t.diagnostic(`${id} ${f}: median ${c.median.toFixed(1)}, p95 ${c.p95.toFixed(1)}, max ${c.max.toFixed(1)} ms`); if (c.median > BUDGET) over.push(`${f} median ${c.median.toFixed(1)} ms`); }
  assert.deepEqual(over, []);
});
