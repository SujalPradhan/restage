import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { launch, serve, STEADY } from './lib/browser.mjs';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b}, got ${a}`);
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
let site, browser, page;
before(async () => {
  site = await serve({ mounts: { 'templates/probe/': fileURLToPath(new URL('./fixtures/probe/', import.meta.url)) } });
  browser = await launch({ args: STEADY }); page = await browser.page({ width: 640, height: 360 });
  await page.goto(site.url('templates/probe/template.html'));
  await page.eval(async () => { window.core = await import('../../engine/core.js'); window.T = await window.Template; await core.loadFonts(['Lato', 'Bebas Neue', 'Montserrat', 'Noto Sans Arabic', 'Noto Sans JP', 'Noto Sans Devanagari']); });
});
after(async () => { await browser?.close(); await site?.close(); });
const keyed = (keys, times) => page.eval((k, ts) => ts.map((t) => core.keyed(k, t)), keys, times);
const layout = (o) => page.eval((x) => core.layoutText(x), o);

// [name, start, end, out [influence, speed], in, [[time, value]...]]. Values were found by solving the
// time/value curve itself with polynomial roots, not with the engine's formula.
const EASING = [
  ['easy ease', [0, 0], [1, 100], [33.333333, 0], [33.333333, 0], [[0.1, 2.8], [0.3, 21.6], [0.5, 50.0], [0.75, 84.375], [0.95, 99.275]]],
  ['strong ease out', [0, 0], [1, 1], [5, 0], [90, 0], [[0.1, 0.3134], [0.3, 0.682], [0.5, 0.8633], [0.75, 0.9709], [0.95, 0.9989]]],
  ['strong both', [1, -50], [3, 250], [75, 0], [85, 0], [[1.2, -47.9478], [1.6, -21.7617], [2.0, 147.6677], [2.5, 237.865], [2.9, 249.6341]]],
  ['fast start', [0, 10], [2, 210], [20, 400], [60, 0], [[0.2, 79.2945], [0.6, 158.8019], [1.0, 191.8854], [1.5, 206.8678], [1.9, 209.902]]],
  ['arrives fast', [0.5, 0], [1.7, 300], [70, 0], [15, 900], [[0.62, 1.0011], [0.86, 10.4399], [1.1, 34.8175], [1.4, 107.4499], [1.64, 247.7931]]],
  ['overshoot', [0, 0], [1, 100], [50, 0], [60, -300], [[0.1, 4.1521], [0.3, 46.8979], [0.5, 132.1308], [0.75, 155.3609], [0.95, 114.3895]]],
  ['falling', [0, 100], [1.5, 20], [40, -200], [80, 0], [[0.15, 69.6949], [0.45, 19.2651], [0.75, 14.4829], [1.125, 18.5894], [1.425, 19.947]]],
  ['falling, wrong way first', [2, 40], [2.5, -40], [30, 300], [30, 0], [[2.05, 48.9865], [2.15, 41.8016], [2.25, 16.875], [2.375, -19.9367], [2.475, -38.9302]]],
  ['tiny influence', [0, 0], [1, 1], [0.1, 0], [0.1, 0], [[0.1, 0.0997], [0.3, 0.2998], [0.5, 0.5], [0.75, 0.7502], [0.95, 0.9503]]],
  ['full influence', [0, 0], [1, 1], [100, 0], [100, 0], [[0.1, 0.0038], [0.3, 0.0474], [0.5, 0.5], [0.75, 0.9703], [0.95, 0.9991]]],
];
for (const [name, [t0, v0], [t1, v1], o, i, points] of EASING) test(`easing: ${name}`, async () => {
  const got = await keyed([{ t: t0, v: v0, o }, { t: t1, v: v1, i }], points.map((p) => p[0]));
  points.forEach(([t, v], n) => near(got[n], v, Math.abs(v1 - v0) * 5e-4, `t=${t}`));
});
test('easing: speed equal to the slope is a straight line, rising or falling', async () => {
  for (const [v0, v1] of [[0, 100], [80, -20]]) {
    const got = await keyed([{ t: 1, v: v0, o: [20, (v1 - v0) / 2] }, { t: 3, v: v1, i: [70, (v1 - v0) / 2] }], [1.5, 2, 2.6]);
    [0.25, 0.5, 0.8].forEach((k, n) => near(got[n], v0 + (v1 - v0) * k, 0.02));
  }
});
test('easing: default influence is a third with no speed', async () => near((await keyed([{ t: 0, v: 0 }, { t: 1, v: 1 }], [0.3]))[0], 0.216, 1e-4));
test('easing: linear, outside the range, exactly on keys', async () => {
  const k = [{ t: 1, v: 10, linear: true, o: [90, 0] }, { t: 2, v: 20, linear: true, i: [90, 0], o: [50, 0] }, { t: 4, v: 0, i: [50, 0] }];
  assert.deepEqual(await keyed(k, [-5, 1, 2, 4, 99]), [10, 10, 20, 0, 0]);
  near((await keyed(k, [1.3]))[0], 13, 1e-9); near((await keyed(k, [3]))[0], 10, 1e-3);
  assert.deepEqual(await keyed([{ t: 1, v: 7 }], [0, 1, 2]), [7, 7, 7]);
});
test('easing: a hold jumps on the next key, not before', async () => assert.deepEqual(await keyed([{ t: 0, v: 5, hold: true }, { t: 1, v: 9, hold: true }, { t: 2, v: 1 }], [0, 0.999999, 1, 1.9999, 2]), [5, 5, 9, 9, 1]));
test('easing: a path uses speed along its length and leaves a still axis still', async () => {
  const got = await keyed([{ t: 0, v: [0, 0, 0], o: [60, 800] }, { t: 2, v: [300, 400, 0], i: [80, 50] }], [0.2, 0.7, 1.3]);
  [[96.487, 128.649, 0], [324.322, 432.43, 0], [305.229, 406.972, 0]].forEach((want, n) => want.forEach((v, d) => near(got[n][d], v, 0.3)));
  const back = await keyed([{ t: 0, v: [300, 400], o: [60, 800] }, { t: 2, v: [0, 0], i: [80, 50] }], [0.2]);
  near(back[0][0], 300 - 96.487, 0.3); near(back[0][1], 400 - 128.649, 0.3);
});
test('easing: separate curves per dimension', async () => {
  const got = await keyed([{ t: 0, v: [0, 50], o: [[20, 0], [70, -10]] }, { t: 1, v: [100, -50], i: [[90, 0], [10, 0]] }], [0.25, 0.6]);
  [[52.6993, 43.2357], [91.2616, 14.9976]].forEach((want, n) => want.forEach((v, d) => near(got[n][d], v, 0.05)));
});
test('easing: equal values with speed still swing out and back', async () => {
  const got = await keyed([{ t: 0, v: 100, o: [33.3333, 300] }, { t: 1, v: 100, i: [33.3333, -300] }], [0.25, 0.5]);
  near(got[0], 156.25, 0.1); near(got[1], 175, 0.1);
});
test('easing: is smooth enough for 60 fps', async () => {
  const jumps = await page.eval(() => { let prev, worst = 0; for (let t = 0; t <= 1; t += 1 / 2000) { const v = core.keyed([{ t: 0, v: 0, o: [90, 0] }, { t: 1, v: 1, i: [90, 0] }], t); if (prev !== undefined) { if (v < prev - 1e-6) worst = 9; worst = Math.max(worst, v - prev); } prev = v; } return worst; });
  assert.ok(jumps < 0.02, `largest step ${jumps}`);
});

const TEXTS = {
  english: ['en-US', 'Quarterly results are better than anyone expected this year'],
  german: ['de-DE', 'Die Donaudampfschifffahrtsgesellschaft veröffentlicht Geschäftsergebnisse'],
  japanese: ['ja-JP', '新しいスマートウォッチが毎日の健康管理をもっと簡単にします。'],
  arabic: ['ar', 'نتائج الربع الرابع أفضل من كل التوقعات لهذا العام'],
  hindi: ['hi-IN', 'इस वर्ष के तिमाही परिणाम उम्मीद से कहीं बेहतर रहे हैं'],
};
const bare = (s) => s.replace(/\s+/g, '');
for (const [name, [locale, text]] of Object.entries(TEXTS)) test(`layout: ${name} wraps inside the width and loses nothing`, async () => {
  const maxWidth = locale === 'de-DE' ? 1200 : 700, o = { text, family: 'Lato', weight: 700, size: 60, maxWidth, locale }, r = await layout(o);
  assert.ok(r.lines.length > 1); assert.equal(r.clipped, false); assert.equal(r.size, 60); assert.equal(bare(r.lines.join('')), bare(text));
  near(r.height, r.lines.length * 72, 1e-6);
  const widths = await page.eval((lines) => { const c = document.createElement('canvas').getContext('2d'); c.font = core.fontStack('Lato', 700, 60); return lines.map((l) => c.measureText(l).width); }, r.lines);
  widths.forEach((w) => assert.ok(w <= maxWidth + 0.5, `${w}`)); near(Math.max(...widths), r.width, 0.01);
  for (const l of r.lines) { assert.equal(l, l.trim()); assert.doesNotMatch(l, /^\p{M}/u); }
});
test('layout: shrinks first, reports a cut only when it still does not fit', async () => {
  const o = { text: 'Annual results for investors', family: 'Lato', weight: 700, size: 100, maxLines: 1 };
  const full = (await layout(o)).width;
  assert.deepEqual(await layout({ ...o, maxWidth: full }).then((r) => [r.clipped, r.size]), [false, 100]);
  const a = await layout({ ...o, maxWidth: full * 0.8, minScale: 0.7 }); assert.equal(a.clipped, false); assert.ok(a.size < 81 && a.size > 76 && a.width <= full * 0.8 + 0.5);
  const b = await layout({ ...o, maxWidth: full * 0.6, minScale: 0.7 }); assert.equal(b.clipped, true); near(b.size, 70, 1e-6);
  assert.equal((await layout({ ...o, maxWidth: full * 0.9 })).clipped, true);
});
test('layout: a word wider than the box is reported', async () => {
  const r = await layout({ text: 'Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz', family: 'Lato', size: 80, maxWidth: 500, locale: 'de-DE' });
  assert.equal(r.clipped, true); assert.ok(r.width > 500);
});
test('layout: empty, missing, blank, numbers and line breaks', async () => {
  for (const text of ['', null, undefined]) { const r = await layout({ text, family: 'Lato', size: 50, maxWidth: 100 }); assert.deepEqual([r.lines, r.width, r.clipped], [[''], 0, false]); }
  assert.deepEqual((await layout({ text: 2026, family: 'Lato', size: 50 })).lines, ['2026']);
  assert.deepEqual((await layout({ text: 'One\n\nTwo', family: 'Lato', size: 50 })).lines, ['One', '', 'Two']);
  assert.deepEqual((await layout({ text: '   ', family: 'Lato', size: 50, maxWidth: 10 })).lines, ['']);
});
test('layout: brackets, currency signs, counters and katakana words are not stranded', async () => {
  const cases = [['ja-JP', 'ミラ・ハルヴォルセン（代表）'], ['ja-JP', '3日間使えます。40時間再生。'], ['en-US', 'Now only $1,299 (save $200) with “free delivery” and 40mm drivers'], ['hi-IN', 'अब केवल ₹1,299 (पहले ₹1,499) में'], ['es-ES', '¿Listo para volar? ¡Ahora por 249 €!']];
  const bad = await page.eval((cs) => cs.flatMap(([locale, text]) => { const out = []; for (let w = 120; w <= 900; w += 13) { const { lines } = core.layoutText({ text, family: 'Lato', size: 40, maxWidth: w, locale });
    if (lines.join('').replace(/\s/g, '') !== text.replace(/\s/g, '')) out.push([w, 'text lost']);
    lines.forEach((l, i) => { const next = lines[i + 1]; if (next && (/[\p{Ps}\p{Pi}$₹¿¡]$/u.test(l) || (/\d$/.test(l) && /^[日時m]/.test(next)))) out.push([w, l, next]); }); } return out; }), cases);
  assert.deepEqual(bad, []);
  assert.deepEqual(await page.eval(() => core.layoutText({ text: '静かなノイズキャンセリング', family: 'Lato', size: 40, maxWidth: 420, locale: 'ja-JP' }).lines), ['静かな', 'ノイズキャンセリング']);
});
test('layout: 20,000 characters finish quickly', async () => {
  const [ms, clipped] = await page.eval(() => { const t = performance.now(); const r = core.layoutText({ text: 'lorem ipsum '.repeat(1700), family: 'Lato', size: 60, maxWidth: 800, maxLines: 3, minScale: 0.6 }); return [performance.now() - t, r.clipped]; });
  assert.equal(clipped, true); assert.ok(ms < 1500, `${Math.round(ms)} ms`);
});
test('script and direction detection', async () => {
  const got = await page.eval((l) => l.map((s) => [core.scriptFont(s), core.isRTL(s)]), ['Hello', 'مرحبا', 'Total: مرحبا', 'こんにちは', '結果', 'नमस्ते', '', 'שלום', 'Été 50 €']);
  assert.deepEqual(got, [[null, false], ['Noto Sans Arabic', true], ['Noto Sans Arabic', true], ['Noto Sans JP', false], ['Noto Sans JP', false], ['Noto Sans Devanagari', false], [null, false], [null, true], [null, false]]);
});
test('every script has a real bundled glyph', async () => {
  const same = await page.eval((l) => l.filter(([, t, f]) => { const c = document.createElement('canvas').getContext('2d'); c.font = `60px "${f}"`; const a = c.measureText(t).width; c.font = '60px "No Such Font"'; return Math.abs(a - c.measureText(t).width) < 0.01; }).map((x) => x[0]), [['ar', 'مرحبا بكم', 'Noto Sans Arabic'], ['ja', '結果 abc', 'Noto Sans JP'], ['hi', 'नमस्ते दुनिया', 'Noto Sans Devanagari'], ['latin', 'Results', 'Lato']]);
  assert.deepEqual(same, []);
});

const reset = async () => { site.rules.length = 0; await page.eval(() => T.apply({})); };
test('apply: the last call wins even when an earlier one finishes later', async () => {
  site.rules.push({ match: /slow\.svg/, delay: 500, body: '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>', type: 'image/svg+xml' });
  const r = await page.eval(async () => {
    T.seek(2); const grab = () => { const c = document.createElement('canvas'); c.width = 64; c.height = 64; const x = c.getContext('2d'); x.drawImage(T.canvas, 0, 0, 64, 64); return [...x.getImageData(5, 30, 1, 1).data]; };
    const a = T.apply({ accent: '#ff0000', logo: '/restage/slow.svg?1' }, { format: '1x1' }); const b = T.apply({ accent: '#00ff00' }, { format: '9x16' });
    const second = await b, px = grab(), first = await a; await new Promise((ok) => setTimeout(ok, 50));
    return { first, second, px, after: grab(), size: [T.canvas.width, T.canvas.height] };
  });
  assert.deepEqual([r.first, r.second], [false, true]); assert.deepEqual(r.px, r.after); assert.ok(r.after[1] > 200 && r.after[0] < 50); assert.deepEqual(r.size, [1080, 1920]);
  await reset();
});
test('apply: seeking while a change is loading keeps the old picture', async () => {
  site.rules.push({ match: /slow\.svg/, delay: 300, body: '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>', type: 'image/svg+xml' });
  assert.deepEqual(await page.eval(async () => { const p = T.apply({ logo: '/restage/slow.svg?2' }, { format: '1x1' }); T.seek(1); const during = T.canvas.width; await p; return [during, T.canvas.width, T.time]; }), [1920, 1080, 1]);
  await reset();
});
test('apply: a bad image is reported on its slot, then clears', async () => {
  site.rules.push({ match: /broken\.png/, body: 'not an image', type: 'image/png' });
  for (const url of ['nope.png', '/restage/broken.png', 'data:image/png;base64,AAAA', 'http://127.0.0.1:1/x.png', 'http://[']) {
    const issues = await page.eval(async (logo) => { await T.apply({ logo }); return T.check(); }, url);
    assert.deepEqual(issues.map((i) => [i.slot, i.level, i.type]), [['logo', 'error', 'image']], url);
  }
  assert.deepEqual(await page.eval(async (logo) => { await T.apply({ logo }); return T.check(); }, PIXEL), []);
  await reset();
});
test('apply: a failed image can be retried', async () => {
  site.rules.push({ match: /later\.svg/, status: 503 });
  assert.equal(await page.eval(async () => { await T.apply({ logo: '/restage/later.svg' }); return T.check().length; }), 1);
  site.rules[0] = { match: /later\.svg/, body: '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>', type: 'image/svg+xml' };
  assert.equal(await page.eval(async () => { await T.apply({ logo: '/restage/later.svg' }); return T.check().length; }), 0);
  await reset();
});
test('apply: locked slots and unknown slots change nothing', async () => {
  assert.equal(await page.eval(async () => {
    const snap = () => { const c = document.createElement('canvas'); c.width = T.canvas.width; c.height = T.canvas.height; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(T.canvas, 0, 0); return x.getImageData(0, 0, c.width, c.height).data; };
    await T.apply({}); T.seek(2); snap(); T.seek(2); const a = snap(); await T.apply({ bar: '#ff00ff', nothing: 'x', __proto__: { a: 1 } }); const b = snap(); return a.some((v, i) => v !== b[i]);
  }), false);
});
test('apply: markup in text stays text', async () => {
  page.reset();
  await page.eval(async () => { for (const s of ['<img src=x onerror="window.pwned=1">', '<script>window.pwned=1</' + 'script>', '"><svg onload=window.pwned=1>', '${window.pwned=1}', 'javascript:window.pwned=1']) { await T.apply({ title: s, legal: s }); T.seek(2); T.check(); } await new Promise((r) => setTimeout(r, 200)); });
  assert.equal(await page.eval(() => window.pwned ?? null), null); assert.deepEqual(page.problems(), []);
  assert.equal(await page.eval(() => document.querySelectorAll('img,svg').length), 0); await reset();
});
test('apply: required text cannot be blank', async () => {
  for (const legal of ['', '   ', null]) assert.deepEqual((await page.eval(async (v) => { await T.apply({ legal: v }); return T.check(); }, legal)).map((i) => [i.slot, i.type]), [['legal', 'missing']]);
  await reset(); assert.deepEqual(await page.eval(() => T.check()), []);
});
test('apply: an unknown format or language falls back to landscape and US English', async () => {
  const r = await page.eval(async () => {
    const snap = () => { const c = document.createElement('canvas'); c.width = T.canvas.width; c.height = T.canvas.height; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(T.canvas, 0, 0); return x.getImageData(0, 0, c.width, c.height).data; };
    for (let i = 0; i < 6; i++) { T.seek(2); snap(); }
    await T.apply({}); T.seek(2); const want = snap(), out = [];
    for (const o of [{ format: '4x5' }, { format: '' }, { format: null }, { locale: 'xx-YY' }, { locale: 'not a locale' }, { locale: '' }, { locale: null }, { format: '9:16', locale: 'de_DE' }]) {
      await T.apply({}, { format: '1x1', locale: 'ar' });
      try { await T.apply({}, o); T.seek(2); T.check(); const got = snap(); if (T.canvas.width !== 1920 || got.some((v, i) => v !== want[i])) out.push(`${JSON.stringify(o)}: different picture`); } catch (e) { out.push(`${JSON.stringify(o)}: ${e.message}`); }
    }
    return out;
  });
  assert.deepEqual(r, []); await reset();
});
test('apply: a new length moves the end, and a shorter one leaves no stale time', async () => {
  assert.deepEqual(await page.eval(async () => {
    const out = []; await T.apply({ hold: 5 }); T.seek(99); out.push(T.duration, T.time); await T.apply({ hold: 0.5 }); out.push(T.duration, T.time); await T.apply({}); out.push(T.duration, T.time); return out;
  }), [8, 7.9999, 3.5, 3.4999, 4, 3.4999]);
});
test('seek: clamps to the clip and survives odd input', async () => {
  assert.deepEqual(await page.eval(() => [-3, 99].map((t) => { T.seek(t); return T.time; })), [0, 3.9999]);
});
