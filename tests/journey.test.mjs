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
  test('the homepage walkthrough plays on demand and stops on close', async () => {
    await page.goto(home); await page.find(button('Watch demo'));
    assert.equal(await page.eval("!!document.querySelector('video')"), false);
    await page.click(button('Watch demo'));
    await page.waitFor("document.querySelector('dialog video')?.currentTime > 0.2");
    assert.ok(await page.eval(() => { const v = document.querySelector('dialog video'); return v.controls && !v.muted && v.currentSrc.endsWith('/docs/walkthrough.mp4'); }));
    await page.press('Escape'); await page.waitFor("!document.querySelector('dialog')");
    assert.equal(await page.eval('document.activeElement.textContent'), 'Watch demo'); clean();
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

describe('nothing is lost or said wrongly', () => {
  const t = list.find((x) => x.id === 'lower-third'), toast = () => page.eval(() => document.querySelector('.toast')?.innerText ?? ''), hex = { css: '[data-slot=box1] .hex' }, sheetText = () => page.eval(() => document.querySelector('dialog[open]')?.innerText ?? '');
  const begin = async (x = t, clear = true) => { page.reset(); site.missing.length = 0; await page.goto(url('web/')); if (clear) await page.eval(() => localStorage.clear()); return openTemplate(x); };
  const doc = (id = t.id) => page.eval((k) => JSON.parse(localStorage[`restage.draft.${k}`]).doc, id), playing = () => page.eval(() => !!document.querySelector('.transport [aria-label=Pause]'));
  const drop = (color) => page.eval(async (c) => {
    const k = document.createElement('canvas'); k.width = 640; k.height = 360; const x = k.getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, 640, 360);
    const file = new File([await new Promise((ok) => k.toBlob(ok))], 'mine.png', { type: 'image/png' }), d = new DataTransfer(); d.items.add(file); document.querySelector('.stage-wrap').dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true }));
  }, color);
  const scrub = (v) => page.eval((s) => { const e = document.querySelector('.scrub'); e.value = s; e.dispatchEvent(new Event('input', { bubbles: true })); }, v);

  test('a new brand keeps pictures and wording, and says which colours it replaced', async () => {
    await begin(); await page.fill(box('Name'), 'Ada Quill'); await drop('#d41fd0'); await page.waitFor("!!document.querySelector('[data-slot=background] .name')?.textContent.includes('mine')", { what: 'the dropped picture' });
    await group('Colours'); await page.fill(hex, '#ff0000'); await page.press('Tab'); await picture(); const before = await doc(); assert.equal(before['e:box1'], '#ff0000');
    await pick(/^Brand/, 'Ortavo'); const after = await doc(); assert.equal(after['e:background'], before['e:background']); assert.equal(after['e:name'], 'Ada Quill'); assert.equal(after['e:box1'], undefined);
    assert.match(await toast(), /replaced your Name bar\..*Your pictures stayed/s); await shot('20-brand'); await page.click({ css: '.toast .btn' }); assert.deepEqual(await doc(), before);
    await page.click(button(/^Brand/)); await page.find({ role: 'menuitemradio', name: 'Template default' }); await page.press('Escape'); clean();
  });
  test('all brands exports the version on screen as it is', async () => {
    await begin(); await pick(/^Brand/, 'Ortavo'); await group('Colours'); await page.fill(hex, '#ff0000'); await page.press('Tab'); await picture(); const file = async (name) => { const n = browser.downloads.length; await page.click(button(name)); const d = await browser.download({ after: n }); return frame(d.path, Math.round(2.2 * inspect(d.path).fps), W, 180); };
    await page.click(button('Export')); await page.find(button('Download'), { timeout: 60_000 }); const shown = await file('Download'); await page.click(button('Done'));
    await page.click(button('More export choices')); await page.click({ role: 'menuitem', name: /^All brands/ }); await page.find(button('Download all'), { timeout: 120_000 });
    const same = distance(await file('Download Ortavo'), shown), other = distance(await file('Download Numbrae'), shown); assert.ok(same < 0.5 && other > 2, `Ortavo differs by ${same}, Numbrae by ${other}`); await page.click(button('Done')); clean();
  });
  test('all languages names the wording that is still in English', async () => {
    await begin(); await page.fill(box('Role'), 'Head of Signals'); await picture(); const all = async () => { await page.click(button('More export choices')); await page.click({ role: 'menuitem', name: /^All languages/ }); await page.find(button('Export anyway'), { timeout: 20_000 }); };
    await all(); assert.match(await sheetText(), /still in English/); assert.equal((await sheetText()).match(/^(German|French|Spanish|Japanese|Arabic|Hindi): Role$/gm)?.length, 6); await shot('21-languages');
    await page.click(button('Go and fix')); assert.match(await page.eval(() => document.querySelector('.choose').innerText), /German/); assert.equal(await page.eval(() => document.activeElement.closest('[data-slot]')?.dataset.slot), 'role');
    await page.fill(box('Role'), 'Leitung Signale'); await all(); assert.doesNotMatch(await sheetText(), /German:/); await page.click(button('Export anyway')); await page.find(button('Download all'), { timeout: 150_000 });
    assert.equal((await sheetText()).match(/Still in English: Role/g)?.length, 5); await page.click(button('Done')); clean();
  });
  test('opening a saved version can be undone, from the editor and from the gallery', async () => {
    await begin(); const save = async () => { await page.click(button('Versions and history')); await page.fill(box('Version name'), 'V one'); await page.click(button('Save')); };
    await page.fill(box('Name'), 'Version One'); await save(); await page.press('Escape'); await page.fill(box('Name'), 'Unsaved Work'); await page.fill(box('Role'), 'Also Unsaved'); await picture(); const mine = await doc();
    await page.click(button('Versions and history')); await page.click(button(/^V one/)); assert.equal(await value(box('Name')), 'Version One'); assert.match(await toast(), /Opened V one/); await page.click({ css: '.cap [aria-label=Undo]' }); assert.deepEqual(await doc(), mine);
    await page.goto(url('web/')); await page.click({ role: 'link', name: /V one/ }); await page.waitFor(`!!${SCREEN}`, { timeout: 25_000 }); await picture(); assert.equal(await value(box('Name')), 'Version One'); await page.click({ css: '.toast .btn' }); assert.deepEqual(await doc(), mine); clean();
  });
  test('a dropped picture goes to the scene on screen', async () => {
    const x = list.find((y) => y.id === 'product-promo'); if (!x) return; await begin(x);
    for (const [at, slot] of [[6.5, 'product2.image'], [15, 'product3.image'], [2, 'product1.image'], [20, 'product4.image']]) { await scrub(at); await sleep(150); const had = (await doc(x.id))[`e:${slot}`]; await drop('#22aa44'); await page.waitFor((k, h) => { const v = JSON.parse(localStorage['restage.draft.product-promo']).doc[`e:${k}`]; return v && v !== h; }, { args: [slot, had], what: `${slot} at ${at} s` }); }
    assert.deepEqual(Object.keys(await doc(x.id)).filter((k) => k.startsWith('e:')).sort(), ['e:product1.image', 'e:product2.image', 'e:product3.image', 'e:product4.image']); clean();
  });
  test('Space plays after a choice or a scrub, and types a space in a field', async () => {
    await begin(); const tap = async (what) => { await page.press('Space'); await sleep(150); assert.ok(await playing(), `Space does not play after ${what}`); await page.press('Space'); await sleep(100); assert.ok(!await playing(), `Space does not pause after ${what}`); };
    await pick(/^Brand/, 'Ortavo'); await sleep(250); await tap('a brand'); await pick(/^Language/, /^German/); await sleep(250); await tap('a language'); await page.click({ role: 'radio', name: /Square/ }); await tap('a format'); await page.click({ css: '.scrub' }); await tap('scrubbing');
    await page.click(box('Name')); await page.press('Space'); assert.ok(!await playing()); 
    await page.eval(() => document.querySelector('.scrub').focus()); await page.press('Tab'); assert.equal(await page.eval(() => document.activeElement.getAttribute('aria-label')), 'Compare with the original'); await page.press('Space'); await page.find({ css: 'dialog[open]' }); assert.ok(!await playing(), 'a button reached with Tab keeps Space'); clean();
  });
  test('an undone colour stays undone', async () => { await begin(); await group('Colours'); const was = await value(hex); await page.click(hex); await page.press('Meta+a'); await page.type('#ff0000'); assert.equal((await doc())['e:box1'], '#ff0000'); await page.press('Meta+z'); assert.equal(await value(hex), was); await page.press('Tab'); assert.equal((await doc())['e:box1'], undefined); assert.equal(await value(hex), was); clean(); });
  test('the moving line is on screen while it is edited', async () => { await begin(); await group('Colours'); await page.fill({ css: '[data-slot=stroke] .hex' }, '#00ff00'); await sleep(600); const at = await page.eval(() => Number(document.querySelector('.scrub').value)); assert.ok(Math.abs(at - 0.8) < 0.05, `${at} s`); const a = await picture(); await page.fill({ css: '[data-slot=stroke] .hex' }, '#ff0000'); assert.ok(distance(a, await picture()) > 0.02); clean(); });
  test('full storage is said, and goes away once there is room', async () => {
    await begin(); await page.eval(() => { window.__set = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }; }); await page.fill(box('Name'), 'Not Kept'); assert.match(await toast(), /not being saved/); assert.ok(await page.has({ css: '.notice[data-level=error]' })); await shot('22-full');
    await page.eval(() => { Storage.prototype.setItem = window.__set; }); await page.fill(box('Name'), 'Kept'); assert.ok(!await page.has({ css: '.notice[data-level=error]' })); clean();
  });
  test('the keyboard goes into Checks and Versions', async () => {
    await begin(); await page.fill(box('Name'), ''); await page.find(button('1 to fix'));
    for (const css of ['.checks', '[aria-label="Versions and history"]']) { await page.eval(() => document.querySelector('.ask input').focus()); await page.press('Tab'); await page.eval((c) => document.querySelector(c).focus(), css); await page.press('Enter'); await page.waitFor("document.querySelector(':popover-open')?.contains(document.activeElement)", { what: `focus inside ${css}` }); assert.match(await page.eval(() => document.activeElement.tagName), /BUTTON|INPUT/); await page.press('Escape'); }
    clean();
  });
  test('an empty required line stops the export, and the counts agree', async () => {
    await begin(list.find((x) => x.id === 'product-promo') ?? t); const legal = list.some((x) => x.id === 'product-promo'); await group(legal ? 'Brand and legal' : 'Speaker'); await page.fill(box(legal ? 'Legal line' : 'Name'), ''); await page.find(button('1 to fix')); assert.deepEqual(await page.eval(() => [...document.querySelectorAll('.flag')].filter((e) => !e.hidden).map((e) => e.textContent)), ['1']);
    await page.click(button('Export')); await page.find(button('Go and fix'), { timeout: 20_000 }); assert.match(await sheetText(), /is empty/); assert.ok(!await page.has(button('Export anyway'))); await shot('23-empty'); await page.click(button('Go and fix')); assert.match(await page.eval(() => document.activeElement.closest('[data-slot]')?.dataset.slot), /legal|name/); clean();
  });
  test('export works after the connection is lost', async () => {
    await begin(); await group('Background and sound'); await page.click({ css: '[data-slot=music] .media' }); await page.click(button(/calm/i)); await picture(); await sleep(1500);
    site.rules.push({ match: /./, status: 503 }); try { await page.click(button('Export')); await page.find(button('Download'), { timeout: 60_000 }); assert.deepEqual(page.problems(), []); await page.click(button('Done')); } finally { site.rules.length = 0; }
  });
  test('a request means the open scene, and otherwise asks which one', async () => {
    const x = list.find((y) => y.id === 'product-promo'); if (!x) return; await begin(x); const ask = box('Tell it what to change'), edits = async () => Object.keys(await doc(x.id)).filter((k) => k.startsWith('e:'));
    await group('Product 3'); await page.fill(ask, 'change the title to Tide Lamp'); await page.press('Enter'); await page.waitFor("document.querySelector('.reply')", { what: 'a reply' }); assert.deepEqual(await edits(), ['e:product3.title']);
    await page.click(button('Undo')); await page.click(button(/^Product 3$/)); await page.fill(ask, 'change the title to Tide Lamp'); await page.press('Enter'); await page.find({ css: '.talk .idea' }); assert.deepEqual(await edits(), []); await shot('25-which');
    const offered = await page.eval(() => [...document.querySelectorAll('.talk .idea')].map((e) => e.textContent)); assert.ok(offered.length >= 2, offered.join()); await page.click({ css: '.talk .idea', nth: 1 }); await sleep(400); assert.equal((await edits()).length, 1); clean();
  });
  test('no file names of the project itself are shown', () => { for (const x of list) assert.doesNotMatch(JSON.stringify(JSON.parse(fs.readFileSync(path.join(ROOT, `templates/${x.id}/manifest.json`), 'utf8')).source.notes), /\w\.(py|js|mjs|json|html)\b/); });
});

