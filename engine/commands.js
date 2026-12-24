// Turns plain requests into slot values. Pure and synchronous: no network, no DOM, no imports.
// Slots, groups and labels come from the manifest, so any template with sensible labels works.
//
// interpret(prompt, { manifest, values, format, locale, library, presets, focus })
//   focus: optional label or id of the group open on screen, such as "Product 2" or "scene3". A field named without
//   saying which one means the one in this group. Naming another one always wins.
// -> { values, format?, locale?, brand?, action?, choices?, reply, understood }
//   values: only the slots that change. action: "undo" or "redo", for the caller to carry out.
//   choices: up to six { label, prompt } when the reply asks a question. Each prompt is a complete request, to be sent
//   after the changes in this result have been applied.
//   understood: false when nothing was changed because the request was unclear or not possible.

export const LIBRARY_BASE = '../../library/';
export const MAX_TEXT = 500;
const MAX_PROMPT = 4000;

export const FORMAT_NAMES = { '16x9': 'landscape', '1x1': 'square', '9x16': 'vertical' };
export const LOCALE_NAMES = {
  'en-US': 'English', 'en-GB': 'British English', 'de-DE': 'German', 'fr-FR': 'French', 'es-ES': 'Spanish', 'ja-JP': 'Japanese', ar: 'Arabic', 'hi-IN': 'Hindi',
};

const words = (s) => s.split(' ');
const FORMAT_WORDS = {
  '9x16': ['vertical', 'portrait', 'tall', 'upright', '9:16', '9x16', '9 by 16', 'instagram stories', 'instagram story', 'insta story', 'insta stories', 'story', 'stories', 'instagram reels', 'instagram reel', 'insta reel', 'insta reels', 'ig story', 'ig stories', 'ig reel', 'ig reels', 'facebook story', 'facebook stories', 'facebook reel', 'facebook reels', 'reel', 'reels', 'tiktok', 'tik tok', 'youtube shorts', 'youtube short', 'shorts', 'snapchat', 'mobile', 'phone', 'phones'],
  '1x1': ['square', '1:1', '1x1', '1 by 1', 'instagram post', 'instagram posts', 'instagram feed', 'insta post', 'insta posts', 'insta feed', 'ig post', 'ig posts', 'ig feed', 'facebook post', 'facebook posts', 'facebook feed', 'linkedin post', 'linkedin posts', 'linkedin feed'],
  '16x9': ['landscape', 'horizontal', 'widescreen', 'wide', '16:9', '16x9', '16 by 9', 'youtube', 'tv', 'television', 'desktop'],
};
const LOCALE_WORDS = {
  'en-GB': ['british english', 'uk english', 'english uk', 'en-gb', 'british'],
  'en-US': ['american english', 'us english', 'english us', 'english', 'en-us', 'american'],
  'de-DE': ['german', 'deutsch', 'de-de'],
  'fr-FR': ['french', 'français', 'francais', 'fr-fr'],
  'es-ES': ['spanish', 'español', 'espanol', 'es-es'],
  'ja-JP': ['japanese', '日本語', 'ja-jp'],
  ar: ['arabic', 'العربية', 'عربي'],
  'hi-IN': ['hindi', 'हिन्दी', 'हिंदी', 'hi-in'],
};
const FACET_FILLER = new Set(words('a an and the it this that make made create give me us i we need want would like to into in for as be is of my our version versions video videos clip template format formats layout shape size ratio aspect language languages brand branding branded brands company theme look style switch swap change convert turn translate translated translation set use using apply go back revert now please again everything all whole entire over thing text on auf en em im also but with output screen feed do show rebrand localise localize localised localized one new'));

const SYNONYMS = {
  title: ['title', 'headline', 'heading', 'header', 'name', 'main title', 'main text'],
  headline: ['headline', 'title', 'heading', 'header', 'main title', 'main text', 'text'],
  subtitle: ['subtitle', 'sub title', 'subheading', 'sub heading', 'subheadline', 'sub headline', 'tagline', 'strapline', 'second line', 'category'],
  body: ['body', 'body text', 'body copy', 'description', 'copy', 'paragraph', 'details', 'detail', 'blurb', 'text'],
  price: ['price', 'cost', 'new price', 'sale price', 'current price', 'offer price'],
  oldprice: ['old price', 'original price', 'previous price', 'was price', 'strikethrough price', 'crossed out price', 'regular price', 'before price', 'full price', 'list price'],
  image: ['image', 'photo', 'picture', 'pic', 'shot', 'visual', 'background', 'background image', 'background photo', 'background picture', 'photograph'],
  logo: ['logo', 'brand logo', 'company logo', 'brand mark'],
  legal: ['legal', 'legal line', 'legal text', 'legal copy', 'disclaimer', 'fine print', 'small print', 'terms', 'footnote', 'terms line'],
  music: ['music', 'soundtrack', 'song', 'audio', 'track', 'sound', 'tune', 'background music', 'music track', 'backing track'],
  line1: ['line 1', 'first line', 'top line', 'headline', 'title', 'heading', 'header', 'name'],
  line2: ['line 2', 'second line', 'bottom line', 'subtitle', 'subheading', 'sub headline', 'subheadline'],
  tagline: ['tagline', 'tag line', 'slogan', 'strapline', 'closing line', 'closing text', 'end text', 'sign off', 'headline', 'title', 'text', 'line'],
  name: ['name', 'full name', 'person', 'speaker name', 'headline', 'speaker', 'guest', 'presenter'],
  role: ['role', 'speaker role', 'speaker title', 'speaker job', 'job title', 'job', 'title', 'position', 'designation', 'subtitle', 'second line'],
  background: ['background', 'backdrop', 'back ground', 'bg'],
  tag: ['tag', 'price tag', 'price label', 'price badge', 'badge'],
  panelstart: ['panel start', 'panel', 'left panel', 'gradient start', 'panel gradient'],
  panelend: ['panel end', 'panel', 'right panel', 'gradient end', 'panel gradient'],
  tint: ['tint', 'photo tint', 'image tint', 'overlay', 'colour overlay'],
  box: ['box', 'bar', 'banner', 'background box', 'text box'],
  stroke: ['stroke', 'outline', 'border', 'edge', 'moving line', 'line'],
  hold: ['hold', 'time on screen', 'screen time', 'duration', 'length', 'hold time'],
};
// What people call coloured areas by their look, for colour slots only.
const LOOKS = {
  background: ['main colour', 'primary colour', 'brand colour', 'panel'],
  tag: ['bubble', 'price bubble', 'circle', 'price circle', 'price box', 'burst'],
  panelstart: ['main colour', 'primary colour', 'brand colour', 'box', 'bar', 'block', 'background'],
  panelend: ['main colour', 'primary colour', 'brand colour', 'box', 'bar', 'block', 'background'],
  box: ['main colour', 'primary colour', 'brand colour', 'panel', 'block', 'strip'],
  accent: ['main colour', 'primary colour', 'brand colour', 'highlight'],
};
const KIND_WORDS = { product: ['product', 'item'], scene: ['scene', 'slide', 'section', 'screen', 'page'], opener: ['opener', 'opening', 'intro', 'introduction'], end: ['end', 'ending', 'closing', 'outro', 'closer'] };
const ORDINALS = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, last: -1, final: -1 };
const NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const REF_STOP = new Set(words('the a an my our your this that of on in for at from s field slot please and again current existing whole new his her their'));
const REF_ALL = new Set(words('all every each both any'));
const REF_NOISE = new Set(words('text colour words copy field image part value level font lettering'));
// The second line that belongs to a slot called line1 (or its size), if there is one.
const lineTwo = (model, s) => (s.field === 'line1' && !model.imported ? model.slots.find((x) => x.field === 'line2' && x.kind === s.kind && x.n === s.n && x.scaled === s.scaled) : undefined);
const PRONOUN_IN = /\b(?:it|that|this|them|these|those|that one|this one)\b/i;
const PRONOUN = /^(it|that|this|them|these|those|that one|this one|the same)$/i;

const COLORS = {
  red: '#d92d20', crimson: '#b3132b', scarlet: '#e0301e', maroon: '#6b1220', burgundy: '#6d1a36', orange: '#f57c1f', amber: '#f5a800', yellow: '#f7d11e', gold: '#c99a2e', mustard: '#d1a11d',
  green: '#1f9d4d', lime: '#9bd122', olive: '#6f7a24', mint: '#a5e6c8', emerald: '#0f9d6a', teal: '#0f8b8d', turquoise: '#2cc5bd', aqua: '#2fd0dc', cyan: '#19b8d8',
  blue: '#1f6feb', navy: '#14213d', 'navy blue': '#14213d', indigo: '#3d3a9e', 'sky blue': '#6cb8f0', 'royal blue': '#2a52be', 'baby blue': '#a9d3f5', purple: '#7b3fc4', violet: '#7f56d9', lavender: '#c9bdf0', lilac: '#cbb2e3', magenta: '#d12a9b', pink: '#f06ba8', 'hot pink': '#f5368f', fuchsia: '#d92ab8', rose: '#e14f73', coral: '#ff7059', salmon: '#f58f7c', peach: '#ffc3a0',
  brown: '#7a4b2a', chocolate: '#50301c', tan: '#cfae86', beige: '#ece0c8', cream: '#fbf3df', ivory: '#fdfaee', white: '#ffffff', 'off white': '#f7f5f0', black: '#000000', charcoal: '#2b2f36', slate: '#4a5768', grey: '#868d98', gray: '#868d98', silver: '#c5cad1', 'forest green': '#1d5b35', 'lime green': '#9bd122', 'emerald green': '#0f9d6a', 'olive green': '#6f7a24', 'mint green': '#a5e6c8',
};

const plain = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const tokens = (s) => plain(String(s).replace(/([a-z])([A-Z])/g, '$1 $2')).replace(/([a-z])(\d)/g, '$1 $2').match(/\d+(?:st|nd|rd|th)(?![\p{L}])|\d+|[\p{L}\p{M}]+/gu) ?? [];
const singular = (w) => (/(?:x|ch|sh|ss)es$/.test(w) ? w.slice(0, -2) : w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w);
const uncap = (s) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const list = (a, join = 'and') => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} ${join} ${a.at(-1)}`);
const short = (s, n = 40) => { const c = Array.from(String(s).replace(/[\s“”]+/g, ' ').trim()); return c.length > n ? `${c.slice(0, n - 1).join('').trim()}…` : c.join(''); };
const q = (s, n) => `“${short(s, n).replace(/\.$/, '')}”`;
const areNow = (n) => (n > 1 ? 'are now' : 'is now');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const only = (a) => (a.length === 1 ? a[0] : null);
const isPrice = (s) => s.type === 'text' && /price/i.test(s.field);
const isMain = (s) => /^price$/i.test(s.field);
const entries = (key, table) => Object.entries(table).flatMap(([v, ps]) => ps.map((p) => [key, v, p]));
const ordinalName = (n) => Object.keys(ORDINALS).find((k) => ORDINALS[k] === n) ?? `number ${n}`;
// Drops the full stop that ends the request, but not one that belongs to the text.
const dropStop = (v) => (/[^.]\.$/.test(v) && !/\p{L}{4,}[.!?]\s/u.test(v) && !/(?:^|\s|\.)(?:Inc|Ltd|Co|Corp|Jr|Sr|St|No|etc|\p{L})\.$/iu.test(v) ? v.slice(0, -1) : v);
// Splits a headline into two lines of similar length.
function twoLines(value) {
  if (value.includes('\n')) return [value.slice(0, value.indexOf('\n')).trim(), value.slice(value.indexOf('\n')).replace(/\s+/g, ' ').trim()];
  const w = value.split(/\s+/), gap = (i) => Math.abs(w.slice(0, i).join(' ').length - w.slice(i).join(' ').length);
  let cut = w.length;
  for (let i = 1; i < w.length; i++) if (cut === w.length || gap(i) < gap(cut)) cut = i;
  return [w.slice(0, cut).join(' '), w.slice(cut).join(' ')];
}
// Every span of up to three words, longest first.
const windows = (n) => [3, 2, 1].flatMap((len) => Array.from({ length: Math.max(0, n - len + 1) }, (_, i) => [i, i + len])).slice(0, 120);

// Edit distance with adjacent swaps, capped at `max`.
function distance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let p2 = [], p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const c = [i];
    for (let j = 1; j <= b.length; j++) {
      c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) c[j] = Math.min(c[j], p2[j - 2] + 1);
    }
    p2 = p; p = c;
  }
  return p[b.length];
}
// 0 for the same word, a small penalty for a typo, null for a different word.
function wordMatch(a, b) {
  if (a === b || singular(a) === singular(b)) return 0;
  const n = Math.min(a.length, b.length), max = n >= 8 ? 2 : n >= 4 ? 1 : 0;
  if (!max || /\d/.test(a + b)) return null;
  const d = distance(a, b, max);
  return d <= max ? d : null;
}
function phraseMatch(have, want) {
  if (have.length !== want.length || !have.length) return null;
  const left = [...want];
  let cost = 0;
  for (const w of have) {
    let best = -1, low = 9;
    left.forEach((x, i) => { const d = wordMatch(w, x); if (d !== null && d < low) { low = d; best = i; } });
    if (best < 0) return null;
    cost += low; left.splice(best, 1);
  }
  return cost;
}

const toHsl = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255), max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, d ? d / (1 - Math.abs(2 * l - 1)) : 0, l];
};
const toHex = (h, s, l) => {
  const a = s * Math.min(l, 1 - l), f = (n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); };
  return `#${f(0)}${f(8)}${f(4)}`;
};

const luminance = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0);
// A clearly lighter shade of a dark colour, or one dark enough for white text of a light colour.
function partnerOf(hex) {
  const [h, s, l] = toHsl(hex), base = luminance(hex), up = base < .18;
  for (let i = 1; i <= 50; i++) {
    const v = toHex(h, up ? s * .9 : s, clamp(l + (up ? i : -i) * .02, 0, 1)), [a, b] = [luminance(v), base].sort((x, y) => y - x);
    if ((a + .05) / (b + .05) >= 2.2 && (up || b <= .3)) return { hex: v, up };
  }
  return { hex: up ? '#ffffff' : '#000000', up };
}

// "#abc", "rgb(1, 2, 3)", "navy", "light blue" -> { hex, name }, otherwise null.
export function parseColor(input) {
  const s = plain(input).trim().replace(/[.!]+$/, '').replace(/^(?:(?:a|an|the|nice|really|very|solid|hex|colou?r|code|be)\s+)+/, '').replace(/\s+(?:colou?r|instead|please)$/, '').replace(/[\s-]+/g, ' ').trim();
  const hex = /^(#?)([0-9a-f]{6}|[0-9a-f]{3})$/.exec(s);
  if (hex && (hex[1] || (hex[2].length === 6 && (/\d/.test(s) || /^(.)\1+$/.test(s))))) {
    const h = `#${hex[2].length === 3 ? [...hex[2]].map((c) => c + c).join('') : hex[2]}`;
    return { hex: h, name: h };
  }
  const rgb = /^rgb\(?\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})\s*\)?$/.exec(s);
  if (rgb) {
    const v = rgb.slice(1).map(Number), h = `#${v.map((n) => n.toString(16).padStart(2, '0')).join('')}`;
    return v.some((n) => n > 255) ? null : { hex: h, name: h };
  }
  if (Object.hasOwn(COLORS, s)) return { hex: COLORS[s], name: s };
  const m = /^(light|pale|pastel|soft|dark|deep|bright|vivid) (.+)$/.exec(s);
  if (!m || !Object.hasOwn(COLORS, m[2])) return null;
  const [h, sat, l] = toHsl(COLORS[m[2]]);
  return { name: s, hex: /dark|deep/.test(m[1]) ? toHex(h, sat, l * .5) : /bright|vivid/.test(m[1]) ? toHex(h, sat && Math.max(sat, .9), l) : toHex(h, sat * .9, l + (1 - l) * .6) };
}

const SYMBOL = { euro: '€', eur: '€', '€': '€', dollar: '$', usd: '$', buck: '$', $: '$', pound: '£', gbp: '£', quid: '£', '£': '£', yen: '¥', jpy: '¥', '¥': '¥', rupee: '₹', inr: '₹', '₹': '₹' };
const MONEY = /^([$€£¥₹])?\s*(\d[\d.,]*)\s*(euros?|eur|€|dollars?|usd|bucks?|pounds?|gbp|quid|yen|jpy|¥|rupees?|inr|₹|£|\$)?$/i;
function parseMoney(text) {
  const m = /\d[\d.,]*/.exec(text);
  if (!m) return null;
  const raw = m[0].replace(/[.,]+$/, ''), dec = /[.,](\d{2})$/.exec(raw);
  const n = Number(dec ? `${raw.slice(0, -3).replace(/[.,]/g, '')}.${dec[1]}` : raw.replace(/[.,]/g, ''));
  return Number.isFinite(n) ? { n, raw, at: m.index, places: dec ? 2 : 0, point: dec ? dec[0][0] : '.' } : null;
}
function writeMoney(like, n) {
  const m = parseMoney(like), sep = m.point === ',' || /\d\.\d{3}(?!\d)/.test(m.raw) ? '.' : ',';
  let [whole, part] = Math.max(0, n).toFixed(m.places).split('.');
  if (/\d[.,]\d{3}/.test(m.raw) || n >= 10000) whole = whole.replace(/\B(?=(\d{3})+$)/g, sep);
  return like.slice(0, m.at) + whole + (part ? m.point + part : '') + like.slice(m.at + m.raw.length);
}
// A bare number keeps the currency already on screen.
function priceText(value, current) {
  const m = MONEY.exec(value.trim());
  if (!m) return value;
  const unit = (m[3] && SYMBOL[singular(m[3].toLowerCase())]) || m[1], had = /[$€£¥₹]/.exec(current ?? '')?.[0], sign = unit ?? had;
  return !sign ? value : sign === had && /\d\s*[$€£¥₹]\s*$/.test(current ?? '') ? `${m[2]} ${sign}` : `${sign}${m[2]}`;
}

// Splits a phrase into scope ("product 2"), position ("second"), numbers and the words that name a field.
function readRef(phrase, model) {
  const ref = { kind: null, ns: [], nth: null, nums: [], words: [], all: false, plural: false };
  const t = tokens(phrase).map((w) => (/^colors?$/.test(w) ? w.replace('color', 'colour') : w));
  const number = (w) => (w === undefined ? null : /^\d+$/.test(w) ? Number(w) : NUMBERS[w] ?? null);
  const ordinal = (w) => {
    const m = /^(\d+)(?:st|nd|rd|th)$/.exec(w);
    if (m) return Number(m[1]);
    if (Object.hasOwn(ORDINALS, w)) return ORDINALS[w];
    return ORDINALS[Object.keys(ORDINALS).find((k) => k.length > 4 && w.length > 4 && distance(w, k, 1) <= 1)] ?? null;
  };
  for (let i = 0; i < t.length; i++) {
    const w = t[i];
    if (REF_ALL.has(w)) { ref.all = true; continue; }
    if (REF_STOP.has(w)) continue;
    const kind = model.kindOf(w), counted = kind && model.kinds.get(kind);
    if (kind && (!ref.kind || kind === ref.kind)) {
      ref.kind = kind;
      const max = counted;
      if (!counted) { if (/^(card|scene|slide|screen|page|shot)$/.test(t[i + 1] ?? '')) i++; continue; }
      if (ref.nth !== null && !ref.words.length && number(t[i + 1]) === null) { ref.ns.push(ref.nth); ref.nth = null; }
      while (number(t[i + 1]) !== null || (/^(and|to)$/.test(t[i + 1] ?? '') && number(t[i + 2]) !== null && ref.ns.length)) {
        const range = t[i + 1] === 'to';
        if (range && number(t[i + 2]) > max) break;
        i += number(t[i + 1]) !== null ? 1 : 2;
        if (range) for (let n = ref.ns.at(-1) + 1; n < number(t[i]) && n < 99; n++) ref.ns.push(n);
        ref.ns.push(number(t[i]));
      }
      if (!ref.ns.length && w !== singular(w)) ref.all = true;
      continue;
    }
    if (ordinal(w) !== null) { ref.nth = ordinal(w); if (t[i + 1] === 'one') i++; continue; }
    if (number(w) !== null) { ref.nums.push(number(w)); continue; }
    if (w !== singular(w)) ref.plural = true;
    if (ref.ns.length < 2 || !ref.words.includes(w)) ref.words.push(w);
  }
  return ref;
}

