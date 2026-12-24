// The expression language: source text to a tree, and the tree to nested functions that run quickly.
// Nothing here calls eval or Function; an expression only ever sees the values in values.js.
import {
  Closure, ExprError, Host, LimitError, Native, Obj, Regex, Thrown, UNSET, add, arith, bits, callMember, capList, compare, construct, deleteMember, errorValue, getMember,
  hasMember, instanceOf, keysOf, listOf, looseEq, negate, setMember, strictEq, toKey, toNum, toStr, truthy, typeOf, unwrap,
} from './values.js';

const MAX_SOURCE = 300000, MAX_NESTING = 500;
export const MAX_STEPS = 1.5e6, MAX_CALLS = 180;

// ---------------------------------------------------------------- tokens

const KEYWORDS = new Set('break case catch const continue debugger default delete do else finally for function if in instanceof new return switch this throw try typeof var void while with class extends super import export yield await enum null true false'.split(' '));
const PUNCT = ['>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '**', '{', '}', '(', ')', '[', ']', ';', ',', '<', '>', '+', '-', '*', '/', '%', '&', '|', '^', '!', '~', '?', ':', '=', '.'];
const PUNCT_BY = new Map();
for (const s of PUNCT) { if (!PUNCT_BY.has(s[0])) PUNCT_BY.set(s[0], []); PUNCT_BY.get(s[0]).push(s); }
const ID_START = /[\p{L}\p{Nl}$_]/u, ID_PART = /[\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}$_\u200c\u200d]/u, BLANK = /[\s\u0000\ufeff]/;
const isBreak = (c) => c === '\n' || c === '\r' || c === '\u2028' || c === '\u2029';
const ASSIGN = new Set(['=', '+=', '-=', '*=', '/=', '%=', '**=', '<<=', '>>=', '>>>=', '&=', '|=', '^=', '&&=', '||=', '??=']);
const BINARY = { '??': 1, '||': 2, '&&': 3, '|': 4, '^': 5, '&': 6, '==': 7, '!=': 7, '===': 7, '!==': 7, '<': 8, '>': 8, '<=': 8, '>=': 8, instanceof: 8, in: 8, '<<': 9, '>>': 9, '>>>': 9, '+': 10, '-': 10, '*': 11, '/': 11, '%': 11, '**': 12 };

class Lexer {
  constructor(src) { this.src = src; this.pos = 0; this.end = 0; this.tok = null; }
  fail(message, at = this.tok?.at ?? this.pos) {
    const line = this.src.slice(0, at).split(/\r\n|[\r\n]/).length;
    return new ExprError(`${message} (line ${line})`, 'SyntaxError');
  }
  next() { this.end = this.pos; this.tok = this.read(); return this.tok; }
  read() {
    const { src } = this;
    let nl = false, p = this.pos;
    for (;;) {
      const c = src[p];
      if (c === undefined) break;
      if (isBreak(c)) { nl = true; p++; } else if (BLANK.test(c)) p++;
      else if (c === '/' && src[p + 1] === '/') { while (p < src.length && !isBreak(src[p])) p++; } else if (c === '/' && src[p + 1] === '*') {
        const e = src.indexOf('*/', p + 2);
        if (e < 0) throw this.fail('A comment is not closed', p);
        for (let i = p; i < e; i++) if (isBreak(src[i])) { nl = true; break; }
        p = e + 2;
      } else break;
    }
    const at = p, c = src[p], done = (type, v, extra) => { this.pos = p; return { type, v, nl, at, ...extra }; };
    if (c === undefined) return done('end', '');
    if (ID_START.test(c) || (c === '\\' && src[p + 1] === 'u')) {
      let s = '';
      while (p < src.length) {
        if (src[p] === '\\') { const m = /^\\u([0-9a-f]{4})/i.exec(src.slice(p, p + 6)); if (!m) throw this.fail('Bad escape', p); s += String.fromCharCode(parseInt(m[1], 16)); p += 6; } else if (ID_PART.test(src[p])) s += src[p++]; else break;
      }
      return done(KEYWORDS.has(s) ? 'key' : 'id', s);
    }
    if ((c >= '0' && c <= '9') || (c === '.' && src[p + 1] >= '0' && src[p + 1] <= '9')) {
      const rest = src.slice(p, p + 400);
      let m = /^0[xX][0-9a-fA-F_]+|^0[bB][01_]+|^0[oO][0-7_]+/.exec(rest);
      if (m) { p += m[0].length; return done('num', Number(m[0].replace(/_/g, ''))); }
      m = /^0[0-7]+(?![0-9.])/.exec(rest);
      if (m) { p += m[0].length; return done('num', parseInt(m[0], 8)); }
      m = /^(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?/.exec(rest);
      p += m[0].length;
      return done('num', Number(m[0].replace(/_/g, '')));
    }
    if (c === '"' || c === "'") {
      let s = '';
      p++;
      for (;;) {
        const x = src[p];
        if (x === undefined || x === '\n' || x === '\r') throw this.fail('A quoted text is not closed', at);
        if (x === c) { p++; break; }
        if (x === '\\') { const e = this.escape(p); s += e.s; p = e.p; } else { s += x; p++; }
      }
      return done('str', s);
    }
    if (c === '`') { p++; return done('tpl', '`'); }
    for (const s of PUNCT_BY.get(c) ?? []) if (src.startsWith(s, p)) {
      if (s === '?.' && src[p + 2] >= '0' && src[p + 2] <= '9') continue;
      p += s.length;
      return done('p', s);
    }
    throw this.fail(`Unexpected character ${JSON.stringify(c)}`, p);
  }
  escape(p) {
    const { src } = this, c = src[p + 1];
    const code = (n) => { const h = src.slice(p + 2, p + 2 + n); if (h.length !== n || !/^[0-9a-f]+$/i.test(h)) throw this.fail('Bad escape', p); return { s: String.fromCharCode(parseInt(h, 16)), p: p + 2 + n }; };
    switch (c) {
      case 'n': return { s: '\n', p: p + 2 };
      case 'r': return { s: '\r', p: p + 2 };
      case 't': return { s: '\t', p: p + 2 };
      case 'b': return { s: '\b', p: p + 2 };
      case 'v': return { s: '\v', p: p + 2 };
      case 'f': return { s: '\f', p: p + 2 };
      case '\r': return { s: '', p: p + (src[p + 2] === '\n' ? 3 : 2) };
      case '\n': case '\u2028': case '\u2029': return { s: '', p: p + 2 };
      case 'x': return code(2);
      case 'u': {
        if (src[p + 2] !== '{') return code(4);
        const m = /^\{([0-9a-f]{1,6})\}/i.exec(src.slice(p + 2, p + 11));
        if (!m || parseInt(m[1], 16) > 0x10ffff) throw this.fail('Bad escape', p);
        return { s: String.fromCodePoint(parseInt(m[1], 16)), p: p + 2 + m[0].length };
      }
      case undefined: throw this.fail('A quoted text is not closed', p);
      default: {
        const m = /^[0-7]{1,3}/.exec(src.slice(p + 1, p + 4));
        return m ? { s: String.fromCharCode(parseInt(m[0], 8) & 255), p: p + 1 + m[0].length } : { s: c, p: p + 2 };
      }
    }
  }
  // Called when the current token is "/" or "/=" and a value is expected.
  regex() {
    const { src } = this, at = this.tok.at;
    let p = at + 1, cls = false;
    for (;; p++) {
      const c = src[p];
      if (c === undefined || isBreak(c)) throw this.fail('A regular expression is not closed', at);
      if (c === '\\') p++; else if (cls) { if (c === ']') cls = false; } else if (c === '[') cls = true; else if (c === '/') break;
    }
    const body = src.slice(at + 1, p), flags = /^[a-z]*/i.exec(src.slice(p + 1, p + 20))[0];
    this.pos = p + 1 + flags.length;
    return { body, flags };
  }
}

// ---------------------------------------------------------------- tree

class Parser extends Lexer {
  constructor(src) { super(src); this.deep = 0; this.functions = 0; this.arrows = new Map(); this.next(); }
  is(v) { const { tok } = this; return (tok.type === 'p' || tok.type === 'key') && tok.v === v; }
  eat(v) { if (this.is(v)) { this.next(); return true; } return false; }
  need(v) { if (!this.eat(v)) throw this.fail(this.tok.type === 'end' ? `"${v}" is missing at the end` : `"${v}" was expected before "${String(this.tok.v).slice(0, 20)}"`); }
  name() { const { tok } = this; if (tok.type !== 'id') throw this.fail(`A name was expected before "${String(tok.v).slice(0, 20)}"`); this.next(); return tok.v; }
  nest(fn) { if (++this.deep > MAX_NESTING) throw this.fail('The expression is nested too deeply'); const r = fn(); this.deep--; return r; }
  semi() { if (this.eat(';')) return; if (this.is('}') || this.tok.type === 'end' || this.tok.nl) return; throw this.fail(`Unexpected "${String(this.tok.v).slice(0, 20)}"`); }

