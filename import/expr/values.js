// Values an expression can hold, and everything it may do with them.
// Numbers, strings, booleans, null, undefined and plain arrays are themselves. Every other value is one of the
// classes below. Members are looked up only in the tables in this file, never on the JavaScript object, so an
// expression cannot reach a real prototype, constructor or global.
import { compileRegex } from './regex.js';

export const MAX_TEXT = 1e6, MAX_LIST = 1e5;
export const UNSET = Symbol('unset');

export class ExprError extends Error { constructor(message, name = 'Error') { super(message); this.name = name; } }
// Not catchable by the expression itself.
export class LimitError extends Error { constructor(message = 'The expression does too much work') { super(message); this.name = 'LimitError'; } }
export class Thrown { constructor(value) { this.value = value; } }

const BLOCKED = new Set(['constructor', '__proto__', '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__']);
const checkKey = (k) => { if (BLOCKED.has(k)) throw new ExprError(`"${k}" is not available in expressions`, 'TypeError'); return k; };

export class Obj {
  constructor(proto = null, cls = 'Object') { this.m = new Map(); this.proto = proto; this.cls = cls; this.frozen = false; }
  static of(entries, cls) { const o = new Obj(null, cls); for (const k of Object.keys(entries)) o.m.set(k, entries[k]); return o; }
  find(k) { for (let o = this, n = 0; o && n < 100; o = o.proto, n++) if (o.m.has(k)) return o.m.get(k); return undefined; }
}
// A function from this file or the After Effects object model: fn(args, run, self).
export class Native {
  constructor(name, fn, { make, is, props } = {}) { this.name = name; this.fn = fn; this.make = make; this.is = is; this.m = new Map(Object.entries(props ?? {})); }
}
// A function written in the expression. `call` is supplied by the compiler.
export class Closure { constructor(code, up, self) { this.code = code; this.up = up; this.self = self; this.m = null; this.proto = null; } }
export class Regex {
  constructor(source, flags) {
    this.source = source; this.flags = flags; this.lastIndex = 0;
    try { this.exec = compileRegex(source, flags); } catch (e) { throw e instanceof SyntaxError ? new ExprError(e.message, 'SyntaxError') : e; }
  }
  get global() { return this.flags.includes('g'); }
  get sticky() { return this.flags.includes('y'); }
}
export class Moment { constructor(t) { this.t = t; } }
// Base for After Effects objects. get(key, run) returns undefined for an unknown name.
export class Host {
  get() { return undefined; }
  value() { return UNSET; }
  same(o) { return this === o; }
}

const isArr = Array.isArray;
export const isFn = (v) => v instanceof Closure || v instanceof Native;
export function unwrap(v, run) {
  if (!(v instanceof Host)) return v;
  const x = v.value(run);
  return x === UNSET ? v : x;
}
const cap = (s) => { if (s.length > MAX_TEXT) throw new LimitError('The expression makes too much text'); return s; };
export const capList = (n) => { if (!(n <= MAX_LIST)) throw new LimitError('The expression makes too long a list'); return n; };

export function toNum(v, run) {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') return Number(v);
  if (v === null || v === true || v === false) return Number(v);
  if (v === undefined) return NaN;
  if (v instanceof Host) { const x = unwrap(v, run); return x === v ? NaN : toNum(x, run); }
  if (isArr(v)) return v.length === 0 ? 0 : v.length === 1 ? toNum(v[0], run) : NaN;
  if (v instanceof Moment) return v.t;
  if (v instanceof Obj) return toNum(toPrim(v, run), run);
  return NaN;
}
export const toInt = (v, run, def = 0) => { if (v === undefined) return def; const n = Math.trunc(toNum(v, run)); return Number.isNaN(n) ? 0 : n; };
function toPrim(v, run) {
  for (const k of ['valueOf', 'toString']) {
    const fn = v.find?.(k);
    if (fn instanceof Closure) { const r = run.call(fn, v, []); if (r === null || typeof r !== 'object') return r; }
  }
  return toStr(v, run);
}
export function toStr(v, run, depth = 0) {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean' || v === null || v === undefined) return String(v);
  if (depth > 20) return '';
  if (isArr(v)) {
    run.tick(v.length);
    let s = '';
    for (let i = 0; i < v.length; i++) { if (i) s += ','; const x = v[i]; if (x !== null && x !== undefined) s += toStr(x, run, depth + 1); cap(s); }
    run.tick(s.length >> 4);
    return s;
  }
  if (v instanceof Host) { const x = unwrap(v, run); return x === v ? '[object Object]' : toStr(x, run, depth + 1); }
  if (isFn(v)) return `function ${v.name ?? ''}() { }`;
  if (v instanceof Regex) return `/${v.source}/${v.flags}`;
  if (v instanceof Moment) return new Date(v.t).toString();
  const own = v.find('toString');
  if (own instanceof Closure) { const r = run.call(own, v, []); return typeof r === 'object' && r !== null ? '[object Object]' : toStr(r, run, depth + 1); }
  if (v.cls === 'Error') return `${toStr(v.find('name') ?? 'Error', run, depth + 1)}: ${toStr(v.find('message') ?? '', run, depth + 1)}`;
  return '[object Object]';
}
export const toKey = (k, run) => (typeof k === 'string' || typeof k === 'number' ? k : toStr(k, run));
export const truthy = (v, run) => (v instanceof Host ? Boolean(unwrap(v, run)) : Boolean(v));
export function typeOf(v) {
  if (v === null) return 'object';
  if (isFn(v)) return 'function';
  return typeof v;
}

