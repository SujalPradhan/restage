// Regular expressions with a step budget. The browser's own RegExp cannot be interrupted,
// so a pattern from a file such as (a+)+$ could freeze the page; this matcher counts its work.

const WORD = /[A-Za-z0-9_]/;
const NEWLINE = new Set(['\n', '\r', '\u2028', '\u2029']);
const SPACE = /\s/;
const isDigit = (c) => c >= '0' && c <= '9';
const isWord = (c) => c !== undefined && WORD.test(c);
const MAX_GROUPS = 200, MAX_DEPTH = 60, MAX_NEST = 1500;

export function compileRegex(source, flags = '') {
  if (source.length > 5000) throw new SyntaxError('The regular expression is too long');
  if (/[^dgimsuy]/.test(flags) || new Set(flags).size !== flags.length) throw new SyntaxError('Unknown regular expression flag');
  const icase = flags.includes('i'), multi = flags.includes('m'), dotAll = flags.includes('s'), unicode = flags.includes('u');
  const names = [];
  let p = 0, groups = 0, depth = 0;
  const fail = (m) => { throw new SyntaxError(`Invalid regular expression: ${m}`); };
  const fold = (c) => (c === undefined ? c : c.toLowerCase());
  const total = (() => { let n = 0, cls = false; for (let i = 0; i < source.length; i++) { const c = source[i]; if (c === '\\') i++; else if (cls) { if (c === ']') cls = false; } else if (c === '[') cls = true; else if (c === '(' && (source[i + 1] !== '?' || (source[i + 2] === '<' && !'=!'.includes(source[i + 3])))) n++; } return n; })();
  if (total > MAX_GROUPS) fail('too many groups');

  // A node is { one(c) } for a single character, or { m(ctx, i, k) } where k(i) continues the match.
  const classEscape = (c) => {
    switch (c) {
      case 'd': return isDigit;
      case 'D': return (x) => !isDigit(x);
      case 'w': return isWord;
      case 'W': return (x) => !isWord(x);
      case 's': return (x) => SPACE.test(x);
      case 'S': return (x) => !SPACE.test(x);
      case 'p': case 'P': {
        if (!unicode) return null;
        const m = /^\{([A-Za-z_]+(?:=[A-Za-z_]+)?)\}/.exec(source.slice(p, p + 80));
        if (!m) fail('bad property name');
        p += m[0].length;
        let test;
        try { test = new RegExp(`^\\p{${m[1]}}$`, 'u'); } catch { fail('unknown property name'); }
        return c === 'p' ? (x) => test.test(x) : (x) => !test.test(x);
      }
      default: return null;
    }
  };
  const hex = (n) => {
    const h = source.slice(p, p + n);
    if (h.length !== n || !/^[0-9a-f]+$/i.test(h)) return null;
    p += n;
    return String.fromCharCode(parseInt(h, 16));
  };
  const charEscape = (c) => {
    switch (c) {
      case 'n': return '\n';
      case 'r': return '\r';
      case 't': return '\t';
      case 'v': return '\v';
      case 'f': return '\f';
      case '0': return '\0';
      case 'c': { const l = source[p]; if (l && /[a-z]/i.test(l)) { p++; return String.fromCharCode(l.charCodeAt(0) % 32); } return 'c'; }
      case 'x': return hex(2) ?? 'x';
      case 'u': {
        if (source[p] === '{') {
          const m = /^\{([0-9a-f]{1,6})\}/i.exec(source.slice(p, p + 10));
          if (m && parseInt(m[1], 16) <= 0xffff) { p += m[0].length; return String.fromCharCode(parseInt(m[1], 16)); }
          return 'u';
        }
        return hex(4) ?? 'u';
      }
      default: return c;
    }
  };
  const literal = (c) => { const f = icase ? fold(c) : c; return icase ? { one: (x) => x !== undefined && fold(x) === f } : { one: (x) => x === f }; };

  function charClass() {
    const negate = source[p] === '^';
    if (negate) p++;
    const singles = new Set(), ranges = [], tests = [];
    const atom = () => {
      let c = source[p++];
      if (c === undefined) fail('unfinished character class');
      if (c !== '\\') return c;
      c = source[p++];
      if (c === undefined) fail('unfinished escape');
      if (c === 'b') return '\b';
      const t = classEscape(c);
      if (t) { tests.push(t); return null; }
      return charEscape(c);
    };
    while (source[p] !== ']') {
      const a = atom();
      if (source[p] === '-' && source[p + 1] !== ']' && source[p + 1] !== undefined && a !== null) {
        p++;
        const b = atom();
        if (b === null) { singles.add(a); singles.add('-'); } else { if (b < a) fail('range out of order'); ranges.push([a, b]); }
      } else if (a !== null) singles.add(a);
    }
    p++;
    const hit = (c) => { if (singles.has(c)) return true; for (const [a, b] of ranges) if (c >= a && c <= b) return true; for (const t of tests) if (t(c)) return true; return false; };
    const any = icase ? (c) => hit(c) || hit(c.toLowerCase()) || hit(c.toUpperCase()) : hit;
    return { one: (c) => c !== undefined && any(c) !== negate };
  }

  function atom() {
    const c = source[p++];
    switch (c) {
      case '.': return { one: (x) => x !== undefined && (dotAll || !NEWLINE.has(x)) };
      case '^': return { zero: true, m: (x, i, k) => (i === 0 || (multi && NEWLINE.has(x.s[i - 1]))) && k(i) };
      case '$': return { zero: true, m: (x, i, k) => (i === x.s.length || (multi && NEWLINE.has(x.s[i]))) && k(i) };
      case '[': return charClass();
      case '(': return group();
      case '\\': {
        const e = source[p++];
        if (e === undefined) fail('unfinished escape');
        if (e === 'b' || e === 'B') return { zero: true, m: (x, i, k) => ((isWord(x.s[i - 1]) !== isWord(x.s[i])) === (e === 'b')) && k(i) };
        if (e >= '1' && e <= '9') {
          let n = e;
          while (isDigit(source[p] ?? '')) n += source[p++];
          if (+n <= total) return backref(() => +n);
          return literal(e);
        }
        if (e === 'k' && source[p] === '<') {
          const end = source.indexOf('>', p), name = source.slice(p + 1, end);
          if (end < 0) fail('bad group name');
          p = end + 1;
          return backref(() => names.find((g) => g[0] === name)?.[1] ?? fail('unknown group name'));
        }
        const t = classEscape(e);
        return t ? { one: (x) => x !== undefined && t(x) } : literal(charEscape(e));
      }
      case '*': case '+': case '?': return fail('nothing to repeat');
      default: return literal(c);
    }
  }
  const backref = (find) => ({ m: (x, i, k) => {
    const n = find(), a = x.caps[n * 2], b = x.caps[n * 2 + 1];
    if (a === undefined || b === undefined) return k(i);
    const want = x.s.slice(a, b), got = x.s.substr(i, want.length);
    x.tick(1 + (want.length >> 3));
    return (icase ? fold(want) === fold(got) : want === got) && k(i + want.length);
  } });

  function group() {
    if (++depth > MAX_DEPTH) fail('nested too deeply');
    let index = 0, look = null;
    if (source[p] === '?') {
      const n = source.slice(p, p + 3);
      if (n.startsWith('?:')) p += 2;
      else if (n.startsWith('?=') || n.startsWith('?!')) { look = n[1]; p += 2; } else if (n === '?<=' || n === '?<!') { look = `<${n[2]}`; p += 3; } else if (n.startsWith('?<')) {
        const end = source.indexOf('>', p), name = source.slice(p + 2, end);
        if (end < 0 || !/^[A-Za-z_$][\w$]*$/.test(name) || names.some((g) => g[0] === name)) fail('bad group name');
        index = ++groups; names.push([name, index]); p = end + 1;
      } else fail('unknown group');
    } else index = ++groups;
    const inner = alternation();
    if (source[p] !== ')') fail('unfinished group');
    p++; depth--;
    if (look) {
      const want = !look.endsWith('!'), behind = look[0] === '<';
      return { zero: true, m: (x, i, k) => {
        const saved = x.caps.slice();
        let ok = false;
        if (behind) { for (let j = i; j >= 0 && !ok; j--) { x.tick(1); ok = inner.m(x, j, (e) => e === i); } } else ok = inner.m(x, i, () => true);
        if (ok !== want) { x.caps = saved; return false; }
        if (!want) x.caps = saved;
        if (k(i)) return true;
        x.caps = saved;
        return false;
      } };
    }
    if (!index) return inner;
    return { zero: inner.zero, m: (x, i, k) => {
      const a = x.caps[index * 2], b = x.caps[index * 2 + 1];
      if (inner.m(x, i, (e) => {
        const pa = x.caps[index * 2], pb = x.caps[index * 2 + 1];
        x.caps[index * 2] = i; x.caps[index * 2 + 1] = e;
        if (k(e)) return true;
        x.caps[index * 2] = pa; x.caps[index * 2 + 1] = pb;
        return false;
      })) return true;
      x.caps[index * 2] = a; x.caps[index * 2 + 1] = b;
      return false;
    } };
  }

  function quantified() {
    const first = groups, a = atom(), last = groups;
    let lo, hi;
    const c = source[p];
    if (c === '*') { lo = 0; hi = Infinity; p++; } else if (c === '+') { lo = 1; hi = Infinity; p++; } else if (c === '?') { lo = 0; hi = 1; p++; } else if (c === '{') {
      const m = /^\{(\d{1,6})(,(\d{0,6}))?\}/.exec(source.slice(p, p + 20));
      if (!m) return a;
      lo = +m[1]; hi = m[2] ? (m[3] ? +m[3] : Infinity) : lo; p += m[0].length;
      if (hi < lo) fail('numbers out of order');
    } else return a;
    const lazy = source[p] === '?';
    if (lazy) p++;
    if (/^[*+?]/.test(source[p] ?? '')) fail('nothing to repeat');
    if (a.one) {
      const { one } = a;
      return { m: (x, i, k) => {
        const max = Math.min(hi, x.s.length - i);
        let n = 0;
        while (n < (lazy ? lo : max) && one(x.s[i + n])) { n++; x.tick(1); }
        if (n < lo) return false;
        if (lazy) for (;;) { x.tick(1); if (k(i + n)) return true; if (n >= max || !one(x.s[i + n])) return false; n++; }
        for (;; n--) { x.tick(1); if (k(i + n)) return true; if (n <= lo) return false; }
      } };
    }
    const clear = (x) => { for (let g = first + 1; g <= last; g++) x.caps[g * 2] = x.caps[g * 2 + 1] = undefined; };
    return { zero: lo === 0 || a.zero, m: (x, start, k) => {
      const step = (i, n) => {
        x.tick(1);
        const more = () => {
          if (n >= hi) return false;
          if (++x.nest > MAX_NEST) x.tick(Infinity);
          const saved = x.caps.slice();
          clear(x);
          const ok = a.m(x, i, (e) => (e === i && n >= lo ? false : step(e, n + 1)));
          x.nest--;
          if (!ok) x.caps = saved;
          return ok;
        };
        if (n < lo) return more();
        return lazy ? k(i) || more() : more() || k(i);
      };
      return step(start, 0);
    } };
  }

  function sequence() {
    const items = [];
    while (p < source.length && source[p] !== '|' && source[p] !== ')') items.push(quantified());
    const steps = items.map((n) => (n.one ? (x, i, k) => n.one(x.s[i]) && k(i + 1) : n.m));
    if (!steps.length) return { zero: true, m: (x, i, k) => k(i) };
    if (steps.length === 1) return { m: (x, i, k) => { x.tick(1); return steps[0](x, i, k); } };
    return { m: (x, i, k) => {
      const at = (n, j) => { x.tick(1); return n === steps.length ? k(j) : steps[n](x, j, (e) => at(n + 1, e)); };
      return at(0, i);
    } };
  }
  function alternation() {
    const options = [sequence()];
    while (source[p] === '|') { p++; options.push(sequence()); }
    return options.length === 1 ? options[0] : { m: (x, i, k) => { for (const o of options) if (o.m(x, i, k)) return true; return false; } };
  }

  const root = alternation();
  if (p < source.length) fail(`unexpected ${source[p]}`);
  // Returns null or { index, end, groups: [whole, first, ...], names: [[name, value]] }.
  return (s, from, tick, sticky = false) => {
    for (let i = from; i <= s.length; i++) {
      const x = { s, caps: [], tick, nest: 0 };
      let end = -1;
      tick(1);
      if (root.m(x, i, (e) => { end = e; return true; })) {
        const out = [s.slice(i, end)];
        for (let g = 1; g <= total; g++) out.push(x.caps[g * 2 + 1] === undefined ? undefined : s.slice(x.caps[g * 2], x.caps[g * 2 + 1]));
        return { index: i, end, groups: out, names: names.map(([n, g]) => [n, out[g]]) };
      }
      if (sticky) break;
    }
    return null;
  };
}
