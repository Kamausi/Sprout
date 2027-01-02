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
// The verifiable fragment is ints, bools, floats, strings, structs of those, and arrays and maps of any of them:
// arithmetic, comparisons, if/else, while/for loops, calls, inout, asserts, `xs[i]`, `len`,
// `push`, `pop`, `sort`, `array(n, v)`, `for x in xs`, `or` and `try`. Specs can say
// `forall i in lo..hi: ...`, `exists i in lo..hi: ...` and `old(e)` (e as it was when the
// function started). Anything else (enums, function values) makes the function "not
// verified yet", and its contracts stay runtime checks. Nothing is ever skipped that could
// write, fail or break a contract.
//
// A string is a number too: equal strings have equal numbers, and each string written in the
// program has one of its own. What `+`, `str` and `len` mean is told by facts (see `axioms`).
// A map is kept like an array whose index is a string, with one more element per key: whether
// it's there.
//
// Floats are in src/floatfacts.js. A struct is a value: { s: name, f: { field: term or struct } },
// with null for a field the prover can't follow. An array of structs is one array per field.
//
// Arrays are references, as in the language: `var b = a` shares, and a callee can change
// the caller's array. The verifier keeps a symbolic heap: reads fold over the writes made so
// far, and what was there before is an unknown value (one per array and index, kept
// consistent). Loops and calls forget only the arrays they can change. Quantifiers become
// true/false placeholders with axioms that are valid whatever the formula around them:
// a witness for the false case, and instances at every index the function reads. So a
// "proven" stays sound; a counterexample that leans on a quantifier is only "possible".
(function (V) {
  const MAX_LEN = 2 ** 53;    // more elements than any computer can address
  const SKIP = new Set(['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'resultRec', 'calls']);
  const calleeOf = (x) => { const r = x.callee.builtin ? null : x.callee.kind === 'Ident' ? x.callee.rec : x.callee.modRec; return r && r.kind === 'fn' && r.fn ? r.fn : null; };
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
      const structs = prog.structs || new Map();
      const isStruct = (t) => !!t && t.k === 'struct' && structs.has(t.name);
      const isScalar = (t) => isIntLike(t) || (!!t && t.k === 'float');
      const isArr = (t) => !!t && t.k === 'arr' && isVal(t.of);
      const isStr = (t) => !!t && t.k === 'str';
      const isMap = (t) => !!t && t.k === 'map' && isVal(t.of);
      const isRef = (t) => isArr(t) || isMap(t);
      const isVal = (t) => isScalar(t) || isStr(t) || isRef(t) || isStruct(t);
      const notArr = (t, n, what) => no(`${what} is ${V.showType(t)}; only int, bool, float, str, structs, and arrays and maps of them are verifiable yet`, n);
      const fieldsOf = (t) => structs.get(t.name).fields;

      // ---- floats: the numbers this function and the contracts it relies on mention
      const F = (() => {
        const fs = new Set(), is = new Set();
        const walk = (x) => {
          if (!x || typeof x !== 'object') return;
          if (Array.isArray(x)) { x.forEach(walk); return; }
          if (x.kind === 'Num') { if (x.isFloat) { const v = Number(x.value); if (v === v) fs.add(v); } else { try { is.add(BigInt(x.raw || x.value)); } catch (e) { /* not a plain int */ } } }
          if (x.kind === 'Call') { const g = calleeOf(x); if (g) { walk(g.requires); walk(g.ensures); } }
          for (const k in x) if (!SKIP.has(k)) walk(x[k]);
        };
        walk([f.requires, f.ensures, f.decreases, f.body]);
        return V.floatFacts(declare, sym, [...fs], [...is]);
      })();

      // ---- values: a term, or a struct of values
      const isObj = (v) => v !== null && typeof v === 'object';
      const zip = (a, b, fn) => (a === null || b === null ? null : isObj(a) ? { s: a.s, f: Object.fromEntries(Object.keys(a.f).map((k) => [k, zip(a.f[k], b.f[k], fn)])) } : fn(a, b));
      const ite = (c, a, b) => zip(a, b, (x, y) => (x === y ? x : `(ite ${c} ${x} ${y})`));
      const same = (a, b) => (a === b ? true : isObj(a) && isObj(b) ? Object.keys(a.f).every((k) => same(a.f[k], b.f[k])) : false);
      const leaves = (v, t, name = '', out = []) => {     // [[name, term, type]], without what can't be followed
        if (v === null || v === undefined) return out;
        if (isObj(v)) { for (const fl of fieldsOf(t)) leaves(v.f[fl.name], fl.type, name + '.' + fl.name, out); } else out.push([name, v, t]);
        return out;
      };
      // an unknown value of a type; `start`: it came from the caller, before anything here was made
      function unknown(t, name, st, start) {
        if (!isVal(t)) return null;
        if (isStruct(t)) return { s: t.name, f: Object.fromEntries(fieldsOf(t).map((fl) => [fl.name, unknown(fl.type, name + '.' + fl.name, st, start)])) };
        if (t.k === 'float') return F.fresh(name);
        const v = declare(sym(name), t.k === 'bool' ? 'Bool' : 'Int');
        if (t.k === 'int') st.pc.push(inRange(v)); else if (start && isRef(t)) st.pc.push(`(<= ${v} 0)`);   // any of the caller's arrays may be the same one
        return v;
      }
      const hidden = (v, t) => (v === null ? holdsArrays(t) : isObj(v) ? fieldsOf(t).some((fl) => hidden(v.f[fl.name], fl.type)) : false);

      // ---- the heap: epochs say what the arrays held before the writes listed in a heap state
      // { kind: 'start' } | { kind: 'havoc', prev, W: ref terms or null for every array, guard }
      // | { kind: 'choice', cond, a, b } | { kind: 'fill', prev, ref, value }
      const epochs = [{ kind: 'start', apps: [], lapps: [] }];
      const indexTerms = new Set();
      const quants = [];
      let curClause = null, instDepth = 0;
      const heap0 = { e: 0, w: [], l: [] };
      const epoch = (x) => { x.apps = []; x.lapps = []; epochs.push(x); return { e: epochs.length - 1, w: [], l: [] }; };
      // ---- strings
      const lits = new Map([['', '0']]);
      const lit = (x) => { if (!lits.has(x)) lits.set(x, String(lits.size)); return lits.get(x); };
      const litOf = (t) => { for (const [x, n] of lits) if (n === t) return x; return null; };
      const strs = { kind: 'strs', apps: [], lapps: [] }; epochs.push(strs);     // len(s) and str(n), one value per string or number
      const joins = [], strMemo = new Map(), strSyms = new Set();
      const strSym = (name) => { const v = declare(sym('s:' + name), 'Int'); strSyms.add(v); return v; };
      const strApp = (tag, i, fact) => app(strs.apps, tag + i, () => { const s = strSym(tag); if (fact) divDefs.push({ q: s, r: s, fact: fact(s) }); return { r: '0', i, tag, s }; }).s;
      function strLen(t) {
        const x = litOf(t); if (x !== null) return String(x.length);
        const j = joins.find((y) => y.r === t);
        return strApp('slen', t, j && ((s) => `(= ${s} (+ ${strLen(j.a)} ${strLen(j.b)}))`));
      }
      function strJoin(a, b) {
        const x = litOf(a), y = litOf(b);
        if (x !== null && y !== null) return lit(x + y);
        if (x === '') return b; if (y === '') return a;
        let j = joins.find((z) => z.a === a && z.b === b);
        if (!j) joins.push(j = { r: strSym('join'), a, b });
        return j.r;
      }
      const strInt = (t) => (isNum(t) ? lit(t.replace(/[() ]/g, '')) : strApp('strof', t));
      // a pure function of strings and ints, known only to give the same answer each time
      const strFn = (n, args, bool) => { const key = [n, ...args].join(' '); if (!strMemo.has(key)) { const v = strSym(n); if (bool) decls.set(v, 'Bool'); strMemo.set(key, v); } return strMemo.get(key); };
      function strFacts(has, add) {
        for (let grew = true, seen = new Set(); grew;) {
          grew = false;
          for (const j of joins) if (!seen.has(j) && has(j.r)) {
            seen.add(j); grew = true;
            const xa = litOf(j.a), xb = litOf(j.b);
            for (const [x, n] of [...lits]) {      // equal to a string in the program: then the rest of it is known too
              if (xa !== null) add(x.startsWith(xa) ? `(= (= ${j.r} ${n}) (= ${j.b} ${lit(x.slice(xa.length))}))` : `(distinct ${j.r} ${n})`);
              if (xb !== null) add(x.endsWith(xb) ? `(= (= ${j.r} ${n}) (= ${j.a} ${lit(x.slice(0, x.length - xb.length))}))` : `(distinct ${j.r} ${n})`);
            }
            for (const k of seen) if (k !== j) {
              const a = eq(j.a, k.a), b = eq(j.b, k.b), both = `(= ${j.r} ${k.r})`;
              add(`(=> (and ${a} ${b}) ${both})`); add(`(=> (and ${both} ${a}) ${b})`); add(`(=> (and ${both} ${b}) ${a})`);
            }
          }
        }
        for (const a of strs.apps) if (has(a.s)) {
          if (a.tag === 'slen') { add(`(and (<= 0 ${a.s}) (<= ${a.s} ${MAX_LEN}))`); for (const [x, n] of lits) add(x === '' ? `(= (= ${a.i} 0) (= ${a.s} 0))` : `(=> (= ${a.i} ${n}) (= ${a.s} ${x.length}))`); }
          else {      // str of an int: a different one for each
            for (const [x, n] of lits) add(/^(0|-?[1-9]\d*)$/.test(x) ? `(= (= ${a.s} ${n}) (= ${a.i} ${bv(x)}))` : `(distinct ${a.s} ${n})`);
            for (const b of strs.apps) if (b !== a && b.tag === a.tag && has(b.s)) add(`(=> (= ${a.s} ${b.s}) ${eq(a.i, b.i)})`);
          }
        }
      }
      // ---- maps: the value at a key, and whether the key is there
      const HAS = 'map.has:bool';
      const hasKey = (h, r, k) => read(h, r, k, HAS);
      const keyRead = (h, r, k, t) => readEl(h, r, k, t, 'map' + (isStruct(t) ? '.' + t.name : ''));
      function keyWrite(h, r, k, t, v) {
        const n = lenRead(h, r), had = hasKey(h, r, k);
        writeEl(h, r, k, t, v, 'map' + (isStruct(t) ? '.' + t.name : ''));
        h.w.push([r, k, 'true', HAS]);
        if (had !== 'true') h.l.push([r, `(ite ${had} ${n} (+ ${n} 1))`]);
      }
      // an element of either: is it there, and what is it
      const there = (h, t, r, i) => (isMap(t) ? hasKey(h, r, i) : inBounds(h, r, i));
      const elRead = (h, t, r, i) => (isMap(t) ? keyRead : readEl)(h, r, i, t.of);
      const elWrite = (h, t, r, i, v) => (isMap(t) ? keyWrite : writeEl)(h, r, i, t.of, v);
      const isNum = (t) => /^(\(- )?\d+\)?$/.test(t);
      const apart = new Set();   // pairs of references known to differ (a new array and what existed)
      const eq = (a, b) => (a === b ? 'true' : isNum(a) && isNum(b) ? 'false' : apart.has(a + ' ' + b) ? 'false' : `(= ${a} ${b})`);
      const anyEq = (r, W) => { if (W.includes(r)) return 'true'; const parts = W.map((w) => eq(r, w)).filter((x) => x !== 'false'); return parts.length ? `(or ${parts.join(' ')})` : 'false'; };
      let watching = false;   // reads made only to show a counterexample: not instantiation points
      function app(list, key, mk) { let a = list.find((x) => x.key === key); if (!a) { a = mk(); a.key = key; list.push(a); } return a; }
      // An element is found by array, index and tag: arrays of different types are never the same
      // array, and each field of a struct has a tag of its own.
      function readEl(h, r, i, t, tag = '') {
        if (isStruct(t)) return { s: t.name, f: Object.fromEntries(fieldsOf(t).map((fl) => [fl.name, readEl(h, r, i, fl.type, `${tag || t.name}.${fl.name}`)])) };
        return isVal(t) ? read(h, r, i, tag + ':' + t.k) : null;
      }
      function writeEl(h, r, i, t, v, tag = '') {
        if (v === null) return;
        if (isStruct(t)) { for (const fl of fieldsOf(t)) writeEl(h, r, i, fl.type, v.f[fl.name], `${tag || t.name}.${fl.name}`); } else h.w.push([r, i, v, tag + ':' + t.k]);
      }
      function read(h, r, i, tag) {
        let t = baseRead(h.e, r, i, tag);
        for (const [rk, ik, vk, gk] of h.w) {
          if (gk !== tag) continue;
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
      function baseRead(e, r, i, tag) {
        const E = epochs[e];
        if (E.kind === 'choice') return `(ite ${E.cond} ${read(E.a, r, i, tag)} ${read(E.b, r, i, tag)})`;
        if (E.kind === 'fill') { const v = E.values.get(tag), old = read(E.prev, r, i, tag); return v === undefined ? old : `(ite (= ${r} ${E.ref}) ${v} ${old})`; }
        if (!watching && !tag.startsWith('map')) indexTerms.add(i);
        const a = app(E.apps, r + '|' + i + '|' + tag, () => ({ r, i, tag, s: tag.endsWith(':float') ? F.fresh('h') : declare(sym('h'), tag.endsWith(':bool') ? 'Bool' : 'Int') }));
        if (E.kind === 'start') return a.s;
        const changed = E.W === null ? 'true' : anyEq(r, E.W);
        if (changed === 'false') return read(E.prev, r, i, tag);
        return changed === 'true' && E.guard === 'true' ? a.s : `(ite (and ${E.guard} ${changed}) ${a.s} ${read(E.prev, r, i, tag)})`;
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
        const out = [], rounding = new Set();
        let text = seed;
        // definitions of division results this query mentions (their facts can mention more)
        for (let round = 0, grew = true; grew && round < 6; round++) {
          grew = false;
          for (const d of divDefs) if (!d.used && (text.includes(d.q) || text.includes(d.r))) { d.used = true; out.push(d.fact); text += d.fact; grew = true; }
        }
        for (const d of divDefs) { d.used = false; if (text.includes(d.q) || text.includes(d.r)) { decls.set(d.q, 'Int'); decls.set(d.r, 'Int'); } }
        const has = (sym) => text.includes(sym);
        const pull = () => { for (let grew = true; grew;) { grew = false; for (const d of F.defs) if (!d.used && d.need.every(has)) { d.used = true; rounding.add(d.fact); out.push(d.fact); text += d.fact; grew = true; } } };
        pull();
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
        strFacts(has, (x) => { out.push(x); text += x; });
        for (const d of divDefs) if (!out.includes(d.fact) && has(d.q)) { out.push(d.fact); text += d.fact; }
        strFacts(has, (x) => { if (!out.includes(x)) { out.push(x); text += x; } });
        pull();
        const n0 = out.length;
        for (const E of epochs) {
          const apps = E.apps.filter((a) => has(a.s)), lapps = E.lapps.filter((a) => has(a.s));
          for (let x = 0; x < apps.length; x++) {
            const a = apps[x];
            if (a.tag.endsWith(':int')) out.push(inRange(a.s));
            // an array found inside one of the caller's arrays, before any change, is the caller's too
            if (/:(arr|map)$/.test(a.tag) && E.kind === 'start') out.push(`(=> (<= ${a.r} 0) (<= ${a.s} 0))`);
            for (let y = 0; y < x; y++) {
              const b = apps[y]; if (a.tag !== b.tag) continue;
              const c1 = eq(a.r, b.r), c2 = eq(a.i, b.i);
              if (c1 === 'false' || c2 === 'false') continue;
              out.push(`(=> (and ${c1} ${c2}) (= ${a.s} ${b.s}))`);
            }
          }
          // a map with a key in it isn't empty, and one with two different keys has at least two
          const keys = apps.filter((a) => a.tag === HAS);
          for (const l of lapps) keys.forEach((a, x) => {
            const same = eq(a.r, l.r); if (same === 'false') return;
            out.push(`(=> (and ${same} ${a.s}) (>= ${l.s} 1))`);
            for (const b of keys.slice(0, x)) { const c = eq(b.r, l.r), d = eq(a.i, b.i); if (c !== 'false' && d !== 'true') out.push(`(=> (and ${same} ${c} ${a.s} ${b.s} (not ${d})) (>= ${l.s} 2))`); }
          });
          for (let x = 0; x < lapps.length; x++) {
            const a = lapps[x]; out.push(`(and (<= 0 ${a.s}) (<= ${a.s} ${MAX_LEN}))`);
            for (let y = 0; y < x; y++) { const b = lapps[y], c = eq(a.r, b.r); if (c !== 'false') out.push(`(=> ${c} (= ${a.s} ${b.s}))`); }
          }
        }
        text += out.slice(n0).join(' ');
        pull();   // floats that only these facts mention
        for (const d of F.defs) d.used = false;
        out.plain = out.filter((x) => !rounding.has(x)); return out;
      }
      // ---- obligations
      function oblige(kind, clause, st, phi, extra = {}) {
        if (st.silent || instDepth) return;   // an assumption checked elsewhere, or a quantifier instance
        const watch = watchList(st, extra.result);
        const ax = axioms([...st.pc, phi, ...watch.map((w) => w[1])].join(' '));
        report.obligations.push({
          kind, clause: clause || extra.clause || null, line: extra.line || (clause && clause.line), col: extra.col || (clause && clause.col),
          text: extra.text || (clause && clause.text), callee: extra.callee,
          pc: [...ax, ...st.pc], phi, decls: new Map(decls), watch, quantified: quants.some((q) => ax.join(' ').includes(q.q) || phi.includes(q.q)), plain: [...ax.plain, ...st.pc], calc: F.calc, landmarks: F.landmarks,
          strings: new Map([...lits].map(([x, n]) => [n, x])), loose: looseness([phi, ...ax, ...st.pc]),
          rounded: [phi, ...ax, ...st.pc].some((x) => /\|fl:(float|sum|product|quotient|rest|sqrt|log|exp|sin|cos|tan|atan2|pow|floor|round|int)\./.test(x)),
        });
      }
      // What a counterexample may get wrong here: 'strings', since only some facts about them are known, or
      // 'sizes', when a map may have been given more keys than its length (see `fits` in smt.js).
      function looseness(all) {
        const used = new Set(all.flatMap(symsOf)), keyed = (E) => E.apps.some((a) => a.tag === HAS && used.has(a.s));
        if ([...used].some((x) => strSyms.has(x))) return 'strings';
        if (epochs.some((E) => E.kind === 'havoc' && keyed(E))) return 'strings';
        return epochs.some(keyed) ? 'sizes' : null;
      }
      function watchList(st, result) {
        const w = [];
        const show = (name, v, t) => { for (const [n, x, lt] of leaves(v, t, name)) if (isScalar(lt) || isStr(lt)) w.push([(lt.k === 'float' ? '~' : lt.k === 'str' ? '$' : '') + n, x, lt.k]); };
        for (const p of params) if (st.init.has(p.rec)) for (const [n, r, t] of leaves(st.init.get(p.rec), p.rec.type, p.name)) {
          if (isMap(t)) {      // its size and the keys something was asked about
            watching = true; w.push([n + '%len', lenRead(heap0, r), 'int']);
            epochs[0].apps.filter((a) => a.tag === HAS && a.r === r).slice(0, 6).forEach((a, k) => { w.push([`$${n}%${k}.key`, a.i, 'str'], [`${n}%${k}.has`, a.s, 'bool']); if (isScalar(t.of) || isStr(t.of)) show(`${n}%${k}.val`, keyRead(heap0, r, a.i, t.of), t.of); });
            watching = false; continue;
          }
          if (!isArr(t)) { show(n, r, t); continue; }
          // the array as it was passed in: its length and first few elements
          watching = true;
          w.push([n + '.len', lenRead(heap0, r), 'int']);
          if (isScalar(t.of) || isStr(t.of)) for (let k = 0; k < 6; k++) show(`${n}.${k}`, readEl(heap0, r, String(k), t.of), t.of);
          watching = false;
        }
        if (result && f.sig && f.sig.ret && isVal(f.sig.ret)) show('result', result, f.sig.ret);
        // inside a loop the inputs alone don't pin down the failing round: show the locals too
        if (st.round) {
          const ps = new Set(params.map((p) => p.rec));
          for (const [rec, term] of st.round) if (!ps.has(rec) && rec.name && isVal(rec.type) && !(typeof term === 'string' && /^-?\d+$/.test(term))) show('@' + rec.name, term, rec.type);
        }
        return w;
      }
      // a clause as an SMT term; reads it makes must be in bounds (spec-index obligations)
      function clauseTerm(c, st) { const saved = curClause; curClause = c; try { return ev(c.expr, st); } finally { curClause = saved; } }

      // ---- expressions -> SMT terms
      function ev(e, st, reading) {
        if (!reading && fromOld(e) && holdsArrays(e.ty)) no('a list from old(...) can only be read with [i] or len(...) here', e);
        switch (e.kind) {
          case 'Num': return e.isFloat || (e.ty && e.ty.k === 'float') ? F.lit(Number(e.value)) : bv(e.raw || e.value);
          case 'Bool': return e.value ? 'true' : 'false';
          case 'Str': return lit(e.value);
          case 'Ident': {
            if (e.constPI) return F.lit(Math.PI);
            if (e.constInt) return bv(e.constInt);
            const rec = e.rec;
            if (!rec || rec.kind) no(`'${e.name}' as a value isn't verifiable`, e);
            if (!isVal(rec.type)) notArr(rec.type, e, `'${e.name}'`);
            if (!st.env.has(rec) && isStr(rec.type)) return strSym(e.name);     // a global string: any string at all
            if (!st.env.has(rec)) no(rec.global ? `'${e.name}' is a global; only locals and parameters are verifiable yet` : `'${e.name}' isn't something the prover can follow yet`, e);
            return st.env.get(rec);
          }
          case 'Unary': {
            if (e.op === '-' && e.e.kind === 'Num' && !e.e.isFloat) return bv('-' + (e.e.raw || e.e.value));
            const a = ev(e.e, st);
            if (e.op === '!') return `(not ${a})`;
            if (e.ty.k === 'float') return F.neg(a);
            return checked(`(- ${a})`, e, st, 'this negation');
          }
          case 'Bin': {
            if (e.op === '&&' || e.op === '||') {
              // the right side is only evaluated when the left allows it: in specs that guards reads,
              // in code it guards overflow checks and what failure points teach
              const a = ev(e.l, st);
              const g = e.op === '&&' ? a : `(not ${a})`;
              if (st.spec) return `(${e.op === '&&' ? 'and' : 'or'} ${a} ${ev(e.r, guarded(st, g))})`;
              const b = under(st, g, (x) => ev(e.r, x));
              return `(${e.op === '&&' ? 'and' : 'or'} ${a} ${b})`;
            }
            const lt = e.l.ty, rt = e.r.ty;
            if (isScalar(lt) && isScalar(rt) && (lt.k === 'float' || rt.k === 'float')) {
              const cmp = ['==', '!=', '<', '<=', '>', '>='].includes(e.op);
              const side = (x) => {      // an int next to a float is converted; how one that a float can't hold compares is left open
                const v = ev(x, st); if (x.ty.k === 'float') return v;
                if (cmp && !(x.kind === 'Num' && Math.abs(Number(x.value)) <= 2 ** 53)) no('comparing an int with a float isn\'t verifiable yet: write float(...) around the int', x);
                return F.fromInt(v);
              };
              const a = side(e.l), b = side(e.r);
              if (cmp) return F.cmp(e.op, a, b);
              if ('+-*/%'.includes(e.op)) return F.bin(e.op, a, b);
              no(`'${e.op}' on floats isn't verifiable yet`, e);
            }
            if (isStr(lt) && isStr(rt) && ['+', '==', '!='].includes(e.op)) { const a = ev(e.l, st), b = ev(e.r, st); return e.op === '+' ? strJoin(a, b) : e.op === '==' ? eq(a, b) : `(not ${eq(a, b)})`; }
            if (!isIntLike(lt) || !isIntLike(rt)) no(`'${e.op}' on ${V.showType(isIntLike(lt) ? rt : lt)} isn't verifiable yet`, e);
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
              case '&': case '|': case '^': case '<<': case '>>': case '>>>': return no(`bit operations ('${e.op}') aren't verifiable yet`, e);
            }
            return no(`operator '${e.op}' isn't verifiable yet`, e);
          }
          case 'Call': return call(e, st);
          case 'Index': {
            if (!isRef(e.obj.ty)) notArr(e.obj.ty, e.obj, 'indexing');
            const r = held(e.obj, st), i = ev(e.idx, st), h = heapOf(e.obj, st), ok = there(h, e.obj.ty, r, i);
            if (st.spec && !st.inOr) oblige('spec-index', null, st, `(=> (and ${(st.guards || []).join(' ')} true) ${ok})`, { line: e.line, col: e.col, text: isMap(e.obj.ty) ? 'this key' : 'this index', clause: curClause });
            else if (!st.spec || st.inOr) { tryFail(st, `(not ${ok})`); st.pc.push(ok); if (st.failConds) st.failConds.push(ok); }   // the success path continues in bounds
            if (isArr(e.obj.ty)) indexTerms.add(i);
            return elRead(h, e.obj.ty, r, i);
          }
          case 'Array': {
            if (st.spec) no('array literals in contracts aren\'t verifiable yet', e);
            if (!isArr(e.ty) && e.items.length) notArr(e.ty, e, 'this array');
            const vals = e.items.map((x) => evAs(x, st, e.ty.of));
            const a = alloc(st);
            vals.forEach((v, k) => writeEl(st.heap, a, String(k), e.ty.of, v));
            st.heap.l.push([a, String(vals.length)]);
            return a;
          }
          case 'StructLit': {
            if (!isStruct(e.ty)) notArr(e.ty, e, 'this');
            const given = new Map(e.fields.map((g) => [g.name, null]));
            for (const g of e.fields) { const t = fieldsOf(e.ty).find((x) => x.name === g.name).type; if (isVal(t)) given.set(g.name, evAs(g.value, st, t)); else pass(g.value, st); }
            return { s: e.name, f: Object.fromEntries(fieldsOf(e.ty).map((x) => [x.name, given.get(x.name)])) };
          }
          case 'Field': {
            if (!e.obj.ty || !isStruct(e.obj.ty)) no(`'.${e.name}' isn't verifiable yet`, e);
            const v = held(e.obj, st).f[e.name];
            if (v === null) notArr(e.ty, e, `'.${e.name}'`);
            return v;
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
            const a = evAs(e.l, left, e.ty);
            const learned = left.pc.slice(base);
            if (!isVal(e.ty)) no(`'or' on ${V.showType(e.ty)} isn't verifiable yet`, e);
            const ok = declare(sym('ok'), 'Bool'), r = unknown(e.ty, 'or', st);
            const is = (v) => leaves(zip(r, v, (x, y) => `(= ${x} ${y})`), e.ty).map((x) => x[1]).join(' ');
            const changed = left.heap.e !== st.heap.e || left.heap.w.length !== st.heap.w.length || left.heap.l.length !== st.heap.l.length;
            if (changed) st.heap = epoch({ kind: 'choice', cond: ok, a: left.heap, b: snapHeap(st.heap) });   // a failure undoes its writes
            joinEnv(st, left, ok); st.allocs = left.allocs;
            const b = under(st, `(not ${ok})`, (x) => evAs(e.r, x, e.ty));
            st.pc.push(`(=> ${ok} (and ${is(a)} ${learned.join(' ')} true))`, `(=> (not ${ok}) (and ${is(b)} true))`);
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
            if (!isVal(e.ty)) no('this if-expression isn\'t verifiable yet', e);
            // each side happens only when the condition says so
            const side = (b, g) => (st.spec ? evAs(one(b), guarded(st, g), e.ty) : under(st, g, (x) => evAs(one(b), x, e.ty)));
            const a = side(e.then, c), b = side(e.else, `(not ${c})`);
            return ite(c, a, b);
          }
        }
        return no(`${e.kind === 'Index' ? 'indexing' : e.kind === 'Or' ? "'or'" : e.kind} isn't verifiable yet`, e);
      }
      // old(xs)[i] and len(old(xs)) read the list as it was. A list is known by its name here, so one that
      // comes out of old(...) must be read right there: anywhere else it would be read as it is now.
      const fromOld = (e) => (e.kind === 'Old' ? holdsArrays(e.expr.ty) : (e.kind === 'Field' || e.kind === 'Index') && fromOld(e.obj));
      const heapOf = (e, st) => (fromOld(e) && st.old ? st.old.heap : st.heap);
      const held = (e, st) => ev(e, st, true);
      // e where a value of type t belongs: an int becomes a float
      const evAs = (e, st, t) => { const v = ev(e, st); return t && t.k === 'float' && e.ty && e.ty.k === 'int' ? F.fromInt(v) : v; };
      // run fn as code that happens only when g holds: what it learns, writes and fails on depends on g
      function under(st, g, fn) {
        const x = clone(st); x.pc.push(g); x.inOr = st.inOr; x.spec = st.spec; x.failConds = st.failConds ? [] : null; x.undetermined = false;
        const base = x.pc.length, v = fn(x), learned = x.pc.slice(base);
        if (learned.length) st.pc.push(`(=> ${g} (and ${learned.join(' ')}))`);
        if (st.failConds && x.failConds.length) st.failConds.push(`(=> ${g} (and ${x.failConds.join(' ')}))`);
        if (x.undetermined) st.undetermined = true;
        if (x.heap.e !== st.heap.e || x.heap.w.length !== st.heap.w.length || x.heap.l.length !== st.heap.l.length)
          st.heap = epoch({ kind: 'choice', cond: g, a: x.heap, b: snapHeap(st.heap) });
        joinEnv(st, x, g); st.allocs = x.allocs;
        return v;
      }
      const joinEnv = (st, x, g) => { for (const [rec, v] of st.env) { const w = x.env.get(rec); if (!same(v, w)) st.env.set(rec, ite(g, w, v)); } };
      // An expression of a type the prover can't hold, such as a string. Its value isn't needed; all
      // that matters is that it can't write, fail or break a contract. Anything else is refused.
      function pass(e, st) {
        if (isVal(e.ty) && !isStr(e.ty)) { ev(e, st); return; }
        if (e.kind === 'Str' || (e.kind === 'Ident' && e.rec && !e.rec.kind)) return;
        if (e.kind === 'Bin' && ['+', '==', '!='].includes(e.op)) { pass(e.l, st); pass(e.r, st); return; }
        if (e.kind === 'Field' && e.obj.ty && isStruct(e.obj.ty)) { ev(e.obj, st); return; }
        if (e.kind === 'Call' && e.callee.builtin && ['str', 'trim', 'lower', 'upper', 'replace', 'char'].includes(e.callee.name)) { for (const a of e.args) pass(a, st); return; }
        if (isVal(e.ty)) { ev(e, st); return; }
        no(`this ${V.showType(e.ty)} isn't verifiable yet`, e);
      }
      // a place to store to: a local and the fields after it, or an element and the fields after it
      function place(t) {
        const path = []; let x = t;
        while (x.kind === 'Field') { path.unshift(x.name); x = x.obj; }
        return { base: x, path, root: x.kind === 'Ident' ? x.rec : null };
      }
      const rootOf = (n) => { const x = n && n.kind === 'Ref' ? n.e : n; return x ? place(x).root : null; };
      const typeAt = (t, path) => path.reduce((a, k) => fieldsOf(a).find((x) => x.name === k).type, t);
      const getAt = (v, path) => path.reduce((a, k) => (a === null ? null : a.f[k]), v);
      const setAt = (v, path, x) => (path.length ? { s: v.s, f: { ...v.f, [path[0]]: setAt(v.f[path[0]], path.slice(1), x) } } : x);
      const holdsArrays = (t, seen = new Set()) => !!t && (['arr', 'map', 'any', 'bytes', 'fn'].includes(t.k) || (t.k === 'enum') || (isStruct(t) && !seen.has(t.name) && (seen.add(t.name), fieldsOf(t).some((x) => holdsArrays(x.type, seen)))));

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
        const others = new Set([...[...st.env].flatMap(([rec, v]) => leaves(v, rec.type)).filter((x) => isRef(x[2])).map((x) => x[1]), ...(st.allocs || [])]);
        for (const t of others) { st.pc.push(`(distinct ${a} ${t})`); apart.add(a + ' ' + t); apart.add(t + ' ' + a); }
        (st.allocs = st.allocs || []).push(a);
        return a;
      }
      // whether every value a function returns is an array it made itself (then the caller gets
      // a new array, unlike any it holds)
      const NEW = ['array', 'dict', 'keys'];      // builtins that make a new array or map
      const freshMemo = new Map();
      function returnsFresh(g) {
        if (freshMemo.has(g)) return freshMemo.get(g);
        freshMemo.set(g, false);
        const fresh = new Set(), spoiled = new Set(); let ok = true;
        if (isStruct(g.sig.ret) && (leaves(unknown(g.sig.ret, 'x', { pc: [] }), g.sig.ret).filter((x) => isRef(x[2])).length > 1)) return false;   // two fields could be one array
        const isFreshExpr = (x) => !!x && (x.kind === 'Array' || (x.kind === 'Call' && ((x.callee.builtin && NEW.includes(x.callee.name)) || (!!calleeOf(x) && returnsFresh(calleeOf(x))))) ||
          (x.kind === 'StructLit' && x.fields.every((y) => !holdsArrays(y.value.ty) || good(y.value))));
        const good = (x) => isFreshExpr(x) || (!!x && x.kind === 'Ident' && !!x.rec && fresh.has(x.rec) && !spoiled.has(x.rec));
        (function walk(x) {
          if (!x || typeof x !== 'object') return;
          if (Array.isArray(x)) { x.forEach(walk); return; }
          if (x.kind === 'Fn' || x.kind === 'Lambda') return;
          if (x.kind === 'Let' && x.rec) { if (isFreshExpr(x.value)) fresh.add(x.rec); }
          if (x.kind === 'Assign' && holdsArrays(x.target.ty || (x.target.rec && x.target.rec.type)) && rootOf(x.target) && !isFreshExpr(x.value)) spoiled.add(rootOf(x.target));
          if (x.kind === 'Ref' && rootOf(x)) spoiled.add(rootOf(x));
          for (const key in x) if (!SKIP.has(key)) walk(x[key]);
        })(g.body);
        (function rets(x) {
          if (!x || typeof x !== 'object') return;
          if (Array.isArray(x)) { x.forEach(rets); return; }
          if (x.kind === 'Fn' || x.kind === 'Lambda') return;
          if (x.kind === 'Return' && !good(x.value)) ok = false;
          for (const key in x) if (!SKIP.has(key)) rets(x[key]);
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
        const spoiled = new Set();
        const target = (n) => { const r = rootOf(n); if (!r || spoiled.has(r)) return 'all'; if (params.has(r)) return 'args'; if (fresh.has(r)) return 'none'; return 'all'; };
        const isNew = (v) => !!v && (v.kind === 'Array' || (v.kind === 'Call' && ((v.callee.builtin && NEW.includes(v.callee.name)) || (!!calleeOf(v) && returnsFresh(calleeOf(v))))));
        const join = (x) => { if (x === 'all' || w === 'all') w = 'all'; else if (x === 'args') w = 'args'; };
        // a local or an inout parameter that's given some other array stands for that one from then on
        (function walk(x) {
          if (!x || typeof x !== 'object') return;
          if (Array.isArray(x)) { x.forEach(walk); return; }
          if (x.kind === 'Assign' && rootOf(x.target) && holdsArrays(x.target.ty || (x.target.rec && x.target.rec.type)) && !isNew(x.value)) spoiled.add(rootOf(x.target));
          if (x.kind === 'Ref' && rootOf(x) && holdsArrays(rootOf(x).type)) spoiled.add(rootOf(x));
          for (const key in x) if (!SKIP.has(key)) walk(x[key]);
        })(g.body);
        (function walk(x) {
          if (!x || typeof x !== 'object') return;
          if (Array.isArray(x)) { x.forEach(walk); return; }
          if (x.kind === 'Fn' || x.kind === 'Lambda') return;
          if (x.kind === 'Let' && x.rec && isNew(x.value)) fresh.add(x.rec);
          if (x.kind === 'Assign' && place(x.target).base.kind === 'Index') join(target(place(x.target).base.obj));
          if (x.kind === 'For' && x.byRef) join(target(x.iter));
          if (x.kind === 'Call') {
            if (x.callee.builtin) { const b = V.BUILTINS[x.callee.name]; if (b && b[2].includes('mut')) join(target(x.args[0])); }
            else {
              const rec = x.callee.kind === 'Ident' ? x.callee.rec : x.callee.modRec;
              if (!rec || !rec.fn || rec.kind !== 'fn') join('all');
              else { const k = writes(rec.fn); if (k === 'all') join('all'); else if (k === 'args') for (const a of x.args) if (holdsArrays(a.ty || (a.e && a.e.ty))) join(target(a)); }
            }
          }
          for (const key in x) if (!SKIP.has(key)) walk(x[key]);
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
          const fl = (k) => evAs(e.args[k], st, { k: 'float' });
          if (n === 'min' || n === 'max') { const a = fl(0), b = fl(1); return F.pick(n, a, b); }
          if (n === 'float' && isScalar(e.args[0].ty) && e.args[0].ty.k !== 'bool') return fl(0);
          if (n === 'int' && e.args[0].ty.k === 'int') return ev(e.args[0], st);
          if ((n === 'floor' || n === 'round' || n === 'int') && isScalar(e.args[0].ty) && e.args[0].ty.k !== 'bool') {
            const x = fl(0), r = F.toInt(x, n);
            if (!st.spec) { oblige('overflow', null, st, F.fits(x), { line: e.line, col: e.col, text: `this ${n}(...)` }); st.pc.push(F.fits(x)); }
            return r;
          }
          if (['sqrt', 'abs', 'sin', 'cos', 'tan', 'exp', 'log'].includes(n)) return F.fn(n, fl(0));
          if (n === 'atan2' || n === 'pow') { const a = fl(0), b = fl(1), r = F.fresh(n); F.calc.set(r, [n, a, b]); return r; }
          if (n === 'random' && !st.spec) { const r = F.fresh(n); st.pc.push(F.cmp('<=', F.lit(0), r), F.cmp('<', r, F.lit(1))); return r; }
          if (n === 'now' && !st.spec) { const r = F.fresh(n); st.pc.push(F.ok(r)); return r; }
          if (n === 'sort' && isArr(e.args[0].ty)) {
            if (st.spec) no('sort in a contract', e);
            st.heap = epoch({ kind: 'havoc', prev: st.heap, W: [ev(e.args[0], st)], WL: [], guard: 'true' });    // the same elements in some order
            return 'true';
          }
          if (n === 'len' && isArr(e.args[0].ty)) { const r = held(e.args[0], st); return lenRead(heapOf(e.args[0], st), r); }
          if (n === 'len' && isStr(e.args[0].ty)) return strLen(ev(e.args[0], st));
          if (n === 'len' && isMap(e.args[0].ty)) { const r = held(e.args[0], st); return lenRead(heapOf(e.args[0], st), r); }
          if (n === 'has' && isMap(e.args[0].ty)) { const r = held(e.args[0], st), k = ev(e.args[1], st); return hasKey(heapOf(e.args[0], st), r, k); }
          if (n === 'str' && isVal(e.args[0].ty) && !isRef(e.args[0].ty) && !isStruct(e.args[0].ty)) {
            const t = e.args[0].ty, x = ev(e.args[0], st);
            return isStr(t) ? x : t.k === 'int' ? strInt(x) : t.k === 'bool' ? `(ite ${x} ${lit('true')} ${lit('false')})` : strSym('str');      // (0.0 and -0.0 are one number here, but two strings)
          }
          if (['trim', 'lower', 'upper', 'replace', 'char', 'starts_with', 'ends_with'].includes(n) && e.args.every((a) => isStr(a.ty) || (a.ty && a.ty.k === 'int'))) return strFn(n, e.args.map((a) => ev(a, st)), n.endsWith('_with'));
          if (n === 'str') { pass(e.args[0], st); return strSym('str'); }
          if (n === 'dict' && !st.spec) {
            const a = alloc(st);
            st.heap = epoch({ kind: 'fill', prev: st.heap, ref: a, values: new Map([[HAS, 'false']]) }); st.heap.l.push([a, '0']);
            return a;
          }
          if (n === 'remove' && isMap(e.args[0].ty)) {
            if (st.spec) no('remove in a contract', e);
            const r = ev(e.args[0], st), k = ev(e.args[1], st), was = lenRead(st.heap, r), had = hasKey(st.heap, r, k);
            st.heap.w.push([r, k, 'false', HAS]);
            if (had !== 'false') st.heap.l.push([r, `(ite ${had} (- ${was} 1) ${was})`]);
            return 'true';
          }
          if (n === 'keys' && isMap(e.args[0].ty)) {      // a new list; everything in it is a key of the map as it is now
            if (st.spec) no('keys in a contract', e);
            const m = ev(e.args[0], st), size = lenRead(st.heap, m), a = alloc(st);
            st.heap.l.push([a, size]);
            const then = snapHeap(st.heap), bodyAt = (t) => hasKey(then, m, read(then, a, t, ':str'));
            const q = declare(sym('keys'), 'Bool'), w = declare(sym('k'), 'Int');
            quants.push({ q, kind: 'forall', lo: '0', hi: size, w, bw: bodyAt(w), bodyAt, cache: new Map(), inst: false }); st.pc.push(q);
            return a;
          }
          if (n === 'push' && isArr(e.args[0].ty)) {
            if (st.spec) no('push in a contract', e);
            const el = e.args[0].ty.of, r = ev(e.args[0], st), v = evAs(e.args[1], st, el), k = lenRead(st.heap, r);
            writeEl(st.heap, r, k, el, v); st.heap.l.push([r, `(+ ${k} 1)`]);
            return 'true';
          }
          if (n === 'pop' && isArr(e.args[0].ty)) {
            if (st.spec) no('pop in a contract', e);
            const r = ev(e.args[0], st), k = lenRead(st.heap, r);
            tryFail(st, `(<= ${k} 0)`); st.pc.push(`(> ${k} 0)`); if (st.failConds) st.failConds.push(`(> ${k} 0)`);   // popping an empty array fails
            const v = named(readEl(st.heap, r, `(- ${k} 1)`, e.args[0].ty.of), e.args[0].ty.of, 'pop', st);
            st.heap.l.push([r, `(- ${k} 1)`]);
            return v;
          }
          if (n === 'array' && isArr(e.ty)) {
            if (st.spec) no('array(...) in a contract', e);
            const k = ev(e.args[0], st), v = evAs(e.args[1], st, e.ty.of);
            const a = alloc(st), all = { w: [] }; writeEl(all, a, '0', e.ty.of, v);
            const hv = epoch({ kind: 'fill', prev: st.heap, ref: a, values: new Map(all.w.map((x) => [x[3], x[2]])) });
            st.heap = hv; st.heap.l.push([a, `(ite (< ${k} 0) 0 ${k})`]);
            return a;
          }
          return no(`builtin '${n}' isn't verifiable yet`, e);
        }
        const rec = e.callee.kind === 'Ident' ? e.callee.rec : e.callee.modRec;
        if (!rec || !rec.fn || rec.kind !== 'fn') no('only direct calls are verifiable', e);
        const g = rec.fn;
        if (!isVal(g.sig.ret) && g.sig.ret.k !== 'void') notArr(g.sig.ret, e, `'${g.name}' returns a value that`);
        const outs = [];     // inout: what the callee may leave in the caller's variables
        const args = e.args.map((a, i) => {
          const t = g.params[i].type;
          if (!isVal(t)) { if (t.k !== 'str') notArr(t, a, `'${g.name}' takes a value that`); pass(a, st); return null; }
          if (a.kind !== 'Ref') return evAs(a, st, t);
          const to = place(a.e);
          if (!to.root || !st.env.has(to.root)) no('an inout argument that isn\'t a local isn\'t verifiable yet', a);
          if (outs.some((o) => o.root === to.root)) no('two inout arguments from one variable aren\'t verifiable yet', a);
          outs.push({ ...to, i, t }); return null;
        });
        for (const o of outs) args[o.i] = ev(e.args[o.i].e, st);      // (looked up last: the others may have changed it)
        if (st.spec && outs.length) no('inout in a contract', e);
        if (st.spec && writes(g) !== 'none') no(`'${g.name}' changes arrays, so it can't be used in a contract`, e);
        if (st.failConds && (g.sig.effects || []).includes('fails')) st.undetermined = true;
        if ((g.sig.effects || []).includes('fails')) tryFail(st, 'true');
        // substitute parameters in the callee's clauses
        const pre = snapHeap(st.heap);
        const sub = { env: new Map(g.params.map((p, i) => [p.rec, args[i]]).filter((x) => x[1] !== null)), pc: st.pc, init: st.init, spec: true, heap: st.heap, silent: true };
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
          const W = wk === 'all' || g.params.some((p, i) => hidden(args[i], p.type)) ? null : g.params.flatMap((p, i) => leaves(args[i], p.type)).filter((x) => isRef(x[2])).map((x) => x[1]);
          st.heap = epoch({ kind: 'havoc', prev: st.heap, W, guard: 'true' });
        }
        const post = { ...sub, heap: st.heap, old: { env: sub.env, heap: pre } };
        for (const o of outs) {
          const v = unknown(o.t, g.params[o.i].name, st);
          post.env = new Map(post.env).set(g.params[o.i].rec, v); st.env.set(o.root, setAt(st.env.get(o.root), o.path, v));
        }
        if (g.sig.ret.k === 'void') { for (const c of g.ensures || []) st.pc.push(ev(c.expr, post)); return 'true'; }
        let r = unknown(g.sig.ret, `${g.name}.result`, st);
        if (!st.spec && holdsArrays(g.sig.ret) && returnsFresh(g)) { const own = (v, t) => (v === null ? null : isObj(v) ? { s: v.s, f: Object.fromEntries(fieldsOf(t).map((x) => [x.name, own(v.f[x.name], x.type)])) } : isRef(t) ? alloc(st) : v); r = own(r, g.sig.ret); }
        if (g.resultRec) post.env = new Map(post.env).set(g.resultRec, r);
        for (const c of g.ensures || []) st.pc.push(ev(c.expr, post));
        if (!(g.ensures || []).length && !report.notes.some(x => x.includes(`'${g.name}'`)))
          report.notes.push(`calls '${g.name}', which has no ensures, so the prover knows nothing about its result`);
        return r;
      }

      // ---- statements, in continuation-passing style so every path is followed
      const clone = (st) => ({ env: new Map(st.env), pc: st.pc.slice(), init: st.init, heap: snapHeap(st.heap), allocs: (st.allocs || []).slice(), old: st.old, tryFail: st.tryFail, tryBase: st.tryBase, round: st.round });
      // a named value gets symbols of its own, so products of it stay products of one thing
      const named = (v, t, name, st) => {
        if (v === null) return null;
        if (isObj(v)) return { s: v.s, f: Object.fromEntries(fieldsOf(t).map((x) => [x.name, named(v.f[x.name], x.type, name + '.' + x.name, st)])) };
        if (isRef(t) || /^\|[^|]+\|$/.test(v) || /^(\(- )?\d+\)?$/.test(v) || v === 'true' || v === 'false') return v;
        // (a float's symbol would lose what's known about how it was made)
        if (t.k === 'float') return v;
        const n = declare(sym(name), t.k === 'bool' ? 'Bool' : 'Int'); st.pc.push(`(= ${n} ${v})`); return n;
      };

      function block(stmts, i, st, k) {
        if (++paths > MAX_PATHS) no('too many paths to explore', f);
        if (i >= stmts.length) return k.next(st);
        const s = stmts[i];
        const rest = (st2) => block(stmts, i + 1, st2, k);
        switch (s.kind) {
          case 'Fn': case 'Struct': case 'Extern': case 'Import': return rest(st);
          case 'Let': {
            if (!isVal(s.rec.type)) { pass(s.value, st); return rest(st); }
            st.env.set(s.rec, named(evAs(s.value, st, s.rec.type), s.rec.type, s.name, st)); return rest(st);
          }
          case 'Assign': {
            // the target and index first, then the value, then the bounds check and the store
            const to = place(s.target), at = to.base.kind === 'Index' ? to.base : null;
            if (!at && !to.root) no('this assignment isn\'t verifiable yet', s);
            if (at && !isRef(at.obj.ty)) notArr(at.obj.ty, at.obj, 'this write');
            if (!at && !st.env.has(to.root)) {
              if (isVal(to.root.type) || to.root.global) no(`'${to.root.name}' is a global; only locals are verifiable yet`, s);
              if (to.path.length) no('this assignment isn\'t verifiable yet', s);
              pass(s.value, st); return rest(st);
            }
            const whole = at ? at.obj.ty.of : to.root.type, t = typeAt(whole, to.path);
            const r = at ? ev(at.obj, st) : null, i = at ? ev(at.idx, st) : null;
            if (!isVal(t)) { pass(s.value, st); if (at) { const ok = there(st.heap, at.obj.ty, r, i); tryFail(st, `(not ${ok})`); st.pc.push(ok); } return rest(st); }
            const heapWas = st.heap, writesWas = st.heap.w.length + st.heap.l.length, envWas = new Map(st.env);
            const v = evAs(s.value, st, t);
            if (s.op !== '=' && (st.heap !== heapWas || st.heap.w.length + st.heap.l.length !== writesWas || [...envWas].some(([k, x]) => !same(x, st.env.get(k))))) no('a value that changes things while it is being added isn\'t verifiable yet', s);
            const adds = at && isMap(at.obj.ty) && s.op === '=' && !to.path.length;      // storing under a new key can't fail; writing out of bounds does
            if (at && !adds) { const ok = there(st.heap, at.obj.ty, r, i); tryFail(st, `(not ${ok})`); st.pc.push(ok); if (isArr(at.obj.ty)) indexTerms.add(i); }
            const old = adds ? null : at ? elRead(st.heap, at.obj.ty, r, i) : st.env.get(to.root), cur = adds ? null : getAt(old, to.path);
            const sign = s.op[0], what = { '+': 'this addition', '-': 'this subtraction', '*': 'this multiplication' }[sign];
            if (s.op === '+=' && isStr(t)) { const next = setAt(old, to.path, strJoin(cur, v)); if (at) elWrite(st.heap, at.obj.ty, r, i, next); else st.env.set(to.root, next); return rest(st); }
            if (s.op !== '=' && !(isScalar(t) && t.k !== 'bool' && (what || (t.k === 'float' && sign === '/')))) no(`'${s.op}' isn't verifiable yet`, s);
            const nv = s.op === '=' ? v : t.k === 'float' ? F.bin(sign, cur, v) : checked(`(${sign} ${cur} ${v})`, s, st, what);
            const next = setAt(old, to.path, nv);
            if (at) elWrite(st.heap, at.obj.ty, r, i, next); else st.env.set(to.root, next);
            return rest(st);
          }
          case 'Return': {
            const v = s.value ? evAs(s.value, st, f.sig && f.sig.ret) : null;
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
          // the then-branch knows the condition succeeded (and was true); the else-branch knows it didn't,
          // when every way it can fail is known
          const a = clone(st); a.failConds = []; a.undetermined = false;
          const c = ev(e.cond, a);
          const worked = a.undetermined ? null : `(and ${a.failConds.join(' ')} ${e.bind ? 'true' : c})`;
          if (e.bind) { if (!isVal(e.rec.type)) no(`'if let' on ${V.showType(e.rec.type)} isn't verifiable yet`, e); a.env.set(e.rec, c); } else a.pc.push(c);
          block(e.then.stmts, 0, a, cont(rest));
          const b = clone(st); if (worked) b.pc.push(`(not ${worked})`);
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
          for (const a of e.args) pass(a, st);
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
          if ((n.kind === 'Assign' && rootOf(n.target)) || (n.kind === 'Ref' && rootOf(n))) out.add(rootOf(n.kind === 'Ref' ? n : n.target));
          if (n.kind === 'Fn' || n.kind === 'Lambda') return;
          for (const key in n) if (!SKIP.has(key)) walk(n[key]);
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
        for (const r of recs) if (h.env.has(r)) h.env.set(r, unknown(r.type, r.name, h));
        return h;
      }
      // the arrays a loop body may change, as references before the loop (or 'all')
      function loopWrites(body, reassigned, st) {
        let all = false, allLen = false; const W = new Set(), WL = new Set();
        // element writes change contents; push, pop and callees may change lengths too
        const target = (n, len) => {
          const x = n && n.kind === 'Ref' ? n.e : n, rec = rootOf(n);
          if (!rec || !st.env.has(rec) || reassigned.has(rec)) { all = true; if (len) allLen = true; return; }
          const t = typeAt(rec.type, place(x).path), v = getAt(st.env.get(rec), place(x).path);
          if (hidden(v, t)) { all = true; if (len) allLen = true; }
          for (const [, ref, lt] of leaves(v, t)) if (isRef(lt)) { W.add(ref); if (len) WL.add(ref); }
        };
        let any = false;
        (function walk(x) {
          if (!x || typeof x !== 'object') return;
          if (Array.isArray(x)) { x.forEach(walk); return; }
          if (x.kind === 'Fn' || x.kind === 'Lambda') return;
          if (x.kind === 'Assign' && place(x.target).base.kind === 'Index') { any = true; const o = place(x.target).base.obj; target(o, !isArr(o.ty)); }     // a map grows when it's written to
          if (x.kind === 'Array' || (x.kind === 'Call' && x.callee.builtin && NEW.includes(x.callee.name))) any = true;
          if (x.kind === 'Call') {
            if (x.callee.builtin) { const b = V.BUILTINS[x.callee.name]; if (b && b[2].includes('mut')) { any = true; target(x.args[0], x.callee.name !== 'sort'); } }
            else {
              const rec = x.callee.kind === 'Ident' ? x.callee.rec : x.callee.modRec;
              const k = rec && rec.fn && rec.kind === 'fn' ? writes(rec.fn) : 'all';
              if (k === 'all') { any = true; all = true; allLen = true; } else if (k === 'args') for (const a of x.args) if (holdsArrays(a.ty || (a.e && a.e.ty))) { any = true; target(a, true); }
            }
          }
          for (const key in x) if (!SKIP.has(key)) walk(x[key]);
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
          if (rootOf(s.iter) && assigned(s.body.stmts).has(rootOf(s.iter))) no('loop over a variable the body doesn\'t reassign', s);
          arr = ev(s.iter, st); lo = '0'; hi = lenRead(st.heap, arr);
          const lw = loopWrites(s.body.stmts, assigned(s.body.stmts), st);     // under any name
          if (lw !== 'none' && (lw.WL === null || lw.WL.some((w) => eq(arr, w) !== 'false'))) no('this loop may change the length of the array it walks through', s);
        }
        // no iterations at all
        const skip = clone(st); skip.pc.push(`(>= ${lo} ${hi})`);
        // invariants hold for i = lo when the loop runs, and for every later i up to hi
        const run = clone(st); run.pc.push(`(< ${lo} ${hi})`);
        const at = (base, iv) => { const x = clone(base); x.env.set(s.rec, iv); return x; };
        for (const c of invs) oblige('invariant-entry', c, run, spec(c.expr, at(run, lo), c));
        const h = havoc(run, assigned(s.body.stmts), s.body.stmts);
        const i = declare(sym(arr ? 'k' : s.name), 'Int');
        if (arr) h.env.set(s.rec, readEl(h.heap, arr, i, s.iter.ty.of)); else h.env.set(s.rec, i);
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
        if (!isVal(p.rec.type)) continue;     // anything that needs it is refused where it's used
        const v = unknown(p.rec.type, p.name, st0, true);
        st0.env.set(p.rec, v); init.set(p.rec, v);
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
          block(stmts.slice(0, -1), 0, st0, { next: (st) => ensures(st, evAs(last.expr, st, f.sig.ret)), brk: loopK.brk, cont: loopK.cont });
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
            else block(ss.slice(0, -1), 0, x, { next: (y) => ensures(y, evAs(l.expr, y, f.sig.ret)), brk: loopK.brk, cont: loopK.cont });
          } else block(ss, 0, x, { next: () => {}, brk: loopK.brk, cont: loopK.cont });
        };
        branch(e.then, c);
        if (e.else) branch(e.else, `(not ${c})`);
      }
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
    const callsContracted = (body) => { let h = false; (function w(x) { if (h || !x || typeof x !== 'object') return; if (Array.isArray(x)) { x.forEach(w); return; } if (x.kind === 'Call' && calleeOf(x) && (calleeOf(x).requires || []).length) h = true; for (const k in x) if (!['rec', 'scope', 'ty', 'sig'].includes(k)) w(x[k]); })(body); return h; };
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
      if (x.kind === 'Call' && calleeOf(x)) { const g = calleeOf(x); if (!callers.has(g)) callers.set(g, []); callers.get(g).push(owner); }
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
