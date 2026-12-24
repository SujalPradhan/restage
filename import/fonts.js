import { inflate, join, toBytes, viewOf } from './zip.js';
import { extOf, stemOf } from './media.js';

const BUNDLED = {
  Lato: { weights: [400, 700, 900] }, 'Bebas Neue': { weights: [400] }, Montserrat: { weights: [100, 200, 300, 400, 500, 600, 700, 800, 900] },
  'Noto Sans Arabic': { weights: [100, 200, 300, 400, 500, 600, 700, 800, 900] }, 'Noto Sans JP': { weights: [100, 200, 300, 400, 500, 600, 700, 800, 900] }, 'Noto Sans Devanagari': { weights: [100, 200, 300, 400, 500, 600, 700, 800, 900] },
};
const WEIGHTS = [[/hairline|thin/, 100], [/(extra|ultra)[ -]?light/, 200], [/(semi|demi)[ -]?bold|demi|semibd/, 600], [/(extra|ultra)[ -]?(bold|black)|extrabd|heavy/, 800], [/black|ultra|fat|blk/, 900], [/light|lt$/, 300], [/medi|md$/, 500], [/bold|bd$/, 700]];
const CLASSES = [
  ['mono', /mono|courier|consol|menlo|monaco|\bcode\b|typewriter|terminal/],
  ['script', /script|brush|hand(?!le)|signature|pacifico|lobster|dancing|sacramento|vibes|allura|satisfy|caveat|marker|amatic|calligra|cursive|snell|yesteryear|playlist/],
  ['condensed', /bebas|oswald|anton\b|league gothic|impact|condensed|\bcond?\b|narrow|compressed|tungsten|knockout|druk|teko|fjalla|pathway gothic|big shoulders|trade gothic.*20|sucker/],
  ['serif', /(?<!sans[ -]?)serif|times|georgia|garamond|baskerville|bodoni|didot|playfair|merriweather|\blora\b|minion|caslon|cormorant|slab|rockwell|trajan|cinzel|abril|palatino|cambria|roboto serif|noto serif|prata|vidaloka|bitter/],
  ['geometric', /montserrat|gotham|proxima|poppins|futura|avenir|century gothic|nexa|raleway|gilroy|quicksand|comfortaa|circular|sofia|varela|urbanist|outfit|lexend|jost|spartan|nunito|axiforma|metropolis|kanit|co headline|avantgarde|avant garde|cocogoose|campton|muli\b|mulish|exo\b/],
];
const STAND_IN = { mono: 'Courier New', script: 'Snell Roundhand', condensed: 'Bebas Neue', serif: 'Georgia', geometric: 'Montserrat', plain: 'Lato' };
const GENERIC = { mono: 'monospace', script: 'cursive', serif: 'serif' };

const words = (s) => String(s ?? '').replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim();
const key = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const STYLE = /(?:[ -](?:hairline|thin|extra ?light|ultra ?light|light|regular|roman|book|normal|medium|semi ?bold|demi ?bold|demi|bold|extra ?bold|ultra ?bold|heavy|black|ultra|italic|oblique|it|mt|ps))+$/i;
export function describeFont(postscript, style = {}) {
  const [head, ...rest] = String(postscript ?? '').split('-'), tail = words(rest.join('-')), family = style.family || words(head).replace(STYLE, '') || 'Unknown font';
  const look = `${tail || words(head)} ${style.style ?? ''}`.toLowerCase();
  const weight = Number(style.weight) || (WEIGHTS.find(([re]) => re.test(look.trim()) || re.test(tail.toLowerCase()))?.[1] ?? 400);
  const kind = CLASSES.find(([, re]) => re.test(`${words(head)} ${family} ${tail}`.toLowerCase()))?.[0] ?? 'plain';
  return { family, style: style.style || tail || 'Regular', weight, italic: !!style.italic || /ital|obliq/.test(look), kind };
}

function names(bytes, at) {
  const v = viewOf(bytes), out = {}, n = v.getUint16(at + 2), text = at + v.getUint16(at + 4);
  for (let i = 0; i < Math.min(n, 2000); i++) {
    const r = at + 6 + i * 12; if (r + 12 > bytes.length) break;
    const platform = v.getUint16(r), lang = v.getUint16(r + 4), id = v.getUint16(r + 6), len = v.getUint16(r + 8), from = text + v.getUint16(r + 10);
    if (![1, 2, 4, 6, 16, 17].includes(id) || from + len > bytes.length) continue;
    const raw = bytes.subarray(from, from + len), value = new TextDecoder(platform === 1 ? 'latin1' : 'utf-16be').decode(raw).replace(/\0/g, '').trim();
    if (value && (!out[id] || (platform === 3 && lang === 0x409))) out[id] = value;
  }
  return out[6] || out[1] ? { postscript: out[6] ?? '', family: out[16] ?? out[1] ?? '', style: out[17] ?? out[2] ?? '', full: out[4] ?? '' } : null;
}
// The names inside a font file: [{ postscript, family, style, full }]. WOFF2 is known by its file name only.
export async function readFont(source, fileName) {
  const b = await toBytes(source), v = viewOf(b), guess = [{ postscript: stemOf(fileName), family: describeFont(stemOf(fileName)).family, style: '', full: stemOf(fileName), byName: true }];
  if (b.length < 28) return [];
  const magic = v.getUint32(0);
  try {
    if (magic === 0x774f4632) return guess;
    if (magic === 0x774f4646) {
      for (let i = 0; i < Math.min(v.getUint16(12), 200); i++) {
        const r = 44 + i * 20; if (v.getUint32(r) !== 0x6e616d65) continue;
        const from = v.getUint32(r + 4), packed = v.getUint32(r + 8), full = v.getUint32(r + 12), raw = b.subarray(from, from + packed);
        const t = packed < full ? await inflate(raw, { format: 'deflate', limit: 4e6 }).then((x) => join(x.parts, x.size)) : raw, found = names(t, 0);
        return found ? [found] : guess;
      }
      return guess;
    }
    const starts = magic === 0x74746366 ? Array.from({ length: Math.min(v.getUint32(8), 64) }, (_, i) => v.getUint32(12 + i * 4)) : [0x00010000, 0x4f54544f, 0x74727565].includes(magic) ? [0] : null;
    if (!starts) return [];
    const out = [];
    for (const s of starts) for (let i = 0; i < Math.min(v.getUint16(s + 4), 200); i++) { const r = s + 12 + i * 16; if (v.getUint32(r) === 0x6e616d65) { const f = names(b, v.getUint32(r + 8)); if (f) out.push(f); } }
    return out.length ? out : guess;
  } catch { return guess; }
}
export const isFont = (name) => /^(ttf|otf|ttc|woff2?)$/.test(extOf(name));

