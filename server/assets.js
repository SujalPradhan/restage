import fs from 'node:fs';
import path from 'node:path';
import { ApiError, missing } from './errors.js';
import { Store } from './store.js';

const LIMITS = { image: 25e6, audio: 60e6 };
const MAX_SIDE = 10000, MAX_PIXELS = 60e6;
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/wav': 'wav', 'audio/ogg': 'ogg', 'audio/flac': 'flac' };
const ALIAS = { 'image/jpg': 'image/jpeg', 'audio/mp3': 'audio/mpeg', 'audio/x-m4a': 'audio/mp4', 'audio/m4a': 'audio/mp4', 'audio/x-wav': 'audio/wav', 'audio/wave': 'audio/wav', 'audio/vnd.wave': 'audio/wav', 'audio/x-flac': 'audio/flac', 'application/ogg': 'audio/ogg' };

const known = (type) => (Object.hasOwn(ALIAS, type) ? ALIAS[type] : type);

// Steps over the declaration, comments and document type in front of the <svg> element. Null when the text is not SVG.
function svgStart(text) {
  const find = (what, from) => { const at = text.indexOf(what, from); return at < 0 ? -1 : at + what.length; };
  const space = /[^\s\ufeff]/g, found = { from: 0, to: 0, subset: false };
  for (let i = 0; ;) {
    space.lastIndex = i; const next = space.exec(text); if (!next) return null;
    i = next.index;
    if (text.startsWith('<!--', i)) i = find('-->', i + 4);
    else if (text.startsWith('<?', i)) i = find('?>', i + 2);
    else if (!found.to && /^<!doctype\s$/i.test(text.slice(i, i + 10))) {
      found.from = i;
      for (i += 9; i > 0 && text[i] !== '>'; i = text[i] === '"' || text[i] === "'" ? find(text[i], i + 1) : i + 1) {
        if (i >= text.length) return null;
        if (text[i] === '[') { found.subset = true; return /^<!doctype\s+svg\s/i.test(text.slice(found.from, i + 1).replace('[', ' ')) ? found : null; }
      }
      if (i > 0) found.to = ++i;
    } else return /^<svg[\s>/]/i.test(text.slice(i, i + 5)) ? found : null;
    if (i < 0) return null;
  }
}

export function sniff(b) {
  const at = (i, s) => b.subarray(i, i + s.length).toString('latin1') === s;
  if (at(0, '\x89PNG\r\n\x1a\n')) return 'image/png';
  if (at(0, '\xff\xd8\xff')) return 'image/jpeg';
  if (at(0, 'RIFF') && at(8, 'WEBP')) return 'image/webp';
  if (at(0, 'RIFF') && at(8, 'WAVE')) return 'audio/wav';
  if (at(0, 'OggS')) return 'audio/ogg';
  if (at(0, 'fLaC')) return 'audio/flac';
  if (at(4, 'ftyp')) return /^(M4A|M4B|mp4|isom|iso\d|dash)/.test(b.subarray(8, 12).toString('latin1')) ? 'audio/mp4' : null;
  if (at(0, 'ID3') || (b[0] === 0xff && (b[1] & 0xe6) === 0xe2)) return 'audio/mpeg';
  if (b.subarray(0, 1024).toString('utf8').trimStart().startsWith('<') && svgStart(b.toString('utf8'))) return 'image/svg+xml';
  return null;
}

