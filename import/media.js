import { sliceOf, toBytes, viewOf } from './zip.js';
import { describeMov } from './mov/index.js';

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', flac: 'audio/flac' };
const OTHER = { tif: 'image', tiff: 'image', tga: 'image', exr: 'image', dpx: 'image', heic: 'image', psd: 'image', psb: 'image', ai: 'image', eps: 'image', pdf: 'image', avi: 'video', mxf: 'video', mkv: 'video', wmv: 'video', flv: 'video', mts: 'video', m2ts: 'video', mpg: 'video', mpeg: 'video', r3d: 'video', aif: 'audio', aiff: 'audio', wma: 'audio' };
const PRORES = /^(apcn|apcs|apco|apch|ap4h|ap4x)$/;
const CODECS = { 'rle ': 'Animation', AVdn: 'DNxHD', AVdh: 'DNxHR', CFHD: 'CineForm', Hap1: 'HAP', Hap5: 'HAP', HapY: 'HAP', mjpa: 'Motion JPEG', 'jpeg': 'Photo JPEG', 'png ': 'PNG', v210: 'uncompressed', '2vuy': 'uncompressed', mp4v: 'MPEG-4 Part 2' };

export const baseName = (p) => String(p ?? '').replace(/\\/g, '/').split('/').at(-1);
export const extOf = (n) => /\.([a-z0-9]{1,8})$/i.exec(baseName(n))?.[1].toLowerCase() ?? '';
export const stemOf = (n) => { const b = baseName(n), e = extOf(b); return e ? b.slice(0, -e.length - 1) : b; };
export const mimeOf = (n) => MIME[extOf(n)] ?? '';
export const mediaKind = (n) => { const e = extOf(n); return MIME[e]?.split('/')[0] ?? OTHER[e] ?? null; };

function imageSize(b, ext) {
  const v = viewOf(b);
  if (b.length > 24 && v.getUint32(0) === 0x89504e47) return { width: v.getUint32(16), height: v.getUint32(20), type: 'image/png' };
  if (b.length > 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return { width: v.getUint16(6, true), height: v.getUint16(8, true), type: 'image/gif' };
  if (b.length > 26 && b[0] === 0x42 && b[1] === 0x4d) return { width: v.getInt32(18, true), height: Math.abs(v.getInt32(22, true)), type: 'image/bmp' };
  if (b.length > 30 && v.getUint32(0) === 0x52494646 && v.getUint32(8) === 0x57454250) {
    const kind = String.fromCharCode(...b.subarray(12, 16)), type = 'image/webp';
    if (kind === 'VP8X') return { width: 1 + (v.getUint32(24, true) & 0xffffff), height: 1 + (v.getUint32(26, true) >>> 8), type };
    if (kind === 'VP8L') { const n = v.getUint32(21, true); return { width: 1 + (n & 0x3fff), height: 1 + ((n >> 14) & 0x3fff), type }; }
    return { width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff, type };
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let turned = false;
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1], len = v.getUint16(i + 2);
      if (m === 0xff) { i++; continue; }
      if (m === 1 || (m >= 0xd0 && m <= 0xd9)) { i += 2; continue; }
      if (m === 0xe1 && i + 32 < b.length && v.getUint32(i + 4) === 0x45786966) {
        const base = i + 10, le = b[base] === 0x49, at = base + v.getUint32(base + 4, le);
        if (at + 2 < b.length) for (let n = v.getUint16(at, le), k = 0; k < Math.min(n, 64) && at + 14 + k * 12 < b.length; k++) if (v.getUint16(at + 2 + k * 12, le) === 0x112) turned = v.getUint16(at + 10 + k * 12, le) > 4;
      }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) { const h = v.getUint16(i + 5), w = v.getUint16(i + 7); return { width: turned ? h : w, height: turned ? w : h, type: 'image/jpeg' }; }
      i += 2 + len;
    }
    return { type: 'image/jpeg' };
  }
  if (ext === 'svg') {
    const s = new TextDecoder().decode(b.subarray(0, 4096)), tag = /<svg\b[^>]*>/i.exec(s)?.[0] ?? '', box = /viewBox\s*=\s*["']([^"']+)/i.exec(tag)?.[1].trim().split(/[\s,]+/).map(Number);
    const n = (k) => parseFloat(new RegExp(`\\s${k}\\s*=\\s*["']([\\d.]+)(?:px)?["']`, 'i').exec(tag)?.[1]);
    return { width: n('width') || box?.[2], height: n('height') || box?.[3], type: 'image/svg+xml' };
  }
  return null;
}

