// Apple ProRes 422 and 4444, after SMPTE RDD 36: every frame stands alone and is cut into slices of up to eight macroblocks.
const PROGRESSIVE = Uint8Array.of(0, 1, 8, 9, 2, 3, 10, 11, 16, 17, 24, 25, 18, 19, 26, 27, 4, 5, 12, 20, 13, 6, 7, 14, 21, 28, 29, 22, 15, 23, 30, 31, 32, 33, 40, 48, 41, 34, 35, 42, 49, 56, 57, 50, 43, 36, 37, 44, 51, 58, 59, 52, 45, 38, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63);
const INTERLACED = Uint8Array.of(0, 8, 1, 9, 16, 24, 17, 25, 2, 10, 3, 11, 18, 26, 19, 27, 32, 40, 33, 34, 41, 48, 56, 49, 42, 35, 43, 50, 57, 58, 51, 59, 4, 12, 5, 6, 13, 20, 28, 21, 14, 7, 15, 22, 29, 36, 44, 37, 30, 23, 31, 38, 45, 52, 60, 53, 46, 39, 47, 54, 61, 62, 55, 63);
const DC = Uint8Array.of(0x04, 0x28, 0x28, 0x4d, 0x4d, 0x70, 0x70);
const RUN = Uint8Array.of(0x06, 0x06, 0x05, 0x05, 0x04, 0x29, 0x29, 0x29, 0x29, 0x28, 0x28, 0x28, 0x28, 0x28, 0x28, 0x4c);
const LEVEL = Uint8Array.of(0x04, 0x0a, 0x05, 0x06, 0x04, 0x28, 0x28, 0x28, 0x28, 0x4c);

// Scale that turns the plain cosine transform below into an orthonormal one.
const SCALE = Float64Array.from({ length: 64 }, (_, i) => {
  const f = (k) => (k === 0 ? Math.SQRT1_2 : Math.cos((k * Math.PI) / 16)) / 2;
  return f(i >> 3) * f(i & 7);
});
const C2 = Math.SQRT2, R1 = 1.847759065022573, R2 = 1.0823922002923938, R3 = -2.613125929752753;
const W = new Float64Array(64);
// Inverse cosine transform (Arai, Agui and Nakajima) of the block at `o`, which is cleared.
function inverse(b, o, out, at, stride, mid, top) {
  let flat = true;
  for (let i = 1; i < 64; i++) if (b[o + i] !== 0) { flat = false; break; }
  if (flat) {
    const v = Math.round(b[o] + mid), c = v < 0 ? 0 : v > top ? top : v;
    b[o] = 0;
    for (let y = 0; y < 8; y++, at += stride) out.fill(c, at, at + 8);
    return;
  }
  for (let i = 0; i < 8; i++) {
    const p = o + i, s1 = b[p + 8], s2 = b[p + 16], s3 = b[p + 24], s4 = b[p + 32], s5 = b[p + 40], s6 = b[p + 48], s7 = b[p + 56];
    if (s1 === 0 && s2 === 0 && s3 === 0 && s4 === 0 && s5 === 0 && s6 === 0 && s7 === 0) { const v = b[p]; W[i] = W[i + 8] = W[i + 16] = W[i + 24] = W[i + 32] = W[i + 40] = W[i + 48] = W[i + 56] = v; continue; }
    const a = b[p] + s4, c = b[p] - s4, d = s2 + s6, e = (s2 - s6) * C2 - d, e0 = a + d, e3 = a - d, e1 = c + e, e2 = c - e;
    const z13 = s5 + s3, z10 = s5 - s3, z11 = s1 + s7, z12 = s1 - s7, o7 = z11 + z13, m = (z11 - z13) * C2, z5 = (z10 + z12) * R1, m0 = z5 - z12 * R2, m2 = z10 * R3 + z5, o6 = m2 - o7, o5 = m - o6, o4 = m0 - o5;
    W[i] = e0 + o7; W[i + 56] = e0 - o7; W[i + 8] = e1 + o6; W[i + 48] = e1 - o6; W[i + 16] = e2 + o5; W[i + 40] = e2 - o5; W[i + 24] = e3 + o4; W[i + 32] = e3 - o4;
  }
  b.fill(0, o, o + 64);
  mid += 0.5;
  for (let y = 0; y < 64; y += 8, at += stride) {
    const s0 = W[y] + mid, s1 = W[y + 1], s2 = W[y + 2], s3 = W[y + 3], s4 = W[y + 4], s5 = W[y + 5], s6 = W[y + 6], s7 = W[y + 7];
    const a = s0 + s4, c = s0 - s4, d = s2 + s6, e = (s2 - s6) * C2 - d, e0 = a + d, e3 = a - d, e1 = c + e, e2 = c - e;
    const z13 = s5 + s3, z10 = s5 - s3, z11 = s1 + s7, z12 = s1 - s7, o7 = z11 + z13, m = (z11 - z13) * C2, z5 = (z10 + z12) * R1, m0 = z5 - z12 * R2, m2 = z10 * R3 + z5, o6 = m2 - o7, o5 = m - o6, o4 = m0 - o5;
    let v = e0 + o7; out[at] = v < 0 ? 0 : v > top ? top : v;
    v = e1 + o6; out[at + 1] = v < 0 ? 0 : v > top ? top : v;
    v = e2 + o5; out[at + 2] = v < 0 ? 0 : v > top ? top : v;
    v = e3 + o4; out[at + 3] = v < 0 ? 0 : v > top ? top : v;
    v = e3 - o4; out[at + 4] = v < 0 ? 0 : v > top ? top : v;
    v = e2 - o5; out[at + 5] = v < 0 ? 0 : v > top ? top : v;
    v = e1 - o6; out[at + 6] = v < 0 ? 0 : v > top ? top : v;
    v = e0 - o7; out[at + 7] = v < 0 ? 0 : v > top ? top : v;
  }
}