export function dimensions(b, type) {
  if (type === 'image/png' && b.length > 24) return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (type === 'image/jpeg') {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff || b[i + 1] === 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
      i += m === 1 || (m >= 0xd0 && m <= 0xd8) ? 2 : 2 + b.readUInt16BE(i + 2);
    }
  }
  if (type === 'image/webp' && b.length > 30) {
    const kind = b.subarray(12, 16).toString('latin1');
    if (kind === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
    if (kind === 'VP8L') { const n = b.readUInt32LE(21); return [1 + (n & 0x3fff), 1 + ((n >>> 14) & 0x3fff)]; }
    if (kind === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  }
  return null;
}

// Returns what is wrong with an SVG that could run code or load something from elsewhere.
export function svgProblem(text) {
  const char = (n) => String.fromCodePoint(Math.min(n, 0x10ffff));
  const plain = text.replace(/&#x([0-9a-f]+);?/gi, (_, h) => char(parseInt(h, 16))).replace(/&#(\d+);?/g, (_, d) => char(Number(d)));
  const { from = 0, to = 0, subset } = svgStart(text) ?? {}, rest = text.slice(0, from) + text.slice(to);
  if (/<!ENTITY/i.test(text)) return 'an entity declaration';
  if (subset) return 'a document type with its own declarations';
  if (to && !/^<!DOCTYPE\s+svg(\s+(PUBLIC\s+("[^"]*"|'[^']*')|SYSTEM)\s+("[^"]*"|'[^']*'))?\s*>$/i.test(text.slice(from, to))) return 'an unusual document type';
  if (/<!DOCTYPE/i.test(rest)) return 'a misplaced document type';
  if (/<\?(?!xml\s)/i.test(text)) return 'a processing instruction';
  const tag = /<\s*(?:[\w-]+:)?(script|foreignObject|iframe|object|embed|handler|listener|set|animate\w*)\b/i.exec(text);
  if (tag) return `a <${tag[1]}> element`;
  if (/[\s"'/]on[a-z]+\s*=/i.test(text)) return 'an event handler';
  const safe = /^\s*(#|$|data:image\/(png|jpeg|webp);base64,)/i, links = [...plain.matchAll(/(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((m) => m[1] ?? m[2]);
  const urls = [...plain.matchAll(/url\(\s*["']?([^"')]*)/gi)].map((m) => m[1]);
  if (/@import|javascript:/i.test(plain) || [...links, ...urls].some((l) => !safe.test(l))) return 'a link to another file';
  return null;
}

export class Assets {
  constructor(data) { this.dir = path.join(data, 'assets'); this.store = new Store(this.dir, 'ast', (a) => Object.hasOwn(EXT, a.type) && typeof a.kind === 'string'); }

  limitFor(type) { return known(type).startsWith('audio/') ? LIMITS.audio : LIMITS.image; }

  create(body, declared, name) {
    const claimed = known(declared);
    if (!Object.hasOwn(EXT, claimed)) throw new ApiError(415, 'CONTENT_TYPE', `Send the file with its own Content-Type. Accepted: ${Object.keys(EXT).join(', ')}`);
    if (!body.length) throw new ApiError(400, 'EMPTY', 'The file is empty');
    const type = sniff(body);
    if (type !== claimed) throw new ApiError(415, 'CONTENT_TYPE', `The file is not ${claimed}${type ? `, it looks like ${type}` : ''}`);
    const kind = type.split('/')[0];
    let size = null;
    if (type === 'image/svg+xml') {
      const why = svgProblem(body.toString('utf8'));
      if (why) throw new ApiError(422, 'UNSAFE_SVG', `This SVG contains ${why}. Export it as a plain SVG or a PNG.`);
    } else if (kind === 'image') {
      size = dimensions(body, type);
      if (!size || !size[0] || !size[1]) throw new ApiError(422, 'INVALID', 'The image is damaged');
      if (Math.max(...size) > MAX_SIDE || size[0] * size[1] > MAX_PIXELS) throw new ApiError(422, 'INVALID', `The image is ${size[0]}x${size[1]}. The limit is ${MAX_SIDE} pixels a side and ${MAX_PIXELS / 1e6} megapixels.`);
    }
    const id = this.store.newId();
    fs.writeFileSync(path.join(this.dir, `${id}.${EXT[type]}`), body);
    const label = String(name ?? '').replace(/[\p{Cc}/\\]/gu, '').trim().slice(0, 120) || `${id}.${EXT[type]}`;
    return this.store.save({ id, kind, type, name: label, size: body.length, ...(size ? { width: size[0], height: size[1] } : {}), createdAt: new Date().toISOString() });
  }

  get(id) { const a = this.store.get(id); if (!a) throw missing('Asset'); return a; }
  file(a) { return path.join(this.dir, `${a.id}.${EXT[a.type]}`); }
  view(a) { return { ...a, ref: `asset:${a.id}`, url: `/api/assets/${a.id}/file` }; }
}
