// A small XML reader for untrusted files. It works on bytes, keeps no tree for the whole file,
// and builds nodes only for the parts that are asked for. Declarations of entities are refused.
import { ImportError } from './errors.js';

const LT = 60, GT = 62, SLASH = 47, BANG = 33, QUESTION = 63, QUOTE = 34, APOS = 39, EQUALS = 61;
const MAX_DEPTH = 400, MAX_NODES = 5e6, MAX_TAG = 1 << 20, MAX_NAME = 512;
const utf8 = new TextDecoder('utf-8');
const NAMED = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

const broken = (message = 'This file is damaged and cannot be read.') => new ImportError(message, { code: 'damaged', hint: 'Save a fresh copy of the project and try again.' });
const space = (c) => c === 32 || c === 9 || c === 10 || c === 13;

export function unescapeXml(s) {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|[a-z]{2,4});/g, (all, e) => {
    if (e[0] !== '#') return Object.hasOwn(NAMED, e) ? NAMED[e] : all;
    const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : '\ufffd';
  });
}

function slice(b, from, to) {
  if (to - from < 80) {
    let s = '';
    for (let i = from; i < to; i++) { if (b[i] > 127) return utf8.decode(b.subarray(from, to)); s += String.fromCharCode(b[i]); }
    return s;
  }
  return utf8.decode(b.subarray(from, to));
}

const startsWith = (b, at, word) => { for (let i = 0; i < word.length; i++) if (b[at + i] !== word.charCodeAt(i)) return false; return true; };
function find(b, word, from, end) {
  const first = word.charCodeAt(0);
  for (let i = b.indexOf(first, from); i >= 0 && i + word.length <= end; i = b.indexOf(first, i + 1)) if (startsWith(b, i, word)) return i;
  return -1;
}

const OPEN = 1, CLOSE = 2, EMPTY = 3, CDATA = 4, SKIP = 5;
// Moves over one tag. The result is written to `tag` so that nothing is allocated per tag.
const tag = { kind: 0, name: 0, nameEnd: 0, close: 0, next: 0 };
function readTag(b, at, end) {
  const c = b[at + 1];
  if (c === BANG) {
    if (startsWith(b, at, '<!--')) { const e = find(b, '-->', at + 4, end); if (e < 0) throw broken(); tag.kind = SKIP; tag.next = e + 3; return; }
    if (startsWith(b, at, '<![CDATA[')) { const e = find(b, ']]>', at + 9, end); if (e < 0) throw broken(); tag.kind = CDATA; tag.name = at + 9; tag.nameEnd = e; tag.next = e + 3; return; }
    if (startsWith(b, at, '<!DOCTYPE')) {
      const e = b.indexOf(GT, at), s = b.indexOf(91, at);
      if (e < 0 || e >= end || (s >= 0 && s < e)) throw broken('This file defines its own XML entities, which are not accepted.');
      tag.kind = SKIP; tag.next = e + 1; return;
    }
    throw broken();
  }
  if (c === QUESTION) { const e = find(b, '?>', at + 2, end); if (e < 0) throw broken(); tag.kind = SKIP; tag.next = e + 2; return; }
  let i = c === SLASH ? at + 2 : at + 1;
  tag.name = i;
  while (i < end && !space(b[i]) && b[i] !== GT && b[i] !== SLASH) i++;
  tag.nameEnd = i;
  if (i === tag.name || i - tag.name > MAX_NAME) throw broken();
  const limit = Math.min(end, at + MAX_TAG);
  let quote = 0;
  for (; i < limit; i++) {
    const ch = b[i];
    if (quote) { if (ch === quote) quote = 0; } else if (ch === QUOTE || ch === APOS) quote = ch;
    else if (ch === GT) break;
    else if (ch === LT) throw broken();
  }
  if (i >= limit) throw broken();
  tag.close = i; tag.next = i + 1;
  tag.kind = c === SLASH ? CLOSE : b[i - 1] === SLASH ? EMPTY : OPEN;
}

