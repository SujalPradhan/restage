import { decodeProres, paint } from './prores.js';
import { decodeRle } from './rle.js';

const AHEAD = 3e6, NEAR = 8;
const PICTURES = { 'png ': 'image/png', jpeg: 'image/jpeg' };

// Reads ranges of a file, keeping the last stretch so that neighbouring frames come from one read.
export function reader(blob) {
  let from = 0, bytes = new Uint8Array(0);
  return async (a, b) => {
    b = Math.min(b, blob.size);
    if (a >= b) return new Uint8Array(0);
    if (a < from || b > from + bytes.length) {
      const got = new Uint8Array(await blob.slice(a, Math.min(blob.size, Math.max(b, a + AHEAD))).arrayBuffer());
      from = a; bytes = got;
    }
    return bytes.subarray(a - from, b - from);
  };
}

// Whether this module can decode a file.
export const decodes = (mov) => !mov.tooLarge && (mov.prores || mov.codec in PICTURES || (mov.codec === 'rle ' && [16, 24, 32, 8, 40].includes(mov.depth)));
// Whether its frames carry an alpha channel.
export async function hasAlpha(blob, mov) {
  if (!mov.prores) return mov.depth === 32 && mov.codec !== 'jpeg';
  const head = new Uint8Array(await blob.slice(mov.at[0], mov.at[0] + 28).arrayBuffer());
  return [1, 2].includes(head[25] & 15);
}

// Every ProRes frame stands alone.
function createProres(blob, mov) {
  const read = reader(blob), pixels = new Uint32Array(mov.width * mov.height);
  let planes = null, now = -1;
  return {
    pixels,
    async decode(n) {
      if (n === now) return pixels;
      now = -1;
      const f = decodeProres(await read(mov.at[n], mov.at[n] + mov.size[n]), 10, planes);
      if (!f || f.width !== mov.width || f.height !== mov.height) throw new Error('damaged frame');
      planes = f;
      paint(f, pixels);
      now = n;
      return pixels;
    },
  };
}

// Width and height a PNG or JPEG states.
function stated(b) {
  const u16 = (o) => b[o] << 8 | b[o + 1];
  if (b[0] === 0x89) return [u16(16) * 65536 + u16(18), u16(20) * 65536 + u16(22)];
  if (b[0] !== 0xff || b[1] !== 0xd8) return [0, 0];
  for (let o = 2; o + 9 < b.length;) {
    if (b[o] !== 0xff) { o++; continue; }
    const m = b[o + 1];
    if (m === 0xff || m === 0 || (m >= 0xd0 && m <= 0xd8)) { o += m === 0xff ? 1 : 2; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [u16(o + 7), u16(o + 5)];
    o += 2 + Math.max(2, u16(o + 2));
  }
  return [0, 0];
}

// Frames stored as PNG or JPEG, decoded by the browser.
function createStored(blob, mov) {
  const read = reader(blob), { width, height } = mov;
  const bitmap = async (n) => {
    const bytes = await read(mov.at[n], mov.at[n] + mov.size[n]), [w, h] = stated(bytes);
    if (w !== width || h !== height) throw new Error('damaged frame');
    return createImageBitmap(new Blob([bytes], { type: PICTURES[mov.codec] }), { colorSpaceConversion: 'none' });
  };
  let pen = null;
  return {
    bitmap,
    async decode(n) {
      pen ??= new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
      const b = await bitmap(n);
      pen.clearRect(0, 0, width, height);
      pen.drawImage(b, 0, 0);
      b.close();
      return new Uint32Array(pen.getImageData(0, 0, width, height).data.buffer);
    },
  };
}

// Decodes stored frames in any order into RGBA. One call at a time.
export function createFrames(blob, mov) {
  return mov.prores ? createProres(blob, mov) : mov.codec in PICTURES ? createStored(blob, mov) : createAnimation(blob, mov);
}

function createAnimation(blob, mov) {
  const read = reader(blob), { width, height, depth, at, size, keys, palette } = mov, all = width * height;
  const pixels = new Uint32Array(all), blank = (depth & 31 || 32) === 32 ? 0 : 0xff000000, whole = new Uint8Array(at.length);
  let now = -1;
  const step = async (n) => {
    if (decodeRle(await read(at[n], at[n] + size[n]), pixels, width, height, depth, palette) >= all) whole[n] = 1;
    return whole[n];
  };
  const anchor = (n) => { while (n > 0 && !whole[n] && !keys?.[n]) n--; return n; };
  return {
    pixels,
    async decode(n) {
      if (n === now) return pixels;
      const from = now, known = anchor(n);
      now = -1;
      if (from >= 0 && from < n && (n - from <= NEAR || known <= from)) {
        for (let i = from + 1; i <= n; i++) await step(i);
        now = n;
        return pixels;
      }
      // Starts at the nearest frame that may stand alone, and further back each time it turns out not to.
      let start = whole[known] || keys ? known : n;
      for (let back = 1; ; back *= 2) {
        let sound = start === 0;
        pixels.fill(blank);
        for (let i = start; i <= n; i++) if (await step(i)) sound = true;
        if (sound) break;
        start = Math.max(0, start - back);
        if (keys) start = anchor(start);
      }
      now = n;
      return pixels;
    },
  };
}

// Edges mixed with black already hold no colour above their alpha, give or take the losses of the codec.
function mixed(pixels, slack, tally) {
  for (let i = 0; i < pixels.length; i++) {
    const v = pixels[i], a = v >>> 24;
    if (a === 0 || a === 255) continue;
    tally.edge++;
    if ((v & 255) > a + slack || (v >> 8 & 255) > a + slack || (v >> 16 & 255) > a + slack) tally.over++;
  }
}

// Divides the colour by its alpha again.
function unmix(from, to) {
  for (let i = 0; i < from.length; i++) {
    const v = from[i], a = v >>> 24;
    if (a === 255 || a === 0) { to[i] = v; continue; }
    const k = 255 / a, r = (v & 255) * k + 0.5, g = (v >> 8 & 255) * k + 0.5, b = (v >> 16 & 255) * k + 0.5;
    to[i] = a << 24 | (b > 255 ? 255 : b) << 16 | (g > 255 ? 255 : g) << 8 | (r > 255 ? 255 : r);
  }
}

// Frames as pictures with straight alpha. `alpha` says how the file keeps it: straight, premultiplied, ignore, or nothing to find out.
export function createPictures(blob, mov, alpha) {
  const frames = createFrames(blob, mov), { width, height } = mov, slack = mov.prores ? 12 : 2;
  let mode = mov.alpha ? alpha : 'straight', out = null;
  return async (n) => {
    if (!mode) {
      const tally = { edge: 0, over: 0 }, last = mov.at.length - 1;
      for (const k of new Set([0, last >> 2, last >> 1, last])) mixed(await frames.decode(k), slack, tally);
      mode = tally.edge && tally.over <= tally.edge * (mov.prores ? 0.02 : 0.001) ? 'premultiplied' : 'straight';
    }
    if (frames.bitmap && mode === 'straight') return frames.bitmap(n);
    let pixels = await frames.decode(n);
    if (mode !== 'straight') {
      out ??= new Uint32Array(pixels.length);
      if (mode === 'premultiplied') unmix(pixels, out); else for (let i = 0; i < out.length; i++) out[i] = pixels[i] | 0xff000000;
      pixels = out;
    }
    const data = new Uint8ClampedArray(pixels.buffer);
    return typeof createImageBitmap === 'function' ? createImageBitmap(new ImageData(data, width, height)) : { width, height, data: data.slice() };
  };
}