export function looseEq(a, b, run) {
  if (a === b) return true;
  const ha = a instanceof Host, hb = b instanceof Host;
  if (ha && hb) { if (a.same(b)) return true; const x = unwrap(a, run), y = unwrap(b, run); return x !== a && y !== b && looseEq(x, y, run); }
  if (ha || hb) { const x = unwrap(a, run), y = unwrap(b, run); if (x === a && y === b) return false; return looseEq(x, y, run); }
  if (a === null || a === undefined) return b === null || b === undefined;
  if (b === null || b === undefined) return false;
  const oa = typeof a === 'object', ob = typeof b === 'object';
  if (oa && ob) return false;
  if (oa) return looseEq(isArr(a) || !(a instanceof Obj) ? toStr(a, run) : toPrim(a, run), b, run);
  if (ob) return looseEq(b, a, run);
  return typeof a === typeof b ? false : toNum(a, run) === toNum(b, run);
}
export const strictEq = (a, b, run) => {
  if (a instanceof Host && b instanceof Host) return a.same(b);
  if (a instanceof Host || b instanceof Host) { const x = unwrap(a, run), y = unwrap(b, run); return !(x instanceof Host) && !(y instanceof Host) && x === y; }
  return a === b;
};
export function compare(op, a, b, run) {
  a = unwrap(a, run); b = unwrap(b, run);
  if (typeof a !== 'number' || typeof b !== 'number') {
    if (typeof a === 'object' && a !== null) a = a instanceof Moment ? a.t : isArr(a) ? toStr(a, run) : toPrim(a, run);
    if (typeof b === 'object' && b !== null) b = b instanceof Moment ? b.t : isArr(b) ? toStr(b, run) : toPrim(b, run);
    if (typeof a !== 'string' || typeof b !== 'string') { a = toNum(a, run); b = toNum(b, run); }
  }
  return op === '<' ? a < b : op === '>' ? a > b : op === '<=' ? a <= b : a >= b;
}

const numeric = (v) => typeof v === 'number' || typeof v === 'boolean' || (v instanceof Host);
// After Effects adds lists element by element; a number added to a list changes the first element only.
export function add(a, b, run) {
  if (typeof a === 'number' && typeof b === 'number') return a + b;
  a = unwrap(a, run); b = unwrap(b, run);
  const la = isArr(a), lb = isArr(b);
  if (la && lb && a.every(numeric) && b.every(numeric)) {
    const n = Math.max(a.length, b.length), out = new Array(n);
    run.tick(n);
    for (let i = 0; i < n; i++) out[i] = (i < a.length ? toNum(a[i], run) : 0) + (i < b.length ? toNum(b[i], run) : 0);
    return out;
  }
  if (la && typeof b === 'number' && a.length && a.every(numeric)) { const out = a.slice(); out[0] = toNum(a[0], run) + b; return out; }
  if (lb && typeof a === 'number' && b.length && b.every(numeric)) { const out = b.slice(); out[0] = a + toNum(b[0], run); return out; }
  if (typeof a === 'object' && a !== null) a = a instanceof Obj ? toPrim(a, run) : toStr(a, run);
  if (typeof b === 'object' && b !== null) b = b instanceof Obj ? toPrim(b, run) : toStr(b, run);
  if (typeof a === 'string' || typeof b === 'string') { const s = cap(toStr(a, run) + toStr(b, run)); run.tick(s.length >> 4); return s; }
  return toNum(a, run) + toNum(b, run);
}
export function arith(op, a, b, run) {
  if (typeof a === 'number' && typeof b === 'number') {
    switch (op) { case '-': return a - b; case '*': return a * b; case '/': return a / b; case '%': return a % b; default: return a ** b; }
  }
  a = unwrap(a, run); b = unwrap(b, run);
  const la = isArr(a), lb = isArr(b);
  if (!la && !lb) return arith(op, toNum(a, run), toNum(b, run), run);
  run.tick((la ? a.length : 0) + (lb ? b.length : 0));
  if (op === '-') {
    if (la && lb) return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => (i < a.length ? toNum(a[i], run) : 0) - (i < b.length ? toNum(b[i], run) : 0));
    if (la) return a.map((x, i) => (i ? toNum(x, run) : toNum(x, run) - toNum(b, run)));
    return b.map((x, i) => (i ? toNum(x, run) : toNum(a, run) - toNum(x, run)));
  }
  if (la && lb) {
    if (b.length === 1) return arith(op, a, toNum(b[0], run), run);
    if (a.length === 1) return arith(op, toNum(a[0], run), b, run);
    throw new ExprError('A list cannot be multiplied or divided by another list', 'TypeError');
  }
  if (la) { const n = toNum(b, run); return a.map((x) => arith(op, toNum(x, run), n, run)); }
  const n = toNum(a, run);
  return b.map((x) => arith(op, n, toNum(x, run), run));
}
export function negate(v, run) {
  v = unwrap(v, run);
  if (isArr(v)) { run.tick(v.length); return v.map((x) => -toNum(x, run)); }
  return -toNum(v, run);
}
export function bits(op, a, b, run) {
  a = toNum(a, run); b = toNum(b, run);
  switch (op) { case '&': return a & b; case '|': return a | b; case '^': return a ^ b; case '<<': return a << b; case '>>': return a >> b; default: return a >>> b; }
}