const models = new WeakMap();
function buildModel(manifest) {
  if (!manifest?.slots) return { slots: [], kinds: new Map(), kindOf: () => null, byId: new Map(), scalable: [] };
  if (models.has(manifest)) return models.get(manifest);
  const groups = new Map((manifest.groups ?? []).map((g) => [g.id, g.label ?? g.id])), ids = new Set(manifest.slots.map((s) => s.id));
  const slots = manifest.slots.map((raw) => {
    const path = raw.id.split('.'), scaled = path.length > 1 && path.at(-1) === 'scale';
    if (scaled) path.pop();
    const head = path.length > 1 && !ids.has(path[0]) ? /^([a-z]+?)(\d*)$/i.exec(path[0]) : null;
    const field = path.slice(head ? 1 : 0).join(' '), tail = /^(.*?)(\d+)$/.exec(field);
    return { ...raw, scaled, target: raw.for ?? (scaled ? raw.id.slice(0, -6) : null), kind: head ? head[1].toLowerCase() : null, n: head?.[2] ? Number(head[2]) : null, field, base: tail ? tail[1] : field, num: tail ? Number(tail[2]) : null, label: raw.label ?? raw.id, groupLabel: groups.get(raw.group) ?? '' };
  });
  const kinds = new Map();
  for (const s of slots) if (s.kind) kinds.set(s.kind, Math.max(kinds.get(s.kind) ?? 0, s.n ?? 0));
  const indexed = [...kinds].filter(([, n]) => n).map(([k]) => k);
  const kindOf = (w) => {
    for (const k of kinds.keys()) if ((KIND_WORDS[k] ?? [k]).some((x) => x === singular(w) || (w.length > 4 && wordMatch(w, x) !== null))) return k;
    return indexed.length === 1 && KIND_WORDS.scene.includes(singular(w)) ? indexed[0] : null;
  };
  const model = { slots, kinds, kindOf, imported: !!manifest.imported, byId: new Map(slots.map((s) => [s.id, s])) };
  for (const s of slots) {
    const syn = SYNONYMS[plain(s.field)] ?? SYNONYMS[plain(s.base)] ?? [], names = [[s.label, 3, true], [`${s.groupLabel} ${s.label}`, 3, true]];
    if (s.scaled) for (const w of [s.field, ...syn]) names.push([`${w} size`, 2], [`${w} scale`, 2]);
    else { names.push([s.field, 3]); for (const w of syn) names.push([w, 2]); }
    if (s.type === 'color') for (const w of LOOKS[plain(s.field)] ?? LOOKS[plain(s.base)] ?? []) names.push([w, 2]);
    if (s.type === 'color') for (const [t, r, l] of [...names]) names.push([`${t} colour`, r, l], [t.replace(/\b(?:text|colou?r)\b/gi, ' '), 2, l]);
    s.names = names.map(([t, rank, label]) => ({ rank, label, ...readRef(t, model) })).filter((n) => n.words.length);
    if (s.toggle) {
      const base = s.id.replace(/\.(?:show|on|visible|enabled)$/, ''), of = SYNONYMS[plain(base)] ?? [];
      s.toggleNames = [base, s.label.replace(/^(?:show|hide|use)\s+/i, ''), ...of].map((t) => ({ rank: 3, ...readRef(t, model) }));
    }
    s.scale = slots.find((x) => x.type === 'number' && !x.toggle && (x.id === `${s.id}.scale` || x.for === s.id));
  }
  model.scalable = slots.filter((s) => s.scale);
  models.set(manifest, model);
  return model;
}

function slotName(model, s) {
  if (s.toggle) return uncap(s.label.replace(/^(?:show|use)\s+/i, ''));
  const text = s.label.replace(/^([^,]+), (\w+)$/, (_, a, b) => `${b} ${uncap(a)}`);
  if (model.imported) {
    const shared = model.slots.some((x) => x.group !== s.group && plain(x.label) === plain(s.label));
    return uncap(shared && s.groupLabel ? `${s.groupLabel} ${uncap(text)}` : text);
  }
  const scope = !s.kind ? '' : s.groupLabel && tokens(s.groupLabel).some((w) => model.kindOf(w) === s.kind) ? s.groupLabel : `${s.kind}${s.n ? ` ${s.n}` : ''}`;
  return uncap(scope && !` ${tokens(text).join(' ')} `.includes(` ${tokens(scope).join(' ')} `) ? `${scope} ${uncap(text)}` : text);
}
const withThe = (model, s) => ((model.imported ? /^\p{L}+ \d+ \p{L}|\p{L} \d+$/u.test(slotName(model, s)) : s.n) ? slotName(model, s) : `the ${slotName(model, s)}`);
const SAMPLES = [[/^price$/, '$79'], [/oldprice/, '$99'], [/^name$/, 'Maya Lind'], [/^role$/, 'Head of Research'], [/subtitle/, 'Made for every day'], [/legal/, 'Terms apply'], [/^webaddress/, 'www.example.com'], [/^email/, 'hello@example.com'], [/^phonenumber/, '555 0100'], [/^socialhandle/, '@example'], [/tagline/, 'Built to last'], [/line2/, 'Finish'], [/line1/, 'Strong'], [/body|description/, 'Ready when you are']];
const wording = (s) => SAMPLES.find(([re]) => re.test(plain(s.field)))?.[1] ?? (s.kind === 'product' ? 'New Arrival' : 'Half Year Review');
// A request that would work for this slot, or for the first main text.
function sampleFor(model, slot) {
  const text = model.slots.filter((x) => x.type === 'text' && !x.locked), s = slot ?? text.find((x) => /title|headline|name|line1/i.test(x.id)) ?? text[0];
  if (!s) return 'reset everything';
  const value = s.type === 'color' ? 'navy' : s.type === 'audio' ? 'Calm' : s.type === 'image' ? (/logo/i.test(s.id) ? 'the Ortavo logo' : s.kind === 'product' ? (s.n === 3 ? 'the speaker' : 'the watch') : 'the skyline') : wording(s);
  if (s.toggle) return `hide ${withThe(model, s)}`;
  if (s.type === 'number') return s.scaled ? `make ${withThe(model, model.byId.get(s.target) ?? s)} bigger` : `change ${withThe(model, s)} to ${clamp((s.default ?? 0) + (s.unit === 's' ? 2 : 10), s.min ?? 0, s.max ?? 1000)}`;
  return `change ${withThe(model, s)} to ${value}`;
}