  program() {
    const body = [];
    while (this.tok.type !== 'end') body.push(this.statement());
    return { t: 'Program', body };
  }
  block() {
    this.need('{');
    const body = [], before = this.functions;
    while (!this.is('}')) { if (this.tok.type === 'end') throw this.fail('"}" is missing at the end'); body.push(this.statement()); }
    this.next();
    return { t: 'Block', body, fn: this.functions > before };
  }
  statement() { return this.nest(() => this.statement1()); }
  statement1() {
    const { tok } = this;
    if (tok.type === 'p') {
      if (tok.v === '{') return this.block();
      if (tok.v === ';') { this.next(); return { t: 'Empty' }; }
    }
    if (tok.type === 'key') switch (tok.v) {
      case 'var': case 'const': { const d = this.declare(tok.v); this.semi(); return d; }
      case 'function': { this.next(); const f = this.fn(this.name()); return { t: 'FunctionDeclaration', name: f.name, f }; }
      case 'if': {
        this.next(); this.need('(');
        const test = this.expr(); this.need(')');
        const yes = this.statement();
        return { t: 'If', test, yes, no: this.eat('else') ? this.statement() : null };
      }
      case 'while': { this.next(); this.need('('); const test = this.expr(); this.need(')'); return { t: 'While', test, body: this.statement() }; }
      case 'do': { this.next(); const body = this.statement(); this.need('while'); this.need('('); const test = this.expr(); this.need(')'); this.eat(';'); return { t: 'DoWhile', test, body }; }
      case 'for': return this.loop();
      case 'break': case 'continue': { this.next(); const label = this.tok.type === 'id' && !this.tok.nl ? this.name() : null; this.semi(); return { t: tok.v === 'break' ? 'Break' : 'Continue', label }; }
      case 'return': { this.next(); const v = this.is(';') || this.is('}') || this.tok.type === 'end' || this.tok.nl ? null : this.expr(); this.semi(); return { t: 'Return', v }; }
      case 'throw': { this.next(); const v = this.expr(); this.semi(); return { t: 'Throw', v }; }
      case 'switch': return this.switch();
      case 'try': {
        this.next();
        const body = this.block();
        let param = null, handler = null, last = null;
        const before = this.functions;
        if (this.eat('catch')) { if (this.eat('(')) { param = this.pattern(); this.need(')'); } handler = this.block(); }
        const fn = this.functions > before;
        if (this.eat('finally')) last = this.block();
        if (!handler && !last) throw this.fail('"catch" is missing after "try"');
        return { t: 'Try', body, param, handler, last, fn };
      }
      case 'with': { this.next(); this.need('('); const o = this.expr(); this.need(')'); return { t: 'With', o, body: this.statement() }; }
      case 'debugger': this.next(); this.semi(); return { t: 'Empty' };
      case 'class': case 'import': case 'export': case 'enum': throw this.fail(`"${tok.v}" is not supported`);
      default:
    }
    if (tok.type === 'id') {
      if (tok.v === 'let') {
        const save = [this.pos, this.end, this.tok];
        this.next();
        const decl = this.tok.type === 'id' || this.is('[') || this.is('{');
        [this.pos, this.end, this.tok] = save;
        if (decl) { const d = this.declare('let'); this.semi(); return d; }
      }
      const save = [this.pos, this.end, this.tok];
      this.next();
      if (this.is(':')) { this.next(); return { t: 'Label', name: tok.v, body: this.statement() }; }
      [this.pos, this.end, this.tok] = save;
    }
    const e = this.expr();
    this.semi();
    return { t: 'Expression', e };
  }
  declare(kind, noIn = false) {
    this.next();
    const list = [];
    do { const target = this.pattern(true); list.push({ target, init: this.eat('=') ? this.assign(noIn) : null }); } while (this.eat(','));
    return { t: 'Declare', kind, list };
  }
  loop() {
    const before = this.functions;
    this.next(); this.need('(');
    let init = null;
    const start = this.tok;
    if (this.is('var') || this.is('const')) init = this.declare(start.v, true);
    else if (start.type === 'id' && start.v === 'let') init = this.declare('let', true);
    else if (!this.is(';')) init = { t: 'Expression', e: this.expr(true), silent: true };
    const each = this.is('in') ? 'in' : this.tok.type === 'id' && this.tok.v === 'of' ? 'of' : null;
    if (each) {
      this.next();
      const target = init.t === 'Declare' ? init.list[0].target : this.toPattern(init.e);
      const over = this.expr(); this.need(')');
      const body = this.statement();
      return { t: 'ForEach', each, kind: init.t === 'Declare' ? init.kind : null, target, over, body, fn: this.functions > before };
    }
    this.need(';');
    const test = this.is(';') ? null : this.expr(); this.need(';');
    const step = this.is(')') ? null : this.expr(); this.need(')');
    const body = this.statement();
    return { t: 'For', init, test, step, body, fn: this.functions > before };
  }
  switch() {
    const before = this.functions;
    this.next(); this.need('(');
    const on = this.expr(); this.need(')'); this.need('{');
    const cases = [];
    while (!this.eat('}')) {
      let test = null;
      if (!this.eat('default')) { this.need('case'); test = this.expr(); }
      this.need(':');
      const body = [];
      while (!this.is('case') && !this.is('default') && !this.is('}')) { if (this.tok.type === 'end') throw this.fail('"}" is missing at the end'); body.push(this.statement()); }
      cases.push({ test, body });
    }
    return { t: 'Switch', on, cases, fn: this.functions > before };
  }

