// Checks that run inside a template page. Each returns a list of problems, empty when all is well.
export const FORMATS = ['16x9', '1x1', '9x16'];

// Runs in the page.
function install() {
  const cpu = document.createElement('canvas'), x = cpu.getContext('2d', { willReadFrequently: true });
  const dot = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); dot.canvas.width = dot.canvas.height = 1;
  const T = window.T;
  const Q = window.QA = {
    snap() { const c = T.canvas; if (cpu.width !== c.width || cpu.height !== c.height) { cpu.width = c.width; cpu.height = c.height; } x.globalCompositeOperation = 'copy'; x.drawImage(c, 0, 0); return x.getImageData(0, 0, c.width, c.height).data; },
    at(t) { T.seek(t); return Q.snap(); },
    hash(d) { let h = 0x811c9dc5; for (const v of new Uint32Array(d.buffer)) h = Math.imul(h ^ v, 0x01000193) ^ (h >>> 13); return h >>> 0; },
    diff(a, b, level = 16) { if (a.length !== b.length) return Infinity; let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]), Math.abs(a[i + 3] - b[i + 3])) > level) n++; return n; },
    // Copying one pixel out forces every queued drawing step to finish.
    flush() { dot.drawImage(T.canvas, 0, 0); return dot.getImageData(0, 0, 1, 1).data[0]; },
    picture() { const c = document.createElement('canvas'); c.width = 600; c.height = 400; const g = c.getContext('2d'); for (let i = 0; i < 36; i++) { g.fillStyle = i % 2 ? '#ff00c8' : '#00ff3c'; g.fillRect((i % 6) * 100, Math.floor(i / 6) * 67, 100, 67); } return Q.pic ??= c.toDataURL(); },
    // Records every string drawn, with its box in canvas pixels when it goes to the visible canvas.
    async trace(fn) {
      const log = [], undo = [];
      for (const P of [CanvasRenderingContext2D.prototype, OffscreenCanvasRenderingContext2D.prototype]) for (const k of ['fillText', 'strokeText']) {
        const real = P[k]; undo.push(() => { P[k] = real; });
        P[k] = function (s, px, py, ...r) {
          const m = this.measureText(s), t = this.getTransform(), main = this.canvas === T.canvas;
          const pts = [[-m.actualBoundingBoxLeft, -m.actualBoundingBoxAscent], [m.actualBoundingBoxRight, -m.actualBoundingBoxAscent], [-m.actualBoundingBoxLeft, m.actualBoundingBoxDescent], [m.actualBoundingBoxRight, m.actualBoundingBoxDescent]].map(([dx, dy]) => t.transformPoint(new DOMPoint(px + dx, py + dy)));
          log.push({ s: String(s), main, alpha: this.globalAlpha, blank: !String(s).trim(), box: [Math.min(...pts.map((p) => p.x)), Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.y))] });
          return real.call(this, s, px, py, ...r);
        };
      }
      try { await fn(log); } finally { undo.forEach((f) => f()); }
      return log;
    },
    norm: (s) => String(s ?? '').normalize('NFC').toUpperCase().replace(/[\s\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069]/g, ''),
    // True when the drawn strings, in any order, can be laid end to end to spell the value.
    spelled(value, log) {
      const want = Q.norm(value), parts = [...new Set(log.map((l) => Q.norm(l.s)).filter(Boolean))];
      const reach = new Uint8Array(want.length + 1); reach[0] = 1;
      for (let i = 0; i < want.length; i++) if (reach[i]) for (const p of parts) if (want.startsWith(p, i)) reach[i + p.length] = 1;
      return !!reach[want.length];
    },
    slotTime(s) { return s.time ?? T.manifest.groups.find((g) => g.id === s.group)?.time ?? T.manifest.posterTime; },
    // Lets the browser settle on one drawing path so that later comparisons are fair.
    warm() { for (let i = 0; i < 6; i++) Q.at(T.manifest.posterTime); },
  };
}

export async function openTemplate(page, site, id, query = '') {
  page.reset();
  await page.goto(site.url(`templates/${id}/template.html${query}`));
  await page.evalFor(20_000, async () => { window.unhandled = []; addEventListener('unhandledrejection', (e) => unhandled.push(String(e.reason?.message ?? e.reason))); window.T = await window.Template; });
  await page.eval(`(${install})()`);
  return page.eval(() => T.manifest);
}