function runRegex(re, s, from, run) {
  run.tick(1);
  return from > s.length ? null : re.exec(s, from, (n) => run.tick(n), re.sticky);
}
function matchList(m, s) {
  const o = new MatchList(m.groups);
  o.index = m.index; o.input = s; o.named = m.names;
  return o;
}
class MatchList extends Array { constructor(items) { super(); if (isArr(items)) for (const x of items) this.push(x); } static get [Symbol.species]() { return Array; } }
function execRegex(re, s, run) {
  const moves = re.global || re.sticky, from = moves ? re.lastIndex : 0, m = runRegex(re, s, from, run);
  if (moves) re.lastIndex = m ? m.end : 0;
  return m ? matchList(m, s) : null;
}
function replace(s, find, by, all, run) {
  const hits = [];
  if (find instanceof Regex) {
    let at = 0;
    do { const m = runRegex(find, s, at, run); if (!m) break; hits.push(m); at = m.end > m.index ? m.end : m.end + 1; } while (find.global);
  } else {
    const f = toStr(find, run);
    let at = s.indexOf(f);
    while (at >= 0) { hits.push({ index: at, end: at + f.length, groups: [f], names: [] }); if (!all) break; run.tick(1); at = at + (f.length || 1) > s.length ? -1 : s.indexOf(f, at + (f.length || 1)); }
  }
  let out = '', last = 0;
  for (const m of hits) {
    run.tick(1);
    let text;
    if (isFn(by)) text = toStr(run.call(by, undefined, [...m.groups, m.index, s]), run);
    else text = toStr(by, run).replace(/\$(\$|&|`|'|\d{1,2}|<[^>]{1,60}>)/g, (whole, c) => {
      if (c === '$') return '$';
      if (c === '&') return m.groups[0];
      if (c === '`') return s.slice(0, m.index);
      if (c === "'") return s.slice(m.end);
      if (c[0] === '<') return m.names.length ? m.names.find(([n]) => n === c.slice(1, -1))?.[1] ?? '' : whole;
      return +c > 0 && +c < m.groups.length ? m.groups[+c] ?? '' : whole;
    });
    out = cap(out + s.slice(last, m.index) + text);
    run.tick(out.length >> 6);
    last = m.end;
  }
  return cap(out + s.slice(last));
}

