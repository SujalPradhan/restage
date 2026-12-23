// Proves the comparison tells right from wrong, using a reference video made from the fixture itself.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { launch, serve, TMP } from './lib/browser.mjs';
import { compare, line, verdict } from './fidelity.mjs';

const mounts = { 'templates/probe/': fileURLToPath(new URL('./fixtures/probe/', import.meta.url)) }, c = { id: 'probe', values: {} };
let dir, reference;
before(async () => {
  dir = fs.mkdtempSync(path.join(TMP, 'fidelity-')); reference = path.join(dir, 'ref.mp4');
  const site = await serve({ mounts }), browser = await launch();
  try {
    const page = await browser.page({ width: 480, height: 270 }); await page.goto(site.url('templates/probe/template.html')); await page.eval(async () => { window.T = await window.Template; });
    const ff = spawn('ffmpeg', ['-v', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-r', '60000/1001', '-i', '-', '-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', reference], { stdio: ['pipe', 'inherit', 'inherit'] });
    for (let n = 0; n < 239; n++) { const b = await page.eval((t) => { T.seek(t); return T.canvas.toDataURL('image/jpeg', 0.95).split(',')[1]; }, (n * 1001) / 60000); if (!ff.stdin.write(Buffer.from(b, 'base64'))) await once(ff.stdin, 'drain'); }
    ff.stdin.end(); const [code] = await once(ff, 'close'); assert.equal(code, 0);
  } finally { await browser.close(); await site.close(); }
});
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const run = async (t, o = {}, k = c) => { const r = await compare(k, { reference, mounts, samples: 16, ...o }); t.diagnostic(line(r)); return r; };

test('the template that made the video passes', async (t) => { const r = await run(t); assert.ok(r.pass, r.fails.join('; ')); assert.ok(r.structure > 0.95 && r.edges > 0.95 && r.frames === 0 && r.moving > 5); });
test('6 frames late fails, for the right reason', async (t) => { const r = await run(t, { fault: 'late' }); assert.equal(r.frames, 6); assert.ok(!r.pass); });
test('6 frames late in the template itself fails', async (t) => { const r = await run(t, { query: '?bug=shift6' }); assert.ok(!r.pass); assert.ok(r.late > 0.5); });
test('linear easing fails', async (t) => { const r = await run(t, { fault: 'linear' }); assert.ok(!r.pass && r.late > 0.3); });
test('a gentler curve fails', async (t) => { const r = await run(t, { query: '?bug=ease' }); assert.ok(!r.pass && r.late > 0.3); });
test('30 px to the right fails, even when only one object moved', async (t) => { const a = await run(t, { fault: 'moved' }); assert.ok(!a.pass); assert.equal(a.pixels, 30); assert.ok(!(await run(t, { query: '?bug=moved' })).pass); });
test('masks hide a difference, and hiding everything is not a pass', async (t) => {
  const other = { ...c, values: { legal: 'Different words here' } }; const legal = { box: [0, 960, 1920, 96] };
  const seen = await run(t, {}, other), hidden = await run(t, {}, { ...other, masks: [legal] }); assert.ok(hidden.edges > seen.edges && hidden.pass);
  assert.ok(!(await run(t, {}, { ...c, masks: [{ box: [0, 0, 1920, 1080] }] })).pass);
  assert.ok((await run(t, { fault: 'moved' }, { ...c, masks: [{ box: [0, 0, 1920, 1080], from: 0, to: 0.5 }] })).fails.length);
});
test('a few very wrong samples are not averaged away', () => {
  const good = { structure: 0.95, edges: 0.95, colour: 1, offset: 0, nudge: [0, 0] }, rows = [...Array(17).fill(good), ...Array(3).fill({ ...good, structure: 0.1 })];
  assert.ok(!verdict(rows).pass); assert.ok(verdict(Array(20).fill(good)).pass);
});

const originals = process.env.RESTAGE_ORIGINALS, cases = new URL('./fidelity/', import.meta.url);
for (const f of fs.readdirSync(cases)) {
  const k = JSON.parse(fs.readFileSync(new URL(f, cases), 'utf8')), file = path.join(originals ?? '', k.reference);
  const skip = !originals ? 'the original videos are not published; set RESTAGE_ORIGINALS to compare against them' : !fs.existsSync(file) && `RESTAGE_ORIGINALS has no ${k.reference}`;
  test(`${k.id} matches its original`, { skip }, async (t) => { const r = await compare(k, { reference: file, originals, samples: k.samples }); t.diagnostic(line(r)); assert.ok(r.pass, r.fails.join('; ')); });
}