  // Names being declared or assigned: a name, a member, [a, b = 1, ...c] or {a, b: c}.
  pattern() {
    return this.nest(() => {
      if (this.eat('[')) {
        const items = [];
        let rest = null;
        while (!this.is(']')) {
          if (this.is(',')) { this.next(); items.push(null); continue; }
          if (this.eat('...')) { rest = this.pattern(); break; }
          items.push(this.withDefault());
          if (!this.is(']')) this.need(',');
        }
        this.need(']');
        return { t: 'ListPattern', items, rest };
      }
      if (this.eat('{')) {
        const items = [];
        let rest = null;
        while (!this.is('}')) {
          if (this.eat('...')) { rest = this.pattern(); break; }
          const short = this.tok.type === 'id', key = this.key();
          let target;
          if (this.eat(':')) target = this.withDefault();
          else { if (!short) throw this.fail('":" was expected'); target = { target: { t: 'Name', name: key.v }, init: this.eat('=') ? this.assign() : null }; }
          items.push({ key, ...target });
          if (!this.is('}')) this.need(',');
        }
        this.need('}');
        return { t: 'ObjectPattern', items, rest };
      }
      return { t: 'Name', name: this.name() };
    });
  }
  withDefault() { const target = this.pattern(); return { target, init: this.eat('=') ? this.assign() : null }; }
  toPattern(e) {
    const item = (x) => (x.t === 'Assign' && x.op === '=' ? { target: x.target, init: x.v } : { target: this.toPattern(x), init: null });
    if (e.t === 'Name' || e.t === 'Member' || e.t === 'ListPattern' || e.t === 'ObjectPattern') return e;
    if (e.t === 'List') {
      const rest = e.items.at(-1)?.t === 'Spread' ? this.toPattern(e.items.at(-1).e) : null;
      return { t: 'ListPattern', items: (rest ? e.items.slice(0, -1) : e.items).map((x) => x && item(x)), rest };
    }
    if (e.t === 'Object') return { t: 'ObjectPattern', items: e.items.map((x) => { if (!x.key) throw this.fail('This cannot be assigned to'); return { key: x.key, ...item(x.v) }; }), rest: null };
    throw this.fail('This cannot be assigned to');
  }

  fn(name, arrow = false) {
    this.functions++;
    const params = [];
    let rest = null;
    if (arrow && this.tok.type === 'id') params.push({ target: { t: 'Name', name: this.name() }, init: null });
    else {
      this.need('(');
      while (!this.is(')')) { if (this.eat('...')) { rest = this.pattern(); break; } params.push(this.withDefault()); if (!this.is(')')) this.need(','); }
      this.need(')');
    }
    if (arrow) {
      this.need('=>');
      if (!this.is('{')) return { t: 'Function', name, params, rest, arrow, body: [{ t: 'Return', v: this.assign() }] };
    }
    return { t: 'Function', name, params, rest, arrow, body: this.block().body };
  }
  // True when the bracket at the current token closes just before "=>".
  arrowAhead() {
    const at = this.tok.at;
    if (this.arrows.has(at)) return this.arrows.get(at);
    const save = [this.pos, this.end, this.tok], open = [];
    try {
      do {
        const { tok } = this;
        if (tok.type === 'end') break;
        if (tok.type === 'tpl') { const e = this.src.indexOf('`', this.pos); if (e < 0) break; this.pos = e + 1; }
        this.next();
        if (tok.type === 'p' && tok.v === '(') open.push(tok.at);
        else if (tok.type === 'p' && tok.v === ')') this.arrows.set(open.pop(), this.is('=>') && !this.tok.nl);
      } while (open.length);
    } catch (e) { if (!(e instanceof ExprError)) throw e; }
    for (const o of open) this.arrows.set(o, false);
    [this.pos, this.end, this.tok] = save;
    return this.arrows.get(at) ?? false;
  }