async function installed(postscript, full) {
  if (typeof FontFace === 'undefined') return false;
  const safe = (s) => s.replace(/["\\\n]/g, '');
  try { await new FontFace('restage-probe', [postscript, full].filter(Boolean).map((s) => `local("${safe(s)}")`).join(', ')).load(); return true; } catch { return false; }
}
const nearest = (list, w) => list.reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) || (Math.abs(b - w) === Math.abs(a - w) && w >= 500 && b > a) ? b : a));

// used: { [postscript]: { family, style, weight, italic, lower } }. supplied: [{ name, blob, faces }].
// Returns { [postscript]: { family, style, status, use, weight, italic, fallback, blob?, note } }.
export async function resolveFonts(used, supplied = [], { hasLocal = installed } = {}) {
  const out = {};
  for (const [ps, style] of Object.entries(used)) {
    const d = describeFont(ps, style), label = `${d.family}${/^(regular|normal|roman)?$/i.test(d.style) ? '' : ` ${d.style}`}`, base = { family: d.family, style: d.style, weight: d.weight, italic: d.italic };
    const face = supplied.flatMap((f) => f.faces.map((n) => ({ f, n }))), hit = face.find(({ n }) => key(n.postscript) === key(ps) || key(n.full) === key(ps)) ?? face.find(({ n }) => key(n.family) === key(d.family) && describeFont(n.postscript || n.full, { style: n.style }).weight === d.weight && /ital|obliq/i.test(n.style || n.postscript) === d.italic);
    if (hit) { out[ps] = { ...base, status: 'supplied', use: `Imported ${ps}`, blob: hit.f.blob, file: hit.f.name, note: `${label}: using the font file you added.` }; continue; }
    const own = Object.keys(BUNDLED).find((f) => key(f) === key(d.family) || key(f) === key(ps.split('-')[0]));
    if (own && !d.italic && BUNDLED[own].weights.includes(d.weight)) { out[ps] = { ...base, status: 'exact', use: own, note: `${label}: the same font.` }; continue; }
    if (await hasLocal(ps, `${d.family} ${d.style}`.trim())) { out[ps] = { ...base, status: 'local', use: `Installed ${ps}`, local: [ps, `${d.family} ${d.style}`.trim()], note: `${label}: the copy installed on this computer.` }; continue; }
    const kind = d.kind === 'condensed' && style.lower ? 'plain' : d.kind, use = own ?? STAND_IN[kind], weights = BUNDLED[use]?.weights;
    out[ps] = { ...base, status: 'substitute', use, weight: weights ? nearest(weights, d.weight) : d.weight >= 600 ? 700 : 400, ...(GENERIC[kind] && { fallback: GENERIC[kind] }), note: `${label} is not on this computer. ${use === own ? 'The closest cut of the same font' : use} is used instead.` };
  }
  return out;
}

const live = new WeakMap();
// Makes supplied and installed fonts available to the page under their `use` name.
export async function installFonts(fonts, set = globalThis.document?.fonts ?? globalThis.fonts) {
  if (!set) return;
  if (!live.has(set)) live.set(set, new Map());
  const done = live.get(set);
  await Promise.all(Object.values(fonts ?? {}).map(async (f) => {
    if (!['supplied', 'local'].includes(f.status) || done.get(f.use) === (f.blob ?? true)) return;
    const face = new FontFace(f.use, f.blob ? await f.blob.arrayBuffer() : f.local.map((s) => `local("${s.replace(/["\\\n]/g, '')}")`).join(', '));
    try { await face.load(); set.add(face); done.set(f.use, f.blob ?? true); } catch { /* The page's fallback font is drawn. */ }
  }));
}
export async function readFonts(files) {
  const out = [];
  for (const f of files) try { const blob = await f.blob(), faces = await readFont(blob, f.name); if (faces.length) out.push({ name: f.name, blob, faces }); } catch { /* Damaged fonts are left out. */ }
  return out;
}