const S = (v, run) => toStr(v, run), I = toInt;
const TEXT = {
  __proto__: null,
  charAt: (s, a, r) => s.charAt(I(a[0], r)), charCodeAt: (s, a, r) => s.charCodeAt(I(a[0], r)), codePointAt: (s, a, r) => s.codePointAt(I(a[0], r)),
  at: (s, a, r) => s.at(I(a[0], r)), concat: (s, a, r) => { for (const x of a) s = add(s, S(x, r), r); return s; },
  startsWith: (s, a, r) => s.startsWith(S(a[0], r), I(a[1], r)), endsWith: (s, a, r) => s.endsWith(S(a[0], r), I(a[1], r, s.length)),
  includes: (s, a, r) => s.includes(S(a[0], r), I(a[1], r)), indexOf: (s, a, r) => { r.tick(s.length >> 4); return s.indexOf(S(a[0], r), I(a[1], r)); },
  lastIndexOf: (s, a, r) => s.lastIndexOf(S(a[0], r), I(a[1], r, Infinity)), localeCompare: (s, a, r) => s.localeCompare(S(a[0], r)),
  match: (s, a, r) => {
    const re = a[0] instanceof Regex ? a[0] : new Regex(a[0] === undefined ? '' : S(a[0], r), '');
    if (!re.global) return execRegex(re, s, r);
    const out = [];
    for (let at = 0, m; (m = runRegex(re, s, at, r)); at = m.end > m.index ? m.end : m.end + 1) out.push(m.groups[0]);
    return out.length ? out : null;
  },
  matchAll: (s, a, r) => {
    const re = a[0] instanceof Regex ? a[0] : new Regex(S(a[0], r), 'g'), out = [];
    for (let at = 0, m; (m = runRegex(re, s, at, r)); at = m.end > m.index ? m.end : m.end + 1) out.push(matchList(m, s));
    return out;
  },
  normalize: (s, a, r) => { const f = a[0] === undefined ? 'NFC' : S(a[0], r); if (!/^NFK?[CD]$/.test(f)) throw new ExprError('Unknown form', 'RangeError'); return cap(s.normalize(f)); },
  padStart: (s, a, r) => { const n = I(a[0], r); if (n > MAX_TEXT) cap({ length: n }); return s.padStart(n, a[1] === undefined ? ' ' : S(a[1], r)); },
  padEnd: (s, a, r) => { const n = I(a[0], r); if (n > MAX_TEXT) cap({ length: n }); return s.padEnd(n, a[1] === undefined ? ' ' : S(a[1], r)); },
  repeat: (s, a, r) => { const n = I(a[0], r); if (n < 0) throw new ExprError('Bad repeat count', 'RangeError'); cap({ length: n * s.length }); r.tick((n * s.length) >> 4); return s.length ? s.repeat(n) : ''; },
  replace: (s, a, r) => replace(s, a[0], a[1], false, r), replaceAll: (s, a, r) => replace(s, a[0], a[1], true, r),
  search: (s, a, r) => runRegex(a[0] instanceof Regex ? a[0] : new Regex(S(a[0], r), ''), s, 0, r)?.index ?? -1,
  slice: (s, a, r) => s.slice(I(a[0], r), I(a[1], r, s.length)), substr: (s, a, r) => s.substr(I(a[0], r), I(a[1], r, Infinity)),
  substring: (s, a, r) => s.substring(I(a[0], r), I(a[1], r, s.length)),
  split: (s, a, r) => {
    const lim = a[1] === undefined ? MAX_LIST + 1 : I(a[1], r);
    let out;
    if (a[0] === undefined) out = [s];
    else if (a[0] instanceof Regex) {
      out = [];
      let last = 0, at = 0;
      if (!s.length) return runRegex(a[0], s, 0, r) ? [] : [s];
      for (let m; (m = runRegex(a[0], s, at, r)) && m.index < s.length;) {
        if (m.end === last) { at = m.index + 1; continue; }
        out.push(s.slice(last, m.index), ...m.groups.slice(1));
        last = at = m.end;
        capList(out.length);
      }
      out.push(s.slice(last));
    } else { const sep = S(a[0], r); r.tick(s.length >> 3); out = s.split(sep, lim); }
    r.tick(out.length);
    capList(out.length);
    return a[1] === undefined ? out : out.slice(0, lim);
  },
  toLowerCase: (s) => s.toLowerCase(), toUpperCase: (s) => cap(s.toUpperCase()), toLocaleLowerCase: (s) => s.toLowerCase(), toLocaleUpperCase: (s) => cap(s.toUpperCase()),
  trim: (s) => s.trim(), trimStart: (s) => s.trimStart(), trimEnd: (s) => s.trimEnd(), trimLeft: (s) => s.trimStart(), trimRight: (s) => s.trimEnd(),
  toString: (s) => s, valueOf: (s) => s,
};
const digits = (v, r, lo, hi) => { const n = I(v, r); if (n < lo || n > hi) throw new ExprError('Number of digits out of range', 'RangeError'); return n; };
const NUMBER = {
  __proto__: null,
  toFixed: (n, a, r) => n.toFixed(digits(a[0], r, 0, 100)), toPrecision: (n, a, r) => (a[0] === undefined ? String(n) : n.toPrecision(digits(a[0], r, 1, 100))),
  toExponential: (n, a, r) => n.toExponential(a[0] === undefined ? undefined : digits(a[0], r, 0, 100)), toString: (n, a, r) => (a[0] === undefined ? String(n) : n.toString(digits(a[0], r, 2, 36))),
  toLocaleString: (n, a, r) => {
    const o = {};
    if (a[1] instanceof Obj) for (const k of ['minimumFractionDigits', 'maximumFractionDigits', 'minimumIntegerDigits', 'useGrouping', 'style', 'currency', 'currencyDisplay', 'notation', 'compactDisplay']) { const v = a[1].find(k); if (v !== undefined && typeof v !== 'object') o[k] = v; }
    try { return n.toLocaleString(typeof a[0] === 'string' ? a[0] : 'en-US', o); } catch (e) { throw new ExprError(e.message, 'RangeError'); }
  },
  valueOf: (n) => n,
};
const need = (f) => { if (!isFn(f)) throw new ExprError('A function was expected', 'TypeError'); return f; };
const each = (l, a, r, visit) => { const f = need(a[0]); for (let i = 0; i < l.length; i++) { r.tick(1); if (visit(r.call(f, a[1], [l[i], i, l]), l[i], i)) break; } };
const at = (n, len) => (n < 0 ? Math.max(0, len + n) : Math.min(n, len));
const flat = (l, depth, r, out = []) => { for (const x of l) { r.tick(1); if (isArr(x) && depth > 0) flat(x, depth - 1, r, out); else out.push(x); capList(out.length); } return out; };
const LIST = {
  __proto__: null,
  at: (l, a, r) => { const n = I(a[0], r); return l[n < 0 ? l.length + n : n]; },
  concat: (l, a, r) => { const out = Array.from(l); for (let x of a) { x = unwrap(x, r); if (isArr(x)) { capList(out.length + x.length); for (const y of x) out.push(y); } else out.push(x); } r.tick(out.length); capList(out.length); return out; },
  every: (l, a, r) => { let ok = true; each(l, a, r, (v) => !(ok = truthy(v, r))); return ok; },
  some: (l, a, r) => { let ok = false; each(l, a, r, (v) => (ok = truthy(v, r))); return ok; },
  filter: (l, a, r) => { const out = []; each(l, a, r, (v, x) => { if (truthy(v, r)) out.push(x); }); return out; },
  find: (l, a, r) => { let hit; each(l, a, r, (v, x) => truthy(v, r) && ((hit = x), true)); return hit; },
  findIndex: (l, a, r) => { let hit = -1; each(l, a, r, (v, x, i) => truthy(v, r) && ((hit = i), true)); return hit; },
  fill: (l, a, r) => { const e = at(I(a[2], r, l.length), l.length); r.tick(l.length); for (let i = at(I(a[1], r), l.length); i < e; i++) l[i] = a[0]; return l; },
  flat: (l, a, r) => flat(l, Math.min(20, I(a[0], r, 1)), r),
  flatMap: (l, a, r) => { const out = []; each(l, a, r, (v) => { out.push(v); }); return flat(out, 1, r); },
  forEach: (l, a, r) => { each(l, a, r, () => false); },
  includes: (l, a, r) => { r.tick(l.length); return l.includes(a[0]); },
  indexOf: (l, a, r) => { r.tick(l.length); for (let i = at(I(a[1], r), l.length); i < l.length; i++) if (strictEq(l[i], a[0], r)) return i; return -1; },
  lastIndexOf: (l, a, r) => { r.tick(l.length); for (let i = l.length - 1; i >= 0; i--) if (strictEq(l[i], a[0], r)) return i; return -1; },
  join: (l, a, r) => { const sep = a[0] === undefined ? ',' : S(a[0], r); let s = ''; for (let i = 0; i < l.length; i++) { r.tick(1); if (i) s += sep; const x = l[i]; if (x !== null && x !== undefined) s += toStr(x, r, 1); cap(s); } r.tick(s.length >> 4); return s; },
  keys: (l, a, r) => { r.tick(l.length); return Array.from(l, (_, i) => i); }, values: (l) => Array.from(l), entries: (l, a, r) => { r.tick(l.length); return Array.from(l, (x, i) => [i, x]); },
  map: (l, a, r) => { const out = []; each(l, a, r, (v) => { out.push(v); }); return out; },
  pop: (l) => l.pop(), shift: (l, a, r) => { r.tick(l.length >> 3); return l.shift(); },
  push: (l, a) => { capList(l.length + a.length); return l.push(...a); }, unshift: (l, a, r) => { r.tick(l.length >> 3); capList(l.length + a.length); return l.unshift(...a); },
  reduce: (l, a, r) => fold(l, a, r, 0, 1), reduceRight: (l, a, r) => fold(l, a, r, l.length - 1, -1),
  reverse: (l, a, r) => { r.tick(l.length); return l.reverse(); },
  slice: (l, a, r) => { r.tick(l.length); return Array.from(l).slice(I(a[0], r), I(a[1], r, l.length)); },
  sort: (l, a, r) => {
    r.tick(l.length);
    const f = a[0] === undefined ? null : need(a[0]);
    return l.sort(f ? (x, y) => { r.tick(2); return toNum(r.call(f, undefined, [x, y]), r) || 0; } : (x, y) => { r.tick(2); const p = toStr(x, r), q = toStr(y, r); return p < q ? -1 : p > q ? 1 : 0; });
  },
  splice: (l, a, r) => { r.tick(l.length); if (!a.length) return []; const s = at(I(a[0], r), l.length); capList(l.length + a.length); return Array.from(l.splice(s, a.length < 2 ? l.length - s : Math.max(0, I(a[1], r)), ...a.slice(2))); },
  toString: (l, a, r) => toStr(l, r), valueOf: (l) => l,
};
function fold(l, a, r, i, step) {
  const f = need(a[0]);
  let acc;
  if (a.length > 1) acc = a[1]; else { if (!l.length) throw new ExprError('Nothing to reduce', 'TypeError'); acc = l[i]; i += step; }
  for (; i >= 0 && i < l.length; i += step) { r.tick(1); acc = r.call(f, undefined, [acc, l[i], i, l]); }
  return acc;
}
const REGEX = {
  __proto__: null,
  exec: (re, a, r) => execRegex(re, S(a[0], r), r), test: (re, a, r) => execRegex(re, S(a[0], r), r) !== null, toString: (re, a, r) => toStr(re, r),
};
const OBJECT = {
  __proto__: null,
  hasOwnProperty: (o, a, r) => o.m.has(String(toKey(a[0], r))), toString: (o, a, r) => toStr(o, r), valueOf: (o) => o,
};
const CALL = {
  __proto__: null,
  call: (f, a, r) => r.call(f, a[0], a.slice(1)), apply: (f, a, r) => { const l = unwrap(a[1], r); return r.call(f, a[0], isArr(l) ? Array.from(l) : []); },
  bind: (f, a) => new Native(f.name ?? '', (more, r) => r.call(f, a[0], [...a.slice(1), ...more])), toString: (f, a, r) => toStr(f, r),
};
const DATE = { __proto__: null };
for (const part of ['FullYear', 'Month', 'Date', 'Day', 'Hours', 'Minutes', 'Seconds', 'Milliseconds']) for (const zone of ['', 'UTC']) {
  const get = `get${zone}${part}`, set = `set${zone}${part}`;
  DATE[get] = (d) => new Date(d.t)[get]();
  if (part !== 'Day') DATE[set] = (d, a, r) => { const x = new Date(d.t); x[set](...a.slice(0, 4).map((v) => toNum(v, r))); d.t = x.getTime(); return d.t; };
}
Object.assign(DATE, {
  getTime: (d) => d.t, valueOf: (d) => d.t, setTime: (d, a, r) => (d.t = toNum(a[0], r)), getTimezoneOffset: (d) => new Date(d.t).getTimezoneOffset(), getYear: (d) => new Date(d.t).getFullYear() - 1900,
  toISOString: (d) => { if (Number.isNaN(d.t)) throw new ExprError('Invalid date', 'RangeError'); return new Date(d.t).toISOString(); },
});
for (const k of ['toString', 'toDateString', 'toTimeString', 'toUTCString', 'toGMTString']) DATE[k] = (d) => new Date(d.t)[k === 'toGMTString' ? 'toUTCString' : k]();
for (const k of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']) DATE[k] = (d, a, r) => {
  const o = {};
  if (a[1] instanceof Obj) for (const n of ['weekday', 'year', 'month', 'day', 'hour', 'minute', 'second', 'hour12', 'timeZone', 'dateStyle', 'timeStyle']) { const v = a[1].find(n); if (v !== undefined && typeof v !== 'object') o[n] = v; }
  try { return new Date(d.t)[k](typeof a[0] === 'string' ? a[0] : 'en-US', o); } catch (e) { throw new ExprError(e.message, 'RangeError'); }
};