  expr(noIn = false) {
    let e = this.assign(noIn);
    if (this.is(',')) { const list = [e]; while (this.eat(',')) list.push(this.assign(noIn)); e = { t: 'Comma', list }; }
    return e;
  }
  assign(noIn = false) { return this.nest(() => this.assign1(noIn)); }
  assign1(noIn) {
    const { tok } = this;
    if (tok.type === 'id') {
      const save = [this.pos, this.end, this.tok];
      this.next();
      const arrow = this.is('=>');
      [this.pos, this.end, this.tok] = save;
      if (arrow) return this.fn('', true);
    } else if (tok.type === 'p' && tok.v === '(' && this.arrowAhead()) return this.fn('', true);
    const left = this.binary(this.unary(), 0, noIn);
    if (this.is('?')) {
      this.next();
      const yes = this.assign(); this.need(':');
      return { t: 'If?', test: left, yes, no: this.assign(noIn) };
    }
    if (this.tok.type === 'p' && ASSIGN.has(this.tok.v)) {
      const op = this.tok.v, target = op === '=' ? this.toPattern(left) : left;
      if (op !== '=' && target.t !== 'Name' && target.t !== 'Member') throw this.fail('This cannot be assigned to');
      this.next();
      return { t: 'Assign', op, target, v: this.assign(noIn) };
    }
    return left;
  }
  binary(left, min, noIn) {
    for (;;) {
      const op = this.tok.v, power = this.tok.type === 'p' || this.tok.type === 'key' ? (Object.hasOwn(BINARY, op) ? BINARY[op] : 0) : 0;
      if (!power || power <= min || (noIn && op === 'in')) return left;
      this.next();
      let right = this.unary();
      right = this.nest(() => this.binary(right, op === '**' ? power - 1 : power, noIn));
      left = { t: op === '&&' || op === '||' || op === '??' ? 'Logic' : 'Binary', op, a: left, b: right };
    }
  }
  unary() {
    const { tok } = this;
    if ((tok.type === 'p' && ['!', '-', '+', '~', '++', '--'].includes(tok.v)) || (tok.type === 'key' && ['typeof', 'void', 'delete'].includes(tok.v))) {
      this.next();
      const e = this.nest(() => this.unary());
      if (tok.v === '++' || tok.v === '--') { if (e.t !== 'Name' && e.t !== 'Member') throw this.fail('This cannot be changed'); return { t: 'Step', op: tok.v, target: e, before: true }; }
      if (tok.v === '-' && e.t === 'Value' && typeof e.v === 'number') return { t: 'Value', v: -e.v };
      return { t: 'Unary', op: tok.v, e };
    }
    const e = this.postfix(this.primary());
    if ((this.is('++') || this.is('--')) && !this.tok.nl) {
      if (e.t !== 'Name' && e.t !== 'Member') throw this.fail('This cannot be changed');
      const op = this.tok.v;
      this.next();
      return { t: 'Step', op, target: e, before: false };
    }
    return e;
  }
  args() {
    this.need('(');
    const list = [];
    while (!this.is(')')) { list.push(this.eat('...') ? { t: 'Spread', e: this.assign() } : this.assign()); if (!this.is(')')) this.need(','); }
    this.next();
    return list;
  }
  postfix(e, calls = true) {
    for (;;) {
      if (this.is('.')) { this.next(); const { tok } = this; if (tok.type !== 'id' && tok.type !== 'key') throw this.fail('A name was expected after "."'); this.next(); e = { t: 'Member', o: e, k: { t: 'Value', v: tok.v } }; } else if (this.is('[')) { this.next(); const k = this.expr(); this.need(']'); e = { t: 'Member', o: e, k }; } else if (calls && this.is('(')) e = { t: 'Call', f: e, args: this.args() }; else if (calls && this.is('?.')) {
        this.next();
        const chain = { t: 'Hole' };
        let rest;
        if (this.is('(')) rest = { t: 'Call', f: chain, args: this.args() };
        else if (this.eat('[')) { const k = this.expr(); this.need(']'); rest = { t: 'Member', o: chain, k }; } else { const { tok } = this; if (tok.type !== 'id' && tok.type !== 'key') throw this.fail('A name was expected after "?."'); this.next(); rest = { t: 'Member', o: chain, k: { t: 'Value', v: tok.v } }; }
        e = { t: 'Maybe', o: e, hole: chain, rest: this.postfix(rest) };
      } else if (calls && this.tok.type === 'tpl') throw this.fail('Tagged templates are not supported');
      else return e;
    }
  }
  key() {
    const { tok } = this;
    if (tok.type === 'id' || tok.type === 'key' || tok.type === 'str' || tok.type === 'num') { this.next(); return { t: 'Value', v: String(tok.v) }; }
    if (this.eat('[')) { const e = this.assign(); this.need(']'); return e; }
    throw this.fail('A name was expected');
  }
  primary() {
    const { tok } = this;
    switch (tok.type) {
      case 'num': case 'str': this.next(); return { t: 'Value', v: tok.v };
      case 'id':
        this.next();
        if (tok.v === 'undefined') return { t: 'Value', v: undefined };
        if (tok.v === 'NaN') return { t: 'Value', v: NaN };
        if (tok.v === 'Infinity') return { t: 'Value', v: Infinity };
        return { t: 'Name', name: tok.v };
      case 'tpl': return this.template();
      case 'key':
        switch (tok.v) {
          case 'null': this.next(); return { t: 'Value', v: null };
          case 'true': this.next(); return { t: 'Value', v: true };
          case 'false': this.next(); return { t: 'Value', v: false };
          case 'this': this.next(); return { t: 'This' };
          case 'function': { this.next(); return this.fn(this.tok.type === 'id' ? this.name() : ''); }
          case 'new': {
            this.next();
            const f = this.nest(() => this.postfix(this.primary(), false));
            return { t: 'New', f, args: this.is('(') ? this.args() : [] };
          }
          default: throw this.fail(`Unexpected "${tok.v}"`);
        }
      case 'p':
        if (tok.v === '(') { this.next(); const e = this.expr(); this.need(')'); return e.t === 'Name' || e.t === 'Member' ? { ...e } : { t: 'Group', e }; }
        if (tok.v === '[') {
          this.next();
          const items = [];
          while (!this.is(']')) { if (this.eat(',')) { items.push(null); continue; } items.push(this.eat('...') ? { t: 'Spread', e: this.assign() } : this.assign()); if (!this.is(']')) this.need(','); }
          this.next();
          return { t: 'List', items };
        }
        if (tok.v === '{') return this.object();
        if (tok.v === '/' || tok.v === '/=') { const { body, flags } = this.regex(); this.next(); return { t: 'Regex', body, flags }; }
        break;
      default:
    }
    throw this.fail(tok.type === 'end' ? 'The expression ends too soon' : `Unexpected "${String(tok.v).slice(0, 20)}"`);
  }
  object() {
    this.next();
    const items = [];
    while (!this.is('}')) {
      if (this.eat('...')) items.push({ spread: this.assign() });
      else {
        const short = this.tok.type === 'id', key = this.key();
        if (this.eat(':')) items.push({ key, v: this.assign() });
        else if (this.is('(')) items.push({ key, v: this.fn(key.t === 'Value' ? key.v : '') });
        else if (short) { const name = { t: 'Name', name: key.v }; items.push({ key, v: this.is('=') ? (this.next(), { t: 'Assign', op: '=', target: name, v: this.assign() }) : name }); } else throw this.fail('":" was expected');
      }
      if (!this.is('}')) this.need(',');
    }
    this.next();
    return { t: 'Object', items };
  }
  template() {
    const { src } = this, parts = [];
    let p = this.pos, s = '';
    for (;;) {
      const c = src[p];
      if (c === undefined) throw this.fail('A template text is not closed');
      if (c === '`') { p++; break; }
      if (c === '\\') { const e = this.escape(p); s += e.s; p = e.p; } else if (c === '$' && src[p + 1] === '{') {
        parts.push(s); s = '';
        this.pos = p + 2; this.next();
        parts.push(this.nest(() => this.expr()));
        if (!this.is('}')) throw this.fail('"}" was expected');
        p = this.pos;
      } else { s += c; p++; }
    }
    parts.push(s);
    this.pos = p; this.next();
    return { t: 'Template', parts };
  }
}

// ---------------------------------------------------------------- tree to functions

// Every compiled expression is (frame) => value and every compiled statement is (frame) => signal.
// A frame holds the variables of one function call, or of one turn of a loop that creates functions.
const BREAK = 1, CONTINUE = 2, RETURN = 3;
class Frame { constructor(size, up, run, self) { this.v = new Array(size).fill(undefined); this.up = up; this.run = run; this.self = self; } }

class Scope {
  constructor(up, space) { this.up = up; this.space = space; this.names = new Map(); this.with = null; }
  add(name, constant = false) { let s = this.names.get(name); if (!s) { s = { slot: this.space.size++, constant }; this.names.set(name, s); } return s; }
}
const names = (p, out = []) => { if (!p) return out; if (p.t === 'Name') out.push(p.name); else if (p.items) { for (const i of p.items) if (i) names(i.target, out); names(p.rest, out); } return out; };
function hoist(list, out) {
  for (const s of list) {
    if (!s) continue;
    switch (s.t) {
      case 'Declare': if (s.kind === 'var') for (const d of s.list) names(d.target, out); break;
      case 'FunctionDeclaration': break;
      case 'Block': hoist(s.body, out); break;
      case 'If': hoist([s.yes, s.no], out); break;
      case 'For': hoist([s.init, s.body], out); break;
      case 'ForEach': if (s.kind === 'var') names(s.target, out); hoist([s.body], out); break;
      case 'While': case 'DoWhile': case 'Label': case 'With': hoist([s.body], out); break;
      case 'Switch': for (const c of s.cases) hoist(c.body, out); break;
      case 'Try': hoist([s.body, s.handler, s.last], out); break;
      default:
    }
  }
  return out;
}

class Compiler {
  constructor() { this.globals = new Map(); this.top = true; }
  global(name) { let g = this.globals.get(name); if (!g) this.globals.set(name, g = { slot: this.globals.size, declared: false, constant: false }); return g; }