export const contractProblems = (page) => page.eval(async () => {
  const out = [], bad = (s) => out.push(s);
  if (!(window.Template instanceof Promise)) bad('window.Template is not a promise');
  if (!(T.canvas instanceof HTMLCanvasElement)) bad('canvas is missing');
  for (const k of ['apply', 'seek', 'check']) if (typeof T[k] !== 'function') bad(`${k}() is missing`);
  if (Math.abs(T.duration - T.manifest.duration) > 0.05) bad(`plays for ${T.duration}s, manifest says ${T.manifest.duration}s`);
  if (T.fps !== T.manifest.fps) bad('fps differs from the manifest');
  for (const [f, w, h] of [['1x1', 1080, 1080], ['9x16', 1080, 1920], ['16x9', 1920, 1080]]) {
    if (await T.apply({}, { format: f }) !== true) bad(`${f}: apply() did not return true`);
    if (T.canvas.width !== w || T.canvas.height !== h) bad(`${f}: canvas is ${T.canvas.width}x${T.canvas.height}`);
    const d = QA.at(T.manifest.posterTime), seen = new Set(); for (let i = 0; i < d.length; i += 4000) if (d[i + 3] > 8) seen.add(`${d[i] >> 4},${d[i + 1] >> 4},${d[i + 2] >> 4}`);
    if (seen.size < 2) bad(`${f}: the poster frame is blank`);
  }
  if (!Array.isArray(T.check())) bad('check() does not return a list');
  await T.apply({}); return out;
});

// Every unlocked slot must alter the picture at its time; locked ones must not.
export const slotProblems = (page, format = '16x9') => page.evalFor(58_000, async (format) => {
  const out = []; await T.apply({}, { format }); QA.warm();
  const length = T.duration;
  for (const s of T.manifest.slots) {
    if (s.type === 'audio') continue;
    const t = QA.slotTime(s), v = { text: 'Qx 88', color: s.default?.toLowerCase?.() === '#13f07b' ? '#ff00aa' : '#13f07b', image: QA.picture(), number: s.default === s.max ? s.min : s.max, select: s.options?.map((o) => o.value ?? o).find((o) => o !== s.default) }[s.type];
    await T.apply({}, { format }); const a = QA.at(t);
    await T.apply({ [s.id]: v }, { format }); const n = QA.diff(a, QA.at(t));
    if (s.locked) { if (n) out.push(`${s.id}: locked, but a new value changes ${n} pixels`); continue; }
    if (T.duration !== length || n >= 40) continue;
    const when = [], times = Array.from({ length: 24 }, (_, k) => (length * (k + 0.5)) / 24);
    const changed = times.map((q) => QA.hash(QA.at(q))); await T.apply({}, { format }); times.forEach((q, k) => { if (QA.hash(QA.at(q)) !== changed[k]) when.push(q.toFixed(1)); });
    out.push(`${s.id}: no visible change at ${t}s (${n} pixels)${when.length ? `, but it shows at ${when.slice(0, 6).join(', ')}s` : ', nor anywhere in the clip'}`);
  }
  await T.apply({}); return out;
}, format);

export const determinismProblems = (page, format = '16x9') => page.evalFor(55_000, async (format) => {
  const out = [], m = T.manifest; await T.apply({}, { format }); QA.warm();
  const times = [...new Set([0, m.posterTime, T.duration - 1 / m.fps, ...m.groups.map((g) => g.time), ...Array.from({ length: 14 }, (_, i) => T.duration * ((i * 0.618034) % 1))])].sort((a, b) => a - b);
  const pass = (list) => new Map(list.map((t) => [t, QA.hash(QA.at(t))]));
  const base = pass(times), same = (name, got) => { const bad = times.filter((t) => got.get(t) !== base.get(t)); if (bad.length) out.push(`${name}: ${bad.length} of ${times.length} frames differ, first at ${bad[0].toFixed(3)}s`); };
  same('same frames again', pass(times));
  same('same frame drawn twice in a row', new Map(times.map((t) => { QA.at(t); return [t, QA.hash(QA.at(t))]; })));
  same('backwards', pass([...times].reverse()));
  same('jumping about', pass([...times].sort((a, b) => ((a * 7919) % 1) - ((b * 7919) % 1))));
  const other = Object.fromEntries(m.slots.filter((s) => s.type === 'text' || s.type === 'color').map((s) => [s.id, s.type === 'text' ? 'Something else entirely' : '#00aa55']));
  await T.apply(other, { format: format === '1x1' ? '9x16' : '1x1', locale: 'de-DE' }); T.seek(T.duration / 2); T.check(); await T.apply({}, { format });
  same('after changing everything and back', pass(times));
  await T.apply({}); return out;
}, format);

