import { ImportError } from './errors.js';

const HIGH = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0';
const LIMITS = { entries: 50000, entry: 1.5e9, total: 4e9 };
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc32 = (b) => { let c = -1; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const damaged = (what = 'This zip is damaged or only partly downloaded.') => new ImportError(what, { code: 'zip-damaged', hint: 'Download or export it again, or unpack it and drop the folder instead.' });

export const viewOf = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
export async function toBytes(source) {
  if (source instanceof Uint8Array) return source;
  if (source instanceof ArrayBuffer) return new Uint8Array(source);
  return new Uint8Array(await source.arrayBuffer());
}
export const sizeOf = (s) => s.byteLength ?? s.size ?? 0;
export async function sliceOf(source, from, to) {
  const size = sizeOf(source), a = Math.max(0, Math.min(from, size)), b = Math.max(a, Math.min(to, size));
  return source instanceof Uint8Array ? source.subarray(a, b) : toBytes(source.slice(a, b));
}

function decodeName(raw, utf8) {
  if (utf8) return new TextDecoder().decode(raw);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(raw); } catch { return Array.from(raw, (c) => (c < 128 ? String.fromCharCode(c) : HIGH[c - 128])).join(''); }
}
// A clean relative path, or null when the entry should not be unpacked.
export function safePath(name) {
  const parts = name.replace(/\\/g, '/').replace(/^[a-z]:/i, '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').split('/').filter((p) => p && p !== '.');
  return !parts.length || parts.includes('..') ? null : parts.join('/').normalize('NFC');
}
export const isJunk = (path) => path.split('/').some((p) => p === '__MACOSX' || p.startsWith('.') || /^(thumbs\.db|desktop\.ini|icon\r?)$/i.test(p));

