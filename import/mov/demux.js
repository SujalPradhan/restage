// Reads the index of a QuickTime file: which codec, how large, and where every frame lies and when it shows.
// `read(from, to)` gives the bytes of a range, so only the index is ever loaded.
const MAX_INDEX = 64e6, MAX_FRAMES = 1e6, MAX_PIXELS = 8192 * 4608;
const PLAYS = new Set(['avc1', 'avc3', 'hvc1', 'hev1', 'av01', 'vp08', 'vp09', 'dvh1', 'dvhe']);
const PRORES = { apco: 'ProRes 422 Proxy', apcs: 'ProRes 422 LT', apcn: 'ProRes 422', apch: 'ProRes 422 HQ', ap4h: 'ProRes 4444', ap4x: 'ProRes 4444 XQ' };
const NAMES = {
  'rle ': 'Animation', ...PRORES, aprn: 'ProRes RAW', aprh: 'ProRes RAW HQ', AVdn: 'DNxHD', AVdh: 'DNxHR', CFHD: 'CineForm', Hap1: 'HAP', Hap5: 'HAP Alpha', HapY: 'HAP Q', HapM: 'HAP Q Alpha',
  jpeg: 'Photo JPEG', mjpa: 'Motion JPEG', mjpb: 'Motion JPEG', 'png ': 'PNG', mp4v: 'MPEG-4 Part 2', v210: 'uncompressed', '2vuy': 'uncompressed', yuv2: 'uncompressed', 'raw ': 'uncompressed',
  'dvc ': 'DV', dvcp: 'DV', dvpp: 'DVCPRO', dv5n: 'DVCPRO50', dv5p: 'DVCPRO50', SVQ1: 'Sorenson Video', SVQ3: 'Sorenson Video 3', cvid: 'Cinepak', 'smc ': 'Graphics', rpza: 'Video', '8BPS': 'Planar RGB', 'tga ': 'TGA', 'tiff': 'TIFF', mjp2: 'JPEG 2000', mx5n: 'MPEG IMX', mx5p: 'MPEG IMX',
};

class Table {
  constructor(bytes, from = 0, to = bytes.length) { this.bytes = bytes; this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); this.from = from; this.to = to; }
  get size() { return this.to - this.from; }
  has(o, n) { return o >= 0 && this.from + o + n <= this.to; }
  u8(o) { return this.has(o, 1) ? this.bytes[this.from + o] : 0; }
  u16(o) { return this.has(o, 2) ? this.view.getUint16(this.from + o) : 0; }
  u32(o) { return this.has(o, 4) ? this.view.getUint32(this.from + o) : 0; }
  s32(o) { return this.has(o, 4) ? this.view.getInt32(this.from + o) : 0; }
  u64(o) { return this.u32(o) * 4294967296 + this.u32(o + 4); }
  s64(o) { return this.s32(o) * 4294967296 + this.u32(o + 4); }
  code(o) { return this.has(o, 4) ? String.fromCharCode(...this.bytes.subarray(this.from + o, this.from + o + 4)) : ''; }
  // Atoms inside this one, starting `skip` bytes in.
  *atoms(skip = 0) {
    for (let at = this.from + skip, n = 0; at + 8 <= this.to && n < 10000; n++) {
      let size = this.view.getUint32(at), head = 8;
      const type = this.code(at - this.from + 4);
      if (size === 1) { size = this.u64(at - this.from + 8); head = 16; } else if (size === 0) size = this.to - at;
      if (size < head) return;
      yield [type, new Table(this.bytes, Math.min(at + head, this.to), Math.min(this.to, at + size))];
      at += size;
    }
  }
  find(...path) {
    let at = this;
    for (const type of path) {
      let hit = null;
      for (const [t, a] of at.atoms()) if (t === type) { hit = a; break; }
      if (!hit) return null;
      at = hit;
    }
    return at;
  }
  // How many entries of `step` bytes a table really holds after its head.
  count(at, head, step) { return Math.min(this.u32(at), Math.max(0, Math.floor((this.size - head) / step))); }
}