const NASTY = {
  text: ['', ' ', '\n\n', 'A', 'x'.repeat(400), 'word '.repeat(800), 'Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz', '👩‍👩‍👧‍👦🏳️‍🌈👍🏽', 'مرحبا hello 123 שלום', 'क्ष्म्य '.repeat(60), '日本語'.repeat(120), '\u0000\u0007\ud800', '<b>hi</b><script>window.pwned=1</' + 'script>', '\u202eabc', 'e\u0301'.repeat(30), 0, 12.5, null, true, 'مـ'.repeat(200)],
  number: [0, -1, 1e9, 'NaN!', 'Infinity!', '', 'abc', '50', null, 0.001],
  color: ['', 'nonsense', '#12', '#ffffff00', 'rgb(1,2,3)', null, 'url(#a)', '#000000'],
  image: ['', 'missing.png', 'data:image/png;base64,AAAA', null, 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="1" height="4000"/>', 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4000 1"/>'],
  audio: ['', 'x.m4a', null], select: ['', 'zzz', null],
};
export const fuzzProblems = (page, { rounds = 60, seed = 1 } = {}) => page.evalFor(58_000, async (rounds, seed, NASTY) => {
  const out = [], m = T.manifest, LOCALES = ['en-US', 'de-DE', 'ja-JP', 'ar', 'hi-IN', 'xx-YY', 'not a locale', '', null], FORMATS = ['16x9', '1x1', '9x16', '4x5', '', null];
  const real = (v) => ({ 'NaN!': NaN, 'Infinity!': Infinity }[v] ?? v);
  let r = seed >>> 0; const rnd = () => { r = (r + 0x6d2b79f5) >>> 0; let t = Math.imul(r ^ (r >>> 15), 1 | r); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
  const pick = (a) => a[Math.floor(rnd() * a.length)], stop = performance.now() + 50_000; let done = 0;
  const plans = [{ text: '' }, { text: 'word '.repeat(800) }, { text: 'x'.repeat(400) }, { image: '' }, { number: NaN }, { color: '' }, { text: undefined, number: undefined, color: undefined, image: undefined }].map((p) => Object.fromEntries(m.slots.filter((s) => s.type in p).map((s) => [s.id, p[s.type]])));
  for (let i = 0; i < rounds + plans.length && performance.now() < stop; i++, done++) {
    const values = plans[i] ?? Object.fromEntries(m.slots.filter(() => rnd() < 0.5).map((s) => [s.id, real(pick(NASTY[s.type] ?? [null]))])), format = pick(FORMATS), locale = pick(LOCALES);
    const say = () => JSON.stringify(Object.fromEntries(Object.entries(values).slice(0, 4).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 24) : String(v)])));
    let step = 'apply'; const t0 = performance.now();
    try {
      await T.apply(values, { format, locale });
      if (!(T.duration > 0 && Number.isFinite(T.duration))) throw new Error(`duration became ${T.duration}`);
      for (const t of [0, T.duration * rnd(), QA.slotTime(pick(m.slots)), T.duration]) { step = `seek(${t.toFixed(2)})`; T.seek(t); }
      step = 'check';
      for (const x of T.check()) {
        const ok = m.slots.some((s) => s.id === x.slot) && ['error', 'warning', 'warn', 'info'].includes(x.level) && x.type && x.message && (x.time === undefined || (x.time >= 0 && x.time <= T.duration));
        if (!ok) throw new Error(`malformed issue ${JSON.stringify(x)}`);
      }
    } catch (e) { out.push(`round ${i} ${format} ${locale} ${step}: ${e.message} with ${say()}`); }
    const ms = performance.now() - t0; if (ms > 4000) out.push(`round ${i} ${format} ${locale}: took ${Math.round(ms)} ms with ${say()}`);
    if (out.length > 8) break;
  }
  if (done < Math.min(rounds, 20)) out.push(`only ${done} rounds finished in time`);
  if (window.pwned) out.push('markup in text was executed');
  out.push(...unhandled.map((u) => `unhandled rejection: ${u}`)); unhandled.length = 0;
  await T.apply({}); return out;
}, rounds, seed, NASTY);

