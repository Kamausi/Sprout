// sprout verify: prove contracts (requires / ensures / invariant / assert) with an SMT solver.
//
// Each function is checked on its own (modular): every path through its body is executed
// symbolically, and each contract becomes a query "can this clause be false here?".
// Unsatisfiable means proven; satisfiable comes back with a counterexample.
//
// Integers are reasoned about exactly (mathematical integers), and every +, -, * and / the
// program executes must also be proven to stay within 64 bits. At run time an overflow stops the
// program, so rather than model it, the verifier proves it never happens. Contract clauses themselves are read with
// mathematical integers, as in Dafny.
//
// Calls use contracts, not bodies: the caller must prove the callee's `requires`, and may
// assume its `ensures`. Loops use their `invariant`s (proved on entry and preserved by each
// iteration). A loop with no invariant is still sound: the variables it changes are treated
// as unknown afterwards. Paths that fail (`fail`, a failing call, dividing by zero in a
// <fails> function) carry no obligations, since ensures describes successful returns.
// Proofs are partial correctness: they don't show that loops terminate.
//
// The verifiable fragment is int and bool code plus arrays of ints: arithmetic, comparisons,
// if/else, while/for loops, calls, asserts, `xs[i]`, `len`, `push`, `pop`, `array(n, v)` and
// `for x in xs`. Specs can say `forall i in lo..hi: ...`, `exists i in lo..hi: ...` and
// `old(e)` (e as it was when the function started). Anything else (strings, maps, floats,
// structs, try) makes the function "not verified yet", and its contracts stay runtime checks.
//
// Arrays are references, as in the language: `var b = a` shares, and a callee can change
// the caller's array. The verifier keeps a symbolic heap: reads fold over the writes made so
// far, and what was there before is an unknown value (one per array and index, kept
// consistent). Loops and calls forget only the arrays they can change. Quantifiers become
// true/false placeholders with axioms that are valid whatever the formula around them:
// a witness for the false case, and instances at every index the function reads. So a
// "proven" stays sound; a counterexample that leans on a quantifier is only "possible".
(function (V) {
  class Unsupported extends Error { constructor(msg, n) { super(msg); this.line = n && n.line; } }
  const MAX_PATHS = 4000;

  // opts.all: check every function (overflow, division, bounds in specs, termination), not only
  // the ones with contracts.
  function verifyGen(prog, opts = {}) {
    const fns = [];
    let uid = 0;
    const sym = (base) => `|${base}.${uid++}|`;
    const bv = (n) => {
      const v = BigInt(typeof n === 'number' ? Math.trunc(n) : n);
      return v < 0n ? `(- ${(-v).toString()})` : v.toString();
    };
    const INT_MIN = bv(-(2n ** 63n)), INT_MAX = bv(2n ** 63n - 1n);
    const inRange = (t) => `(and (<= ${INT_MIN} ${t}) (<= ${t} ${INT_MAX}))`;
    // truncating division and remainder (what CPUs and JS's Math.trunc do), on exact integers
    // truncating division and remainder (what CPUs and JS's Math.trunc do), on exact integers:
    // a = b*q + r with r on a's side of zero and |r| < |b|. With a constant b this is linear.
    const divDefs = []; const divMemo = new Map();
    const divmod = (a, b) => {
      const key = a + ' / ' + b;
      if (divMemo.has(key)) return divMemo.get(key);
      const q = `|q.${uid++}|`, r = `|r.${uid++}|`;
      const abs = (t) => `(ite (< ${t} 0) (- ${t}) ${t})`;
      divDefs.push({ q, r, fact: `(=> (distinct ${b} 0) (and (= ${a} (+ (* ${b} ${q}) ${r})) (=> (>= ${a} 0) (>= ${r} 0)) (=> (< ${a} 0) (<= ${r} 0)) (< ${abs(r)} ${abs(b)})))` });
      const out = { q, r }; divMemo.set(key, out); return out;
    };
    const tdiv = (a, b) => divmod(a, b).q;
    const trem = (a, b) => divmod(a, b).r;

    function analyze(f, isMain) {
      const report = { name: isMain ? '(top level)' : f.name, line: f.line || 1, fn: f, obligations: [], notes: [], status: 'verified', endless: [] };
      const decls = new Map(); // symbol -> sort
      const declare = (name, sort) => { decls.set(name, sort); return name; };
      let paths = 0;
      const no = (msg, n) => { throw new Unsupported(msg, n); };
      const isIntLike = (t) => t && (t.k === 'int' || t.k === 'bool');
      const isArr = (t) => t && t.k === 'arr' && t.of && t.of.k === 'int';
      const notArr = (t, n, what) => no(`${what} is ${V.showType(t)}; only int, bool and [int] are verifiable yet`, n);

      // ---- the heap: epochs say what the arrays held before the writes listed in a heap state
      // { kind: 'start' } | { kind: 'havoc', prev, W: ref terms or null for every array, guard }
      // | { kind: 'choice', cond, a, b } | { kind: 'fill', prev, ref, value }
      const epochs = [{ kind: 'start', apps: [], lapps: [] }];
      const indexTerms = new Set();
      const quants = [];
      let curClause = null, instDepth = 0;
      const heap0 = { e: 0, w: [], l: [] };
      const epoch = (x) => { x.apps = []; x.lapps = []; epochs.push(x); return { e: epochs.length - 1, w: [], l: [] }; };
      const isNum = (t) => /^(\(- )?\d+\)?$/.test(t);
      const apart = new Set();   // pairs of references known to differ (a new array and what existed)
      const eq = (a, b) => (a === b ? 'true' : isNum(a) && isNum(b) ? 'false' : apart.has(a + ' ' + b) ? 'false' : `(= ${a} ${b})`);
      const anyEq = (r, W) => { if (W.includes(r)) return 'true'; const parts = W.map((w) => eq(r, w)).filter((x) => x !== 'false'); return parts.length ? `(or ${parts.join(' ')})` : 'false'; };
      let watching = false;   // reads made only to show a counterexample: not instantiation points
      function app(list, key, mk) { let a = list.find((x) => x.key === key); if (!a) { a = mk(); a.key = key; list.push(a); } return a; }
      function read(h, r, i) {
        let t = baseRead(h.e, r, i);
        for (const [rk, ik, vk] of h.w) {
          const c1 = eq(r, rk), c2 = eq(i, ik);
          if (c1 === 'false' || c2 === 'false') continue;
          t = c1 === 'true' && c2 === 'true' ? vk : `(ite (and ${c1} ${c2}) ${vk} ${t})`;
        }
        return t;
      }
      function lenRead(h, r) {
        let t = baseLen(h.e, r);
        for (const [rk, nk] of h.l) { const c = eq(r, rk); if (c === 'false') continue; t = c === 'true' ? nk : `(ite ${c} ${nk} ${t})`; }
        return t;
      }
      function baseRead(e, r, i) {
        const E = epochs[e];
        if (E.kind === 'choice') return `(ite ${E.cond} ${read(E.a, r, i)} ${read(E.b, r, i)})`;
        if (E.kind === 'fill') return `(ite (= ${r} ${E.ref}) ${E.value} ${read(E.prev, r, i)})`;
        if (!watching) indexTerms.add(i);
        const a = app(E.apps, r + '|' + i, () => ({ r, i, s: declare(sym('h'), 'Int') }));
        if (E.kind === 'start') return a.s;
        const changed = E.W === null ? 'true' : anyEq(r, E.W);
        if (changed === 'false') return read(E.prev, r, i);
        return changed === 'true' && E.guard === 'true' ? a.s : `(ite (and ${E.guard} ${changed}) ${a.s} ${read(E.prev, r, i)})`;
      }
      function baseLen(e, r) {
        const E = epochs[e];
        if (E.kind === 'choice') return `(ite ${E.cond} ${lenRead(E.a, r)} ${lenRead(E.b, r)})`;
        if (E.kind === 'fill') return lenRead(E.prev, r);
        const WL = E.WL === undefined ? E.W : E.WL;
        if (E.kind === 'havoc' && WL !== null && WL.length === 0) return lenRead(E.prev, r);
        const a = app(E.lapps, r, () => ({ r, s: declare(sym('len'), 'Int') }));
        if (E.kind === 'start') return a.s;
        const changed = WL === null ? 'true' : anyEq(r, WL);
        if (changed === 'false') return lenRead(E.prev, r);
        return changed === 'true' && E.guard === 'true' ? a.s : `(ite (and ${E.guard} ${changed}) ${a.s} ${lenRead(E.prev, r)})`;
      }
      const inBounds = (h, r, i) => `(and (<= 0 ${i}) (< ${i} ${lenRead(h, r)}))`;
      // facts that hold everywhere: one value per array and index, 64-bit elements, lengths >= 0,
      // and what each forall/exists placeholder means
      // facts that hold everywhere, limited to what this query can reach: one value per array and
      // index, 64-bit elements, lengths >= 0, and what each forall/exists placeholder means
      function axioms(seed) {
        const out = [];
        let text = seed;
        // definitions of division results this query mentions (their facts can mention more)
        for (let round = 0, grew = true; grew && round < 6; round++) {
          grew = false;
          for (const d of divDefs) if (!d.used && (text.includes(d.q) || text.includes(d.r))) { d.used = true; out.push(d.fact); text += d.fact; grew = true; }
        }
        for (const d of divDefs) { d.used = false; if (text.includes(d.q) || text.includes(d.r)) { decls.set(d.q, 'Int'); decls.set(d.r, 'Int'); } }
        const has = (sym) => text.includes(sym);
        const done = new Set();
        const cands = () => {
          const c = new Set([...indexTerms].filter((t) => has(t)));
          for (const q of quants) if (done.has(q)) { c.add(q.w); c.add(q.lo); c.add(`(- ${q.hi} 1)`); }
          return c;
        };
        for (let round = 0; round < 4; round++) {
          const fresh = quants.filter((q) => !done.has(q) && has(q.q));
          if (!fresh.length) break;
          for (const q of fresh) done.add(q);
          const cs = cands();
          for (const q of fresh) {
            const range = (t) => `(and (<= ${q.lo} ${t}) (< ${t} ${q.hi}))`;
            const add = (x) => { out.push(x); text += x; };
            add(q.kind === 'forall' ? `(=> (not ${q.q}) (and ${range(q.w)} (not ${q.bw})))` : `(=> ${q.q} (and ${range(q.w)} ${q.bw}))`);
            if (q.inst) continue; // placeholders made while instantiating get their witness only
            for (const t of cs) {
              if (t === q.w) continue;
              if (!q.cache.has(t)) { instDepth++; try { q.cache.set(t, q.bodyAt(t)); } finally { instDepth--; } }
              const b = q.cache.get(t);
              add(q.kind === 'forall' ? `(=> (and ${q.q} ${range(t)}) ${b})` : `(=> (not ${q.q}) (not (and ${range(t)} ${b})))`);
            }
          }
        }
        for (const E of epochs) {
          const apps = E.apps.filter((a) => has(a.s)), lapps = E.lapps.filter((a) => has(a.s));
          for (let x = 0; x < apps.length; x++) {
            const a = apps[x]; out.push(inRange(a.s));
            for (let y = 0; y < x; y++) {
              const b = apps[y], c1 = eq(a.r, b.r), c2 = eq(a.i, b.i);
              if (c1 === 'false' || c2 === 'false') continue;
              out.push(`(=> (and ${c1} ${c2}) (= ${a.s} ${b.s}))`);
            }
          }
          for (let x = 0; x < lapps.length; x++) {
            const a = lapps[x]; out.push(`(and (<= 0 ${a.s}) (<= ${a.s} ${INT_MAX}))`);
            for (let y = 0; y < x; y++) { const b = lapps[y], c = eq(a.r, b.r); if (c !== 'false') out.push(`(=> ${c} (= ${a.s} ${b.s}))`); }
          }
        }
        return out;
      }
      // ---- obligations
      function oblige(kind, clause, st, phi, extra = {}) {
        if (st.silent || instDepth) return;   // an assumption checked elsewhere, or a quantifier instance
        const watch = watchList(st, extra.result);
        const ax = axioms([...st.pc, phi, ...watch.map((w) => w[1])].join(' '));
        report.obligations.push({
          kind, clause: clause || extra.clause || null, line: extra.line || (clause && clause.line), col: extra.col || (clause && clause.col),
          text: extra.text || (clause && clause.text), callee: extra.callee,
          pc: [...ax, ...st.pc], phi, decls: new Map(decls), watch, quantified: quants.some((q) => ax.join(' ').includes(q.q) || phi.includes(q.q)),
        });
      }
      function watchList(st, result) {
        const w = [];
        for (const p of params) {
          if (isIntLike(p.rec.type)) w.push([p.name, st.init.get(p.rec), p.rec.type.k]);
          else if (isArr(p.rec.type) && st.init.has(p.rec)) {
            // the array as it was passed in: its length and first few elements
            const r = st.init.get(p.rec);
            watching = true;
            w.push([p.name + '.len', lenRead(heap0, r), 'int']);
            for (let k = 0; k < 6; k++) w.push([`${p.name}.${k}`, read(heap0, r, String(k)), 'int']);
            watching = false;
          }
        }
        if (result && f.sig && f.sig.ret && isIntLike(f.sig.ret)) w.push(['result', result, f.sig.ret.k === 'bool' ? 'bool' : 'int']);
        // inside a loop the inputs alone don't pin down the failing round: show the locals too
        if (st.round) {
          const ps = new Set(params.map((p) => p.rec));
          for (const [rec, term] of st.round) if (!ps.has(rec) && rec.name && isIntLike(rec.type) && typeof term === 'string' && !/^-?\d+$/.test(term))
            w.push(['@' + rec.name, term, rec.type.k === 'bool' ? 'bool' : 'int']);
        }
        return w;
      }
      // a clause as an SMT term; reads it makes must be in bounds (spec-index obligations)
      function clauseTerm(c, st) { const saved = curClause; curClause = c; try { return ev(c.expr, st); } finally { curClause = saved; } }

      // ---- expressions -> SMT terms
      function ev(e, st) {
        switch (e.kind) {
          case 'Num': if (e.isFloat) no('floats aren\'t verifiable yet', e); return bv(e.raw || e.value);
          case 'Bool': return e.value ? 'true' : 'false';
          case 'Ident': {
            if (e.constPI) no('floats aren\'t verifiable yet', e);
            if (e.constInt) return bv(e.constInt);
            const rec = e.rec;
            if (!rec || rec.kind) no(`'${e.name}' as a value isn't verifiable`, e);
            if (!isIntLike(rec.type) && !isArr(rec.type)) notArr(rec.type, e, `'${e.name}'`);
            if (!st.env.has(rec)) no(rec.global ? `'${e.name}' is a global; only locals and parameters are verifiable yet` : `'${e.name}' isn't something the prover can follow yet`, e);
            return st.env.get(rec);
          }
          case 'Unary': {
            if (e.op === '-' && e.e.kind === 'Num' && !e.e.isFloat) return bv('-' + (e.e.raw || e.e.value));
            const a = ev(e.e, st);
            if (e.op === '!') return `(not ${a})`;
            return checked(`(- ${a})`, e, st, 'this negation');
          }
          case 'Bin': {
            if (e.op === '&&' || e.op === '||') {
              // the right side is only evaluated when the left allows it: in specs that guards reads,
              // in code it guards overflow checks and what failure points teach
              const a = ev(e.l, st);
              const g = e.op === '&&' ? a : `(not ${a})`;
              if (st.spec) return `(${e.op === '&&' ? 'and' : 'or'} ${a} ${ev(e.r, guarded(st, g))})`;
              const right = clone(st); right.pc.push(g); right.inOr = st.inOr;
              right.failConds = st.failConds ? [] : null; right.undetermined = false;
              const base = right.pc.length;
              const b = ev(e.r, right);
              const learned = right.pc.slice(base);
              if (learned.length) st.pc.push(`(=> ${g} (and ${learned.join(' ')}))`);
              if (st.failConds && right.failConds.length) st.failConds.push(`(=> ${g} (and ${right.failConds.join(' ')}))`);
              if (right.undetermined) st.undetermined = true;
              if (right.heap.e !== st.heap.e || right.heap.w.length !== st.heap.w.length || right.heap.l.length !== st.heap.l.length)
                st.heap = epoch({ kind: 'choice', cond: g, a: right.heap, b: snapHeap(st.heap) });
              return `(${e.op === '&&' ? 'and' : 'or'} ${a} ${b})`;
            }
            const lt = e.l.ty, rt = e.r.ty;
            if (!isIntLike(lt) || !isIntLike(rt)) no(`'${e.op}' on ${V.showType(lt)} isn't verifiable yet`, e);
            const a = ev(e.l, st), b = ev(e.r, st);
            switch (e.op) {
              case '+': return checked(`(+ ${a} ${b})`, e, st, 'this addition');
              case '-': return checked(`(- ${a} ${b})`, e, st, 'this subtraction');
              case '*': return checked(`(* ${a} ${b})`, e, st, 'this multiplication');
              case '/': case '%': {
                // the success path continues with b != 0 (dividing by zero fails, which is handled)
                if ((!st.spec || st.inOr) && !(e.r.kind === 'Num' && e.r.value !== 0)) { tryFail(st, `(= ${b} 0)`); st.pc.push(`(distinct ${b} 0)`); if (st.failConds) st.failConds.push(`(distinct ${b} 0)`); }
                return e.op === '/' ? checked(tdiv(a, b), e, st, 'this division') : trem(a, b);
              }
              case '==': return `(= ${a} ${b})`; case '!=': return `(distinct ${a} ${b})`;
              case '<': return `(< ${a} ${b})`; case '<=': return `(<= ${a} ${b})`;
              case '>': return `(> ${a} ${b})`; case '>=': return `(>= ${a} ${b})`;
              case '&': case '|': case '^': case '<<': case '>>': return no(`bit operations ('${e.op}') aren't verifiable yet`, e);
            }
            return no(`operator '${e.op}' isn't verifiable yet`, e);
          }
          case 'Call': return call(e, st);
          case 'Index': {
            if (!isArr(e.obj.ty)) notArr(e.obj.ty, e.obj, 'indexing');
            const r = ev(e.obj, st), i = ev(e.idx, st), ok = inBounds(st.heap, r, i);
            if (st.spec && !st.inOr) oblige('spec-index', null, st, `(=> (and ${(st.guards || []).join(' ')} true) ${ok})`, { line: e.line, col: e.col, text: 'this index', clause: curClause });
            else if (!st.spec || st.inOr) { tryFail(st, `(not ${ok})`); st.pc.push(ok); if (st.failConds) st.failConds.push(ok); }   // the success path continues in bounds
            indexTerms.add(i);
            return read(st.heap, r, i);
          }
          case 'Array': {
            if (st.spec) no('array literals in contracts aren\'t verifiable yet', e);
            if (!isArr(e.ty) && e.items.length) notArr(e.ty, e, 'this array');
            const vals = e.items.map((x) => ev(x, st));
            const a = alloc(st);
            vals.forEach((v, k) => st.heap.w.push([a, String(k), v]));
            st.heap.l.push([a, String(vals.length)]);
            return a;
          }
          case 'Quant': {
            if (!st.spec) no('forall and exists only work in contracts', e);
            const lo = ev(e.lo, st), hi = ev(e.hi, st);
            const q = declare(sym(e.q), 'Bool'), w = declare(sym(e.name), 'Int');
            const snap = { env: new Map(st.env), heap: st.heap, old: st.old, init: st.init, pc: st.pc, guards: st.guards || [], silent: st.silent };
            const bodyAt = (t, silent) => {
              const s2 = { env: new Map(snap.env), pc: snap.pc, init: snap.init, spec: true, heap: snap.heap, old: snap.old,
                guards: [...snap.guards, `(<= ${lo} ${t})`, `(< ${t} ${hi})`], silent: silent || snap.silent };
              s2.env.set(e.rec, t);
              return ev(e.body, s2);
            };
            const inst = instDepth > 0;
            const bw = bodyAt(w, false);  // obligations about the body are checked once, for every index in range
            quants.push({ q, kind: e.q, lo, hi, w, bw, bodyAt: (t) => bodyAt(t, true), cache: new Map(), inst });
            return q;
          }
          case 'Old': {
            if (!st.old) no('old(...) only works in ensures', e);
            // parameters as they came in; quantifier variables and `result` stay as they are now
            const env = new Map(st.env); for (const [k, v] of st.old.env) env.set(k, v);
            return ev(e.expr, { ...st, env, heap: st.old.heap, old: null });
          }
          case 'Or': {
            // a or b: when the left side succeeds, its value and everything learned on the way;
            // when it fails (a failing call, a division by zero), the fallback.
            const left = clone(st); left.spec = st.spec; left.inOr = true; left.guards = st.guards; left.old = st.old; left.silent = st.silent; const base = left.pc.length;
            left.failConds = []; left.undetermined = false; left.tryFail = null;
            const a = ev(e.l, left);
            const learned = left.pc.slice(base);
            const sort = e.ty && e.ty.k === 'bool' ? 'Bool' : e.ty && e.ty.k === 'int' ? 'Int' : no(`'or' on ${V.showType(e.ty)} isn't verifiable yet`, e);
            const ok = declare(sym('ok'), 'Bool'), r = declare(sym('or'), sort);
            const changed = left.heap.e !== st.heap.e || left.heap.w.length !== st.heap.w.length || left.heap.l.length !== st.heap.l.length;
            if (changed) st.heap = epoch({ kind: 'choice', cond: ok, a: left.heap, b: snapHeap(st.heap) });   // a failure undoes its writes
            const b = ev(e.r, st);
            st.pc.push(`(=> ${ok} (and (= ${r} ${a}) ${learned.join(' ')} true))`, `(=> (not ${ok}) (= ${r} ${b}))`);
            // when every way the left side fails is known (bounds, division by zero), it
            // succeeds exactly when none of them happens
            if (!left.undetermined) st.pc.push(`(= ${ok} (and ${left.failConds.join(' ')} true))`);
            if (st.failConds && left.undetermined) st.undetermined = true;
            return r;
          }
          case 'If': {
            // a pure if-expression becomes ite; anything with statements isn't verifiable as a value
            if (e.bind || e.condFails || !e.else) no('this if-expression isn\'t verifiable yet', e);
            const one = (b) => (b.stmts.length === 1 && b.stmts[0].kind === 'ExprStmt') ? b.stmts[0].expr : no('if-expressions with statements aren\'t verifiable yet', b);
            const c = ev(e.cond, st);
            return `(ite ${c} ${ev(one(e.then), st)} ${ev(one(e.else), st)})`;
          }
        }
        return no(`${e.kind === 'Str' ? 'strings' : e.kind === 'Index' ? 'indexing' : e.kind === 'Or' ? "'or'" : e.kind} isn't verifiable yet`, e);
      }
      // An executed arithmetic result must fit in 64 bits; contracts use exact integers.
      function checked(t, e, st, what) {
        if (!st.spec) oblige('overflow', null, st, inRange(t), { line: e.line, col: e.col, text: what });
        return t;
      }
      const spec = (e, st, c) => { const s2 = { env: st.env, pc: st.pc, init: st.init, spec: true, heap: st.heap, old: st.old || null, silent: st.silent }; return c ? clauseTerm(c, s2) : ev(e, s2); };
      // inside `try`, each way the body can fail is recorded with the path that reaches it
      const tryFail = (st, cond) => { if (st.tryFail) st.tryFail.push(`(and ${st.pc.slice(st.tryBase).join(' ')} ${cond})`); };
      const guarded = (st, g) => (st.spec ? { ...st, guards: [...(st.guards || []), g] } : st);
      const snapHeap = (h) => ({ e: h.e, w: h.w.slice(), l: h.l.slice() });
      // a new array: a reference no other live array has
      function alloc(st) {
        const a = declare(sym('arr'), 'Int');
        st.pc.push(`(> ${a} 0)`);
        const others = new Set([...[...st.env].filter(([rec]) => isArr(rec.type)).map(([, t]) => t), ...(st.allocs || [])]);
        for (const t of others) { st.pc.push(`(distinct ${a} ${t})`); apart.add(a + ' ' + t); apart.add(t + ' ' + a); }
        (st.allocs = st.allocs || []).push(a);
        return a;
      }
      // whether every value a function returns is an array it made itself (then the caller gets
      // a new array, unlike any it holds)
      const freshMemo = new Map();
      function returnsFresh(g) {
        if (freshMemo.has(g)) return freshMemo.get(g);
        freshMemo.set(g, false);
        const fresh = new Set(), spoiled = new Set(); let ok = true;
        const isFreshExpr = (x) => x && (x.kind === 'Array' || (x.kind === 'Call' && x.callee.builtin && x.callee.name === 'array'));
        (function walk(x) {
          if (!x || typeof x !== 'object') return;
          if (Array.isArray(x)) { x.forEach(walk); return; }
          if (x.kind === 'Fn' || x.kind === 'Lambda') return;
          if (x.kind === 'Let' && x.rec) { if (isFreshExpr(x.value)) fresh.add(x.rec); }
          if (x.kind === 'Assign' && x.target.kind === 'Ident' && x.target.rec && !isFreshExpr(x.value)) spoiled.add(x.target.rec);
          for (const key in x) if (!['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'resultRec'].includes(key)) walk(x[key]);
        })(g.body);
        const good = (x) => isFreshExpr(x) || (x && x.kind === 'Ident' && x.rec && fresh.has(x.rec) && !spoiled.has(x.rec));
        (function rets(x) {
          if (!x || typeof x !== 'object') return;
          if (Array.isArray(x)) { x.forEach(rets); return; }
          if (x.kind === 'Fn' || x.kind === 'Lambda') return;
          if (x.kind === 'Return' && !good(x.value)) ok = false;
          for (const key in x) if (!['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'resultRec'].includes(key)) rets(x[key]);
        })(g.body);
        const ss = g.body.stmts, last = ss[ss.length - 1];
        if (!last || last.kind !== 'ExprStmt' || !good(last.expr)) { if (!(last && last.kind === 'Return')) ok = false; }
        freshMemo.set(g, ok);
        return ok;
      }
      // what a function may change: nothing, the arrays passed to it, or any array (globals, unknown code)
      const writesMemo = new Map();
      function writes(g) {
        if (writesMemo.has(g)) return writesMemo.get(g);
        writesMemo.set(g, 'all'); // a cycle assumes the worst
        let w = 'none';
        const fresh = new Set();  // locals that only ever hold new arrays
        const params = new Set(g.params.map((p) => p.rec));
        const target = (n) => { if (!n || n.kind !== 'Ident' || !n.rec) return 'all'; if (params.has(n.rec)) return 'args'; if (fresh.has(n.rec)) return 'none'; return 'all'; };
        const join = (x) => { if (x === 'all' || w === 'all') w = 'all'; else if (x === 'args') w = 'args'; };
        (function walk(x) {
          if (!x || typeof x !== 'object') return;
          if (Array.isArray(x)) { x.forEach(walk); return; }
          if (x.kind === 'Fn' || x.kind === 'Lambda') return;
          if (x.kind === 'Let' && x.value && x.value.kind === 'Array' && x.rec) fresh.add(x.rec);
          if (x.kind === 'Let' && x.value && x.value.kind === 'Call' && x.value.callee.builtin && x.value.callee.name === 'array' && x.rec) fresh.add(x.rec);
          if (x.kind === 'Assign' && x.target.kind === 'Index') join(target(x.target.obj));
          if (x.kind === 'Assign' && x.target.kind === 'Ident' && x.target.rec && fresh.has(x.target.rec) && !(x.value.kind === 'Array')) fresh.delete(x.target.rec);
          if (x.kind === 'For' && x.byRef) join(target(x.iter));
          if (x.kind === 'Call') {
            if (x.callee.builtin) { const b = V.BUILTINS[x.callee.name]; if (b && b[2].includes('mut')) join(target(x.args[0])); }
            else {
              const rec = x.callee.kind === 'Ident' ? x.callee.rec : x.callee.modRec;
              if (!rec || !rec.fn || rec.kind !== 'fn') join('all');
              else { const k = writes(rec.fn); if (k === 'all') join('all'); else if (k === 'args') for (const a of x.args) if (a.ty && a.ty.k === 'arr') join(target(a)); }
            }
          }
          for (const key in x) if (!['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'resultRec'].includes(key)) walk(x[key]);
        })(g.body);
        writesMemo.set(g, w);
        return w;
      }

      function call(e, st) {
        if (e.callee.builtin) {
          const n = e.callee.name;
          if ((n === 'min' || n === 'max') && e.ty.k === 'int') {
            const a = ev(e.args[0], st), b = ev(e.args[1], st);
            return `(ite (${n === 'min' ? '<' : '>'} ${a} ${b}) ${a} ${b})`;
          }
          if (n === 'len' && isArr(e.args[0].ty)) return lenRead(st.heap, ev(e.args[0], st));
          if (n === 'push' && isArr(e.args[0].ty)) {
            if (st.spec) no('push in a contract', e);
            const r = ev(e.args[0], st), v = ev(e.args[1], st), k = lenRead(st.heap, r);
            st.heap.w.push([r, k, v]); st.heap.l.push([r, `(+ ${k} 1)`]);
            return 'true';
          }
          if (n === 'pop' && isArr(e.args[0].ty)) {
            if (st.spec) no('pop in a contract', e);
            const r = ev(e.args[0], st), k = lenRead(st.heap, r);
            tryFail(st, `(<= ${k} 0)`); st.pc.push(`(> ${k} 0)`); if (st.failConds) st.failConds.push(`(> ${k} 0)`);   // popping an empty array fails
            const v = declare(sym('pop'), 'Int'); st.pc.push(`(= ${v} ${read(st.heap, r, `(- ${k} 1)`)})`);
            st.heap.l.push([r, `(- ${k} 1)`]);
            return v;
          }
          if (n === 'array' && isArr(e.ty)) {
            if (st.spec) no('array(...) in a contract', e);
            const k = ev(e.args[0], st), v = ev(e.args[1], st);
            const a = alloc(st);
            const hv = epoch({ kind: 'fill', prev: st.heap, ref: a, value: v });
            st.heap = hv; st.heap.l.push([a, `(ite (< ${k} 0) 0 ${k})`]);
            return a;
          }
          return no(`builtin '${n}' isn't verifiable yet`, e);
        }
        const rec = e.callee.kind === 'Ident' ? e.callee.rec : e.callee.modRec;
        if (!rec || !rec.fn || rec.kind !== 'fn') no('only direct calls are verifiable', e);
        const g = rec.fn;
        if (!isIntLike(g.sig.ret) && g.sig.ret.k !== 'void' && !isArr(g.sig.ret)) notArr(g.sig.ret, e, `'${g.name}' returns a value that`);
        const args = e.args.map((a, i) => { if (!isIntLike(g.params[i].type) && !isArr(g.params[i].type)) notArr(g.params[i].type, a, `'${g.name}' takes a value that`); return ev(a, st); });
        if (st.spec && writes(g) !== 'none') no(`'${g.name}' changes arrays, so it can't be used in a contract`, e);
        if (st.failConds && (g.sig.effects || []).includes('fails')) st.undetermined = true;
        if ((g.sig.effects || []).includes('fails')) tryFail(st, 'true');
        // substitute parameters in the callee's clauses
        const pre = snapHeap(st.heap);
        const sub = { env: new Map(g.params.map((p, i) => [p.rec, args[i]])), pc: st.pc, init: st.init, spec: true, heap: st.heap, silent: true };
        if (!isMain && g === f) {
          const dec = (f.decreases || [])[0];
          if (!dec) { if (!report.endless.some((x) => x.rec)) report.endless.push({ rec: true, why: `'${f.name}' calls itself and has no decreases clause` }); }
          else {
            const entry = ev(dec.expr, { env: new Map(params.filter((p) => st.init.has(p.rec)).map((p) => [p.rec, st.init.get(p.rec)])), pc: st.pc, init: st.init, spec: true });
            const now = ev(dec.expr, sub);
            oblige('decreases-call', dec, st, `(and (>= ${entry} 0) (< ${now} ${entry}))`, { line: e.line, col: e.col, text: dec.text });
          }
        }
        for (const c of g.requires || []) oblige('call', c, st, ev(c.expr, sub), { line: e.line, col: e.col, callee: g.name, text: c.text });
        // the callee may change the arrays it was given (or, for 'all', any array)
        const wk = st.spec ? 'none' : writes(g);
        if (wk !== 'none') {
          const W = wk === 'all' ? null : g.params.map((p, i) => (isArr(p.type) ? args[i] : null)).filter(Boolean);
          st.heap = epoch({ kind: 'havoc', prev: st.heap, W, guard: 'true' });
        }
        const post = { ...sub, heap: st.heap, old: { env: sub.env, heap: pre } };
        if (g.sig.ret.k === 'void') { for (const c of g.ensures || []) st.pc.push(ev(c.expr, post)); return 'true'; }
        const r = isArr(g.sig.ret) && !st.spec && returnsFresh(g) ? alloc(st) : declare(sym(`${g.name}.result`), g.sig.ret.k === 'bool' ? 'Bool' : 'Int');
        if (g.sig.ret.k === 'int') st.pc.push(inRange(r));
        if (g.resultRec) post.env = new Map(sub.env).set(g.resultRec, r);
        for (const c of g.ensures || []) st.pc.push(ev(c.expr, post));
        if (!(g.ensures || []).length && !report.notes.some(x => x.includes(`'${g.name}'`)))
          report.notes.push(`calls '${g.name}', which has no ensures, so the prover knows nothing about its result`);
        return r;
      }

      // ---- statements, in continuation-passing style so every path is followed
      const clone = (st) => ({ env: new Map(st.env), pc: st.pc.slice(), init: st.init, heap: snapHeap(st.heap), allocs: (st.allocs || []).slice(), old: st.old, tryFail: st.tryFail, tryBase: st.tryBase, round: st.round });
      const fresh = (rec) => { const n = declare(sym(rec.name), rec.type.k === 'bool' ? 'Bool' : 'Int'); return n; };

      function block(stmts, i, st, k) {
        if (++paths > MAX_PATHS) no('too many paths to explore', f);
        if (i >= stmts.length) return k.next(st);
        const s = stmts[i];
        const rest = (st2) => block(stmts, i + 1, st2, k);
        switch (s.kind) {
          case 'Fn': case 'Struct': case 'Extern': case 'Import': return rest(st);
          case 'Let': {
            if (isArr(s.rec.type)) { st.env.set(s.rec, ev(s.value, st)); return rest(st); }
            if (!isIntLike(s.rec.type)) {
              if (mentions(s.value, ['Bin'], ['/', '%'])) no(`'${s.name}' is ${V.showType(s.rec.type)}; only int and bool are verifiable yet`, s);
              return rest(st);            // a non-numeric local the proof never needs
            }
            // a named value gets a symbol of its own, so products of it stay products of one thing
            let t = ev(s.value, st);
            if (!/^\|[^|]+\|$/.test(t) && !/^(\(- )?\d+\)?$/.test(t) && t !== 'true' && t !== 'false') {
              const v = declare(sym(s.name), s.rec.type.k === 'bool' ? 'Bool' : 'Int');
              st.pc.push(`(= ${v} ${t})`); t = v;
            }
            st.env.set(s.rec, t); return rest(st);
          }
          case 'Assign': {
            if (s.target.kind === 'Index') {
              const t = s.target;
              if (!isArr(t.obj.ty)) notArr(t.obj.ty, t.obj, 'this write');
              const r = ev(t.obj, st), i = ev(t.idx, st);
              tryFail(st, `(not ${inBounds(st.heap, r, i)})`);
              st.pc.push(inBounds(st.heap, r, i));          // writing out of bounds fails
              const v = ev(s.value, st);
              const cur = read(st.heap, r, i);
              const what = { '+=': 'this addition', '-=': 'this subtraction', '*=': 'this multiplication' }[s.op];
              const nv = s.op === '=' ? v : checked(`(${{ '+=': '+', '-=': '-', '*=': '*' }[s.op]} ${cur} ${v})`, s, st, what);
              indexTerms.add(i);
              st.heap.w.push([r, i, nv]);
              return rest(st);
            }
            if (s.target.kind !== 'Ident') no('writes to fields aren\'t verifiable yet', s);
            const rec = s.target.rec;
            if (!st.env.has(rec)) no(`'${rec.name}' is a global; only locals are verifiable yet`, s);
            const v = ev(s.value, st), cur = st.env.get(rec);
            const what = { '+=': 'this addition', '-=': 'this subtraction', '*=': 'this multiplication' }[s.op];
            st.env.set(rec, s.op === '=' ? v : checked(`(${{ '+=': '+', '-=': '-', '*=': '*' }[s.op]} ${cur} ${v})`, s, st, what));
            return rest(st);
          }
          case 'Return': {
            const v = s.value ? ev(s.value, st) : null;
            ensures(st, v); return;
          }
          case 'Fail': tryFail(st, 'true'); return;            // a failing path promises nothing
          case 'Assert': { const t = spec(s.clause.expr, st, s.clause); oblige('assert', s.clause, st, t); st.pc.push(t); return rest(st); }
          case 'Break': return k.brk(st);
          case 'Continue': return k.cont(st);
          case 'ExprStmt': return exprStmt(s.expr, st, rest);
          case 'While': return loopWhile(s, st, rest);
          case 'For': return loopFor(s, st, rest);
        }
        return no(`'${s.kind}' isn't verifiable yet`, s);
      }

      function exprStmt(e, st, rest) {
        if (e.kind === 'If' && (e.bind || e.condFails)) {
          // the then-branch knows the condition succeeded (and was true); the else-branch knows nothing
          const a = clone(st);
          const c = ev(e.cond, a);
          if (e.bind) { if (!isIntLike(e.rec.type)) no(`'if let' on ${V.showType(e.rec.type)} isn't verifiable yet`, e); a.env.set(e.rec, c); } else a.pc.push(c);
          block(e.then.stmts, 0, a, cont(rest));
          const b = clone(st);
          if (e.else) block(e.else.stmts, 0, b, cont(rest)); else rest(b);
          return;
        }
        if (e.kind === 'If') {
          const c = ev(e.cond, st);
          const a = clone(st); a.pc.push(c);
          block(e.then.stmts, 0, a, cont(rest));
          const b = clone(st); b.pc.push(`(not ${c})`);
          if (e.else) block(e.else.stmts, 0, b, cont(rest)); else rest(b);
          return;
        }
        if (e.kind === 'Block' || e.kind === 'Unsafe') return block((e.body || e).stmts, 0, st, cont(rest));
        if (e.kind === 'Call' && e.callee.builtin && e.callee.name === 'print') {
          for (const a of e.args) if (isIntLike(a.ty) || isArr(a.ty)) ev(a, st); else if (mentions(a, ['Bin'], ['/', '%', '+', '-', '*']) || mentions(a, ['Index', 'Call'])) no('this value inside print isn\'t verifiable yet', a);
          return rest(st);
        }
        if (e.kind === 'Call') { ev(e, st); return rest(st); }
        if (e.kind === 'Try') {
          // try { a } else { b }: a's successful paths go on as usual; a failure anywhere in a
          // undoes its writes, so b starts from the state before the try (knowing nothing more)
          const a = clone(st); a.tryFail = []; a.tryBase = a.pc.length;
          block(e.body.stmts, 0, a, cont(rest));
          // the else branch runs only if one of those failures can happen
          const b = clone(st); b.pc.push(`(or ${a.tryFail.join(' ')} false)`);
          block(e.else.stmts, 0, b, cont(rest));
          return;
        }
        if (['Or', 'Sync', 'Race', 'Spawn'].includes(e.kind)) no(`'${e.kind.toLowerCase()}' isn't verifiable yet`, e);
        ev(e, st); return rest(st);
      }
      // nested blocks fall through to the code after them; break/continue/return pass outward
      let loopK = null;
      const cont = (rest) => ({ next: rest, brk: (s) => loopK.brk(s), cont: (s) => loopK.cont(s) });

      function assigned(stmts, out = new Set()) {
        (function walk(n) {
          if (!n || typeof n !== 'object') return;
          if (Array.isArray(n)) { n.forEach(walk); return; }
          if (n.kind === 'Assign' && n.target.kind === 'Ident') out.add(n.target.rec);
          if (n.kind === 'Fn' || n.kind === 'Lambda') return;
          for (const key in n) if (!['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'resultRec'].includes(key)) walk(n[key]);
        })(stmts);
        return out;
      }
      // forget what a loop may change; ints stay within 64 bits (they're machine ints)
      function havoc(st, recs, body) {
        const h = clone(st);
        if (body) {
          const lw = loopWrites(body, recs, st);
          if (lw !== 'none') h.heap = epoch({ kind: 'havoc', prev: h.heap, W: lw.W, WL: lw.WL, guard: 'true' });
        }
        for (const r of recs) if (h.env.has(r)) { const n = fresh(r); h.env.set(r, n); if (r.type.k === 'int') h.pc.push(inRange(n)); }
        return h;
      }
      // the arrays a loop body may change, as references before the loop (or 'all')
      function loopWrites(body, reassigned, st) {
        let all = false, allLen = false; const W = new Set(), WL = new Set();
        // element writes change contents; push, pop and callees may change lengths too
        const target = (n, len) => {
          if (!n || n.kind !== 'Ident' || !n.rec || !st.env.has(n.rec) || reassigned.has(n.rec)) { all = true; if (len) allLen = true; return; }
          W.add(st.env.get(n.rec)); if (len) WL.add(st.env.get(n.rec));
        };
        let any = false;
        (function walk(x) {
          if (!x || typeof x !== 'object') return;
          if (Array.isArray(x)) { x.forEach(walk); return; }
          if (x.kind === 'Fn' || x.kind === 'Lambda') return;
          if (x.kind === 'Assign' && x.target.kind === 'Index') { any = true; target(x.target.obj, false); }
          if (x.kind === 'Array' || (x.kind === 'Call' && x.callee.builtin && x.callee.name === 'array')) any = true;
          if (x.kind === 'Call') {
            if (x.callee.builtin) { const b = V.BUILTINS[x.callee.name]; if (b && b[2].includes('mut')) { any = true; target(x.args[0], true); } }
            else {
              const rec = x.callee.kind === 'Ident' ? x.callee.rec : x.callee.modRec;
              const k = rec && rec.fn && rec.kind === 'fn' ? writes(rec.fn) : 'all';
              if (k === 'all') { any = true; all = true; allLen = true; } else if (k === 'args') for (const a of x.args) if (a.ty && a.ty.k === 'arr') { any = true; target(a, true); }
            }
          }
          for (const key in x) if (!['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'resultRec'].includes(key)) walk(x[key]);
        })(body);
        if (!any) return 'none';
        return { W: all ? null : [...W], WL: allLen ? null : all ? [...WL] : [...WL] };
      }

      function loopWhile(s, st, rest) {
        const invs = s.invariants || [];
        for (const iv of invs) oblige('invariant-entry', iv, st, spec(iv.expr, st, iv));
        const h = havoc(st, assigned(s.body.stmts), s.body.stmts);
        for (const iv of invs) h.pc.push(spec(iv.expr, { ...h, silent: true }));
        const c = ev(s.cond, h);
        const exitSt = clone(h); exitSt.pc.push(`(not ${c})`);
        const bodySt = clone(h); bodySt.pc.push(c); bodySt.round = new Map(h.env);   // the locals as a round starts
        const dec = (s.decreases || [])[0];
        let d0 = null;
        if (dec) { d0 = spec(dec.expr, bodySt); oblige('decreases-bound', dec, bodySt, `(>= ${d0} 0)`); }
        else report.endless.push({ line: s.line, why: `the loop at line ${s.line} has no decreases clause` });
        const keep = (end) => (st2) => {
          for (const iv of invs) oblige('invariant-kept', iv, st2, spec(iv.expr, st2, iv), { end });
          if (dec) oblige('decreases', dec, st2, `(< ${spec(dec.expr, st2)} ${d0})`);
        };
        const saved = loopK;
        loopK = { brk: (s2) => { loopK = saved; rest(s2); loopK = innerK; }, cont: keep('continue') };
        const innerK = loopK;
        block(s.body.stmts, 0, bodySt, { next: keep('end'), brk: (x) => innerK.brk(x), cont: (x) => innerK.cont(x) });
        loopK = saved;
        rest(exitSt);
      }

      function loopFor(s, st, rest) {
        const invs = s.invariants || [];
        let lo, hi, arr = null;
        if (s.iter.kind === 'Range') { lo = ev(s.iter.lo, st); hi = ev(s.iter.hi, st); }
        else {
          if (!isArr(s.iter.ty)) notArr(s.iter.ty, s.iter, 'this loop');
          if (s.byRef) no('`for &x in xs` isn\'t verifiable yet', s);
          if (invs.length) no('give a loop over an array an index to write its invariant with: `for i in 0..len(xs)`', s);
          if (s.iter.kind !== 'Ident' || assigned(s.body.stmts).has(s.iter.rec)) no('loop over a variable the body doesn\'t reassign', s);
          if (mentions(s.body.stmts, ['Call']) && changesLength(s.body.stmts, s.iter.rec)) no('this loop changes the length of the array it walks through', s);
          arr = ev(s.iter, st); lo = '0'; hi = lenRead(st.heap, arr);
        }
        // no iterations at all
        const skip = clone(st); skip.pc.push(`(>= ${lo} ${hi})`);
        // invariants hold for i = lo when the loop runs, and for every later i up to hi
        const run = clone(st); run.pc.push(`(< ${lo} ${hi})`);
        const at = (base, iv) => { const x = clone(base); x.env.set(s.rec, iv); return x; };
        for (const c of invs) oblige('invariant-entry', c, run, spec(c.expr, at(run, lo), c));
        const h = havoc(run, assigned(s.body.stmts), s.body.stmts);
        const i = declare(sym(arr ? 'k' : s.name), 'Int');
        if (arr) h.env.set(s.rec, read(h.heap, arr, i)); else h.env.set(s.rec, i);
        h.pc.push(`(<= ${lo} ${i})`, `(< ${i} ${hi})`);
        if (arr) indexTerms.add(i);
        for (const c of invs) h.pc.push(spec(c.expr, { ...h, silent: true }));
        const next = (st2) => { const n = at(st2, `(+ ${i} 1)`); for (const c of invs) oblige('invariant-kept', c, n, spec(c.expr, n, c)); };
        // after the loop: i == hi, invariants hold there
        const done = havoc(run, assigned(s.body.stmts), s.body.stmts);
        done.env.set(s.rec, hi);
        for (const c of invs) done.pc.push(spec(c.expr, { ...done, silent: true }));
        done.env.delete(s.rec);
        const saved = loopK;
        const innerK = { brk: (s2) => { loopK = saved; rest(s2); loopK = innerK; }, cont: next };
        loopK = innerK;
        block(s.body.stmts, 0, h, { next, brk: (x) => innerK.brk(x), cont: (x) => innerK.cont(x) });
        loopK = saved;
        rest(done);
        rest(skip);
      }

      function ensures(st, v) {
        if (isMain) return;
        let r = null;
        if (v !== null && f.resultRec) { r = v; }
        for (const c of f.ensures || []) {
          const sub = clone(st); sub.spec = true; sub.heap = st.heap; if (f.resultRec) sub.env.set(f.resultRec, v);
          sub.old = { env: new Map([...init]), heap: heap0 };
          const t = clauseTerm(c, sub);
          oblige('ensures', c, sub, t, { result: r });
        }
      }

      // ---- run
      const params = isMain ? [] : f.params;
      const init = new Map();
      const st0 = { env: new Map(), pc: [], init, heap: snapHeap(heap0), allocs: [] };
      try {
      for (const p of params) {
        if (isArr(p.rec.type)) {
          const r = declare(sym(p.name), 'Int');
          st0.env.set(p.rec, r); init.set(p.rec, r); st0.pc.push(`(<= ${r} 0)`); // arrays from the caller: any of them may be the same
          continue;
        }
        if (!isIntLike(p.rec.type)) {
          if ((f.requires || []).length || (f.ensures || []).length) no(`parameter '${p.name}' is ${V.showType(p.rec.type)}; only int and bool are verifiable yet`, p);
          continue;
        }
        const s0 = declare(sym(p.name), p.rec.type.k === 'bool' ? 'Bool' : 'Int');
        st0.env.set(p.rec, s0); init.set(p.rec, s0);
        if (p.rec.type.k === 'int') st0.pc.push(inRange(s0));
      }
      } catch (e) {      // a contract about a parameter that can't be verified yet
        if (!(e instanceof Unsupported)) throw e;
        report.status = 'unsupported'; report.reason = e.message; report.reasonLine = e.line; report.obligations = []; return report;
      }
      try {
        for (const c of (isMain ? [] : f.requires || [])) st0.pc.push(spec(c.expr, st0, c));
        const stmts = isMain ? f.body : f.body.stmts;
        const last = stmts[stmts.length - 1];
        const fallOff = (st) => {
          if (isMain) return;
          if (last && last.kind === 'ExprStmt' && f.sig.ret.k !== 'void' && last.expr.ty && last.expr.ty.k !== 'void') return; // handled below
          ensures(st, null);
        };
        loopK = { brk: () => no('break outside a loop', f), cont: () => no('continue outside a loop', f) };
        if (!isMain && last && last.kind === 'ExprStmt' && f.sig.ret.k !== 'void' && last.expr.ty && last.expr.ty.k !== 'void' && last.expr.kind !== 'If') {
          block(stmts.slice(0, -1), 0, st0, { next: (st) => ensures(st, ev(last.expr, st)), brk: loopK.brk, cont: loopK.cont });
        } else if (!isMain && last && last.kind === 'ExprStmt' && last.expr.kind === 'If' && f.sig.ret.k !== 'void' && last.expr.ty && last.expr.ty.k !== 'void') {
          // a trailing if/else whose branches end in values: each branch returns its value
          block(stmts.slice(0, -1), 0, st0, { next: (st) => tailIf(last.expr, st), brk: loopK.brk, cont: loopK.cont });
        } else block(stmts, 0, st0, { next: fallOff, brk: loopK.brk, cont: loopK.cont });
      } catch (e) {
        if (!(e instanceof Unsupported)) throw e;
        report.status = 'unsupported'; report.reason = e.message; report.reasonLine = e.line; report.obligations = [];
      }
      return report;

      function tailIf(e, st) {
        if (e.bind || e.condFails) no('if with a failable condition isn\'t verifiable yet', e);
        const c = ev(e.cond, st);
        const branch = (b, extra) => {
          const x = clone(st); x.pc.push(extra);
          const ss = b.stmts, l = ss[ss.length - 1];
          if (l && l.kind === 'ExprStmt' && l.expr.ty && l.expr.ty.k !== 'void') {
            if (l.expr.kind === 'If') block(ss.slice(0, -1), 0, x, { next: (y) => tailIf(l.expr, y), brk: loopK.brk, cont: loopK.cont });
            else block(ss.slice(0, -1), 0, x, { next: (y) => ensures(y, ev(l.expr, y)), brk: loopK.brk, cont: loopK.cont });
          } else block(ss, 0, x, { next: () => {}, brk: loopK.brk, cont: loopK.cont });
        };
        branch(e.then, c);
        if (e.else) branch(e.else, `(not ${c})`);
      }
    }

    function changesLength(stmts, rec) {
      let hit = false;
      (function walk(x) {
        if (hit || !x || typeof x !== 'object') return;
        if (Array.isArray(x)) { x.forEach(walk); return; }
        if (x.kind === 'Call') {
          if (x.callee.builtin && ['push', 'pop'].includes(x.callee.name) && x.args[0] && x.args[0].kind === 'Ident' && x.args[0].rec === rec) hit = true;
          if (!x.callee.builtin && x.args.some((a) => a.kind === 'Ident' && a.rec === rec)) hit = true; // a callee might push
        }
        for (const k in x) if (!['rec', 'scope', 'ty', 'sig'].includes(k)) walk(x[k]);
      })(stmts);
      return hit;
    }
    function mentions(n, kinds, ops) {
      let hit = false;
      (function walk(x) {
        if (hit || !x || typeof x !== 'object') return;
        if (Array.isArray(x)) { x.forEach(walk); return; }
        if (kinds.includes(x.kind) && (!ops || ops.includes(x.op))) hit = true;
        for (const k in x) if (!['rec', 'scope', 'ty', 'sig'].includes(k)) walk(x[k]);
      })(n);
      return hit;
    }

    // Every function the user wrote that has a contract, calls one, or uses assert/invariant.
    const hasContracts = (f) => (f.requires || []).length || (f.ensures || []).length || (f.decreases || []).length || mentions(f.body, ['While']) && hasDecreases(f.body) || mentions(f.body, ['Assert']) || mentions(f.body, ['While', 'For']) && hasInvariant(f.body);
    const hasDecreases = (b) => { let h = false; (function w(x) { if (h || !x || typeof x !== 'object') return; if (Array.isArray(x)) { x.forEach(w); return; } if (x.kind === 'While' && (x.decreases || []).length) h = true; for (const k in x) if (!['rec', 'scope', 'ty', 'sig'].includes(k)) w(x[k]); })(b); return h; };
    const hasInvariant = (b) => { let h = false; (function w(x) { if (h || !x || typeof x !== 'object') return; if (Array.isArray(x)) { x.forEach(w); return; } if ((x.kind === 'While' || x.kind === 'For') && (x.invariants || []).length) h = true; for (const k in x) if (!['rec', 'scope', 'ty', 'sig'].includes(k)) w(x[k]); })(b); return h; };
    const callsContracted = (body) => { let h = false; (function w(x) { if (h || !x || typeof x !== 'object') return; if (Array.isArray(x)) { x.forEach(w); return; } if (x.kind === 'Call' && x.callee.rec && x.callee.rec.fn && ((x.callee.rec.fn.requires || []).length)) h = true; for (const k in x) if (!['rec', 'scope', 'ty', 'sig'].includes(k)) w(x[k]); })(body); return h; };
    const all = [];
    (function walk(stmts) { for (const s of stmts) if (s.kind === 'Fn') { all.push(s); walk(s.body.stmts); } })(prog.body);
    for (const f of all) if (opts.all || hasContracts(f) || callsContracted(f.body)) fns.push(analyze(f, false));
    if (callsContracted(prog.body) || mentions(prog.body.filter(s => s.kind !== 'Fn'), ['Assert']) || hasDecreases(prog.body.filter(s => s.kind !== 'Fn'))) fns.push(analyze({ body: prog.body.filter(s => s.kind !== 'Fn'), line: 1 }, true));
    return { fns, all };
  }

  // Turn obligations into SMT-LIB2 queries.
  // cone: keep only the facts that share symbols with the goal, directly or through other kept
  // facts. Dropping facts never turns a false claim into a proof; callers retry without the cone
  // when it doesn't prove, so counterexamples always see every fact.
  const symsOf = (t) => t.match(/\|[^|]+\|/g) || [];
  function cone(o) {
    const goal = [o.phi, ...o.watch.map((w) => w[1])].join(' ');
    const keep = new Set(symsOf(goal));
    const facts = o.pc.map((p) => ({ p, s: [...new Set(symsOf(p))] }));
    const used = new Array(facts.length).fill(false);
    for (let changed = true; changed;) {
      changed = false;
      facts.forEach((f, k) => { if (!used[k] && f.s.some((x) => keep.has(x))) { used[k] = true; changed = true; f.s.forEach((x) => keep.add(x)); } });
    }
    const pc = facts.filter((f, k) => used[k] || !f.s.length).map((f) => f.p);
    return { ...o, pc, decls: new Map([...o.decls].filter(([n]) => keep.has(n))), coned: pc.length < o.pc.length };
  }
  function toSMT(o, opts = {}) {
    if (opts.cone) o = cone(o);
    const lines = [];
    for (const [name, sort] of o.decls) lines.push(`(declare-const ${name} ${sort === 'Bool' ? 'Bool' : 'Int'})`);
    for (const p of o.pc) lines.push(`(assert ${p})`);
    // named copies of the inputs (and result) so a counterexample can show them
    o.watch.forEach(([name, term, kind], i) => {
      name = name.replace(/[|\\]/g, '_');
      lines.push(`(declare-const |w.${i}.${name}| ${kind === 'bool' ? 'Bool' : 'Int'})`, `(assert (= |w.${i}.${name}| ${term}))`);
    });
    lines.push(`(assert (not ${o.phi}))`);
    return lines.join('\n');
  }

  // After solving: mark which clauses are proven, so codegen can drop their runtime checks.
  function applyResults(prog, gen, results) {
    let k = 0;
    const status = new Map(); // clause -> [proven, total]
    const bump = (c, ok) => { if (!c) return; const s = status.get(c) || [0, 0]; s[1]++; if (ok) s[0]++; status.set(c, s); };
    for (const fr of gen.fns) for (const o of fr.obligations) { o.result = results[k++]; bump(o.clause, o.result.status === 'proven'); }
    const supported = new Set(gen.fns.filter(r => r.status === 'verified').map(r => r.fn));
    // A callee's requires can only be dropped if every call site in the program was proven.
    const callers = new Map();
    (function walk(x, owner) {
      if (!x || typeof x !== 'object') return;
      if (Array.isArray(x)) { x.forEach(y => walk(y, owner)); return; }
      if (x.kind === 'Fn') { walk(x.body, x); return; }
      if (x.kind === 'Call' && x.callee.rec && x.callee.rec.fn) { const g = x.callee.rec.fn; if (!callers.has(g)) callers.set(g, []); callers.get(g).push(owner); }
      if (x.kind === 'Ident' && x.rec && x.rec.fn && !x.isCallee) { /* value use handled by marking below */ }
      for (const key in x) if (!['rec', 'scope', 'ty', 'sig', 'module', 'modRec', 'refs', 'fn', 'resultRec'].includes(key)) walk(x[key], owner);
    })(prog.body, null);
    const mainVerified = gen.fns.some(r => r.name === '(top level)' && r.status === 'verified');
    for (const f of gen.all) {
      for (const c of f.ensures || []) { const s = status.get(c); c.proven = supported.has(f) && !!s && s[0] === s[1]; if (!s && supported.has(f)) c.proven = true; }
      for (const c of f.requires || []) {
        const sites = callers.get(f) || [];
        const allSafe = sites.every(owner => owner === null ? mainVerified : supported.has(owner));
        const s = status.get(c);
        c.proven = allSafe && sites.length > 0 && !!s && s[0] === s[1] && s[1] >= sites.length;
      }
      (function walk(x) {
        if (!x || typeof x !== 'object') return;
        if (Array.isArray(x)) { x.forEach(walk); return; }
        if (x.kind === 'Assert') { const s = status.get(x.clause); x.clause.proven = supported.has(f) && !!s && s[0] === s[1]; }
        if ((x.kind === 'While' || x.kind === 'For')) for (const c of [...(x.invariants || []), ...(x.decreases || [])]) { const s = status.get(c); c.proven = supported.has(f) && !!s && s[0] === s[1]; }
        for (const key in x) if (!['rec', 'scope', 'ty', 'sig', 'module', 'modRec', 'refs', 'fn', 'resultRec'].includes(key)) walk(x[key]);
      })(f.body);
    }
    // top-level asserts and loop invariants, when the top level itself was verified
    if (mainVerified) (function walk(x) {
      if (!x || typeof x !== 'object') return;
      if (Array.isArray(x)) { x.forEach(walk); return; }
      if (x.kind === 'Fn') return;
      if (x.kind === 'Assert') { const s = status.get(x.clause); x.clause.proven = !!s && s[0] === s[1]; }
      if (x.kind === 'While' || x.kind === 'For') for (const c of [...(x.invariants || []), ...(x.decreases || [])]) { const s = status.get(c); c.proven = !!s && s[0] === s[1]; }
      for (const key in x) if (!['rec', 'scope', 'ty', 'sig', 'module', 'modRec', 'refs', 'fn', 'resultRec'].includes(key)) walk(x[key]);
    })(prog.body);
    return status;
  }

  V.verifyGen = verifyGen; V.toSMT = toSMT; V.applyVerification = applyResults;
})(globalThis.Sprout = globalThis.Sprout || {});