async function inflate(bytes) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader(), parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.length) > MAX_INDEX) { reader.cancel().catch(() => {}); throw new Error('index too large'); }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

async function findIndex(read, size) {
  for (let at = 0, n = 0; at + 8 <= size && n < 10000; n++) {
    const head = new Table(await read(at, Math.min(size, at + 16)));
    if (head.size < 8) return null;
    let length = head.u32(0), skip = 8;
    if (length === 1) { length = head.u64(8); skip = 16; } else if (length === 0) length = size - at;
    if (length < skip) return null;
    if (head.code(4) === 'moov') {
      if (length > MAX_INDEX) return null;
      const moov = new Table(await read(at + skip, Math.min(size, at + length))), packed = moov.find('cmov');
      if (!packed) return moov;
      const body = packed.find('cmvd');
      if (packed.find('dcom')?.code(0) !== 'zlib' || !body) return null;
      return new Table(await inflate(body.bytes.subarray(body.from + 4, body.to))).find('moov');
    }
    at += length;
  }
  return null;
}

// Where each stored frame starts, how long it is, and when it shows on the track's own clock.
function samples(table, fileSize) {
  const sizes = table.find('stsz'), chunks = table.find('stco') || table.find('co64'), map = table.find('stsc'), times = table.find('stts');
  if (!sizes || !chunks || !map || !times) return null;
  const long = !table.find('stco'), same = sizes.u32(4);
  const count = Math.min(MAX_FRAMES, same ? Math.min(sizes.u32(8), Math.floor(fileSize / same)) : sizes.count(8, 12, 4));
  const at = new Float64Array(count), size = new Uint32Array(count), start = new Float64Array(count + 1);
  const chunkCount = chunks.count(4, 8, long ? 8 : 4), runs = map.count(4, 8, 12);
  let n = 0;
  for (let r = 0; r < runs && n < count; r++) {
    const first = map.u32(8 + r * 12) - 1, each = map.u32(12 + r * 12), last = r + 1 < runs ? map.u32(20 + r * 12) - 1 : chunkCount;
    for (let c = Math.max(0, first); c < Math.min(last, chunkCount) && n < count; c++) {
      let from = long ? chunks.u64(8 + c * 8) : chunks.u32(8 + c * 4);
      for (let k = 0; k < each && n < count; k++, n++) { at[n] = from; size[n] = same || sizes.u32(12 + n * 4); from += size[n]; }
    }
  }
  let t = 0, i = 0, step = 0, even = true;
  for (let r = 0, runs = times.count(4, 8, 8); r < runs && i < n; r++) {
    const many = times.u32(8 + r * 8), delta = times.u32(12 + r * 8);
    if (step && delta !== step && i + many < n) even = false;
    for (let k = 0; k < many && i < n; k++) { start[i++] = t; t += delta; }
    step ||= delta;
  }
  while (i < n) { start[i++] = t; t += step || 1; }
  start[n] = t;
  let keys = null;
  const sync = table.find('stss');
  if (sync) {
    keys = new Uint8Array(n);
    for (let k = 0, m = sync.count(4, 8, 4); k < m; k++) { const s = sync.u32(8 + k * 4) - 1; if (s >= 0 && s < n) keys[s] = 1; }
  }
  return { count: n, at: at.subarray(0, n), size: size.subarray(0, n), start: start.subarray(0, n + 1), keys, step: even ? step : 0 };
}