  // Finds a name: { up, slot } for a local variable, { global } otherwise, plus any `with` objects in between.
  resolve(scope, name) {
    const withs = [];
    let up = 0;
    for (let s = scope; s; s = s.up) {
      if (s.with) withs.push({ up, slot: s.with.slot });
      const hit = s.names.get(name);
      if (hit) return { up, slot: hit.slot, constant: hit.constant, withs };
      if (s.up && s.up.space !== s.space) up++;
    }
    return { global: this.global(name), withs };
  }
  reader(scope, name) {
    const r = this.resolve(scope, name);
    let get;
    if (r.global) {
      const g = r.global, { slot } = g;
      get = (f) => {
        const v = f.run.g[slot];
        if (v !== UNSET) return v;
        const e = f.run.env.lookup(name, f.run);
        if (e !== UNSET) return e;
        if (g.declared) return undefined;
        throw new ExprError(`"${name.slice(0, 60)}" is not defined`, 'ReferenceError');
      };
    } else {
      const { up, slot } = r;
      get = up === 0 ? (f) => f.v[slot] : up === 1 ? (f) => f.up.v[slot] : (f) => { let x = f; for (let i = up; i; i--) x = x.up; return x.v[slot]; };
    }
    for (const w of r.withs.reverse()) { const next = get, at = this.slot(w); get = (f) => { const o = at(f); return hasMember(o, name, f.run) ? getMember(o, name, f.run) : next(f); }; }
    return get;
  }
  slot({ up, slot }) { return (f) => { let x = f; for (let i = up; i; i--) x = x.up; return x.v[slot]; }; }
  writer(scope, name, declaring = false) {
    const r = this.resolve(scope, name);
    if (r.global) {
      const { global: g } = r, { slot } = g;
      return (f, v) => { if (g.constant && !declaring) throw new ExprError(`"${name}" cannot be changed`, 'TypeError'); f.run.g[slot] = v; };
    }
    const { up, slot, constant } = r;
    if (constant && !declaring) return () => { throw new ExprError(`"${name}" cannot be changed`, 'TypeError'); };
    return up === 0 ? (f, v) => { f.v[slot] = v; } : (f, v) => { let x = f; for (let i = up; i; i--) x = x.up; x.v[slot] = v; };
  }
  // (frame, value) => void for any assignment target.
  target(scope, p, declaring = false) {
    if (p.t === 'Name') return this.writer(scope, p.name, declaring);
    if (p.t === 'Member') { const o = this.e(scope, p.o), k = this.e(scope, p.k); return (f, v) => { setMember(o(f), k(f), v, f.run); }; }
    const items = p.items.map((i) => i && { to: this.target(scope, i.target, declaring), init: i.init && this.e(scope, i.init), key: i.key && this.e(scope, i.key) });
    const rest = p.rest && this.target(scope, p.rest, declaring);
    const put = (f, i, v) => i.to(f, v === undefined && i.init ? i.init(f) : v);
    if (p.t === 'ListPattern') return (f, v) => { const l = listOf(v, f.run); items.forEach((i, n) => { if (i) put(f, i, l[n]); }); if (rest) rest(f, Array.from(l).slice(items.length)); };
    return (f, v) => {
      if (v === null || v === undefined) throw new ExprError('Nothing to take values from', 'TypeError');
      const used = new Set();
      for (const i of items) { const k = i.key(f); used.add(String(k)); put(f, i, getMember(v, k, f.run)); }
      if (rest) { const o = new Obj(); for (const k of keysOf(v, f.run)) if (!used.has(k)) o.m.set(k, getMember(v, k, f.run)); rest(f, o); }
    };
  }

  // ---- statements

