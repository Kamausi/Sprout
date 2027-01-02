// How small and how large every whole number in a program can get, from everything the program ever puts in it.
// Shared by the native and WebAssembly backends: they leave out overflow checks that can't fire, and divide the cheap way.
//
// A range belongs to a variable for the whole program: the ends of everything it's ever given, wherever that is. So it holds at
// any moment, whatever order things run in, and also when a failure puts back an earlier value. What comes in from outside
// (parameters, list elements, struct fields, text) can be anything. But when nothing comes in from outside (`whole`: natively the
// program is all there is), what's in lists, fields and parameters is only what the program puts there, so they have a range too.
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
      case '>>>': { const by = b[0] === b[1] && b[0] >= 0 && b[0] < 32 ? b[0] : 0; return [0, small(a) ? Math.floor(a[1] / 2 ** by) : 2 ** (32 - by) - 1]; }      // (the sign is a bit like the others here)
      case '<<': return INT32;
    }
    return ANY;
  }

  const isList = (t) => !!t && (t.k === 'arr' || t.k === 'map'), GIVE_UP = {};
  function work(prog, whole) {
    const gives = new Map(), born = new Set(), now = new Map(), needs = new Map(), seen = new Set(), numbers = new Set();   // gives: variable or function -> everything it's given. born: where the first of it is known
    const give = (rec, f) => { if (!gives.has(rec)) gives.set(rec, []); gives.get(rec).push(f); };
    const NOT = new Set(['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'stuck']);
    // ---- who has the same list as whom (only for a whole program) ----
    // `let a = b`, handing b to a function, putting it in a field or in another list: from then on they have the same one, and a number put in
    // through one is there for the other. So all that may have the same list are together: a pot, with one range for all the numbers in it, and
    // one pot for all the lists in it. A slice has a list of its own, but the same numbers. What a field has is known by its name, for all
    // structs of that type together (`Point.x`), and what comes with a case of an enum by its place (`Shape#2.0`).
    let settled = false;      // once it's known what's put in each of them, no two can become one
    const pots = new Map(), put = [], last = (b) => (b.kind === 'Block' ? b.stmts[b.stmts.length - 1] : { kind: 'ExprStmt', expr: b });
    const root = (p) => { while (p.to) p = p.to; return p; }, fresh = () => ({ to: null, in: null }), LOST = fresh(); LOST.in = LOST;      // LOST: what code we can't see may write to
    const pot = (k) => { let p = pots.get(k); if (!p) pots.set(k, p = fresh()); return root(p); };
    const inside = (p) => { p = root(p); return root(p.in || (p.in = fresh())); };
    const join = (a, b) => {
      a = root(a); b = root(b); if (a === b) return a; if (settled) return LOST; if (b === LOST) [a, b] = [b, a];
      const x = a.in, y = b.in; b.to = a; if (x && y) join(x, y); else a.in = x || y; return root(a);
    };
    const called = (c) => (c.kind === 'Ident' ? c.rec : c.kind === 'Field' ? c.modRec : null) || null;
    const potOf = (e) => {
      switch (e.kind) {
        case 'Ident': return e.rec ? pot(e.rec) : LOST;
        case 'Field': return !e.modRec && e.obj.ty && e.obj.ty.k === 'struct' ? pot(`${e.obj.ty.name}.${e.name}`) : LOST;
        case 'Index': return isList(e.obj.ty) ? inside(potOf(e.obj)) : LOST;
        case 'Array': return pot(e);
        case 'Or': return join(potOf(e.l), potOf(e.r));
        case 'If': return e.else ? join(end(e.then), end(e.else)) : LOST;
        case 'Match': return e.arms.map((a) => end(a.body)).reduce(join, fresh());
        case 'Block': return end(e);
        case 'Try': return join(end(e.body), end(e.else));
        case 'Call': {
          const c = e.callee, a = e.args; if (!c.builtin) { const f = called(c); return f && f.kind === 'fn' ? pot(f) : LOST; }
          if (c.name === 'array' || c.name === 'dict' || c.name === 'keys' || c.name === 'split') return pot(e);
          if (c.name === 'slice' || c.name === 'values') return potOf(a[0]);
          if (c.name === 'concat') return join(potOf(a[0]), potOf(a[1]));
          if (c.name === 'pop') return inside(potOf(a[0]));
        }
      }
      return LOST;
    };
    const end = (b) => { const l = last(b); return !l || b.voidTail ? LOST : l.kind === 'ExprStmt' ? potOf(l.expr) : ['Return', 'Fail', 'Break', 'Continue'].includes(l.kind) ? fresh() : LOST; };
    const same = (p, e) => join(p, isList(e.ty) ? potOf(e) : LOST);
    const goes = (e, t, k, g) => { if (isInt(t)) give(k, g || { e }); else if (isList(t)) same(pot(k), e); else if (!t || t.k === 'any' || t.k === 'fn') throw GIVE_UP; };
    const goesIn = (e, t, p, g) => { if (isInt(t)) put.push([p, g || { e }]); else if (isList(t)) same(inside(p), e); else if (!t || t.k === 'any' || t.k === 'fn') throw GIVE_UP; };
    const early = new Set(), zero = (t) => {      // a function can look at a struct outside functions before it's been given anything: it's all zeros then
      if (!t || t.k !== 'struct' || early.has(t.name)) return; early.add(t.name);
      for (const f of (prog.structs.get(t.name) || { fields: [] }).fields) { if (isInt(f.type)) give(`${t.name}.${f.name}`, { e: null, fixed: [0, 0] }); zero(f.type); }
    };
    // These only look at the lists they're given
    const LOOKS = new Set(['print', 'str', 'len', 'keys', 'has', 'remove', 'sort', 'join', 'bytes_from', 'slice', 'values', 'concat', 'pop', ...V.INTO_BYTES.keys()]);
    const changed = (n) => (n.op === '=' ? { e: n.value } : { e: { kind: 'Bin', op: n.op.slice(0, -1), l: n.target, r: n.value, idiv: true, ty: n.target.ty } });
    function also(n, fn) {
      if (isList(n.ty)) potOf(n);      // (`(a or b)[0]`: that's one of two lists, so these are together, also if it's only read)
      if (n.rec && n.rec.global && n.kind !== 'Ident') zero(n.rec.type);
      switch (n.kind) {
        case 'Let': if (isList(n.rec.type)) same(pot(n.rec), n.value); return;
        case 'Assign': {
          const t = n.target; if (t.kind === 'Ident') { if (isList(t.ty)) same(potOf(t), n.value); return; }
          if (t.kind === 'Index') { if (isList(t.obj.ty)) goesIn(n.value, t.obj.ty.of, potOf(t.obj), changed(n)); else if (t.obj.ty.k !== 'bytes') throw GIVE_UP; return; }
          if (t.kind !== 'Field' || t.obj.ty.k !== 'struct') throw GIVE_UP; goes(n.value, t.ty, `${t.obj.ty.name}.${t.name}`, changed(n)); return;
        }
        case 'For': if (n.iter.kind !== 'Range' && isList(n.rec.type)) join(pot(n.rec), inside(potOf(n.iter))); return;
        case 'If': if (n.bind) { born.add(n.rec); goes(n.cond, n.rec.type, n.rec); } return;
        case 'Match': for (const a of n.arms) (a.pat && a.pat.recs || []).forEach((r, i) => {
          if (!r) return; const k = `${a.pat.en}#${a.pat.idx}.${i}`; born.add(r); if (r.global) zero(r.type);
          if (isInt(r.type)) give(r, { of: k }); else if (isList(r.type)) join(pot(r), pot(k));
        }); return;
        case 'StructLit': for (const f of n.fields) goes(f.value, prog.structs.get(n.name).fields.find((x) => x.name === f.name).type, `${n.name}.${f.name}`); return;
        case 'EnumLit': prog.enums.get(n.en).variants[n.idx].fields.forEach((f, i) => goes(n.args[i], f.type, `${n.en}#${n.idx}.${i}`)); return;
        case 'Array': for (const x of n.items) goesIn(x, n.ty.of, pot(n)); return;
        case 'Return': if (fn && n.value && isList(n.value.ty)) same(pot(fn), n.value); return;
        case 'Call': {
          const c = n.callee, f = called(c), lists = n.args.filter((a) => isList(a.ty));
          if (c.builtin) { if (c.name === 'push') goesIn(n.args[1], n.args[0].ty.of, potOf(n.args[0])); else if (c.name === 'array') goesIn(n.args[1], n.args[1].ty, pot(n)); else if (!LOOKS.has(c.name)) for (const a of lists) join(potOf(a), LOST); return; }
          if (f && f.kind === 'fn' && f.fn && f.fn.params) { f.fn.params.forEach((p, i) => { if (!p.inout) { born.add(p.rec); goes(n.args[i], p.type, p.rec); } }); return; }
          if (!f || f.kind !== 'extern' || n.args.some((a) => a.ty.k === 'struct' || a.ty.k === 'enum')) throw GIVE_UP;
          for (const a of lists) join(potOf(a), LOST); return;
        }
        case 'Ident': if (n.rec && n.rec.kind === 'fn') throw GIVE_UP; return;      // a function used as a value: who calls it?
        case 'Lambda': case 'Sync': case 'Race': case 'Spawn': throw GIVE_UP;
      }
    }
    function visit(n, fn) {
      if (!n || typeof n !== 'object' || seen.has(n)) return; seen.add(n);
      if (Array.isArray(n)) { for (const x of n) visit(x, fn); return; }
      if (whole) also(n, fn);
      switch (n.kind) {
        case 'Call': if (whole) { visit(n.args, fn); return; } break;
        case 'Num': if (isInt(n.ty) && typeof n.value === 'number') numbers.add(Math.abs(n.value)); return;
        case 'Let': if (n.rec && isInt(n.rec.type)) { born.add(n.rec); give(n.rec, { e: n.value, first: true }); } break;
        case 'Assign': if (n.target.kind === 'Ident' && n.target.rec && isInt(n.target.rec.type)) give(n.target.rec, n.op === '=' ? { e: n.value } : { e: { kind: 'Bin', op: n.op.slice(0, -1), l: n.target, r: n.value, idiv: true, ty: n.target.rec.type } }); break;
        case 'For':
          if (n.rec && isInt(n.rec.type)) { born.add(n.rec); give(n.rec, n.iter.kind === 'Range' ? { iter: n.iter.says || n.iter } : whole && isList(n.iter.ty) ? { pot: potOf(n.iter) } : { e: null, fixed: n.iter.ty && n.iter.ty.k === 'bytes' ? [0, 255] : ANY }); }
          break;
        case 'Return': if (fn && n.value && isInt(n.value.ty)) give(fn, { e: n.value }); break;
        case 'Import': if (n.module) for (const x of n.module.body) visit(x, null); return;
        case 'Fn': {
          if (whole && !(n.rec && n.rec.reachable)) return;      // (nobody calls it)
          const t = n.rec && n.rec.kind === 'fn' && n.sig ? n.sig.ret : null, r = isInt(t) || (whole && isList(t)) ? n.rec : null;
          if (r) { if (isList(t)) join(pot(r), end(n.body)); else if (n.body.voidTail) give(r, { e: null, fixed: ANY }); else give(r, { e: n.body, tail: true }); }
          visit(n.body, r); for (const k in n) if (k !== 'body' && !NOT.has(k)) visit(n[k], null);
          return;
        }
        case 'Lambda': fn = null; break;
      }
      for (const k in n) if (!NOT.has(k)) visit(n[k], fn);
    }
    visit(prog.body, null); settled = true; for (const [p, g] of put) give(root(p), g); if (whole) give(LOST, { e: null, fixed: ANY });
    for (const rec of gives.keys()) {
      if (typeof rec === 'string' || !rec.name) continue;
      if (rec.global) give(rec, { e: null, fixed: [0, 0] });                       // a function can see it before it's been given anything
      if (rec.kind !== 'fn' && !born.has(rec)) give(rec, { e: null, fixed: ANY });
    }
    // what a block's last line can be; null: no value ever comes out of it
    const tail = (b) => {
      const l = b.kind === 'Block' ? b.stmts[b.stmts.length - 1] : { kind: 'ExprStmt', expr: b };
      if (!l || b.voidTail) return ANY;
      return l.kind === 'ExprStmt' ? of(l.expr) : ['Return', 'Fail', 'Break', 'Continue'].includes(l.kind) ? null : ANY;
    };
    let reader = null;      // whoever is being worked out needs all that it reads
    const read = (k) => { if (!gives.has(k)) return ANY; if (reader !== null) { let s = needs.get(k); if (!s) needs.set(k, s = new Set()); s.add(reader); } return now.get(k) || null; };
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
        case 'Ident': return e.range || (e.rec ? read(e.rec) : ANY);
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
        case 'Index': return e.obj.ty && e.obj.ty.k === 'bytes' ? [0, 255] : whole && isList(e.obj.ty) ? read(potOf(e.obj)) : ANY;
        case 'Field': return whole && !e.modRec && e.obj.ty && e.obj.ty.k === 'struct' ? read(`${e.obj.ty.name}.${e.name}`) : ANY;
        case 'Call': {
          const c = e.callee; if (!c) return ANY;
          if (!c.builtin) { const f = called(c); return f && f.kind === 'fn' ? read(f) : ANY; }
          if (whole && c.name === 'pop' && isList(e.args[0].ty)) return read(potOf(e.args[0]));
          const [a, b] = e.args.map((x) => (isInt(x.ty) ? of(x) : ANY));
          if (c.name === 'len') return [0, 2 ** 48];
          if (c.name === 'code') return [0, 0x10ffff];
          if (c.name === 'read_i32') return [-(2 ** 31), 2 ** 31 - 1];
          if ((c.name === 'min' || c.name === 'max') && e.args.length === 2) { const m = Math[c.name]; return a && b && [m(a[0], b[0]), m(a[1], b[1])]; }
          return ANY;
        }
      }
      return ANY;
    }
    const got = (g) => {
      if (g.fixed) return g.fixed; if (g.pot) return read(root(g.pot)); if (g.of) return read(g.of);
      if (g.iter) { const a = of(g.iter.lo), b = of(g.iter.hi); return a && b && span(a[0], Math.max(a[0], b[1] - 1)); }
      return g.tail ? tail(g.e) : of(g.e);
    };
    // Widen until nothing changes. An end that keeps moving goes to the next number that stands in the program: what's in there after `% 1000`,
    // `min(x, 255)` or `& 7` never gets past it. After a few of those it goes to infinity.
    const marks = [...new Set([0, 2 ** 31, 2 ** 48, ...numbers].flatMap((c) => [c - 1, c]))].filter((c) => c >= 0 && c < LIMIT).sort((a, b) => a - b);
    const past = (x) => { let lo = 0, hi = marks.length; while (lo < hi) { const m = (lo + hi) >> 1; if (marks[m] < x) lo = m + 1; else hi = m; } return lo < marks.length ? marks[lo] : Infinity; };       // the first that's at least x
    const down = (x) => (x >= 0 ? 0 : -past(-x)), up = (x) => (x <= 0 ? 0 : past(x));
    const times0 = new Map(), queue = [...gives.keys()], waiting = new Set(queue);
    for (let i = 0; i < queue.length; i++) {
      const rec = reader = queue[i], old = now.get(rec) || null; waiting.delete(rec);
      let r = gives.get(rec).map(got).reduce(both, old); if (!r || (old && r[0] === old[0] && r[1] === old[1])) continue;
      const k = (times0.get(rec) || 0) + 1; times0.set(rec, k);
      if (k > 4 && old) r = [r[0] < old[0] ? (k > 12 ? -Infinity : down(r[0])) : r[0], r[1] > old[1] ? (k > 12 ? Infinity : up(r[1])) : r[1]];
      now.set(rec, r); for (const d of needs.get(rec) || []) if (!waiting.has(d)) { waiting.add(d); queue.push(d); }
    }
    reader = null;
    // Then back: what each one is really given, now that the others have an end. What holds before a step still holds after it
    for (let k = 0, more = true; more && k < 4; k++) { more = false; for (const [rec, gs] of gives) { const old = now.get(rec), r = gs.map(got).reduce(both, null); if (r && (!old || r[0] !== old[0] || r[1] !== old[1])) { now.set(rec, r); more = true; } } }
    known = new Map();
    // A variable that only counts: it goes over a range, or it's only ever moved by a fixed step
    const steps = (rec, g) => !!g.iter || (!!g.e && g.e.kind === 'Bin' && ['+', '-'].includes(g.e.op) && g.e.l.kind === 'Ident' && g.e.l.rec === rec && g.e.r.kind === 'Num');
    const counts = (rec) => { const gs = gives.get(rec); return !!gs && gs.some((g) => steps(rec, g)) && gs.every((g) => g.first || steps(rec, g) || (!!g.e && g.e.kind === 'Num')); };
    let some = null; const justNow = (e) => (some || (some = freshOnes(prog))).has(e);
    return { counts, justNow, of: (e) => of(e) || ANY, bin: (op, l, r) => { const a = of(l), b = of(r); return (a && b && arith(op, a, b)) || ANY; }, all: now };
  }
  // k, if c is 2^k. Otherwise -1: the logarithm alone can't tell 2^50 + 1 from 2^50
  V.log2 = (c) => { const k = Math.round(Math.log2(c)); return 2 ** k === c ? k : -1; };
  // ---- an `if` that only picks a number ----
  // `if n % 2 == 0 { n / 2 } else { 3 * n + 1 }`: a processor that guesses wrong which side comes loses a dozen steps, so it's quicker to
  // work out both sides and pick one. A sum that may not fit is in the way of that: it has to stop the program, but only on the side
  // that's taken. So there's one question first: are the variables small enough for every sum on both sides to fit? Then a copy of the
  // `if` runs that checks nothing, and if not, the `if` as it's written.
  // Gives { tests: [{ rec, most, up }], fits }: with every |rec| <= most (up: it's never below 0) the sums in `fits` can't overflow.
  // `limit`: the largest number that fits. V.pickAny = true (for tests): whatever the question is.
  const BIG = (x) => BigInt(Math.abs(x)), FEW = 12, LEAST = 1n << 20n;
  // Can a processor guess it? `x == 0` and `i == n` are nearly always no, and what only counts (`i % 2`, `i < n / 2`) comes round in the same way
  // each time. Which of two other numbers is larger, or what's left of one after dividing, is anyone's guess.
  const counted = (R, ...xs) => {
    let some = false; const ok = (x) => x.kind === 'Num' || (x.kind === 'Ident' && !!x.rec && (R.counts(x.rec) ? (some = true) : !!x.rec.param)) || (x.kind === 'Bin' && ok(x.l) && ok(x.r)) || (x.kind === 'Call' && x.callee.builtin && x.callee.name === 'len');
    return xs.every(ok) && some;
  };
  const rests = (c) => [c.l, c.r].filter((x) => x.kind === 'Bin' && ['%', '&'].includes(x.op));
  const guessed = (c, R) => {
    if (c.kind !== 'Bin') return false; if (c.op === '&&' || c.op === '||') return guessed(c.l, R) && guessed(c.r, R);
    return c.op === '==' || c.op === '!=' ? rests(c).every((x) => counted(R, x.l, x.r)) : counted(R, c.l, c.r);
  };
  // Natively it's only what's left after dividing, or a few bits. Which of two numbers is larger often stays the same for a long time, and
  // clang makes a good choice there by itself.
  const chance = (c, R) => c.kind === 'Bin' && (c.op === '&&' || c.op === '||' ? chance(c.l, R) || chance(c.r, R) : rests(c).some((x) => !counted(R, x.l, x.r)));
  // Which of two elements of lists is larger is a coin toss too: which child in a heap, which of two lists goes on. But not if the next round's
  // question hangs on what's picked, as in `if a[j] < a[m] { m = j }`: a processor that guesses (nearly always no) needn't wait for the answer there.
  // So only where this round gave the variable a value already, in the same row of statements (`justNow`), or it's a new one.
  const element = (x) => { if (x.kind === 'Or') x = x.l; while (x.kind === 'Field') x = x.obj; return x.kind === 'Index' && !!x.obj.ty && x.obj.ty.k === 'arr'; };
  const elements = (c) => c.kind === 'Bin' && (c.op === '&&' || c.op === '||' ? elements(c.l) || elements(c.r) : ['<', '<=', '>', '>='].includes(c.op) && element(c.l) && element(c.r));
  const freshOnes = (prog) => {
    const out = new Set(), skip = new Set(['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'stuck', 'callee']);
    const each = (n, f) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { for (const x of n) each(x, f); return; } if (n.kind) f(n); for (const k in n) if (!skip.has(k)) each(n[k], f); };
    const given = (e) => { const s = new Set(); each([e.then, e.else], (n) => { if (n.kind === 'Assign') s.add(n.target.kind === 'Ident' ? n.target.rec : n); }); return s; };
    const reads = (e, rec) => { let is = false; each(e, (n) => { if (n.kind === 'Ident' && n.rec === rec) is = true; }); return is; };
    each(prog.body, (b) => {
      const had = new Set(); if (!b.stmts) return;
      for (const s of b.stmts) {
        const e = s.kind === 'ExprStmt' ? s.expr : null; if (e && e.kind === 'If') { const g = given(e); if (g.size && [...g].every((r) => had.has(r))) out.add(e); }
        const to = s.kind === 'Let' ? s.rec : s.kind === 'Assign' && s.op === '=' && s.target.kind === 'Ident' ? s.target.rec : null; if (!to) continue;
        if (s.value && s.value.kind === 'If' && !reads(s.value, to)) out.add(s.value); had.add(to);
      }
    });
    return out;
  };
  // calm: the condition is of a kind that could fail, but it can't here. half: it's `a && b` or `a || b`, and where `a` settles it, that has jumped
  // elsewhere already.
  // Works out for the statements that `f(side)` hands it whether their sums fit if no variable is above some number: { tests: [{ rec, most, up }], fits }.
  // tests: |rec| <= most, rec <= most if it's never below 0 (up); fits: the sums that fit then. Null: that's not known, or it's hardly ever so.
  function bounds(R, limit, known, few, calls, f, most = 2) {
    const NO = {}, checks = [], fits = [], NONE = new Set(); let size = 0;
    // What an expression can be at most when no variable is above b: { at(b), vars }
    const plain = (x) => ({ at: () => x, vars: NONE }), zero = plain(0n);
    const two = (a, b, f) => ({ at: (m) => f(a.at(m), b.at(m)), vars: new Set([...a.vars, ...b.vars]) });
    const check = (node, r, f, env) => { if (r[0] === -Infinity || r[1] === Infinity) { if (known(node, env)) fits.push(node); else checks.push({ node, ...f }); } return f; };
    const sum = (op, a, b) => two(a, b, op === '*' ? (x, y) => x * y : (x, y) => x + y);
    const val = (x, env) => {
      const k = x && x.ty && x.ty.k; if (++size > few || !['int', 'float', 'bool'].includes(k)) throw NO;
      switch (x.kind) {
        case 'Bool': return zero;
        case 'Num': if (k !== 'int') return zero; if (typeof x.value !== 'number') throw NO; return plain(BIG(x.value));
        case 'Ident': if (x.constPI) return zero; if (!x.rec || x.rec.kind) throw NO; return k === 'int' ? held(x.rec, x, env) : zero;
        case 'Unary': { const a = val(x.e, env); return k === 'int' && x.e.kind !== 'Num' ? check(x, R.of(x), a, env) : a; }
        case 'Bin': {
          const a = val(x.l, env), b = val(x.r, env); if (k !== 'int') return zero;
          if (['+', '-', '*'].includes(x.op)) return check(x, R.bin(x.op, x.l, x.r), sum(x.op, a, b), env);
          if (['&', '|', '^', '<<', '>>'].includes(x.op)) return plain(1n << 31n); if (x.op === '>>>') return plain(1n << 32n);
          if (x.r.kind !== 'Num' || !(Number(x.r.value) > 0)) throw NO;      // could fail
          const c = BigInt(x.r.value); return x.op === '/' ? { at: (m) => a.at(m) / c, vars: a.vars } : plain(c - 1n);
        }
        case 'Call': if (!calls || !x.callee.builtin || !['float', 'sqrt', 'abs', 'min', 'max'].includes(x.callee.name)) throw NO; { const a = x.args.map((y) => val(y, env)); return k === 'int' && a.length === 2 ? two(a[0], a[1], larger) : k === 'int' ? a[0] : zero; }
        case 'If': if (x.bind || x.condFails || !x.else) throw NO; val(x.cond, env); return two(val(only(x.then), env), val(only(x.else), env), larger);
      }
      throw NO;
    };
    const larger = (p, q) => (p > q ? p : q);
    const held = (rec, x, env) => {      // what a variable can be: what this side gave it, or what it was before
      if (env.has(rec)) return env.get(rec);
      const [lo, hi] = R.of(x); return lo > -Infinity && hi < Infinity ? plain(BIG(Math.max(Math.abs(lo), Math.abs(hi)))) : { at: (m) => m, vars: new Set([rec]) };
    };
    const only = (b) => { if (b.stmts.length !== 1 || b.stmts[0].kind !== 'ExprStmt') throw NO; return b.stmts[0].expr; };
    const side = (b, had) => {
      const env = new Map(had); if (!b) return env;
      for (const n of b.stmts) {
        const r = n.kind === 'Let' ? n.rec : n.kind === 'Assign' && n.target.kind === 'Ident' ? n.target.rec : null, x = n.kind === 'ExprStmt' && n.expr;
        if (x && x.kind === 'If' && (!x.ty || x.ty.k === 'void')) {      // one that only does something: afterwards a variable is what either side gave it
          if (x.bind || x.condFails) throw NO; val(x.cond, env); const a = side(x.then, env), b2 = side(x.else, env);
          for (const rec of new Set([...a.keys(), ...b2.keys()])) { const id = { kind: 'Ident', rec, ty: rec.type }; env.set(rec, rec.type.k === 'int' ? two(held(rec, id, a), held(rec, id, b2), larger) : zero); }
          continue;
        }
        if (x) { val(x, env); continue; }
        if (!r || !r.type || !['int', 'float', 'bool'].includes(r.type.k) || r.global || r.inout || r.byRef) throw NO;
        let f = val(n.value, env); if (n.kind === 'Assign' && n.op !== '=') { const old = val(n.target, env); if (r.type.k === 'int') f = check(n, R.bin(n.op[0], n.target, n.value), sum(n.op[0], old, f), env); }
        env.set(r, r.type.k === 'int' ? f : zero);
      }
      return env;
    };
    try { f(side); } catch (x) { if (x !== NO) throw x; return null; }
    if (!checks.length) return { tests: [], fits };
    const vars = new Set(checks.flatMap((c) => [...c.vars])); if (!vars.size || vars.size > most) return null;
    let lo = 0n, hi = limit; while (lo < hi) { const m = (lo + hi + 1n) / 2n; if (checks.every((c) => c.at(m) <= limit)) lo = m; else hi = m - 1n; }
    if (lo < LEAST) return null;
    return { tests: [...vars].map((rec) => ({ rec, most: lo, up: (R.all.get(rec) || [-Infinity])[0] >= 0 })), fits: [...fits, ...checks.map((c) => c.node)] };
  }
  V.planPick = function (e, R, limit, calm, half) {
    if (e.bind || (e.condFails && !calm) || !(V.pickAny || chance(e.cond, R) || (elements(e.cond) && R.justNow(e)))) return null;
    // Sums that the condition has worked out, with the variables as they still are: those fit. `is`: what's known to have come out
    const did = [], ran = (c, is) => {
      if (c.kind === 'Bin' && (c.op === '&&' || c.op === '||')) { const on = c.op === '&&'; ran(c.l, is === on ? on : null); if (is === on) ran(c.r, on); return; }
      if (c.kind === 'Bin') { did.push(c); ran(c.l, null); ran(c.r, null); } else if (c.kind === 'Unary') ran(c.e, c.op === '!' && is !== null ? !is : null);
      else if (c.kind === 'Index') { ran(c.obj, null); ran(c.idx, null); } else if (c.kind === 'Or' && c.l.kind === 'Index' && c.l.obj.kind === 'Ident' && sure(c.l.idx)) ran(c.l.idx, null);
    }, sure = (x) => x.kind === 'Num' || x.kind === 'Ident' || (x.kind === 'Bin' && ['+', '-', '*'].includes(x.op) && sure(x.l) && sure(x.r));
    if (half) { ran(e.cond.l, e.cond.op === '&&'); ran(e.cond.r, null); } else ran(e.cond, null);
    const leaf = (a, b) => a.kind === b.kind && (a.kind === 'Ident' ? !!a.rec && a.rec === b.rec && !a.rec.global : a.kind === 'Num' && a.value === b.value);
    const known = (n, env) => {
      const s = n.kind === 'Assign' ? { op: n.op[0], l: n.target, r: n.value } : n; if (s.kind === 'Unary' || [s.l, s.r].some((x) => x.kind === 'Ident' && env.has(x.rec))) return false;
      return did.some((d) => d.op === s.op && ((leaf(d.l, s.l) && leaf(d.r, s.r)) || (s.op !== '-' && leaf(d.l, s.r) && leaf(d.r, s.l))));
    };
    return bounds(R, limit, known, FEW, false, (side) => { side(e.then, null); side(e.else, null); });
  };
  // The same for one statement that gives a variable a value, or for a condition
  V.planFits = (n, R, limit) => bounds(R, limit, () => false, 60, true, (side) => side({ stmts: [n] }, null), 4);
  // The same `if` for WebAssembly, where numbers stay below 2^53: what's worked out on both sides is exact in 64 bits anyway, and only what's
  // taken needs a look. What each variable is given on either side (null: it stays as it is), or rec: null for an `if` with a value.
  // `fine`: can this be worked out for nothing? calm: as for planPick
  V.sides = (e) => [e.then, e.else].map((b) => (b && b.stmts.length === 1 && b.stmts[0].kind === 'ExprStmt' ? b.stmts[0].expr : null));
  V.sidesOf = function (e, valued, R, fine, calm) {
    if (e.bind || (e.condFails && !(calm && (V.pickAny || chance(e.cond, R) || (elements(e.cond) && R.justNow(e))))) || (!V.pickAny && guessed(e.cond, R))) return null;
    if (valued) {
      const [a, b] = V.sides(e); return a && b && fine(a) && fine(b) ? [{ rec: null, a, b }] : null;
    }
    const outs = new Map(), side = (b, k) => {
      if (!b) return true; if (b.stmts.length > 2) return false; const mine = new Set();
      const reads = (x) => !!x && typeof x === 'object' && (Array.isArray(x) ? x.some(reads) : (x.kind === 'Ident' && mine.has(x.rec)) || ['l', 'r', 'e', 'expr', 'cond', 'then', 'else', 'stmts'].some((i) => reads(x[i])));
      return b.stmts.every((n) => {
        const r = n.kind === 'Assign' && n.target.kind === 'Ident' && n.target.rec; if (!r || mine.has(r) || r.global || r.inout || r.byRef) return false;
        if (!sums.has(n)) sums.set(n, { kind: 'Bin', op: n.op[0], l: n.target, r: n.value, ty: r.type, line: n.line });
        const v = n.op === '=' ? n.value : sums.get(n);
        if (reads(v) || !fine(v)) return false; mine.add(r); if (!outs.has(r)) outs.set(r, { rec: r, a: null, b: null }); outs.get(r)[k] = v; return true;
      });
    };
    return side(e.then, 'a') && side(e.else, 'b') && outs.size ? [...outs.values()] : null;
  };
  const sums = new WeakMap();
  // `if x % 2 == 0 { x / 2 } ...`: the divisions of that same x by that same number, where nothing is left over
  V.dividesWell = function (e) {
    const c = e.cond, x = c.kind === 'Bin' && (c.op === '==' || c.op === '!=') && c.l.kind === 'Bin' && c.l.op === '%' && c.r.kind === 'Num' && c.r.value === 0 && c.l.l.kind === 'Ident' && c.l.r.kind === 'Num' ? c.l : null, out = [];
    const b = x && (c.op === '==' ? e.then : e.else); if (!b) return out;
    const look = (n) => {
      if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { n.forEach(look); return; }
      if (n.kind === 'Bin' && n.op === '/' && n.l.kind === 'Ident' && n.l.rec === x.l.rec && n.r.kind === 'Num' && n.r.value === x.r.value) out.push(n);
      for (const k of ['l', 'r', 'e', 'value', 'expr', 'cond', 'then', 'else', 'stmts']) if (n[k] && typeof n[k] === 'object') look(n[k]);
    };
    const sets = (n) => !!n && typeof n === 'object' && (Array.isArray(n) ? n.some(sets) : (n.kind === 'Assign' && n.target.rec === x.l.rec) || ['expr', 'then', 'else', 'stmts'].some((k) => sets(n[k])));
    if (!sets(b)) look(b); else if (b.stmts[0].kind === 'Assign') look(b.stmts[0].value);      // it changes x: only what's before that
    return out;
  };
  const done = new WeakMap(), wholes = new WeakMap();
  V.ranges = (prog, whole) => {
    const m = whole ? wholes : done; if (m.has(prog)) return m.get(prog);
    let R; try { R = work(prog, !!whole); } catch (x) { if (x !== GIVE_UP) throw x; R = V.ranges(prog); } m.set(prog, R); return R;
  };
})(globalThis.Sprout);