let data = null, bit = 0, stop = 0;
// The next 32 bits from any position; zeros after the end.
const show = () => {
  const p = bit >> 3, s = bit & 7, v = data[p] << 24 | data[p + 1] << 16 | data[p + 2] << 8 | data[p + 3];
  return s ? v << s | data[p + 4] >> (8 - s) : v;
};
function word(book) {
  const v = show(), zeros = Math.clz32(v), last = book & 3, rice = book >> 5;
  if (zeros > last) {
    const exp = book >> 2 & 7, n = exp - last + (zeros << 1);
    if (n > 32 || n < 1) { bit = stop + 1; return 0; }
    bit += n;
    return (v >>> (32 - n)) - (1 << exp) + ((last + 1) << rice);
  }
  bit += zeros + 1 + rice;
  return rice ? (zeros << rice) + (v << (zeros + 1) >>> (32 - rice)) : zeros;
}

const blocks = new Float64Array(64 * 32);
// Coefficients of one component of a slice. False when the data makes no sense.
function coefficients(from, size, count, scan, scale) {
  bit = from * 8; stop = bit + size * 8;
  let code = word(0xb8), dc = (code >> 1) ^ -(code & 1), sign = 0;
  blocks[0] = dc * scale[0];
  code = 5;
  for (let i = 1; i < count; i++) {
    code = word(DC[code > 6 ? 6 : code]);
    sign = code ? sign ^ -(code & 1) : 0;
    dc += (((code + 1) >> 1) ^ sign) - sign;
    blocks[i * 64] = dc * scale[0];
  }
  const shift = 31 - Math.clz32(count), mask = count - 1, most = count * 64;
  let run = 4, level = 2, pos = mask;
  while (bit < stop) {
    const left = stop - bit;
    if (left < 32 && show() >>> (32 - left) === 0) break;
    run = word(RUN[run > 15 ? 15 : run]);
    pos += run + 1;
    if (pos >= most) return false;
    level = word(LEVEL[level > 9 ? 9 : level]) + 1;
    const negative = data[bit >> 3] >> (7 - (bit & 7)) & 1, at = scan[pos >> shift];
    bit++;
    blocks[((pos & mask) << 6) + at] = (negative ? -level : level) * scale[at];
  }
  return bit <= stop + 32;
}