// Shipped content must be shown whole, inside the canvas, without texts on top of each other, and without warnings.
export const shippedProblems = (page, cases) => page.evalFor(58_000, async (cases) => {
  const out = [], m = T.manifest, texts = m.slots.filter((s) => s.type === 'text');
  for (const { name, values, format, locale } of cases) {
    const say = (s) => out.push(`${name} ${format}: ${s}`), logs = new Map();
    const all = await QA.trace(async (log) => {
      await T.apply(values, { format, locale });
      for (const t of new Set([...texts.map((s) => QA.slotTime(s)), m.posterTime])) { const from = log.length; T.seek(t); logs.set(t, log.slice(from)); }
    });
    for (const i of T.check()) say(`check() reports ${i.type} on ${i.slot}: ${i.message}`);
    const merged = { ...Object.fromEntries(m.slots.map((s) => [s.id, s.default])), ...values }, w = T.canvas.width, h = T.canvas.height;
    for (const s of texts) if (String(merged[s.id] ?? '').trim() && !QA.spelled(merged[s.id], all)) say(`${s.id} is not drawn in full: "${String(merged[s.id]).slice(0, 50)}"`);
    for (const [t, log] of logs) {
      const boxes = new Map();
      for (const l of log.filter((l) => l.main && l.alpha > 0.5 && !l.blank)) {
        const [a, b, c, d] = l.box; if (a < -1 || b < -1 || c > w + 1 || d > h + 1) say(`"${l.s.slice(0, 40)}" leaves the canvas at ${t}s (${l.box.map(Math.round)})`);
        const n = QA.norm(l.s), own = texts.filter((s) => n.length > 1 && QA.norm(merged[s.id]).includes(n)); if (own.length !== 1) continue;
        const o = boxes.get(own[0].id); boxes.set(own[0].id, o ? [Math.min(o[0], a), Math.min(o[1], b), Math.max(o[2], c), Math.max(o[3], d)] : [...l.box]);
      }
      const e = [...boxes];
      for (let i = 0; i < e.length; i++) for (let j = i + 1; j < e.length; j++) { const p = e[i][1], q = e[j][1], dx = Math.min(p[2], q[2]) - Math.max(p[0], q[0]), dy = Math.min(p[3], q[3]) - Math.max(p[1], q[1]); if (dx > 10 && dy > 10) say(`${e[i][0]} and ${e[j][0]} overlap by ${Math.round(dx)}x${Math.round(dy)} at ${t}s`); }
    }
  }
  await T.apply({}); return [...new Set(out)];
}, cases);