// The frames as they show, after the file's edit list: `time` in seconds, `sample` the stored frame.
function schedule(s, edits, scale, movieScale) {
  const parts = [];
  for (let i = 0, n = Math.min(edits?.count(4, 8, edits.u8(0) === 1 ? 20 : 12) ?? 0, 1000), long = edits?.u8(0) === 1; i < n; i++) {
    const o = 8 + i * (long ? 20 : 12);
    parts.push({ length: (long ? edits.u64(o) : edits.u32(o)) / movieScale, from: long ? edits.s64(o + 8) : edits.s32(o + 4) });
  }
  const end = s.start[s.count] / scale;
  if (!parts.some((p) => p.from >= 0)) { parts.length = 0; parts.push({ length: end, from: 0 }); }
  const time = [], sample = [];
  let now = 0;
  for (const p of parts) {
    if (p.from < 0) { now += p.length; continue; }
    const from = p.from / scale, to = from + (p.length || end - from), slack = 0.001;
    let lo = 0, hi = s.count;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (s.start[mid + 1] / scale > from + slack) hi = mid; else lo = mid + 1; }
    for (let i = lo; i < s.count && s.start[i] / scale < to - slack && time.length < MAX_FRAMES; i++) { time.push(now + Math.max(0, s.start[i] / scale - from)); sample.push(i); }
    now += Math.min(to, Math.max(from, end)) - from;
  }
  return { time: Float64Array.from(time), sample: Uint32Array.from(sample), duration: now };
}

function palette(entry, depth) {
  const gray = depth > 32, bits = depth & 31;
  if (bits !== 8) return null;
  const out = new Uint32Array(256), put = (i, r, g, b) => { out[i] = (255 << 24 | b << 16 | g << 8 | r) >>> 0; };
  if (gray) { for (let i = 0; i < 256; i++) put(i, 255 - i, 255 - i, 255 - i); return out; }
  if (entry.u16(84) === 0) {
    for (let i = 0, n = Math.min(256, entry.u16(92) + 1); i < n; i++) put(i, entry.u8(96 + i * 8), entry.u8(98 + i * 8), entry.u8(100 + i * 8));
    return out;
  }
  const ramp = [238, 221, 187, 170, 136, 119, 85, 68, 34, 17];
  for (let i = 0; i < 215; i++) put(i, 255 - 51 * Math.floor(i / 36), 255 - 51 * (Math.floor(i / 6) % 6), 255 - 51 * (i % 6));
  for (let i = 0; i < 40; i++) { const v = ramp[i % 10], k = Math.floor(i / 10); put(215 + i, k === 0 || k === 3 ? v : 0, k === 1 || k === 3 ? v : 0, k === 2 || k === 3 ? v : 0); }
  put(255, 0, 0, 0);
  return out;
}

// Returns null when the file holds no readable video track.
export async function readMov(read, fileSize) {
  const moov = await findIndex(read, fileSize);
  if (!moov) return null;
  const movieScale = moov.find('mvhd')?.u32(moov.find('mvhd').u8(0) === 1 ? 20 : 12) || 600;
  for (const [type, trak] of moov.atoms()) {
    if (type !== 'trak') continue;
    const media = trak.find('mdia'), table = media?.find('minf', 'stbl'), entries = table?.find('stsd');
    if (media?.find('hdlr')?.code(8) !== 'vide' || !entries || entries.size < 16) continue;
    const entry = new Table(entries.bytes, entries.from + 8, Math.min(entries.to, entries.from + 8 + Math.max(16, entries.u32(8)))), codec = entry.code(4);
    const width = entry.u16(32), height = entry.u16(34), depth = entry.u16(82), head = media.find('mdhd'), scale = head?.u32(head.u8(0) === 1 ? 20 : 12) || 600;
    const s = samples(table, fileSize);
    if (!s?.count || !width || !height) continue;
    const shown = schedule(s, trak.find('edts', 'elst'), scale, movieScale);
    if (!shown.time.length) continue;
    const length = s.start[s.count] / scale;
    return {
      codec, name: NAMES[codec] ?? (codec.trim() || 'unknown'), plays: PLAYS.has(codec), prores: codec in PRORES, width, height, depth, tooLarge: width * height > MAX_PIXELS,
      fps: s.step ? scale / s.step : length > 0 ? s.count / length : 25, duration: shown.duration, frames: shown.time.length, time: shown.time, sample: shown.sample,
      at: s.at, size: s.size, keys: s.keys, palette: codec === 'rle ' ? palette(entry, depth) : null, sound: [...moov.atoms()].some(([t, a]) => t === 'trak' && a.find('mdia', 'hdlr')?.code(8) === 'soun'),
      graphics: media.find('minf', 'vmhd')?.u16(4) ?? 0,
    };
  }
  return null;
}
