// Watching a project being converted: stages that can be held, a rebuild layer by layer, a comparison with the original, and the guided tour.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launch, ROOT, serve, sleep, STEADY, TMP } from './lib/browser.mjs';
import { canvasBytes, distance } from './lib/media.mjs';
import { importProject } from '../import/index.js';

const SHOTS = path.join(TMP, 'conversion'), sample = (n) => path.join(ROOT, 'samples', n), B = (name) => ({ role: 'button', name }), chooser = { css: 'input[type=file][aria-label="Choose a file"]' };
const ORDER = ['open', 'read', 'layers', 'fields', 'media', 'fonts', 'preview'];
let site, browser, page, truth;
const url = (rel) => site.url(rel).replace('127.0.0.1', 'restage.localhost'), shot = (n) => page.shot(path.join(SHOTS, `${n}.png`));
before(async () => {
  fs.rmSync(SHOTS, { recursive: true, force: true });
  truth = await importProject([{ name: 'event-promo.zip', blob: new Blob([fs.readFileSync(sample('event-promo.zip'))]) }]);
  site = await serve(); browser = await launch({ args: STEADY }); page = await browser.page({ width: 1440, height: 810 });
});
after(async () => { await browser?.close(); await site?.close(); });
const clean = () => { assert.deepEqual(page.problems().filter((m) => !/samples\/adobe\//.test(m)), []); assert.deepEqual(site.outside, []); assert.deepEqual(site.missing.filter((m) => !/samples\/adobe\//.test(m)), []); };
const at = () => page.eval(() => document.querySelector('.inspect')?.dataset.step ?? document.body.dataset.stage);
const reach = (s) => page.waitFor((x) => (document.querySelector('.inspect')?.dataset.step ?? document.body.dataset.stage) === x, { args: [s], timeout: 20_000, what: `the stage ${s}` });
const fresh = async () => { page.reset(); site.missing.length = 0; await page.goto('about:blank'); await page.goto(url('web/')); await page.eval(async () => { localStorage.clear(); await new Promise((ok) => { const r = indexedDB.deleteDatabase('restage-imports'); r.onsuccess = r.onerror = r.onblocked = ok; }); }); await page.goto('about:blank'); };
const upload = async (file) => { await fresh(); await page.goto(url('web/#/import')); await page.find(B('Choose a folder')); await page.upload(chooser, file); };
const text = (css) => page.eval((c) => document.querySelector(c)?.innerText ?? '', css);

describe('the stages of an import', () => {
  test('every stage is shown in order, with what the file holds', async () => {
    await upload(sample('event-promo.zip')); const seen = [], words = {};
    for (const s of ORDER) { await reach(s); seen.push(await at()); words[s] = await text('.stage-body'); }
    assert.deepEqual(seen, ORDER); await reach('result');
    const main = truth.scene.comps[truth.scene.main], say = (s) => words[s].replace(/\s+/g, ' ');
    for (const c of Object.values(truth.scene.comps)) assert.ok(say('read').includes(c.name), c.name);
    const layers = say('layers'); let from = 0; main.layers.forEach((l, i) => { const k = layers.indexOf(`${i + 1} ${l.name}`, from); assert.ok(k >= from, `${i + 1} ${l.name} is out of order in: ${layers}`); from = k; });
    assert.match(say('fields'), /5\. Title Event Promo Title NIGHT SIGNALS/); assert.match(say('media'), /night-city\.jpg image Found/); assert.match(say('fonts'), /BebasNeue-Regular Bebas Neue Same font/); clean();
  });
  test('Pause holds the import itself, and Next and Back move one stage', async () => {
    await upload(sample('event-promo.zip')); await reach('read'); await page.click(B('Pause')); await sleep(3500);
    assert.equal(await at(), 'read'); assert.equal(await page.eval(() => document.querySelectorAll('.gathered li').length), 2, 'the import went on while it was held');
    await page.click(B('Next')); await reach('layers'); await sleep(3300); assert.equal(await at(), 'layers');
    await page.click(B('Back')); await reach('read'); await page.click(B('Next')); await reach('layers'); await shot('held');
    await page.click(B('Play')); await reach('result'); clean();
  });
  test('the picture is rebuilt one layer at a time and ends as the real frame', async () => {
    await upload(sample('event-promo.zip')); await reach('preview'); await page.click(B('Pause'));
    const look = async () => { await sleep(350); return canvasBytes(page, "document.querySelector('.build-pic canvas')", 320, 180); }, rows = await page.eval(() => [...document.querySelectorAll('.build-row')].map((r) => r.innerText.replace(/\s+/g, ' ').trim()));
    assert.ok(rows.length >= 8); assert.match(rows.at(-1), /^13 Background$/); const pics = [];
    for (let i = rows.length - 1; i >= 0; i--) { await page.click({ css: `.build-row:nth-of-type(${i + 1})` }); pics.push(await look()); }
    assert.ok(pics.slice(1).filter((p, i) => distance(p, pics[i]) > 0.02).length >= rows.length - 3, 'most layers add something'); await shot('rebuilt');
    await page.click(B('See the result')); await reach('result');
    const full = await page.eval((at) => new Promise((ok) => { const s = document.querySelector('.scrub'); s.value = at; s.dispatchEvent(new Event('input', { bubbles: true })); setTimeout(ok, 700); }), truth.manifest.posterTime).then(() => canvasBytes(page, "document.querySelector('canvas.screen')", 320, 180));
    assert.ok(distance(full, pics.at(-1)) < 1.5, `the rebuilt frame differs by ${distance(full, pics.at(-1))}`); clean();
  });
  test('it can be skipped, replayed later, or turned off', async () => {
    await upload(sample('product-launch.zip')); await reach('open'); await page.click(B('Skip to the result')); await reach('result');
    await page.click(B(/^Project/)); await reach('read'); await sleep(2300); assert.equal(await at(), 'read', 'a replay waits'); assert.match(await text('.stage-body'), /Product Launch/i);
    await page.click(B('Skip to the result')); await reach('result');
    await page.goto('about:blank'); await page.goto(url('web/#/import')); await page.click({ role: 'checkbox', name: 'Show each step' }); await page.upload(chooser, sample('name-title.mogrt')); await reach('result'); assert.equal(await page.eval(() => localStorage.getItem('restage.steps')), 'off'); clean();
  });
  test('leaving while it is held stops the import and keeps nothing', async () => {
    await upload(sample('event-promo.zip')); await reach('layers'); await page.click(B('Pause')); await page.click({ role: 'link', name: 'All templates' }); await page.find({ role: 'heading', name: /Pick a template/ }); await sleep(900);
    assert.equal(await page.eval(() => document.querySelectorAll('.mine li').length), 0); clean();
  });
  test('a broken file still says so', async () => {
    const bad = path.join(TMP, 'broken.aep'); fs.writeFileSync(bad, fs.readFileSync(sample('event-promo.aep')).subarray(0, 900)); await upload(bad); await reach('failed'); assert.match(await text('.sorry'), /did not open/); fs.rmSync(bad);
  });
});

describe('the original beside the browser', () => {
  test('a picture can be added, enlarged and is remembered, and a wrong file is refused', async () => {
    await upload(sample('event-promo.zip')); await reach('open'); await page.click(B('Skip to the result')); await reach('result'); await page.click(B('Compare')); await page.find(B('Add the original'));
    const example = await text('.original'); for (const l of truth.scene.comps[truth.scene.main].layers) assert.ok(example.includes(l.name), `${l.name} is not in the example`);
    assert.match(example, /Your After Effects screenshot goes here/); assert.match(await text('.pair figcaption'), /Example, not a screenshot/); assert.match(await text('.versus-how'), /go to 0:05/);
    await page.eval(() => { const t = document.querySelector('.versus .scrub'); t.value = 2; t.dispatchEvent(new Event('input', { bubbles: true })); }); assert.match(await text('.versus-how'), /go to 0:02/); assert.match(await text('.example-view'), /0:02/);
    const pick = { css: 'dialog input[type=file]' }, bad = path.join(TMP, 'not-a-picture.png'); fs.writeFileSync(bad, 'hello'); await page.upload(pick, bad); await page.waitFor("/could not be shown/.test(document.querySelector('.versus-note').textContent)"); fs.rmSync(bad);
    await page.upload(pick, path.join(SHOTS, 'rebuilt.png')); await page.waitFor("document.querySelector('.original img')?.naturalWidth > 0"); assert.doesNotMatch(await text('.versus'), /Example, not a screenshot|take a screenshot/); await page.click(B('Enlarge the original')); assert.ok(await page.eval(() => document.querySelector('.original').getBoundingClientRect().width > 800)); await page.click(B('Side by side')); await shot('compare');
    await page.press('Escape'); await page.waitFor("!document.querySelector('dialog')"); await page.click(B('Compare')); await page.waitFor("document.querySelector('.original img')?.naturalWidth > 0"); await page.press('Escape');
    page.reset();
  });
});

describe('a real project beside its own video', () => {
  const moment = async (t) => { await page.eval((t) => { const s = document.querySelector('.versus .scrub'); s.value = t; s.dispatchEvent(new Event('input', { bubbles: true })); }, t); await sleep(500); };
  // Both sides on one small grid: how far apart they are, at this moment or against another picture.
  const ours = () => canvasBytes(page, "document.querySelector('.pair canvas')", 188, 334), theirs = () => canvasBytes(page, "(() => { const v = document.querySelector('.original video'), c = document.createElement('canvas'); c.width = 375; c.height = 667; c.getContext('2d').drawImage(v, 0, 0, 375, 667); return c; })()", 188, 334);
  test('both sides show the same picture all the way through, and going back keeps nothing', async () => {
    await upload(sample('name-title.mogrt')); await reach('open'); await page.click(B('Skip to the result')); await reach('result'); await page.click(B('Compare')); await page.click(B('See a real example')); await page.waitFor("document.querySelector('.original video')?.readyState >= 2", { timeout: 15_000 });
    assert.match(await text('.versus'), /Airbnb's own video/); const pics = [];
    for (const t of [1.5, 2.4, 3.2, 5]) { await moment(t); const a = await ours(), b = await theirs(); pics.push([a, b]); assert.ok(distance(a, b) < 6, `at ${t} s they differ by ${distance(a, b)}`); }
    assert.ok(distance(pics[0][0], pics[3][1]) > distance(pics[3][0], pics[3][1]) * 1.5, 'the check cannot tell two moments apart');
    await shot('real'); await page.click(B('Back to your project')); await page.waitFor("document.querySelector('.versus h2')?.textContent === 'Compare with the original'"); assert.equal(await page.eval(() => document.querySelectorAll('iframe').length), 1); await page.press('Escape');
    await page.goto('about:blank'); await page.goto(url('web/')); await page.waitFor("document.querySelectorAll('.mine li').length > 0"); assert.deepEqual(await page.eval(() => [...document.querySelectorAll('.mine li')].map((x) => /Lottie/.test(x.innerText))), [false]); clean();
  });
});

describe('the guided tour', () => {
  const stop = (n) => page.waitFor((x) => { const c = document.querySelector('.coach'); return c && !c.hidden && c.querySelector('.stage-no').textContent.startsWith(`${x} of`) && !c.querySelector('.primary').disabled; }, { args: [n], timeout: 25_000, what: `stop ${n} of the tour` });
  const coach = (css) => page.click({ css: `.coach ${css}` });
  test('goes through the whole journey by itself or by hand, and back', async () => {
    await fresh(); await page.goto(url('web/')); await page.click(B('Take the tour')); await stop(1); await page.click({ role: 'link', name: 'Upload your own project' });
    for (let n = 2; n <= 12; n++) { await stop(n); assert.ok(await page.eval(() => { const r = document.querySelector('.tour-ring').getBoundingClientRect(); return !document.querySelector('.tour-ring').hidden && r.width > 30 && r.height > 20; }), `stop ${n} points at nothing`); await coach('.primary'); }
    await stop(13); await page.waitFor("[...document.querySelectorAll('.editor textarea, .editor input')].some((e) => e.value === 'WINTER LIGHTS')", { what: 'the typed title' }); await coach('.primary');
    await stop(14); await page.waitFor("/Numbrae/.test(document.querySelector('.reply')?.innerText ?? '')", { timeout: 15_000, what: 'the typed request' }); await coach('.primary'); await stop(15);
    for (let n = 14; n >= 6; n--) { await coach('[aria-label=Back]'); await stop(n); } assert.equal(await at(), 'layers'); await shot('tour-back');
    await coach('[aria-label="End the tour"]'); assert.equal(await page.eval("document.querySelectorAll('.coach, .tour-ring, .touring').length"), 0); await page.click(B('Skip to the result')); await reach('result'); clean();
  });
  test('moves on by itself, holds when the page is used, and opens from a link', async () => {
    await fresh(); await page.eval(() => localStorage.setItem('restage.voice', 'off')).catch(() => {}); await page.goto(url('web/#/tour')); await stop(1); await stop(2);
    await page.click({ css: '.pitch h1' }); assert.equal(await page.eval(() => !!document.querySelector('.coach [aria-label="Play the tour"]')), true); await sleep(9500); await stop(2); await page.press('Escape'); assert.equal(await page.eval("document.querySelectorAll('.coach').length"), 0); clean();
  });
  test('pressing Next before the typing ends still makes the change, on a phone too', async () => {
    const small = await browser.page({ width: 390, height: 844 }), at = (n) => small.waitFor((x) => { const c = document.querySelector('.coach'); return c && !c.hidden && c.querySelector('.stage-no').textContent.startsWith(`${x} of`) && !c.querySelector('.primary').disabled; }, { args: [n], timeout: 25_000, what: `stop ${n} on a phone` });
    await small.goto(url('web/')); await small.find(B('Take the tour'));
    assert.ok(await small.eval(() => { const a = document.querySelector('.gallery > .bar').firstElementChild.getBoundingClientRect(), b = document.querySelector('.gallery > .bar .right').getBoundingClientRect(); return a.right <= b.left && b.right <= innerWidth; }), 'the header overlaps');
    await small.click(B('Take the tour')); for (let n = 1; n <= 14; n++) { await at(n); await small.click({ css: '.coach .primary' }); } await at(15);
    await small.waitFor("/Numbrae/.test(document.querySelector('.reply')?.innerText ?? '') && [...document.querySelectorAll('.editor textarea, .editor input')].some((e) => e.value === 'WINTER LIGHTS')", { timeout: 15_000, what: 'both typed changes' });
    assert.deepEqual(small.problems().filter((m) => !/samples\/adobe\//.test(m)), []); await small.close();
  });
  test('opens the real example over the page, stays in reach there, and speaks at one and a half times the speed', async () => {
    await fresh(); await page.goto(url('web/')); await page.eval(() => { const A = Audio; window.voices = []; window.Audio = function () { const a = new A(); voices.push(a); return a; }; }); await page.click(B('Take the tour'));
    for (let n = 1; n <= 11; n++) { await stop(n); await coach('.primary'); }
    await stop(12); assert.equal(await page.eval(() => voices[0].playbackRate), 1.5); assert.equal(await page.eval(() => document.querySelectorAll('dialog.versus[open] .coach:popover-open').length), 1); assert.match(await text('.versus h2'), /Lottie logo by Airbnb/); await page.waitFor("Number(document.querySelector('.versus .scrub').value) > 2", { timeout: 8000, what: 'the slider to move by itself' }); await shot('tour-compare');
    await coach('.primary'); await stop(13); assert.equal(await page.eval(() => document.querySelectorAll('dialog').length), 0);
    await coach('[aria-label=Back]'); await stop(12); await page.press('Escape'); await page.waitFor("!document.querySelector('dialog') && document.querySelector('body > .coach')"); await coach('[aria-label=Back]'); await stop(11);
    await coach('.primary'); await stop(12); await coach('[aria-label="End the tour"]'); assert.equal(await page.eval(() => document.querySelectorAll('.coach, .tour-ring').length), 0); await page.click(B('Close')); await page.waitFor("!document.querySelector('dialog')"); clean();
  });
  test('leaves one copy of the sample behind, however often it runs', async () => {
    for (let k = 0; k < 2; k++) { await page.goto('about:blank'); await page.goto(url('web/#/tour')); for (let n = 1; n <= 11; n++) { await stop(n); await coach('.primary'); } await stop(12); await sleep(300); }
    await page.goto('about:blank'); await page.goto(url('web/')); await page.waitFor("document.querySelectorAll('.mine li').length > 0"); assert.equal(await page.eval(() => document.querySelectorAll('.mine li').length), 1);
  });
});

test('a project cut off before its first layer is refused, one cut off later opens and says so', async () => {
  const whole = fs.readFileSync(sample('event-promo.aep')), open = (n) => importProject([{ name: 'cut.aep', blob: new Blob([whole.subarray(0, n)]) }]);
  await assert.rejects(open(900), { code: 'damaged' });
  const part = await open(120_000); assert.ok(part.report.stats.layers > 0); assert.ok(part.report.issues.some((i) => i.code === 'damaged'));
  assert.ok(!truth.report.issues.some((i) => i.code === 'damaged'));
});