// Grows each text word by word. Until check() reports it, every letter must be on the canvas; in the end it must be reported.
export const overflowProblems = (page, format, { word = 'Leistung', locale = 'de-DE', slots } = {}) => page.evalFor(58_000, async (format, word, locale, only) => {
  const out = [];
  for (const s of T.manifest.slots.filter((s) => s.type === 'text' && !s.locked && (!only || only.includes(s.id)))) {
    let told = false; const t = QA.slotTime(s), say = (x) => { out.push(`${s.id} ${format}: ${x}`); told = true; };
    for (const n of [1, 2, 3, 4, 6, 8, 11, 15, 21, 30, 45, 70, 110, 170, 260, 400]) {
      const value = Array.from({ length: n }, (_, i) => (i ? word + (i + 1) : word)).join(' '), want = QA.norm(value), marks = [];
      const log = await QA.trace(async (all) => { await T.apply({ [s.id]: value }, { format, locale }); for (const q of new Set([t, T.manifest.posterTime])) { marks.push(all.length); T.seek(q); } });
      if (T.check().some((i) => i.slot === s.id && i.type === 'overflow')) { told = true; if (n === 1) say('a single short word is reported as too long'); break; }
      const w = T.canvas.width, h = T.canvas.height; const mine = log.filter((l) => QA.norm(l.s) && want.includes(QA.norm(l.s)));
      // Letters per pass, so that a second pass cannot make up for a missing line.
      const count = (list) => list.filter((l) => mine.includes(l)).reduce((k, l) => k + QA.norm(l.s).length, 0), parts = [log.slice(0, marks[0]).filter((l) => !l.main), ...marks.map((a, i) => log.slice(a, marks[i + 1]))];
      const letters = QA.spelled(value, mine) ? Math.max(...parts.map(count)) : Math.min(want.length - 1, Math.max(...parts.map(count))), tall = Math.min(...mine.map((l) => l.box[3] - l.box[1]));
      if (letters < want.length) say(`${n} words are cut (${letters} of ${want.length} letters drawn) and check() says nothing`);
      else if (mine.some((l) => l.main && l.alpha > 0.5 && (l.box[0] < -1 || l.box[1] < -1 || l.box[2] > w + 1 || l.box[3] > h + 1))) say(`${n} words leave the canvas and check() says nothing`);
      else if (tall < 6) say(`${n} words shrink to ${tall.toFixed(1)} px and check() says nothing`);
      if (told) break;
    }
    if (!told) say('400 words are never reported');
  }
  await T.apply({}); return out;
}, format, word, locale, slots);

export const requiredProblems = (page) => page.eval(async () => {
  const out = [];
  for (const s of T.manifest.slots.filter((s) => s.required)) for (const v of ['', '   ']) { await T.apply({ [s.id]: v }); if (!T.check().some((i) => i.slot === s.id && i.level === 'error')) out.push(`${s.id}: required, but blank is accepted`); }
  await T.apply({}); return out;
});

// Time to draw one frame, including the work of the graphics process. Each frame counts at its fastest of up to five, so other work on the machine matters less.
export const drawCost = (page, format) => page.evalFor(40_000, async (format) => {
  await T.apply({}, { format }); QA.warm();
  const ms = Array(60).fill(Infinity), start = performance.now();
  for (let pass = 0; pass < 5 && performance.now() - start < 10_000; pass++) for (let i = 0; i < 60; i++) { const t0 = performance.now(); T.seek((T.duration * i) / 60); QA.flush(); ms[i] = Math.min(ms[i], performance.now() - t0); }
  await T.apply({}); ms.sort((a, b) => a - b); return { median: ms[30], p95: ms[57], max: ms[59] };
}, format);

// A number slot measured in seconds sets the length of the clip.
export const lengthProblems = (page) => page.evalFor(40_000, async () => {
  const out = [], near = (a, b) => Math.abs(a - b) < 1e-6; QA.warm();
  for (const s of T.manifest.slots.filter((s) => s.type === 'number' && s.unit === 's' && !s.locked)) {
    const bad = (t) => out.push(`${s.id}: ${t}`);
    await T.apply({}); const base = T.duration, short = base - (s.default - s.min);
    await T.apply({ [s.id]: s.max }); if (!near(T.duration - base, s.max - s.default)) bad(`${s.max - s.default}s more makes the clip ${(T.duration - base).toFixed(3)}s longer`);
    T.seek(1e6); if (!near(T.time, T.duration - 1e-4)) bad('seek is not limited to the new length');
    const end = QA.hash(QA.snap());
    await T.apply({ [s.id]: s.min }); if (!near(T.duration, short)) bad('the length is wrong after making it shorter');
    if (T.time >= T.duration) bad(`time ${T.time} is past the end after making it shorter`);
    if (QA.hash(QA.snap()) !== QA.hash(QA.at(T.duration))) bad('the picture is stale after making it shorter');
    await T.apply({ [s.id]: s.max }); T.seek(1e6); if (QA.hash(QA.snap()) !== end) bad('the last frame differs the second time');
    await Promise.all([T.apply({ [s.id]: s.max }), T.apply({ [s.id]: s.min })]); if (!near(T.duration, short)) bad('an older change overrode a newer one');
    for (const v of [NaN, 'abc', '', null, -5, 1e9]) { await T.apply({ [s.id]: v }); if (!(T.duration > 0 && T.duration < 3600)) bad(`${v} makes the clip ${T.duration}s long`); }
  }
  await T.apply({}); return out;
});
