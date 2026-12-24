// Turns the names designers give layers into words a person would use.
const KNOWN = { __proto__: null, cta: 'CTA', url: 'URL', ceo: 'CEO', faq: 'FAQ', usa: 'USA', uk: 'UK', tv: 'TV', '3d': '3D', '2d': '2D', id: 'ID', qr: 'QR', bg: 'background', txt: 'text', img: 'image', pic: 'picture', col: 'colour', color: 'colour', colors: 'colours', subtext: 'subtext', wht: 'white', x: 'X', y: 'Y', sm: 'social media', lt: 'lower third', dob: 'date', num: 'number', witdh: 'width', heigth: 'height', hight: 'height' };
const FILLER = /^(?:text|texts|txt|type|layer|layers|shape|shapes|comp|comps|composition|pre-?comps?|precomposition|null|solid|footage|images?|img|clip|graphics?|untitled|copy|new|object|group|rectangle|ellipse|white|black|colour|color|nested|sequence|adjustment|main|final|edit|element|artwork|kopie|copie|copia|end|of|the|a|v\d+)$/i;

export const plain = (s) => String(s ?? '').normalize('NFKC').replace(/[\u0000-\u001f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, ' ').replace(/\s+/g, ' ').trim();
const parts = (name) => plain(name).replace(/\.(?:png|jpe?g|psd|ai|mp4|mov|wav|mp3|svg|gif|tiff?|webp|avi|eps|aep|prproj|mogrt)$/i, '').replace(/([\p{Ll}])(\p{Lu})/gu, '$1 $2').replace(/(\p{L})(\d)/gu, '$1 $2').replace(/[_\-.–—|\\/]+/g, ' ')
  .replace(/[()[\]{}<>*#"'“”=+~:]+/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);

// "Text_01_Color copy 3" becomes "Text 1 colour".
export function tidyName(name, { max = 40 } = {}) {
  let w = parts(name); const copy = w.findIndex((x, i) => i > 0 && /^(copy|kopie|copie|copia)$/i.test(x)); if (copy > 0) w = w.slice(0, copy);
  const lt = w.findIndex((x, i) => i > 0 && /^lower$/i.test(x) && /^thirds?$/i.test(w[i + 1] ?? '')); if (lt > 0) w.splice(lt, /^\d+$/.test(w[lt + 2] ?? '') ? 3 : 2);
  if (/^sources?$/i.test(w[0]) && /^text$/i.test(w[1] ?? '')) w.shift();
  if (/^colou?r$/i.test(w[0]) && w.length > 1 && !/^(?:\d+|control|mask)$/i.test(w[1])) w.push(w.shift());
  if (w.length > 1 && /^\d+$/.test(w[0]) && !/^\d+$/.test(w[1])) w = w.slice(1);
  const out = w.map((x, i) => { const low = x.toLowerCase(); if (/^\d+$/.test(x)) return x.length > 9 ? x : String(Number(x)); const k = (i > 0 && /^[a-d]$/i.test(x) && /^(?:|colou?r|position|scale|size|opacity|text)$/i.test(w[i + 1] ?? '') ? x.toUpperCase() : KNOWN[low]) ?? (/^\p{Lu}[\p{Ll}]+$/u.test(x) || /^\p{Lu}+$/u.test(x) ? low : x); return i ? k : k.charAt(0).toUpperCase() + k.slice(1); }).join(' ');
  const one = out.replace(/\bsub text\b/gi, (m) => (m[0] === 'S' ? 'Subtext' : 'subtext')).replace(/\bsub title\b/gi, (m) => (m[0] === 'S' ? 'Subtitle' : 'subtitle'));
  return one.length > max ? `${one.slice(0, max - 1).replace(/\s+\S*$/, '')}…` : one;
}
// True when a name says nothing: "Shape Layer 4", "Comp 1 copy", or the layer's own words.
export function isGeneric(name, text) {
  const w = parts(name); if (!w.length || w.every((x) => /^\d+$/.test(x) || FILLER.test(x))) return true;
  if (/^(?:your|the|enter|add|main|sub|text|title|subtitle|sub title|heading|headline|here|name|goes|source|line|lower|third|lt|new|sample|part|\d|[!?\s])+$/i.test(w.join(' ').replace(/!/g, ''))) return !/^(?:name|main title|headline)$/i.test(w.join(' '));
  if (/^[a-f\d]{8,}$/i.test(w.join('')) || w.join('').length < 2) return true;
  if (text === undefined) return false;
  const a = plain(name).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').replace(/\d+$/, ''), b = plain(text).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').replace(/\d+$/, '');
  return !!b && !!a && (a.startsWith(b) || (b.startsWith(a) && (a.length >= 16 || a.length > b.length * 0.7)));
}
export const isFileNoise = (name) => /mixkit|shutterstock|istock|pexels|unsplash|adobestock|getty|envato|videohive|dsc_?\d|img_?\d|screen ?shot|\d{5,}|^[\W\d_]+$/i.test(name);

const ROLES = [
  [/^\S+@\S+\.\w{2,}$/, 'Email'], [/^(?:https?:\/\/|www\.)\S+$|^[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|io|co|tv|app|dev|info|biz|me|studio|design)(?:\/\S*)?$/i, 'Web address'], [/^@[\w.]+$/, 'Social handle'],
  [/^(?:from |only |just )?[$€£¥₹]\s?\d[\d.,]*(?:\s?\/\s?\w+)?$|^\d[\d.,]*\s?[$€£¥₹]$/i, 'Price'], [/^[-+]?\d[\d.,]*\s?%(?:\s?off)?$/i, 'Percentage'],
  [/^\+?[\d\s().-]{7,}$/, 'Phone number'], [/^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$|^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\.? \d{1,2}(?:st|nd|rd|th)?(?:,? \d{4})?$|^\d{1,2} (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*(?: \d{4})?$/i, 'Date'], [/^\d[\d.,]*[kmb+]*$/i, 'Number'],
  [/^(?:your |add |enter )?(?:full |first |last |speaker |person |sur)?name(?: here| surname)?$|^name (?:and )?(?:surname|last ?name)$/i, 'Name'],
  [/^(?:your )?(?:job )?(?:title|position|occupation|role|profession)(?: here)?$/i, 'Role'],
  [/\b(?:ceo|cto|founder|director|manager|designer|engineer|editor|producer|developer|assistant|architect|executive|officer|coordinator|head of|chief|lead|teacher|doctor|host|artist|photographer|professor|analyst|specialist|consultant|seo|department|journalist|presenter|reporter|correspondent|expert)\b/i, 'Role'],
  [/^(?:your )?(?:company|brand)(?: name)?(?: here)?$|^(?:your )?(?:logo|business) name(?: here)?$/i, 'Company'], [/^(?:your )?(?:slogan|tagline)(?: here)?$|^slogan\b/i, 'Tagline'],
  [/^(?:buy|shop|order|book|learn|read|find|sign|subscribe|follow|click|download|get|visit|call|watch|join)\b.{0,24}(?:now|more|today|here|up|us|free|online)?!?$/i, 'Button'],
];
// What a piece of text is, judged by its words alone.
export function roleOf(text, { person = false } = {}) {
  const s = plain(text); if (!s) return null;
  for (const [re, role] of ROLES) if (re.test(s) && (role !== 'Role' || s.length < 60) && (role !== 'Button' || s.split(' ').length <= 4)) return role;
  if (/lorem ipsum|dolor sit|consectetur/i.test(s)) return s.length > 32 ? 'Description' : null;
  if (s.length > 80 || s.split(' ').length > 12) return 'Description';
  if (person && /^\p{Lu}[\p{L}'’.-]+(?: \p{Lu}[\p{L}'’.-]*){1,3}$/u.test(s) && !/\b(?:the|your|and|of|title|text|here|line|lower|third|news|main|sample|logo|style|templates?|video|free|new|project)\b/i.test(s)) return 'Name';
  return null;
}
export const slug = (label) => { const w = plain(label).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[a-z0-9]+/g) ?? []; let s = w.slice(0, 5).map((x, i) => (i ? x.charAt(0).toUpperCase() + x.slice(1) : x)).join(''); if (s in {}) s += 'Field'; return !s ? 'field' : /^\d/.test(s) ? `n${s}` : s; };
export const count = (n, one, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