const take = (n) => { const v = show() >>> (32 - n); bit += n; return v; };
function alphaSlice(from, size, bits, out, at, stride, width, rows) {
  bit = from * 8; stop = bit + size * 8;
  const mask = 2 ** bits - 1, all = width * 16, small = bits === 16 ? 7 : 4, deep = bits === 16;
  let value = mask, i = 0;
  const put = (n) => { const v = deep ? value >> 8 : value; for (; n > 0 && i < all; n--, i++) { const y = i / width | 0; if (y < rows) out[at + y * stride + i % width] = v; } };
  while (i < all && bit < stop) {
    do {
      let v;
      if (take(1)) v = take(bits); else { v = take(small); v = v & 1 ? -((v + 2) >> 1) : (v + 2) >> 1; }
      value = value + v & mask;
      put(1);
    } while (i < all && bit < stop && take(1));
    if (i >= all || bit >= stop) break;
    put(take(4) || take(11));
  }
  put(all);
}

// Decodes one frame into planes: { width, height, y, u, v, a, stride, cstride, full444, matrix } at `depth` bits.
export function decodeProres(sample, depth = 10, reuse = null) {
  if (sample.length < 36 || sample[4] !== 0x69 || sample[5] !== 0x63 || sample[6] !== 0x70 || sample[7] !== 0x66) return null;
  data = sample;
  const u16 = (o) => data[o] << 8 | data[o + 1], head = u16(8), version = u16(10), width = u16(16), height = u16(18);
  if (version > 1 || head < 20 || 8 + head > data.length || !width || !height || width * height > 8192 * 4608) return null;
  const full444 = (data[20] >> 6) === 3, mode = data[20] >> 2 & 3, alphaBits = [0, 8, 16][data[25] & 15] ?? 0, flags = data[27];
  let q = 28;
  const flat = new Uint8Array(64).fill(4), luma = flags & 2 ? data.subarray(q, q += 64) : flat, chroma = flags & 1 ? data.subarray(q, q += 64) : flat;
  if (luma.length < 64 || chroma.length < 64) return null;
  const across = (width + 15) >> 4, stride = across * 16, cstride = full444 ? stride : stride / 2, tall = ((height + 31) >> 5) * 32;
  const fits = reuse && reuse.stride === stride && reuse.tall === tall && reuse.full444 === full444 && !!reuse.a === !!alphaBits;
  const f = fits ? reuse : { stride, cstride, tall, full444, y: new Uint16Array(stride * tall), u: new Uint16Array(cstride * tall), v: new Uint16Array(cstride * tall), a: alphaBits ? new Uint8Array(stride * tall) : null };
  Object.assign(f, { width, height, matrix: data[24], depth });
  const mid = 1 << (depth - 1), top = (1 << depth) - 1, fields = mode ? 2 : 1, scan = mode ? INTERLACED : PROGRESSIVE;
  const unit = 2 ** (depth - 9) / 8, ls = new Float64Array(64), cs = new Float64Array(64);
  let at = 8 + head;
  for (let field = 0; field < fields; field++) {
    const down = field ? height >> 1 : fields === 2 ? (height + 1) >> 1 : height, line = fields === 2 ? (mode === 1 ? field : 1 - field) : 0;
    const pictureHead = data[at] >> 3, size = (u16(at + 1) << 16 >>> 0) + u16(at + 3), slices = u16(at + 5), log = data[at + 7] >> 4, rows = (fields === 2 ? (height + 31) >> 5 : (height + 15) >> 4);
    if (at + pictureHead > data.length || pictureHead < 8 || log > 3) return field ? f : null;
    let table = at + pictureHead, from = table + slices * 2, x = 0, y = 0, wide = 1 << log;
    for (let s = 0; s < slices && y < rows; s++, table += 2) {
      while (across - x < wide) wide >>= 1;
      const bytes = u16(table), end = from + bytes;
      if (bytes > 6 && end <= data.length) {
        const h = data[from] >> 3, code = Math.min(224, Math.max(1, data[from + 1])), step = code > 128 ? (code - 96) << 2 : code;
        const ySize = u16(from + 2), uSize = u16(from + 4), rest = bytes - h - ySize - uSize, vSize = h > 7 ? Math.min(rest, u16(from + 6)) : rest, aSize = rest - vSize;
        if (h >= 6 && rest >= 0) {
          for (let i = 0; i < 64; i++) { ls[i] = luma[i] * step * unit * SCALE[i]; cs[i] = chroma[i] * step * unit * SCALE[i]; }
          const skip = stride * fields, cskip = cstride * fields, row = y * 16, base = (row * fields + line) * stride + x * 16;
          const draw = (start, length, count, out, scale, place) => { if (!coefficients(start, length, count, scan, scale)) blocks.fill(0, 64, count * 64); for (let b = 0; b < count; b++) inverse(blocks, b * 64, out, place(b), out === f.y ? skip : cskip, mid, top); };
          draw(from + h, ySize, wide * 4, f.y, ls, (b) => base + (b >> 2) * 16 + (b & 1) * 8 + (b & 2 ? skip * 8 : 0));
          const cbase = (row * fields + line) * cstride + x * (full444 ? 16 : 8), place = full444 ? (b) => cbase + (b >> 2) * 16 + (b & 2 ? 8 : 0) + (b & 1 ? cskip * 8 : 0) : (b) => cbase + (b >> 1) * 8 + (b & 1 ? cskip * 8 : 0);
          draw(from + h + ySize, uSize, wide * (full444 ? 4 : 2), f.u, cs, place);
          draw(from + h + ySize + uSize, vSize, wide * (full444 ? 4 : 2), f.v, cs, place);
          if (alphaBits) { if (aSize > 0) alphaSlice(end - aSize, aSize, alphaBits, f.a, base, skip, wide * 16, Math.min(16, down - row)); else for (let r = 0; r < 16; r++) f.a.fill(255, base + r * skip, base + r * skip + wide * 16); }
        }
      }
      from = end;
      x += wide;
      if (x >= across) { x = 0; y++; wide = 1 << log; }
    }
    at += Math.max(size, pictureHead);
  }
  return f;
}

