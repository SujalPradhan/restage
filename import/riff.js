import { ImportError } from './errors.js';

const MAX_DEPTH = 220, MAX_CHUNKS = 3000000;
const utf8 = new TextDecoder('utf-8');
const printable = (b, p) => b[p] >= 0x20 && b[p] <= 0x7e && b[p + 1] >= 0x20 && b[p + 1] <= 0x7e && b[p + 2] >= 0x20 && b[p + 2] <= 0x7e && b[p + 3] >= 0x20 && b[p + 3] <= 0x7e;
const code = (b, p) => String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);

// One chunk of a big-endian RIFF file. Reads past its end give 0.
export class Chunk {
  constructor(src, type, list, start, end) {
    this.src = src; this.type = type; this.list = list; this.start = start; this.end = end; this.kids = null;
  }
  get size() { return this.end - this.start; }
  has(o, n) { return o >= 0 && this.start + o + n <= this.end; }
  u8(o) { return this.has(o, 1) ? this.src.bytes[this.start + o] : 0; }
  u16(o) { return this.has(o, 2) ? this.src.view.getUint16(this.start + o) : 0; }
  s16(o) { return this.has(o, 2) ? this.src.view.getInt16(this.start + o) : 0; }
  u32(o, little) { return this.has(o, 4) ? this.src.view.getUint32(this.start + o, little) : 0; }
  s32(o) { return this.has(o, 4) ? this.src.view.getInt32(this.start + o) : 0; }
  f32(o, little) { return this.has(o, 4) ? this.real(this.src.view.getFloat32(this.start + o, little)) : 0; }
  f64(o, little) { return this.has(o, 8) ? this.real(this.src.view.getFloat64(this.start + o, little)) : 0; }
  real(x) {
    if (Number.isFinite(x)) return x;
    this.src.problems.add('number');
    return 0;
  }
  bytes(o = 0, n = this.size - o) {
    const a = Math.min(this.start + o, this.end);
    return this.src.bytes.subarray(a, Math.max(a, Math.min(a + n, this.end)));
  }
  code(o) { return code(this.bytes(o, 4), 0); }
  // Text up to the first NUL, at most n bytes.
  text(o = 0, n = this.size - o, decoder = utf8) {
    const b = this.bytes(o, n), z = b.indexOf(0);
    return decoder.decode(z < 0 ? b : b.subarray(0, z));
  }
  find(type) { return this.kids?.find(k => k.type === type) || null; }
  all(type) { return this.kids ? this.kids.filter(k => k.type === type) : []; }
  sub(list) { return this.kids?.find(k => k.list === list) || null; }
  subs(list) { return this.kids ? this.kids.filter(k => k.list === list) : []; }
  // The chunks inside a plain chunk whose body is nothing but well-formed chunks, else null.
  inner() {
    const { bytes, view } = this.src;
    if (this.size < 8) return null;
    for (let p = this.start; p < this.end;) {
      if (p + 8 > this.end || !printable(bytes, p)) return null;
      const n = view.getUint32(p + 4);
      p += 8 + n;
      if (p > this.end) return null;
      if (n & 1 && p < this.end) p++;
    }
    return children(this.src, this.start, this.end, 0);
  }
}

function children(src, pos, end, depth) {
  const { bytes, view, problems } = src, kids = [];
  while (pos + 8 <= end) {
    if (!printable(bytes, pos)) { problems.add('odd'); break; }
    if (++src.count > MAX_CHUNKS) { problems.add('huge'); break; }
    const type = code(bytes, pos), size = view.getUint32(pos + 4), start = pos + 8;
    let stop = start + size;
    if (stop > end) { problems.add('cut'); stop = end; }
    if (type === 'LIST' && stop - start >= 4) {
      const chunk = new Chunk(src, type, code(bytes, start), start + 4, stop);
      if (chunk.list !== 'btdk') {
        chunk.kids = [];
        if (depth < MAX_DEPTH) chunk.kids = children(src, start + 4, stop, depth + 1);
        else problems.add('deep');
      }
      kids.push(chunk);
    } else kids.push(new Chunk(src, type, '', start, stop));
    pos = stop + (size & 1);
  }
  return kids;
}

// Reads a RIFX file into a chunk tree. `problems` collects damage: odd, cut, deep, huge, number.
export function readRiff(bytes) {
  const src = { bytes, view: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), problems: new Set(), count: 0 };
  if (bytes.length < 12 || code(bytes, 0) !== 'RIFX') {
    throw new ImportError('This file is not in the format After Effects saves projects in.', { code: 'not-aep' });
  }
  const size = src.view.getUint32(4);
  if (8 + size > bytes.length) src.problems.add('cut');
  const root = new Chunk(src, 'RIFX', code(bytes, 8), 12, Math.min(bytes.length, 8 + size));
  root.kids = children(src, root.start, root.end, 0);
  return { root, problems: src.problems };
}
