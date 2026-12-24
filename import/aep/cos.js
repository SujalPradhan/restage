// Reads the PDF-style object syntax After Effects keeps text documents in.
const MAX_DEPTH = 100;
const utf8 = new TextDecoder('utf-8'), utf16be = new TextDecoder('utf-16be'), utf16le = new TextDecoder('utf-16le');
const SPACE = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([...'()<>[]{}/%'].map(c => c.charCodeAt(0)));
const ESCAPES = { n: 10, r: 13, t: 9, b: 8, f: 12 };

function decode(b) {
  if (b[0] === 0xfe && b[1] === 0xff) return utf16be.decode(b.subarray(2));
  if (b[0] === 0xff && b[1] === 0xfe) return utf16le.decode(b.subarray(2));
  return utf8.decode(b);
}

export function readCos(bytes) {
  let pos = 0;
  const end = bytes.length;
  const space = () => {
    while (pos < end) {
      if (SPACE.has(bytes[pos])) pos++;
      else if (bytes[pos] === 0x25) while (pos < end && bytes[pos] !== 10 && bytes[pos] !== 13) pos++;
      else return;
    }
  };
  const word = () => {
    const a = pos;
    while (pos < end && !SPACE.has(bytes[pos]) && !DELIM.has(bytes[pos])) pos++;
    return String.fromCharCode(...bytes.subarray(a, Math.min(pos, a + 200)));
  };
  const string = () => {
    const out = [];
    let nest = 1;
    pos++;
    while (pos < end) {
      let c = bytes[pos++];
      if (c === 0x5c) {
        c = bytes[pos++];
        if (c >= 0x30 && c <= 0x37) {
          let v = c - 0x30;
          for (let n = 0; n < 2 && bytes[pos] >= 0x30 && bytes[pos] <= 0x37; n++) v = v * 8 + bytes[pos++] - 0x30;
          out.push(v & 255);
        } else if (c === 13) { if (bytes[pos] === 10) pos++; }
        else if (c !== 10 && c !== undefined) out.push(ESCAPES[String.fromCharCode(c)] ?? c);
        continue;
      }
      if (c === 0x28) nest++;
      else if (c === 0x29 && --nest === 0) break;
      out.push(c);
    }
    return decode(Uint8Array.from(out));
  };
  const hex = () => {
    const out = [];
    let half = -1;
    pos++;
    while (pos < end) {
      const c = bytes[pos++];
      if (c === 0x3e) break;
      const v = parseInt(String.fromCharCode(c), 16);
      if (Number.isNaN(v)) continue;
      if (half < 0) half = v; else { out.push(half * 16 + v); half = -1; }
    }
    if (half >= 0) out.push(half * 16);
    return decode(Uint8Array.from(out));
  };
  const dict = (depth, open) => {
    const out = Object.create(null);
    while (pos < end) {
      space();
      if (pos >= end) break;
      if (bytes[pos] === 0x3e) { pos++; if (open) { if (bytes[pos] === 0x3e) pos++; break; } continue; }
      if (bytes[pos] !== 0x2f) { const at = pos; value(depth + 1); if (pos === at) pos++; continue; }
      pos++;
      const key = word();
      space();
      out[key] = bytes[pos] === 0x3e ? null : value(depth + 1) ?? null;
    }
    return out;
  };
  const value = depth => {
    space();
    if (pos >= end) return null;
    if (depth > MAX_DEPTH) { pos = end; return null; }
    const c = bytes[pos];
    if (c === 0x28) return string();
    if (c === 0x2f) { pos++; return word(); }
    if (c === 0x3c) {
      if (bytes[pos + 1] !== 0x3c) return hex();
      pos += 2;
      return dict(depth, true);
    }
    if (c === 0x5b) {
      const out = [];
      pos++;
      while (pos < end) {
        space();
        if (bytes[pos] === 0x5d) { pos++; break; }
        const at = pos, v = value(depth + 1);
        if (pos === at) pos++; else out.push(v);
      }
      return out;
    }
    if (DELIM.has(c)) return null;
    const w = word();
    if (w === 'true') return true;
    if (w === 'false') return false;
    const n = Number(w);
    return Number.isFinite(n) ? n : null;
  };
  space();
  if (bytes[pos] === 0x3c && bytes[pos + 1] === 0x3c) pos += 2;
  return dict(0, false);
}

// Follows keys into nested dictionaries and arrays; undefined where the path ends.
export function dig(node, ...path) {
  for (const key of path) {
    if (node === null || typeof node !== 'object') return undefined;
    node = node[key];
  }
  return node;
}
