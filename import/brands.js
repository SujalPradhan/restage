import { contrast, luminance } from './fields.js';

const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hex = (c) => `#${c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;
const blend = (a, b, k) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * k)); };
const chroma = (h) => { const c = rgb(h); return (Math.max(...c) - Math.min(...c)) / 255; };
const WHITE = '#ffffff';

// The ink that reads best on a colour, trying the wanted ones in order.
export function readable(on, wanted, least = 4.5) {
  for (const c of wanted) if (contrast(c, on) >= least) return c;
  const pool = [...wanted, WHITE, '#101114']; return pool.reduce((a, b) => (contrast(b, on) > contrast(a, on) ? b : a));
}

// Maps a brand's colours on to the project's by role: ground, shapes from large to small, then text that stays readable.
export function brandColours(slots, brand) {
  const P = brand.colors.primary.toLowerCase(), S = brand.colors.secondary.toLowerCase(), A = brand.colors.accent.toLowerCase(), dark = [P, S, A].reduce((a, b) => (luminance(b) < luminance(a) ? b : a));
  const out = {}, list = slots.filter((s) => s.type === 'color' && !s.locked && /^#[\da-f]{6}$/i.test(s.default)), ground = list.find((s) => s.role === 'background');
  const quiet = (d) => (luminance(d) > 0.8 ? (d.toLowerCase() === WHITE ? WHITE : blend(WHITE, P, 0.05)) : luminance(d) < 0.03 ? dark : null);
  if (ground) out[ground.id] = luminance(ground.default) > 0.35 ? (chroma(ground.default) > 0.25 ? S : quiet(ground.default) ?? blend(WHITE, P, 0.12)) : luminance(ground.default) < 0.0015 && ground.share > 0.98 ? dark : chroma(ground.default) > 0.35 && luminance(ground.default) > 0.12 ? S : dark;
  const under = (s) => { const o = s.over; return o === 'picture' || !o ? null : out[o] ?? list.find((x) => x.id === o)?.default ?? null; };
  const bright = [S, A, P].filter((c, i, l) => l.indexOf(c) === i), given = new Map(); let turn = ground && out[ground.id] === S ? 1 : 0;
  for (const s of list.filter((x) => x !== ground && x.role !== 'text').sort((a, b) => (b.share ?? 0) - (a.share ?? 0))) {
    const d = s.default.toLowerCase(); let c = given.get(d);
    if (!c) { c = quiet(d) ?? (chroma(d) < 0.12 ? blend(dark, WHITE, Math.sqrt(luminance(d))) : bright[turn++ % bright.length]); given.set(d, c); }
    const back = under(s) ?? (ground && out[ground.id]);
    if (back && contrast(d, s.over && s.over !== 'picture' ? list.find((x) => x.id === s.over)?.default ?? d : ground.default) > 1.4 && contrast(c, back) < 1.4) c = readable(back, [...bright, WHITE, dark], 1.6);
    out[s.id] = c;
  }
  for (const s of list.filter((x) => x !== ground && x.role === 'text')) {
    const d = s.default.toLowerCase(), back = under(s), like = quiet(d) ?? (chroma(d) < 0.12 ? (luminance(d) > 0.4 ? WHITE : dark) : luminance(d) > 0.5 ? A : S);
    out[s.id] = back ? readable(back, [like, WHITE, dark]) : s.over === 'picture' || !ground ? (luminance(d) > 0.4 ? WHITE : like) : readable(out[ground.id], [like, WHITE, dark]);
  }
  return out;
}

export async function loadLibrary() {
  const url = new URL('../library/index.json', import.meta.url);
  try { if (url.protocol === 'file:') return JSON.parse(await (await import('node:fs/promises')).readFile(url, 'utf8')); return await (await fetch(url)).json(); } catch { return { brands: [] }; }
}

// presets.json for an imported project: each library brand's colours and logo.
export function buildPresets(manifest, library) {
  const brands = {};
  for (const b of library?.brands ?? []) {
    const v = brandColours(manifest.slots, b);
    for (const s of manifest.slots) if (s.type === 'image' && !s.locked && /logo/i.test(s.id)) { const ground = manifest.slots.find((x) => x.role === 'background'), back = ground ? v[ground.id] ?? ground.default : '#000000'; v[s.id] = `../../library/${luminance(back) > 0.4 ? b.logo : b.logoLight ?? b.logo}`; }
    if (Object.keys(v).length) brands[b.id] = v;
  }
  return { brands, translations: {} };
}