const VERBS = words('change set make update edit replace swap switch use remove delete drop hide clear reset restore revert add put turn increase decrease reduce raise lower enlarge shrink rename translate convert pick choose call darken lighten brighten mute unlock write insert rebrand keep leave show give take play find modify adjust erase cut bump move hold slant straighten enable disable');
const VERB = `(?:${VERBS.join('|')}|get rid of)`;
const POLITE = /^(?:(?:ok|okay|hi|hey|hello|so|and|then|also|now|but|plus|next|finally|please|pls|just|kindly|is it possible to|is there a way to|how (?:do|can) i|can i|(?:can|could|would|will) (?:you|we|i)|i(?:['’]d| would) (?:like|love)(?: you)?(?: to)?|i (?:want|need)(?: you)? to|i (?:want|need)(?= (?:the|a|an|my|this|it|product|scene)\b)|let['’]?s|go ahead and|make sure(?: that)?)[\s,]+)+/i;
const FIX = /^(?:(?:actually|no[, ]+wait|wait|no,|sorry|i mean|or rather|rather|on second thoughts?|scratch that|hmm)[\s,.]*)+/i;
const OPEN = /^(?:something|anything|sth|whatever|some other|another\b|a (?:better|new|different|shorter|longer|catchier|more|punchier|nicer)\b|(?:more|less|much|way|even) [\p{L}]+|(?:better|shorter|longer|catchier|punchier|nicer|funnier|simpler|stronger|different|exciting)$|be (?:more|less|shorter|longer|better))/iu;
// "more exciting" describes a wish, "Less is more" is wording.
const openEnded = (v) => OPEN.test(v) && !/^\p{Lu}\S*\s+\S+\s+\S/u.test(v);
const AMOUNT = '(?:(?:just )?a (?:little |wee |tiny )?(?:bit|little|lot|touch|tad|notch|hair|smidge|fraction)(?: more)?|slightly|somewhat|just|bit|notch|much|even|way|far)';
const SHADES = 'lighter|darker|brighter|dimmer|paler|deeper|softer';
const UNCHANGED = '(?:as (?:it )?is|as they are|alone|the same|unchanged|untouched)';
const SIZEISH = new RegExp(`^(?:be )?(?:${AMOUNT} )?(?:bigger|larger|smaller|tinier|big|small|huge|tiny)$|^\\d+(?:\\.\\d+)?\\s*(?:%|percent)$`, 'i');
const SEPARATOR = /\s+(?:to say|to read|to be|to|into|as|should be called|is called|called|should be|should say|should read|should cost|must be|must say|needs to be|needs to say|will be|(?:is|are|should be) (?:now )?(?:called|named)|(?:is|are) now|now (?:costs?|says|reads)|says|say|saying|reads|read|is|are|costs|cost)\s+|\s*(?:->|=>|→|=)\s*|\s*:\s+/gi;
const BIT = /\b(?:bit|little|slightly|touch|tad|notch|hair|smidge|fraction|somewhat)\b/i, LOT = /\b(?:much|lot|way|far|huge|tiny|massive)\b/i;
const UNDO_WHAT = '(?:that|it|this|the last (?:one|thing|change|edit|step)|(?:my |the )?last (?:change|edit|step|one)|the change|that (?:last )?(?:change|edit|one)|what you just did|what i just did)';
const UNDO = new RegExp(`^(?:undo(?: last)?|go back|step back|back up|go back (?:one|a)(?: step)?|(?:one|a) step back|scratch ${UNDO_WHAT}|(?:undo|revert|cancel|reverse|roll back|take back) ${UNDO_WHAT}|(?:take|roll) (?:that|it) back|(?:put|change|turn|switch) (?:it|that) back(?: (?:how|the way|to how|to the way|to what) it was(?: before)?)?|go back to (?:how|the way|what) it was(?: before)?|(?:ctrl|control|cmd|command) ?\\+? ?z)$`);
const REDO = /^(?:redo(?: (?:that|it|this|the last (?:one|change|edit|step)|(?:my |the )?last (?:change|edit)|that change))?|undo (?:the|that) undo|go forward|step forward|bring (?:that|it) change back)$/;
const EVERYWHERE = /\s+(?:everywhere|throughout|across (?:the )?(?:whole )?(?:video|template|text|all text)|in (?:all|every)(?: the)? (?:texts?|places?|fields?|scenes?|products?)|in the (?:whole )?(?:text|video))[.!]*$/i;
const SETTLED = ['locked', 'same', 'kept', 'conflict'];

class Run {
  constructor(ctx) {
    const { manifest, values, format, locale, library, presets, focus } = ctx ?? {};
    this.ctx = ctx ?? {};
    this.manifest = manifest ?? { slots: [] };
    this.model = buildModel(this.manifest);
    this.start = Object.fromEntries(this.model.slots.map((s) => [s.id, s.locked ? s.default : values?.[s.id] ?? s.default]));
    this.work = { ...this.start };
    this.format0 = this.format = format ?? '16x9';
    this.locale0 = this.locale = locale ?? 'en-US';
    this.library = { brands: [], products: [], scenes: [], audio: [], ...library };
    this.presets = { brands: {}, translations: {}, ...presets };
    this.touched = new Map();
    this.facetSet = {};
    this.last = this.scope = null;
    const open = typeof focus === 'string' && (this.manifest.groups ?? []).find((g) => [g.id, g.label].some((x) => x && plain(x) === plain(focus).trim())), at = open && this.model.slots.find((x) => x.group === open.id && x.kind);
    this.focus = at ? { kind: at.kind, ns: [at.n] } : null;
    this.done = [];
    this.problems = [];
    this.quotes = [];
    this.left = [];
    this.trail = [];
    this.certain = true;
  }
  fork() {
    return Object.assign(Object.create(Run.prototype), this, { work: { ...this.work }, touched: new Map(this.touched), facetSet: { ...this.facetSet }, done: [...this.done], problems: [], waiting: false });
  }

  // Quoted text is swapped for a marker so its words are never read as instructions.
  hide(s) {
    return s.replace(/"([^"]*)"|“([^”]*)[”"]|«\s*([^»]*?)\s*»|「([^」]*)」|(?<![\p{L}\p{N}])['‘]((?:[^'’]|['’](?=\p{L}))+)['’](?![\p{L}\p{N}])/gu, (_, a, b, c, d, e) => { this.quotes.push(a ?? b ?? c ?? d ?? e); return `\uE000${this.quotes.length - 1}\uE001`; });
  }
  isQuoted(s) { return /^\uE000\d+\uE001[.!,]*$/.test(s.trim()); }
  text(s) { return this.isQuoted(s) ? this.quotes[/\d+/.exec(s)[0]].trim() : s.replace(/\uE000(\d+)\uE001/g, (_, i) => (this.quotes[i].includes('"') ? `“${this.quotes[i]}”` : `"${this.quotes[i]}"`)).trim(); }

  name(s) { return slotName(this.model, s); }
  the(s) { return withThe(this.model, s); }
  // Two-line headlines count as one item.
  labels(slots) {
    const second = new Set(slots.filter((s) => s.field === 'line1' && lineTwo(this.model, s)).map((s) => lineTwo(this.model, s)).filter((s) => slots.includes(s)));
    return slots.filter((s) => !second.has(s)).map((s) => (slots.includes(lineTwo(this.model, s)) ? `${s.kind} ${s.n} headline${s.scaled ? ' size' : ''}` : this.name(s)));
  }
  names(slots, asked) {
    const all = this.labels(slots), nouns = new Set(all.map((x) => x.replace(/^\w+ \d+ /, ''))), one = slots[0], word = this.model.imported ? /^(\p{L}+) \d+ /u.exec(all[0] ?? '')?.[1] : one?.kind, like = (s) => s.field === one?.field && s.kind === one.kind && s.scaled === one.scaled;
    if (all.length > 2 && one.n && word && nouns.size === 1 && slots.filter(like).length === this.model.slots.filter((s) => like(s) && !s.locked).length && slots.filter(like).length === all.length) return `all ${Object.keys(NUMBERS)[all.length - 1] ?? all.length} ${word} ${[...nouns][0].replace(/([^s])$/, '$1s')}`;
    return all.length < 4 ? list(all) : nouns.size === 1 ? `${all.length} ${[...nouns][0].replace(/([^s])$/, '$1s')}` : `${all.length} ${asked ? `${asked}s` : slots.every((s) => s.type === 'image') ? 'pictures' : 'fields'}`;
  }
  be(slots) { return `${this.names(slots)} ${this.labels(slots).length > 1 ? 'are' : 'is'}`; }
  each(changes, asked) { const slots = changes.map((c) => c.slot); return `${this.names(slots, asked)} ${areNow(this.labels(slots).length)}`; }
  scopeName({ kind, ns }) {
    const of = (n) => uncap(this.model.slots.find((s) => s.kind === kind && (n === undefined || s.n === (n === -1 ? this.model.kinds.get(kind) : n)))?.groupLabel || `${kind}${n === undefined ? '' : ` ${n}`}`);
    if (this.model.imported) return ns.length ? list(ns.map(of)) : of();
    return ns.length ? list(ns.map((n) => `${kind} ${n === -1 ? this.model.kinds.get(kind) : n}`)) : `the ${kind}`;
  }
  fail(type, message, certain = type !== 'unknown', choices) { this.problems.push({ type, message, choices }); if (!certain) this.certain = false; return false; }
  // A question. `choices` gives [label, request] pairs; only those that work are offered.
  ask(message, choices, certain = true) { return this.fail('ask', message, certain, choices); }
  offer(choices, values, facets) {
    const out = [], ctx = { ...this.ctx, format: this.format0, locale: this.locale0, ...facets, values: { ...this.ctx.values, ...values }, quiet: true };
    for (const [label, prompt] of this.ctx.quiet || !choices ? [] : choices().slice(0, 16)) {
      if (out.length === 6) break;
      if (!prompt || prompt.length > 600 || out.some((x) => x.prompt === prompt)) continue;
      const { result: r, clean } = parse(prompt, ctx);
      if (clean && r.understood && (r.action || r.format || r.locale || r.brand || Object.keys(r.values).length)) out.push({ label: cap(short(label, 60)), prompt });
    }
    return out.length ? { choices: out } : {};
  }
  inFocus(slot) { return !!this.focus && slot.kind === this.focus.kind && this.focus.ns.includes(slot.n); }
  focusFirst(slots) { return [...slots.filter((x) => this.inFocus(x)), ...slots.filter((x) => !this.inFocus(x))]; }
  // The same request with each field it could mean filled in.
  options(r, clause) {
    const text = this.text(clause), at = r.phrase ? (/^(?:put|write|insert|show|add|use|pick|choose|give|play|take)\b/i.test(text) ? text.lastIndexOf(r.phrase) : text.indexOf(r.phrase)) : -1, head = /\b(?:headline|title|heading|header)\b/i.test(r.phrase ?? '');
    return r.why !== 'many' ? undefined : () => (at < 0 ? [] : this.focusFirst(r.options).map((x) => { const name = head && lineTwo(this.model, x) ? `${x.kind} ${x.n} headline` : this.the(x); return [name.replace(/^the /, ''), text.slice(0, at) + name + text.slice(at + r.phrase.length)]; }));
  }
  // Complete requests for one field.
  ideas(slot) {
    const the = this.the(slot), to = (list) => list.map((v) => [v, `change ${the} to ${v}`]), plainly = (list) => list.map((x) => [x, x]);
    if (slot.type === 'color') return to(['navy', 'teal', 'orange', 'green', 'white', 'black', 'purple']);
    if (slot.type === 'audio') return to(this.library.audio.map((x) => x.label));
    if (slot.type === 'image') return /logo/i.test(slot.id) ? this.library.brands.map((b) => [`${b.name} logo`, `change ${the} to the ${b.name} logo`]) : to((slot.kind === 'product' ? this.library.products : this.library.scenes).map((x) => x.label));
    if (slot.toggle) return plainly([`hide ${the}`, `show ${the}`]);
    if (slot.scaled) { const of = this.the(this.model.byId.get(slot.target) ?? slot); return plainly([`make ${of} bigger`, `make ${of} smaller`]); }
    if (slot.type === 'number') return plainly([this.example(slot)]);
    if (isPrice(slot)) return plainly([this.example(slot), `reduce ${the} by 10%`, `raise ${the} by 10%`]);
    return plainly([this.example(slot), ...(slot.scale ? [`make ${the} bigger`, `make ${the} smaller`] : []), `put ${the} in capitals`, `remove ${the}`]);
  }
  painted(c) { return () => this.model.slots.filter((x) => x.type === 'color' && !x.locked).map((x) => [this.name(x), `make ${this.the(x)} ${c}`]); }
  formats() { return (this.manifest.formats ?? Object.keys(FORMAT_NAMES)).filter((f) => f !== '16x9').map((f) => [f === '1x1' ? 'Square for posts' : 'Vertical for stories', `make it ${FORMAT_NAMES[f]}`]).reverse(); }
  example(slot) { return sampleFor(this.model, slot ?? this.model.slots.find((x) => this.inFocus(x) && x.type === 'text' && !x.locked && /title|headline|line1|tagline/i.test(x.field))); }
  sizeExample() { const s = this.model.scalable.find((x) => !x.locked); return s ? `make ${this.the(s)} bigger` : this.example(); }
  colorExample(c = 'navy') { const s = this.model.slots.find((x) => x.type === 'color' && !x.locked); return s ? `make ${this.the(s)} ${c}` : this.example(); }
  unknown(clause) { return this.fail('unknown', `I did not understand ${q(this.text(clause))}, try something like ${q(this.hint(this.text(clause)), 90)}`); }
  // A working example close to what was asked for.
  hint(text) {
    const s = plain(text), t = tokens(s).slice(0, 40), free = this.focusFirst(this.model.slots.filter((x) => !x.locked)), of = (f) => free.find(f);
    const named = t.filter((w) => w.length > 2 && !VERBS.includes(w)).flatMap((w) => this.resolve(w, { loose: true }).slots).filter((x) => !x.locked), near = (f) => named.find(f) ?? of(f);
    const shade = windows(t.length).map(([a, b]) => parseColor(t.slice(a, b).join(' '))).find(Boolean), color = near((x) => x.type === 'color'), scale = near((x) => x.scale && x.type === 'text'), audio = of((x) => x.type === 'audio'), image = near((x) => x.type === 'image' && !/logo/i.test(x.id)), price = near(isPrice);
    if (color && (shade || /\b(?:colou?rs?|darker|lighter|brighter|bright|dark|shades?)\b/.test(s))) return `make ${this.the(color)} ${shade?.name ?? 'navy'}`;
    if (scale && /\b(?:sizes?|big\w*|small\w*|large\w*|huge|tiny|stand out|pop)\b/.test(s)) return `make ${this.the(scale)} ${/small|tiny/.test(s) ? 'smaller' : 'bigger'}`;
    if (audio && /\b(?:music|songs?|sound\w*|audio|tune|beat)\b/.test(s)) return this.library.audio.length ? sampleFor(this.model, audio) : 'remove the music';
    if (image && /\b(?:pictures?|images?|photos?|pics?|shot)\b/.test(s)) return sampleFor(this.model, image);
    if (price && /\b(?:prices?|costs?|cheap\w*|discount|sale|offer)\b|[$€£¥₹]/.test(s)) return sampleFor(this.model, price);
    if (/\b(?:languages?|translat\w*)\b/.test(s)) return 'translate it into German';
    if (/\b(?:formats?|aspect|screen|social)\b/.test(s) && (this.manifest.formats ?? ['9x16']).includes('9x16')) return 'make it vertical';
    if (/\b(?:text|wording|words|copy)\b/.test(s) && !named.some((x) => x.type === 'text')) return this.example();
    if (named.length) return sampleFor(this.model, named.find((x) => x.type === 'text') ?? named[0]);
    const ideas = suggestions(this.manifest).map(uncap);
    return ideas[s.length % Math.min(3, ideas.length || 1)] ?? this.example();
  }

  // -> { slots } or { slots: [], why: 'none' | 'many' | 'scope', message }
  // "Headline" covers both lines where a scene sets it over two.
  resolve(phrase, opts = {}) {
    const r = this.find(phrase, opts);
    if (r.scopeOnly || !r.slots.some((s) => s.field === 'line1') || PRONOUN.test(phrase.trim()) || !tokens(phrase).some((w) => ['headline', 'title', 'heading', 'header'].some((x) => wordMatch(w, x) !== null))) return r;
    return { ...r, slots: r.slots.flatMap((s) => { const two = s.field === 'line1' && lineTwo(this.model, s); return two && !two.locked && (!opts.pool || opts.pool.includes(two)) ? [s, two] : [s]; }) };
  }
  find(phrase, { types, pool, loose, every, key = 'names' } = {}) {
    const raw = phrase.trim(), none = { slots: [], why: 'none' };
    if (/[\uE000/<>]/.test(raw) || raw.length > 80) return none;
    const fits = (s) => (!types || types.includes(s.type)) && (!pool || pool.includes(s));
    if (/^(?:both|both of them|them both|all of them)$/i.test(raw)) { const slots = [...new Set(this.trail.slice(/^all/i.test(raw) ? 0 : -2).flat())].filter(fits); return slots.length ? { slots, all: true } : none; }
    if (PRONOUN.test(raw)) { const slots = (this.last ?? []).filter(fits); return slots.length ? { slots } : none; }
    // In an imported file the words on screen come from the designer, so a field called by its exact label is that field.
    if (this.model.imported && key === 'names' && !every) {
      const bare = (x) => tokens(x).filter((w) => w !== 'the' && w !== 'in').join(' '), said = bare(raw), own = this.model.slots.filter((s) => fits(s) && [s.label, `${s.groupLabel} ${s.label}`, `${s.label} ${s.groupLabel}`].some((x) => bare(x) === said));
      if (own.length === 1) return { slots: own };
    }
    const ref = readRef(raw, this.model), max = this.model.kinds.get(ref.kind) ?? 0;
    const ns = ref.ns.map((n) => (n === -1 ? max : n)), bad = ns.find((n) => n < 1 || n > max);
    if (bad !== undefined) return { slots: [], why: 'scope', message: `there is no ${ref.kind} ${bad} in this template` };
    const inScope = (s) => (!ref.kind || s.kind === ref.kind) && (!ns.length || ns.includes(s.n));
    if (!ref.words.length && !ref.nums.length) {
      if (ref.nth !== null && !ref.kind && this.last?.length) {
        const like = this.last[0], set = this.model.slots.filter((s) => s.field === like.field && s.scaled === like.scaled && s.n && fits(s));
        const n = ref.nth === -1 ? Math.max(...set.map((s) => s.n)) : ref.nth, slots = set.filter((s) => s.n === n);
        return slots.length ? { slots } : none;
      }
      if (ref.kind && (ns.length || ref.all || !max)) return { slots: this.model.slots.filter((s) => inScope(s) && fits(s) && !s.scaled), scopeOnly: true, scope: { kind: ref.kind, ns } };
      return none;
    }
    let nth = ref.nth;
    const attempt = (wanted, nums) => this.model.slots.flatMap((s) => {
      let best = null;
      for (const n of fits(s) ? s[key] ?? [] : []) {
        if (!inScope(s) && !(n.kind && n.kind === ref.kind && !s.kind && !ns.length)) continue;
        const cost = phraseMatch(wanted, n.words), own = n.nums[0] ?? n.nth ?? (s.kind || n.label ? null : s.num);
        if (cost === null || (n.nth !== null && nth === null && !nums.length) || (nums.length && own !== nums[0])) continue;
        const score = (n.kind && !ref.kind && !s.kind ? Math.min(n.rank, 2) : n.rank) * 10 - cost;
        if (!best || score > best.score) best = { s, score, num: own };
      }
      return best ? [best] : [];
    });
    let hits = attempt(ref.words, ref.nums);
    if (!hits.length && ref.nums.length) { hits = attempt(ref.words, []); if (hits.length) nth = ref.nums[0]; }
    if (!hits.length) { const rest = ref.words.filter((w) => !REF_NOISE.has(w)); if (rest.length && rest.length < ref.words.length) hits = attempt(rest, ref.nums); }
    if (!hits.length && key === 'names') {
      const alias = this.pictured(raw);
      if (alias) return this.resolve(alias, { types, pool, loose, every });
      const part = ref.words.length && ref.words.every((w) => w.length > 2) ? this.model.slots.filter((s) => fits(s) && !s.kind && ref.words.every((w) => tokens(s.label).includes(w))) : [];
      if (part.length === 1) return { slots: part };
    }
    if (!hits.length) return none;
    if (nth !== null) {
      const last = Math.max(...hits.map((h) => h.num ?? h.s.n ?? 0));
      const at = hits.filter((h) => (h.num ?? h.s.n) === (nth === -1 ? last : nth));
      if (!at.length) return { slots: [], why: 'scope', message: `there is no ${ordinalName(nth)} ${ref.words.join(' ')} in this template` };
      hits = at;
    }
    const near = (place) => (place ? hits.filter((h) => h.s.kind === place.kind && place.ns.includes(h.s.n)) : []), most = Math.max(...hits.map((h) => h.score));
    let focused = false;
    if (this.focus && !ref.kind && !ref.all && !(ref.plural && nth === null) && !near(this.scope).length && near(this.focus).length && hits.every((h) => h.score < most || h.s.kind || h.s.locked)) { hits = near(this.focus); focused = true; }
    const top = Math.max(...hits.map((h) => h.score)), rank = Math.ceil(top / 10);
    if (ref.all || (ref.plural && nth === null) || ns.length > 1) {
      const best = hits.filter((h) => Math.ceil(h.score / 10) === rank).map((h) => h.s);
      if (best.length > 1 || ref.all) return { slots: best, all: true };
    }
    let slots = hits.filter((h) => h.score === top).map((h) => h.s);
    if (slots.length > 1 && !ref.kind && this.scope) {
      const own = near(this.scope), high = Math.max(...own.map((h) => h.score));
      if (own.length) slots = own.filter((h) => h.score === high).map((h) => h.s);
    }
    // "The tag" means the tag itself, not the text on it.
    if (slots.length > 1 && slots.every((s) => s.type === 'color') && !ref.words.includes('text')) { const solid = slots.filter((s) => !/\btext(?: colou?r)?$/i.test(s.label)); if (solid.length) slots = solid; }
    if (slots.length > 1 && slots.every((s) => s.type === 'color' && !s.kind)) return { slots, all: true };
    if (slots.length > 1 && every) return { slots, all: true };
    if (slots.length > 1 && !loose) return { slots: [], why: 'many', phrase: raw, options: slots.filter((s) => !s.locked), first: slots[0], message: `which ${ref.words.join(' ')} do you mean, for example ${q(this.example(slots[0]), 60)}` };
    return { slots, focused };
  }

  // "The laptop" -> "product 4": the one place that shows it or carries it in its title.
  pictured(phrase) {
    if (readRef(phrase, this.model).ns.length) return null;
    const place = (x) => (x.kind ? `${x.kind}${x.n ? ` ${x.n}` : ''}` : x.label), heads = this.model.slots.filter((x) => x.kind === 'product' && x.field === 'title' && x.n);
    const find = (word) => new RegExp(`(?<![\\p{L}])(?:the )?${esc(word).replace(/ /g, '\\s+')}(?:['’]s)?(?![\\p{L}])`, 'iu'), title = (x) => String(this.work[x.id]).replace(/\s+/g, ' ').trim();
    const full = heads.filter((x) => title(x).length > 2 && find(title(x)).test(phrase));
    if (full.length === 1) return phrase.replace(find(title(full[0])), place(full[0]));
    for (const item of [...this.library.products, ...this.library.scenes]) {
      const re = find(item.label);
      if (!re.test(phrase)) continue;
      const at = this.model.slots.filter((x) => x.type === 'image' && !/logo/i.test(x.id) && this.work[x.id] === LIBRARY_BASE + item.src), by = heads.filter((x) => re.test(title(x)));
      const hit = only(at) ?? (at.length ? only(by.filter((x) => at.some((y) => y.kind === x.kind && y.n === x.n))) : only(by));
      return hit && !(only(at) && only(by) && by[0].n !== at[0].n) ? phrase.replace(re, place(hit)) : null;
    }
    const last = heads.filter((x) => { const w = tokens(title(x)).at(-1); return w?.length > 3 && find(w).test(phrase); });
    return last.length === 1 ? phrase.replace(find(tokens(title(last[0])).at(-1)), place(last[0])) : null;
  }

  // Records changes. `broad` changes give way to specific ones and pass over locked slots quietly.
  apply(changes, { say, broad = false, mode = 'abs', dir = 0, keepLast = false } = {}) {
    const free = changes.filter((c) => !this.skip?.has(c.slot.id)), open = free.filter((c) => !c.slot.locked), locked = free.filter((c) => c.slot.locked);
    if (locked.length && (!open.length || !broad)) this.lockedReply(locked[0].slot);
    if (!open.length) return false;
    const good = [], same = [];
    for (const { slot, value } of open) {
      if (slot.required && slot.type !== 'number' && !String(value).trim()) { this.fail('kept', `${this.name(slot)} is required, so it stays`); continue; }
      const prev = this.touched.get(slot.id);
      if (prev?.conflict || (prev && broad && !prev.broad)) continue;
      if (prev && !broad && !prev.broad && !this.correcting) {
        const clash = mode === 'abs' && prev.mode === 'abs' ? prev.value !== value : mode === 'rel' && prev.mode === 'rel' && prev.dir !== dir;
        if (clash) {
          this.work[slot.id] = this.start[slot.id];
          this.touched.set(slot.id, { conflict: true });
          this.fail('conflict', `you asked for two different things for ${this.name(slot)}, so I left it alone`);
          continue;
        }
      }
      this.touched.set(slot.id, { value, mode, dir, broad });
      if (String(this.work[slot.id]) === String(value)) { same.push(slot); continue; }
      this.work[slot.id] = value;
      good.push({ slot, value });
    }
    if (!keepLast) { this.last = open.map((c) => c.slot); this.trail = [...this.trail, this.last]; }
    if (!broad && open[0].slot.n) this.scope = { kind: open[0].slot.kind, ns: [open[0].slot.n] };
    if (good.length) this.done.push({ changes: good, say });
    else if (same.length && !keepLast) this.fail('same', `${this.be(same)} already like that`);
    return good.length > 0 || same.length > 0;
  }
  lockedReply(slot) {
    const why = String(slot.lockReason ?? '').trim().replace(/[.!]+$/, '').replace(/[.!?]\s+/g, ', ');
    return this.fail('locked', `${this.name(slot)} is locked${why ? ` (${why})` : ''}`);
  }
  setAll(slots, value, label, opts) { return this.apply(slots.map((slot) => ({ slot, value })), { say: (c) => `${this.each(c)} ${label}`, broad: slots.length > 1, ...opts }); }

  // Two-tone areas such as background1/background2 or panelStart/panelEnd.
  twoTone(slots) {
    const stem = (x) => /^(.*?)(?:[12]|start|end)$/i.exec(x.id)?.[1].toLowerCase();
    return slots.length === 2 && slots.every((x) => x.type === 'color' && !x.locked && !this.skip?.has(x.id)) && !!stem(slots[0]) && stem(slots[0]) === stem(slots[1]) && /(?:background|panel|box|bar|gradient|backdrop)$/.test(stem(slots[0]));
  }
  // Colours slots. A two-tone area stays two-tone: the side that was lighter stays the lighter one.
  paint(slots, hex, label) {
    if (this.literal || !this.twoTone(slots)) return this.setAll(slots, hex, label);
    const mate = partnerOf(hex), [dark, light] = [...slots].sort((a, b) => luminance(parseColor(String(this.work[a.id]))?.hex ?? '#808080') - luminance(parseColor(String(this.work[b.id]))?.hex ?? '#808080'));
    const [main, other] = mate.up ? [dark, light] : [light, dark];
    return this.apply([{ slot: main, value: hex }, { slot: other, value: mate.hex }], { broad: true, say: (c) => (c.length > 1 ? `${this.name(main)} is now ${label}, with ${this.the(other)} in a ${mate.up ? 'lighter' : 'darker'} shade` : `${this.each(c)} ${c[0].slot === main ? label : `a ${mate.up ? 'lighter' : 'darker'} shade`}`) });
  }

  // Gives slots a value written by the user, read according to the slot type.
  assign(slots, valueRaw, clause) {
    const slot = slots[0], quoted = this.isQuoted(valueRaw), logo = /logo/i.test(slot.id);
    let value = this.text(valueRaw);
    if (slots.every((s) => s.locked)) return this.lockedReply(slot);
    if (!value && !quoted) return this.ask(`what should ${this.the(slot)} be, for example ${q(this.example(slot), 90)}`, () => this.ideas(slot));
    if (slot.type === 'color') {
      const c = parseColor(value), m = new RegExp(`\\b(${SHADES})[.!]*$`, 'i').exec(value);
      if (c) return this.paint(slots, c.hex, c.name);
      const two = slots.length === 2 && this.twoTone(slots) ? value.replace(/^(?:(?:a|the)\s+)?(?:gradient\s+)?(?:(?:from|of|between)\s+)?/i, '').split(/\s*(?:,|\band\b|\bto\b|&|\/)\s*/).map(parseColor) : [];
      if (two.length === 2 && two.every(Boolean)) return this.apply(slots.map((x, i) => ({ slot: x, value: two[i].hex })), { say: (d) => list(d.map((x) => `${this.name(x.slot)} is now ${two[slots.indexOf(x.slot)].name}`)) });
      return m ? this.shade(slots, m[1], value) : this.fail('unknown', `I do not know the colour ${q(value)}, try a name like “navy” or a code like “#1f6feb”`);
    }
    if (slot.type === 'number') {
      if (slot.toggle && /^(?:on|yes|true|visible|shown)[.!]?$/i.test(value)) return this.flip(slots, 1);
      if (slot.toggle && /^(?:off|no|false|hidden|none)[.!]?$/i.test(value)) return this.flip(slots, 0);
      const n = /^(-?\d+(?:\.\d+)?)\s*(?:%|percent|s|secs?|seconds?|px|pixels)?[.!]?$/i.exec(value);
      return !n ? this.unknown(clause) : slot.toggle ? this.flip(slots, Number(n[1]) ? 1 : 0) : this.number(slots, Number(n[1]));
    }
    if (slot.type === 'image') {
      const hit = this.findImage(value, slot);
      if (hit?.value) return this.setAll(slots, hit.value, `the ${hit.label} ${logo ? 'logo' : 'picture'}`);
      if (/^(?:nothing|none|empty|blank|transparent)[.!]?$/i.test(value)) return this.erase(slots);
      if (/^(?:\p{L}+er|(?:more|less) \p{L}+)[.!]*$/iu.test(value)) return this.unknown(clause);
      const from = logo ? this.library.brands.map((b) => b.name) : (slot.kind === 'product' ? this.library.products : this.library.scenes).slice(0, 4).map((x) => x.label.toLowerCase());
      return this.fail('unsupported', !logo && parseColor(value) ? `${this.name(slot)} takes a picture, not a colour` : `I have no picture called ${q(value)}${from.length ? `, try ${list(from, 'or')}` : ''}`);
    }
    if (slot.type === 'audio') {
      if (/^(?:nothing|none|off|silent|silence|empty|no music)[.!]?$/i.test(value)) return this.erase(slots);
      const hit = this.findAudio(value);
      return hit ? this.setAll(slots, LIBRARY_BASE + hit.src, hit.label) : this.fail('unsupported', `I have no soundtrack called ${q(value)}${this.library.audio.length ? `, try ${list(this.library.audio.map((a) => a.label), 'or')}` : ''}`);
    }
    if (!quoted) {
      if (openEnded(value)) return this.fail('unknown', `I need the exact words for ${this.the(slot)}, for example ${q(this.example(slot), 90)}`);
      if (value === value.toLowerCase() && parseColor(value) && !/^[#\d]/.test(value)) return this.ask(`${this.name(slot)} has no colour of its own, and to use ${q(value)} as words put it in quotes`, () => [[`use the word “${value}”`, `change ${this.the(slot)} to "${value}"`], ...this.painted(value)()]);
      if (!String(this.work[slot.id] ?? '').trim().endsWith('.')) value = dropStop(value);
    }
    const max = slot.maxLength ?? MAX_TEXT;
    if (Array.from(value).length > max) return this.fail('unsupported', `that text is too long, keep it under ${max} characters`);
    if (!value || (!quoted && /^(?:nothing|blank|empty|none)$/.test(value))) return this.erase(slots);
    const twos = slots.filter((s) => slots.includes(lineTwo(this.model, s)));
    if (twos.length) {
      const [a, b] = twoLines(value);
      return this.apply(slots.map((s) => ({ slot: s, value: s.field === 'line2' ? b : a })), { broad: twos.length > 1, say: (c) => `${this.each(slots.map((s) => ({ slot: s })))} ${q(value)}` });
    }
    const price = !quoted && slots.every(isPrice), many = price ? value.split(/\s*(?:,\s+(?:and\s+)?|\band\b|&)\s*/).filter(Boolean) : [];
    if (many.length > 1 && many.every((x) => MONEY.test(x))) {
      if (many.length !== slots.length) return this.ask(`which price goes where, for example ${q(this.example(slot), 60)}`, () => [many.slice(0, slots.length).map((v, i) => slots[i] && `${this.the(slots[i])} to ${v}`).join(' and ')].map((x) => [x, `change ${x}`]).concat(many.map((v) => [`all prices to ${v}`, `change all prices to ${v}`])));
      return this.apply(slots.map((s, i) => ({ slot: s, value: priceText(many[i], this.work[s.id] || s.default) })), { say: (c) => `${this.each(c)} ${list(c.map((x) => x.value))}` });
    }
    return this.apply(slots.map((s) => ({ slot: s, value: price ? priceText(value, this.work[s.id] || s.default) : value })), { broad: slots.length > 1, say: (c) => `${this.each(c)} ${price ? short(c[0].value) : q(c[0].value)}` });
  }

  // Sets number slots to `n`, or to `rel(current)` for "bigger" and "by 10%".
  number(slots, n, rel) {
    const asked = this.asked, wide = slots.length > 1, secs = slots[0].unit === 's', dir = rel ? Math.sign(rel(100) - 100) : 0;
    const out = slots.map((slot) => {
      const lo = slot.min ?? 0, hi = slot.max ?? 1000, step = slot.step ?? 1, cur = Number(!wide && this.touched.get(slot.id)?.broad ? this.start[slot.id] : this.work[slot.id]);
      const want = rel ? rel(cur) : n;
      let v = clamp(Math.round((want - lo) / step) * step + lo, lo, hi);
      if (rel && v === cur && want !== cur) v = clamp(cur + Math.sign(want - cur) * step, lo, hi);
      return { slot, value: Number(v.toFixed(4)), edge: want > hi ? (secs ? 'longest' : 'largest') : want < lo ? (secs ? 'shortest' : 'smallest') : '' };
    });
    const last = slots.map((s) => this.model.byId.get(s.target) ?? s), edge = out[0].edge;
    if (!slots[0].locked && out.every((c) => c.edge && c.value === Number(this.work[c.slot.id]))) { this.last = last; return this.fail('same', `${this.name(slots[0])} is already at its ${edge}`); }
    const ok = this.apply(out, { broad: wide, mode: rel ? 'rel' : 'abs', dir, say: (c) => `${c.length > 1 && rel ? this.each(c.map((x) => ({ slot: this.model.byId.get(x.slot.target) ?? x.slot })), asked) : this.each(c)} ${c.length > 1 && rel ? (dir > 0 ? 'bigger' : 'smaller') : `${c[0].value}${secs ? ' seconds' : slots[0].unit ?? ''}`}${edge && c.length === 1 ? `, the ${edge} it goes` : ''}` });
    this.last = last;
    return ok;
  }
  flip(slots, on) {
    const shows = /\.(?:show|visible)$|^show/i.test(slots[0].id), word = shows ? (on ? 'visible' : 'hidden') : on ? 'on' : 'off';
    const label = (s) => uncap(s.label.replace(/^(?:show|use)\s+/i, ''));
    if (!slots[0].locked && slots.every((s) => Number(this.work[s.id]) === on)) return this.fail('same', `${label(slots[0])} ${/[^s]s$/.test(label(slots[0])) ? 'are' : 'is'} already ${word}`);
    return this.apply(slots.map((slot) => ({ slot, value: on })), { say: (c) => `${list(c.map((x) => label(x.slot)))} ${areNow(c.length > 1 || /[^s]s$/.test(label(c[0].slot)) ? 2 : 1)} ${word}` });
  }
  shade(slots, word, clause) {
    const soft = /^soft/i.test(word), up = /light|bright|pale/i.test(word), amount = BIT.test(clause) ? .06 : LOT.test(clause) ? .25 : .12;
    const out = slots.map((slot) => {
      const [h, s, l] = toHsl(parseColor(String(this.work[slot.id]))?.hex ?? '#808080');
      return { slot, value: soft ? toHex(h, s * (1 - amount * 2.5), l) : toHex(h, s, clamp(l + (up ? amount : -amount), 0, 1)) };
    });
    if (!slots[0].locked && out.every((c) => c.value === String(this.work[c.slot.id]).toLowerCase())) return this.fail('same', `${this.be(slots)} already as ${soft ? 'soft' : up ? 'light' : 'dark'} as possible`);
    return this.apply(out, { broad: slots.length > 1, mode: 'rel', dir: up ? 1 : -1, say: (c) => `${this.each(c)} ${soft ? 'softer' : up ? 'lighter' : 'darker'}` });
  }
  erase(slots) {
    if (slots.some((s) => s.type === 'color' || s.type === 'number')) return slots[0].locked ? this.lockedReply(slots[0]) : this.fail('unsupported', `${this.name(slots[0])} can be changed but not taken out`);
    if (!slots[0].locked && slots.every((s) => !this.work[s.id])) return this.fail('same', slots[0].type === 'audio' ? 'there is no soundtrack already' : `${this.be(slots)} already empty`);
    return this.apply(slots.map((slot) => ({ slot, value: '' })), { broad: slots.length > 1, say: (c) => `${this.be(c.map((x) => x.slot))} removed` });
  }

  brandLogo(b, slot) {
    const light = b.logoLight && /-light\.\w+$/.test(slot.default ?? ''), src = light ? b.logoLight : b.logo;
    return this.presets.brands?.[b.id]?.[slot.id] ?? (src ? LIBRARY_BASE + src : null);
  }
  findImage(value, slot) {
    const want = tokens(value).filter((w) => !/^(the|a|an|image|images|photo|picture|pic|shot|of|one|product|scene|background|our|my|logo|brand)$/.test(w));
    if (!want.length || want.length > 4) return null;
    if (/logo/i.test(slot?.id)) {
      const b = this.library.brands.find((x) => phraseMatch(want, tokens(x.name)) !== null);
      return b ? { value: this.brandLogo(b, slot), label: b.name } : null;
    }
    const alias = { smartwatch: 'watch', earphones: 'headphones', notebook: 'laptop', computer: 'laptop', laboratory: 'lab' };
    const w = want.map((x) => alias[x] ?? x), items = [...this.library.products, ...this.library.scenes];
    const hit = items.find((x) => phraseMatch(w, tokens(x.label)) !== null || phraseMatch(w, tokens(x.id)) !== null) ?? only(items.filter((x) => w.every((t) => tokens(x.label).some((l) => wordMatch(t, l) === 0))));
    return hit ? { value: LIBRARY_BASE + hit.src, label: hit.label.toLowerCase() } : null;
  }
  findAudio(value) {
    const want = tokens(value).filter((w) => !/^(the|a|an|some|music|soundtrack|song|track|audio|one|more|something|sound|tune|very|bit|really|much)$/.test(w));
    if (!want.length) return null;
    const hit = this.library.audio.find((a) => phraseMatch(want, tokens(a.label)) !== null || phraseMatch(want, tokens(a.id)) !== null);
    if (hit || want.length > 1) return hit ?? null;
    const mood = /^(upbeat|energetic|energy|driving|fast|faster|lively|livelier|exciting|powerful|punchy)$/.test(want[0]) ? 'drive' : /^(calmer|relaxed|relaxing|slow|slower|gentle|gentler|soft|softer|quiet|quieter|chill|soothing|peaceful|ambient)$/.test(want[0]) ? 'calm' : '';
    return this.library.audio.find((a) => a.id === mood) ?? null;
  }

  findText(needle, slots = this.model.slots) {
    if (!needle || (needle.length < 2 && !/\d/.test(needle))) return [];
    const edge = /[\p{L}\p{N}]/u, joined = /[\u3040-\u30ff\u3400-\u9fff]/.test(needle);
    const re = new RegExp(`${edge.test(needle[0]) && !joined ? '(?<![\\p{L}\\p{N}])' : ''}${esc(needle).replace(/\s+/g, '\\s+')}${edge.test(needle.at(-1)) && !joined ? '(?![\\p{L}\\p{N}])' : ''}`, 'giu');
    return slots.filter((s) => s.type === 'text' && String(this.work[s.id] ?? '').search(re) >= 0).map((slot) => ({ slot, re }));
  }
  replaceText(needle, to, slots, where, exact = false) {
    const hits = this.findText(needle, slots);
    if (!hits.length) return this.fail('missing', `I could not find ${q(needle)} in ${where ?? 'the text'}`, false);
    const fold = (text, m) => (exact || plain(needle) === plain(to) ? to : m !== m.toLowerCase() && m === m.toUpperCase() && !/\p{Ll}/u.test(text) ? to.toUpperCase() : /^\p{Lu}/u.test(m) && /^\p{Ll}(?!\p{Lu})/u.test(to) ? cap(to) : to), made = new Set();
    const out = hits.map(({ slot, re }) => {
      const was = String(this.work[slot.id]), v = was.replace(re, (m) => { const w = fold(was, m); made.add(w); return w; });
      return { slot, value: to ? v : v.replace(/[ \t]+([,.!?])/g, '$1').replace(/[ \t]{2,}/g, ' ').replace(/^\s*\n|\n\s*$/g, '').trim() };
    });
    if (out.some((c) => c.value.length > (c.slot.maxLength ?? MAX_TEXT))) return this.fail('unsupported', `that text is too long, keep it under ${MAX_TEXT} characters`);
    return this.apply(out, { broad: out.length > 1, say: (c) => `${q(needle)} ${to ? `is now ${q(only([...made]) ?? to)} in` : 'is removed from'} ${c.length > 1 ? `${c.length} places` : this.the(c[0].slot)}` });
  }
  // A scene headline typed as one phrase although it sits on two lines.
  findHeadline(text) {
    const s = this.model.slots.find((x) => x.type === 'text' && lineTwo(this.model, x) && plain(`${this.work[x.id]} ${this.work[lineTwo(this.model, x).id]}`).replace(/\s+/g, ' ').trim() === plain(text));
    return s ? [s, lineTwo(this.model, s)] : null;
  }
  // Rewrites a headline found by its words, in capitals if it was.
  rewrite(pair, valueRaw, clause) {
    const was = pair.map((x) => this.work[x.id]).join(' ');
    this.free = !this.isQuoted(valueRaw);
    return this.assign(pair, this.free && was === was.toUpperCase() ? valueRaw.toUpperCase() : valueRaw, clause);
  }
  // Replaces words on screen with a value written by the user.
  swapWords(from, valueRaw, slots, where) {
    let value = this.text(valueRaw);
    if (!this.isQuoted(valueRaw)) {
      if (openEnded(value)) return this.fail('unknown', `I need the exact words to use instead of ${q(from)}`);
      value = value.replace(EVERYWHERE, '');
      if (!from.endsWith('.')) value = dropStop(value);
      this.free = true;
    }
    return value ? this.replaceText(from, value, slots, where, this.isQuoted(valueRaw)) : this.ask(`what should ${q(from)} become`, () => [[`remove “${from}”`, `remove "${from}"`]]);
  }
  pictureSwap(from, to) {
    if (this.isQuoted(from) || this.isQuoted(to)) return false;
    const a = this.findImage(from), b = a && this.findImage(to), hit = b ? this.model.slots.filter((s) => s.type === 'image' && this.work[s.id] === a.value) : [];
    return hit.length ? this.setAll(hit, b.value, `the ${b.label} picture`) : false;
  }

  facet(key, value, label) {
    const prev = this.facetSet[key];
    if (prev === 'conflict') return false;
    if (prev && prev !== value && !this.correcting) { this.facetSet[key] = 'conflict'; this[key] = this[`${key}0`]; return this.fail('conflict', `you asked for two different ${key === 'locale' ? 'languages' : `${key}s`}, so I left that alone`); }
    this.facetSet[key] = value;
    if (this[key] === value) { this.fail('same', key === 'locale' ? `the language is already ${label}` : `the video is already ${label}`); return true; }
    this[key] = value;
    this.done.push({ facet: key, value, say: () => (key === 'format' ? `the video is now ${label}` : `the ${key === 'locale' ? 'language' : 'brand'} is now ${label}`) });
    return true;
  }
  setFormat(f) {
    if (this.manifest.formats && !this.manifest.formats.includes(f)) return this.fail('unsupported', `this template does not come in ${FORMAT_NAMES[f]}`);
    return this.facet('format', f, FORMAT_NAMES[f]);
  }
  // Follow-on changes of a brand or language are covered by its own sentence.
  quietly(changes) {
    const n = this.done.length;
    this.apply(changes, { broad: true, keepLast: true, say: () => '' });
    if (this.done.length > n) this.done.at(-1).hidden = true;
  }
  // The prepared wording of a slot for a brand and language.
  draft(brand, locale, slot) {
    const own = this.presets.brands?.[brand]?.[slot.id];
    return this.presets.brandTranslations?.[brand]?.[locale]?.[slot.id] ?? (own !== undefined && own !== slot.default ? own : this.presets.translations?.[locale]?.[slot.id] ?? slot.default);
  }
  // True while a slot still shows prepared wording rather than the user's own.
  isDraft(slot, value) {
    if (value === slot.default) return true;
    const { brands, translations, brandTranslations } = this.presets, tables = [...Object.values(brands ?? {}), ...Object.values(translations ?? {}), ...Object.values(brandTranslations ?? {}).flatMap((t) => Object.values(t ?? {}))];
    return tables.some((t) => t?.[slot.id] === value);
  }
  // The brand whose prepared values match most of what is on screen.
  currentBrand() {
    let best = null, most = 0;
    for (const [id, preset] of Object.entries(this.presets.brands ?? {})) {
      const n = this.model.slots.filter((s) => preset?.[s.id] !== undefined && String(preset[s.id]).toLowerCase() !== String(s.default).toLowerCase() && [preset[s.id], ...Object.values(this.presets.brandTranslations?.[id] ?? {}).map((t) => t?.[s.id])].some((v) => String(v).toLowerCase() === String(this.start[s.id]).toLowerCase())).length;
      if (n > most) { most = n; best = id; }
    }
    return best;
  }
  // Swaps prepared wording for another brand or language and leaves the user's own words alone. Returns the slots left alone.
  redraft(brand, locale) {
    const own = [], out = [];
    for (const slot of this.model.slots) {
      if (slot.type !== 'text' || slot.locked || this.skip?.has(slot.id)) continue;
      const cur = this.work[slot.id], value = this.draft(brand, locale, slot);
      if (this.isDraft(slot, cur)) { if (typeof value === 'string') out.push({ slot, value }); } else if (/\p{L}/u.test(cur)) own.push(slot.id);
    }
    this.quietly(out);
    return own;
  }
  setBrand(b) {
    const was = this.presets.brands?.[this.currentBrand()] ?? {};
    if (!this.facet('brand', b.id, b.name)) return false;
    const preset = this.presets.brands?.[b.id] ?? Object.fromEntries(this.model.slots.filter((s) => s.id === 'logo' && b.logo).map((s) => [s.id, this.brandLogo(b, s)])), out = [];
    for (const slot of this.model.slots) {
      if (slot.type === 'text' || slot.locked) continue;
      const value = preset[slot.id] ?? (was[slot.id] !== undefined && String(this.work[slot.id]).toLowerCase() === String(was[slot.id]).toLowerCase() ? slot.default : undefined);
      if (typeof value === (slot.type === 'number' ? 'number' : 'string')) out.push({ slot, value: slot.type === 'color' ? value.toLowerCase() : value });
    }
    this.quietly(out);
    this.redraft(b.id, this.locale);
    return true;
  }
  brandColors(b) {
    const out = Object.entries(this.presets.brands?.[b.id] ?? {}).map(([id, value]) => ({ slot: this.model.byId.get(id), value: String(value).toLowerCase() })).filter((c) => c.slot?.type === 'color' && !c.slot.locked);
    if (!out.length) return this.fail('unsupported', `I have no ${b.name} colours for this template`);
    return this.apply(out, { broad: true, say: () => `the colours are now those of ${b.name}` }) || this.fail('same', `the colours are already those of ${b.name}`);
  }
  setLocale(l) {
    const n = this.done.length;
    if (!this.facet('locale', l, LOCALE_NAMES[l])) return false;
    const mark = this.done.length > n ? this.done.at(-1) : null, brand = this.brand ?? this.currentBrand();
    const own = this.redraft(brand, l), none = !l.startsWith('en') && !Object.keys(this.presets.translations?.[l] ?? this.presets.brandTranslations?.[brand]?.[l] ?? {}).length;
    this.translate = { locale: l, slots: none ? this.model.slots.filter((s) => s.type === 'text' && !s.locked && !this.skip?.has(s.id) && /\p{L}/u.test(this.work[s.id])).map((s) => s.id) : own };
    if (mark) mark.say = () => `the language is now ${LOCALE_NAMES[l]}${none ? ', though the text itself still needs translating' : own.length ? ', though your own wording stays as you wrote it' : ''}`;
    return true;
  }

  // Requests made only of formats, languages and brands, in any mix: "vertical German version for Ortavo".
  facets(clause) {
    if (/\uE000/.test(clause) || clause.length > 160 || /^(?:replace|find|remove|delete|reset)\b/i.test(clause)) return null;
    let s = ` ${clause.toLowerCase().replace(/[.!?,]+(?=\s|$)/g, ' ').replace(/\binstead of\s+.*$/, ' ').replace(/\bfrom\s+\S+(?=\s+(?:to|into)\s)/, ' ')} `.replace(/\s+/g, ' ');
    const brands = this.library.brands.length ? this.library.brands : Object.keys(this.presets.brands ?? {}).map((id) => ({ id, name: cap(id) }));
    const isBrand = (w) => brands.some((b) => plain(b.name) === w), swap = /^ (?:change|switch|turn|swap|rename|rebrand) (?:from )?(\S+) (?:to|into|for|with) (\S+) $/.exec(s);
    if (swap && isBrand(swap[1]) && isBrand(swap[2])) s = ` ${swap[2]} `;
    const tint = /\bcolou?rs?\b/.test(s) && brands.some((b) => s.includes(plain(b.name)));
    if (tint) s = s.replace(/(?:['’]s)? colou?rs?\b/g, ' ');
    const found = { format: [], locale: [], brand: [], tint }, add = (key, v) => { if (!found[key].includes(v)) found[key].push(v); };
    const phrases = [...entries('format', FORMAT_WORDS), ...entries('locale', LOCALE_WORDS), ...brands.map((b) => ['brand', b, plain(b.name)])].sort((a, b) => b[2].length - a[2].length);
    for (const [key, v, p] of phrases) {
      if (!s.includes(p)) continue;
      const cut = s.replace(new RegExp(`(?<![\\p{L}\\p{M}\\p{N}:])${esc(p)}(?![\\p{L}\\p{M}\\p{N}:])`, 'gu'), ' ');
      if (cut !== s) { s = cut; add(key, v); }
    }
    if (!found.format.length && (found.locale.length || found.brand.length)) { const rest = s.replace(/\b(?:instagram|insta|ig|facebook|linkedin|social media|socials)\b/g, ' '); found.social = rest !== s; s = rest; }
    for (const w of s.match(/[^\s'’]+/g) ?? []) {
      if (FACET_FILLER.has(w) || w === 's') continue;
      const near = w.length >= 5 && phrases.find(([, , p]) => p.length >= 5 && !p.includes(' ') && wordMatch(w, p) !== null);
      if (!near) return null;
      add(near[0], near[1]);
    }
    return found.format.length || found.locale.length || found.brand.length ? found : null;
  }
  applyFacets(f) {
    const clash = ['format', 'locale', 'brand'].find((k) => f[k].length > 1);
    if (clash) return this.fail('conflict', `you asked for two different ${clash === 'locale' ? 'languages' : `${clash}s`}, so tell me just one`);
    const ok = [f.brand[0] && (f.tint ? this.brandColors(f.brand[0]) : this.setBrand(f.brand[0])), f.locale[0] && this.setLocale(f.locale[0]), f.format[0] && this.setFormat(f.format[0])];
    if (f.social) this.ask('would you like vertical for stories or square for posts', () => this.formats());
    return !ok.includes(false);
  }

  reset(what) {
    const w = plain(what).replace(/[.!]+$/, '').replace(/\s*\b(?:back|to (?:the |its |their )?(?:defaults?|originals?|start|beginning|how it was)(?: \w+)?)\s*$/g, '').replace(/^(?:back to )?(?:the )?originals?\b\s*/, '').trim();
    const back = (slots, label, many) => {
      const out = slots.filter((s) => !s.locked).map((slot) => ({ slot, value: slot.default ?? '' }));
      if (!out.length) return this.lockedReply(slots[0]);
      if (out.every((c) => String(this.work[c.slot.id]) === String(c.value))) return this.fail('same', `${label} ${many ? 'are' : 'is'} already as in the original`);
      return this.apply(out, { broad: slots.length > 1, say: () => `${label} ${many ? 'are' : 'is'} now back to the original` });
    };
    if (/^(?:|everything|all|it all|all of it|the (?:whole )?(?:video|template|thing)|video|template|all (?:my |the )?changes|changes|all fields|to|from scratch)$/.test(w) || (w === 'it' && !this.last)) {
      const facets = [];
      if (this.format !== '16x9' && (this.manifest.formats ?? ['16x9']).includes('16x9')) facets.push(['format', '16x9']);
      if (this.locale !== 'en-US') facets.push(['locale', 'en-US']);
      const slots = this.model.slots.filter((s) => !s.locked && String(this.work[s.id]) !== String(s.default ?? ''));
      if (!facets.length && !slots.length) return this.fail('same', 'everything is already as in the original');
      const say = () => 'everything is now back to the original';
      for (const [k, v] of facets) { this[k] = this.facetSet[k] = v; this.done.push({ facet: k, value: v, say, hidden: slots.length > 0 || k !== facets.at(-1)[0] }); }
      if (slots.length) this.apply(slots.map((slot) => ({ slot, value: slot.default ?? '' })), { broad: true, say });
      return true;
    }
    const type = /^(?:all )?(?:the |my )?(colou?rs?|texts?|words|images|pictures|photos|(?:text )?sizes?)$/.exec(w)?.[1];
    if (type) {
      const [t, label] = /^colo/.test(type) ? ['color', 'the colours'] : /size/.test(type) ? ['number', 'the sizes'] : /^(text|word)/.test(type) ? ['text', 'the texts'] : ['image', 'the pictures'];
      const slots = this.model.slots.filter((s) => s.type === t && (t !== 'number' || s.unit === '%'));
      if (slots.length > 1) return back(slots, label, true);
    }
    const r = this.resolve(w);
    const moved = (r.options ?? []).filter((x) => String(this.work[x.id]) !== String(x.default ?? ''));
    if (r.options && !moved.length) return this.fail('same', `every ${r.phrase.replace(/^(?:the|my|our) /i, '')} is already as in the original`);
    if (!r.slots.length) return r.message ? this.ask(r.message.replace(/“[^”]*”$/, () => q(`reset ${this.the(moved[0])}`, 60)), r.options && (() => moved.map((x) => [this.name(x), `reset ${this.the(x)}`]))) : null;
    if (!r.scopeOnly) return back(r.slots, this.names(r.slots), this.labels(r.slots).length > 1);
    return back(this.model.slots.filter((s) => s.kind === r.scope.kind && (!r.scope.ns.length || r.slots.some((x) => x.n === s.n))), this.scopeName(r.scope), r.scope.ns.length > 1);
  }

  // Show or hide parts that the template can switch on and off.
  toggle(clause) {
    const pool = this.model.slots.filter((s) => s.toggle), s = clause.replace(/[.!]+$/, '');
    if (!pool.length) return null;
    const lean = pool.find((x) => /skew|slant|tilt/i.test(`${x.id} ${x.label}`));
    if (lean && !SEPARATOR_TEST.test(s) && /\b(?:slant\w*|skew\w*|tilt\w*|angled|diagonal|straight\w*|unslanted)\b/i.test(s)) {
      const off = /\b(?:straight\w*|unslant\w*|no|not|without|off|remove|less|disable|hide)\b/i.test(s), rest = readRef(s.replace(/\b(?:slant\w*|skew\w*|tilt\w*|angled|diagonal|straight\w*|unslant\w*|style|design|edges?|no|not|without|off|on|remove|disable|enable|turn|switch|make|have|be|add|bars?|box(?:es)?|banner|it|them|look|shape|hide|show|use)\b/gi, ' '), this.model).words;
      if (!rest.length) return this.flip([lean], off ? 0 : 1);
    }
    const off = /^(?:hide|remove|delete|drop|get rid of|turn off|switch off|disable|without|no|lose|take (?:out|away|off))\s+(.+)$/i.exec(s) ?? /^(?:turn |switch )?(.+?)\s+off$/i.exec(s);
    const on = off ? null : /^(?:show|display|enable|turn on|switch on|bring back|unhide|add|restore)\s+(.+?)(?:\s+(?:again|back))?$/i.exec(s) ?? /^(?:turn |switch |bring )(.+?)\s+(?:on|back)$/i.exec(s);
    const hit = off ?? on, r = hit && this.resolve(hit[1], { pool, key: 'toggleNames' });
    return r?.slots.length ? this.flip(r.slots, off ? 0 : 1) : null;
  }

  // Seconds on screen: "keep it up for 6 seconds", "make it longer".
  hold(clause) {
    const slot = this.model.slots.find((s) => s.type === 'number' && s.unit === 's' && !s.scaled), s = clause.replace(/[.!]+$/, '');
    if (!slot) return null;
    const about = '(?:it|this|that|them|everything|the (?:whole )?(?:video|graphic|banner|lower third|title|clip|bars?|thing|name|text|animation))';
    const secs = new RegExp(`(\\d+(?:\\.\\d+)?|${Object.keys(NUMBERS).join('|')})\\s*-?(?:s|secs?|seconds?)\\b`, 'i').exec(s);
    if (secs) {
      const n = Number(secs[1]) || NUMBERS[secs[1].toLowerCase()], by = /\b(longer|shorter|more|less)\b/i.exec(s)?.[1];
      return by ? this.number([slot], 0, (c) => c + (/shorter|less/i.test(by) ? -n : n)) : this.number([slot], n);
    }
    const rel = new RegExp(`^(?:make|keep|leave|hold|have|let|show)?\\s*${about}?\\s*(?:(?:up|on|on screen|on the screen|last|stay|be|visible|there|hold|run|for)\\s+)*(?:(?:a bit|a little|slightly|much|a lot|even|way)\\s+)?(longer|shorter|twice as long|half as long)(?:\\s+on (?:the )?screen)?$`, 'i').exec(s);
    if (!rel) return null;
    const w = rel[1].toLowerCase(), by = BIT.test(s) ? 1 : LOT.test(s) ? 4 : 2;
    return this.number([slot], 0, w === 'twice as long' ? (c) => c * 2 : w === 'half as long' ? (c) => c / 2 : (c) => c + (w === 'longer' ? by : -by));
  }
  move(clause) {
    const m = /^(?:move|shift|nudge|slide|push|bring|put)\s+(?:it|this|that|them|everything|the (?:banner|bars?|graphic|lower third|name|title|text|whole thing))?\s*(?:(?:a bit|a little|slightly|much|a lot|further|more|over|to the)\s+)*(up|down|left|right|higher|lower)\b(.*)$/i.exec(clause.replace(/[.!]+$/, ''));
    const across = m && /left|right/i.test(m[1]), slot = m && this.model.slots.find((s) => s.type === 'number' && s.id === (across ? 'x' : 'y'));
    if (!slot) return null;
    const by = Number(/(\d+(?:\.\d+)?)/.exec(m[2])?.[1] ?? (BIT.test(clause) ? 5 : LOT.test(clause) ? 25 : 10)), sign = /right|down|lower/i.test(m[1]) ? 1 : -1;
    const v = clamp(Number(this.work[slot.id]) + sign * by, slot.min, slot.max);
    if (!slot.locked && v === Number(this.work[slot.id])) return this.fail('same', `it is already as far ${m[1].toLowerCase()} as it goes`);
    return this.apply([{ slot, value: v }], { mode: 'rel', dir: sign, say: () => `the graphic is now further ${m[1].toLowerCase().replace('higher', 'up').replace('lower', 'down')}` });
  }

  size(clause) {
    let s = clause.replace(/[.!]+$/, '');
    const word = /\b(bigger|larger|smaller|tinier|enlarged?|shrink|shrunk|grow|double|twice|half|(?:big|large|huge|small|tiny|massive)$)/i.exec(s)?.[1].toLowerCase();
    const verb = /^(increase|decrease|reduce|raise|lower|bump|scale|boost)\b/i.exec(s)?.[1].toLowerCase(), pct = /(\d+(?:\.\d+)?)\s*(?:%|percent)/i.exec(s), sized = /\bsize\b/i.test(s);
    if (!word && !pct && !(verb && sized) && !(sized && /\b\d+\b/.test(s))) return null;
    const bare = !pct && sized && /\b(\d+)\s*$/.exec(s);
    s = s.replace(/(\d+(?:\.\d+)?)\s*(?:%|percent)/i, ' ').replace(new RegExp(`^(?:${VERB}|scale|bump|boost)\\b`, 'i'), ' ').replace(bare ? /\d+\s*$/ : /$^/, ' ')
      .replace(new RegExp(`\\b(?:bigger|larger|smaller|tinier|enlarged?|shrink|shrunk|grow|double|twice|half|big|large|huge|tiny|massive|small(?! print)|${AMOUNT}|in size|up|down|by|to|as|its|the size of|font size|text size|size|percent|again|more|should be|be|is|please)\\b`, 'gi'), ' ').replace(/\s+/g, ' ').trim();
    const down = /^(?:small|tiny|shrink|shrunk|tinier|half)/.test(word ?? '') || (!word && /^(?:dec|red|low)/.test(verb ?? '')), k = pct ? Number(pct[1]) / 100 : 0;
    const overall = this.model.slots.find((x) => x.type === 'number' && x.id === 'size');
    this.asked = /\b(title|headline|heading|header|text|picture)s?$/i.exec(s)?.[1].toLowerCase();
    const go = (scales) => {
      if (pct && !((word && !/^(?:double|twice|half)$/.test(word)) || /\bby\s+\d/i.test(clause))) return this.number(scales, Number(pct[1]));
      if (pct) return this.number(scales, 0, (c) => c * (down ? 1 - k : 1 + k));
      if (bare) return this.number(scales, Number(bare[1]));
      if (/^(?:double|twice|half)$/.test(word ?? '')) return this.number(scales, 0, (c) => (word === 'half' ? c / 2 : c * 2));
      const by = BIT.test(clause) ? 5 : LOT.test(clause) ? 25 : 10;
      return this.number(scales, 0, (c) => c + (down ? -by : by));
    };
    const whole = /^(?:everything|all|it all|the (?:whole )?(?:thing|graphic|banner|lower third))$/i.test(s), pronoun = !s || PRONOUN.test(s);
    if (overall && (whole || (pronoun && !this.last?.some((x) => x.scale)))) return go([overall]);
    let slots;
    if (whole || /^(?:the |all |all the |all of the )*(?:texts?|words|type|writing|fonts?)$/i.test(s)) {
      slots = this.model.scalable.filter((x) => x.type === 'text');
      if (this.focus && !this.scope && /^(?:the )?text$/i.test(s) && slots.some((x) => this.inFocus(x))) slots = slots.filter((x) => this.inFocus(x));
    }
    else {
      const r = this.resolve(pronoun ? 'it' : s, { pool: this.model.scalable, every: true });
      slots = r.slots.length && !r.scopeOnly && r.slots.every((x) => x.type === 'image') && /\b(?:back ?ground|backdrop|bg)s?\b/i.test(s) && this.model.slots.some((x) => x.type === 'color' && /background/i.test(x.id)) ? [] : r.slots;
      if (r.scopeOnly && this.pictured(s)) { const shown = slots.filter((x) => x.type === 'image'); if (shown.length) return go(shown.map((x) => x.scale)); }
      const each = (list) => () => this.focusFirst(list).filter((x) => !x.locked).map((x) => [this.name(x), pronoun ? (PRONOUN_IN.test(clause) ? clause.replace(PRONOUN_IN, this.the(x)) : `make ${this.the(x)} ${clause}`) : clause.includes(s) ? clause.replace(s, this.the(x)) : `make ${this.the(x)} ${down ? 'smaller' : 'bigger'}`]);
      if (r.scopeOnly && slots.length > 1) return this.ask(`which part of ${this.scopeName(r.scope)} do you mean, for example ${q(`make ${this.the(slots[0])} ${down ? 'smaller' : 'bigger'}`, 60)}`, each(slots));
      if (!slots.length) {
        if (r.message) return this.ask(r.message, this.options(r, clause));
        const any = this.resolve(pronoun ? 'it' : s, { loose: true });
        if (any.slots.length && !any.scopeOnly) return any.slots[0].locked ? this.lockedReply(any.slots[0]) : this.fail('unsupported', `the size of ${this.the(any.slots[0])} is fixed by the design`);
        return pronoun ? this.ask(`which text do you mean, for example ${q(this.sizeExample(), 60)}`, each(this.model.scalable)) : null;
      }
    }
    if (!slots.length) return this.fail('unsupported', 'text sizes are fixed by the design');
    if (slots.every((x) => x.locked)) return this.lockedReply(slots[0]);
    return go(slots.map((x) => x.scale));
  }

  // "Bump up the title a bit", "dial the background back": bigger or smaller where there is a size, softer for a colour.
  adjust(clause) {
    const s = clause.replace(/[.!]+$/, ''), verbs = 'bump|scale|dial|crank|beef|blow|pump|size|turn|knock|tone|pull|ramp|ease|take|bring', more = `(?:by\\s+\\d+(?:\\.\\d+)?\\s*(?:%|percent)|${AMOUNT}|some|more|in size)`;
    const a = new RegExp(`^(${verbs})\\s+(up|down|back)\\s+(.+?)((?:\\s+${more})*)$`, 'i').exec(s), b = !a && new RegExp(`^(${verbs})\\s+(.+?)\\s+(up|down|back)((?:\\s+${more})*)$`, 'i').exec(s);
    if (!a && !b) return null;
    const verb = (a ?? b)[1].toLowerCase(), way = (a ? a[2] : b[3]).toLowerCase(), raw = a ? a[3] : b[2], tail = (a ?? b)[4], what = raw.replace(/^(?:the )?size of\s+/i, '').replace(/\s+sizes?$/i, '');
    if (/^(?:take|bring)$/.test(verb) && !tail.trim() && what === raw) return null;
    if (/\uE000|\s(?:to|in|into)\s/i.test(raw)) return null;
    const pronoun = PRONOUN.test(what), scaled = this.resolve(what, { pool: this.model.scalable, every: true, loose: true });
    const colors = this.resolve(what, { types: ['color'], every: true });
    if (colors.slots.length && way !== 'up' && !colors.scopeOnly && scaled.slots.every((x) => x.type === 'image')) return this.shade(colors.slots, 'softer', tail);
    if (scaled.slots.length || (pronoun && !colors.slots.length)) return scaled.slots.length && scaled.slots.every(isPrice) && what === raw ? this.priceMath(`${way === 'up' ? 'raise' : 'lower'} ${what}${tail}`) : this.size(`make ${what} ${way === 'up' ? 'bigger' : 'smaller'}${tail}`);
    return colors.slots.length && !colors.scopeOnly && way !== 'up' ? this.shade(colors.slots, 'softer', tail) : null;
  }

  // "Make the price tag the same colour as the background".
  copyColor(clause) {
    const s = clause.replace(/[.!]+$/, '').replace(/\bcolor/gi, 'colour'), start = '(?:(?:make|set|turn|change|give|have|paint|colour|let)\\s+)?';
    const plainly = /\bcolours?\b|\bmatch/i.test(s);
    if (/\uE000/.test(s) || (!plainly && !/\bsame as\b/i.test(s))) return null;
    const forms = [
      [`^${start}(.+?)\\s+(?:(?:to be|to have|to|be|is|in|should be|should have|have)\\s+)?(?:(?:exactly|just)\\s+)?(?:the\\s+)?(?:exact\\s+)?(?:same|matching)(?:\\s+colours?)?\\s+(?:as|of|to|like|that)\\s+(.+)$`, 1, 2],
      [`^${start}(.+?)\\s+(?:to\\s+|should\\s+|must\\s+|needs? to\\s+)?match(?:es)?\\s+(?:with\\s+)?(?:the colours? (?:of|on|in)\\s+)?(.+)$`, 1, 2],
      ['^match\\s+(?:the colours? of\\s+)?(.+?)\\s+(?:to|with)\\s+(?:the colours? of\\s+)?(.+)$', 1, 2],
      ['^(?:use|put|copy|apply|take)\\s+(?:the colours? (?:of|from)\\s+(.+?)|(.+?)\\s+colours?)\\s+(?:for|on|onto|to|as|in)\\s+(.+)$', 3, 1, 2],
      [`^${start}(.+?)\\s+(?:to\\s+|be\\s+|is\\s+|should be\\s+|into\\s+)?the colours? (?:of|from)\\s+(.+)$`, 1, 2],
      [`^(?:make|set|turn|change|paint)\\s+(.+?)\\s+(?:to\\s+|be\\s+|into\\s+)?(the\\s+(?:\\S+\\s+){1,3}colours?)$`, 1, 2],
    ];
    for (const [form, to, from, alt] of forms) {
      const m = new RegExp(form, 'i').exec(s);
      if (!m) continue;
      const aim = m[to].replace(/\s+colours?$/i, ''), like = (m[from] ?? m[alt]).replace(/\s+colours?$/i, '').replace(/^the colours? of\s+/i, ''), a = this.resolve(aim, { types: ['color'], every: true }), b = this.resolve(like, { types: ['color'], every: true });
      if (!a.slots.length || !b.slots.length || a.scopeOnly || b.scopeOnly || PRONOUN.test(like.trim()) || (!plainly && this.resolve(aim, { loose: true, every: true }).slots.some((x) => x.type !== 'color'))) continue;
      const src = b.slots.find((x) => !a.slots.includes(x)), hex = src && parseColor(String(this.work[src.id]))?.hex;
      if (!hex) continue;
      return a.slots.every((x) => x.locked) ? this.lockedReply(a.slots[0]) : this.paint(a.slots, hex, `the same colour as ${this.the(src)}`);
    }
    return null;
  }

  priceMath(clause) {
    const vague = /^(?:bump up|put up|bring down|increase|raise|decrease|reduce|lower|cut|discount)\s+(.+?)[.!]*$/i.exec(clause), costly = /^make\s+(.+?)\s+(?:cheaper|less expensive|more expensive)[.!]*$/i.exec(clause);
    const main = this.model.slots.filter((x) => isPrice(x) && isMain(x) && !x.locked), said = clause.replace(/[.!]+$/, '');
    if (/^(?:take|knock|give)\s+\d+(?:[.,]\d+)?\s*(?:%|percent)\s+off[.!]*$/i.test(clause) && main.length) return this.ask(`which prices do you mean, for example ${q(`${said} all prices`)}`, () => [['all prices', `${said} all prices`], ...this.focusFirst(main).map((x) => [this.name(x), `${said} ${this.the(x)}`])]);
    const amounts = (ref, down) => {
      const r = this.resolve(ref, { pool: main, every: true }), verb = down ? 'reduce' : 'raise', slots = r.slots.length ? r.slots : main, by = (what, n) => [`${what} by ${n}%`, `${verb} ${what} by ${n}%`];
      return this.ask(`by how much should the price change, for example ${q(slots.length > 1 ? by('all prices', 10)[1] : by(this.the(slots[0]), 10)[1], 60)}`, () => (slots.length > 1 ? [5, 10, 20].map((n) => by('all prices', n)).concat(slots.map((x) => by(this.the(x), 10))) : [5, 10, 20].map((n) => by(this.the(slots[0]), n))));
    };
    if (costly && !/\d+\s*%|\uE000/.test(clause) && main.length) return amounts(costly[1], !/more expensive[.!]*$/i.test(clause));
    if (vague && main.length && !/\d|\uE000|\bsize\b/.test(clause) && this.resolve(vague[1], { pool: this.model.slots.filter(isPrice), loose: true }).slots.length) return amounts(vague[1], !/^(?:bump|put|increase|raise)/i.test(clause));
    const amount = '([$€£¥₹]?)\\s*(\\d+(?:[.,]\\d+)?)\\s*(%|percent|dollars?|euros?|pounds?|yen|rupees?|[$€£¥₹])?', s = clause.replace(/[.!]+$/, '');
    if (/\bsize\b/i.test(s) || /\uE000/.test(s)) return null;
    const forms = [
      [`^(increase|raise|bump up|bump|put up|decrease|reduce|lower|bring down|cut|drop|discount|mark down|slash)\\s+(.+?)\\s+by\\s+${amount}$`, (m) => [m[2], m[4], m[5], !/^(inc|rai|bump|put)/i.test(m[1])]],
      [`^(?:give )(.+?)\\s+${amount}\\s+off$`, (m) => [m[1], m[3], m[4], true]],
      [`^(?:take |knock |give )?${amount}\\s+(?:off|discount on|discount for)\\s+(?:of |on |for )?(.+)$`, (m) => [m[4], m[2], m[3], true]],
      [`^(?:make |set )?(.+?)\\s+${amount}\\s+(cheaper|lower|less|higher|more expensive|dearer|more)$`, (m) => [m[1], m[3], m[4], /cheap|low|less/i.test(m[5])]],
      [`^add\\s+${amount}\\s+to\\s+(.+)$`, (m) => [m[4], m[2], m[3], false]],
    ];
    const prices = this.model.slots.filter(isPrice);
    for (const [form, read] of prices.length ? forms : []) {
      const m = new RegExp(form, 'i').exec(s);
      if (!m) continue;
      const [ref, num, unit, down] = read(m), all = /^(?:everything|all|(?:all|all the|every|the) products?)$/i.test(ref.trim());
      let r = all ? { slots: prices.filter(isMain) } : this.resolve(ref, { pool: prices });
      if (r.scopeOnly) r = { slots: r.slots.filter(isMain) };
      if (r.message) return this.ask(this.which(r, clause, r.phrase), r.phrase && (() => [['all prices', this.text(clause).replace(r.phrase, 'all prices')], ...this.options(r, clause)()]));
      const k = Number(num.replace(',', '.')), pct = /%|percent/i.test(unit ?? '');
      if (!r.slots.length) continue;
      const out = r.slots.filter((x) => parseMoney(String(this.work[x.id]))).map((slot) => { const cur = String(this.work[slot.id]), { n } = parseMoney(cur); return { slot, value: writeMoney(cur, pct ? n * (1 + (down ? -k : k) / 100) : n + (down ? -k : k)) }; });
      if (!out.length || (down && pct && k > 100)) return this.fail('unsupported', 'I cannot work out that price');
      return this.apply(out, { broad: out.length > 1, mode: 'rel', dir: down ? -1 : 1, say: (c) => `${this.each(c)} ${c.length > 1 ? (down ? 'lower' : 'higher') : c[0].value}` });
    }
    return null;
  }

  // "product 2" plus a value: a price, a picture or a name, whichever the value looks like.
  assignScope(r, valueRaw, verb, sep, clause) {
    const value = this.text(valueRaw), quoted = this.isQuoted(valueRaw), of = (re) => r.slots.filter((s) => re.test(s.field) && s.type === 'text');
    if (!quoted && /cost/i.test(sep)) valueRaw = valueRaw.replace(/\s+(?:now|each|today)[.!]*$/, '');
    const money = MONEY.exec(this.text(valueRaw).replace(/[.!]$/, '')), prices = of(/^price$/i), image = r.slots.filter((s) => s.type === 'image' && !/logo/i.test(s.id)), titles = of(/^(title|line1|tagline|name)$/i);
    if (!quoted && money && prices.length && (money[1] || money[3] || /cost/i.test(sep))) return this.assign(prices, valueRaw.replace(/[.!]$/, ''), clause);
    if (!quoted && image.length && this.findImage(value)) return this.assign(image, valueRaw, clause);
    if (titles.length === 1 && value && !openEnded(value) && (quoted || /^(call|name|rename)$/i.test(verb) || /^\p{Lu}/u.test(value))) { this.free = !quoted; const two = lineTwo(this.model, titles[0]); return this.assign(two ? [titles[0], two] : titles, valueRaw, clause); }
    const open = r.slots.filter((s) => !s.locked && (s.type === 'text' || s.type === 'image')), wording = value && (quoted || (verb && !/\b(?:pictures?|images?|photos?|colou?rs?)\b/i.test(value))) && !openEnded(value) && !SIZEISH.test(value) && !parseColor(value) ? open.filter((s) => s.type === 'text' && !isPrice(s)) : [];
    return this.ask(`which part of ${this.scopeName(r.scope)} do you mean, for example ${q(this.example(titles.find((s) => !s.locked)), 90)}`, () => (wording.length ? wording.map((s) => [this.name(s), `change ${this.the(s)} to ${quoted ? `"${value}"` : value}`]) : open.map((s) => [this.example(s), this.example(s)])));
  }

  target(refRaw, valueRaw) {
    const v = this.text(valueRaw);
    if (!this.isQuoted(valueRaw) && parseColor(v) && !(/^\p{Lu}/u.test(v) && this.resolve(refRaw).slots[0]?.type === 'text')) { const c = this.resolve(refRaw, { types: ['color'] }); if (c.slots.length && !c.scopeOnly) return c; }
    const r = this.resolve(refRaw), m = (r.why === 'many' || r.focused) && /^(.*\S)\s+(?:in|on|for|of)\s+(.+?)[.!]*$/i.exec(valueRaw), scope = m && this.resolve(m[2]);
    if (scope?.scopeOnly && scope.scope.ns.length) { const both = this.resolve(`${refRaw} ${m[2]}`); if (both.slots.length) return { ...both, value: m[1] }; }
    return r;
  }

  set(clause) {
    const verb = new RegExp(`^(${VERB})\\b\\s*`, 'i').exec(clause), body = verb ? clause.slice(verb[0].length) : clause, v = verb?.[1].toLowerCase() ?? '';
    if (/^(remove|delete|drop|hide|clear|erase|reset|restore|revert|keep|leave|find|mute|unlock|translate|move|hold|enable|disable)$/.test(v)) return null;
    const cuts = [...body.matchAll(SEPARATOR)].map((m) => ({ ref: body.slice(0, m.index).trim(), sep: m[0].trim(), value: body.slice(m.index + m[0].length) })).filter((c) => c.ref && c.ref.length < 90);
    let doubt = null;
    if (/^(put|write|insert|show|add|use|pick|choose|give|play|take)$/.test(v)) {
      for (const m of body.matchAll(/\s+(?:as|in|into|on|onto|for|to|at|behind)\s+/gi)) {
        const value = body.slice(0, m.index), ref = body.slice(m.index + m[0].length).replace(/[.!]+$/, '');
        let r = !this.isQuoted(value) && parseColor(this.text(value)) ? this.resolve(ref, { types: ['color'] }) : { slots: [] };
        if (!r.slots.length) r = this.resolve(ref);
        if (r.message) doubt ??= [this.which(r, clause, r.phrase), this.options(r, clause)];
        if (!r.slots.length) continue;
        if (r.scopeOnly) return this.assignScope(r, value, v, '', clause);
        const text = r.slots[0].type === 'text', quoted = this.isQuoted(value);
        if (text && v === 'add') return quoted ? this.append(r.slots, this.text(value)) : null;
        if (text && !quoted && !/^(put|write|insert|use)$/.test(v)) continue;
        return this.assign(r.slots, value, clause);
      }
    } else {
      for (const c of cuts) {
        const r = this.target(c.ref, c.value), value = r.value ?? c.value;
        if (r.message) doubt ??= [this.which(r, clause, c.ref), this.options(r, clause)];
        if (!r.slots.length) continue;
        if (r.scopeOnly) {
          // "Change laptop to notebook" is about the word when that picture is already there.
          const word = this.text(c.ref).replace(/^the\s+/i, ''), shown = !this.isQuoted(value) && this.pictured(c.ref) && this.findImage(this.text(value));
          const other = !this.isQuoted(value) && this.pictured(c.ref) && /^\p{Ll}/u.test(value) && !this.findImage(this.text(value)) && !parseColor(this.text(value)) && !SIZEISH.test(value) && !this.facets(value);
          if (other && /^(?:change|switch|rename|swap|turn)$/.test(v) && /^(?:to|into)$/i.test(c.sep) && value.split(/\s+/).length < 4 && this.findText(word).length) return this.swapWords(word, value);
          return shown && this.findText(word).length && r.slots.some((x) => this.work[x.id] === shown.value) ? this.swapWords(word, value) : this.assignScope(r, value, v, c.sep, clause);
        }
        const text = r.slots[0].type === 'text', quoted = this.isQuoted(value);
        if (r.slots[0].type === 'image' && !quoted && SIZEISH.test(value.replace(/[.!]+$/, ''))) return this.size(`${c.ref} ${value}`);
        if (text && !quoted && !v && /^(?:is|are|is now|are now|be|should be|must be|needs to be|will be|to be)$/i.test(c.sep) && /^\p{Ll}/u.test(value)) return SIZEISH.test(value.trim()) ? this.size(`${c.ref} ${value}`) : null;
        if (text && !quoted && !/^\p{Lu}/u.test(value.trim()) && SIZEISH.test(value.trim()) && r.slots.every((s) => s.scale)) return this.size(`${c.ref} ${value}`);
        this.free = text && !quoted;
        return this.assign(r.slots, value, clause);
      }
      for (const c of /^(?:change|switch|rename|update|edit|turn|modify|swap)$/.test(v) || (!v && this.last) ? cuts : []) {
        if (!/^(?:to|into|=|->|=>|→)$/i.test(c.sep)) continue;
        const quoted = this.isQuoted(c.ref), needle = quoted ? this.text(c.ref) : this.text(c.ref).replace(/^(?:all|every|each)\s+/i, '').replace(/^the (?:words?|text|phrase)\s+/i, '');
        const pair = this.findHeadline(needle);
        if (pair) return this.rewrite(pair, c.value, clause);
        const hit = [needle, ...(quoted ? [] : [needle.replace(/^the\s+/i, '')])].find((n) => this.findText(n).length);
        if (hit && (v || this.model.slots.some((s) => s.type === 'text' && plain(this.work[s.id]) === plain(hit)))) return this.swapWords(hit, c.value);
        if (quoted) return this.replaceText(needle, this.text(c.value), undefined, undefined, this.isQuoted(c.value));
        if (v && this.pictureSwap(c.ref, c.value)) return true;
      }
    }
    // "Revenue should say 500 million": the word is on screen but is not a field.
    const said = !v && cuts.find((x) => /^(?:should (?:be|say|read)|is|are|says?|reads?|must (?:be|say))$/i.test(x.sep)), topic = said && this.text(said.ref).replace(/^(?:the|our|my)\s+/i, ''), seen = topic && topic.split(/\s+/).length < 4 && !doubt ? this.findText(topic).map((x) => x.slot) : [];
    if (seen.length && /\d/.test(said.value)) {
      const amount = /([$€£¥₹]?)\d[\d.,]*\d?(?:\s*(?:million|billion|percent|%))?/gi, unit = /million|billion|percent|%/i.exec(said.value)?.[0], old = seen.flatMap((x) => String(this.work[x.id]).match(amount) ?? []).find((x) => unit && x.toLowerCase().includes(unit.toLowerCase()));
      return this.ask(`${q(topic)} appears in ${this.names(seen)}, so say what to replace, for example ${q(old ? `change ${old} to ${/^[$€£¥₹]/.exec(old)?.[0] ?? ''}${said.value.replace(/[.!]+$/, '')}` : this.example(seen[0]), 60)}`, () => { const all = seen.flatMap((x) => String(this.work[x.id]).match(amount) ?? []).filter((x) => (unit ? x.toLowerCase().includes(unit.toLowerCase()) : /[^\d.,]/.test(x))); return (all.length ? all.map((x) => `change ${x} to ${/^[$€£¥₹]/.exec(x)?.[0] ?? ''}${said.value.replace(/[.!]+$/, '')}${unit || /[^\d.,\s]/.test(said.value) ? '' : /\s*(?:million|billion|percent|%)$/i.exec(x)?.[0] ?? ''}`) : seen.map((x) => this.example(x))).map((x) => [x, x]); }, false);
    }
    if (doubt) return this.fail(/^which/.test(doubt[0]) ? 'ask' : 'unsupported', doubt[0], true, doubt[1]);
    if (/(?:\bto|[=:])$/i.test(body.trim()) || /^(change|set|update|edit)$/.test(v)) {
      const r = this.resolve(body.replace(/(?:\s+to|\s*[=:])\s*$/i, ''), { loose: true });
      if (r.slots.length && !r.scopeOnly) return r.slots.every((s) => s.locked) ? this.lockedReply(r.slots[0]) : this.ask(`what should ${this.the(r.slots[0])} be, for example ${q(this.example(r.slots[0]), 90)}`, () => this.ideas(r.slots[0]));
    }
    return null;
  }
  // "The purple panel" -> the one panel that is purple now, when another colour is asked for as well.
  described(c) {
    const cut = c.search(SEPARATOR_TEST);
    for (const m of /\uE000/.test(c) ? [] : c.matchAll(/\bthe\s+((?:(?:light|dark|bright|pale)\s+)?\p{L}+)\s+(\p{L}+(?:\s+\p{L}+)?)(?=\s)/giu)) {
      const seen = parseColor(m[1]), rest = c.slice(m.index + m[0].length);
      if (!seen || (cut >= 0 && m.index > cut) || !(windows(Math.min(12, rest.split(/\s+/).length)).some(([a, b]) => parseColor(rest.trim().split(/\s+/).slice(a, b).join(' '))) || /\b(?:darker|lighter|softer|brighter)\b/i.test(rest))) continue;
      const [hue, s, l] = toHsl(seen.hex), h = /purple/.test(seen.name) ? 285 : hue, near = this.resolve(m[2], { types: ['color'], every: true }).slots.filter((x) => { const [a, b, d] = toHsl(parseColor(String(this.work[x.id]))?.hex ?? '#808080'); return s < .15 || b < .15 ? s < .15 && b < .15 && Math.abs(l - d) < .2 : Math.min(Math.abs(a - h), 360 - Math.abs(a - h)) < 35; });
      if (near.length === 1) return `${c.slice(0, m.index)}${this.the(near[0])}${rest}`;
    }
    return c;
  }
  // "Change the year to 2027": in one field, or wherever the only year on screen appears.
  year(to, place) {
    const slots = place ? this.resolve(place, { types: ['text'], loose: true }).slots : this.model.slots.filter((x) => x.type === 'text' && !x.locked), re = /\b(?:19|20)\d\d\b/g, on = slots.filter((x) => String(this.work[x.id]).search(re) >= 0), years = [...new Set(on.flatMap((x) => String(this.work[x.id]).match(re)))];
    if (!on.length) return this.fail('missing', `I could not find a year in ${place && slots.length ? this.names(slots) : 'the text'}`);
    const other = years.filter((y) => y !== to), heads = on.filter((x) => /title|headline|line\d/i.test(x.id) && other.some((y) => String(this.work[x.id]).includes(y)));
    if (years.length > 1 && other.length === 1) return this.replaceText(other[0], to, on);
    if (years.length > 1 && heads.length === 1) return this.replaceText(other.find((y) => String(this.work[heads[0].id]).includes(y)), to, heads);
    if (years.length > 1) return this.ask(`which year do you mean, for example ${q(`change ${other[0]} to ${to}`)}`, () => other.map((y) => [`${y} to ${to}`, `change ${y} to ${to}`]));
    return this.replaceText(years[0], to, on);
  }
  // Asks which field was meant by repeating the request with the first one filled in.
  which(r, clause, ref) { return r.first && this.text(clause).length < 70 && new RegExp(`^${VERB}\\b`, 'i').test(clause) ? r.message.replace(/“[^”]*”$/, () => q(this.text(clause).replace(ref, () => this.the(r.first)), 90)) : r.message; }
  append(slots, extra) {
    if (slots.every((s) => s.locked)) return this.lockedReply(slots[0]);
    return this.apply(slots.map((slot) => { const cur = String(this.work[slot.id] ?? ''); return { slot, value: cur && !/^[\s!?.,:;]/.test(extra) ? `${cur} ${extra}` : cur + extra }; }), { broad: slots.length > 1, say: (c) => `${this.each(c)} ${q(c[0].value)}` });
  }

  // "swap product 1 and product 2", "swap the name bar and the role bar".
  exchange(clause) {
    const pair = /^(?:swap|switch|exchange|flip|reverse|invert)\s+(?:around\s+)?(?:the\s+)?(?:(?:two|both)\s+)?(?:colou?rs\s+(?:of|on|in)\s+)?(.+?)(?:\s+colou?rs)?(?:\s+(?:around|over|round))?[.!]*$/i.exec(clause), two = pair ? this.resolve(pair[1].replace(/\b(?:two|both)\s+/i, ''), { types: ['color'] }).slots : [];
    if (this.twoTone(two)) return this.apply(two.map((slot, i) => ({ slot, value: this.work[two[1 - i].id] })), { say: () => `${this.name(two[0])} and ${this.name(two[1])} have now swapped` });
    const m = /^(?:swap|switch|exchange|flip)\s+(?:around\s+)?(.+?)\s+(?:and|with)\s+(.+?)(?:\s+(?:around|over|round))?[.!]*$/i.exec(clause);
    if (!m || /\uE000/.test(clause)) return null;
    let a = this.resolve(m[1].replace(/\b(picture|image|photo)s\b/i, '$1')), b = this.resolve(m[2]);
    if (!a.slots.length && b.slots.length && !b.scopeOnly) a = this.resolve(`${m[1]} ${m[2].split(/\s+/).at(-1)}`);
    if (b.scopeOnly && a.slots.length === 1 && !a.scopeOnly) b = { slots: b.slots.filter((s) => s.field === a.slots[0].field) };
    if (!a.slots.length || !b.slots.length || !!a.scopeOnly !== !!b.scopeOnly) return null;
    const all = (r) => (r.scopeOnly ? this.model.slots.filter((s) => s.kind === r.scope.kind && r.slots.some((x) => x.n === s.n)) : r.slots), from = all(a), to = all(b);
    const pairs = a.scopeOnly ? from.map((s) => [s, to.find((x) => x.field === s.field && x.scaled === s.scaled)]).filter(([, t]) => t) : from.length === 1 && to.length === 1 && from[0].type === to[0].type ? [[from[0], to[0]]] : [];
    if (!pairs.length || pairs.some(([x, y]) => x === y)) return null;
    const label = a.scopeOnly ? `${this.scopeName(a.scope)} and ${this.scopeName(b.scope)}` : `${this.name(from[0])} and ${this.name(to[0])}`;
    return this.apply(pairs.flatMap(([x, y]) => [{ slot: x, value: this.work[y.id] }, { slot: y, value: this.work[x.id] }]), { broad: a.scopeOnly, say: () => `${label} have now swapped` });
  }

  replaceClause(clause) {
    const m = /^(replace|swap out|swap|switch out|substitute)\s+(.+)$/i.exec(clause);
    if (!m) return null;
    const wide = EVERYWHERE.test(m[2]), body = m[2].replace(EVERYWHERE, ''), cut = (/^swap$/i.test(m[1]) ? /\s+(?:with|for|to)\s+/i : /\s+(?:with|by)\s+/i).exec(body);
    if (!cut) return null;
    const from = body.slice(0, cut.index).trim(), to = body.slice(cut.index + cut[0].length).trim(), quoted = this.isQuoted(from), lead = /^(?:all |every |each |any )?(?:the )?(?:words?|text|phrase|(?:instances?|occurrences?|mentions?) of)\s+(?=\S)/i;
    const needle = quoted ? this.text(from) : this.text(from).replace(lead, '').replace(/^(?:all|every|each|any)\s+/i, '');
    const brandOf = (t) => this.library.brands.find((b) => plain(b.name) === plain(t).replace(/[.!]+$/, '')), next = brandOf(this.text(to)), was = brandOf(needle);
    if (next && (was || /^(?:(?:our|the|my) )?(?:brand|company)(?: name)?$/i.test(needle))) {
      const shown = this.brand ?? this.currentBrand() ?? this.library.brands.find((b) => String(this.start.logo ?? '').includes(`/${b.id}`))?.id, words = was ? this.findText(was.name).length : 0;
      if (was && was.id !== shown && !words) return this.fail('unsupported', `${was.name} is not the brand on screen, so say ${q(`use ${next.name}`)}`);
      if (!was || was.id === shown || !this.model.slots.some((x) => x.id === 'logo')) {
        const ok = this.setBrand(next), rest = was ? this.findText(was.name) : [];
        if (rest.length) this.quietly(rest.map(({ slot, re }) => ({ slot, value: String(this.work[slot.id]).replace(re, (m) => (m === m.toUpperCase() ? next.name.toUpperCase() : next.name)) })));
        return ok;
      }
    }
    const pair = this.findHeadline(needle);
    if (pair) return this.rewrite(pair, to, clause);
    if (!quoted && !wide) {
      const r = this.target(from, to);
      if (r.slots.length && !r.scopeOnly) { this.free = r.slots[0].type === 'text' && !this.isQuoted(to); return this.assign(r.slots, r.value ?? to, clause); }
      if (r.scopeOnly && this.findImage(this.text(to))) return this.assignScope(r, to, 'replace', '', clause);
      if (r.message && !this.findText(needle).length) return this.ask(r.message, this.options(r, clause));
    }
    const spot = /^(.*\S)\s+(?:in|on|from|for)\s+(.+?)[.!]*$/i.exec(to), r = spot && this.resolve(spot[2], { types: ['text'], loose: true });
    if (r?.slots.length) return this.swapWords(needle, spot[1], r.slots, r.scopeOnly ? this.scopeName(r.scope) : this.names(r.slots));
    if (r?.why === 'scope') return this.fail('unsupported', r.message);
    const inside = !quoted && !this.findText(needle).length && /^(.*\S)\s+(?:in|on|from)\s+(.+)$/i.exec(needle), r2 = inside && this.resolve(inside[2], { types: ['text'], loose: true });
    if (r2 && r2.slots.length) return this.swapWords(inside[1], to, r2.slots, this.names(r2.slots));
    const hit = [needle, ...(quoted ? [] : [needle.replace(/^the\s+/i, '')])].find((n) => this.findText(n).length);
    const pictures = !quoted && !wide && !lead.test(from) && this.findImage(this.text(to)) && this.findImage(needle);
    if (pictures && !hit && this.pictureSwap(needle, to)) return true;
    if (pictures && hit) return this.ask(`which do you mean, the word ${q(hit)} or the picture`, () => [[`the word “${hit}”`, `replace the word ${hit} with ${this.text(to)}`], ...this.model.slots.filter((x) => x.type === 'image' && this.work[x.id] === pictures.value).map((x) => [this.name(x), `use ${this.text(to)} for ${this.the(x)}`])]);
    return this.swapWords(hit ?? needle, to);
  }

  remove(clause) {
    const s = clause.replace(/[.!]+$/, '').replace(/^take\s+(?!off\b|out\b|away\b)([^\uE000\d]+?)\s+(?:off|out|away)$/i, 'remove $1').replace(/^(?:turn|switch)\s+(?!off\b)(.+?)\s+off$|^(?:turn|switch)\s+off\s+(.+)$/i, 'remove $1$2');
    if (/^(?:mute|silence)(?:\s+(?:it|this|everything|all|(?:the )?(?:video|music|sound|audio|soundtrack)))?$|^(?:the )?(?:music|sound|audio|soundtrack) off$/i.test(s)) {
      const audio = this.model.slots.filter((x) => x.type === 'audio');
      return audio.length ? this.erase(audio) : this.fail('unsupported', 'this template has no soundtrack');
    }
    if (/^(?:(?:make|set|use|have|change)\s+)?(?:a |the )?(?:(?:background|backdrop)(?: to)?(?: be)? transparent|transparent (?:background|backdrop))$/i.test(s)) {
      const r = this.resolve('background', { types: ['image'] });
      return r.slots.length ? this.erase(r.slots) : this.fail('unsupported', 'the background of this template cannot be transparent');
    }
    const m = /^(remove|delete|drop|hide|clear|get rid of|take out|take away|take off|lose|erase|empty|blank out|strip|no more|no|without)\s+(.+)$/i.exec(s);
    if (!m) return null;
    const body = m[2].trim().replace(/^(?!\uE000)(.+?)\s+(?:everywhere|throughout)$/i, 'every $1'), word = (t) => (this.isQuoted(t) ? this.text(t) : t.replace(/^(?:all |every )?(?:the )?(?:words?|text|phrase)\s+/i, ''));
    if (!this.isQuoted(body)) {
      const field = this.focus && /^(?:the )?text$/i.test(body) && this.resolve(body, { types: ['text'] }).slots[0];
      if (field && plain(field.label) === 'text' && this.inFocus(field)) return this.erase([field]);
      if (/^(?:all )?(?:of )?(?:the )?(?:texts?|words|writing)$/i.test(body)) { const free = this.focusFirst(this.model.slots.filter((x) => x.type === 'text' && !x.required && !x.locked && this.work[x.id])); return this.ask(`which text do you mean, for example ${q(`remove ${free[0] ? this.the(free[0]) : 'the title'}`, 60)}`, () => free.map((x) => [this.name(x), `remove ${this.the(x)}`])); }
      const r = this.resolve(body);
      if (r.scopeOnly) return this.fail('unsupported', `a whole ${r.scope.kind} cannot be taken out, only its text`);
      if (r.slots.length) return this.erase(r.slots);
      if (r.message) return this.ask(this.which(r, clause, body), r.options && (() => this.focusFirst(r.options).map((x) => [this.name(x), `remove ${this.the(x)}`])));
    }
    if (!this.nested && !this.isQuoted(body) && /,|\sand\s/i.test(body) && !this.findText(word(body)).length) { const many = this.several(clause); if (many) return many; }
    const spot = /^(.*\S)\s+(?:from|in)\s+(.+)$/i.exec(body), r = spot && this.resolve(spot[2], { types: ['text'], loose: true });
    if (r?.slots.length) return this.replaceText(word(spot[1]), '', r.slots, r.scopeOnly ? this.scopeName(r.scope) : this.names(r.slots));
    return /^(?:no|without)$/i.test(m[1]) && !this.findText(word(body)).length ? null : this.replaceText(word(body), '');
  }

  // Colour or library picks where the verb and word order are loose: "red background", "calm music", "watch in scene 2".
  loose(clause) {
    if (/\uE000/.test(clause)) return null;
    const s = clause.replace(/[.!]+$/, ''), rest = s.replace(new RegExp(`^(?:${VERB}|paint|colou?r|have|with|dim|soften|get)\\b\\s*`, 'i'), ''), shade = new RegExp(`\\b(lighten|darken|brighten|dim|soften|${SHADES})\\b`, 'i').exec(s);
    if (shade) {
      const r = this.resolve(rest.replace(new RegExp(`\\b(?:${SHADES}|${AMOUNT}|up|down|more|should be|be|is)\\b`, 'gi'), ' ').replace(/\s+/g, ' ').trim() || 'it', { types: ['color'], every: true });
      return r.slots.length && !r.scopeOnly ? this.shade(r.slots, shade[1], s) : r.message ? this.ask(r.message, this.options(r, clause)) : null;
    }
    const parts = rest.replace(/\b(?:(?:the|a|an)\s+)?(?:picture|photo|image|shot|pic)s?\s+of\s+/i, '').split(/\s+/), without = (a, b) => [...parts.slice(0, a), ...parts.slice(b)];
    for (const [a, b] of windows(parts.length)) {
      const c = parseColor(parts.slice(a, b).join(' '));
      if (!c) continue;
      const also = without(a, b), extra = windows(also.length).map(([x, y]) => parseColor(also.slice(x, y).join(' '))).find(Boolean);
      if (extra) return this.ask(`which one should be ${extra.name}, for example ${q(this.colorExample(extra.name), 60)}`, this.painted(extra.name));
      const ref = without(a, b).join(' ').replace(/\b(?:should be|to be|is|in|with|be|have|make)\s*$/i, '').replace(/^for\s+/i, '').trim();
      if (!ref || (PRONOUN.test(ref) && !this.last) || /^(?:everything|all|it all|(?:all |the |all the )?colou?rs?)$/i.test(ref)) return this.ask(`what should be ${c.name}, for example ${q(this.colorExample(c.name), 60)}`, this.painted(c.name));
      const r = this.resolve(ref, { types: ['color'], every: true });
      if (r.slots.length && !r.scopeOnly) return this.paint(r.slots, c.hex, c.name);
      if (r.message) return this.ask(r.message, this.options(r, clause));
      const other = this.resolve(ref, { loose: true });
      return other.slots.length && !other.scopeOnly ? this.fail('unsupported', `${other.slots.length > 1 ? 'that text' : this.name(other.slots[0])} has no colour of its own, try ${q(this.colorExample(c.name), 60)}`) : null;
    }
    const audio = this.model.slots.filter((x) => x.type === 'audio');
    if (audio.length && /\b(?:music|soundtrack|song|track|audio|tune|sound)\b/i.test(s)) {
      const hit = this.findAudio(rest.replace(/\b(?:to|for|the|as|with|background|play|please|video|in|make|be|should)\b/gi, ' '));
      if (hit) return this.setAll(audio, LIBRARY_BASE + hit.src, hit.label);
      if (/^(?:add|use|pick|choose|play|change|switch)\b/i.test(s) && this.library.audio.length) return this.ask(`which music would you like, ${list(this.library.audio.map((a) => a.label), 'or')}`, () => this.library.audio.map((a) => [a.label, `use the ${a.label} soundtrack`]));
    }
    if (audio.length && /^(?:use|play|pick|choose|try)\s/i.test(s) && !this.findImage(rest)) { const hit = this.findAudio(rest); if (hit) return this.setAll(audio, LIBRARY_BASE + hit.src, hit.label); }
    const mark = this.model.slots.find((x) => x.id === 'logo' && x.type === 'image');
    if (mark && /\blogo\b/i.test(s) && this.findImage(rest, mark)) return this.assign([mark], rest, clause);
    const images = this.model.slots.filter((x) => x.type === 'image' && !/logo/i.test(x.id)), filler = /^(?:the|a|an|image|photo|picture|pic|shot|of|to|as|please|with|have)$/i;
    for (const [a, b] of images.length ? windows(parts.length) : []) {
      if (filler.test(parts[a]) || filler.test(parts[b - 1])) continue;
      const hit = this.findImage(parts.slice(a, b).join(' '));
      if (!hit) continue;
      const ref = without(a, b).filter((w) => !filler.test(w)).join(' ').replace(/^(?:in|on|for|at)\s*/i, '').trim();
      if (/(?:^|\s)and\s(?!.*\d)/i.test(ref)) return null;
      const own = images.filter((x) => this.inFocus(x)), r = ref ? this.resolve(ref, { pool: images }) : { slots: own.length === 1 && !this.scope ? own : images };
      if (r.slots.length === 1 || (r.slots.length && ref)) return this.assign(r.slots, parts.slice(a, b).join(' '), clause);
      return r.message || !ref ? this.ask(`where should the ${hit.label} picture go, for example ${q(`use the ${hit.label} for ${this.the(images[0])}`, 70)}`, () => this.focusFirst(r.options ?? images).map((x) => [this.name(x), `use the ${hit.label} for ${this.the(x)}`])) : null;
    }
    return null;
  }

  // "make product 1 title Aria", "call product 2 Echo", "price $99".
  side(clause) {
    const verb = /^(make|call|name|rename|set|change|have)\s+/i.exec(clause), parts = (verb ? clause.slice(verb[0].length) : clause).split(/\s+/), v = verb?.[1].toLowerCase() ?? '';
    let doubt = null;
    for (let i = Math.min(parts.length - 1, 8); i > 0; i--) {
      if (/^(?:of|for|in|on|from|and)$/i.test(parts[i - 1])) continue;
      const value = parts.slice(i).join(' '), r = this.resolve(parts.slice(0, i).join(' ')), quoted = this.isQuoted(value), money = MONEY.exec(value.replace(/[.!]$/, ''));
      if (v && r.first?.type === 'text' && (quoted || /^\p{Lu}/u.test(value))) doubt = [this.which(r, clause, parts.slice(0, i).join(' ')), this.options(r, clause)];
      if (!r.slots.length) continue;
      if (r.scopeOnly) return quoted || money?.[1] || money?.[3] || /^(call|name|rename)$/.test(v) ? this.assignScope(r, value, v, '', clause) : null;
      if (r.slots[0].type === 'color' || r.slots[0].type === 'number') return null;
      if (/^(?:of|and)\b|\s(?:bigger|larger|smaller)[.!]*$/i.test(value) && !quoted && r.slots[0].type !== 'text') return null;
      if (r.slots[0].type !== 'text') return v || this.placed || this.findImage(value) || this.findAudio(value) ? this.assign(r.slots, value, clause) : null;
      if (!quoted && money && r.slots.every(isPrice)) return this.assign(r.slots, value.replace(/[.!]$/, ''), clause);
      if (!quoted && !((v || this.placed) && /^\p{Lu}/u.test(value))) return null;
      this.free = !quoted;
      return this.assign(r.slots, value, clause);
    }
    return doubt ? this.ask(...doubt) : null;
  }

  letterCase(clause) {
    const a = /^(?:make |put |set |turn |change |convert |write |have |show )?(.+?)\s+(?:in |to |into |all )*(all caps|all capitals|uppercase|upper case|(?:capital|block|upper case) letters|capitals|caps|lowercase|lower case|title case)[.!]*$/i.exec(clause), b = /^(uppercase|capitali[sz]e|lowercase)\s+(.+?)[.!]*$/i.exec(clause);
    if (!a && !b) return null;
    const [ref, how] = b ? [b[2], b[1].toLowerCase()] : [a[1].replace(/\s+(?:(?:should|must|needs? to|has to) be|is|are|to be)(?: (?:in|all))*$/i, ''), a[2].toLowerCase()], r = this.resolve(ref, { types: ['text'], every: true });
    if (!r.slots.length || r.scopeOnly) return r.message ? this.ask(r.message, this.options(r, clause)) : null;
    const asked = /\b(title|headline|heading|header|text)s?$/i.exec(ref)?.[1].toLowerCase();
    const f = /^title|^capitali/.test(how) ? (s) => s.toLowerCase().replace(/(^|\s)\p{L}/gu, (x) => x.toUpperCase()) : /lower/.test(how) ? (s) => s.toLowerCase() : (s) => s.toUpperCase();
    return this.apply(r.slots.map((slot) => ({ slot, value: f(String(this.work[slot.id])) })), { broad: r.slots.length > 1, say: (c) => `${this.each(c, asked)} ${this.labels(c.map((x) => x.slot)).length > 1 ? (/^title|^capitali/.test(how) ? 'in title case' : /lower/.test(how) ? 'in lower case' : 'in capitals') : q(c[0].value)}` });
  }

  // One action for several fields: "make the title and subtitle of product 1 bigger".
  several(clause) {
    const verb = new RegExp(`^${VERB}\\b\\s*`, 'i').exec(clause)?.[0] ?? '', parts = clause.slice(verb.length).split(/\s*,\s*(?:and\s+)?|\s+and\s+/i);
    if (!verb || parts.length < 2 || parts.length > 6 || this.nested) return null;
    const last = parts.pop().split(/\s+/), named = (x) => { const r = this.resolve(x, { loose: true }); return r.slots.length > 0; };
    if (!parts.every(named)) return null;
    for (let i = last.length; i > 0; i--) {
      if (!named(last.slice(0, i).join(' '))) continue;
      const all = [...parts, last.slice(0, i).join(' ')], tail = last.slice(i).join(' '), jobs = all.map((x) => `${verb}${x} ${tail}`.trim());
      for (const order of [jobs, [...jobs].reverse()]) {
        const trial = this.fork();
        trial.nested = true;
        if (!order.every((j) => trial.handle(j) && !trial.problems.some((x) => x.type === 'conflict'))) continue;
        this.nested = true;
        order.forEach((j) => this.handle(j));
        this.nested = false;
        return true;
      }
    }
    return null;
  }

  // "Translate the first title to German" without switching the whole video.
  translateOne(clause) {
    const m = /^translate\s+(.+?)\s+(?:to|into|in)\s+([\p{L}\p{M}]+(?: [\p{L}\p{M}]+)?)[.!]*$/iu.exec(clause), locale = m && this.facets(m[2])?.locale[0], r = locale && this.resolve(m[1], { types: ['text'] });
    if (!r?.slots.length || r.scopeOnly) return null;
    if (r.slots.every((s) => s.locked)) return this.lockedReply(r.slots[0]);
    const brand = this.brand ?? this.currentBrand(), out = r.slots.map((slot) => ({ slot, value: this.draft(brand, locale, slot) }));
    if (!out.every((c) => this.isDraft(c.slot, this.work[c.slot.id]) && c.value !== this.draft(brand, 'en-US', c.slot))) return this.fail('unknown', `I have no ready ${LOCALE_NAMES[locale]} wording for ${this.the(r.slots[0])}, so type the words you want`);
    return this.apply(out, { broad: out.length > 1, say: (c) => `${this.each(c)} in ${LOCALE_NAMES[locale]}` });
  }
  // Things the product does not do, said plainly.
  cannot(s) {
    const music = this.model.slots.some((x) => x.type === 'audio') && this.library.audio.length > 0, has = (re) => re.test(s) && !this.findText(re.exec(s)[0]).length;
    if (has(/\b(?:voices?|voice ?overs?|narrat\w*|(?:british|american|foreign|different|\w+ish) accent|speech|dubb(?:ed|ing)|dub|lip ?sync\w*)\b|\b(?:make|let|have)\b.*\b(?:speak|talk|say it)(?:ing)?\b/)) return `I cannot change or add a voice${music ? ', but you can change the music' : ''}`;
    if (has(/\b(?:closed captions?|captions?|subtitles? track)\b/)) return 'I cannot add captions, but you can change the text on screen';
    if (has(/\b(?:footage|trim|crop\w*|rotate|flip|mirror|zoom\w*|pan|retouch|slow ?motion|slow ?mo|rewind|splice|camera)\b/)) return 'I cannot edit footage, but you can choose another picture';
    if (has(/\b(?:effects?|fx|shadows?|glow\w*|sparkl\w*|glitter\w*|confetti|fireworks?|particles?|filters?|glitch\w*|explo[ds]\w*|neon|gradients?|3d|emojis?|stickers?|monochrome|gr[ea]yscale|sepia|blur\w*|snow\w*|flames?|smoke|opacity|see through|rainbow)\b/)) return 'I cannot add effects, but you can change words, colours and pictures';
    if (has(/^(?:generate|draw|create|photoshop|film|record)\b.*\b(?:image|picture|photo|video|clip|person|people)\b/)) return 'I cannot make new pictures, but you can choose one from the library or upload your own';
    if (has(/\b(?:fade|fades|bounc\w*|spin\w*|fly|flies|wiggle|shake|wobble|pulse)\b/)) return 'timing and movement are part of the design, but you can change words, colours and pictures';
    if (has(/\b(?:align\w*|cent(?:er|re|ered|red)|margins?|padding|spacing|layout|reorder|swap the order)\b/) || /^(?:move|shift|nudge|slide|push)\b/.test(s)) return this.model.slots.some((x) => /^[xy]$/.test(x.id) && !x.locked) ? 'I can only move the whole graphic, for example “move it up”' : 'positions are part of the design, but you can change words, colours and pictures';
    return null;
  }
  special(clause) {
    const s = plain(this.text(clause)).replace(/[.!?]+$/, ''), no = (m, certain) => this.fail('unsupported', m, certain);
    const never = this.cannot(s);
    if (never) return no(never);
    const lang = /\b(?:translate|language)\b.*?\b(?:to|into|in|is)\s+(\p{L}+)$/u.exec(s);
    if (lang) return no(`I cannot do ${q(cap(lang[1]))} yet, only ${list(Object.values(LOCALE_NAMES).filter((n) => n !== 'British English'), 'or')}`);
    const brand = /\b(?:re)?brand(?:ing)?\b.*?\b(?:to|as|for)\s+(.+)$/.exec(s) ?? /\b(?:company|business)(?: name)?\s+(?:to|as|is|should be|=)\s+(.+)$/.exec(s);
    if (brand && this.model.slots.some((x) => x.id === 'logo')) return no('the company name is part of the logo picture, so upload your own logo');
    if (brand && this.library.brands.length) return no(`I have no brand called ${q(cap(brand[1]))}, only ${list(this.library.brands.map((b) => b.name), 'or')}`);
    if (/\b\d{1,2}\s*[:x]\s*\d{1,2}\b|\b(?:4k|ultrawide|cinemascope)\b/.test(s)) return no(`that format is not available, only ${list((this.manifest.formats ?? Object.keys(FORMAT_NAMES)).map((f) => FORMAT_NAMES[f]), 'or')}`);
    if (/\b(?:instagram|insta|ig|facebook|linkedin|social media)\b/.test(s) && s.length < 50) return this.ask('would you like vertical for stories or square for posts', () => this.formats());
    if (/\bfonts?\b|\btypeface\b|\b(?:bold|italics?)$/.test(s)) return no(`the font is part of the design, but you can say ${q(this.sizeExample(), 60)}`);
    if (/\b(?:volume|louder|quieter)\b/.test(s)) return no('I cannot change the volume, but you can say “no music”');
    if (/\b(?:faster|slower|speed|duration|\d+ ?s|seconds?|animations?|animate|transitions?)\b/.test(s)) return no('timing and movement are part of the design, but you can change words, colours and pictures');
    if (/^(?:add|insert|duplicate|create)\b.*\b(?:scene|slide|product|item|section)\b/.test(s)) return no('this template has a fixed number of scenes');
    const gone = [['logo', /\blogos?\b/], ['price', /\bprices?\b/], ['subtitle', /\bsubtitles?\b/]].find(([w, re]) => re.test(s) && !this.resolve(w, { loose: true, every: true }).slots.length);
    if (gone) return no(`this template has no ${gone[0]}, but you can say ${q(this.hint(s.replace(gone[1], ' ')), 60)}`);
    if (/^(?:undo|redo)\b/.test(s)) return no('I can undo one step at a time, so say “undo”');
    if (/^(?:export|download|render|save|post|publish|upload|share|send|email)\b/.test(s)) return no('use the download button to save the video');
    if (!/\uE000/.test(clause) && /^(?:add|insert|include)\s+(?:a|an|some|another|more|our|my)\s/.test(s) && !this.resolve(s.replace(/^\w+\s+(?:a|an|some|another|more|our|my)\s+/, ''), { loose: true }).slots.length) return no(`I can only change what is already in this template, for example ${q(this.hint(s), 90)}`, false);
    return null;
  }

  // "Put Dr. Lena Fischer, Chief Medical Officer" where the template has one name and one role. Returns what is left to do.
  person(s) {
    const text = this.model.slots.filter((x) => x.type === 'text' && !x.kind), name = only(text.filter((x) => x.field === 'name')), role = only(text.filter((x) => x.field === 'role'));
    if (!name || !role) return null;
    const mark = '\uE000\\d+\uE001', word = "\\p{Lu}[\\p{L}\\p{M}.'’-]*", who = `(?:(?:Dr|Prof|Mr|Mrs|Ms|Mx|Sir|Dame|Rev)\\.?\\s+)?${word}(?:\\s+(?:${word}|de|da|van|von|der|den|la|le|bin|al|del|di|du))*`;
    const it = '(?:it|this|that|them|(?:the |our )?(?:name|speaker|person|guest|presenter|names?(?: and (?:role|title|job title))))', ask = `(?:(?:put|use|show|write|add|insert|introduce|enter|type|display|have|try)|(?:change|set|update|switch|make|rename)\\s+${it}(?:\\s+(?:to|into|as|say|read|be))?|replace\\s+${it}\\s+with|(?:it['’]s|it is|this is|(?:the |our )?(?:next |new )?(?:speaker|guest|presenter|person)(?:['’]s name)?\\s*(?:is|:))(?:\\s+now)?|(?:this (?:one )?is )?for)\\s+`;
    const body = s.replace(POLITE, '').replace(/[,\s]+(?:please|thanks|thank you)[.!]*$/i, ''), lead = new RegExp(`^${ask}`, 'iu').exec(body)?.[0] ?? '', rest = body.slice(lead.length);
    const both = new RegExp(`^(${mark}|${who})(?:\\s*(?:,|;|:|\\n|\\s[-–—|/])\\s*|\\s+(?:as|\\()\\s*|(?<=\uE001)\\s+and\\s+)(?:(?:who|she|he|they)\\s+(?:is|are)\\s+)?(?:(?:our|the|their|a|an)\\s+(?:new\\s+)?)?(.+)$`, 'su').exec(rest);
    const order = new RegExp(`^(?:${VERB})\\s+\\p{Ll}`, 'u');
    const free = (t) => this.isQuoted(t) || (!this.findImage(t) && !this.facets(t) && !this.resolve(t, { loose: true }).slots.length && !VERBS.includes(t.split(/\s/)[0].toLowerCase()) && !this.library.brands.some((b) => t.startsWith(b.name)));
    const put = (slot, raw) => this.apply([{ slot, value: this.text(raw) }], { say: (c) => `${this.each(c)} ${q(c[0].value)}` });
    if (!both) {
      const alone = lead && !/^(?:for|have|add|try)\s/i.test(lead) && new RegExp(`^${who}$`, 'u').exec(rest.replace(/[.!]$/, ''));
      return alone && /\s/.test(alone[0]) && alone[0].split(/\s+/).length < 5 && !/\b(?:colou?rs?|fonts?|texts?|music|videos?|logos?|styles?|bars?|designs?|pictures?|photos?|templates?|sizes?|languages?)\b/i.test(alone[0]) && free(alone[0]) ? (put(name, alone[0]), '') : null;
    }
    if (lead && /\s/.test(both[1]) && free(both[1]) && (order.test(both[2]) || this.facets(both[2]))) { put(name, both[1]); return both[2]; }
    if (!free(both[1]) || (!lead && (!/\s/.test(both[1]) || !/^\p{Lu}|^\uE000/u.test(both[2])))) return null;
    const parts = both[2].split(/(\s*[,;.]\s+(?:and |then |also )*|\s+(?:and then|and also|and|then|also)\s+|\s+(?=(?:in|for)\s+\S+(?:\s\S+)?[.!]?$)|\s*\n+\s*)/i);
    let job = parts[0], i = 1;
    while (i < parts.length && !order.test(parts[i + 1]) && !this.facets(parts[i + 1])) { job += parts[i] + parts[i + 1]; i += 2; }
    job = job.replace(/\)$/, '').replace(/([^.])[.!]$/, '$1').trim();
    if (!/\p{L}|\uE000/u.test(job) || this.text(job).length > 80 || (!this.isQuoted(job) && (/^(?:jr|sr|ph\.?d|md|mba|ii|iii|esq)\b\.?$/i.test(job) || order.test(job) || SIZEISH.test(job) || parseColor(job) || this.facets(job)))) return null;
    put(name, both[1]); put(role, job);
    return parts.slice(i + 1).join('').trim();
  }

  // Remembers "product 2" from "in product 2, …" for what follows.
  enter(r) { this.scope = { kind: r.scope.kind, ns: r.scope.ns.map((n) => (n === -1 ? this.model.kinds.get(r.scope.kind) : n)) }; }
  isPlace(phrase) { const r = this.resolve(phrase); return r.scopeOnly && r.scope.ns.length === 1 ? r : null; }

  // Puts other ways of saying things into the forms the steps below read.
  reword(c) {
    c = c.replace(/((?:[$€£¥₹]\s*)?\d[\d.,]*(?:\s*(?:dollars|euros|pounds|yen|rupees))?)\s+instead of\s+[$€£¥₹]?\s*\d[\d.,]*(?:\s*(?:dollars|euros|pounds|yen|rupees))?[.!]*$/i, '$1');
    c = c.replace(/^(?:what if|how about(?: if)?|what about|maybe|perhaps|imagine(?: if)?)\s+([^\uE000]+?)\s+(?:was|were|is|are|became|turned|went)\s+(.+?)[?.!]*$/i, 'make $1 $2').replace(/^(?:what if|how about|what about|maybe|perhaps)\s+([^\uE000]+?)\?*$/i, '$1');
    // "Give the speaker a new role: Chief Engineer".
    const gift = /^give\s+(?:(?:the|our|my)\s+)?([^\uE000]+?)\s+(?:a|an|the)\s+(?:(?:new|different|better)\s+)?([^\uE000:,]+?)(\s*[:=]\s*|,\s+|\s+(?:of|called|saying|reading)\s+|\s+)(\S.*)$/iu.exec(c);
    if (gift && (/[:=]|\w/.test(gift[3]) || this.isQuoted(gift[4]) || /^(?:\p{Lu}|[$€£¥₹]?\d)/u.test(gift[4]))) {
      const field = [`${gift[1]} ${gift[2]}`, gift[2]].find((x, i) => { const r = this.resolve(x); return r.slots.length === 1 && r.slots[0].type === 'text' && (!i || !r.slots[0].kind); });
      if (field) return `change the ${field} to ${gift[4]}`;
    }
    const isColor = (ref) => this.resolve(ref, { types: ['color'], every: true }).slots.length > 0;
    const flipped = { small: 'bigger', big: 'smaller', large: 'smaller', bright: 'darker', light: 'darker', dark: 'lighter' };
    c = c.replace(/^(.{2,60}?)\s+(?:is|are|looks?)\s+(?:(a bit|a little|much|way|far)\s+)?too\s+(small|big|large|bright|light|dark)[.!]*$/i, (all, what, how, word) => (/\s(?:to|into|as|say|read)\s|:/i.test(what) ? all : `make ${what} ${how ?? ''} ${flipped[word.toLowerCase()]}`))
      .replace(/^(?:can|could|should)\s+(.{3,60}?)\s+be\s+(.+?)\??$/i, 'make $1 $2').replace(/^(?:use|show|have|put|i want|i need)\s+([^\uE000]+?)\s+(?:instead|in place) of\s+([^\uE000]+?)[.!]*$/i, 'replace $2 with $1');
    const mixed = /^(?:(?:make|turn|give|set)\s+)?([^\uE000]+?)\s+(?:(?:to|into|in|be)\s+)?a\s+(?:gradient|blend|fade)\s+(?:from\s+|of\s+)?(.+?)\s+(?:to|and|into)\s+(.+?)[.!]*$/i.exec(c);
    if (mixed && isColor(mixed[1]) && parseColor(mixed[2]) && parseColor(mixed[3])) c = `${mixed[1]} = ${mixed[2]} and ${mixed[3]}`;
    const blend = /^(?:(?:use|put|make|add|have|apply)\s+)?(?:a\s+)?(?:gradient|blend|fade)\s+(?:from\s+|of\s+)?(.+?)\s+(?:to|and|into)\s+(.+?)\s+(?:on|for|across|in|over|as)\s+([^\uE000]+?)[.!]*$/i.exec(c);
    if (blend && isColor(blend[3]) && parseColor(blend[1]) && parseColor(blend[2])) c = `${blend[3]} = ${blend[1]} and ${blend[2]}`;
    c = this.described(c).replace(/^((?:put|use|show|have|add|set)\s+[^\uE000]+?)\s+behind(?:\s+(?:it|them|him|her|the (?:bars?|text|names?|titles?|graphic)))?[.!]*$/i, (all, what) => (this.findImage(what.replace(/^\S+\s+/, '')) ? `${what} as the background` : all));
    const where = /^(?:(?:put|use|show|place|want|i want)\s+)?([^\uE000]+?)\s+where\s+([^\uE000]+?)\s+(?:is|was|sits|used to be)(?: now)?[.!]*$/i.exec(c), shows = /^([^\uE000]+?)\s+(?:should|must|needs to|has to)\s+(?:show|have|display|feature|use|get)\s+([^\uE000]+?)[.!]*$/i.exec(c);
    if (where && this.findImage(where[1])) c = `use ${where[1]} for ${where[2]}`;
    else if (shows && this.findImage(shows[2])) c = `use ${shows[2]} for ${shows[1]}`;
    if (!SEPARATOR_TEST.test(c)) c = c.replace(/\bless (?:bright|light)\b/i, 'darker').replace(/\bless dark\b/i, 'lighter').replace(/\b(?:more (?:muted|subtle|subdued)|less (?:vivid|saturated|intense|strong))\b/i, 'softer');
    const cost = /^(?:should |to )?costs? (.+)$/i.exec(c);
    if (cost && this.scope) c = `price to ${cost[1]}`;
    c = c.replace(/^(?:drop|cut|lower|reduce|raise|increase|bump)\s+([^\uE000]+?)\s+to\s+(?=[$€£¥₹]?\d)/i, 'change $1 to ').replace(/^have\s+(?=\S+ .*\b(?:say|read)\b)/i, 'make ').replace(/^(?:do not|don['’]?t)\s+(?:show|display|play)\s+/i, 'remove ');
    return c;
  }
  // Handles one request. Returns true when it was carried out or is a settled no.
  handle(input) {
    this.free = this.facetOnly = false;
    this.asked = undefined;
    this.literal = /\bboth\b|\b(?:each|every)\b|\b(?:the |one |a )same colou?r(?!\s+(?:as|of|to|like|that))/i.test(input);
    const fix = FIX.exec(input.trim());
    this.correcting = !!fix;
    let c = input.trim().slice(fix?.[0].length ?? 0).replace(POLITE, '').replace(FIX, '').replace(/(\S)[\s,]+(?:please|pls|plz|thx|ty)\s*[.!?]*$/i, '$1').replace(/,\s*(?:thanks|thank you|cheers|ta)\s*[.!]*$/i, '').trim();
    if (/^(?:please )?(?:can|could|would|will) (?:you|we|i)\b/i.test(input.trim())) c = c.replace(/\?+$/, '');
    const only1 = plain(/[\p{L}]/u.test(c) ? c : input).replace(/^[\s,.]+|[\s,.!?]+$|\s+(?:again|now|please)$/g, ''), step = UNDO.test(only1) ? 'undo' : REDO.test(only1) ? 'redo' : null;
    if (step) { this.action = step; return true; }
    if (/^(?:never ?mind|forget (?:it|that)|nothing|leave it|no)$/.test(only1)) { this.fail('kept', 'nothing was changed'); return true; }
    if (!/[\p{L}\p{N}\uE000]/u.test(c)) return this.unknown(input);
    c = c.replace(/([^\uE000\s])\s+instead[.!]*$/, '$1');
    const first = /^[a-z]+(?=\s)/i.exec(c)?.[0].toLowerCase();
    if (first?.length > 3 && !VERBS.includes(first) && !this.findText(first).length && !this.model.kindOf(first) && !this.resolve(first, { loose: true }).slots.length) {
      const typo = !Object.hasOwn(COLORS, first) && VERBS.find((v) => v.length > 3 && v !== 'call' && distance(first, v, 1) <= 1);
      if (typo) c = typo + c.slice(first.length);
    }
    if (/^(?:hello|hi|hey|help|help me|thanks?|thank you|thx|cheers|what (?:can|do) (?:you|i) .*|how does this work|what is this)[\s.!?]*$/i.test(c)) return this.ask(`ask for new words, prices, colours, pictures, music, sizes, languages or formats, for example ${q(this.example(), 90)}`, () => suggestions(this.manifest).map((x) => [x, x]));
    const dislike = /^i (?:do not|don['’]?t|didn['’]?t|hate|dislike) ?(?:really )?(?:like )?(.+?)[.!]*$/i.exec(c), about = dislike && this.resolve(dislike[1], { loose: true }).slots;
    if (about?.length) { this.last = about; this.waiting = true; return true; }
    c = this.reword(c);
    const dated = /^(?:change|set|update|make|switch)\s+the\s+(?:year|date)\s+(?:to\s+|=\s*)?(\d{4})(?:\s+(?:in|on|of)\s+(.+?))?[.!]*$/i.exec(c) ?? /^(?:change|set|update|make|switch)\s+the\s+year\s+(?:in|on|of)\s+(?<at>.+?)\s+(?:to\s+)?(?<to>\d{4})[.!]*$/i.exec(c);
    if (dated) return this.year(dated.groups?.to ?? dated[1], dated.groups?.at ?? dated[2]);
    if (/^(?:do not|don['’]?t|never)\b/i.test(c)) { this.fail('kept', 'nothing was changed'); return true; }
    if (/^unlock\b/i.test(c)) {
      const r = this.resolve(c.slice(6), { loose: true }), s = r.slots.find((x) => x.locked);
      return s ? !this.lockedReply(s) : this.fail('unsupported', r.slots.length ? `${this.name(r.slots[0])} is not locked, so just say what it should be` : 'locked fields stay as they are');
    }
    const rank = /^(?:make|put|move|show|have)\s+([^\uE000]+?)\s+(?:(?:as|to|in)\s+)?(?:the\s+)?(?:first|second|third|fourth|last|top|bottom)(?:\s+(?:product|item|one|place|position|slide|scene|spot))?[.!]*$/i.exec(c), kind = rank && (this.resolve(rank[1]).scopeOnly || this.pictured(rank[1])) && [...this.model.kinds].find(([, n]) => n > 1)?.[0];
    if (kind && !/\s(?:in|on|for|to)\s/i.test(rank[1]) && !/\s(?:in|to)\s+(?:the\s+)?\S+\s+(?:product|slide|scene|item)[.!]*$/i.test(c)) return this.fail('unsupported', `I cannot move a ${kind}, but you can swap two, for example ${q(`swap ${kind} 1 and ${kind} 2`)}`);
    const keep = new RegExp(`^(?:keep|leave)\\s+(.+?)(?:\\s+${UNCHANGED})?[.!]*$`, 'i').exec(c);
    if (keep && this.resolve(keep[1], { loose: true }).slots.length) { this.fail('kept', `${uncap(keep[1])} stays the same`); return true; }

    const but = new RegExp(`^(.+?)[,\\s]+(?:except(?: for)?|apart from|other than|excluding|but not|but (?:keep|leave)|(?:while )?keeping|without changing|without touching)\\s+(.+?)(?:\\s+(?:${UNCHANGED}|in english))?[.!]*$`, 'i').exec(c);
    const kept = but && !this.skip ? [...this.resolve(but[2], { loose: true }).slots] : [];
    if (kept.length) {
      if (/\bprices\b/i.test(but[2]) && kept.every(isPrice) && !/old|original/i.test(but[2])) kept.push(...this.model.slots.filter((s) => isPrice(s) && kept.some((k) => k.n === s.n)));
      this.skip = new Set(kept.flatMap((s) => [s.id, s.scale?.id]));
      const ok = this.handle(but[1]);
      this.skip = null;
      return ok;
    }

    const scoped = /^(?:(?:in|on|for|at)\s+)?([^\uE000]{3,24}?)\s*[:,]\s*(.+)$/i.exec(c), place = scoped && this.isPlace(scoped[1]);
    if (place) { this.enter(place); this.placed = true; const ok = this.handle(scoped[2]); this.placed = false; return ok; }
    const front = /^(?:in|on|for|at)\s+(.+)$/i.exec(c);
    if (front) {
      const parts = front[1].split(/\s+/);
      for (let i = Math.min(4, parts.length); i > 0; i--) {
        const r = this.isPlace(parts.slice(0, i).join(' ').replace(/[:,]$/, ''));
        if (!r) continue;
        this.enter(r);
        if (i < parts.length) return this.handle(parts.slice(i).join(' '));
        this.waiting = true;
        return true;
      }
    }

    const f = this.facets(c);
    const shift = !f && /^(?:change|set|update|edit|raise|lower|reduce|increase|drop|cut)\s+([^\uE000]+?)\s+from\s+(.+?)\s+to\s+(.+)$/i.exec(c);
    if (shift && !SEPARATOR_TEST.test(shift[1])) {
      const was = this.text(shift[2]), r = this.resolve(shift[1], { loose: true }), hits = r.slots.length ? this.findText(was, r.slots) : [];
      if (hits.length) return this.assign(hits.map((h) => h.slot), shift[3], c);
      c = c.replace(shift[0], `change ${shift[1]} to ${shift[3]}`);
    }
    if (f) { this.facetOnly = true; return this.applyFacets(f); }
    const reset = /^(?:reset|restore|revert|start over|start again|start from scratch|undo (?=everything|all)|back to (?:the )?original|go back to (?:the )?original)\b\s*(.*)$/i.exec(c), before = this.problems.length;
    for (const step of ['translateOne', 'toggle', 'copyColor', 'adjust', 'priceMath', 'exchange', 'replaceClause', 'remove', 'letterCase', 'move', 'set', 'size', 'hold', 'loose', 'side', 'several', 'special']) {
      const r = step === 'toggle' && reset ? this.reset(reset[1]) ?? this.toggle(c) : this[step](c);
      if (r === null) continue;
      if (!r && (this.problems.at(-1)?.type === 'missing' || (this.problems.length > before && /^(?:add|give|put|apply|insert|include)\b/i.test(c) && ['ask', 'unknown', 'unsupported'].includes(this.problems.at(-1).type))) && !/\uE000/.test(c)) {
        const never = this.cannot(plain(c));
        if (never) { this.problems.pop(); return this.fail('unsupported', never); }
      }
      return r || (this.problems.length > before && SETTLED.includes(this.problems.at(-1).type));
    }
    return this.unknown(c);
  }

  run(prompt) {
    const s = this.hide(prompt.replace(/[\uE000-\uF8FF]/g, '').replace(/\r\n?/g, '\n').trim())
      .replace(/[^\S\n]+/g, ' ').replace(/ ?\n[\n ]*/g, '\n')
      
      .replace(/^(?:(?:oops|whoops|ah|oh|um|uh|hmm|right|great|nice|cool|perfect|lovely|good|yes|yep|thanks|thank you)[,.!]+ ?|(?:oops|whoops|um|uh) )+(?=.*[\p{L}\p{N}\uE000])/iu, '')
      .replace(/^((?:make|set|change|turn)\s+(?:the\s+)?|the\s+)(picture|photo|image|title|subtitle|description|price)s?\s+of\s+((?:(?:the\s+)?[\p{L}\d]+(?:\s\d)?(?:,\s+(?:and\s+)?|\s+and\s+)){1,3}(?:the\s+)?[\p{L}\d]+(?:\s\d)?)(?=\s)/iu, (_, lead, noun, items) => lead + items.split(/,\s+(?:and\s+)?|\s+and\s+/).map((x) => `${x.replace(/^the\s+/i, '')} ${noun}`).join(' and '))
      .replace(/\bfind\s+(.+?)\s+and\s+(?:replace|change|swap)(?:\s+(?:it|them|that|all))?\s+(?:with|to|for|by)\s+/gi, 'replace $1 with ')
      .replace(/\b(?:(?:all|every|each|any) )?(?:the )?(?:words?|text|phrase|instances of|occurrences of)\s+(?=\uE000)|\b(?:all|every|each|any)\s+(?=\uE000)/gi, '')
      .replace(/,\s*(?:thanks|thank you|cheers|many thanks)(?: (?:so|very) much)?\s*[.!]*$/i, '');
    const after = this.person(s);
    if (after !== null) return after ? void this.run(after.replace(/\uE000(\d+)\uE001/g, (_, i) => `"${this.quotes[i]}"`)) : undefined;
    const joint = /\s*[,;]\s*(?:and then|and also|and|then|also|plus)?\s+|\s+(?:and then|and also|and|then|also|plus|&)\s+|\s+(?=but\s)|(?<=[.!?;])\s+|\s*\n+\s*|\s+(?=actually\s|no wait\s)/gi;
    const pieces = [], gaps = [];
    let at = 0;
    for (const m of s.matchAll(joint)) if (m.index > at) { pieces.push(s.slice(at, m.index)); gaps.push(m[0]); at = m.index + m[0].length; }
    pieces.push(s.slice(at));
    if (pieces.length > 60) return void this.fail('unsupported', 'that is too much at once, try a few changes at a time');
    const strong = new RegExp(`^${VERB}\\s+(?:(?:the|it|this|all|my|every|everything|product|scene|slide|no|both|each)\\b|\\uE000)`, 'i'), verbed = new RegExp(`^(?:${VERB}|in|for)\\b`, 'i');
    if (/^(?:make|turn|set|change|put|convert)\s.+\sblack (?:and|&) white[.!]*$/i.test(s) && !/\uE000/.test(s) && this.resolve(/^\S+\s+(.+?)\s+(?:in |to |into )*black/i.exec(s)[1]).slots.every((x) => x.type === 'image')) return void this.fail('unsupported', 'I cannot add effects, but you can change words, colours and pictures');
    let cur = pieces[0];
    for (let i = 1; i < pieces.length; i++) {
      const lead = new RegExp(`^${VERB}\\b`, 'i').exec(cur.replace(POLITE, ''))?.[0];
      let next = pieces[i];
      if (/\d$/.test(cur) && /^(?:(?:products?|scenes?|slides?|items?) )?\d+[.!]?$/i.test(next)) { cur += (gaps[i - 1] || ' ') + next; continue; }
      if (lead && !verbed.test(next.replace(FIX, '').replace(POLITE, '')) && !FIX.test(next)) {
        const a = this.fork(), ok = a.handle(cur), free = a.free, b = a.fork(), c = a.fork(), full = `${lead} ${next}`;
        const own = !free || readRef(next.split(/\s+/).slice(0, 4).join(' '), this.model).ns.length > 0;
        if (ok && own && !b.handle(next) && c.handle(full) && c.done.length > a.done.length) next = full;
      }
      const bare = next.replace(FIX, '').replace(POLITE, ''), exception = /^but\s+(?:keep|leave|not)\b/i.test(next);
      const a = this.fork(), okA = a.handle(cur), free = a.free, b = a.fork(), okB = !exception && b.handle(next);
      const useful = okB && !(free && b.facetOnly && !verbed.test(bare)) && (b.done.length > a.done.length || b.problems.length > 0 || b.waiting || b.action);
      const fixed = okA && !useful && a.done.length > this.done.length && FIX.test(next) && /[,.;]/.test(gaps[i - 1] + cur.at(-1));
      if (!exception && ((useful && (okA || verbed.test(bare))) || fixed || strong.test(bare) || (okA && !free && a.done.length > this.done.length && !useful && !b.facetOnly))) { this.step(cur); cur = next; } else cur += (gaps[i - 1] || ' ') + next;
    }
    this.step(cur);
  }
  step(clause) {
    const n = this.done.length, p = this.problems.length, sure = this.certain;
    this.waiting = false;
    this.handle(clause);
    if (sure !== this.certain || (!sure && this.problems.slice(p).some((x) => x.type === 'unknown' || x.type === 'missing'))) this.left.push(this.text(clause));
    if (this.correcting && this.done.length === n && this.lastSet && this.problems.length > p && !SETTLED.includes(this.problems.at(-1).type)) {
      this.problems.length = p;
      this.assign(this.lastSet, clause.trim().replace(FIX, ''), clause);
    }
    const d = this.done.length > n && this.done.at(-1);
    if (d?.changes && !d.hidden) this.lastSet = d.changes.map((c) => c.slot);
    this.pending = this.waiting ? clause : null;
  }

  finish() {
    if (this.pending) this.unknown(this.pending);
    const alone = this.action && !this.done.length && !this.problems.length;
    if (alone) return { result: { values: {}, action: this.action, reply: this.action === 'undo' ? 'Undoing the last change.' : 'Redoing the last change.', understood: true }, clean: true, certain: true, translate: null, left: [] };
    if (this.action) this.ask(`${this.action} works on its own, so say just ${q(this.action)}`, () => [[this.action, this.action]]);
    const values = {}, facets = {}, said = [];
    for (const s of this.model.slots) if (!s.locked && String(this.work[s.id]) !== String(this.start[s.id])) values[s.id] = this.work[s.id];
    for (const k of ['format', 'locale', 'brand']) if (this[k] && this[k] !== this[`${k}0`]) facets[k] = this[k];
    for (const d of this.done) {
      if (d.hidden) continue;
      const live = d.facet ? facets[d.facet] === d.value : d.changes.filter((c) => c.slot.id in values && values[c.slot.id] === c.value);
      if (live === true || live.length) said.push(d.say(live));
    }
    said.sort((a, b) => a.includes(', though') - b.includes(', though'));
    const count = Object.keys(values).length, changed = count > 0 || Object.keys(facets).length > 0;
    if (changed && !said.length) said.push(count > 1 ? `${count} fields are now different` : 'one field is now different');
    const settled = this.problems.length > 0 && this.problems.every((p) => ['locked', 'same', 'kept'].includes(p.type));
    const weight = { locked: 0, conflict: 1, ask: 2, unsupported: 3, missing: 3, unknown: 4, same: 5, kept: 5 };
    const issue = this.problems.filter((p) => !changed || weight[p.type] < 5).sort((a, b) => weight[a.type] - weight[b.type])[0], message = issue?.message;
    let main = said.length > 3 ? `${said.slice(0, 2).join(', ')} and ${said.length - 2} more changes are in` : list(said);
    if (main.length + (message?.length ?? 0) > 240) main = said.length > 1 ? `${said.length} changes are in` : short(main, 100);
    const body = !changed ? message ?? 'nothing was changed' : message ? `${main}, but ${message}` : main;
    const reply = `${cap(body)}${!changed && /^(?:which|what|where|would|by how much)\b/.test(body) ? '?' : '.'}`.replace(/\s*\u2014\s*/g, ', ').replace(/\s+/g, ' ');
    return { result: { values, ...facets, ...this.offer(issue?.choices, values, facets), reply, understood: changed || settled }, clean: this.problems.every((p) => p.type === 'same' || p.type === 'kept'), certain: this.certain, translate: this.translate?.slots.length ? this.translate : null, left: this.left };
  }
}
const SEPARATOR_TEST = new RegExp(SEPARATOR.source, 'i');

// Like interpret, plus `certain`: false when part of the request needs more than these rules,
// `left`: those parts as typed, and `translate`: { locale, slots } when the language changed but some wording stayed.
export function parse(prompt, ctx) {
  const run = new Run(ctx), text = typeof prompt === 'string' ? prompt : '';
  if (!text.trim()) run.ask(`what would you like to change, for example ${q(run.example(), 90)}`, () => suggestions(run.manifest).map((x) => [x, x]));
  else if (text.length > MAX_PROMPT) run.fail('unsupported', 'that is too long, try a shorter request');
  else run.run(text);
  return run.finish();
}

export function interpret(prompt, ctx) { return parse(prompt, ctx).result; }

// Turns ready-made changes into the same shape and wording as interpret.
export function describe({ values = {}, format, locale, brand, issue }, ctx) {
  const run = new Run(ctx), changes = Object.entries(values).map(([id, value]) => ({ slot: run.model.byId.get(id), value })).filter((c) => c.slot);
  if (brand) run.done.push({ facet: 'brand', value: run.brand = brand, say: () => `the brand is now ${run.library.brands.find((b) => b.id === brand)?.name ?? cap(brand)}` });
  if (locale) run.done.push({ facet: 'locale', value: run.locale = locale, say: () => `the language is now ${LOCALE_NAMES[locale]}` });
  if (format) run.done.push({ facet: 'format', value: run.format = format, say: () => `the video is now ${FORMAT_NAMES[format]}` });
  for (const type of ['text', 'color', 'image', 'audio', 'number']) {
    const own = changes.filter((c) => c.slot.type === type);
    const shown = (c) => (!c.value && type !== 'number' ? 'empty' : type === 'text' ? q(c.value) : type === 'color' ? c.value : type === 'number' ? `${c.value}${c.slot.unit ?? ''}` : [...run.library.products, ...run.library.scenes, ...run.library.audio].find((x) => LIBRARY_BASE + x.src === c.value)?.label ?? 'replaced');
    if (own.length) run.apply(own, { broad: true, say: (c) => (c.length === 1 ? (c[0].slot.toggle ? `${run.name(c[0].slot)} is now ${c[0].value ? 'on' : 'off'}` : `${run.name(c[0].slot)} is now ${shown(c[0])}`) : `${run.names(c.map((x) => x.slot))} ${type === 'text' ? 'have new wording' : 'are now different'}`) });
  }
  if (issue) run.fail('unsupported', issue);
  const facets = run.done.filter((d) => d.facet), all = run.done.filter((d) => d.changes).flatMap((d) => d.changes);
  if (all.length > 5) run.done = [...facets, { changes: all, say: (c) => `${run.labels(c.map((x) => x.slot)).length} fields have changed` }];
  return run.finish().result;
}

// Requests that work on this template, for hint chips.
export function suggestions(manifest) {
  const model = buildModel(manifest), pick = (f) => model.slots.find((s) => !s.locked && f(s)), out = [];
  const title = pick((s) => s.type === 'text' && s.scale), price = pick(isPrice), color = pick((s) => s.type === 'color'), music = pick((s) => s.type === 'audio' && s.default);
  if (pick((s) => s.type === 'text')) out.push(cap(sampleFor(model)));
  if (title) out.push(`Make ${withThe(model, title)} bigger`);
  if (price) out.push(cap(sampleFor(model, price)));
  if (color) out.push(`Make ${withThe(model, color)} navy`);
  if ((manifest?.formats ?? []).includes('9x16')) out.push('Make it vertical');
  if (!model.imported) out.push('Translate it into German');
  if (music) out.push('Remove the music');
  return out;
}