async function* atoms(source, from, to, most = 4000) {
  for (let at = from, n = 0; at + 8 <= to && n < most; n++) {
    const h = await sliceOf(source, at, at + 16); if (h.length < 8) return;
    const v = viewOf(h), type = String.fromCharCode(h[4], h[5], h[6], h[7]); let size = v.getUint32(0), head = 8;
    if (size === 1 && h.length === 16) { size = Number(v.getBigUint64(8)); head = 16; } else if (size === 0) size = to - at;
    if (size < head) return;
    yield { type, from: at + head, to: Math.min(to, at + size) };
    at += size;
  }
}
async function movie(source) {
  const size = source.size ?? source.length, out = { codecs: [] };
  for await (const a of atoms(source, 0, size)) {
    if (a.type !== 'moov' || a.to - a.from > 128e6) continue;
    const m = await sliceOf(source, a.from, a.to), v = viewOf(m);
    for await (const b of atoms(m, 0, m.length)) {
      if (b.type === 'mvhd') { const long = m[b.from] === 1, scale = v.getUint32(b.from + (long ? 20 : 12)); out.duration = (long ? Number(v.getBigUint64(b.from + 24)) : v.getUint32(b.from + 16)) / (scale || 1); }
      if (b.type !== 'trak') continue;
      const t = {};
      const walk = async (from, to, depth) => {
        for await (const c of atoms(m, from, to)) {
          if (c.type === 'tkhd' && c.to - c.from >= 80) { t.width = Math.round(v.getUint32(c.to - 8) / 65536); t.height = Math.round(v.getUint32(c.to - 4) / 65536); const turn = v.getInt32(c.to - 40); if (Math.abs(turn) === 65536) [t.width, t.height] = [t.height, t.width]; }
          else if (c.type === 'hdlr') t.kind ??= String.fromCharCode(...m.subarray(c.from + 8, c.from + 12));
          else if (c.type === 'stsd') t.codec = String.fromCharCode(...m.subarray(c.from + 12, c.from + 16));
          else if (c.type === 'stts') { const n = v.getUint32(c.from + 4); let frames = 0; for (let i = 0; i < Math.min(n, 1e5) && c.from + 16 + i * 8 <= c.to; i++) frames += v.getUint32(c.from + 8 + i * 8); t.frames = frames; }
          else if (depth < 4 && /^(mdia|minf|stbl)$/.test(c.type)) await walk(c.from, c.to, depth + 1);
        }
      };
      await walk(b.from, b.to, 0);
      if (t.kind === 'vide' && !out.video) { out.video = t; out.width = t.width; out.height = t.height; }
      if (t.kind === 'soun') out.audio = true;
    }
  }
  if (out.video?.frames && out.duration) out.fps = Math.round((out.video.frames / out.duration) * 1000) / 1000;
  return out;
}

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
export async function encodePng(width, height, rgba) {
  const raw = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  const packed = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const chunk = (type, data) => {
    const b = new Uint8Array(12 + data.length), v = viewOf(b); let c = -1;
    v.setUint32(0, data.length); for (let i = 0; i < 4; i++) b[4 + i] = type.charCodeAt(i); b.set(data, 8);
    for (let i = 4; i < 8 + data.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8);
    v.setUint32(8 + data.length, (c ^ -1) >>> 0); return b;
  };
  const head = new Uint8Array(13); viewOf(head).setUint32(0, width); viewOf(head).setUint32(4, height); head.set([8, 6, 0, 0, 0], 8);
  return new Blob([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk('IHDR', head), chunk('IDAT', packed), chunk('IEND', new Uint8Array(0))], { type: 'image/png' });
}

