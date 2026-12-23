// RESTAGE_TEMPLATES=a,b limits the run.
import test, { after, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, ROOT, serve, STEADY } from './lib/browser.mjs';
import { manifestProblems, presetProblems } from './lib/static-checks.mjs';
import * as C from './lib/template-checks.mjs';

const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8')), dirOf = (id) => path.join(ROOT, 'templates', id);
const probeDir = fileURLToPath(new URL('./fixtures/probe/', import.meta.url)), probe = json(path.join(probeDir, 'manifest.json'));
const listed = (() => { try { const l = json(path.join(ROOT, 'web/templates.json')); return (l.templates ?? l).map((t) => t.id ?? t); } catch { return fs.readdirSync(path.join(ROOT, 'templates')).filter((d) => d !== 'stub'); } })();
const ids = process.env.RESTAGE_TEMPLATES?.split(',') ?? listed;
const library = json(path.join(ROOT, 'library/index.json'));
const none = (list) => assert.ok(list.length === 0, `\n  ${list.join('\n  ')}`);
const find = (list, re) => assert.ok(list.some((x) => re.test(x)), `expected ${re} in\n  ${list.join('\n  ') || '(no problems)'}`);
let site, browser, page;
before(async () => { site = await serve({ mounts: { 'templates/probe/': probeDir } }); browser = await launch({ args: STEADY }); page = await browser.page({ width: 480, height: 270 }); });
after(async () => { await browser?.close(); await site?.close(); });