// Red and blue weights of each colour matrix.
const WEIGHTS = { 1: [0.2126, 0.0722], 5: [0.299, 0.114], 6: [0.299, 0.114], 7: [0.212, 0.087], 9: [0.2627, 0.0593] };
// Planes to RGBA words.
export function paint(f, out) {
  const { width, height, stride, cstride, full444, y: Y, u: U, v: V, a: A } = f, k = 2 ** (f.depth - 8), [kr, kb] = WEIGHTS[f.matrix] ?? WEIGHTS[height >= 720 ? 1 : 6];
  const one = 65536, c = one * 255 / 219 / k, d = one * 255 / 224 / k, black = 16 * k, mid = 128 * k, half = one / 2;
  const yc = Math.round(c), rv = Math.round(2 * (1 - kr) * d), bu = Math.round(2 * (1 - kb) * d), gu = Math.round(2 * kb * (1 - kb) / (1 - kr - kb) * d), gv = Math.round(2 * kr * (1 - kr) / (1 - kr - kb) * d);
  for (let row = 0, o = 0; row < height; row++) {
    const p = row * stride, q = row * cstride, last = cstride - 1;
    for (let x = 0; x < width; x++, o++) {
      let u, v;
      if (full444) { u = U[q + x] - mid; v = V[q + x] - mid; }
      else {
        const i = x >> 1;
        if (x & 1) { const j = q + (i < last && x + 1 < width ? i + 1 : i); u = (U[q + i] + U[j]) / 2 - mid; v = (V[q + i] + V[j]) / 2 - mid; } else { u = U[q + i] - mid; v = V[q + i] - mid; }
      }
      const l = (Y[p + x] - black) * yc + half;
      let r = (l + v * rv) >> 16, g = (l - u * gu - v * gv) >> 16, b = (l + u * bu) >> 16;
      if ((r | g | b) & ~255) { r = r < 0 ? 0 : r > 255 ? 255 : r; g = g < 0 ? 0 : g > 255 ? 255 : g; b = b < 0 ? 0 : b > 255 ? 255 : b; }
      out[o] = (A ? A[p + x] : 255) << 24 | b << 16 | g << 8 | r;
    }
  }
}