// Reads the flattened picture Photoshop stores at the end of a PSD. Returns null when there is none we can read.
export async function readPsd(bytes) {
  const b = await toBytes(bytes), v = viewOf(b);
  if (b.length < 40 || v.getUint32(0) !== 0x38425053) return null;
  const big = v.getUint16(4) === 2, channels = v.getUint16(12), height = v.getUint32(14), width = v.getUint32(18), depth = v.getUint16(22), mode = v.getUint16(24);
  if (!width || !height || width * height > 80e6 || (depth !== 8 && depth !== 16) || ![1, 3, 4].includes(mode) || channels > 56) return null;
  let at = 26; at += 4 + v.getUint32(at); if (at + 4 > b.length) return null;
  at += 4 + v.getUint32(at); if (at + 8 > b.length) return null;
  const layers = big ? Number(v.getBigUint64(at)) : v.getUint32(at), n = big ? 8 : 4;
  const clear = layers > 6 && at + n * 2 + 2 <= b.length && v.getInt16(at + n * 2) < 0;
  at += n + layers; if (at + 2 > b.length) return null;
  const packed = v.getUint16(at); at += 2; if (packed > 1) return null;
  const base = mode === 3 ? 3 : mode === 4 ? 4 : 1, want = Math.min(channels, base + (clear ? 1 : 0)), step = depth / 8;
  if (channels < base) return null;
  const planes = [], row = width * step;
  if (packed === 0) {
    if (at + row * height * want > b.length) return null;
    for (let c = 0; c < want; c++) { const p = new Uint8Array(width * height); for (let i = 0, s = at + c * row * height; i < p.length; i++) p[i] = b[s + i * step]; planes.push(p); }
  } else {
    if (depth !== 8) return null;
    const w = big ? 4 : 2, counts = at; let from = at + channels * height * w; if (from > b.length) return null;
    for (let c = 0; c < want; c++) {
      const p = new Uint8Array(width * height);
      for (let y = 0; y < height; y++) {
        const len = big ? v.getUint32(counts + (c * height + y) * 4) : v.getUint16(counts + (c * height + y) * 2), end = Math.min(b.length, from + len); let o = y * width; const stop = o + width;
        while (from < end && o < stop) { const k = (b[from++] << 24) >> 24; if (k >= 0) { for (let i = 0; i <= k && o < stop && from < end; i++) p[o++] = b[from++]; } else if (k > -128) { const x = b[from++]; for (let i = 0; i <= -k && o < stop; i++) p[o++] = x; } }
        from = end;
      }
      planes.push(p);
    }
  }
  const skip = Math.max(1, Math.ceil(Math.max(width, height) / 4096)), W = Math.ceil(width / skip), H = Math.ceil(height / skip), out = new Uint8Array(W * H * 4);
  for (let y = 0, o = 0; y < H; y++) for (let x = 0; x < W; x++, o += 4) {
    const i = y * skip * width + x * skip;
    if (mode === 4) { const k = planes[3][i] / 255; for (let c = 0; c < 3; c++) out[o + c] = planes[c][i] * k; } else for (let c = 0; c < 3; c++) out[o + c] = planes[mode === 1 ? 0 : c][i];
    out[o + 3] = want > base ? planes[base][i] : 255;
  }
  return { width, height, blob: await encodePng(W, H, out) };
}