function readAttrs(b, from, to) {
  let out = null, i = from;
  for (;;) {
    while (i < to && (space(b[i]) || b[i] === SLASH)) i++;
    if (i >= to) return out;
    const n = i;
    while (i < to && b[i] !== EQUALS && !space(b[i])) i++;
    const name = slice(b, n, i);
    while (i < to && space(b[i])) i++;
    if (i >= to || b[i] !== EQUALS) throw broken();
    i++;
    while (i < to && space(b[i])) i++;
    const q = b[i];
    if (i >= to || (q !== QUOTE && q !== APOS)) throw broken();
    const v = ++i;
    while (i < to && b[i] !== q) i++;
    if (i >= to) throw broken();
    (out ??= Object.create(null))[name] = unescapeXml(slice(b, v, i));
    i++;
  }
}

const NONE = Object.freeze([]);
export class XmlNode {
  constructor(name, attrs, bytes, from) { this.name = name; this.attrs = attrs; this.kids = NONE; this.bytes = bytes; this.from = from; this.to = from; this.extra = null; }
  // Text up to the first child element.
  get text() { return this.extra ?? unescapeXml(slice(this.bytes, this.from, this.to)); }
  attr(name) { return this.attrs?.[name]; }
  kid(name) { for (const k of this.kids) if (k.name === name) return k; return undefined; }
  // Path of child names, "*" matches any name.
  all(path) {
    let level = [this];
    for (const step of path.split('/')) { const next = []; for (const n of level) for (const k of n.kids) if (step === '*' || k.name === step) next.push(k); level = next; }
    return level;
  }
  get(path) {
    if (path.includes('*')) return this.all(path)[0];
    let n = this;
    for (const step of path.split('/')) if (!(n = n.kid(step))) return undefined;
    return n;
  }
  value(path) { const n = this.get(path); return n === undefined ? undefined : n.text.trim(); }
  *walk() { const stack = [this]; while (stack.length) { const n = stack.pop(); yield n; for (let i = n.kids.length - 1; i >= 0; i--) stack.push(n.kids[i]); } }
}

function build(b, start, end, budget) {
  const stack = [];
  let top, at = start;
  for (;;) {
    const lt = b.indexOf(LT, at);
    if (lt < 0 || lt >= end) break;
    const parent = stack[stack.length - 1];
    if (parent && parent.kids === NONE) { if (parent.extra === null) parent.to = lt; else parent.extra += unescapeXml(slice(b, at, lt)); }
    readTag(b, lt, end);
    at = tag.next;
    if (tag.kind === SKIP) { if (parent && parent.kids === NONE) parent.extra ??= parent.text; continue; }
    if (tag.kind === CDATA) { if (parent && parent.kids === NONE) parent.extra = parent.text + slice(b, tag.name, tag.nameEnd); continue; }
    if (tag.kind === CLOSE) {
      if (!parent || slice(b, tag.name, tag.nameEnd) !== parent.name) throw broken();
      stack.pop();
      if (!stack.length) return top;
      continue;
    }
    if (++budget.nodes > MAX_NODES) throw broken('This file is too large to open here.');
    const { kind, nameEnd, close, next } = tag;
    const node = new XmlNode(slice(b, tag.name, nameEnd), readAttrs(b, nameEnd, close), b, next);
    if (parent) { if (parent.kids === NONE) parent.kids = [node]; else parent.kids.push(node); } else top = node;
    if (kind === OPEN) { if (stack.length >= MAX_DEPTH) throw broken('This file is nested too deeply to be a real project.'); stack.push(node); } else if (!parent) return top;
  }
  throw broken();
}

// UTF-16 and byte order marks become plain UTF-8 bytes.
export function toUtf8(bytes) {
  if (typeof bytes === 'string') return new TextEncoder().encode(bytes);
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === LT && bytes[1] === 0)) return new TextEncoder().encode(new TextDecoder('utf-16le').decode(bytes));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextEncoder().encode(new TextDecoder('utf-16be').decode(bytes));
  return bytes;
}

// Reads a whole small document and returns its root node.
export function parseXml(input) {
  const b = toUtf8(input), budget = { nodes: 0 };
  for (let at = b.indexOf(LT); at >= 0; at = b.indexOf(LT, tag.next)) {
    readTag(b, at, b.length);
    if (tag.kind === OPEN || tag.kind === EMPTY) return build(b, at, b.length, budget);
    if (tag.kind === CLOSE) break;
  }
  throw broken();
}