  // Declares let, const and functions of a statement list in `scope`.
  prepare(scope, list) {
    const fns = [];
    for (const s of list) {
      if (s.t === 'Declare' && s.kind !== 'var') for (const d of s.list) for (const n of names(d.target)) this.declare(scope, n, s.kind === 'const');
      if (s.t === 'FunctionDeclaration') { this.declare(scope, s.name); fns.push(s); }
    }
    return () => { const made = fns.map((s) => ({ put: this.writer(scope, s.name, true), make: this.e(scope, s.f) })); return (f) => { for (const m of made) m.put(f, m.make(f)); }; };
  }
  declare(scope, name, constant = false) {
    if (scope.space) scope.add(name, constant); else { const g = this.global(name); g.declared = true; g.constant ||= constant; }
  }
  list(scope, body) {
    const start = this.prepare(scope, body)(), run = body.filter((s) => s.t !== 'FunctionDeclaration' && s.t !== 'Empty').map((s) => this.s(scope, s)), n = run.length;
    if (n === 1) { const [a] = run; return (f) => { start(f); return a(f); }; }
    return (f) => { start(f); for (let i = 0; i < n; i++) { const r = run[i](f); if (r) return r; } return 0; };
  }
  // A scope for a block. It gets its own frame only when functions made inside may outlive one turn of a loop.
  inner(scope, own, build) {
    if (!own || !scope.space) { const s = new Scope(scope, scope.space ?? { size: 0 }); if (!scope.space) { const run = build(s), { space } = s; return (f) => run(new Frame(space.size, f, f.run, f.self)); } return build(s); }
    const s = new Scope(scope, { size: 0 }), run = build(s), { space } = s;
    return (f) => run(new Frame(space.size, f, f.run, f.self));
  }
  s(scope, n, label = null) {
    switch (n.t) {
      case 'Empty': return () => 0;
      case 'Expression': {
        const e = this.e(scope, n.e);
        if (this.top && !n.silent) return (f) => { f.run.tick(1); f.run.last = e(f); return 0; };
        return (f) => { f.run.tick(1); e(f); return 0; };
      }
      case 'Declare': {
        const parts = n.list.map((d) => {
          const to = this.target(scope, d.target, true), init = d.init && this.e(scope, this.named(d.init, d.target));
          if (init) return this.top ? (f) => { const v = init(f); to(f, v); f.run.lastVar = v; } : (f) => { to(f, init(f)); };
          return n.kind === 'var' ? null : (f) => { to(f, undefined); };
        }).filter(Boolean);
        if (parts.length === 1) { const [a] = parts; return (f) => { f.run.tick(1); a(f); return 0; }; }
        return (f) => { f.run.tick(1); for (const p of parts) p(f); return 0; };
      }
      case 'FunctionDeclaration': { this.declare(scope, n.name); const put = this.writer(scope, n.name, true), make = this.e(scope, n.f); return (f) => { put(f, make(f)); return 0; }; }
      case 'Block': return this.inner(scope, n.fn, (s) => this.list(s, n.body));
      case 'If': {
        const test = this.e(scope, n.test), yes = this.s(scope, n.yes), no = n.no ? this.s(scope, n.no) : () => 0;
        return (f) => (truthy(test(f), f.run) ? yes(f) : no(f));
      }
      case 'While': { const test = this.e(scope, n.test), body = this.s(scope, n.body); return (f) => { while (truthy(test(f), f.run)) { f.run.tick(1); const r = after(body(f), f, label); if (r === BREAK) break; if (r) return r - 10; } return 0; }; }
      case 'DoWhile': { const test = this.e(scope, n.test), body = this.s(scope, n.body); return (f) => { do { f.run.tick(1); const r = after(body(f), f, label); if (r === BREAK) break; if (r) return r - 10; } while (truthy(test(f), f.run)); return 0; }; }
      case 'For': return this.inner(scope, n.fn, (s) => {
        const own = n.fn, let_ = n.init?.t === 'Declare' && n.init.kind !== 'var';
        if (let_) for (const d of n.init.list) for (const x of names(d.target)) s.add(x, false);
        const init = n.init ? this.s(s, n.init) : () => 0, test = n.test ? this.e(s, n.test) : () => true, step = n.step ? this.e(s, n.step) : () => 0, body = this.s(s, n.body);
        return (f) => {
          init(f);
          while (truthy(test(f), f.run)) {
            f.run.tick(1);
            const r = after(body(f), f, label);
            if (r === BREAK) break;
            if (r) return r - 10;
            if (own && let_) { const g = new Frame(0, f.up, f.run, f.self); g.v = f.v.slice(); f = g; }
            step(f);
          }
          return 0;
        };
      });
      case 'ForEach': {
        const over = this.e(scope, n.over), keys = n.each === 'in';
        const turn = this.inner(scope, n.fn, (s) => {
          if (n.kind && n.kind !== 'var') for (const x of names(n.target)) s.add(x, false);
          const to = this.target(s, n.target, true), body = this.s(s, n.body);
          return (f) => { to(f, f.run.item); return body(f); };
        });
        return (f) => {
          const o = over(f);
          if (o === null || o === undefined) { if (keys) return 0; throw new ExprError('This cannot be listed', 'TypeError'); }
          const l = keys ? keysOf(o, f.run) : listOf(o, f.run);
          for (let i = 0; i < l.length; i++) { f.run.tick(1); f.run.item = l[i]; const r = after(turn(f), f, label); if (r === BREAK) break; if (r) return r - 10; }
          return 0;
        };
      }
      case 'Break': return (f) => { f.run.label = n.label; return BREAK; };
      case 'Continue': return (f) => { f.run.label = n.label; return CONTINUE; };
      case 'Return': { const v = n.v ? this.e(scope, n.v) : () => undefined; return (f) => { f.run.tick(1); f.run.ret = v(f); return RETURN; }; }
      case 'Throw': { const v = this.e(scope, n.v); return (f) => { throw new Thrown(v(f)); }; }
      case 'Label': { const body = this.s(scope, n.body, n.name); return (f) => { const r = body(f); if (r === BREAK && f.run.label === n.name) { f.run.label = null; return 0; } return r; }; }
      case 'With': {
        const o = this.e(scope, n.o);
        return this.inner(scope, false, (s) => { s.with = s.add('\0with'); const { slot } = s.with, body = this.s(s, n.body); return (f) => { f.v[slot] = o(scope.space ? f : f.up); return body(f); }; });
      }
      case 'Switch': {
        const on = this.e(scope, n.on);
        const go = this.inner(scope, n.fn, (s) => {
          const start = this.prepare(s, n.cases.flatMap((c) => c.body))();
          const cases = n.cases.map((c) => ({ test: c.test && this.e(s, c.test), body: c.body.filter((x) => x.t !== 'FunctionDeclaration').map((x) => this.s(s, x)) })), other = cases.findIndex((c) => !c.test);
          return (f) => {
            const v = f.run.item;
            start(f);
            let i = cases.findIndex((c) => c.test && strictEq(v, c.test(f), f.run));
            if (i < 0) i = other;
            if (i >= 0) for (; i < cases.length; i++) for (const b of cases[i].body) { const r = b(f); if (r === BREAK && !f.run.label) return 0; if (r) return r; }
            return 0;
          };
        });
        return (f) => { f.run.item = on(f); return go(f); };
      }
      case 'Try': {
        const body = this.s(scope, n.body), last = n.last && this.s(scope, n.last);
        const handler = n.handler && this.inner(scope, n.fn, (s) => { for (const x of names(n.param)) s.add(x); const to = n.param && this.target(s, n.param, true), b = this.s(s, n.handler); return (f) => { to?.(f, f.run.item); return b(f); }; });
        const guarded = !handler ? body : (f) => {
          const { depth } = f.run;
          try { return body(f); } catch (e) { f.run.depth = depth; f.run.item = caught(e); return handler(f); }
        };
        if (!last) return guarded;
        return (f) => {
          let r = 0, err = null;
          try { r = guarded(f); } catch (e) { caught(e); err = e; }
          const { ret, label: l, last: said } = f.run, x = last(f);
          if (x) return x;
          f.run.last = said;
          if (err) throw err;
          f.run.ret = ret; f.run.label = l;
          return r;
        };
      }
      default: throw new ExprError(`${n.t} is not supported`, 'SyntaxError');
    }
  }

  // ---- expressions