describe('the checks catch known faults', () => {
  const lib = { brands: [{ id: 'b' }] }, dir = path.join(ROOT, 'templates/stub');
  const change = (f) => { const m = structuredClone(probe); f(m, (id) => m.slots.find((s) => s.id === id)); return manifestProblems(m, { id: 'probe', dir }); };
  test('manifest', () => {
    none(change(() => {}));
    for (const [f, re] of [
      [(m) => { m.id = 'x'; }, /folder name/], [(m) => { m.groups[0].time = 9; }, /outside the clip/], [(m) => { m.slots.push({ ...m.slots[0] }); }, /twice/], [(m, s) => { s('title').group = 'q'; }, /unknown group/],
      [(m, s) => { s('accent').default = 'red'; }, /#rrggbb/], [(m, s) => { s('title.scale').max = 90; }, /do not agree/], [(m, s) => { s('logo').default = 'nope.png'; }, /missing file/], [(m, s) => { s('logo').default = '../../library/Logos/ortavo.svg'; }, /missing file/],
      [(m, s) => { delete s('bar').lockReason; }, /without a reason/], [(m, s) => { delete s('bar').locked; }, /no locked slot/], [(m, s) => { delete s('legal').required; }, /must be required/], [(m, s) => { s('legal').default = ' '; }, /default is blank/],
      [(m) => { m.formats.pop(); }, /formats/], [(m) => { m.source.creditUrl = 'https://mixkit.co/free-after-effects-templates/'; }, /creditUrl/], [(m, s) => { s('title.scale').for = 'x'; }, /unknown slot/], [(m) => { m.posterTime = 4; }, /posterTime/],
    ]) find(change(f), re);
    find(manifestProblems({ ...probe, id: 'lower-third' }, { id: 'lower-third', dir }), /slot name is missing/);
  });
  test('presets', () => {
    const t = { title: 'Wort', legal: 'Es gilt.' };
    const ok = { brands: { b: { accent: '#112233', logo: '../../library/logos/ortavo.svg' } }, translations: { 'de-DE': t, 'fr-FR': t, 'es-ES': t, 'ja-JP': { title: '題名', legal: '条件' }, ar: { title: 'عنوان', legal: 'شروط' }, 'hi-IN': { title: 'शीर्षक', legal: 'शर्तें' } } };
    const run = (f) => { const p = structuredClone(ok); f(p); return presetProblems(p, probe, { dir, library: lib }); };
    none(run(() => {}));
    for (const [f, re] of [
      [(p) => { p.brands.b.zip = 1; }, /no such slot/], [(p) => { p.brands.b.bar = '#000000'; }, /locked/], [(p) => { p.brands.b.logo = 'x.svg'; }, /missing file/], [(p) => { delete p.brands.b; }, /missing/], [(p) => { delete p.translations.ar; }, /ar: missing/],
      [(p) => { delete p.translations['fr-FR'].title; }, /not translated/], [(p) => { p.translations['hi-IN'] = t; }, /right script/], [(p) => { p.translations['de-DE'] = { title: 'Moving title', legal: 'Terms apply.' }; }, /unchanged/],
      [(p) => { p.brands.b.accent = 'blue'; }, /#rrggbb/], [(p) => { p.brands.b['title.scale'] = 500; }, /outside/],
    ]) find(run(f), re);
  });
  const shipped = C.FORMATS.map((format) => ({ name: 'default', values: {}, format, locale: 'en-US' }));
  const checks = {
    contract: () => C.contractProblems(page), slots: () => C.slotProblems(page), determinism: () => C.determinismProblems(page), fuzz: () => C.fuzzProblems(page, { rounds: 25 }), shipped: () => C.shippedProblems(page, shipped),
    overflow: () => C.overflowProblems(page, '1x1'), required: () => C.requiredProblems(page), length: () => C.lengthProblems(page),
  };
  test('a correct template passes all of them', async () => { await C.openTemplate(page, site, 'probe'); for (const [n, f] of Object.entries(checks)) { const l = await f(); assert.ok(!l.length, `${n}:\n  ${l.join('\n  ')}`); } assert.deepEqual(page.exceptions, []); });
  for (const [bug, check, re] of [
    ['dead', 'slots', /^accent: no visible change.*nor anywhere/], ['random', 'determinism', /same frames again/], ['state', 'determinism', /twice in a row/], ['order', 'determinism', /backwards/], ['throws', 'fuzz', /no title/], ['endless', 'fuzz', /duration became/],
    ['crybaby', 'shipped', /reports overflow/], ['offcanvas', 'shipped', /leaves the canvas/], ['collide', 'shipped', /title and legal overlap/], ['cut', 'overflow', /cut .* says nothing/], ['silent', 'overflow', /says nothing|never reported/],
    ['fixed', 'length', /longer/], ['endless', 'length', /hold: NaN/],
  ]) test(`${bug} is caught by ${check}`, async () => { await C.openTemplate(page, site, 'probe', `?bug=${bug}`); find(await checks[check](), re); });
});

for (const id of ids) {
  const dir = dirOf(id), ready = fs.existsSync(path.join(dir, 'template.html')) && fs.existsSync(path.join(dir, 'manifest.json'));
  describe(id, { skip: ready ? false : `${id} has no template.html and manifest.json yet` }, () => {
    const manifest = () => json(path.join(dir, 'manifest.json')), presets = () => json(path.join(dir, 'presets.json')), v = (x) => x.values ?? x;
    test('manifest', () => none(manifestProblems(manifest(), { id, dir })));
    test('presets', () => none(presetProblems(presets(), manifest(), { dir, library })));
    beforeEach(async () => { if (await page.eval('window.T?.manifest?.id') !== id) await C.openTemplate(page, site, id); });
    test('loads cleanly and follows the contract', async () => { await C.openTemplate(page, site, id); none([...await C.contractProblems(page), ...page.problems()]); assert.deepEqual(site.outside, []); });
    for (const f of C.FORMATS) test(`every slot changes the picture, ${f}`, async () => none(await C.slotProblems(page, f)));
    for (const f of C.FORMATS) test(`the same time gives the same pixels, ${f}`, async () => none(await C.determinismProblems(page, f)));
    for (const format of C.FORMATS) test(`defaults, brands and translations are whole and quiet, ${format}`, async () => {
      const p = presets(), first = v(Object.values(p.brands)[0]);
      const sets = [['default', {}, 'en-US'], ...Object.entries(p.brands).map(([b, x]) => [b, v(x), 'en-US']), ...Object.entries(p.translations).flatMap(([l, x]) => [[l, v(x), l], [`brand and ${l}`, { ...first, ...v(x) }, l]])];
      none(await C.shippedProblems(page, sets.map(([name, values, locale]) => ({ name, values, locale, format }))));
    });
    for (const f of C.FORMATS) for (const [word, locale] of [['Leistung', 'de-DE'], ['العربية', 'ar']]) test(`long text is reported exactly when it is cut, ${f} ${locale}`, async () => none(await C.overflowProblems(page, f, { word, locale })));
    test('required text', async () => none(await C.requiredProblems(page)));
    test('a changed length', async () => none(await C.lengthProblems(page)));
    test('hostile values never throw', async () => { for (const seed of [1, 2]) none(await C.fuzzProblems(page, { seed, rounds: 40 })); assert.deepEqual(page.exceptions, []); });
  });
}