// Unpacks one compressed piece and stops as soon as it grows past `limit`.
export async function inflate(data, { limit = LIMITS.entry, format = 'deflate-raw', expect, onChunk } = {}) {
  const source = data instanceof Uint8Array ? new Blob([data]) : data;
  const reader = source.stream().pipeThrough(new DecompressionStream(format)).getReader();
  const parts = []; let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > limit || (expect !== undefined && total > expect)) throw new ImportError('This file unpacks to far more than it claims, so it was not opened.', { code: 'zip-bomb' });
      onChunk?.(value.length); parts.push(value);
    }
  } catch (e) { reader.cancel().catch(() => {}); throw e instanceof ImportError ? e : damaged(); }
  if (expect !== undefined && total !== expect) throw damaged();
  return { parts, size: total };
}
export function join(parts, size) {
  if (parts.length === 1) return parts[0];
  const out = new Uint8Array(size); let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export const isZip = (head) => head[0] === 0x50 && head[1] === 0x4b && ((head[2] === 3 && head[3] === 4) || (head[2] === 5 && head[3] === 6));

// Reads the index of a zip from bytes or a Blob. Files are only unpacked when asked for.
// Returns { entries: [{ path, name, size, read(), blob(type) }], skipped }.
export async function openZip(source, { limits = {} } = {}) {
  const max = { ...LIMITS, ...limits }, size = sizeOf(source);
  const tailAt = Math.max(0, size - 65557 - 20), tail = await sliceOf(source, tailAt, size), tv = viewOf(tail);
  let end = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (tv.getUint32(i, true) === 0x06054b50 && i + 22 + tv.getUint16(i + 20, true) <= tail.length) { end = i; break; }
  if (end < 0) throw damaged();
  let count = tv.getUint16(end + 10, true), length = tv.getUint32(end + 12, true), start = tv.getUint32(end + 16, true), endAt = tailAt + end;
  if ((count === 0xffff || length === 0xffffffff || start === 0xffffffff) && end >= 20 && tv.getUint32(end - 20, true) === 0x07064b50) {
    let at = Number(tv.getBigUint64(end - 12, true)), rec = await sliceOf(source, at, at + 56);
    if (rec.length < 56 || viewOf(rec).getUint32(0, true) !== 0x06064b50) { at = endAt - 20 - 56; rec = await sliceOf(source, at, at + 56); }
    if (rec.length < 56 || viewOf(rec).getUint32(0, true) !== 0x06064b50) throw damaged();
    const v = viewOf(rec);
    count = Number(v.getBigUint64(32, true)); length = Number(v.getBigUint64(40, true)); start = Number(v.getBigUint64(48, true)); endAt = at;
  }
  if (count > max.entries) throw new ImportError(`This zip holds ${count.toLocaleString('en')} files, which is too many to open here.`, { code: 'zip-too-many' });
  if (length > 64e6 || length > endAt) throw damaged();
  const shift = endAt - length - start;
  if (shift < 0) throw damaged();
  const dir = await sliceOf(source, start + shift, start + shift + length), v = viewOf(dir);
  const entries = []; let at = 0, declared = 0, skipped = 0, spent = 0;
  for (let n = 0; n < count; n++) {
    if (at + 46 > dir.length || v.getUint32(at, true) !== 0x02014b50) throw damaged();
    const flags = v.getUint16(at + 8, true), method = v.getUint16(at + 10, true), sum = v.getUint32(at + 16, true);
    let packed = v.getUint32(at + 20, true), full = v.getUint32(at + 24, true), offset = v.getUint32(at + 42, true);
    const nameLength = v.getUint16(at + 28, true), extraLength = v.getUint16(at + 30, true), next = at + 46 + nameLength + extraLength + v.getUint16(at + 32, true);
    if (next > dir.length) throw damaged();
    let title = decodeName(dir.subarray(at + 46, at + 46 + nameLength), flags & 0x800);
    for (let x = at + 46 + nameLength, stop = x + extraLength; x + 4 <= stop;) {
      const id = v.getUint16(x, true), len = v.getUint16(x + 2, true); let p = x + 4; const to = Math.min(stop, p + len);
      const wide = () => { if (p + 8 > to) throw damaged(); const r = Number(v.getBigUint64(p, true)); p += 8; return r; };
      if (id === 1) { if (full === 0xffffffff) full = wide(); if (packed === 0xffffffff) packed = wide(); if (offset === 0xffffffff) offset = wide(); }
      if (id === 0x7075 && len > 5) title = new TextDecoder().decode(dir.subarray(p + 5, to));
      x += 4 + len;
    }
    at = next;
    const path = safePath(title);
    if (/[\\/]$/.test(title)) continue;
    if (!path || isJunk(path)) { skipped++; continue; }
    declared += full;
    if (declared > max.total || full > max.entry) throw new ImportError('This zip is too large to open in the browser.', { code: 'zip-too-big', hint: 'Unpack it and drop the project with only the files it needs.' });
    const name = path.split('/').at(-1);
    const piece = async () => {
      if (flags & 1) throw new ImportError(`"${name}" is protected with a password.`, { code: 'zip-locked', hint: 'Unpack it yourself first, then drop the folder.' });
      if (method !== 0 && method !== 8) throw new ImportError(`"${name}" is packed in a way browsers cannot open.`, { code: 'zip-method', hint: 'Unpack the zip on your computer, then drop the folder.' });
      const head = await sliceOf(source, offset + shift, offset + shift + 30);
      if (head.length < 30 || viewOf(head).getUint32(0, true) !== 0x04034b50) throw damaged();
      const from = offset + shift + 30 + viewOf(head).getUint16(26, true) + viewOf(head).getUint16(28, true);
      if (from + packed > size || (method === 0 && packed !== full)) throw damaged();
      return from;
    };
    const spend = (n) => { spent += n; if (spent > max.total * 2) throw new ImportError('This zip is too large to open in the browser.', { code: 'zip-too-big' }); };
    entries.push({
      path, name, size: full,
      async read() {
        const from = await piece(); let out;
        if (method === 0) { spend(full); out = await sliceOf(source, from, from + packed); } else {
          const r = await inflate(source instanceof Uint8Array ? source.subarray(from, from + packed) : source.slice(from, from + packed), { limit: max.entry, expect: full, onChunk: spend });
          out = join(r.parts, r.size);
        }
        if (full < 128e6 && crc32(out) !== sum) throw damaged(`"${name}" is damaged inside the zip.`);
        return out;
      },
      async blob(type = '') {
        const from = await piece();
        if (method === 0) return source instanceof Uint8Array ? new Blob([source.subarray(from, from + packed)], { type }) : source.slice(from, from + packed, type);
        const r = await inflate(source instanceof Uint8Array ? source.subarray(from, from + packed) : source.slice(from, from + packed), { limit: max.entry, expect: full, onChunk: spend });
        return new Blob(r.parts, { type });
      },
    });
  }
  return { entries, skipped };
}