  named(e, target) { return e.t === 'Function' && !e.name && target.t === 'Name' ? { ...e, name: target.name, anonymous: true } : e; }
  args(scope, list) {
    if (list.some((a) => a.t === 'Spread')) {
      const parts = list.map((a) => (a.t === 'Spread' ? { all: this.e(scope, a.e) } : { one: this.e(scope, a) }));
      return (f) => { const out = []; for (const p of parts) { if (p.one) out.push(p.one(f)); else for (const x of listOf(p.all(f), f.run)) out.push(x); capList(out.length); } return out; };
    }
    const fns = list.map((a) => this.e(scope, a));
    if (fns.length === 0) return () => [];
    if (fns.length === 1) { const [a] = fns; return (f) => [a(f)]; }
    if (fns.length === 2) { const [a, b] = fns; return (f) => [a(f), b(f)]; }
    return (f) => fns.map((a) => a(f));
  }
  e(scope, n) {
    switch (n.t) {
      case 'Value': { const { v } = n; return () => v; }
      case 'Group': return this.e(scope, n.e);
      case 'Name': return this.reader(scope, n.name);
      case 'This': return (f) => f.self;
      case 'Hole': return (f) => f.run.hole;
      case 'Regex': new Regex(n.body, n.flags); return () => new Regex(n.body, n.flags);
      case 'Template': { const parts = n.parts.map((p) => (typeof p === 'string' ? p : this.e(scope, p))); return (f) => { let s = ''; for (const p of parts) s = add(s, typeof p === 'string' ? p : toStr(p(f), f.run), f.run); return s; }; }
      case 'List': {
        const items = n.items.map((i) => i ?? { t: 'Value', v: undefined });
        return this.args(scope, items);
      }
      case 'Object': {
        const items = n.items.map((i) => (i.key ? { k: this.e(scope, i.key), v: this.e(scope, i.v) } : { all: this.e(scope, i.spread) }));
        return (f) => { const o = new Obj(); f.run.tick(1); for (const i of items) { if (i.k) setMember(o, i.k(f), i.v(f), f.run); else { const s = i.all(f); if (s !== null && s !== undefined) for (const k of keysOf(s, f.run)) o.m.set(k, getMember(s, k, f.run)); } } return o; };
      }
      case 'Function': return this.fn(scope, n);
      case 'Comma': { const l = n.list.map((x) => this.e(scope, x)); return (f) => { let v; for (const x of l) v = x(f); return v; }; }
      case 'If?': { const t = this.e(scope, n.test), y = this.e(scope, n.yes), o = this.e(scope, n.no); return (f) => (truthy(t(f), f.run) ? y(f) : o(f)); }
      case 'Logic': {
        const a = this.e(scope, n.a), b = this.e(scope, n.b);
        if (n.op === '&&') return (f) => { const v = a(f); return truthy(v, f.run) ? b(f) : v; };
        if (n.op === '||') return (f) => { const v = a(f); return truthy(v, f.run) ? v : b(f); };
        return (f) => a(f) ?? b(f);
      }
      case 'Binary': return this.binary(n.op, this.e(scope, n.a), this.e(scope, n.b));
      case 'Unary': {
        if (n.op === 'typeof' && n.e.t === 'Name') { const r = this.e(scope, n.e); return (f) => { try { return typeOf(r(f)); } catch (e) { if (e.name === 'ReferenceError') return 'undefined'; throw e; } }; }
        if (n.op === 'delete') { if (n.e.t !== 'Member') return () => false; const o = this.e(scope, n.e.o), k = this.e(scope, n.e.k); return (f) => deleteMember(o(f), k(f), f.run); }
        const e = this.e(scope, n.e);
        switch (n.op) {
          case '-': return (f) => { const v = e(f); return typeof v === 'number' ? -v : negate(v, f.run); };
          case '+': return (f) => { const v = unwrap(e(f), f.run); return Array.isArray(v) && v.length > 1 ? v.slice() : toNum(v, f.run); };
          case '!': return (f) => !truthy(e(f), f.run);
          case '~': return (f) => ~toNum(e(f), f.run);
          case 'typeof': return (f) => typeOf(e(f));
          default: return (f) => { e(f); return undefined; };
        }
      }
      case 'Step': return this.change(scope, n.target, () => (f, v) => add(toNum(v, f.run), n.op === '++' ? 1 : -1, f.run), n.before);
      case 'Assign': {
        if (n.op === '=') { const to = this.target(scope, n.target), v = this.e(scope, this.named(n.v, n.target)); return n.target.t === 'Member' ? this.store(scope, n.target, v) : (f) => { const x = v(f); to(f, x); return x; }; }
        const op = n.op.slice(0, -1), b = this.e(scope, n.v);
        if (op === '&&' || op === '||' || op === '??') {
          const get = this.e(scope, n.target), to = this.target(scope, n.target);
          return (f) => { const v = get(f), keep = op === '&&' ? !truthy(v, f.run) : op === '||' ? truthy(v, f.run) : v !== null && v !== undefined; if (keep) return v; const x = b(f); to(f, x); return x; };
        }
        return this.change(scope, n.target, () => { let held; const calc = this.binary(op, () => held, b); return (f, v) => { held = v; return calc(f); }; }, true);
      }
      case 'Member': {
        const o = this.e(scope, n.o);
        if (n.k.t === 'Value') { const { v: k } = n.k; return (f) => getMember(o(f), k, f.run); }
        const k = this.e(scope, n.k);
        return (f) => getMember(o(f), k(f), f.run);
      }
      case 'Maybe': { const o = this.e(scope, n.o), rest = this.e(scope, n.rest); return (f) => { const v = o(f); if (v === null || v === undefined) return undefined; f.run.hole = v; return rest(f); }; }
      case 'Call': {
        const args = this.args(scope, n.args);
        if (n.f.t === 'Member') { const o = this.e(scope, n.f.o), k = this.e(scope, n.f.k); return (f) => { const x = o(f), y = k(f); return callMember(x, y, args(f), f.run); }; }
        const fn = this.e(scope, n.f);
        return (f) => { const g = fn(f); return f.run.call(g, undefined, args(f)); };
      }
      case 'New': { const c = this.e(scope, n.f), args = this.args(scope, n.args); return (f) => { f.run.tick(2); return construct(c(f), args(f), f.run); }; }
      default: throw new ExprError(`${n.t} is not supported`, 'SyntaxError');
    }
  }
  store(scope, target, v) { const o = this.e(scope, target.o), k = this.e(scope, target.k); return (f) => { const a = o(f), b = k(f), x = v(f); setMember(a, b, x, f.run); return x; }; }
  change(scope, target, make, after_) {
    const calc = make();
    if (target.t === 'Name') {
      const get = this.reader(scope, target.name), set = this.writer(scope, target.name);
      return (f) => { const v = get(f), x = calc(f, v); set(f, x); return after_ ? x : toNum(v, f.run); };
    }
    const o = this.e(scope, target.o), k = this.e(scope, target.k);
    return (f) => { const a = o(f), b = toKey(k(f), f.run), v = getMember(a, b, f.run), x = calc(f, v); setMember(a, b, x, f.run); return after_ ? x : toNum(v, f.run); };
  }
  binary(op, a, b) {
    switch (op) {
      case '+': return (f) => { const x = a(f), y = b(f); return typeof x === 'number' && typeof y === 'number' ? x + y : add(x, y, f.run); };
      case '-': return (f) => { const x = a(f), y = b(f); return typeof x === 'number' && typeof y === 'number' ? x - y : arith('-', x, y, f.run); };
      case '*': return (f) => { const x = a(f), y = b(f); return typeof x === 'number' && typeof y === 'number' ? x * y : arith('*', x, y, f.run); };
      case '/': return (f) => { const x = a(f), y = b(f); return typeof x === 'number' && typeof y === 'number' ? x / y : arith('/', x, y, f.run); };
      case '%': case '**': return (f) => arith(op, a(f), b(f), f.run);
      case '<': return (f) => { const x = a(f), y = b(f); return typeof x === 'number' && typeof y === 'number' ? x < y : compare('<', x, y, f.run); };
      case '>': return (f) => { const x = a(f), y = b(f); return typeof x === 'number' && typeof y === 'number' ? x > y : compare('>', x, y, f.run); };
      case '<=': case '>=': return (f) => compare(op, a(f), b(f), f.run);
      case '==': return (f) => looseEq(a(f), b(f), f.run);
      case '!=': return (f) => !looseEq(a(f), b(f), f.run);
      case '===': return (f) => strictEq(a(f), b(f), f.run);
      case '!==': return (f) => !strictEq(a(f), b(f), f.run);
      case 'in': return (f) => { const k = a(f); return hasMember(b(f), toKey(k, f.run), f.run); };
      case 'instanceof': return (f) => { const v = a(f); return instanceOf(v, b(f), f.run); };
      default: return (f) => bits(op, a(f), b(f), f.run);
    }
  }
  fn(scope, n) {
    const { top } = this;
    this.top = false;
    const space = { size: 0 }, s = new Scope(scope, space);
    const self = n.name && !n.arrow && !n.anonymous ? new Scope(scope, space) : null;
    const selfSlot = self ? self.add(n.name).slot : -1;
    if (self) s.up = self;
    for (const p of [...n.params.map((x) => x.target), n.rest]) for (const x of names(p)) s.add(x);
    const argsSlot = n.arrow ? -1 : s.add('arguments').slot;
    for (const x of hoist(n.body, [])) s.add(x);
    const simple = n.params.every((p) => p.target.t === 'Name' && !p.init), params = simple ? n.params.map((p) => s.names.get(p.target.name).slot) : n.params.map((p) => ({ to: this.target(s, p.target, true), init: p.init && this.e(s, p.init) }));
    const rest = n.rest && this.target(s, n.rest, true);
    const single = n.body.length === 1 && n.body[0].t === 'Return' && n.body[0].v ? this.e(s, n.body[0].v) : null;
    const body = single ? null : this.list(s, n.body);
    this.top = top;
    const code = { name: n.name || '', length: n.params.length, arrow: n.arrow, start(c, self_, args, run) {
      const f = new Frame(space.size, c.up, run, n.arrow ? c.self : self_);
      if (argsSlot >= 0) f.v[argsSlot] = args;
      if (selfSlot >= 0) f.v[selfSlot] = c;
      if (simple) for (let i = 0; i < params.length; i++) f.v[params[i]] = args[i];
      else for (let i = 0; i < params.length; i++) { const v = args[i]; params[i].to(f, v === undefined && params[i].init ? params[i].init(f) : v); }
      if (rest) rest(f, args.slice(params.length));
      if (single) return single(f);
      if (body(f) !== RETURN) return undefined;
      const v = run.ret;
      run.ret = undefined;
      return v;
    } };
    return (f) => new Closure(code, f, f.self);
  }
}
// Turns the signal of a loop body into: 0 carry on, BREAK leave the loop, 10 + signal pass it on.
function after(r, f, label) {
  if (!r) return 0;
  if (r === RETURN) return RETURN + 10;
  const { run } = f;
  if (run.label && run.label !== label) return r + 10;
  run.label = null;
  return r === BREAK ? BREAK : 0;
}
function caught(e) {
  if (e instanceof Thrown) return e.value;
  if (e instanceof LimitError) throw e;
  if (e instanceof RangeError && /call stack|recursion/i.test(e.message)) throw new LimitError('The expression calls itself too many times');
  if (e instanceof ExprError) return errorValue(e);
  throw e;
}

// ---------------------------------------------------------------- running

// Work shared by an expression and every other expression it reads.
export class Budget { constructor(steps = MAX_STEPS) { this.left = steps; this.depth = 0; this.until = 0; this.check = 0; } }

export class Run {
  constructor(program, env, budget) { this.g = new Array(program.slots).fill(UNSET); this.env = env; this.budget = budget; this.last = UNSET; this.lastVar = UNSET; this.ret = undefined; this.label = null; this.item = undefined; this.hole = undefined; }
  get depth() { return this.budget.depth; }
  set depth(n) { this.budget.depth = n; }
  tick(n) {
    const b = this.budget;
    if (!((b.left -= n) >= 0)) { b.left = 0; throw new LimitError(); }
    if ((b.check += n) > 20000) {
      b.check = 0;
      const now = Date.now();
      if (!b.until) b.until = now + 1500; else if (now > b.until) { b.left = 0; throw new LimitError(); }
    }
  }
  call(fn, self, args) {
    if (fn instanceof Native) { this.tick(1); return fn.fn(args, this, self); }
    if (fn instanceof Closure) {
      this.tick(2);
      const b = this.budget;
      if (++b.depth > MAX_CALLS) { b.left = 0; throw new LimitError('The expression calls itself too many times'); }
      const v = fn.code.start(fn, self, args, this);
      b.depth--;
      return v;
    }
    if (fn instanceof Host && fn.invoke) { this.tick(1); return fn.invoke(args, this); }
    throw new ExprError('This is not a function', 'TypeError');
  }
  now() { return this.env.now?.() ?? 0; }
  random() { return this.env.random(this); }
}

export function compileSource(source) {
  if (typeof source !== 'string') throw new ExprError('The expression is not text', 'SyntaxError');
  if (source.length > MAX_SOURCE) throw new ExprError('The expression is too long', 'SyntaxError');
  try {
    const tree = new Parser(source).program(), c = new Compiler(), scope = new Scope(null, null);
    for (const n of hoist(tree.body, [])) c.global(n).declared = true;
    const body = c.list(scope, tree.body);
    return { body, slots: c.globals.size };
  } catch (e) {
    if (e instanceof ExprError) throw e;
    if (e instanceof RangeError) throw new ExprError('The expression is nested too deeply', 'SyntaxError');
    throw e;
  }
}

// Runs a compiled program and returns the value of its last statement, or UNSET when there is none.
export function execute(program, env, budget = new Budget()) {
  const run = new Run(program, env, budget), { depth } = budget;
  try {
    const signal = program.body(new Frame(0, null, run, env.self));
    budget.depth = depth;
    if (signal === RETURN) return run.ret;
    return run.last !== UNSET ? run.last : run.lastVar;
  } catch (e) {
    budget.depth = depth;
    if (e instanceof RangeError) { budget.left = 0; throw new LimitError('The expression calls itself too many times'); }
    if (e instanceof Thrown) throw new ExprError(typeof e.value === 'object' && e.value !== null ? toStr(e.value, new Run(program, env, new Budget(2000))) : String(e.value).slice(0, 200), 'Thrown');
    throw e;
  }
}