const AS_PNG = 'Save it as a PNG or JPEG and drop that here.', AS_MP4 = 'Export it as an MP4 (H.264), or as WebM if it has a transparent background, and drop that here.';
// Says what the browser can do with a file: { ok, blob, type, width, height, duration, codec } or { ok: false, why, hint }.
export async function inspectMedia(blob, name) {
  const ext = extOf(name), kind = mediaKind(name), size = blob.size ?? blob.length;
  if (!size) return { ok: false, kind, why: 'the file is empty', hint: '' };
  if (ext === 'psd' || ext === 'psb') {
    const p = size < 400e6 ? await readPsd(blob).catch(() => null) : null;
    return p ? { ok: true, kind: 'image', blob: p.blob, type: 'image/png', width: p.width, height: p.height, flattened: true } : { ok: false, kind, why: 'this Photoshop file holds no flattened picture', hint: AS_PNG };
  }
  const as = (type) => (blob instanceof Blob ? (blob.type === type ? blob : blob.slice(0, size, type)) : new Blob([blob], { type }));
  if (kind === 'image') {
    const info = imageSize(await sliceOf(blob, 0, 512e3), ext);
    const type = info?.type ?? MIME[ext];
    if (!type) return { ok: false, kind, why: `browsers cannot show ${ext.toUpperCase()} pictures`, hint: AS_PNG };
    if (!info && ext !== 'avif') return { ok: false, kind, why: 'the picture is damaged', hint: AS_PNG };
    return { ok: true, kind, blob: as(type), type, width: info?.width || undefined, height: info?.height || undefined };
  }
  if (kind === 'video') {
    if (!['mp4', 'm4v', 'mov'].includes(ext)) return ext === 'webm' ? { ok: true, kind, blob: as('video/webm'), type: 'video/webm' } : { ok: false, kind, why: `browsers cannot play ${ext.toUpperCase()} video`, hint: AS_MP4 };
    const m = await movie(blob).catch(() => null);
    if (!m || (!m.video && !m.audio)) return { ok: false, kind, why: 'the video is damaged or incomplete', hint: AS_MP4 };
    const info = { width: m.width, height: m.height, duration: m.duration, fps: m.fps };
    if (!m.video) return { ok: true, kind: 'audio', blob: as('audio/mp4'), type: 'audio/mp4', ...info };
    const c = m.video.codec;
    if (PRORES.test(c) || CODECS[c]) {
      const own = await describeMov(as('video/quicktime'));
      if (own?.decodes) return { ok: true, kind: 'film', decoder: 'mov', blob: as('video/quicktime'), type: 'video/quicktime', codec: c, audio: own.sound, width: own.width, height: own.height, duration: own.duration, fps: own.fps, ...(own.alpha && { alpha: true }) };
    }
    if (PRORES.test(c) || CODECS[c]) return { ok: false, kind, why: `browsers cannot play ${PRORES.test(c) ? 'ProRes' : CODECS[c]} video`, hint: AS_MP4, ...info, codec: c };
    return { ok: true, kind, blob: as('video/mp4'), type: 'video/mp4', codec: c, audio: m.audio, ...info };
  }
  if (kind === 'audio') {
    if (!MIME[ext]) return { ok: false, kind, why: `browsers cannot play ${ext.toUpperCase()} sound`, hint: 'Save it as MP3, M4A or WAV and drop that here.' };
    const info = { type: MIME[ext] };
    if (ext === 'm4a') info.duration = (await movie(blob).catch(() => null))?.duration;
    if (ext === 'wav') {
      const h = await sliceOf(blob, 0, 4096), v = viewOf(h); let rate = 0;
      if (h.length > 44 && v.getUint32(0) === 0x52494646) for (let i = 12; i + 16 < h.length;) { const id = v.getUint32(i), len = v.getUint32(i + 4, true); if (id === 0x666d7420) rate = v.getUint32(i + 16, true); if (id === 0x64617461) { if (rate) info.duration = Math.min(len, size) / rate; break; } i += 8 + len + (len & 1); }
    }
    return { ok: true, kind, blob: as(info.type), ...info };
  }
  return { ok: false, kind: null, why: 'this kind of file cannot be shown in a browser', hint: '' };
}

const fold = (s) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const loose = (s) => fold(s).replace(/(?:[\s_-]*(?:copy|kopie|copie|copia))+[\s_-]*\d*$/, '').replace(/\s*\(\d+\)$/, '').replace(/[^\p{L}\p{N}]+/gu, '');
const folders = (p) => fold(String(p ?? '').replace(/\\/g, '/')).split('/').slice(0, -1).filter(Boolean).reverse();
const sameFolders = (a, b) => { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n++; return n; };
const swaps = (want, got) => want === got || (want === 'psd' && got === 'image') || (want === 'ai' && got === 'image') || (want === 'image' && got === 'video') || (want === 'video' && got === 'image') || want === 'other';

