// MP4 writer for one H.264 track and an optional AAC or Opus track. The index is placed before the media (fast start).
const bytes = (...parts) => {
  const list = parts.flat(Infinity).map((p) => (typeof p === 'number' ? [p] : typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p));
  const out = new Uint8Array(list.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of list) { out.set(p, at); at += p.length; }
  return out;
};
const u16 = (n) => new Uint8Array([n >> 8, n]);
const u24 = (n) => new Uint8Array([n >> 16, n >> 8, n]);
const u32 = (n) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n); return b; };
const table = (rows) => {
  const b = new Uint8Array(rows.length * 4), v = new DataView(b.buffer);
  rows.forEach((n, i) => v.setUint32(i * 4, n));
  return b;
};
const box = (type, ...body) => { const b = bytes(...body); return bytes(u32(b.length + 8), type, b); };
const full = (type, version, flags, ...body) => box(type, version, u24(flags), ...body);
const zeros = (n) => new Uint8Array(n);
const MATRIX = table([0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000]);
const PRIMARIES = { bt709: 1, bt470bg: 5, smpte170m: 6, bt2020: 9, smpte432: 12 };
const TRANSFER = { bt709: 1, smpte170m: 6, linear: 8, 'iec61966-2-1': 13, pq: 16, hlg: 18 };
const COEFFICIENTS = { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6, 'bt2020-ncl': 9 };

const runs = (values) => {
  const out = [];
  for (const v of values) { const last = out[out.length - 1]; if (last && last[1] === v) last[0]++; else out.push([1, v]); }
  return out;
};

class Track {
  constructor() { this.sizes = []; this.durations = []; this.offsets = []; this.groups = []; }
  add(size, duration) { this.sizes.push(size); this.durations.push(duration); }
  get length() { return this.durations.reduce((a, b) => a + b, 0); }
  tables(base, extra = []) {
    const stts = runs(this.durations), stsc = [];
    this.groups.forEach((n, i) => { if (!i || this.groups[i - 1] !== n) stsc.push(i + 1, n, 1); });
    return [
      full('stts', 0, 0, u32(stts.length), table(stts.flat())), extra,
      full('stsc', 0, 0, u32(stsc.length / 3), table(stsc)),
      full('stsz', 0, 0, u32(0), u32(this.sizes.length), table(this.sizes)),
      full('stco', 0, 0, u32(this.offsets.length), table(this.offsets.map((o) => o + base))),
    ];
  }
}

const trak = ({ id, volume, width, height, duration, edit, timescale, mediaDuration, handler, header, entry, tables }) => box('trak',
  full('tkhd', 0, 3, u32(0), u32(0), u32(id), u32(0), u32(duration), zeros(8), u16(0), u16(volume ? 1 : 0), u16(volume), u16(0), MATRIX, u32(width * 65536), u32(height * 65536)),
  edit === null ? [] : box('edts', full('elst', 0, 0, u32(1), u32(duration), u32(edit), u16(1), u16(0))),
  box('mdia',
    full('mdhd', 0, 0, u32(0), u32(0), u32(timescale), u32(mediaDuration), u16(0x55c4), u16(0)),
    full('hdlr', 0, 0, u32(0), handler, zeros(12), handler === 'vide' ? 'Video' : 'Sound', 0),
    box('minf', header, box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
      box('stbl', full('stsd', 0, 0, u32(1), entry), tables))));

const FOLD = 8 << 20;

export class Mp4Writer {
  // video: { width, height, timescale, delta, groupFrames }. `delta` is one frame in timescale units.
  constructor(video) {
    this.video = video;
    this.v = new Track(); this.a = new Track();
    this.shifts = []; this.keys = [];
    this.blobs = []; this.pending = []; this.held = 0; this.position = 0;
    this.run = 0; this.runStart = 0; this.audio = null; this.next = 0;
  }

  // Samples are whole encoded packets that already exist, so they can be interleaved while video arrives.
  // audio: { codec: 'aac' | 'opus', sampleRate, channels, description, skip, bitrate, samples: [{ data, duration }] }
  setAudio(audio) { this.audio = audio; }

  write(data) {
    this.pending.push(data); this.held += data.length; this.position += data.length;
    if (this.held > FOLD) this.fold();
  }
  fold() {
    if (this.pending.length) this.blobs.push(new Blob(this.pending));
    this.pending = []; this.held = 0;
  }