const tableFor = (o) => (typeof o === 'string' ? TEXT : typeof o === 'number' ? NUMBER : isArr(o) ? LIST : o instanceof Obj ? OBJECT : isFn(o) ? CALL : o instanceof Regex ? REGEX : o instanceof Moment ? DATE : typeof o === 'boolean' ? { __proto__: null, toString: (b) => String(b), valueOf: (b) => b } : null);
const nothing = (o, k) => new ExprError(`Cannot read "${String(k).slice(0, 60)}" of ${o}`, 'TypeError');
const index = (k) => (typeof k === 'number' ? k : /^(0|[1-9]\d{0,9})$/.test(k) ? +k : -1);

function own(o, k, run) {
  if (o === null || o === undefined) throw nothing(o, k);
  if (typeof o === 'string') { if (k === 'length') return o.length; const i = index(k); return i >= 0 ? o[i] : UNSET; }
  if (isArr(o)) {
    if (k === 'length') return o.length;
    const i = index(k);
    if (i >= 0) return o[i];
    if (o instanceof MatchList) { if (k === 'index') return o.index; if (k === 'input') return o.input; if (k === 'groups') return o.named.length ? Obj.of(Object.fromEntries(o.named)) : undefined; }
    return UNSET;
  }
  if (o instanceof Obj) { for (let p = o, n = 0; p && n < 100; p = p.proto, n++) if (p.m.has(k)) return p.m.get(k); return UNSET; }
  if (o instanceof Closure) {
    if (k === 'prototype') return (o.proto ??= new Obj());
    if (k === 'length') return o.code.length;
    if (k === 'name') return o.code.name;
    return o.m?.has(k) ? o.m.get(k) : UNSET;
  }
  if (o instanceof Native) { if (k === 'name') return o.name; return o.m.has(k) ? o.m.get(k) : UNSET; }
  if (o instanceof Regex) { if (k === 'source' || k === 'flags' || k === 'lastIndex' || k === 'global') return o[k]; if (k === 'ignoreCase') return o.flags.includes('i'); if (k === 'multiline') return o.flags.includes('m'); }
  return UNSET;
}
export function getMember(o, k, run) {
  if (typeof k === 'number' && isArr(o)) return o[k];
  k = toKey(k, run);
  if (typeof k === 'number' && !(o instanceof Host) && !isArr(o) && typeof o !== 'string') k = String(k);
  checkKey(k);
  if (o instanceof Host) {
    const v = o.get(k, run);
    if (v !== undefined) return v;
    const inner = unwrap(o, run);
    if (inner === o || inner === null || inner === undefined) throw new ExprError(`There is no "${String(k).slice(0, 60)}" here`, 'ReferenceError');
    return getMember(inner, k, run);
  }
  const v = own(o, k, run);
  if (v !== UNSET) return v;
  const fn = tableFor(o)?.[k];
  return fn ? new Native(k, (args, r) => fn(o, args, r)) : undefined;
}
export function hasMember(o, k, run) {
  if (BLOCKED.has(k)) return false;
  if (o instanceof Host) return o.get(k, run) !== undefined;
  return own(o, k, run) !== UNSET || Boolean(tableFor(o)?.[k]);
}
export function callMember(o, k, args, run) {
  if (!(o instanceof Host)) {
    k = toKey(k, run);
    checkKey(k);
    const v = own(o, typeof k === 'number' && !isArr(o) ? String(k) : k, run);
    if (v !== UNSET) return run.call(v, o, args);
    const fn = tableFor(o)?.[k];
    if (fn) { run.tick(1); return fn(o, args, run); }
    throw new ExprError(`"${String(k).slice(0, 60)}" is not a function`, 'TypeError');
  }
  return run.call(getMember(o, k, run), o, args);
}
export function setMember(o, k, v, run) {
  if (typeof k !== 'number') k = checkKey(toKey(k, run));
  if (o === null || o === undefined) throw nothing(o, k);
  if (isArr(o)) {
    if (k === 'length') { const n = capList(toInt(v, run)); if (n < 0) throw new ExprError('Bad list length', 'RangeError'); o.length = n; return v; }
    const i = index(k);
    if (i < 0 || !Number.isInteger(i)) throw new ExprError('Only numbered items can be set on a list', 'TypeError');
    capList(i + 1);
    o[i] = v;
    return v;
  }
  if (o instanceof Obj && !o.frozen) { k = String(k); if (!o.m.has(k)) { run.tick(1); capList(o.m.size + 1); } o.m.set(k, v); return v; }
  if (o instanceof Closure) { if (k === 'prototype' && v instanceof Obj) o.proto = v; else (o.m ??= new Map()).set(String(k), v); return v; }
  if (o instanceof Regex && k === 'lastIndex') { o.lastIndex = Math.max(0, toInt(v, run)); return v; }
  if (o instanceof Host && o.set) { o.set(k, v, run); return v; }
  throw new ExprError(`"${String(k).slice(0, 60)}" cannot be changed`, 'TypeError');
}
export function deleteMember(o, k, run) {
  k = checkKey(String(toKey(k, run)));
  if (o instanceof Obj && !o.frozen) o.m.delete(k); else if (isArr(o) && index(k) >= 0) { if (index(k) < o.length) o[index(k)] = undefined; }
  return true;
}
export function keysOf(o, run) {
  o = unwrap(o, run);
  if (typeof o === 'string' || isArr(o)) { run.tick(o.length); capList(o.length); return Array.from({ length: o.length }, (_, i) => String(i)); }
  if (o instanceof Obj) { run.tick(o.m.size); return [...o.m.keys()]; }
  return [];
}
export function listOf(o, run) {
  o = unwrap(o, run);
  if (isArr(o)) { run.tick(o.length); return o; }
  if (typeof o === 'string') { capList(o.length); run.tick(o.length); return Array.from(o); }
  throw new ExprError('This cannot be listed', 'TypeError');
}
export function instanceOf(v, c, run) {
  if (c instanceof Native) { if (!c.is) return false; return c.is(unwrap(v, run)); }
  if (!(c instanceof Closure)) throw new ExprError('The right side of instanceof must be a function', 'TypeError');
  if (!(v instanceof Obj) || !c.proto) return false;
  for (let p = v.proto, n = 0; p && n < 100; p = p.proto, n++) if (p === c.proto) return true;
  return false;
}
export function construct(c, args, run) {
  if (c instanceof Native) { if (!c.make) throw new ExprError(`${c.name} cannot be created with new`, 'TypeError'); return c.make(args, run); }
  if (!(c instanceof Closure) || c.code.arrow) throw new ExprError('This cannot be created with new', 'TypeError');
  const o = new Obj(c.proto ??= new Obj()), r = run.call(c, o, args);
  return typeof r === 'object' && r !== null ? r : o;
}
export const errorValue = (e) => { const o = Obj.of({ name: e.name ?? 'Error', message: String(e.message ?? '') }, 'Error'); return o; };

