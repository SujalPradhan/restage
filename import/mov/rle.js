// QuickTime Animation. A frame changes some lines of the one before it; `pixels` is that frame as RGBA words and is changed in place.
// Returns how many pixels were written: a frame that writes them all needs nothing before it.
export function decodeRle(data, pixels, width, height, depth, palette) {
  const end = data.length;
  if (end < 8) return 0;
  let p = 6, y = 0, stop = height, written = 0;
  if (data[5] & 8) {
    if (end < 14) return 0;
    y = data[6] << 8 | data[7];
    stop = Math.min(height, y + (data[10] << 8 | data[11]));
    p = 14;
  }
  const bits = depth & 31 || 32, unit = bits === 8 ? 4 : 1, bytes = bits >> 3;
  for (; y < stop && p < end; y++) {
    const row = y * width, last = row + width;
    let x = row + (data[p++] - 1) * unit;
    if (x < row) return written;
    while (p < end) {
      const code = data[p++];
      if (code === 255) break;
      if (code === 0) { x += (data[p++] - 1) * unit; if (!(x >= row)) return written; continue; }
      if (code > 127) {
        const many = Math.min(256 - code, Math.ceil((last - x) / unit));
        if (p + bytes * unit > end) return written;
        if (unit === 4) {
          for (let k = 0; k < many * 4 && x < last; k++, x++) { pixels[x] = palette[data[p + (k & 3)]]; written++; }
          p += 4;
          continue;
        }
        let v;
        if (bytes === 4) { v = data[p] << 24 | data[p + 3] << 16 | data[p + 2] << 8 | data[p + 1]; p += 4; }
        else if (bytes === 3) { v = 0xff000000 | data[p + 2] << 16 | data[p + 1] << 8 | data[p]; p += 3; }
        else { v = high(data[p] << 8 | data[p + 1]); p += 2; }
        if (many > 0) {
          if (many < 12) for (const to = x + many; x < to; x++) pixels[x] = v;
          else { pixels.fill(v, x, x + many); x += many; }
          written += many;
        }
        continue;
      }
      const have = Math.floor((end - p) / bytes), many = Math.max(0, Math.min(code * unit, last - x, have)), next = p + code * unit * bytes, to = x + many;
      if (bytes === 4) for (; x < to; x++, p += 4) pixels[x] = data[p] << 24 | data[p + 3] << 16 | data[p + 2] << 8 | data[p + 1];
      else if (bytes === 3) for (; x < to; x++, p += 3) pixels[x] = 0xff000000 | data[p + 2] << 16 | data[p + 1] << 8 | data[p];
      else if (bytes === 2) for (; x < to; x++, p += 2) pixels[x] = high(data[p] << 8 | data[p + 1]);
      else for (; x < to; x++, p++) pixels[x] = palette[data[p]];
      written += many;
      p = next;
    }
  }
  return written;
}

const wide = (v) => v << 3 | v >> 2;
const high = (v) => 0xff000000 | wide(v & 31) << 16 | wide(v >> 5 & 31) << 8 | wide(v >> 10 & 31);