  // `frame` is the display index. Packets arrive in decode order.
  addVideo(data, frame, key) {
    if (!this.run) this.runStart = this.position;
    this.shifts.push((frame - this.v.sizes.length) * this.video.delta);
    this.v.add(data.length, this.video.delta);
    if (key) this.keys.push(this.v.sizes.length);
    this.write(data);
    if (++this.run >= this.video.groupFrames) this.endGroup();
  }
  endGroup(last = false) {
    if (this.run) { this.v.offsets.push(this.runStart); this.v.groups.push(this.run); this.run = 0; }
    if (!this.audio) return;
    const until = last ? Infinity : (this.v.sizes.length * this.video.delta / this.video.timescale) * this.audio.sampleRate;
    const start = this.position, from = this.next;
    let time = this.audioTime ?? 0;
    while (this.next < this.audio.samples.length && time < until) {
      const s = this.audio.samples[this.next++];
      this.a.add(s.data.length, s.duration); time += s.duration; this.write(s.data);
    }
    this.audioTime = time;
    if (this.next > from) { this.a.offsets.push(start); this.a.groups.push(this.next - from); }
  }

  videoEntry({ description, colorSpace: c }) {
    const { width, height } = this.video;
    return box('avc1', zeros(6), u16(1), zeros(16), u16(width), u16(height), u32(0x480000), u32(0x480000), u32(0), u16(1), zeros(32), u16(24), u16(0xffff),
      box('avcC', description),
      box('colr', 'nclx', u16(PRIMARIES[c?.primaries] ?? 1), u16(TRANSFER[c?.transfer] ?? 1), u16(COEFFICIENTS[c?.matrix] ?? 1), c?.fullRange ? 0x80 : 0),
      box('pasp', u32(1), u32(1)));
  }
  audioEntry({ codec, channels, sampleRate, description, bitrate, skip }) {
    const head = [zeros(6), u16(1), zeros(8), u16(channels), u16(16), zeros(4), u32(sampleRate * 65536)];
    if (codec === 'opus') return box('Opus', head, box('dOps', 0, channels, u16(skip), u32(sampleRate), u16(0), 0));
    const tag = (id, ...body) => { const b = bytes(...body); return bytes(id, 0x80, 0x80, 0x80, b.length, b); };
    return box('mp4a', head, full('esds', 0, 0, tag(3, u16(0), 0,
      tag(4, 0x40, 0x15, u24(0), u32(bitrate), u32(bitrate), tag(5, description)), tag(6, 2))));
  }

  finish(config) {
    this.endGroup(true); this.fold();
    const { width, height, timescale } = this.video, duration = this.v.length;
    const low = this.shifts.reduce((a, b) => Math.min(a, b), 0), reordered = this.shifts.some((s) => s);
    const stss = full('stss', 0, 0, u32(this.keys.length), table(this.keys));
    const shifts = runs(this.shifts.map((s) => s - low));
    const ctts = reordered ? full('ctts', 0, 0, u32(shifts.length), table(shifts.flat())) : [];
    const ftyp = box('ftyp', 'isom', u32(512), 'isomiso2avc1mp41');
    const build = (base) => box('moov',
      full('mvhd', 0, 0, u32(0), u32(0), u32(timescale), u32(duration), u32(0x10000), u16(0x100), zeros(10), MATRIX, zeros(24), u32(3)),
      trak({ id: 1, volume: 0, width, height, duration, edit: reordered ? -low : null, timescale, mediaDuration: duration, handler: 'vide',
        header: full('vmhd', 0, 1, zeros(8)), entry: this.videoEntry(config), tables: this.v.tables(base, [ctts, stss]) }),
      this.audio ? trak({ id: 2, volume: 0x100, width: 0, height: 0, duration, edit: this.audio.skip, timescale: this.audio.sampleRate, mediaDuration: this.a.length, handler: 'soun',
        header: full('smhd', 0, 0, zeros(4)), entry: this.audioEntry(this.audio), tables: this.a.tables(base) }) : []);
    const base = ftyp.length + build(0).length + 8;
    if (base + this.position > 0xffffffff) throw new Error('The video is larger than 4 GB');
    return new Blob([ftyp, build(base), u32(this.position + 8), 'mdat', ...this.blobs], { type: 'video/mp4' });
  }
}
