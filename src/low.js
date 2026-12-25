// A small language for the functions that work on WebAssembly's memory themselves (the longer ones in text.js), so that they can be read:
// numbers, addresses, `if` and `while`, and nothing else. Nothing is checked as they run, so they have to be right.
//
//   fn name(a, b: i64) -> i32 { ... }      a number is an i32, unless it says i64 or f64
//   let x = e                              a variable, of the type that e has
//   x = e, x += e, u16[p] = e              u8, u16, u32 (each an i32), i64, f64: what's in memory at p. u32[p, 8]: what's 8 bytes further on
//   if c { } else { }, while c { }, break, continue, return e, trap
//   + - * / % & | ^ << >> < <= > >=        for numbers from 0 up; with an s right behind (`<s`, `>>s`, `/s`) for numbers with a sign
//   == != ! ~ -, && and ||                 these two look at what's on the right only if they need to; `c ? a : b` works out both
//   HEAP, NEW, KEEP                        where memory ends, and so on (see wasm.js). Other names in capitals are fixed numbers
//   f(x)                                   another of these, one that wasm.js or text.js wrote, or a single instruction (see ONE)
// A number that's written out has the type of what it's used with.
(function (V) {
  'use strict';
  const I32 = 0x7f, I64 = 0x7e, F64 = 0x7c, EMPTY = 0x40, TYPE = { i32: I32, i64: I64, f64: F64 }, at = (t) => (t === I32 ? 0 : t === I64 ? 1 : 2);
  const OPS = {            // for an i32, an i64 and an f64
    '+': [0x6a, 0x7c, 0xa0], '-': [0x6b, 0x7d, 0xa1], '*': [0x6c, 0x7e, 0xa2], '/': [0x6e, 0x80, 0xa3], '%': [0x70, 0x82], '/s': [0x6d, 0x7f], '%s': [0x6f, 0x81],
    '&': [0x71, 0x83], '|': [0x72, 0x84], '^': [0x73, 0x85], '<<': [0x74, 0x86], '>>': [0x76, 0x88], '>>s': [0x75, 0x87],
    '==': [0x46, 0x51, 0x61], '!=': [0x47, 0x52, 0x62], '<': [0x49, 0x54, 0x63], '<s': [0x48, 0x53], '>': [0x4b, 0x56, 0x64], '>s': [0x4a, 0x55],
    '<=': [0x4d, 0x58, 0x65], '<=s': [0x4c, 0x57], '>=': [0x4f, 0x5a, 0x66], '>=s': [0x4e, 0x59],
  };
  const ASKS = new Set(['==', '!=', '<', '<s', '>', '>s', '<=', '<=s', '>=', '>=s']);
  const RANK = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '<s', '>', '>s', '<=', '<=s', '>=', '>=s'], ['<<', '>>', '>>s'], ['+', '-'], ['*', '/', '/s', '%', '%s']];
  const rank = new Map(RANK.flatMap((l, i) => l.map((o) => [o, i])));
  const MEM = { u8: [I32, 0x2d, 0x3a, 0], u16: [I32, 0x2f, 0x3b, 0], u32: [I32, 0x28, 0x36, 2], i64: [I64, 0x29, 0x37, 0], f64: [F64, 0x2b, 0x39, 0] };      // type, load, store, and how it lies
  // Single instructions: what comes in, what comes out, and their bytes. The first ones do the same for an i32 and an i64
  const ONE = {
    clz: [null, null, [0x67], [0x79]], ctz: [null, null, [0x68], [0x7a]], ones: [null, null, [0x69], [0x7b]], rotl: [null, null, [0x77], [0x89]],
    wide: [[I32], I64, [0xad]], low: [[I64], I32, [0xa7]], float: [[I32], F64, [0xb8]], floats: [[I64], F64, [0xb9]], addr: [[F64], I32, [0xfc, 3]], bits: [[F64], I64, [0xbd]], unbits: [[I64], F64, [0xbf]],
    copy: [[I32, I32, I32], 0, [0xfc, 10, 0, 0]], fill: [[I32, I32, I32], 0, [0xfc, 11, 0]], pages: [[], I32, [0x3f, 0]], more: [[I32], I32, [0x40, 0]],
  };
  const TOKEN = /[ \t\r]+|\/\/[^\n]*|(\n)|([A-Za-z_]\w*)|(0x[0-9a-fA-F]+|\d+)|((?:>>|<=|>=|<|>|\/|%)s(?!\w)|(?:<<|>>|[-+*&|^])=|<<|>>|<=|>=|==|!=|&&|\|\||->|.)/gy;
  const uleb = (n) => { const o = []; do { let b = n & 0x7f; n = Math.floor(n / 128); if (n) b |= 0x80; o.push(b); } while (n); return o; };
  const sleb = (v) => { let n = BigInt(v); const o = []; for (;;) { const b = Number(n & 0x7fn); n >>= 7n; if ((n === 0n && !(b & 0x40)) || (n === -1n && (b & 0x40))) { o.push(b); return o; } o.push(b | 0x80); } };

  // One function: its types, the types of its variables, and its code, in which a call is still a name and HEAP a word
  function compile(src, name, types, fixed) {
    const wrong = (what) => { throw new Error(`${name} in ${what}`); };
    const toks = []; let nl = false; TOKEN.lastIndex = 0;
    for (let m; TOKEN.lastIndex < src.length && (m = TOKEN.exec(src)); ) { if (m[1]) nl = true; else if (m[2] || m[3] || m[4]) { toks.push({ v: m[0], name: !!m[2], num: !!m[3], nl }); nl = false; } }
    let p = 0; const peek = () => (toks[p] || { v: '' }).v, eat = (v) => (peek() === v ? !!toks[p++] : false), need = (v) => { if (!eat(v)) wrong(`token ${p}: wanted ${v}, there's ${peek()} after ${toks.slice(Math.max(0, p - 6), p).map((t) => t.v).join(' ')}`); };
    // ---- reading it ----
    const commas = (end) => { const l = []; while (!eat(end)) { l.push(expr()); if (peek() !== end) need(','); } return l; };
    function atom() {
      const t = toks[p++]; if (!t) wrong('its end');
      if (t.num) return { k: 'num', v: BigInt(t.v) };
      if (t.v === '(') { const e = expr(); need(')'); return e; }
      if (t.v === '-') { const e = atom(); return e.k === 'num' ? { k: 'num', v: -e.v } : { k: 'bin', op: '-', l: { k: 'num', v: 0n }, r: e }; }
      if (t.v === '~') return { k: 'bin', op: '^', l: atom(), r: { k: 'num', v: -1n } };
      if (t.v === '!') return { k: 'not', e: atom() };
      if (!t.name) wrong(`expression: ${t.v}`);
      if (Object.hasOwn(MEM, t.v) && peek() === '[') { p++; const e = expr(); let off = 0; if (eat(',')) { const o = expr(); if (o.k !== 'num') wrong('a place that varies'); off = Number(o.v); } need(']'); return { k: 'mem', of: t.v, e, off }; }
      if (eat('(')) return { k: 'call', f: t.v, args: commas(')') };
      if (Object.hasOwn(fixed, t.v)) return { k: 'num', v: BigInt(fixed[t.v]) };
      return /^[A-Z]+$/.test(t.v) ? { k: 'global', v: t.v } : { k: 'var', v: t.v };
    }
    function bin(least) { let l = atom(); for (;;) { const t = toks[p], r = t && !t.nl ? rank.get(t.v) : undefined; if (r === undefined || r < least) return l; p++; l = { k: 'bin', op: t.v, l, r: bin(r + 1) }; } }
    function expr() { const c = bin(0); if (peek() !== '?') return c; p++; const a = expr(); need(':'); return { k: 'pick', c, a, b: expr() }; }
    // ---- writing it ----
    const code = [], locals = [], out = (...b) => code.push(...b); let depth = 0, scope = new Map(); const loops = [];
    const declare = (n, t) => { scope.set(n, { i: params.length + locals.length, t }); locals.push(t); return scope.get(n); };
    const find = (n) => scope.get(n) || wrong(`a variable that isn't there: ${n}`);
    const sigOf = (f) => types[f] || wrong(`a call of ${f}`);
    // the type of an expression; null: any (it's all numbers that are written out)
    const typeOf = (e) => {
      switch (e.k) {
        case 'num': return null; case 'var': return find(e.v).t; case 'global': case 'not': return I32; case 'mem': return MEM[e.of][0];
        case 'pick': return typeOf(e.a) || typeOf(e.b); case 'bin': return ASKS.has(e.op) || e.op === '&&' || e.op === '||' ? I32 : typeOf(e.l) || typeOf(e.r);
      }
      const o = Object.hasOwn(ONE, e.f) && ONE[e.f]; if (o) return o[0] ? o[1] : e.args.map(typeOf).find((x) => x) || null;
      return sigOf(e.f)[1][0] || 0;
    };
    const number = (v, t) => { if (t === F64) { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, Number(v), true); out(0x44, ...b); } else if (t === I64) out(0x42, ...sleb(BigInt.asIntN(64, v))); else out(0x41, ...sleb(BigInt.asIntN(32, v))); };
    function put(e, want) {
      const t = typeOf(e) ?? want ?? I32; if (want && t !== want) wrong(`types: ${JSON.stringify(e, (k, v) => (typeof v === 'bigint' ? String(v) : v))}`);
      switch (e.k) {
        case 'num': number(e.v, t); break;
        case 'var': out(0x20, ...uleb(find(e.v).i)); break;
        case 'global': out(0x23, { global: e.v }); break;
        case 'not': { const u = typeOf(e.e) || I32; put(e.e, u); out(u === I64 ? 0x50 : 0x45); break; }
        case 'mem': put(e.e, I32); out(MEM[e.of][1], MEM[e.of][3], ...uleb(e.off)); break;
        case 'pick': put(e.a, t); put(e.b, t); put(e.c, I32); out(0x1b); break;
        case 'bin': {
          if (e.op === '&&' || e.op === '||') { const and = e.op === '&&'; put(e.l, I32); out(0x04, I32); depth++; if (and) put(e.r, I32); else number(1n, I32); out(0x05); if (and) number(0n, I32); else put(e.r, I32); depth--; out(0x0b); break; }
          const u = ASKS.has(e.op) ? typeOf(e.l) || typeOf(e.r) || I32 : t, o = OPS[e.op][at(u)]; if (!o) wrong(`${e.op} of floats`); put(e.l, u); put(e.r, u); out(o); break;
        }
        case 'call': {
          const o = Object.hasOwn(ONE, e.f) && ONE[e.f], ins = o ? o[0] || e.args.map(() => t) : sigOf(e.f)[0]; if (ins.length !== e.args.length) wrong(`a call of ${e.f}`);
          e.args.forEach((a, i) => put(a, ins[i])); if (o) out(...(o[0] ? o[2] : o[2 + at(t)])); else out({ call: e.f });
        }
      }
      return t;
    }
    function block() { need('{'); const had = scope; scope = new Map(scope); while (!eat('}')) statement(); scope = had; }
    const jump = (to) => out(0x0c, ...uleb(depth - to));
    function statement() {
      if (eat(';')) return;
      if (eat('let')) {
        const n = toks[p++].v; let t = null; if (eat(':')) t = TYPE[toks[p++].v]; need('='); const e = expr(), v = [put(e, t || typeOf(e) || I32), 0]; out(0x21, ...uleb(declare(n, v[0]).i)); if (eat(',')) { toks.splice(p, 0, { v: 'let', name: true }); } return;
      }
      if (eat('if')) {
        put(expr(), I32); out(0x04, EMPTY); depth++; block();
        if (eat('else')) { out(0x05); if (peek() === 'if') statement(); else block(); } depth--; out(0x0b); return;
      }
      if (eat('while')) {
        out(0x02, EMPTY); const l = { out: ++depth }; out(0x03, EMPTY); l.again = ++depth; const c = expr();
        if (c.k !== 'num') { put({ k: 'not', e: c }); out(0x0d, ...uleb(depth - l.out)); } else if (c.v !== 1n) wrong('a loop that never or always runs');
        loops.push(l); block(); loops.pop(); jump(l.again); depth -= 2; out(0x0b, 0x0b); return;
      }
      if (eat('break')) { jump(loops[loops.length - 1].out); return; } if (eat('continue')) { jump(loops[loops.length - 1].again); return; }
      if (eat('trap')) { out(0x00); return; }
      if (eat('return')) { if (result.length) put(expr(), result[0]); out(0x0f); return; }
      const e = expr(), t = peek(), o = /^(.+)=$/.exec(t);
      if (t === '=' || (o && OPS[o[1]] && !ASKS.has(t))) {
        p++; const v = expr(), x = t === '=' ? v : { k: 'bin', op: o[1], l: e, r: v };
        if (e.k === 'var') { const to = find(e.v); put(x, to.t); out(0x21, ...uleb(to.i)); }
        else if (e.k === 'global') { put(x, I32); out(0x24, { global: e.v }); }
        else if (e.k === 'mem') { put(e.e, I32); put(x, MEM[e.of][0]); out(MEM[e.of][2], MEM[e.of][3], ...uleb(e.off)); }
        else wrong('a place to write to');
        return;
      }
      if (e.k !== 'call') wrong(`statement before ${t}`); if (put(e) !== 0) out(0x1a);
    }
    const [params, result] = types[name], names = [];
    need('fn'); p++; need('('); while (!eat(')')) { names.push(toks[p++].v); if (eat(':')) p++; eat(','); } while (peek() !== '{') p++;
    names.forEach((n, i) => scope.set(n, { i, t: params[i] }));
    block(); if (p !== toks.length) wrong('more than one function'); if (result.length) out(0x00);      // (it has returned before)
    return { locals, code };
  }
  // source: any number of functions. known: the types of the others they call, by name, to which theirs are added. fixed: numbers with a name.
  // Returns write(name, k): with what wasm.js gives to write with, or null if it isn't one of these.
  V.low = (source, known, fixed) => {
    const parts = new Map(), done = new Map();
    for (const src of source.split(/^(?=fn )/m)) {
      const m = /^fn (\w+)\(([^)]*)\)(?: -> (\w+))? \{/.exec(src); if (!m) continue; parts.set(m[1], src);
      known[m[1]] = [m[2].split(',').filter((x) => x.trim()).map((x) => TYPE[(x.split(':')[1] || 'i32').trim()]), m[3] ? [TYPE[m[3]]] : []];
    }
    const write = (name, k) => {
      if (!parts.has(name)) return null; if (!done.has(name)) done.set(name, compile(parts.get(name), name, known, fixed));
      const { locals, code } = done.get(name); for (const b of code) if (typeof b === 'number') k.op(b); else if (b.call) k.call(k.H[b.call] ?? k.IMP[b.call]); else k.op(k.GLOBALS[b.global]);
      return locals;
    };
    write.names = [...parts.keys()]; return write;
  };
})(globalThis.Sprout = globalThis.Sprout || {});