// JSON, both ways, into and out of the values above.
export function fromJson(v, run, depth = 0) {
  run?.tick(1);
  if (depth > 60) throw new LimitError('The data is nested too deeply');
  if (isArr(v)) { capList(v.length); return v.map((x) => fromJson(x, run, depth + 1)); }
  if (v && typeof v === 'object') { const o = new Obj(); for (const k of Object.keys(v)) o.m.set(k, fromJson(v[k], run, depth + 1)); return o; }
  return v;
}
function toJson(v, run, depth = 0) {
  run.tick(1);
  if (depth > 60) throw new ExprError('The data is nested too deeply', 'TypeError');
  v = unwrap(v, run);
  if (v instanceof Moment) return new Date(v.t).toISOString();
  if (isArr(v)) return v.map((x) => toJson(x, run, depth + 1) ?? null);
  if (v instanceof Obj) { const o = Object.create(null); for (const [k, x] of v.m) { const y = toJson(x, run, depth + 1); if (y !== undefined) o[k] = y; } return o; }
  return (typeof v === 'object' && v !== null) || typeof v === 'function' ? undefined : v;
}

const native = (name, fn, more) => new Native(name, fn, more);
const lib = (name, fns, consts = {}) => { const o = new Obj(); for (const k of Object.keys(fns)) o.m.set(k, native(k, fns[k])); for (const k of Object.keys(consts)) o.m.set(k, consts[k]); o.frozen = true; o.name = name; return o; };
const math = {};
for (const k of ['abs', 'acos', 'acosh', 'asin', 'asinh', 'atan', 'atanh', 'cbrt', 'ceil', 'cos', 'cosh', 'exp', 'expm1', 'floor', 'fround', 'log', 'log10', 'log1p', 'log2', 'round', 'sign', 'sin', 'sinh', 'sqrt', 'tan', 'tanh', 'trunc']) {
  const f = Math[k];
  math[k] = (a, r) => { r.tick(1); const v = a[0]; return f(typeof v === 'number' ? v : toNum(v, r)); };
}
Object.assign(math, {
  atan2: (a, r) => Math.atan2(toNum(a[0], r), toNum(a[1], r)), pow: (a, r) => toNum(a[0], r) ** toNum(a[1], r), hypot: (a, r) => Math.hypot(...a.map((x) => toNum(x, r))),
  max: (a, r) => { let m = -Infinity; for (const x of a) { const n = toNum(x, r); if (Number.isNaN(n)) return NaN; if (n > m) m = n; } r.tick(a.length); return m; },
  min: (a, r) => { let m = Infinity; for (const x of a) { const n = toNum(x, r); if (Number.isNaN(n)) return NaN; if (n < m) m = n; } r.tick(a.length); return m; },
  random: (a, r) => r.random(),
});
const makeDate = (a, r) => {
  if (!a.length) return new Moment(r.now());
  if (a.length === 1) { const v = unwrap(a[0], r); return new Moment(v instanceof Moment ? v.t : typeof v === 'string' ? Date.parse(v) : toNum(v, r)); }
  return new Moment(new Date(...a.slice(0, 7).map((v) => toNum(v, r))).getTime());
};
const makeList = (a, r) => { if (a.length === 1 && typeof a[0] === 'number') { if (!Number.isInteger(a[0]) || a[0] < 0) throw new ExprError('Bad list length', 'RangeError'); r.tick(a[0] >> 2); return new Array(capList(a[0])); } return a.slice(); };
const makeRegex = (a, r) => (a[0] instanceof Regex ? new Regex(a[0].source, a[1] === undefined ? a[0].flags : S(a[1], r)) : new Regex(a[0] === undefined ? '' : S(a[0], r), a[1] === undefined ? '' : S(a[1], r)));
const props = (fns) => Object.fromEntries(Object.entries(fns).map(([k, f]) => [k, typeof f === 'function' ? native(k, f) : f]));
const obj = (v) => { if (!(v instanceof Obj) || v.frozen) throw new ExprError('An object was expected', 'TypeError'); return v; };
const isInt = (a) => Number.isInteger(a[0]);
const parseInteger = (a, r) => parseInt(S(unwrap(a[0], r), r), a[1] === undefined ? undefined : I(a[1], r));

