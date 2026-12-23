// The helper is judged first: every other suite trusts it.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launch, serve, TMP } from './browser.mjs';

let site, browser, page, dir;
before(async () => {
  dir = fs.mkdtempSync(path.join(TMP, 'fixture-'));
  fs.writeFileSync(path.join(dir, 'Case.js'), 'window.cased = 1');
  fs.writeFileSync(path.join(dir, 'up.txt'), 'hello');
  fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><title>x</title><body style="margin:0;height:3000px">
    <button id=b1 onclick="window.a=(window.a||0)+1" aria-label="Send it">x</button>
    <button id=b2 style="position:absolute;top:100px;left:0" onclick="window.b=1">Covered</button><div style="position:absolute;top:90px;left:0;width:200px;height:60px;background:red"></div>
    <button style="position:absolute;top:2500px" onclick="window.far=1">Far</button>
    <button disabled style="position:absolute;top:200px">Off</button>
    <label style="position:absolute;top:300px">Title <input id=t oninput="window.typed=this.value"></label>
    <input id=f type=file onchange="this.files[0].text().then(x=>window.file=x)" hidden>
    <a style="position:absolute;top:400px" download="out.txt" href="data:text/plain,abc">Save</a>
    <script>addEventListener('keydown',e=>{if(e.metaKey&&e.key==='z')window.undo=1})</script>`);
  site = await serve({ mounts: { 'fx/': dir } });
  browser = await launch();
  page = await browser.page();
  await page.goto(site.url('fx/'));
});
after(async () => { await browser?.close(); await site?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('clicks by role and accessible name, scrolling when needed', async () => {
  await page.click({ role: 'button', name: 'Send it' });
  await page.click({ role: 'button', name: /far/i });
  assert.deepEqual(await page.eval(() => [window.a, window.far]), [1, 1]);
});
test('refuses covered and disabled controls', async () => {
  await assert.rejects(page.click({ role: 'button', name: 'Covered' }, { timeout: 500 }), /covered by div/);
  await assert.rejects(page.click({ role: 'button', name: 'Off' }, { timeout: 500 }), /disabled/);
  assert.equal(await page.eval(() => window.b ?? null), null);
});
test('typing, shortcuts, uploads and downloads', async () => {
  await page.fill({ role: 'textbox', name: 'Title' }, 'नमस्ते مرحبا');
  assert.equal(await page.eval(() => window.typed), 'नमस्ते مرحبا');
  await page.fill({ role: 'textbox', name: 'Title' }, 'two');
  assert.equal(await page.eval(() => window.typed), 'two');
  await page.press('Meta+z');
  assert.equal(await page.eval(() => window.undo), 1);
  await page.upload('#f', path.join(dir, 'up.txt'));
  await page.waitFor("window.file === 'hello'");
  await page.click({ role: 'link', name: 'Save' });
  const d = await browser.download({ after: 0 });
  assert.equal(d.name, 'out.txt'); assert.equal(fs.readFileSync(d.path, 'utf8'), 'abc');
});
test('records exceptions, console errors, bad requests and paths outside the prefix', async () => {
  page.reset();
  await page.eval(() => { setTimeout(() => { throw new Error('boom'); }); console.error('bad thing'); return Promise.allSettled([fetch('nope.json'), fetch('/engine/core.js')]); });
  await page.waitFor('true'); await new Promise((r) => setTimeout(r, 100));
  const p = page.problems().join('\n');
  assert.match(p, /exception: .*boom/); assert.match(p, /console: bad thing/); assert.match(p, /404 .*nope\.json/);
  assert.deepEqual(site.outside, ['GET /engine/core.js']);
});
test('is case-sensitive and supports ranges like a static host', async () => {
  assert.equal((await fetch(site.url('fonts/lato-bold.ttf'))).status, 404);
  assert.equal((await fetch(site.url('fonts/Lato-Bold.ttf'))).status, 200);
  assert.equal((await fetch(site.url('../BRIEF.md'))).status, 404);
  assert.equal((await fetch(site.url('..%2fBRIEF.md'))).status, 404);
  assert.equal((await fetch(site.url('api/health'))).status, 404);
  const r = await fetch(site.url('fonts/Lato-Bold.ttf'), { headers: { range: 'bytes=0-3' } });
  assert.equal(r.status, 206); assert.equal((await r.arrayBuffer()).byteLength, 4);
});
test('a hang is reported, not waited on', async () => {
  await assert.rejects(page.evalFor(800, () => { for (;;); }), /timed out/);
  assert.equal(await page.eval(() => 1 + 1), 2);
});
