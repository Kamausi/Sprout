// Loops that do several rounds at once, side by side: eight natively, two in WebAssembly. Shared by both backends.
//
//   for j in 0..n {
//     let a = turn[j] * 0.5                                         The start of a round only works things out, from places of its own in lists and
//     let s = sin(a); let c = cos(a)                                from what stays the same, and writes to places of its own: that's done for
//     let near = s * x[j] + c * y[j] > least                        several rounds in one go.
//     write_f32(rows, 8 * j, s); write_f32(rows, 8 * j + 4, c)
//     if near { copy_bytes(out, 8 * k, rows, 8 * j, 8); k += 1 }    The rest has to happen in order: one round after the other, once the start of
//   }                                                               all of them is done.
//
// A C compiler does this too for plain sums, but not where there's a sine, a row of numbers that goes into bytes, or something that has to happen
// in order. Every lane does the very sums that the loop as written does, so each number comes out the same to the last bit.
//
// All of it stands on this: a place that anybody writes to belongs to one round. Then it makes no difference that the start of the later rounds is
// done before the rest of the earlier ones. Places have to be there in every round (a test before the loop has seen to that), and nothing in the
// start can fail. What's written waits until all of the start is worked out.
(function (V) {
  'use strict';
  const NO = {}, KIND = { float: 'f', int: 'i', bool: 'b' }, kind = (e) => (e && e.ty ? KIND[e.ty.k] : undefined), walk = (n, f) => V.laneWalk(n, f);
  const ODD = new Set(['Lambda', 'Fn', 'Arena', 'Unsafe', 'Sync', 'Race', 'Rush', 'Branch', 'Spawn', 'Comptime', 'Ref']);
  const COMPARE = new Set(['==', '!=', '<', '<=', '>', '>=']), PLAIN = ['sqrt', 'abs', 'min', 'max', 'sin', 'cos', 'float'];
  const isList = (type) => !!type && (type.k === 'bytes' || (type.k === 'arr' && !!type.of && !!KIND[type.of.k])), rootOf = (e) => { while (e.kind === 'Field') e = e.obj; return e; };
  // `xs[i] or 0.0`, where the place is there
  const whole = (e) => BigInt(e.raw || e.value), bare = (e) => (e.kind === 'Or' && (e.l.kind === 'Index' || (e.l.kind === 'Call' && e.l.callee.builtin && V.FROM_BYTES.has(e.l.callee.name))) ? e.l : e);

  // What the caller knows:
  //   fixed(rec)   this variable's value is at hand, and nothing outside the loop changes it while the loop runs
  //   there(e)     whatever this node looks up is there, in every round, whatever the conditions around it say
  //   exact(e)     this sum of whole numbers fits
  //   writes(rec)  writing to this list needs no note for undoing
  //   quiet(l)     none of these statements can fail
  //   range(e)     between what this whole number lies: [least, most]
  //   many         how many rounds are done at once
  // Returns null, or:
  //   steps    what the start works out, one after the other: { op, t, a, b, c }. t: 'f' a float, 'i' a whole number, 'b' a yes or no. a, b and c are the numbers of
  //            other steps. op: 'num' (v), 'same' (e: worked out before the loop), 'count' (form), 'read' (place), 'float' (of a whole number; near: it's within 2^51),
  //            + - * / and comparisons (of: what's compared), 'neg', 'not', 'and', 'or', 'pick' (a ? b : c), 'sqrt', 'abs', 'min', 'max' (once: b is a fixed number, and
  //            `a < b ? b : a` is all there is to it), 'mask' and 'shift' (a, which is never below 0, & plus or >> plus), 'wrap' (form % plus, or form / plus: `of`
  //            says which. It's never below 0, and goes past a multiple of `plus` once in a group at most), and three for sines (see sines.js): 'odd' (the last bit of
  //            a), 'flip' (a, with the other sign if the second last bit of b + plus is on), 'far' (a is too far out for this)
  //   bad      steps: if one of these says yes in any lane, nothing of this counts, and the loop as written has to do these rounds
  //   must     steps: the same if one of these says no (what a contract asks for. The loop as written then says what's wrong, in its turn)
  //   lists    [{ place, v }]: what's written into lists. rows: [{ place, cols: [{ at, wide, as, v }] }]: what's written into bytes, by where it begins
  //   first    a step, or null: only the rounds where it says yes have a rest
  //   rest     statements; cells: Map(variable -> step), what they read of the start; again: `let`s with whole numbers that they need too
  //   apart    pairs of variables whose lists must not be the same one (or bytes that must not lie in one another)
  //   small    whole numbers that stay the same: none of them, nor the counter, may be huge, or the loop as written does it all (see `tame`). Null: no need to look
  // A form is a whole number that's `by` for each round, plus so many times what stays the same, plus a fixed number: { by, terms: Map(name -> { e, times }), plus }
  // A place: { rec, node (the list), form, t, wide (in bytes; 1 in a list), as ('list', 'f32', 'f64' or 'i32'), name }
  function planAbreast(s, o) {
    if (s.kind !== 'For' || s.iter.kind !== 'Range' || s.byRef || s.edge || (s.invariants || []).length) return null;
    const changed = new Set(), own = new Set([s.rec]), written = new Set(); let odd = false, size = 0, grows = false, strange = false;
    walk(s.body, (n) => {
      size++; if (ODD.has(n.kind) || n.byRef) odd = true;
      if (n.kind === 'Let' || n.kind === 'For' || n.bind) own.add(n.rec); if (n.kind === 'Match') n.arms.forEach((a) => ((a.pat && a.pat.recs) || []).forEach((r) => own.add(r)));
      if (n.kind === 'Assign') { const g = rootOf(n.target); if (g.kind === 'Ident') changed.add(g.rec); else if (g.kind === 'Index' && g.obj.kind === 'Ident') written.add(g.obj.rec); else strange = true; }
      if (n.kind !== 'Call') return; const c = n.callee, b = c.kind === 'Ident' && c.builtin && Object.hasOwn(V.BUILTINS, c.name) ? V.BUILTINS[c.name][2] || [] : null;
      if (!b || n.args.some((a) => a.ty && a.ty.k === 'fn')) { odd = true; return; }
      if (c.name === 'push') grows = true; else if (V.INTO_BYTES.has(c.name)) { if (n.args[0].kind === 'Ident') written.add(n.args[0].rec); else strange = true; } else if (c.name !== 'print' && !b.includes('pure')) odd = true;
    });
    if (odd || size > 5000 || changed.has(s.rec)) return null;
    const facts = { changed, own, written, grows, strange };
    for (const how of [{ early: true, ask: true }, { early: false, ask: true }, { early: true, ask: false }, { early: false, ask: false }]) { const p = attempt(s, o, facts, how); if (p) return p.work ? p : null; }
    return null;
  }

  function attempt(s, o, { changed, own, written, grows, strange }, how) {
    let env = new Map(), mem = new Map(), moved = null; const forms = new Map(), lets = new Map(), steps = [], made = new Map(), ids = new Map();
    const id = (r) => { if (!ids.has(r)) ids.set(r, ids.size); return ids.get(r); };
    const make = (x) => {
      if (x.op === '+' || x.op === '*') { if (x.a > x.b) [x.a, x.b] = [x.b, x.a]; } if (x.op === 'pick') { if (x.b === x.c) return x.b; if (steps[x.a].op === 'num') return steps[x.a].v ? x.b : x.c; }
      const [a, b] = [x.a, x.b].map((i) => (x.t === 'b' && i !== undefined && steps[i].op === 'num' && steps[i].t === 'b' ? steps[i].v : null));      // (a yes or no that's known already)
      if (x.op === 'and' || x.op === 'or') { const all = x.op === 'or'; if (a !== null) return a === all ? x.a : x.b; if (b !== null) return b === all ? x.b : x.a; } if (x.op === 'not' && a !== null) return num('b', !a);
      const name = [x.op, x.t, x.of, x.a, x.b, x.c, x.plus, x.once, x.name].join(); if (!made.has(name)) { made.set(name, steps.length); steps.push(x); } return made.get(name);
    };
    const num = (t, v) => make({ op: 'num', t, v, name: Object.is(v, -0) ? '-0' : String(v) });

    // ---- what stays the same ----
    const stays = (r) => !!r && !r.kind && !!r.type && !r.inout && !r.byRef && !changed.has(r) && !own.has(r) && o.fixed(r);
    const plain = (e) => e.callee.builtin && PLAIN.includes(e.callee.name);
    const still = (e) => {
      e = bare(e); if (!kind(e)) return false;
      switch (e.kind) {
        case 'Num': case 'Bool': return true;
        case 'Ident': return !!(e.constPI || e.constInt) || stays(e.rec);
        case 'Unary': return (e.op === '!' || kind(e) === 'f' || e.e.kind === 'Num') && still(e.e);
        case 'Bin': if (e.idiv || e.dyndiv || (kind(e) === 'i' && !(['+', '-', '*'].includes(e.op) && o.exact(e))) || !(kind(e) !== 'f' || ['+', '-', '*', '/'].includes(e.op))) return false; return still(e.l) && still(e.r);
        case 'Call': if (e.callee.builtin && e.callee.name === 'len') return !grows && !strange && e.args[0].kind === 'Ident' && !!e.args[0].ty && ['arr', 'bytes'].includes(e.args[0].ty.k) && stays(e.args[0].rec);
          return plain(e) && kind(e) === 'f' && e.args.every(still);
        case 'Index': return e.obj.kind === 'Ident' && isList(e.obj.ty) && e.obj.ty.k === 'arr' && stays(e.obj.rec) && !e.obj.rec.packed && !written.has(e.obj.rec) && !strange && still(e.idx) && o.there(e);
      }
      return false;
    };
    const key = (e) => {
      e = bare(e); switch (e.kind) {
        case 'Num': return kind(e) + (e.raw || e.value); case 'Bool': return String(!!e.value); case 'Ident': return e.rec ? 'v' + id(e.rec) : 'c' + e.name; case 'Unary': return `(${e.op}${key(e.e)})`; case 'Bin': return `(${key(e.l)}${e.op}${key(e.r)})`;
        case 'Call': return `${e.callee.name}(${e.args.map(key)})`; case 'Index': return `${key(e.obj)}[${key(e.idx)}]`;
      }
      throw NO;
    };

    // ---- whole numbers that go with the counter, and places ----
    const NONE = { by: 0n, terms: new Map(), plus: 0n };
    // A sum that nobody has shown to fit does, if none of the numbers that it's made of is huge: at most 512 of them are added up in all, so with each below 2^43 it stays
    // below 2^53, and with each below 2^53 below 2^63. One look at them before the loop then does for all rounds.
    const loose = [], size = (x) => (x < 0n ? -x : x), tame = (f) => [...f.terms.values()].reduce((n, x) => n + size(x.times), size(f.by)) <= 512n && size(f.plus) < 2n ** 50n;
    const near = (x) => BigInt.asIntN(64, x), plus = (a, b, k) => {      // a + k * b. (What these sums come to fits, but not every part of them has to. It's the same in the end)
      const terms = new Map(a.terms); for (const [n, { e, times }] of b.terms) { const m = near((terms.has(n) ? terms.get(n).times : 0n) + k * times); if (m) terms.set(n, { e, times: m }); else terms.delete(n); }
      return { by: near(a.by + k * b.by), terms, plus: near(a.plus + k * b.plus) };
    };
    const form = (e) => {
      if (kind(e) !== 'i') return null;
      if (e.kind === 'Num') return { ...NONE, plus: whole(e) }; if (e.kind === 'Unary' && e.op === '-' && e.e.kind === 'Num') return { ...NONE, plus: -whole(e.e) };
      if (e.kind === 'Ident' && e.rec === s.rec) return { ...NONE, by: 1n };
      if (e.kind === 'Ident' && forms.has(e.rec)) return forms.get(e.rec);
      if (e.kind === 'Bin' && ['+', '-', '*'].includes(e.op)) {
        const a = form(e.l), b = form(e.r), fixed = (f) => !f.by && !f.terms.size, f = !a || !b ? null : e.op !== '*' ? plus(a, b, e.op === '+' ? 1n : -1n) : fixed(a) ? plus(NONE, b, a.plus) : fixed(b) ? plus(NONE, a, b.plus) : null;
        if (f && o.exact(e)) return f; if (f && tame(f)) { loose.push(f); return f; }
      }
      return still(e) ? { ...NONE, terms: new Map([[key(e), { e, times: 1n }]]) } : null;
    };
    const along = (f) => `${f.by}~${[...f.terms].map(([n, x]) => n + '*' + x.times).sort().join('+')}`;      // (without the fixed number)
    const place = (node, list, idx, as, wide) => {
      if (list.kind !== 'Ident' || !isList(list.ty) || !stays(list.rec) || list.rec.packed || !o.there(node) || (moved && moved.has(list.rec))) throw NO; const f = form(idx); if (!f) throw NO;
      return { rec: list.rec, node: list, form: f, as, wide, t: as === 'list' ? KIND[list.ty.of.k] : as === 'i32' ? 'i' : 'f', name: `${id(list.rec)}:${along(f)}+${f.plus}:${as}` };
    };
    const placeOf = (e) => {
      if (e.kind === 'Index') { if (!isList(e.obj.ty) || e.obj.ty.k !== 'arr') throw NO; return place(e, e.obj, e.idx, 'list', 1); }
      const n = e.callee.name; return place(e, e.args[0], e.args[1], n.slice(n.indexOf('_') + 1), V.FROM_BYTES.get(n) || V.INTO_BYTES.get(n));
    };
    const read = (p) => { if (!mem.has(p.name)) return make({ op: 'read', t: p.t, place: p, name: p.name }); if (p.as === 'f32' || p.as === 'i32') throw NO; return mem.get(p.name).v; };      // (4 bytes don't give back what was put in)

    // ---- values ----
    // What a contract asks for has to hold where the loop as written comes to it: `when` says in which rounds that is (a step; null: in all of them).
    const must = []; let when = null; const not = (c) => make({ op: 'not', t: 'b', a: c });
    const under = (c, f) => { const was = when; when = was === null ? c : make({ op: 'and', t: 'b', a: was, b: c }); try { return f(); } finally { when = was; } };
    // (Whatever this takes can't fail: so an `or` never comes to its other side, and a condition never says no because something in it failed.)
    const float = (e) => {
      e = bare(e); if (kind(e) === 'f') return val(e); if (kind(e) !== 'i') throw NO; if (e.kind === 'Num') return num('f', Number(e.value));
      const [lo, hi] = o.range(e); return still(e) ? make({ op: 'same', t: 'f', e, name: key(e) }) : make({ op: 'float', t: 'f', a: val(e), near: lo >= -(2 ** 51) && hi <= 2 ** 51 });
    };
    const as = (t, e) => { if (t === 'f') return float(e); if (kind(e) !== t) throw NO; return val(e); };
    const sine = (x, cos) => {
      const S = V.SINES, run = (l, known) => S.follow(l, known, (v) => num('f', v), (op, a, b) => make({ op, t: 'f', a, b })), k = run(S.FIRST, { x }), si = run(S.SINE, { y: k.y, more: k.more }).sin, co = run(S.COSINE, { y: k.y, more: k.more }).cos;
      const odd = make({ op: 'odd', t: 'b', a: k.t }); return make({ op: 'flip', t: 'f', a: make({ op: 'pick', t: 'f', a: odd, b: cos ? si : co, c: cos ? co : si }), b: k.t, plus: cos ? 1 : 0, far: make({ op: 'far', t: 'b', a: x }) });
    };
    const side = (t, b) => {      // what a block that gives a value comes to
      if (b.kind !== 'Block') return as(t, b); const last = b.stmts[b.stmts.length - 1]; if (!last || last.kind !== 'ExprStmt') throw NO;
      for (const n of b.stmts.slice(0, -1)) { if (n.kind !== 'Let' && n.kind !== 'Assert') throw NO; run(n); } return as(t, last.expr);
    };
    // The smaller or the larger of two numbers. With a fixed one, one look is enough: what's no number stays what it is, and which of the two zeros it is comes out
    // right too, or does once 0.0 is added. (Not for the smaller one of -0.0 and something)
    const edge = (op, a, b) => {
      const n = [b, a].find((i) => steps[i].op === 'num'), v = n === undefined ? 0 : steps[n].v, minus = Object.is(v, -0); if (n === undefined || (op === 'min' && minus)) return make({ op, t: 'f', a, b });
      const x = make({ op, t: 'f', a: n === b ? a : b, b: n, once: true }); return op === 'max' && v === 0 && !minus ? make({ op: '+', t: 'f', a: x, b: n }) : x;
    };
    // What a division by a fixed number leaves, or how often that goes in, of what's never below 0. Of a number that goes along with the counter, only the first round's needs a
    // division: from one round to the next it's the same step, and back by that number now and then.
    const divided = (e) => {
      const n = e.r.kind === 'Num' ? whole(e.r) : 0n; if (n < 1n || n > 2n ** 50n || !(o.range(e.l)[0] >= 0)) throw NO; const rem = e.op === '%';
      if (!(n & (n - 1n))) return make({ op: rem ? 'mask' : 'shift', t: 'i', a: val(e.l), plus: rem ? n - 1n : BigInt(n.toString(2).length - 1) });
      const f = form(e.l); if (!f || f.by < 1n || f.by * BigInt(o.many) > n) throw NO; return make({ op: 'wrap', t: 'i', of: e.op, form: f, plus: n, name: `${along(f)}+${f.plus}` });
    };
    const known = (e) => {      // does this comparison of whole numbers always say the same?
      const [a, b] = o.range(e.l), [c, d] = o.range(e.r); switch (e.op) {
        case '<': return b < c ? true : a >= d ? false : null; case '<=': return b <= c ? true : a > d ? false : null; case '>': return a > d ? true : b <= c ? false : null; case '>=': return a >= d ? true : b < c ? false : null;
      }
      return null;
    };
    const val = (e) => {
      e = bare(e); const t = kind(e); if (!t) throw NO;
      if (still(e)) return e.kind === 'Num' ? num(t, t === 'i' ? whole(e) : Number(e.value)) : t === 'f' && e.kind === 'Unary' && e.e.kind === 'Num' ? num(t, -Number(e.e.value)) : e.kind === 'Bool' ? num('b', !!e.value) : make({ op: 'same', t, e, name: key(e) });
      const f = form(e); if (f) return make({ op: 'count', t, form: f, name: `${along(f)}+${f.plus}` });
      switch (e.kind) {
        case 'Ident': if (!env.has(e.rec) || (moved && moved.has(e.rec))) throw NO; return env.get(e.rec);
        case 'Unary': if (e.op === '!') return make({ op: 'not', t, a: val(e.e) }); if (e.op !== '-' || t !== 'f') throw NO; return make({ op: 'neg', t, a: float(e.e) });
        case 'Index': return read(placeOf(e));
        case 'If': { if (e.bind || !e.else) throw NO; const c = val(e.cond); return make({ op: 'pick', t, a: c, b: under(c, () => side(t, e.then)), c: under(not(c), () => side(t, e.else)) }); }
        case 'Block': return side(t, e);
        case 'Or': return val(e.l);
        case 'Call': {
          const n = e.callee.name; if (!e.callee.builtin) throw NO; if (V.FROM_BYTES.has(n)) return read(placeOf(e)); if (!plain(e)) throw NO;
          if (t === 'i' && (n === 'min' || n === 'max')) { const a = val(e.args[0]), b = val(e.args[1]); return make({ op: 'pick', t, a: make({ op: n === 'min' ? '<' : '>', t: 'b', of: 'i', a, b }), b: a, c: b }); }
          if (t !== 'f') throw NO; const l = e.args.map(float); return n === 'float' ? l[0] : n === 'sin' || n === 'cos' ? sine(l[0], n === 'cos') : n === 'min' || n === 'max' ? edge(n, l[0], l[1]) : make({ op: n, t, a: l[0], b: l[1] });
        }
        case 'Bin': {
          if (e.op === '&&' || e.op === '||') { const all = e.op === '&&', a = val(e.l); return make({ op: all ? 'and' : 'or', t, a, b: under(all ? a : not(a), () => val(e.r)) }); }
          if (e.idiv && (e.op === '%' || e.op === '/')) return divided(e);
          if (COMPARE.has(e.op)) { const of = [e.l, e.r].some((x) => kind(x) === 'f') ? 'f' : 'i', a = as(of, e.l), b = as(of, e.r), yes = of === 'i' ? known(e) : null; return yes !== null ? num('b', yes) : make({ op: e.op, t, of, a, b }); }
          return sum(e, e.op, t, as(t, e.l), as(t, e.r));
        }
      }
      throw NO;
    };
    const sum = (e, op, t, a, b) => { if (e.idiv || e.dyndiv || !(t === 'f' ? ['+', '-', '*', '/'] : ['+', '-', '*']).includes(op) || t === 'b' || (t === 'i' && !o.exact(e))) throw NO; return make({ op, t, a, b }); };

    // ---- statements of the start ----
    function run(n) {
      if (n.kind === 'Let') {
        const r = n.rec, t = r && r.type && KIND[r.type.k]; if (!t || r.global) throw NO; const f = t === 'i' && !changed.has(r) ? form(n.value) : null;
        if (f) { forms.set(r, f); lets.set(r, n); } else env.set(r, as(t, n.value)); return;
      }
      if (n.kind === 'Assign') {
        const g = n.target, op = n.op === '=' ? null : n.op.slice(0, -1);
        if (g.kind === 'Ident') { if (!env.has(g.rec)) throw NO; const t = KIND[g.rec.type.k], v = as(t, n.value); env.set(g.rec, op ? sum(n, op, t, env.get(g.rec), v) : v); return; }
        if (g.kind !== 'Index') throw NO; const p = placeOf(g), v = as(p.t, n.value); if (!o.writes(p.rec)) throw NO; mem.set(p.name, { place: p, v: op ? sum(n, op, p.t, read(p), v) : v }); return;
      }
      if (n.kind === 'Assert') { if (!n.clause.proven) { const c = val(n.clause.expr); must.push(when === null ? c : make({ op: 'or', t: 'b', a: not(when), b: c })); } return; }
      if (n.kind !== 'ExprStmt') throw NO; const e = n.expr;
      if (e.kind === 'Block') { e.stmts.forEach(run); return; }
      if (e.kind === 'Call' && e.callee.builtin && V.INTO_BYTES.get(e.callee.name)) { const p = placeOf(e); if (!o.writes(p.rec)) throw NO; mem.set(p.name, { place: p, v: as(p.t, e.args[2]) }); return; }
      if (e.kind !== 'If' || e.bind) throw NO;
      const c = val(e.cond), had = env, held = mem, go = (b) => { env = new Map(had); mem = new Map(held); if (b) (b.kind === 'If' ? [{ kind: 'ExprStmt', expr: b }] : b.stmts).forEach(run); return [env, mem]; }, [e1, m1] = under(c, () => go(e.then)), [e2, m2] = under(not(c), () => go(e.else));
      env = new Map(); for (const r of had.keys()) env.set(r, make({ op: 'pick', t: KIND[r.type.k], a: c, b: e1.get(r), c: e2.get(r) }));
      mem = held; const both = new Map(); for (const [k, x] of [...m1, ...m2]) if (!both.has(k)) {      // written on one side only: what's there is written once more
        const v = [m1, m2].map((m) => { if (m.has(k)) return m.get(k).v; if (x.place.as !== 'list') throw NO; return read(x.place); }); both.set(k, { place: x.place, v: make({ op: 'pick', t: x.place.t, a: c, b: v[0], c: v[1] }) });
      }
      mem = new Map([...held, ...both]);
    }
    const all = s.body.stmts; let n = 0;
    const trying = (f) => {
      const was = [new Map(env), new Map(mem)], had = new Set(lets.keys()), asked = must.length;
      try { f(); return true; } catch (x) { if (x !== NO) throw x; [env, mem] = was; must.length = asked; for (const r of [...lets.keys()]) if (!had.has(r)) { lets.delete(r); forms.delete(r); } return false; }
    };
    while (n < all.length && trying(() => run(all[n]))) n++;

    // ---- the rest ----
    // It makes no difference whether this is worked out: a sum that's too large would stop the program
    const calm = (c) => { let ok = true; walk(c, (x) => { if (!(['Num', 'Bool', 'Ident', 'Index', 'Or'].includes(x.kind) || (x.kind === 'Unary' && kind(x) !== 'i') || (x.kind === 'Bin' && !x.idiv && !x.dyndiv && (kind(x) === 'i' ? ['+', '-', '*'].includes(x.op) && o.exact(x) : kind(x) === 'b' || ['+', '-', '*', '/'].includes(x.op))) || (x.kind === 'Call' && plain(x) && kind(x) === 'f'))) ok = false; }); return ok; };
    let rest = all.slice(n), first = null;
    if (how.ask && rest.length === 1 && rest[0].kind === 'ExprStmt' && rest[0].expr.kind === 'If' && !rest[0].expr.bind && !rest[0].expr.else) {
      const e = rest[0].expr, split = (c) => (c.kind === 'Bin' && c.op === '&&' ? [...split(c.l), ...split(c.r)] : [c]), left = [];
      for (const c of split(e.cond)) if (!left.every(calm) || !trying(() => { const v = first === null ? val(c) : under(first, () => val(c)); first = first === null ? v : make({ op: 'and', t: 'b', a: first, b: v }); })) left.push(c);
      if (first !== null) rest = [{ ...rest[0], expr: left.length ? { ...e, cond: left.reduce((l, r) => ({ ...e.cond, kind: 'Bin', op: '&&', l, r })) } : e.then }];
    }
    // Of what has to happen in order, the sums that don't: for `total += sin(x) * y`, the start works out sin(x) * y, and only adding it is left.
    // (moved: what the rest gives a new value, or writes to. That's not as it was at the start.)
    if (how.early) { moved = new Set(); walk(rest, (x) => { if (x.kind === 'Assign') { const g = rootOf(x.target), y = g.kind === 'Index' ? g.obj : g; if (y.rec) moved.add(y.rec); } if (x.kind === 'Call' && V.INTO_BYTES.has(x.callee.name) && x.args[0].rec) moved.add(x.args[0].rec); }); }
    const early = (e) => {
      if (kind(e) !== 'f' && kind(e) !== 'b') return e; if (still(e) || e.kind === 'Ident') return e; let v = null;
      if (trying(() => { v = val(e); }) && steps[v].op !== 'read') { const rec = { name: 'early', type: e.ty }; env.set(rec, v); return { kind: 'Ident', name: 'early', rec, ty: e.ty, line: e.line }; }
      const as = (o) => (Object.keys(o).every((k) => (Array.isArray(o[k]) ? o[k].every((x, i) => x === e[k][i]) : o[k] === e[k])) ? e : { ...e, ...o });      // (what's known about a piece of code belongs to that very piece)
      if (e.kind === 'Bin' && e.op !== '&&' && e.op !== '||') return as({ l: early(e.l), r: early(e.r) }); if (e.kind === 'Unary') return as({ e: early(e.e) });
      return e.kind === 'Call' && plain(e) ? as({ args: e.args.map(early) }) : e;
    };
    if (how.early) rest = rest.map((x) => {
      if (x.kind === 'Let' || x.kind === 'Assign') { const v = early(x.value); return v === x.value ? x : { ...x, value: v }; } if (x.kind !== 'ExprStmt') return x; const e = x.expr;
      if (e.kind === 'If' && !e.bind) { const c = early(e.cond); return c === e.cond ? x : { ...x, expr: { ...e, cond: c } }; }
      if (e.kind !== 'Call' || !e.callee.builtin || e.callee.name !== 'push') return x; const v = early(e.args[1]); return v === e.args[1] ? x : { ...x, expr: { ...e, args: [e.args[0], v] } };
    });
    moved = null;
    const cells = new Map(), needs = new Set();
    const uses = (x) => walk(x, (y) => { if (y.kind !== 'Ident' || !y.rec) return; if (forms.has(y.rec)) { if (!needs.has(y.rec)) { needs.add(y.rec); uses(lets.get(y.rec).value); } } else if (env.has(y.rec)) cells.set(y.rec, env.get(y.rec)); }); rest.forEach(uses);
    const again = [...lets.values()].filter((l) => needs.has(l.rec));

    // ---- what of all that is needed, and what it touches ----
    const live = new Set(), mark = (i) => { if (i === undefined || i === null || live.has(i)) return; live.add(i); const x = steps[i]; [x.a, x.b, x.c, x.far].forEach(mark); };
    for (const x of mem.values()) mark(x.v); for (const v of cells.values()) mark(v); mark(first);
    const asks = new Set(), ask = (i) => { const x = steps[i]; if (x.op === 'and') { ask(x.a); ask(x.b); } else if (x.op !== 'num' || !x.v) asks.add(i); }; must.forEach(ask); asks.forEach(mark);
    const places = [...mem.values()].map((x) => x.place), begins = new Set(places.map((p) => p.rec)), touched = new Set(begins);
    for (const i of live) { const x = steps[i], look = (e) => walk(e, (y) => { if (y.kind === 'Index') touched.add(y.obj.rec); }); if (x.op === 'read') { places.push(x.place); touched.add(x.place.rec); } if (x.e) look(x.e); if (x.form) for (const { e } of x.form.terms.values()) look(e); }
    for (const p of places) for (const { e } of p.form.terms.values()) walk(e, (y) => { if (y.kind === 'Index') touched.add(y.obj.rec); });
    if (touched.size && (grows || strange)) return null;
    // the rest's own places, and the lists it uses in any other way
    const late = [], named = new Map(), fine = new Set(); let unknown = false, leaves = false;
    walk(rest, (y) => {
      if (['Break', 'Return', 'Fail'].includes(y.kind)) leaves = true; if (y.kind === 'Call' && y.callee.builtin && y.callee.name === 'len') fine.add(y.args[0]);
      for (const p of y.kind === 'Index' || y.kind === 'Call' ? V.looksUp(y) : []) {
        if (p.obj.kind !== 'Ident' || !stays(p.obj.rec)) { unknown = true; continue; } fine.add(p.obj); const w = typeof p.wide === 'number' ? p.wide : p.wide.kind === 'Num' ? Number(p.wide.value) : null;
        late.push({ rec: p.obj.rec, form: w === null ? null : form(p.idx), wide: w });
      }
    });
    walk(rest, (y) => { if (y.kind !== 'Ident' || !y.rec || !isList(y.ty)) return; if (!stays(y.rec)) unknown = true; else { named.set(y.rec, true); if (!fine.has(y) && begins.has(y.rec)) unknown = true; } });
    if (unknown && touched.size && (begins.size || written.size)) return null;
    if (begins.size && (leaves || !o.quiet(rest))) return null;
    // A list that somebody writes to: all its places move by the same number each round, and none of the rounds that are done at once comes to a place of another.
    // (Either they lie closer together than that number, as in a row of a table, or so far apart that only a later group gets there: columns, one after the other)
    for (const rec of touched) {
      if (!written.has(rec)) continue; const mine = [...places, ...late].filter((p) => p.rec === rec); if (mine.some((p) => !p.form)) return null;
      const [p0] = mine, by = size(p0.form.by), last = o.many - 1; if (!by || mine.some((p) => along(p.form) !== along(p0.form))) return null;
      const spots = [...new Map(mine.map((p) => [`${p.form.plus}~${p.wide}`, { from: p.form.plus, wide: BigInt(p.wide) }])).values()].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
      for (let i = 0; i < spots.length; i++) for (let j = i; j < spots.length; j++) {
        const p = spots[i], q = spots[j], apart = q.from - p.from; if (apart >= BigInt(last) * by + p.wide) break;
        for (let m = 1; m <= last; m++) { const x = BigInt(m) * by; if (x > apart - p.wide && x < apart + q.wide) return null; }
      }
      const start = places.filter((p) => p.rec === rec); if (start.some((p) => start.some((q) => p.name !== q.name && p.form.plus < q.form.plus + BigInt(q.wide) && q.form.plus < p.form.plus + BigInt(p.wide)))) return null;      // two places in one
    }
    const apart = [], lists = [...new Set([...touched, ...named.keys()])], like = (a, b) => a.type.k === b.type.k && (a.type.k === 'bytes' || a.type.of.k === b.type.of.k);
    lists.forEach((a, i) => lists.slice(i + 1).forEach((b) => { if (like(a, b) && (written.has(a) || written.has(b)) && (touched.has(a) || touched.has(b))) apart.push([a, b]); }));

    // ---- in the end ----
    const seen = new Map(); for (const f of loose) for (const [k, { e }] of f.terms) seen.set(k, e); const small = loose.length ? [...seen.values()] : null;
    const order = [...live].sort((a, b) => a - b), rows = new Map(), work = { sums: 0, heavy: 0, sines: 0, cols: 0, reads: 0, must: asks.size };
    for (const i of order) { const { op, t } = steps[i]; if (op === 'flip') work.sines++; else if (op === 'read') work.reads++; else if (!['num', 'same', 'count', 'odd', 'far', 'float'].includes(op) && (t !== 'i' || op === 'pick')) work.sums++; if (op === '/' || op === 'sqrt') work.heavy++; }
    for (const { place: p, v } of mem.values()) if (p.as !== 'list') { const name = `${id(p.rec)}:${along(p.form)}`; if (!rows.has(name)) rows.set(name, { place: p, cols: [] }); rows.get(name).cols.push({ at: p.form.plus, wide: p.wide, as: p.as, v }); work.cols++; }
    for (const r of rows.values()) r.cols.sort((a, b) => (a.at < b.at ? -1 : 1));
    if (!work.sums && !work.sines && !work.cols && !work.must) return { work: null };
    return { steps, order, must: [...asks], bad: [...new Set(order.map((i) => steps[i].far).filter((x) => x !== undefined))], lists: [...mem.values()].filter((x) => x.place.as === 'list'), rows: [...rows.values()], first, rest, cells, again, apart, small, work };
  }
  V.planAbreast = planAbreast;
})(globalThis.Sprout = globalThis.Sprout || {});