export const STANDARD = new Map(Object.entries({
  Math: lib('Math', math, { PI: Math.PI, E: Math.E, LN2: Math.LN2, LN10: Math.LN10, LOG2E: Math.LOG2E, LOG10E: Math.LOG10E, SQRT2: Math.SQRT2, SQRT1_2: Math.SQRT1_2 }),
  JSON: lib('JSON', {
    parse: (a, r) => { const s = cap(S(a[0], r)); r.tick(s.length >> 3); let v; try { v = JSON.parse(s); } catch (e) { throw new ExprError('The text is not valid JSON', 'SyntaxError'); } return fromJson(v, r); },
    stringify: (a, r) => { const v = toJson(a[0], r); return v === undefined ? undefined : cap(JSON.stringify(v, null, a[2] === undefined ? undefined : typeof a[2] === 'number' ? Math.min(10, a[2]) : S(a[2], r).slice(0, 10))); },
  }),
  Number: native('Number', (a, r) => (a.length ? toNum(a[0], r) : 0), { make: (a, r) => (a.length ? toNum(a[0], r) : 0), is: () => false, props: props({ isInteger: isInt, isFinite: (a) => Number.isFinite(a[0]), isNaN: (a) => Number.isNaN(a[0]), parseFloat: (a, r) => parseFloat(S(a[0], r)), parseInt: parseInteger, MAX_VALUE: Number.MAX_VALUE, MIN_VALUE: Number.MIN_VALUE, EPSILON: Number.EPSILON, MAX_SAFE_INTEGER: Number.MAX_SAFE_INTEGER, MIN_SAFE_INTEGER: Number.MIN_SAFE_INTEGER, POSITIVE_INFINITY: Infinity, NEGATIVE_INFINITY: -Infinity, NaN }) }),
  String: native('String', (a, r) => (a.length ? S(a[0], r) : ''), { make: (a, r) => (a.length ? S(a[0], r) : ''), is: () => false, props: props({ fromCharCode: (a, r) => String.fromCharCode(...a.map((x) => toNum(x, r))), fromCodePoint: (a, r) => { try { return String.fromCodePoint(...a.map((x) => toNum(x, r))); } catch { throw new ExprError('Bad character code', 'RangeError'); } } }) }),
  Boolean: native('Boolean', (a, r) => truthy(a[0], r), { make: (a, r) => truthy(a[0], r), is: () => false }),
  Array: native('Array', makeList, { make: makeList, is: isArr, props: props({ isArray: (a, r) => isArr(unwrap(a[0], r)), of: (a) => a.slice(), from: (a, r) => { let l = unwrap(a[0], r); if (l instanceof Obj) { const n = capList(I(l.find('length'), r)); r.tick(n); l = Array.from({ length: Math.max(0, n) }, (_, i) => l.find(String(i))); } else l = Array.from(listOf(l, r)); return isFn(a[1]) ? l.map((x, i) => { r.tick(1); return r.call(a[1], undefined, [x, i]); }) : l; } }) }),
  Object: native('Object', (a) => (a[0] instanceof Obj ? a[0] : new Obj()), { make: () => new Obj(), is: (v) => typeof v === 'object' && v !== null, props: props({
    keys: (a, r) => keysOf(a[0], r), values: (a, r) => { const o = unwrap(a[0], r); return isArr(o) ? Array.from(o) : [...obj(o).m.values()]; }, entries: (a, r) => { const o = unwrap(a[0], r); return isArr(o) ? Array.from(o, (x, i) => [String(i), x]) : [...obj(o).m].map(([k, v]) => [k, v]); },
    assign: (a, r) => { const o = obj(a[0]); for (const s of a.slice(1)) if (s instanceof Obj) for (const [k, v] of s.m) setMember(o, k, v, r); return o; },
    freeze: (a) => a[0], create: (a) => new Obj(a[0] instanceof Obj ? a[0] : null), fromEntries: (a, r) => { const o = new Obj(); for (const e of listOf(a[0], r)) setMember(o, S(getMember(e, 0, r), r), getMember(e, 1, r), r); return o; },
  }) }),
  Function: native('Function', () => { throw new ExprError('Code cannot be made from text', 'TypeError'); }, { is: isFn }),
  Date: native('Date', (a, r) => new Date(r.now()).toString(), { make: makeDate, is: (v) => v instanceof Moment, props: props({ now: (a, r) => r.now(), parse: (a, r) => Date.parse(S(a[0], r)), UTC: (a, r) => Date.UTC(...a.slice(0, 7).map((v) => toNum(v, r))) }) }),
  RegExp: native('RegExp', makeRegex, { make: makeRegex, is: (v) => v instanceof Regex }),
  parseInt: native('parseInt', parseInteger), parseFloat: native('parseFloat', (a, r) => parseFloat(S(unwrap(a[0], r), r))),
  isNaN: native('isNaN', (a, r) => Number.isNaN(toNum(a[0], r))), isFinite: native('isFinite', (a, r) => Number.isFinite(toNum(a[0], r))),
}));
for (const name of ['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'EvalError']) {
  const make = (a, r) => errorValue({ name, message: a[0] === undefined ? '' : S(a[0], r) });
  STANDARD.set(name, native(name, make, { make, is: (v) => v instanceof Obj && v.cls === 'Error' && (name === 'Error' || v.find('name') === name) }));
}
