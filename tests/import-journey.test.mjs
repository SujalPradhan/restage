// A person uploads a project of their own, edits it, exports it and deletes it, on a static host with no server behind it.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launch, ROOT, serve, sleep, STEADY, TMP } from './lib/browser.mjs';
import { canvasBytes, distance, frame, inspect, loudness, sides } from './lib/media.mjs';

const SHOTS = path.join(TMP, 'import-journey'), sample = (n) => path.join(ROOT, 'samples', n), picturesOf = (n) => path.join(ROOT, 'library', n);
const SCREEN = "document.querySelector('canvas.screen')", W = 320;
let site, browser, page, dir;
const url = (rel) => site.url(rel).replace('127.0.0.1', 'restage.localhost');
before(async () => {
  fs.rmSync(SHOTS, { recursive: true, force: true }); dir = fs.mkdtempSync(path.join(TMP, 'import-files-'));
  // RESTAGE_MOUNT=<path in the project>=<folder> serves other files in place of the project's, for trying the tests against broken code.
  const mounts = Object.fromEntries((process.env.RESTAGE_MOUNT ?? '').split(',').filter(Boolean).map((m) => m.split('=')));
  site = await serve({ mounts }); browser = await launch({ args: STEADY }); page = await browser.page({ width: 1440, height: 900 });
});
after(async () => { await browser?.close(); await site?.close(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

const button = (name) => ({ role: 'button', name }), box = (name) => ({ role: 'textbox', name });
const shot = (n) => page.shot(path.join(SHOTS, `${n}.png`)), text = (css) => page.eval((c) => document.querySelector(c)?.innerText ?? '', css);
const clean = (ignore = []) => { assert.deepEqual(page.problems({ ignore }), []); assert.deepEqual(site.outside, []); assert.deepEqual(site.missing, []); };
const size = () => page.eval(`(() => { const c = ${SCREEN}; return [c.width, c.height]; })()`);
// The preview once it has stopped changing.
async function picture() {
  const [w, h] = await size(), H = Math.round((W * h) / w); let last;
  for (let i = 0, same = 0; i < 80; i++) { const now = await canvasBytes(page, SCREEN, W, H); if (last && last.equals(now)) { if (++same === 3) return now; } else same = 0; last = now; await sleep(120); }
  throw new Error('the preview never settles');
}
const goTo = (t) => page.eval((v) => { const e = document.querySelector('.scrub'); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, t);
const changed = async (from) => { for (let i = 0; i < 40; i++) { const now = await canvasBytes(page, SCREEN, W, Math.round(from.length / 3 / W)); if (distance(from, now) > 0.02) break; await sleep(100); } return picture(); };
const stage = (s, timeout = 30_000) => page.waitFor(`document.body.dataset.stage === '${s}'`, { timeout, what: `the screen "${s}"` }).catch(async (e) => { throw new Error(`${e.message}. The page says: ${(await page.eval('document.body.innerText')).slice(0, 600)}`); });
const chooser = { css: 'input[type=file][aria-label="Choose a file"]' };
const fresh = async () => { page.reset(); site.missing.length = 0; await page.goto(url('web/')); await page.eval(async () => { localStorage.clear(); for (const n of ['restage-imports', 'restage']) await new Promise((ok) => { const r = indexedDB.deleteDatabase(n); r.onsuccess = r.onerror = r.onblocked = ok; }); localStorage.setItem('restage.steps', 'off'); }); await page.goto('about:blank'); await page.goto(url('web/#/import')); await page.find(button('Choose a file')); };
const drop = (files, css = '.importer') => page.eval(async (list, c) => { const d = new DataTransfer(); for (const [name, at, type] of list) d.items.add(new File([await (await fetch(at)).blob()], name, { type })); const el = document.querySelector(c); for (const t of ['dragover', 'drop']) el.dispatchEvent(new DragEvent(t, { dataTransfer: d, bubbles: true, cancelable: true })); }, files, css);
const fields = () => page.eval(() => [...document.querySelectorAll('.field')].map((e) => ({ id: e.dataset.slot, label: e.querySelector('.rename').value, words: e.querySelector('small').textContent, on: e.querySelector('.tick').checked })));
const idle = () => sleep(500).then(() => page.waitFor("!document.querySelector('.importer.busy')", { timeout: 25_000, what: 'the change to be stored' }));
const slot = (id, css = '.input') => ({ css: `[data-slot=${JSON.stringify(id)}] ${css}` });
// Opens the group a field is in, then returns the way to it.
async function reach(id, css) {
  await page.waitFor((s) => !!document.querySelector(`[data-slot=${JSON.stringify(s)}]`), { args: [id], what: `the field ${id}` });
  const head = await page.eval((s) => { const g = document.querySelector(`[data-slot=${JSON.stringify(s)}]`).closest('.group')?.querySelector('.group-head'); return g?.getAttribute('aria-expanded') === 'false' ? g.id : null; }, id); if (head) { await page.click({ css: `#${head}` }); await sleep(400); }
  return slot(id, css);
}
const value = async (id, css) => page.on(await page.find(await reach(id, css), { hidden: true }), (e) => e.value), time = () => page.eval(() => Number(document.querySelector('.scrub').value));
const editor = async () => { await page.click(button('Open in the editor')); await page.waitFor("!!document.querySelector('.ask')", { timeout: 30_000, what: 'the editor' }); return picture(); };
const doc = () => page.eval(() => JSON.parse(localStorage[Object.keys(localStorage).find((k) => k.startsWith('restage.draft.import-'))]).doc);

describe('an After Effects project, start to finish', () => {
  let list, title, place, photo, accent, start, edited, saved, labels; const NAME = 'My headline';
  test('the gallery leads to the upload page', async () => {
    await fresh(); await page.goto(url('web/')); await page.click({ role: 'link', name: 'Upload your own project' }); await page.find(button('Choose a file')); const said = await text('.importer');
    for (const w of [/After Effects/, /Premiere Pro/, /Nothing leaves your computer/i, /Event promo/, /Product launch/, /Name title/]) assert.match(said, w); await shot('01-upload'); clean();
  });
  test('pick a file and watch every step', async () => {
    await page.eval(() => { window.__seen = []; new MutationObserver(() => { for (const li of document.querySelectorAll('.strip [data-step]')) { const s = `${li.dataset.step}:${li.dataset.state}`; if (!window.__seen.includes(s)) window.__seen.push(s); } }).observe(document.body, { subtree: true, childList: true, attributes: true }); });
    await page.upload(chooser, sample('event-promo.aep')); await stage('result'); const seen = await page.eval('window.__seen'); for (const s of ['open', 'read', 'layers', 'fields', 'media', 'fonts', 'preview']) assert.ok(seen.includes(`${s}:run`) && (seen.includes(`${s}:done`) || seen.includes(`${s}:warn`)), `${s} was not shown: ${seen}`);
    const strip = await text('.strip'); assert.match(strip, /21 layers/); assert.match(strip, /3 (compositions|scenes)/); list = await fields(); title = list.find((f) => /NIGHT\s*SIGNALS/.test(f.words)); place = list.find((f) => f.words === 'Harbour Hall, Pier 4'); accent = list.find((f) => f.words.toLowerCase() === '#ff5a3c'); assert.ok(title && place && accent, JSON.stringify(list)); await shot('02-result'); clean();
  });
  test('add the picture it asks for', async () => {
    await page.click({ role: 'tab', name: /^Files/ }); assert.match(await text('#tab-body'), /night-city\.jpg/); await page.click({ css: '.scrub' }); const before = await picture(); await shot('03-missing');
    await drop([['night-city.jpg', url('library/scenes/night-city.jpg'), 'image/jpeg']], '.asks li'); await page.waitFor("/Every file is here/.test(document.querySelector('#tab-body')?.innerText)", { timeout: 25_000, what: 'the file to be taken' });
    await stage('result'); await page.click({ css: '.scrub' }); assert.ok(distance(before, await picture()) > 1.5, 'the picture is not shown'); await shot('04-added'); clean();
  });
  test('untick one field and rename another', async () => {
    await page.click({ role: 'tab', name: /^Edit/ }); photo = (await fields()).find((f) => /night-city/.test(f.words) || /photo|picture|night/i.test(f.label)); assert.ok(photo, 'no picture field');
    await page.click(slot(place.id, '.tick')); await page.fill(slot(title.id, '.rename'), NAME); await page.press('Enter'); await idle(); const now = await fields(); assert.equal(now.find((f) => f.id === place.id).on, false); assert.equal(now.find((f) => f.id === title.id).label, NAME);
    await page.reload(); await stage('result'); const kept = await fields(); assert.equal(kept.find((f) => f.id === place.id).on, false, 'the tick is lost on reload'); assert.equal(kept.find((f) => f.id === title.id).label, NAME, 'the name is lost on reload'); clean();
  });
  test('show the layers of the project', async () => { await page.click({ css: '.transport [aria-label="Show the layers"]' }); const rows = await page.all({ role: 'treeitem' }); assert.ok(rows.length >= 12, String(rows.length)); await shot('05-layers'); await page.click({ css: '.transport [aria-label="Hide the layers"]' }); });
  test('open in the editor with the chosen fields', async () => {
    start = await editor(); assert.equal(await page.eval((i) => !!document.querySelector(`[data-slot=${JSON.stringify(i)}] .input`), place.id), false, 'the unticked field is offered'); assert.equal(await value(title.id), 'NIGHT\nSIGNALS'); labels = await page.eval(() => [...document.querySelectorAll('[data-slot] label')].map((e) => e.textContent)); assert.ok(labels.some((l) => l.includes(NAME)), labels.join()); await shot('06-editor'); clean();
  });
  test('an edit shows soon', async () => {
    await page.click(await reach(title.id)); await sleep(700); start = await picture(); const before = start; await page.fill(await reach(title.id), 'QUICK'); const from = Date.now(); let gap = 0; while (Date.now() - from < 5000 && gap < 1) { gap = distance(before, await canvasBytes(page, SCREEN, W, 180)); await sleep(20); }
    const ms = Date.now() - from; await page.press('Meta+z'); assert.ok(ms < 2000, `it took ${ms} ms`);
    for (let i = 0; i < 50 && distance(start, await canvasBytes(page, SCREEN, W, 180)) > 0.05; i++) await sleep(100); assert.ok(distance(start, await picture()) < 0.05, 'undo does not bring the picture back'); assert.equal(await value(title.id), 'NIGHT\nSIGNALS');
  });
  test('edit text, a colour and the picture', async () => {
    await page.fill(await reach(title.id), 'TIDE\nMUSIC'); const a = await changed(start); assert.ok(distance(start, a) > 1, 'the text does not change the video');
    await page.fill(await reach(accent.id, '.hex'), '#00c853'); await page.press('Tab'); const b = await changed(a); assert.ok(distance(a, b) > 0.3, 'the colour does not change the video');
    const input = await reach(photo.id, 'input[type=file]'); await page.upload(input, picturesOf('scenes/desk.jpg')); assert.ok(distance(b, await changed(b)) > 1, 'the picture does not change the video'); await goTo(5); edited = await picture(); await shot('07-edited'); clean();
  });
  test('undo and redo each step', async () => {
    await page.click(button('Undo')); await page.click(button('Undo')); await page.click(button('Undo')); await changed(edited); assert.equal(await value(title.id), 'NIGHT\nSIGNALS'); const back = await doc(); assert.deepEqual(Object.keys(back).filter((k) => k.startsWith('e:')), []); await page.click(await reach(title.id)); await sleep(700); assert.ok(distance(await picture(), start) < 0.05, 'the picture is not the first one');
    for (let i = 0; i < 3; i++) await page.click(button('Redo')); assert.equal(await value(title.id), 'TIDE\nMUSIC'); await sleep(1000); await goTo(5); assert.ok(distance(await picture(), edited) < 0.05, 'redo does not bring the edits back');
  });
  test('ask for a change in plain words', async () => { const was = await picture(); await page.fill(box('Tell it what to change'), `change ${NAME.toLowerCase()} to SEA NOISE`); await page.press('Enter'); await page.waitFor("document.querySelector('.reply')", { what: 'a reply' }); assert.match(await value(title.id), /^SEA NOISE$/i); assert.ok(distance(was, await changed(was)) > 0.5, 'the request does not change the video'); await shot('08-asked'); clean(); });
  test('change the brand, and keep the words', async () => { const a = await picture(); await page.click(button(/^Brand/)); await page.click({ role: 'menuitemradio', name: 'Ortavo' }); await sleep(300); const b = await picture(); assert.ok(distance(a, b) > 1, 'the brand changes nothing'); assert.match(await value(title.id), /^SEA NOISE$/i); await shot('09-brand'); clean(); });
  test('every shape has the right size and a full picture', async () => {
    for (const [name, w, h] of [[/Square/, 1080, 1080], [/Vertical/, 1080, 1920], [/Landscape/, 1920, 1080]]) { await page.click({ role: 'radio', name }); await page.waitFor(`${SCREEN}.width === ${w} && ${SCREEN}.height === ${h}`, { what: `${w}x${h}` }); const p = await picture(), H = Math.round((W * h) / w), corner = (x, y) => [...p.subarray((y * W + x) * 3, (y * W + x) * 3 + 3)].reduce((s, v) => s + v); for (const [x, y] of [[4, 4], [W - 5, 4], [4, H - 5], [W - 5, H - 5]]) assert.ok(corner(x, y) > 15, `${name} is empty at ${x},${y}`); await shot(`10-${w}x${h}`); }
    clean();
  });
  test('save a version, change it, reload, and find it all again', async () => {
    await goTo(5); edited = await picture(); await page.click(button('Versions and history')); await page.fill(box('Version name'), 'Sea cut'); await page.click(button('Save')); await page.press('Escape'); await page.fill(await reach(title.id), 'LATER WORK'); await picture(); await page.reload(); await page.waitFor("!!document.querySelector('.ask')", { timeout: 30_000 }); await picture(); assert.equal(await value(title.id), 'LATER WORK', 'the draft is lost on reload');
    await page.goto(url('web/')); await page.waitFor("!!document.querySelector('.mine:not([hidden]) a')", { what: 'the upload in the gallery' }); assert.match(await text('.mine'), /event-promo/i); await shot('11-gallery'); await page.click({ role: 'link', name: /Sea cut/ }); await page.waitFor("!!document.querySelector('.ask')", { timeout: 30_000 }); await picture(); await goTo(5); saved = await picture(); assert.match(await value(title.id), /^SEA NOISE$/i); assert.ok(distance(saved, edited) < 0.1, `the saved picture differs by ${distance(saved, edited)}`); clean();
  });
  test('export, and find the edits in the file', async (t) => {
    const at = await time(), length = await page.eval(() => Number(document.querySelector('.scrub').max)); assert.equal(Math.round(length), 10); await page.click(button('Export')); await page.find(button('Download'), { timeout: 180_000 }); await shot('12-export'); const n = browser.downloads.length; await page.click(button('Download')); const d = await browser.download({ after: n }), i = inspect(d.path); t.diagnostic(JSON.stringify(i));
    assert.doesNotMatch(d.name, /import-[0-9a-f]{8}-/, 'the file is named after an internal id'); assert.deepEqual([i.codec, i.width, i.height, i.frames], ['h264', 1920, 1080, 300]); const got = frame(d.path, Math.round(at * i.fps), W, 180); assert.ok(distance(got, saved) < 5, `${distance(got, saved)} from the preview`);
    await page.click(button('Done')); await page.fill(await reach(title.id), 'ZZZZ'); const other = await changed(saved), s = sides(got, saved, other); assert.ok(s.n > 60 && s.share > 0.93, `the words are not in the file: ${JSON.stringify(s)}`); const moving = [0.3, 1.2, 3].map((x) => frame(d.path, Math.round(x * i.fps), W, 180)); assert.ok(distance(moving[0], moving[1]) > 1 && distance(moving[1], moving[2]) > 1, 'the file does not move'); clean();
  });
  test('delete it, undo, and delete it for good', async () => {
    const left = () => page.eval(async () => { const d = await new Promise((ok, no) => { const r = indexedDB.open('restage-imports'); r.onsuccess = () => ok(r.result); r.onerror = no; }), n = {}; for (const s of d.objectStoreNames) n[s] = await new Promise((ok) => { d.transaction(s).objectStore(s).count().onsuccess = (e) => ok(e.target.result); }); d.close(); return n; });
    await page.goto(url('web/')); const trash = button(/^Delete event-promo/i); await page.click(trash); await page.waitFor("document.querySelector('.mine').hidden"); await page.click(button('Undo')); await page.find(trash); await page.click(trash); await sleep(9500); assert.ok(Object.values(await left()).every((n) => n === 0), `still stored: ${JSON.stringify(await left())}`);
    await page.reload(); await page.find({ role: 'link', name: 'Upload your own project' }); await sleep(500); assert.equal(await page.has(trash), false); assert.equal(await page.has({ role: 'link', name: /Sea cut/ }), false); assert.equal(await page.eval(() => Object.keys(localStorage).filter((k) => k.includes('import-')).length), 0); clean();
  });
});

// Places and colours are the ones tools/make_samples.py draws there.
test('every part of the samples is drawn, in its place and colour', async () => {
  const parts = [['event-promo.zip', 5, { background: [60, 60, '#101534'], 'label pill': [166, 142, '#29c4b0'], 'accent disc': [1783, 883, '#ff5a3c'], ring: [1420, 65, '#29c4b0'], 'date card': [1000, 1000, '#fff1dc'], 'date block': [180, 1000, '#101534'], 'title, letter N': [156, 400, '#fff1dc'] }], ['product-launch.zip', 2.5, { headphones: [1052, 710, '#bdb7af'], headline: [748, 432, '#ffffff'] }], ['product-launch.zip', 6, { watch: [462, 918, '#041122'], headline: [996, 386, '#ffb03a'] }], ['name-title.mogrt', 3, { panel: [172, 826, '#16202e'], 'accent bar': [147, 895, '#c6f24e'] }]], wrong = [];
  for (const [file, t, list] of parts) {
    await fresh(); await page.upload(chooser, sample(file)); await stage('result'); await goTo(t); await picture(); await shot(`19-${file}-${t}`);
    for (const [name, [x, y, want]] of Object.entries(list)) { const got = await page.eval((px, py) => [...document.querySelector('canvas.screen').getContext('2d').getImageData(px, py, 1, 1).data], x, y), rgb = [1, 3, 5].map((i) => parseInt(want.slice(i, i + 2), 16)); if (got[3] < 250 || rgb.some((v, i) => Math.abs(v - got[i]) > 14)) wrong.push(`${file}: ${name} at ${x},${y} is ${got}, not ${rgb}`); }
  }
  assert.deepEqual(wrong, []);
});

for (const [file, app, words, w, h, seconds, sound] of [['product-launch.zip', 'Premiere Pro', 'VELQUIST ONE', 1920, 1080, 12, true], ['name-title.mogrt', 'MOGRT', 'Juno Hale', 1920, 1080, 6, false]]) test(`${file}: dropped, edited and exported`, { timeout: 280_000 }, async (t) => {
  await fresh(); await drop([[file, url(`samples/${file}`), '']]); await stage('result'); assert.match(await text('.bar'), new RegExp(app)); await page.waitFor(`${SCREEN}.width === ${w} && ${SCREEN}.height === ${h}`); await shot(`20-${file}`);
  const f = (await fields()).find((x) => x.words === words); assert.ok(f, JSON.stringify(await fields())); const a = await editor(); await page.fill(await reach(f.id), 'QX ZEBRA'); const b = await changed(a), at = await time(); assert.ok(distance(a, b) > 0.02, 'the edit does not show'); await shot(`21-${file}`);
  await page.click(button('Export')); await page.find(button('Download'), { timeout: 200_000 }); const n = browser.downloads.length; await page.click(button('Download')); const d = await browser.download({ after: n }), i = inspect(d.path); t.diagnostic(JSON.stringify(i)); assert.deepEqual([i.width, i.height, i.frames], [w, h, Math.round(seconds * i.fps)]); assert.equal(!!i.audio, sound); if (sound) assert.ok(loudness(d.path) > 0.003, 'silent'); const gap = distance(frame(d.path, Math.min(i.frames - 1, Math.round(at * i.fps)), W, 180), b); assert.ok(gap < 6, `the file differs from the preview by ${gap}`); await page.click(button('Done')); clean();
});

describe('when it does not go to plan', () => {
  test('relink six missing Premiere assets in one selection', async () => {
    await fresh(); await page.upload(chooser, sample('product-launch.prproj')); await stage('result');
    await page.click({ role: 'tab', name: /^Files, 6 files missing/ });
    assert.equal(await page.eval("document.querySelectorAll('.asks input[multiple]').length"), 0);
    const files = ['audio/drive.m4a', 'scenes/tower.jpg', 'scenes/night-city.jpg', 'scenes/skyline.jpg', 'products/headphones.png', 'products/watch.png'];
    await page.upload({ css: 'input[aria-label^="Add several files"]' }, files.map(picturesOf)); await idle();
    await page.click({ role: 'tab', name: /^Files/ }); assert.match(await text('#tab-body'), /Every file is here/);
    assert.deepEqual(await page.eval(() => [...document.querySelectorAll('.asks.quiet .name')].map((e) => e.textContent).sort()), files.map((f) => path.basename(f)).sort());
    clean();
  });
  test('a wrong and a damaged file are explained, and the next one works', async () => {
    await fresh(); const bad = path.join(dir, 'notes.aep'), cut = path.join(dir, 'half.zip'); fs.writeFileSync(bad, 'hello'); fs.writeFileSync(cut, fs.readFileSync(sample('event-promo.zip')).subarray(0, 90_000));
    for (const f of [bad, cut]) { await page.upload(chooser, f); await stage('failed'); const said = await text('.sorry'); assert.match(said, /did not open/); assert.ok(said.length > 80); assert.doesNotMatch(said, /undefined|TypeError|\[object/); await shot(`30-${path.basename(f)}`); }
    await page.upload(chooser, sample('name-title.mogrt')); await stage('result'); clean();
  });
  test('each sample on the page opens with one click', async () => { for (const s of [/^Event promo/, /^Product launch/, /^Name title/, /^Lottie logo/]) { await fresh(); await page.click(button(s), { timeout: 15_000 }); await stage('result'); assert.doesNotMatch(await text('.tabs'), /Files\s*\d/, 'a sample asks for files'); clean(); } });
  test('an address of an upload that is gone', async () => { await fresh(); await page.goto('about:blank'); await page.goto(url('web/#/import/import-00000000-0000-4000-8000-000000000000')); await page.find(button('Choose a file')); assert.match(await text('.toast'), /no longer/); clean(); });
});