// The language model is on the local server, so these answer in its place on 127.0.0.1.
describe('requests to the language model', () => {
  const t = list.find((x) => x.id === 'lower-third'); let answer, asked, stopAi;
  before(async () => {
    const here = async (d) => {
      if (d.method !== 'Fetch.requestPaused') return; const { requestId, request } = d.params, p = new URL(request.url).pathname, json = (o, code = 200) => page.cdp('Fetch.fulfillRequest', { requestId, responseCode: code, responseHeaders: [{ name: 'content-type', value: 'application/json' }, { name: 'x-restage-api', value: '1' }], body: Buffer.from(JSON.stringify(o)).toString('base64') }).catch(() => {});
      if (p.endsWith('/api/health')) return json({ ok: true, ai: true, render: false, originals: [] });
      if (p.endsWith('/api/interpret')) { const b = JSON.parse(request.postData); asked.push(b); const a = answer(b); await sleep(a.wait ?? 0); return json(a.body); }
      if (request.method === 'HEAD') return json({});
      return page.cdp('Fetch.continueRequest', { requestId });
    };
    browser.handlers.add(here); await page.cdp('Fetch.enable', { patterns: [{ urlPattern: '*/api/*' }, { urlPattern: '*/restage/web/*' }] }); stopAi = async () => { browser.handlers.delete(here); await page.cdp('Fetch.disable'); };
  });
  after(() => stopAi?.());
  const ask = box('Tell it what to change'), replyText = () => page.eval(() => document.querySelector('.reply p')?.textContent ?? '');
  const begin = async () => { asked = []; page.reset(); await page.goto(site.url('web/')); await page.eval(() => localStorage.clear()); await page.goto(site.url(`web/?ai#/${t.id}`)); await page.waitFor(`!!${SCREEN}`, { timeout: 25_000 }); await picture(); };
  test('a second request replaces the first, and only the button cancels', async () => {
    await begin(); answer = (b) => ({ wait: /slow/.test(b.prompt) ? 1500 : 100, body: { values: { name: /slow/.test(b.prompt) ? 'FIRST' : 'SECOND' }, reply: 'Name changed.', understood: true } });
    await page.fill(ask, 'slow name'); await page.press('Enter'); await sleep(300); await page.fill(ask, 'quick name'); await page.press('Enter'); await page.waitFor("document.querySelector('.reply')", { what: 'the second answer' }); await sleep(1700);
    assert.equal(await value(box('Name')), 'SECOND'); assert.equal(asked.length, 2); assert.equal(asked[0].focus, 'speaker'); assert.equal(await page.eval(() => JSON.parse(localStorage['restage.draft.lower-third']).entries.length), 1);
    await page.fill(ask, 'slow again'); await page.press('Enter'); await sleep(200); await page.press('Enter'); await sleep(100); assert.equal(asked.length, 3); await page.click(button('Cancel request')); await sleep(1600); assert.equal(await value(box('Name')), 'SECOND'); assert.ok(await page.has(button('Make the change'))); assert.deepEqual(page.problems(), []);
  });
  test('an edit made while it works is kept, and the reply says so', async () => {
    await begin(); answer = () => ({ wait: 900, body: { values: { name: 'FROM AI', role: 'FROM AI' }, reply: 'The name and role are now FROM AI.', understood: true } });
    await page.fill(ask, 'rewrite both'); await page.press('Enter'); await sleep(200); await page.fill(box('Name'), 'Mine'); await page.waitFor("document.querySelector('.reply')", { what: 'the answer' });
    assert.equal(await value(box('Name')), 'Mine'); assert.equal(await value(box('Role')), 'FROM AI'); assert.match(await replyText(), /^Changed Role\. You edited Name in the meantime/); assert.deepEqual(page.problems(), []);
  });
  test('a question comes with buttons that finish the request', async () => {
    await begin(); answer = (b) => ({ body: /^make/.test(b.prompt) ? { values: { role: 'Picked' }, reply: 'Done.', understood: true } : { values: {}, understood: false, reply: 'Which one do you mean?', choices: [{ label: 'Name', prompt: 'make the name Picked' }, { label: 'Role', prompt: 'make the role Picked' }] } });
    await page.fill(ask, 'change it'); await page.press('Enter'); await page.find(button('Role')); await shot('24-choices'); await page.click(button('Role')); await page.waitFor("document.querySelector('[data-slot=role] .input').value === 'Picked'", { what: 'the choice' }); assert.equal(asked.at(-1).prompt, 'make the role Picked'); assert.deepEqual(page.problems(), []);
  });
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
      await page.goto(url('web/?again')); await page.waitFor((n) => document.querySelectorAll('.poster').length === n, { args: [list.length], timeout: 5000, what: 'the gallery' });
      await openTemplate(t); assert.equal(await page.eval(() => document.querySelectorAll('[role=radio][aria-checked=true]').length), 1, 'no format is selected'); clean();
    } finally { await page.goto(url('web/')); await page.eval(() => localStorage.clear()); }
  });
  test('an unknown address shows the gallery', async () => { page.reset(); await page.goto(url('web/')); await page.goto(url('web/#/no-such-template')); await page.find({ role: 'link', name: new RegExp(`^${t.name}`) }); clean(); });
  test('a phone-sized window reaches every control', async () => {
    await page.resize(390, 844); try {
      await short(); assert.ok(await page.eval(() => document.documentElement.scrollWidth <= innerWidth), 'the page scrolls sideways'); await shot('11-phone');
      await page.fill(box('Name'), 'Ada Quill'); await picture(); await page.click(button('Undo')); await page.click(button('Redo')); assert.equal(await value(box('Name')), 'Ada Quill'); await page.click({ role: 'radio', name: /Vertical/ }); await picture(); await pick(/^Brand/, 'Ortavo'); await pick(/^Language/, /^German/); await picture(); await shot('12-phone-edited');
      await page.click(button('Export')); await page.find(button('Download'), { timeout: 60_000 }); await page.click(button('Done')); clean();
    } finally { await page.resize(1440, 900); }
  });
});
