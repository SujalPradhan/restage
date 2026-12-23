// A person's path through the app on a static host under /restage/, with no server behind it.
// The host is a *.localhost name: a secure page, as on a public host, where the app does not look for a local server.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ROOT, serve, sleep, TMP } from './lib/browser.mjs';
import { canvasBytes, distance, frame, inspect, loudness, sides } from './lib/media.mjs';

if (!fs.existsSync(path.join(ROOT, 'web/index.html'))) test('journey', { skip: 'web/ does not exist yet' }, () => {});
const list = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/templates.json'), 'utf8'));
const SHOTS = path.join(TMP, 'journey');
let site, browser, page, home, dir;
const url = (rel) => site.url(rel).replace('127.0.0.1', 'restage.localhost');
before(async () => {
  fs.rmSync(SHOTS, { recursive: true, force: true }); dir = fs.mkdtempSync(path.join(TMP, 'journey-files-'));
  site = await serve(); home = url(''); browser = await launch(); page = await browser.page({ width: 1440, height: 900 });
});
after(async () => { await browser?.close(); await site?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const SCREEN = "document.querySelector('canvas.screen')", W = 320;
const size = () => page.eval(`(() => { const c = ${SCREEN}; return [c.width, c.height]; })()`);
// The preview once it has stopped changing.
async function picture() {
  const [w, h] = await size(), H = Math.round((W * h) / w); let last;
  for (let i = 0, same = 0; i < 60; i++) { const now = await canvasBytes(page, SCREEN, W, H); if (last && last.equals(now)) { if (++same === 3) return now; } else same = 0; last = now; await sleep(120); }
  throw new Error('the preview never settles');
}
const clean = () => { assert.deepEqual(page.problems(), []); assert.deepEqual(site.outside, []); assert.deepEqual(site.missing, []); };
const value = async (target) => page.on(await page.find(target), (e) => e.value);
const button = (name) => ({ role: 'button', name }), box = (name) => ({ role: 'textbox', name });
const pick = async (menu, item) => { await page.click(button(menu)); await page.click({ role: 'menuitemradio', name: item }); };
const group = async (name) => { const g = await page.find({ role: 'button', name: new RegExp(`^${name}`) }); if (await page.on(g, (e) => e.getAttribute('aria-expanded')) !== 'true') await page.click(g); };
const shot = (n) => page.shot(path.join(SHOTS, `${n}.png`));
const openTemplate = async (t) => { await page.goto(url('web/')); await page.click({ role: 'link', name: new RegExp(`^${t.name}`) }); await page.waitFor(`!!${SCREEN}`, { timeout: 25_000, what: 'the editor' }); return picture(); };

describe('lower third, start to finish', () => {
  let start, edited, saved, savedState; const NAME = 'Ada Quill', ROLE = 'Head of Signals';
  const t = list.find((x) => x.id === 'lower-third');
  test('the site root leads to the gallery and every template shows a picture', async () => {
    await page.goto(home); await page.waitFor("location.pathname === '/restage/web/'", { what: 'redirect from the root' });
    for (const x of list) await page.find({ role: 'link', name: new RegExp(x.name) }, { timeout: 25_000 });
    await page.waitFor("document.querySelectorAll('.card').length > 0 && !document.querySelector('.card.loading, .failed')", { timeout: 40_000, what: 'all cards to load' });
    const flat = await page.eval(() => [...document.querySelectorAll('.card canvas')].map((c) => { const o = document.createElement('canvas'); o.width = 32; o.height = 18; const x = o.getContext('2d'); x.drawImage(c, 0, 0, 32, 18); return new Set([...new Uint32Array(x.getImageData(0, 0, 32, 18).data.buffer)]).size; }));
    assert.equal(flat.length, list.length); flat.forEach((n, i) => assert.ok(n > 8, `card ${i} is blank`)); await shot('01-gallery'); clean();
  });
  test('open and edit text', async () => {
    start = await openTemplate(t); await page.fill(box('Name'), NAME); await page.fill(box('Role'), ROLE); edited = await picture();
    assert.ok(distance(start, edited) > 0.5); assert.equal(await value(box('Name')), NAME); await shot('02-edited'); clean();
  });
  test('undo and redo, by button and by keyboard', async () => {
    await page.click(button('Undo')); const one = await picture(); await page.click(button('Undo')); assert.equal(distance(await picture(), start), 0); assert.notEqual(await value(box('Name')), NAME);
    await page.click(button('Redo')); assert.equal(distance(await picture(), one), 0);
    await page.press('Meta+Shift+z'); assert.equal(distance(await picture(), edited), 0); await page.press('Meta+z'); assert.equal(distance(await picture(), one), 0); await page.press('Meta+Shift+z');
    assert.equal(await value(box('Role')), ROLE);
  });
  test('upload a picture, and refuse a file that is not one', async () => {
    const good = path.join(dir, 'mine.png'), bad = path.join(dir, 'notes.txt'); fs.writeFileSync(bad, 'hello'); fs.writeFileSync(good, Buffer.from(await page.eval(() => { const c = document.createElement('canvas'); c.width = 1600; c.height = 900; const x = c.getContext('2d'); x.fillStyle = '#d41fd0'; x.fillRect(0, 0, 1600, 900); return c.toDataURL().split(',')[1]; }), 'base64'));
    await group('Background and sound'); const file = { css: 'input[type=file][aria-label="Upload Background"]' };
    await page.upload(file, bad); await page.waitFor("/not a picture/i.test(document.body.innerText)", { what: 'a message about the wrong file' });
    await page.upload(file, good); await sleep(300); const now = await picture(), mid = (Math.floor(W * 90 * 0.3) * 1 + W * 0.8) | 0; assert.ok(now[mid * 3] > 180 && now[mid * 3 + 1] < 70 && now[mid * 3 + 2] > 180, `background is ${[...now.subarray(mid * 3, mid * 3 + 3)]}`); await shot('03-upload'); clean();
  });
  test('ask for a change in plain words, and for something impossible', async () => {
    const ask = box('Tell it what to change'), before = await picture();
    await page.click(ask); await page.type('change the role to Chief Tide Officer'); await page.press('Enter');
    await page.waitFor("document.querySelector('.reply')", { what: 'a reply' }); const after = await picture(); assert.ok(distance(before, after) > 0.05); await group('Speaker'); assert.match(await value(box('Role')), /^Chief Tide Officer$/i); await shot('04-prompt');
    await page.fill(ask, 'order me a pizza'); await page.press('Enter'); await sleep(500); assert.equal(distance(await picture(), after), 0); assert.ok((await page.eval(() => document.querySelector('.reply p')?.textContent ?? '')).length > 10); clean();
  });
  test('switch brand, language and format', async () => {
    const a = await picture(); await pick(/^Brand/, 'Ortavo'); const b = await picture(); assert.ok(distance(a, b) > 1); assert.equal(await value(box('Name')), NAME, 'the wording must survive a brand change');
    await pick(/^Language/, /^Arabic/); const c = await picture(); assert.ok(distance(b, c) > 0); await shot('05-arabic');
    await page.click({ role: 'radio', name: /Vertical/ }); await page.waitFor(`${SCREEN}.width === 1080 && ${SCREEN}.height === 1920`); await picture(); await shot('06-vertical'); clean();
    await pick(/^Language/, /^English/); await page.click({ role: 'radio', name: /Square/ }); await page.waitFor(`${SCREEN}.height === 1080 && ${SCREEN}.width === 1080`); await group('Speaker');
  });
  test('cause an overflow, find it from the checks, and clear it', async () => {
    await group('Speaker');
    await page.find(button('All good')); await page.fill(box('Name'), 'Leistungsbewertung und Unternehmensverantwortung '.repeat(12)); await page.click(button(/^\d+ to fix$/)); await shot('07-overflow'); await page.click(button(/^Name/));
    await page.waitFor("document.activeElement?.closest('[data-slot]')?.dataset.slot === 'name'", { what: 'focus on the field' });
    await page.click(button('Export')); await page.find(button('Go and fix')); await page.click(button('Go and fix'));
    await page.fill(box('Name'), NAME); await page.find(button('All good')); clean();
  });
  test('save a version, reload, and open it again', async () => {
    edited = await picture(); await page.click(button('Versions and history')); await page.fill(box('Version name'), 'Quill square'); await page.click(button('Save')); await page.find(button(/^Quill square/)); await page.press('Escape');
    await page.fill(box('Name'), 'Someone Else'); await picture(); await page.reload(); await page.waitFor(`!!${SCREEN}`, { timeout: 25_000 }); await picture(); assert.equal(await value(box('Name')), 'Someone Else', 'the draft must survive a reload');
    await page.goto(url('web/')); await page.click({ role: 'link', name: /Quill square/ }); await page.waitFor(`!!${SCREEN}`, { timeout: 25_000 }); saved = await picture();
    assert.equal(saved.length, edited.length); assert.equal(await value(box('Name')), NAME); assert.ok(distance(saved, edited) < 0.3, `the saved picture differs by ${distance(saved, edited)}`); await shot('08-reopened'); clean();
  });
  test('export, download, and find the edits in the file', async (tt) => {
    await group('Background and sound'); await page.click({ css: '[data-slot=music] .media' }); await page.click(button(/calm/i)); await group('Speaker'); saved = await picture();
    const time = await page.eval(() => Number(document.querySelector('.scrub').value)), length = await page.eval(() => Number(document.querySelector('.scrub').max));
    await page.click(button('Export')); await page.find(button('Download'), { timeout: 110_000 }); await shot('09-export'); const n = browser.downloads.length; await page.click(button('Download')); const d = await browser.download({ after: n });
    assert.match(d.name, /^lower-third-ortavo-en-us-1x1\.mp4$/); const i = inspect(d.path); tt.diagnostic(JSON.stringify(i));
    assert.deepEqual([i.codec, i.width, i.height], ['h264', 1080, 1080]); assert.equal(i.frames, Math.round(length * i.fps)); assert.ok(i.audio && Math.abs(i.audio.seconds - i.seconds) < 0.12); assert.ok(loudness(d.path) > 0.003);
    const got = frame(d.path, Math.round(time * i.fps), W, W); assert.ok(distance(got, saved) < 5, `${distance(got, saved)} from the preview`);
    await page.click(button('Done')); await page.fill(box('Name'), 'Zed Vole'); const other = await picture(), s = sides(got, saved, other); assert.ok(s.n > 60 && s.share > 0.93, `the edited name is not in the file: ${JSON.stringify(s)}`); clean();
  });
  test('the keyboard alone reaches the fields and plays the clip', async () => {
    await page.eval(() => { document.activeElement?.blur(); }); await page.press('Space'); await page.waitFor("document.querySelector('[aria-label=Pause]')", { what: 'playback' }); await sleep(400); await page.press('Space'); assert.ok(await page.eval(() => Number(document.querySelector('.scrub').value)) > 0);
    await page.press('/'); assert.equal(await page.eval(() => document.activeElement.getAttribute('aria-label')), 'Tell it what to change'); clean();
  });
});

for (const x of list) test(`${x.id}: opens, edits, switches everything and exports in the app`, { timeout: 280_000 }, async (t) => {
  page.reset(); site.missing.length = 0; const first = await openTemplate(x);
  const field = { css: '[data-slot] .input' }; await page.fill(field, 'QX ZEBRA'); assert.ok(distance(first, await picture()) > 0.02);
  for (const f of [/Square/, /Vertical/, /Landscape/]) { await page.click({ role: 'radio', name: f }); await picture(); await shot(`${x.id}-${String(f).replace(/\W/g, '')}`); }
  for (const b of ['Velquist', 'Numbrae']) { await pick(/^Brand/, b); await picture(); await shot(`${x.id}-${b}`); }
  for (const l of [/^German/, /^Japanese/, /^Hindi/, /^Arabic/]) { await pick(/^Language/, l); await picture(); await shot(`${x.id}-${String(l).replace(/\W/g, '')}`); }
  const now = await picture(), time = await page.eval(() => Number(document.querySelector('.scrub').value)), length = await page.eval(() => Number(document.querySelector('.scrub').max));
  const from = Date.now(); await page.click(button('Export')); if (await page.has(button('Export anyway'))) assert.fail(`export is blocked: ${await page.eval(() => document.querySelector('dialog').innerText)}`);
  await page.find(button('Download'), { timeout: 200_000 }); t.diagnostic(`exported ${length.toFixed(1)}s in ${((Date.now() - from) / 1000).toFixed(1)}s`);
  const n = browser.downloads.length; await page.click(button('Download')); const d = await browser.download({ after: n }), i = inspect(d.path);
  assert.deepEqual([i.width, i.height], [1920, 1080]); assert.equal(i.frames, Math.round(length * i.fps)); const gap = distance(frame(d.path, Math.round(time * i.fps), W, 180), now); assert.ok(gap < 6, `the file differs from the preview by ${gap}`);
  await page.click(button('Done')); clean();
});

describe('less usual paths', () => {
  const t = list.find((x) => x.id === 'lower-third'), short = async () => { page.reset(); site.missing.length = 0; await page.goto(url('web/')); await page.eval(() => localStorage.clear()); await openTemplate(t); };
  test('cancel an export, then make every format in one go', async () => {
    await short(); await page.click(button('Export')); await page.click(button('Cancel'), { timeout: 20_000 }); await page.waitFor("!document.querySelector('dialog[open]')", { what: 'the export to stop' });
    await page.click(button('More export choices')); await page.click({ role: 'menuitem', name: /^All formats/ }); await page.find(button('Download all'), { timeout: 150_000 }); await shot('10-all-formats');
    const n = browser.downloads.length; await page.click(button('Download all')); const d = await browser.download({ after: n }); assert.match(d.name, /\.zip$/);
    const out = fs.mkdtempSync(path.join(dir, 'zip-')); execFileSync('unzip', ['-q', d.path, '-d', out]);
    const sizes = fs.readdirSync(out).sort().map((f) => { const i = inspect(path.join(out, f)); return `${i.width}x${i.height} ${i.frames}`; }).sort(); assert.deepEqual(sizes, ['1080x1080 260', '1080x1920 260', '1920x1080 260']);
    await page.click(button('Done')); clean();
  });
  test('reset, delete a version, and take both back', async () => {
    await short(); const start = await picture(); await page.fill(box('Name'), 'Ada Quill'); const mine = await picture();
    await page.click(button('Versions and history')); await page.fill(box('Version name'), 'Keep me'); await page.click(button('Save')); await page.click(button('Delete Keep me')); await page.press('Escape'); assert.equal(await page.eval(() => JSON.parse(localStorage['restage.versions']).length), 0);
    await page.click({ css: '#toasts button' }); assert.equal(await page.eval(() => JSON.parse(localStorage['restage.versions']).length), 1);
    if (!await page.has(button('Reset to original'))) await page.click(button('Versions and history'));
    await page.click(button('Reset to original')); assert.equal(distance(await picture(), start), 0); await page.click(button('Undo')); assert.equal(distance(await picture(), mine), 0); clean();
  });
  for (const [what, key, value] of [
    ['a draft that is not JSON', 'draft.lower-third', '{broken'], ['a draft of the wrong shape', 'draft.lower-third', '[]'], ['a lost upload', 'draft.lower-third', '{"doc":{"e:background":"upload:lost"}}'],
    ['a draft with values that no longer exist', 'draft.lower-third', '{"doc":{"brand":"gone","locale":"xx","format":"4x5","e:nothing":1,"e:name":null},"entries":[],"index":7}'],
    ['versions that are not JSON', 'versions', '{broken'], ['versions of the wrong shape', 'versions', '{"a":1}'], ['an empty version', 'versions', '[null]'],
  ]) test(`the app survives ${what}`, async () => {
    page.reset(); site.missing.length = 0; await page.goto(url('web/')); await page.eval((k, v) => { localStorage.clear(); localStorage[`restage.${k}`] = v; }, key, value);
    try {
      await page.goto(url('web/?again')); assert.equal(await page.eval(() => document.querySelectorAll('.poster').length > 0 || document.querySelectorAll('a').length > 0), true, 'the gallery is empty');
      await openTemplate(t); assert.equal(await page.eval(() => document.querySelectorAll('[role=radio][aria-checked=true]').length), 1, 'no format is selected'); clean();
    } finally { await page.goto(url('web/')); await page.eval(() => localStorage.clear()); }
  });
  test('an unknown address shows the gallery', async () => { page.reset(); await page.goto(url('web/')); await page.goto(url('web/#/no-such-template')); await page.find({ role: 'link', name: new RegExp(`^${t.name}`) }); clean(); });
  test('a phone-sized window reaches every control', async () => {
    await page.resize(390, 844); try {
      await short(); assert.ok(await page.eval(() => document.documentElement.scrollWidth <= innerWidth), 'the page scrolls sideways'); await shot('11-phone');
      await page.fill(box('Name'), 'Ada Quill'); await picture(); await page.click({ role: 'radio', name: /Vertical/ }); await picture(); await pick(/^Brand/, 'Ortavo'); await pick(/^Language/, /^German/); await picture(); await shot('12-phone-edited');
      await page.click(button('Export')); await page.find(button('Download'), { timeout: 60_000 }); await page.click(button('Done')); clean();
    } finally { await page.resize(1440, 900); }
  });
});
