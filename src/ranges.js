// How small and how large every whole number in a program can get, from everything the program ever puts in it.
// Shared by the native and WebAssembly backends: they leave out overflow checks that can't fire, and divide the cheap way.
//
// A range belongs to a variable for the whole program: the ends of everything it's ever given, wherever that is. So it holds at
// any moment, whatever order things run in, and also when a failure puts back an earlier value. What comes in from outside
// (parameters, list elements, struct fields, text) can be anything.
(function (V) {
  'use strict';
  // Ends are exact below 2^53. From there on they're infinite, or 2^53 - 1 at the side where that says less.
  const LIMIT = 2 ** 53, ANY = [-Infinity, Infinity], isInt = (t) => !!t && t.k === 'int';
  const span = (lo, hi) => [lo <= -LIMIT ? -Infinity : lo >= LIMIT ? LIMIT - 1 : lo + 0, hi >= LIMIT ? Infinity : hi <= -LIMIT ? 1 - LIMIT : hi + 0];
  const both = (a, b) => (a && b ? [Math.min(a[0], b[0]), Math.max(a[1], b[1])] : a || b);
  const times = (x, y) => (x === 0 || y === 0 ? 0 : x * y);
  const over = (x, y) => { const q = Math.trunc(x / y); return Number.isNaN(q) ? 0 : q; };
  const corners = (f, a, b) => { const x = [f(a[0], b[0]), f(a[0], b[1]), f(a[1], b[0]), f(a[1], b[1])]; return [Math.min(...x), Math.max(...x)]; };
  const INT32 = [-(2 ** 31), 2 ** 31 - 1], small = (a) => a[0] >= 0 && a[1] <= INT32[1];

  function arith(op, a, b) {   // what `a op b` can be; the program stops where it doesn't fit in 64 bits, or can't divide
    switch (op) {
      case '+': return span(a[0] + b[0], a[1] + b[1]);
      case '-': return span(a[0] - b[1], a[1] - b[0]);
      case '*': return span(...corners(times, a, b));
      case '/': {
        const parts = [b[1] > 0 ? [Math.max(b[0], 1), b[1]] : null, b[0] < 0 ? [b[0], Math.min(b[1], -1)] : null].filter(Boolean).map((d) => corners(over, a, d));
        return parts.length ? span(...parts.reduce(both)) : null;
      }
      case '%': {   // takes the sign of a
        if (b[0] > 0 && a[0] >= 0 && a[1] < b[0]) return a;
        const m = Math.max(Math.abs(b[0]), Math.abs(b[1])) - 1;
        return m < 0 ? null : [a[0] < 0 ? Math.max(a[0], -m) : 0, a[1] > 0 ? Math.min(a[1], m) : 0];
      }
      // these work on the lowest 32 bits, with a sign
      case '&': return small(a) ? [0, small(b) ? Math.min(a[1], b[1]) : a[1]] : small(b) ? [0, b[1]] : INT32;
      case '|': case '^': return small(a) && small(b) ? [0, 2 ** (32 - Math.clz32(Math.max(a[1], b[1]))) - 1] : INT32;
      case '>>': return small(a) ? [0, a[1]] : INT32;
      case '<<': return INT32;
    }
    return ANY;
  }

  function work(prog) {
    const gives = new Map(), born = new Set(), now = new Map(), needs = new Map(), seen = new Set();   // gives: variable or function -> everything it's given. born: where the first of it is known
    const give = (rec, f) => { if (!gives.has(rec)) gives.set(rec, []); gives.get(rec).push(f); };
    const NOT = new Set(['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'stuck']);
    function visit(n, fn) {
      if (!n || typeof n !== 'object' || seen.has(n)) return; seen.add(n);
      if (Array.isArray(n)) { for (const x of n) visit(x, fn); return; }
      switch (n.kind) {
        case 'Let': if (n.rec && isInt(n.rec.type)) { born.add(n.rec); give(n.rec, { e: n.value }); } break;
        case 'Assign': if (n.target.kind === 'Ident' && n.target.rec && isInt(n.target.rec.type)) give(n.target.rec, n.op === '=' ? { e: n.value } : { e: { kind: 'Bin', op: n.op.slice(0, -1), l: n.target, r: n.value, idiv: true, ty: n.target.rec.type } }); break;
        case 'For':
          if (n.rec && isInt(n.rec.type)) { born.add(n.rec); give(n.rec, n.iter.kind === 'Range' ? { iter: n.iter } : { e: null, fixed: n.iter.ty && n.iter.ty.k === 'bytes' ? [0, 255] : ANY }); }
          break;
        case 'Return': if (fn && n.value) give(fn, { e: n.value }); break;
        case 'Import': if (n.module) visit(n.module.body, null); return;
        case 'Fn': {
          const r = n.rec && n.rec.kind === 'fn' && n.sig && isInt(n.sig.ret) ? n.rec : null;
          if (r) { if (n.body.voidTail) give(r, { e: null, fixed: ANY }); else give(r, { e: n.body, tail: true }); }
          visit(n.body, r); for (const k in n) if (k !== 'body' && !NOT.has(k)) visit(n[k], null);
          return;
        }
        case 'Lambda': fn = null; break;
      }
      for (const k in n) if (!NOT.has(k)) visit(n[k], fn);
    }
    visit(prog.body, null);
    for (const rec of gives.keys()) {
      if (rec.global) give(rec, { e: null, fixed: [0, 0] });                       // a function can see it before it's been given anything
      if (rec.kind !== 'fn' && !born.has(rec)) give(rec, { e: null, fixed: ANY });
    }
    // what a block's last line can be; null: no value ever comes out of it
    const tail = (b) => {
      const l = b.kind === 'Block' ? b.stmts[b.stmts.length - 1] : { kind: 'ExprStmt', expr: b };
      if (!l || b.voidTail) return ANY;
      return l.kind === 'ExprStmt' ? of(l.expr) : ['Return', 'Fail', 'Break', 'Continue'].includes(l.kind) ? null : ANY;
    };
    // The range of an expression, or null while nothing it needs has a value yet
    let known = null;      // once all is worked out: expression -> its range
    function of(e) {
      if (!e || !isInt(e.ty)) return ANY;
      if (!known) return find(e);
      let r = known.get(e); if (r === undefined) known.set(e, r = find(e)); return r;
    }
    function find(e) {
      switch (e.kind) {
        case 'Num': return typeof e.value === 'number' ? span(e.value, e.value) : ANY;
        case 'Ident': return e.range || (e.rec && gives.has(e.rec) ? now.get(e.rec) : ANY);
        case 'Unary': { const a = e.op === '-' ? of(e.e) : ANY; return a && span(-a[1], -a[0]); }
        case 'Bin': {
          if (!isInt(e.l.ty) || !isInt(e.r.ty)) return ANY;
          const a = of(e.l), b = of(e.r); return a && b && arith(e.op, a, b);
        }
        case 'Or': return both(of(e.l), of(e.r));
        case 'If': return e.else ? both(tail(e.then), tail(e.else)) : ANY;
        case 'Match': return e.arms.map((a) => tail(a.body)).reduce(both, null);
        case 'Block': return tail(e);
        case 'Try': return both(tail(e.body), tail(e.else));
        case 'Index': return e.obj.ty && e.obj.ty.k === 'bytes' ? [0, 255] : ANY;
        case 'Call': {
          const c = e.callee; if (!c || c.kind !== 'Ident') return ANY;
          if (!c.builtin) return c.rec && c.rec.kind === 'fn' && gives.has(c.rec) ? now.get(c.rec) : ANY;
          const [a, b] = e.args.map((x) => (isInt(x.ty) ? of(x) : ANY));
          if (c.name === 'len') return [0, 2 ** 48];
          if (c.name === 'code') return [0, 0x10ffff];
          if ((c.name === 'min' || c.name === 'max') && e.args.length === 2) { const m = Math[c.name]; return a && b && [m(a[0], b[0]), m(a[1], b[1])]; }
          return ANY;
        }
      }
      return ANY;
    }
    const got = (g) => {
      if (g.fixed) return g.fixed;
      if (g.iter) { const a = of(g.iter.lo), b = of(g.iter.hi); return a && b && span(a[0], Math.max(a[0], b[1] - 1)); }
      return g.tail ? tail(g.e) : of(g.e);
    };
    // whose ranges depend on whose
    for (const [rec, gs] of gives) {
      const mine = new Set(), look = (n) => {
        if (!n || typeof n !== 'object') return;
        if (Array.isArray(n)) { n.forEach(look); return; }
        if (n.kind === 'Lambda') return;
        if (n.kind === 'Ident' && n.rec) mine.add(n.rec);
        for (const k in n) if (!NOT.has(k)) look(n[k]);
      };
      gs.forEach((g) => { look(g.e); look(g.iter); });
      for (const r of mine) if (gives.has(r)) { if (!needs.has(r)) needs.set(r, []); needs.get(r).push(rec); }
    }
    // Widen until nothing changes: an end that keeps moving goes to infinity
    const times0 = new Map(), queue = [...gives.keys()], waiting = new Set(queue);
    for (let i = 0; i < queue.length; i++) {
      const rec = queue[i], old = now.get(rec) || null; waiting.delete(rec);
      let r = gives.get(rec).map(got).reduce(both, old); if (!r || (old && r[0] === old[0] && r[1] === old[1])) continue;
      const k = (times0.get(rec) || 0) + 1; times0.set(rec, k);
      if (k > 4 && old) r = [r[0] < old[0] ? -Infinity : r[0], r[1] > old[1] ? Infinity : r[1]];
      now.set(rec, r); for (const d of needs.get(rec) || []) if (!waiting.has(d)) { waiting.add(d); queue.push(d); }
    }
    // Then back: what each one is really given, now that the others have an end. What holds before a step still holds after it
    for (let k = 0; k < 2; k++) for (const rec of gives.keys()) { const r = gives.get(rec).map(got).reduce(both, null); if (r) now.set(rec, r); }
    known = new Map();
    return { of: (e) => of(e) || ANY, bin: (op, l, r) => { const a = of(l), b = of(r); return (a && b && arith(op, a, b)) || ANY; }, all: now };
  }
  // k, if c is 2^k. Otherwise -1: the logarithm alone can't tell 2^50 + 1 from 2^50
  V.log2 = (c) => { const k = Math.round(Math.log2(c)); return 2 ** k === c ? k : -1; };
  const done = new WeakMap();
  V.ranges = (prog) => { if (!done.has(prog)) done.set(prog, work(prog)); return done.get(prog); };
})(globalThis.Sprout);