// Finds the direct children of the root without building them.
// objects: [{ name, attrs, start, end }], node(object) builds one.
export function indexXml(input) {
  const b = toUtf8(input), end = b.length, objects = [], budget = { nodes: 0 }, lengths = [];
  let root = null, depth = 0, current = null, done = false, tags = 0;
  for (let at = b.indexOf(LT); at >= 0; at = b.indexOf(LT, tag.next)) {
    readTag(b, at, end);
    const { kind } = tag;
    if (kind === SKIP || kind === CDATA) continue;
    if (done) throw broken();
    if (kind === CLOSE) {
      if (--depth < 0 || lengths[depth] !== tag.nameEnd - tag.name) throw broken();
      if (depth === 1) { current.end = tag.next; current = null; } else if (depth === 0) done = true;
      continue;
    }
    if (++tags > 6e7) throw broken('This file is too large to open here.');
    if (depth === 0) root = new XmlNode(slice(b, tag.name, tag.nameEnd), readAttrs(b, tag.nameEnd, tag.close), b, tag.next);
    else if (depth === 1) objects.push(current = { name: slice(b, tag.name, tag.nameEnd), attrs: readAttrs(b, tag.nameEnd, tag.close), start: at, end: tag.next });
    if (kind === OPEN) { if (depth >= MAX_DEPTH) throw broken('This file is nested too deeply to be a real project.'); lengths[depth++] = tag.nameEnd - tag.name; } else if (depth === 0) done = true;
  }
  if (!root) throw broken('This is not a Premiere Pro project.');
  if (!done) throw broken('This file is cut short, so it cannot be opened.');
  return { bytes: b, root, objects, node: (o) => build(b, o.start, o.end, budget) };
}

// Where the text sits for every element that carries `attr` and has text: Map(attribute value -> [from, to]).
export function textByAttribute(b, attr) {
  const out = new Map(), word = `${attr}="`;
  for (let at = find(b, word, 0, b.length); at >= 0; at = find(b, word, at + word.length, b.length)) {
    const from = at + word.length, q = b.indexOf(QUOTE, from);
    if (q < 0) break;
    const gt = b.indexOf(GT, q);
    if (gt < 0) break;
    if (b[gt - 1] === SLASH) continue;
    const to = b.indexOf(LT, gt);
    if (to < 0) break;
    let i = gt + 1;
    while (i < to && space(b[i])) i++;
    if (i === to) continue;
    const key = slice(b, from, q);
    if (!out.has(key)) out.set(key, [i, to]);
  }
  return out;
}

const DIGIT = new Int8Array(256).fill(-1);
for (let i = 0; i < 64; i++) DIGIT['ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.charCodeAt(i)] = i;
// Returns null when the text is not base64.
export function base64(b, from = 0, to = b.length) {
  const out = new Uint8Array(Math.floor(((to - from) * 3) / 4) + 3);
  let n = 0, bits = 0, acc = 0;
  for (let i = from; i < to; i++) {
    const d = DIGIT[b[i]];
    if (d < 0) { if (b[i] === EQUALS) break; if (space(b[i])) continue; return null; }
    acc = ((acc << 6) | d) & 0xffffff; bits += 6;
    if (bits >= 8) { bits -= 8; out[n++] = (acc >> bits) & 255; }
  }
  return out.subarray(0, n);
}

// format: "gzip", "deflate" or "deflate-raw". `failed` is true when the data ended badly.
export async function inflate(bytes, format, limit = 8e8) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format)).getReader();
  const parts = [];
  let size = 0, failed = false;
  for (;;) {
    let step;
    try { step = await reader.read(); } catch { failed = true; break; }
    if (step.done) break;
    size += step.value.length;
    if (size > limit) { reader.cancel().catch(() => {}); throw broken('This file unpacks to more than can be opened here.'); }
    parts.push(step.value);
  }
  if (!size) throw broken();
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return { bytes: out, failed };
}
