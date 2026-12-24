const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

function solveBezier(x, x1, x2) {
  let lo = 0, hi = 1, s = x;
  for (let i = 0; i < 40; i++) {
    const v = 3 * (1 - s) ** 2 * s * x1 + 3 * (1 - s) * s * s * x2 + s ** 3;
    if (Math.abs(v - x) < 1e-7) break;
    if (v < x) lo = s; else hi = s;
    s = (lo + hi) / 2;
  }
  return s;
}

export function bezier(x, x1, y1, x2, y2, from = 0, to = 1) {
  if (x <= 0) return from;
  if (x >= 1) return to;
  const s = solveBezier(x, clamp(x1, 0, 1), clamp(x2, 0, 1)), r = 1 - s;
  return r ** 3 * from + 3 * r * r * s * y1 + 3 * r * s * s * y2 + s ** 3 * to;
}

// Adobe keyframes: { t, v, o: [influence%, speed], i: [influence%, speed], hold, linear }.
// Speed is in value units per second. `o` leaves this key, `i` arrives at it.
export function keyed(keys, t) {
  if (t <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.v;
  let n = 1;
  while (keys[n].t <= t) n++;
  const a = keys[n - 1], b = keys[n];
  if (a.hold) return a.v;
  const span = b.t - a.t, x = (t - a.t) / span;
  const pick = (e, d) => (Array.isArray(e?.[0]) ? e[d] ?? e[0] : e) ?? [100 / 3, 0];
  const mix = (p, q, d, dist) => {
    if (a.linear && b.linear) return p + (q - p) * x;
    const [oi, os] = pick(a.o, d), [ii, is] = pick(b.i, d);
    const x1 = oi / 100, x2 = 1 - ii / 100, rise = os * x1 * span, fall = is * (ii / 100) * span;
    if (dist === undefined) return bezier(x, x1, p + rise, x2, q - fall, p, q);
    return dist < 1e-9 ? p : p + (q - p) * bezier(x, x1, rise / dist, x2, 1 - fall / dist);
  };
  if (!Array.isArray(a.v)) return mix(a.v, b.v, 0);
  if (Array.isArray(a.o?.[0])) return a.v.map((p, d) => mix(p, b.v[d], d));
  const dist = Math.hypot(...a.v.map((p, d) => b.v[d] - p));
  return a.v.map((p, d) => mix(p, b.v[d], 0, dist));
}

export const LOCALES = {
  'en-US': { name: 'English (US)', dir: 'ltr' },
  'en-GB': { name: 'English (UK)', dir: 'ltr' },
  'de-DE': { name: 'German', dir: 'ltr' },
  'fr-FR': { name: 'French', dir: 'ltr' },
  'es-ES': { name: 'Spanish', dir: 'ltr' },
  'ja-JP': { name: 'Japanese', dir: 'ltr', font: 'Noto Sans JP' },
  'ar': { name: 'Arabic', dir: 'rtl', font: 'Noto Sans Arabic' },
  'hi-IN': { name: 'Hindi', dir: 'ltr', font: 'Noto Sans Devanagari' },
};

const FACES = [
  ['Lato', 'Lato-Regular.ttf', '400'], ['Lato', 'Lato-Bold.ttf', '700'], ['Lato', 'Lato-Black.ttf', '900'],
  ['Bebas Neue', 'BebasNeue-Regular.ttf', '400'], ['Montserrat', 'Montserrat.ttf', '100 900'],
  ['Noto Sans Arabic', 'NotoSansArabic.ttf', '100 900'], ['Noto Sans JP', 'NotoSansJP.ttf', '100 900'],
  ['Noto Sans Devanagari', 'NotoSansDevanagari.ttf', '100 900'],
];
const loaded = new Map();
export function loadFonts(families) {
  return Promise.all(FACES.filter(([f]) => families.includes(f)).map(([family, file, weight]) => {
    if (!loaded.has(file)) {
      const face = new FontFace(family, `url(${new URL(`../fonts/${file}`, import.meta.url)})`, { weight });
      document.fonts.add(face);
      loaded.set(file, face.load());
    }
    return loaded.get(file);
  }));
}
export const scriptFont = (text) =>
  /[\u0600-\u06ff\u0750-\u077f\ufb50-\ufeff]/.test(text) ? 'Noto Sans Arabic'
    : /[\u3040-\u30ff\u3400-\u9fff\uff00-\uffef]/.test(text) ? 'Noto Sans JP'
      : /[\u0900-\u097f]/.test(text) ? 'Noto Sans Devanagari' : null;
export const isRTL = (text) => /[\u0590-\u08ff\ufb1d-\ufeff]/.test(text);
export const fontStack = (family, weight, size) =>
  `${weight} ${size}px "${family}", "Noto Sans Arabic", "Noto Sans JP", "Noto Sans Devanagari", sans-serif`;

const images = new Map();
export function loadImage(url) {
  if (!url) return Promise.resolve(null);
  if (!images.has(url)) {
    images.set(url, new Promise((ok, no) => {
      const im = new Image();
      im.crossOrigin = 'anonymous';
      im.onload = () => ok(im);
      im.onerror = () => { images.delete(url); no(new Error(`Could not load image ${url.slice(0, 80)}`)); };
      im.src = url;
    }));
  }
  return images.get(url);
}

const measurer = document.createElement('canvas').getContext('2d');
const OPENS = /(?:[\p{Ps}\p{Pi}\p{Sc}¿¡]|(?:^|\s)["'])$/u, KANA = /^[\p{Script=Katakana}ー]+$/u;
// Splits a paragraph where a line may break. Opening brackets, currency signs and numbers stay with what follows,
// and a katakana word stays whole when it fits on a line.
function breakable(para, locale, fitsLine) {
  const units = [];
  let before = '';
  for (const { segment } of new Intl.Segmenter(locale, { granularity: 'word' }).segment(para)) {
    const last = units.at(-1);
    const glued = last !== undefined && !/^\s/.test(segment) && (OPENS.test(before) || (/\p{N}$/u.test(last) && /^[^\p{P}]/u.test(segment)) || (KANA.test(last) && KANA.test(segment) && fitsLine(last + segment)));
    if (glued) units[units.length - 1] += segment; else units.push(segment);
    before = (before + segment).slice(-2);
  }
  return units;
}
// Returns { lines, width, height, size, clipped }. Shrinks to `minScale` before reporting `clipped`.
export function layoutText({ text, family, weight = 400, size, leading = 1.2, tracking = 0, maxWidth = Infinity, maxLines = Infinity, minScale = 1, locale = 'en-US' }) {
  const wrap = (sz) => {
    measurer.font = fontStack(family, weight, sz);
    measurer.letterSpacing = `${(tracking / 1000) * sz}px`;
    const lines = [];
    for (const para of String(text ?? '').split('\n')) {
      let line = '';
      for (const segment of breakable(para, locale, (s) => measurer.measureText(s).width <= maxWidth)) {
        const next = line + segment;
        const punct = /^[\p{P}\s]+$/u.test(segment);
        if (line && !punct && measurer.measureText(next.trimEnd()).width > maxWidth) { lines.push(line.trimEnd()); line = segment.trimStart(); } else line = next;
      }
      lines.push(line.trimEnd());
    }
    return { lines, width: Math.max(0, ...lines.map((l) => measurer.measureText(l).width)) };
  };
  const fits = (r) => r.lines.length <= maxLines && r.width <= maxWidth + 0.5;
  let sz = size, r = wrap(sz);
  while (!fits(r) && sz > size * minScale) { sz = Math.max(size * minScale, sz * 0.97); r = wrap(sz); }
  return { ...r, size: sz, height: r.lines.length * sz * leading, clipped: !fits(r) };
}

export const FORMATS = {
  '16x9': { w: 1920, h: 1080, label: 'Landscape' },
  '1x1': { w: 1080, h: 1080, label: 'Square' },
  '9x16': { w: 1080, h: 1920, label: 'Vertical' },
};

// draw(ctx, t, env) paints one frame and must depend only on its arguments.
// env = { values, format, locale, w, h, images, duration }. check(env) returns issues.
// duration(env) lets values change the length; read Template.duration after each apply().
// manifest replaces manifestUrl. sizes replaces FORMATS, its first entry is used for unknown formats.
// picture(slot, value) loads the picture of an image slot. prepareFrame(t, env) resolves when frame t can be drawn exactly.
export async function createTemplate({ manifestUrl, manifest, sizes = FORMATS, fonts = [], duration, prepare, prepareFrame, picture, draw, check }) {
  manifest ??= await (await fetch(manifestUrl)).json();
  const canvas = document.querySelector('canvas') ?? document.body.appendChild(document.createElement('canvas'));
  const ctx = canvas.getContext('2d', { alpha: true });
  const defaults = Object.fromEntries(manifest.slots.map((s) => [s.id, s.default]));
  let env, turn = 0;
  const T = {
    manifest, canvas, duration: manifest.duration, fps: manifest.fps, time: 0,
    async apply(values = {}, { format, locale = 'en-US' } = {}) {
      const mine = ++turn;
      if (!Object.hasOwn(sizes, format)) [format] = Object.keys(sizes);
      if (!LOCALES[locale]) locale = 'en-US';
      const { w, h } = sizes[format];
      const merged = { ...defaults, ...values };
      for (const s of manifest.slots) if (s.locked) merged[s.id] = s.default;
      const extra = [...new Set(Object.values(merged).map((v) => (typeof v === 'string' ? scriptFont(v) : null)).filter(Boolean))];
      await loadFonts([...fonts, ...extra]);
      const pics = {}, failed = [];
      await Promise.all(manifest.slots.filter((s) => s.type === 'image').map(async (s) => {
        try { pics[s.id] = await (picture ? picture(s, merged[s.id]) : loadImage(merged[s.id] && new URL(merged[s.id], manifestBase).href)); } catch { failed.push(s.id); pics[s.id] = null; }
      }));
      const next = { values: merged, format, locale, w, h, images: pics, failed, manifest };
      next.duration = duration?.(next) ?? manifest.duration;
      if (prepare) await prepare(next);
      if (mine !== turn) return false;
      env = next;
      T.duration = next.duration;
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      T.seek(T.time);
      return true;
    },
    seek(t) {
      T.time = clamp(t, 0, T.duration - 1e-4);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.filter = 'none';
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      draw(ctx, T.time, env);
    },
    check() {
      const issues = (check?.(env) ?? []).slice();
      for (const id of env.failed) issues.push({ slot: id, level: 'error', type: 'image', message: 'Image could not be loaded' });
      for (const s of manifest.slots) if (s.required && !String(env.values[s.id] ?? '').trim()) issues.push({ slot: s.id, level: 'error', type: 'missing', message: `${s.label} is required` });
      return issues;
    },
  };
  if (prepareFrame) T.ready = (t) => prepareFrame(clamp(t, 0, T.duration - 1e-4), env);
  const manifestBase = new URL(manifestUrl ?? '', location.href);
  await T.apply({});
  return T;
}

// Every template page calls this once with its createTemplate promise.
export function expose(promise) { window.Template = promise; }