// Finds the file for one asset among what the person gave. A file may stand in for several assets.
export function findFile(asset, files) {
  if (!asset.file && !asset.path) return null;
  const name = baseName(asset.file || asset.path), ext = extOf(name), exact = fold(name), stem = fold(stemOf(name)), soft = loose(stemOf(name)), dirs = folders(asset.path);
  let best = null, top = 0;
  for (const f of files) {
    const kind = mediaKind(f.name); if (!kind) continue;
    const other = extOf(f.name), wants = mediaKind(name) ?? asset.kind;
    if (!swaps(wants, kind)) continue;
    if (f.asset != null && f.asset === asset.id) return f;
    let score = fold(f.name) === exact ? 100 : fold(stemOf(f.name)) === stem ? 70 : soft && loose(stemOf(f.name)) === soft ? 45 : 0;
    if (!score) continue;
    if (score < 100) score += other === ext ? 8 : wants === kind ? 5 : 0;
    if (score < 100 && !mimeOf(f.name)) score -= 4;
    score += Math.min(6, sameFolders(dirs, folders(f.path ?? f.name))) * 3;
    if (score > top) { best = f; top = score; }
  }
  return best;
}
// Finds the numbered pictures of an image sequence, in order.
export function findSequence(asset, files) {
  const name = baseName(asset.file || asset.path), m = /^(.*?)(?:\[(\d+)-(\d+)\]|#+|%0?\d*d|\{\d+-\d+\}|(\d+))(\D*?)(\.[a-z0-9]+)?$/i.exec(name);
  const lead = m ? fold(m[1]) : fold(stemOf(name)), tail = m ? fold(m[5] ?? '') : '', ext = extOf(name), num = (v, d) => (Number.isFinite(v) ? v : d), lo = m?.[2] ? Number(m[2]) : num(asset.first, -Infinity), hi = m?.[3] ? Number(m[3]) : num(asset.last, Infinity);
  const dirs = folders(asset.path), sets = new Map();
  for (const f of files) {
    if (mediaKind(f.name) !== 'image' || (ext && extOf(f.name) !== ext && !(ext === 'jpeg' && extOf(f.name) === 'jpg'))) continue;
    const s = fold(stemOf(f.name)); if (!s.startsWith(lead) || !s.endsWith(tail)) continue;
    const digits = s.slice(lead.length, s.length - tail.length); if (!/^\d+$/.test(digits)) continue;
    const no = Number(digits); if (no < lo || no > hi) continue;
    const dir = (f.path ?? '').split('/').slice(0, -1).join('/'); if (!sets.has(dir)) sets.set(dir, []);
    sets.get(dir).push({ no, f });
  }
  const list = [...sets].sort((a, b) => sameFolders(dirs, folders(`${b[0]}/x`)) - sameFolders(dirs, folders(`${a[0]}/x`)) || b[1].length - a[1].length)[0]?.[1];
  return list ? list.sort((a, b) => a.no - b.no).map((x) => x.f) : [];
}

// Matches files to the project's footage. `files` are { name, path, size, blob() }.
// Returns { media: { [assetId]: {...} }, missing: [assetId], blocked: [{ asset, name, why, hint }], unused: [file] }.
export async function matchMedia(assets, files, { onFile, signal } = {}) {
  const media = {}, missing = [], blocked = [], used = new Set(), seen = new Map();
  const wanted = assets.filter((a) => !['solid'].includes(a.kind) && (a.file || a.path));
  let done = 0;
  for (const asset of wanted) {
    signal?.throwIfAborted();
    const frames = asset.kind === 'sequence' ? findSequence(asset, files) : [];
    const f = frames[0] ?? findFile(asset, files);
    onFile?.(++done, wanted.length);
    if (!f) { missing.push(asset.id); continue; }
    for (const x of frames.length ? frames : [f]) used.add(x);
    if (!seen.has(f)) seen.set(f, (async () => { try { return await inspectMedia(await f.blob(), f.name); } catch (e) { return { ok: false, why: String(e.message).replace(/\.$/, ''), hint: e.hint ?? '' }; } })());
    const info = await seen.get(f);
    if (!info.ok) { blocked.push({ asset: asset.id, name: f.name, why: info.why, hint: info.hint }); continue; }
    const { ok, why, hint, ...rest } = info;
    media[asset.id] = { ...rest, name: f.name };
    if (frames.length > 1) { const all = []; for (const x of frames) try { all.push((await inspectMedia(await x.blob(), x.name)).blob ?? null); } catch { all.push(null); } media[asset.id].frames = all.map((b, i) => b ?? all.find(Boolean)); }
  }
  return { media, missing, blocked, unused: files.filter((f) => !used.has(f)) };
}
