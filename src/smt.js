// Sprout's built-in solver: decides the SMT-LIB queries that `sprout verify` produces, in plain
// JavaScript, so proofs run anywhere a browser or Node runs, with nothing to install.
//
// Fragment: quantifier-free integer arithmetic (+ - * div mod abs, ite) under and/or/not/=>,
// with Bool and Int constants. The pieces:
//   - Boolean structure: Tseitin clauses searched by DPLL; arithmetic facts it can't hold
//     together come back as learned clauses (a minimal set of conflicting bounds).
//   - Linear integer arithmetic: exact rational simplex (Dutertre & de Moura, Bland's rule)
//     with branch-and-bound and gcd tightening.
//   - Products: every product x*y is a fresh variable m; sign lemmas up front, then
//     incremental linearization: when a model has m != x*y, tangent-plane lemmas at that
//     point cut it off. This is the same approach as Z3's nonlinear solver.
//   - A "counterexample" is only reported after the model passes an exact evaluation of the
//     original query, so it is always real. When budgets run out the answer is "unknown".
(function (V) {
  'use strict';

  // ---------- exact rationals: [numerator, denominator], denominator > 0 ----------
  const babs = (x) => (x < 0n ? -x : x);
  const gcd = (a, b) => { a = babs(a); b = babs(b); while (b) [a, b] = [b, a % b]; return a; };
  const R = (n, d = 1n) => { if (d < 0n) { n = -n; d = -d; } if (d === 1n) return [n, 1n]; const g = gcd(n, d) || 1n; return [n / g, d / g]; };
  const radd = (a, b) => (a[1] === 1n && b[1] === 1n ? [a[0] + b[0], 1n] : R(a[0] * b[1] + b[0] * a[1], a[1] * b[1]));
  const rmul = (a, b) => R(a[0] * b[0], a[1] * b[1]);
  const rdiv = (a, b) => R(a[0] * b[1], a[1] * b[0]);
  const rneg = (a) => [-a[0], a[1]];
  const rcmp = (a, b) => { const x = a[0] * b[1] - b[0] * a[1]; return x < 0n ? -1 : x > 0n ? 1 : 0; };
  const ZERO = [0n, 1n];
  const floorDiv = (n, d) => { let q = n / d; if (n % d !== 0n && (n < 0n) !== (d < 0n)) q -= 1n; return q; };
  const ceilDiv = (n, d) => -floorDiv(-n, d);

  class Unknown extends Error {}

  // ---------- SMT-LIB reader ----------
  function parse(text) {
    const toks = [];
    for (let i = 0; i < text.length;) {
      const c = text[i];
      if (c === ';') { while (i < text.length && text[i] !== '\n') i++; continue; }
      if (c === ' ' || c === '\n' || c === '\t' || c === '\r') { i++; continue; }
      if (c === '(' || c === ')') { toks.push(c); i++; continue; }
      if (c === '|') { const j = text.indexOf('|', i + 1); toks.push({ sym: text.slice(i + 1, j) }); i = j + 1; continue; }
      let j = i; while (j < text.length && !' \n\t\r()'.includes(text[j])) j++;
      const w = text.slice(i, j); i = j;
      toks.push(/^\d+$/.test(w) ? { num: BigInt(w) } : { sym: w });
    }
    let p = 0;
    const read = () => { const t = toks[p++]; if (t !== '(') return t; const l = []; while (toks[p] !== ')') l.push(read()); p++; return l; };
    const out = []; while (p < toks.length) out.push(read());
    return out;
  }

  // ---------- the solver for one query ----------
  function solve(text, opts = {}) {
    const deadline = Date.now() + (opts.timeoutMs || 10000);
    let stats = () => '';
    const tick = () => { if (Date.now() > deadline) { if (globalThis.SMT_DEBUG) console.log('timeout', stats()); throw new Unknown('timeout'); } };
    const cmds = parse(text);
    const sorts = new Map(); const asserts = [];
    for (const c of cmds) {
      if (!Array.isArray(c)) continue;
      const head = c[0].sym;
      if (head === 'declare-const') sorts.set(c[1].sym, c[2].sym);
      else if (head === 'declare-fun') sorts.set(c[1].sym, c[3].sym);
      else if (head === 'assert') asserts.push(c[1]);
    }

    // --- integer variables: declared ones, fresh ones (ite, div) and products ---
    const ivName = []; const ivIndex = new Map();
    const intVar = (name) => { if (!ivIndex.has(name)) { ivIndex.set(name, ivName.length); ivName.push(name); } return ivIndex.get(name); };
    for (const [n, s] of sorts) if (s === 'Int') intVar(n);
    let fresh = 0;
    const products = []; const prodIndex = new Map(); // m = a * b over variable ids
    const product = (a, b) => {
      if (a > b) [a, b] = [b, a];
      const key = a + '*' + b;
      if (!prodIndex.has(key)) { const m = intVar('$p' + products.length); prodIndex.set(key, m); products.push({ m, a, b }); }
      return prodIndex.get(key);
    };
    // polynomials: Map(monomial key "i.j.k" sorted, '' for the constant) -> BigInt
    const pconst = (c) => new Map(c ? [['', c]] : []);
    const pvar = (v) => new Map([[String(v), 1n]]);
    const padd = (x, y, s = 1n) => { const r = new Map(x); for (const [k, c] of y) { const v = (r.get(k) || 0n) + s * c; if (v) r.set(k, v); else r.delete(k); } return r; };
    const pscale = (x, s) => { const r = new Map(); if (s) for (const [k, c] of x) r.set(k, c * s); return r; };
    const pmul = (x, y) => {
      let r = new Map();
      for (const [k1, c1] of x) for (const [k2, c2] of y) {
        const k = [...(k1 ? k1.split('.') : []), ...(k2 ? k2.split('.') : [])].map(Number).sort((a, b) => a - b).join('.');
        r = padd(r, new Map([[k, c1 * c2]]));
      }
      return r;
    };
    const pconstOf = (x) => { if (x.size === 0) return 0n; if (x.size === 1 && x.has('')) return x.get(''); return null; };
    // replace each monomial of degree >= 2 by a product variable: linear form {vars: Map(var -> coef), c}
    const linearize = (poly) => {
      const vars = new Map(); let c = 0n;
      for (const [k, coef] of poly) {
        if (k === '') { c += coef; continue; }
        const ids = k.split('.').map(Number);
        let v = ids[0]; for (let i = 1; i < ids.length; i++) v = product(v, ids[i]);
        vars.set(v, (vars.get(v) || 0n) + coef);
        if (vars.get(v) === 0n) vars.delete(v);
      }
      return { vars, c };
    };

    // --- boolean variables and theory atoms ---
    let nb = 0; const atomOf = [null]; const boolName = [null]; const boolIndex = new Map();
    const newBool = () => { nb++; atomOf.push(null); boolName.push(null); return nb; };
    const boolVar = (name) => { if (!boolIndex.has(name)) { const v = newBool(); boolName[v] = name; boolIndex.set(name, v); } return boolIndex.get(name); };
    for (const [n, s] of sorts) if (s === 'Bool') boolVar(n);
    const clauses = [];
    const TRUE = newBool(); clauses.push([TRUE]);
    // forms: canonical linear combinations (primitive, first coefficient positive)
    const forms = []; const formIndex = new Map(); const atomIndex = new Map();
    // atom for  sum(vars) + c <= 0
    const leAtom = (lin) => {
      if (lin.vars.size === 0) return lin.c <= 0n ? TRUE : -TRUE;
      const ent = [...lin.vars].sort((a, b) => a[0] - b[0]);
      let g = 0n; for (const [, c] of ent) g = gcd(g, c);
      let sign = ent[0][1] < 0n ? -1n : 1n;
      const coefs = ent.map(([v, c]) => [v, (c / g) * sign]);
      const key = coefs.map(([v, c]) => v + ':' + c).join(',');
      if (!formIndex.has(key)) { formIndex.set(key, forms.length); forms.push(new Map(coefs)); }
      const f = formIndex.get(key);
      // sign*g*form + c <= 0
      let kind, k;
      if (sign > 0n) { kind = 'le'; k = floorDiv(-lin.c, g); } else { kind = 'ge'; k = ceilDiv(lin.c, g); }
      const akey = f + kind + k;
      if (!atomIndex.has(akey)) { const v = newBool(); atomOf[v] = { f, kind, k }; atomIndex.set(akey, v); }
      return atomIndex.get(akey);
    };

    // --- Tseitin encoding ---
    const mkAnd = (ls) => {
      ls = ls.filter((l) => l !== TRUE);
      if (ls.includes(-TRUE)) return -TRUE;
      if (ls.length === 0) return TRUE; if (ls.length === 1) return ls[0];
      const v = newBool(); for (const l of ls) clauses.push([-v, l]); clauses.push([v, ...ls.map((l) => -l)]); return v;
    };
    const mkOr = (ls) => -mkAnd(ls.map((l) => -l));
    const mkIte = (c, a, b) => mkAnd([mkOr([-c, a]), mkOr([c, b])]);
    const mkIff = (a, b) => mkOr([mkAnd([a, b]), mkAnd([-a, -b])]);
    const side = []; // literals that must hold (definitions of fresh ite/div variables)
    const divFresh = new Map(); // div/mod term -> {q, r}

    const isBoolTerm = (t) => {
      if (!Array.isArray(t)) return t.sym === 'true' || t.sym === 'false' || sorts.get(t.sym) === 'Bool';
      const h = t[0].sym;
      if (['and', 'or', 'not', '=>', 'distinct', '<', '<=', '>', '>=', '=', 'xor'].includes(h)) return true;
      if (h === 'ite') return isBoolTerm(t[2]);
      return false;
    };
    const shared = new Map(); // printed term -> polynomial, for ite/div/mod/abs
    const show = (t) => (Array.isArray(t) ? '(' + t.map(show).join(' ') + ')' : t.num !== undefined ? String(t.num) : t.sym);
    const intTerm = (t) => {
      if (Array.isArray(t) && ['ite', 'div', 'mod', 'abs'].includes(t[0].sym)) {
        const key = show(t);
        if (!shared.has(key)) shared.set(key, intTerm1(t));
        if (t[0].sym === 'div' || t[0].sym === 'mod') divFresh.set(t, divFresh.get(show(t[1]) + '/' + show(t[2])));
        return shared.get(key);
      }
      return intTerm1(t);
    };
    const intTerm1 = (t) => {
      if (!Array.isArray(t)) {
        if (t.num !== undefined) return pconst(t.num);
        if (!sorts.has(t.sym)) throw new Unknown('unknown symbol ' + t.sym);
        return pvar(intVar(t.sym));
      }
      const h = t[0].sym; const args = t.slice(1);
      switch (h) {
        case '+': return args.reduce((a, x) => padd(a, intTerm(x)), new Map());
        case '-': return args.length === 1 ? pscale(intTerm(args[0]), -1n) : args.slice(1).reduce((a, x) => padd(a, intTerm(x), -1n), intTerm(args[0]));
        case '*': return args.reduce((a, x) => pmul(a, intTerm(x)), pconst(1n));
        case 'abs': { const v = intVar('$a' + fresh++); const x = intTerm(args[0]); const pv = pvar(v);
          side.push(mkIte(cmp(x, pconst(0n), '>='), eqLit(pv, x), eqLit(pv, pscale(x, -1n)))); return pv; }
        case 'ite': {
          const v = intVar('$i' + fresh++); const pv = pvar(v);
          side.push(mkIte(boolTerm(args[0]), eqLit(pv, intTerm(args[1])), eqLit(pv, intTerm(args[2]))));
          return pv;
        }
        case 'div': case 'mod': {
          const dkey = show(args[0]) + '/' + show(args[1]);
          let d = divFresh.get(dkey);
          if (!d) {
            const a = intTerm(args[0]), b = intTerm(args[1]);
            d = { q: intVar('$q' + fresh), r: intVar('$r' + fresh) }; fresh++;
            divFresh.set(dkey, d);
            const q = pvar(d.q), r = pvar(d.r);
            const bc = pconstOf(b);
            const def = mkAnd([eqLit(a, padd(pmul(b, q), r)), cmp(r, pconst(0n), '>='),
              bc !== null ? cmp(r, pconst(babs(bc) - 1n), '<=')
                : mkAnd([mkOr([cmp(b, pconst(0n), '<='), cmp(r, padd(b, pconst(-1n)), '<=')]),
                         mkOr([cmp(b, pconst(0n), '>='), cmp(r, padd(pscale(b, -1n), pconst(-1n)), '<=')])])]);
            if (bc === 0n) { /* division by zero: unconstrained, as in SMT-LIB */ }
            else if (bc !== null) side.push(def);
            else side.push(mkOr([eqLit(b, pconst(0n)), def]));
          }
          return pvar(h === 'div' ? d.q : d.r);
        }
      }
      throw new Unknown('unsupported operator ' + h);
    };
    const cmp = (x, y, op) => {
      const d = padd(x, y, -1n); // x - y
      if (op === '<=') return leAtom(linearize(d));
      if (op === '<') return leAtom(linearize(padd(d, pconst(1n))));
      if (op === '>=') return leAtom(linearize(pscale(d, -1n)));
      if (op === '>') return leAtom(linearize(padd(pscale(d, -1n), pconst(1n))));
    };
    const eqLit = (x, y) => mkAnd([cmp(x, y, '<='), cmp(x, y, '>=')]);
    const boolTerm = (t) => {
      if (!Array.isArray(t)) {
        if (t.sym === 'true') return TRUE; if (t.sym === 'false') return -TRUE;
        if (sorts.get(t.sym) === 'Bool') return boolVar(t.sym);
        throw new Unknown('not a boolean: ' + t.sym);
      }
      const h = t[0].sym; const args = t.slice(1);
      switch (h) {
        case 'and': return mkAnd(args.map(boolTerm));
        case 'or': return mkOr(args.map(boolTerm));
        case 'not': return -boolTerm(args[0]);
        case '=>': return mkOr([...args.slice(0, -1).map((a) => -boolTerm(a)), boolTerm(args[args.length - 1])]);
        case 'xor': return -mkIff(boolTerm(args[0]), boolTerm(args[1]));
        case 'ite': return mkIte(boolTerm(args[0]), boolTerm(args[1]), boolTerm(args[2]));
        case '=': case 'distinct': {
          const ls = [];
          const isB = isBoolTerm(args[0]); const xs = args.map(isB ? boolTerm : intTerm);
          const same = (x, y) => (isB ? mkIff(x, y) : eqLit(x, y));
          if (h === '=') { for (let i = 1; i < xs.length; i++) ls.push(same(xs[i - 1], xs[i])); return mkAnd(ls); }
          for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) ls.push(-same(xs[i], xs[j]));
          return mkAnd(ls);
        }
        case '<': case '<=': case '>': case '>=': {
          const xs = args.map(intTerm); const ls = [];
          for (let i = 1; i < xs.length; i++) ls.push(cmp(xs[i - 1], xs[i], h));
          return mkAnd(ls);
        }
      }
      throw new Unknown('unsupported operator ' + h);
    };
    for (const a of asserts) {
      if (Array.isArray(a) && a[0].sym === 'and') { for (const x of a.slice(1)) clauses.push([boolTerm(x)]); }
      else clauses.push([boolTerm(a)]);
    }
    for (const l of side) clauses.push([l]);

    // --- product lemmas ---
    const lin = (terms, c = 0n) => { const vars = new Map(); for (const [v, k] of terms) if (k) vars.set(v, (vars.get(v) || 0n) + k); for (const [v, k] of [...vars]) if (!k) vars.delete(v); return { vars, c }; };
    // x >= a  as  -x + a <= 0 ;  x <= a  as  x - a <= 0
    const geA = (x, a) => leAtom(lin([[x, -1n]], a));
    const leA = (x, a) => leAtom(lin([[x, 1n]], -a));
    // tangent planes of m = x*y at (a, b): (x-a)(y-b) >= 0 on matching sides, <= 0 otherwise
    const tangent = ({ m, a: x, b: y }, a, b) => {
      // plane: b*x + a*y - a*b
      const mGe = leAtom(lin([[m, -1n], [x, b], [y, a]], -a * b)); // m >= b x + a y - ab
      const mLe = leAtom(lin([[m, 1n], [x, -b], [y, -a]], a * b)); // m <= ...
      const out = [];
      if (x === y) {
        // x*x lies above every tangent, above the chord through the integers a and a+1, and
        // at x = a it is exactly a*a
        out.push([mGe], [leAtom(lin([[m, -1n], [x, 2n * a + 1n]], -a * (a + 1n)))], [-geA(x, a), -leA(x, a), mLe]);
        return out;
      }
      out.push([-geA(x, a), -geA(y, b), mGe], [-leA(x, a), -leA(y, b), mGe], [-geA(x, a), -leA(y, b), mLe], [-leA(x, a), -geA(y, b), mLe]);
      return out;
    };
    // up front: tangents at the small points around zero (signs, and |x| >= 1 -> |x*y| >= |y|)
    const startLemmas = (p) => {
      for (const a of [-1n, 0n, 1n]) for (const b of (p.a === p.b ? [a] : [-1n, 0n, 1n])) for (const c of tangent(p, a, b)) clauses.push(c);
      if (p.a === p.b) clauses.push([geA(p.m, 0n)]);
    };
    products.forEach(startLemmas);
    // order lemmas between products: squares of nearby values, and products sharing a factor
    const orderLemmas = (p, q) => {
      if (p.a === p.b && q.a === q.b) {
        const x = p.a, y = q.a;
        for (const [u, U, w, W] of [[x, p.m, y, q.m], [y, q.m, x, p.m]]) for (const k of [-1n, 0n, 1n]) {
          // w >= u + k >= 0  ->  W >= U + 2k u + k^2        0 <= w <= u + k  ->  W <= U + 2k u + k^2
          const ge = leAtom(lin([[w, -1n], [u, 1n]], k)), le = leAtom(lin([[w, 1n], [u, -1n]], -k));
          const uk0 = leAtom(lin([[u, -1n]], -k)), ukn = leAtom(lin([[u, 1n]], k));
          const W_ge = leAtom(lin([[W, -1n], [U, 1n], [u, 2n * k]], k * k)), W_le = leAtom(lin([[W, 1n], [U, -1n], [u, -2n * k]], -k * k));
          clauses.push([-ge, -uk0, W_ge], [-le, -geA(w, 0n), W_le]);
          // w <= u + k <= 0  ->  W >= (u+k)^2        u + k <= w <= 0  ->  W <= (u+k)^2
          clauses.push([-le, -ukn, W_ge], [-ge, -leA(w, 0n), W_le]);
        }
        return;
      }
      for (const [x1, y1] of [[p.a, p.b], [p.b, p.a]]) for (const [x2, y2] of [[q.a, q.b], [q.b, q.a]]) {
        if (x1 !== x2 || y1 === y2) continue; // m1 = z*y1, m2 = z*y2 with z = x1
        const z = x1; const y1le = leAtom(lin([[y1, 1n], [y2, -1n]])), y2le = leAtom(lin([[y2, 1n], [y1, -1n]]));
        const m1le = leAtom(lin([[p.m, 1n], [q.m, -1n]])), m2le = leAtom(lin([[q.m, 1n], [p.m, -1n]]));
        clauses.push([-geA(z, 0n), -y1le, m1le], [-geA(z, 0n), -y2le, m2le], [-leA(z, 0n), -y1le, m2le], [-leA(z, 0n), -y2le, m1le]);
      }
    };
    for (let i = 0; i < products.length; i++) for (let j = i + 1; j < products.length; j++) orderLemmas(products[i], products[j]);
    let productsSeen = products.length;
    const addProductLemmas = () => { // products created while making lemmas also get theirs
      while (productsSeen < products.length) { const p = products[productsSeen++]; for (let i = 0; i < productsSeen - 1; i++) orderLemmas(products[i], p); startLemmas(p); }
    };

    // ---------- linear integer arithmetic ----------
    // bounds: Map(form -> {lo, hi}) of BigInt|null
    function lpSolve(bounds, extra) {
      // variables: every integer variable used by an active form
      const fl = [...bounds.keys()];
      const used = new Set(); for (const f of fl) for (const v of forms[f].keys()) used.add(v);
      if (extra) for (const v of extra.keys()) used.add(v);
      const cols = [...used].sort((a, b) => a - b); const col = new Map(cols.map((v, i) => [v, i]));
      const n = cols.length;
      const lo = new Array(n).fill(null), hi = new Array(n).fill(null);
      const loS = new Array(n).fill(0), hiS = new Array(n).fill(0); // literal behind each bound (0: a branch)
      const tighten = (i, l, h, ls = 0, hs = 0) => {
        if (l !== null && (lo[i] === null || rcmp(l, lo[i]) > 0)) { lo[i] = l; loS[i] = ls; }
        if (h !== null && (hi[i] === null || rcmp(h, hi[i]) < 0)) { hi[i] = h; hiS[i] = hs; }
      };
      const rows = new Map(); // basic -> Map(nonbasic -> rat)
      let nv = n;
      for (const f of fl) {
        const form = forms[f]; const { lo: l, hi: h, loSrc, hiSrc } = bounds.get(f);
        const L = l === null ? null : [l, 1n], H = h === null ? null : [h, 1n];
        if (form.size === 1) { const [[v, c]] = [...form]; if (c === 1n) { tighten(col.get(v), L, H, loSrc, hiSrc); continue; } }
        const s = nv++; lo.push(null); hi.push(null); loS.push(0); hiS.push(0); tighten(s, L, H, loSrc, hiSrc);
        rows.set(s, new Map([...form].map(([v, c]) => [col.get(v), [c, 1n]])));
      }
      if (extra) for (const [v, { lo: l, hi: h }] of extra) tighten(col.get(v), l === null ? null : [l, 1n], h === null ? null : [h, 1n]);
      const fail = (ls) => { lastConflict = ls.includes(0) ? null : [...new Set(ls)]; return null; };
      for (let i = 0; i < nv; i++) if (lo[i] && hi[i] && rcmp(lo[i], hi[i]) > 0) return fail([loS[i], hiS[i]]);
      const beta = new Array(nv).fill(ZERO);
      for (let i = 0; i < n; i++) { if (lo[i] && rcmp(lo[i], ZERO) > 0) beta[i] = lo[i]; else if (hi[i] && rcmp(hi[i], ZERO) < 0) beta[i] = hi[i]; }
      for (const [s, row] of rows) { let v = ZERO; for (const [j, c] of row) v = radd(v, rmul(c, beta[j])); beta[s] = v; }
      const colRows = new Map(); // nonbasic -> Set(basic) containing it
      for (const [s, row] of rows) for (const j of row.keys()) { if (!colRows.has(j)) colRows.set(j, new Set()); colRows.get(j).add(s); }
      const pivot = (b, j) => {
        const row = rows.get(b); const a = row.get(j);
        const nrow = new Map(); nrow.set(b, rdiv([1n, 1n], a));
        for (const [k, c] of row) if (k !== j) nrow.set(k, rneg(rdiv(c, a)));
        rows.delete(b);
        for (const k of row.keys()) colRows.get(k).delete(b);
        for (const s of [...(colRows.get(j) || [])]) {
          const r = rows.get(s); const cj = r.get(j); r.delete(j); colRows.get(j).delete(s);
          for (const [k, c] of nrow) {
            const v = radd(r.get(k) || ZERO, rmul(cj, c));
            if (v[0] === 0n) { if (r.has(k)) { r.delete(k); colRows.get(k).delete(s); } }
            else { if (!r.has(k)) { if (!colRows.has(k)) colRows.set(k, new Set()); colRows.get(k).add(s); } r.set(k, v); }
          }
        }
        rows.set(j, nrow);
        for (const k of nrow.keys()) { if (!colRows.has(k)) colRows.set(k, new Set()); colRows.get(k).add(j); }
        colRows.set(j, colRows.get(j) || new Set());
      };
      const update = (b, j, v) => { // move basic b to value v by changing nonbasic j
        const theta = rdiv(radd(v, rneg(beta[b])), rows.get(b).get(j));
        beta[j] = radd(beta[j], theta);
        for (const s of colRows.get(j) || []) beta[s] = radd(beta[s], rmul(rows.get(s).get(j), theta));
      };
      for (let it = 0; ; it++) {
        if ((it & 63) === 63) tick();
        let b = -1;
        for (const s of [...rows.keys()].sort((x, y) => x - y)) if ((lo[s] && rcmp(beta[s], lo[s]) < 0) || (hi[s] && rcmp(beta[s], hi[s]) > 0)) { b = s; break; }
        if (b < 0) break;
        const row = rows.get(b); const up = lo[b] && rcmp(beta[b], lo[b]) < 0;
        let pick = -1;
        for (const j of [...row.keys()].sort((x, y) => x - y)) {
          const c = row.get(j)[0];
          const canUp = !hi[j] || rcmp(beta[j], hi[j]) < 0, canDown = !lo[j] || rcmp(beta[j], lo[j]) > 0;
          if (up ? (c > 0n ? canUp : canDown) : (c > 0n ? canDown : canUp)) { pick = j; break; }
        }
        if (pick < 0) {
          // Farkas explanation: b's violated bound and the bounds blocking every variable in its row
          const ex = [up ? loS[b] : hiS[b]];
          for (const [j, c] of row) ex.push((up ? c[0] > 0n : c[0] < 0n) ? hiS[j] : loS[j]);
          return fail(ex);
        }
        update(b, pick, up ? lo[b] : hi[b]);
        pivot(b, pick);
      }
      const model = new Map(); for (let i = 0; i < n; i++) model.set(cols[i], beta[i]);
      return model;
    }
    let bbNodes = 0; let lastConflict = null;
    function intSolve(bounds, extra = new Map(), depth = 0) {
      const m = lpSolve(bounds, extra);
      if (!m) return null;
      // branch first on the fractional variable with the smallest known range (a remainder that
      // is 0 or 1 settles far more than a coordinate that could be anything)
      const range = (v) => {
        let lo = null, hi = null;
        const take = (l, h) => { if (l !== null && (lo === null || l > lo)) lo = l; if (h !== null && (hi === null || h < hi)) hi = h; };
        for (const [f, b] of bounds) { const form = forms[f]; if (form.size === 1 && form.get(v) === 1n) take(b.lo, b.hi); }
        const x = extra.get(v); if (x) take(x.lo, x.hi);
        return lo === null || hi === null ? 1n << 70n : hi - lo;
      };
      const frac = [...m].filter(([, val]) => val[1] !== 1n).sort((a, b) => { const d = range(a[0]) - range(b[0]); return d < 0n ? -1 : d > 0n ? 1 : 0; });
      for (const [v, val] of frac) {
        if (++bbNodes > 4000 || depth > 300) {
          if (globalThis.SMT_DEBUG) console.log('bb', [...bounds].map(([f, b]) => [...forms[f]].map(([v, c]) => c + '*' + ivName[v]).join(' + ') + ' in ' + b.lo + '..' + b.hi).join('\n'), '\nextra', [...extra].map(([v, b]) => ivName[v] + ' ' + b.lo + '..' + b.hi).join(', '));
          throw new Unknown('branch and bound budget');
        }
        const fl = floorDiv(val[0], val[1]);
        const cur = extra.get(v) || { lo: null, hi: null };
        const clampLo = (x) => (cur.lo === null || x > cur.lo ? x : cur.lo), clampHi = (x) => (cur.hi === null || x < cur.hi ? x : cur.hi);
        // three ways that cover every integer: v = the nearest one (finds a solution fast when
        // there are many), v below it, v above it
        const near = 2n * (val[0] - fl * val[1]) >= val[1] ? fl + 1n : fl;
        const tries = [[near, near], [null, near - 1n], [near + 1n, null]];
        for (const [l, h] of tries) {
          const b = { lo: l === null ? cur.lo : clampLo(l), hi: h === null ? cur.hi : clampHi(h) };
          if (b.lo !== null && b.hi !== null && b.lo > b.hi) continue;
          const nx = new Map(extra); nx.set(v, b);
          const r = intSolve(bounds, nx, depth + 1); if (r) return r;
        }
        return null;
      }
      return m;
    }
    // literal -> bound on its form
    const boundOf = (lit) => {
      const a = atomOf[Math.abs(lit)]; if (!a) return null;
      if (lit > 0) return a.kind === 'le' ? { f: a.f, hi: a.k, lo: null } : { f: a.f, lo: a.k, hi: null };
      return a.kind === 'le' ? { f: a.f, lo: a.k + 1n, hi: null } : { f: a.f, hi: a.k - 1n, lo: null };
    };
    const boundsOf = (lits) => {
      const m = new Map();
      for (const l of lits) {
        const b = boundOf(l); const cur = m.get(b.f) || { lo: null, hi: null, loSrc: 0, hiSrc: 0 };
        if (b.lo !== null && (cur.lo === null || b.lo > cur.lo)) { cur.lo = b.lo; cur.loSrc = l; }
        if (b.hi !== null && (cur.hi === null || b.hi < cur.hi)) { cur.hi = b.hi; cur.hiSrc = l; }
        m.set(b.f, cur);
      }
      return m;
    };
    const feasible = (lits, integer) => (integer ? intSolve(boundsOf(lits)) : lpSolve(boundsOf(lits)));
    // a small set of the literals that is already infeasible (deletion-based)
    const core = (lits, integer) => {
      // first, a cheap pass: a single form whose bounds cross
      const byForm = new Map();
      for (const l of lits) { const b = boundOf(l); if (!byForm.has(b.f)) byForm.set(b.f, []); byForm.get(b.f).push([l, b]); }
      for (const ent of byForm.values()) for (const [l1, b1] of ent) for (const [l2, b2] of ent) if (b1.lo !== null && b2.hi !== null && b1.lo > b2.hi) return [l1, l2];
      let cur = lits.slice();
      if (!integer) { lastConflict = null; if (!lpSolve(boundsOf(cur)) && lastConflict) cur = lastConflict; }
      for (let i = 0; i < cur.length;) {
        const trial = cur.slice(0, i).concat(cur.slice(i + 1));
        if (!feasible(trial, integer)) cur = trial; else i++;
      }
      return cur;
    };

    // interval of every variable implied by a set of literals (a few rounds of bound propagation)
    const intervals = (lits) => {
      const bs = boundsOf(lits); const iv = new Map();
      const get = (v) => iv.get(v) || { lo: null, hi: null };
      const tight = (v, lo, hi) => {
        const c = get(v); let ch = false;
        if (lo !== null && (c.lo === null || lo > c.lo)) { c.lo = lo; ch = true; }
        if (hi !== null && (c.hi === null || hi < c.hi)) { c.hi = hi; ch = true; }
        iv.set(v, c); return ch;
      };
      for (let round = 0; round < 8; round++) {
        let changed = false;
        for (const [f, b] of bs) {
          const form = forms[f];
          for (const [v, c] of form) {
            // c*v = form - sum(others): bound the rest
            let rlo = 0n, rhi = 0n, okLo = true, okHi = true; // range of sum(others)
            for (const [u, d] of form) {
              if (u === v) continue; const I = get(u);
              const lo = d > 0n ? I.lo : I.hi, hi = d > 0n ? I.hi : I.lo;
              if (lo === null) okLo = false; else rlo += d * lo;
              if (hi === null) okHi = false; else rhi += d * hi;
            }
            // c*v in [b.lo - rhi, b.hi - rlo]
            let lo = b.lo !== null && okHi ? b.lo - rhi : null, hi = b.hi !== null && okLo ? b.hi - rlo : null;
            if (c < 0n) [lo, hi] = [hi === null ? null : -hi, lo === null ? null : -lo];
            const C = babs(c);
            if (tight(v, lo === null ? null : ceilDiv(lo, C), hi === null ? null : floorDiv(hi, C))) changed = true;
          }
        }
        if (!changed) break;
      }
      return iv;
    };
    const refine = (p, model, lits) => {
      const a = prodVal(model, p.a), b = prodVal(model, p.b);
      const out = tangent(p, a, b);
      // corners far out (near the 64-bit limits) only make giant coefficients: leave them out
      // a corner with both coordinates near the 64-bit limits only makes giant coefficients
      const SMALL = 1n << 32n; const small = (v) => babs(v) <= SMALL;
      const iv = intervals(lits); const X = iv.get(p.a) || { lo: null, hi: null }, Y = iv.get(p.b) || { lo: null, hi: null };
      if (p.a === p.b) {
        const sec = (L, H) => out.push([-geA(p.a, L), -leA(p.a, H), leAtom(lin([[p.m, 1n], [p.a, -(L + H)]], L * H))]); // m <= (L+H)x - LH
        if (X.lo != null && X.hi != null && small(X.lo) && small(X.hi)) sec(X.lo, X.hi);
        if (X.lo != null && X.lo < a && small(X.lo) && small(a)) sec(X.lo, a);
        if (X.hi != null && X.hi > a && small(X.hi) && small(a)) sec(a, X.hi);
        for (const e of [X.lo, X.hi]) if (e != null && small(e)) out.push(...tangent(p, e, e));
      } else {
        // corners of the box, and each end paired with -1, 0, 1 (x >= 1 and y >= L give x*y >= L*x)
        const xs = [X.lo, X.hi, -1n, 0n, 1n], ys = [Y.lo, Y.hi, -1n, 0n, 1n];
        for (const x of xs) for (const y of ys) if (x != null && y != null && (small(x) || small(y)) && !(small(x) && small(y) && babs(x) <= 1n && babs(y) <= 1n)) out.push(...tangent(p, x, y));
      }
      return out;
    };

    // ---------- exact evaluation of the original query (confirms every counterexample) ----------
    let ints = new Map(), bools = new Map(), divModel = null;
    const evalI = (t) => {
      if (!Array.isArray(t)) return t.num !== undefined ? t.num : ints.get(t.sym);
      const h = t[0].sym; const a = t.slice(1);
      switch (h) {
        case '+': return a.reduce((s, x) => s + evalI(x), 0n);
        case '-': return a.length === 1 ? -evalI(a[0]) : a.slice(1).reduce((s, x) => s - evalI(x), evalI(a[0]));
        case '*': return a.reduce((s, x) => s * evalI(x), 1n);
        case 'abs': { const x = evalI(a[0]); return x < 0n ? -x : x; }
        case 'ite': return evalB(a[0]) ? evalI(a[1]) : evalI(a[2]);
        case 'div': case 'mod': {
          const x = evalI(a[0]), y = evalI(a[1]); const d = divFresh.get(t);
          if (y === 0n) { if (!divModel || !d) throw new Unknown('division by zero'); return prodVal(divModel, h === 'div' ? d.q : d.r); }
          const ay = babs(y); const r = ((x % ay) + ay) % ay;
          return h === 'mod' ? r : (x - r) / y;
        }
      }
    };
    const evalB = (t) => {
      if (!Array.isArray(t)) return t.sym === 'true' ? true : t.sym === 'false' ? false : bools.get(t.sym);
      const h = t[0].sym; const a = t.slice(1);
      switch (h) {
        case 'and': return a.every(evalB);
        case 'or': return a.some(evalB);
        case 'not': return !evalB(a[0]);
        case '=>': return a.slice(0, -1).some((x) => !evalB(x)) || evalB(a[a.length - 1]);
        case 'xor': return evalB(a[0]) !== evalB(a[1]);
        case 'ite': return evalB(a[0]) ? evalB(a[1]) : evalB(a[2]);
        case '=': case 'distinct': { const xs = a.map(isBoolTerm(a[0]) ? evalB : evalI); const eq = xs.every((x) => x === xs[0]); return h === '=' ? eq : new Set(xs).size === xs.length; }
        case '<': case '<=': case '>': case '>=': {
          const xs = a.map(evalI);
          for (let i = 1; i < xs.length; i++) { const p = xs[i - 1], q = xs[i]; if (!(h === '<' ? p < q : h === '<=' ? p <= q : h === '>' ? p > q : p >= q)) return false; }
          return true;
        }
      }
    };
    const holds = (I, Bo, M) => { ints = I; bools = Bo; divModel = M; try { return asserts.every(evalB); } catch (e) { if (e instanceof Unknown) return false; throw e; } };
    const counterexample = () => {
      const values = [];
      for (const [n, s] of sorts) if (n.startsWith('w.')) values.push([n.split('.').slice(2).join('.'), s === 'Bool' ? String(bools.get(n)) : String(ints.get(n)), +n.split('.')[1]]);
      values.sort((x, y) => x[2] - y[2]);
      return { status: 'counterexample', values: values.map(([n, v]) => [n, v]) };
    };
    // values from a model of the arithmetic (declared variables only; products don't matter here)
    const fromModel = (model) => {
      const I = new Map(); for (const [n, s] of sorts) if (s === 'Int') I.set(n, prodVal(model, ivIndex.get(n)));
      const Bo = new Map(); for (const [n, v] of boolIndex) Bo.set(n, assign[v] > 0);
      return holds(I, Bo, model);
    };

    const isWatchDef = (a) => Array.isArray(a) && a[0].sym === '=' && !Array.isArray(a[1]) && a[1].sym && a[1].sym.startsWith('w.');
    const fillWatched = (I, Bo, M) => { // returns false if a definition can't be evaluated
      ints = I; bools = Bo; divModel = M;
      for (const a of asserts) if (isWatchDef(a)) {
        try { if (sorts.get(a[1].sym) === 'Bool') Bo.set(a[1].sym, evalB(a[2])); else I.set(a[1].sym, evalI(a[2])); } catch (e) { if (e instanceof Unknown) return false; throw e; }
      }
      return true;
    };
    const INT_MAX = (1n << 63n) - 1n, INT_MIN = -(1n << 63n);
    const plain = (v) => (v === 0n ? 0 : babs(v) <= 100n ? Number(babs(v)) * 2 + (v < 0n ? 1 : 0) : v === INT_MAX || v === INT_MIN ? 1000 : 2000 + String(babs(v)).length);
    let pool = [];
    // make a counterexample easy to read: swap each value for the plainest one that still works
    const shrink = (I, Bo, M) => {
      const names = [...I.keys()].filter((n) => !n.startsWith('w.') && sorts.get(n) === 'Int');
      const cands = [...new Set([...pool])].sort((a, b) => plain(a) - plain(b));
      for (let pass = 0; pass < 3; pass++) {
        let changed = false;
        for (const n of names) {
          const cur = I.get(n);
          const tries = [...cands, cur / 2n, cur / 10n].filter((c) => plain(c) < plain(cur));
          for (const c of tries) {
            tick();
            const J = new Map(I); J.set(n, c); const Bo2 = new Map(Bo);
            if (fillWatched(J, Bo2, M) && holds(J, Bo2, M)) { I = J; Bo = Bo2; changed = true; break; }
          }
        }
        if (!changed) break;
      }
      fillWatched(I, Bo, M); holds(I, Bo, M); // leave the final values in place for counterexample()
    };

    // ---------- a quick look for a counterexample among boundary values ----------
    {
      const consts = new Set([0n, 1n, -1n, 2n, -2n, (1n << 63n) - 1n, -(1n << 63n)]);
      (function walk(t) { if (Array.isArray(t)) t.forEach(walk); else if (t.num !== undefined) for (const d of [-1n, 0n, 1n]) { consts.add(t.num + d); consts.add(-t.num + d); } })(asserts);
      pool = [...consts]; const intNames = [...sorts].filter(([, s]) => s === 'Int').map(([n]) => n);
      const boolNames = [...sorts].filter(([, s]) => s === 'Bool').map(([n]) => n);
      let seed = 7; const rnd = (k) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % k; };
      const free = intNames.filter((n) => !n.startsWith('w.'));
      // watched copies follow their originals through (= |w..| x); fill them after a hit
      for (let tries = 0; tries < 3000; tries++) {
        if ((tries & 255) === 255) tick();
        const I = new Map(); for (const n of free) I.set(n, pool[rnd(pool.length)]);
        const Bo = new Map(); for (const n of boolNames) Bo.set(n, rnd(2) === 1);
        if (fillWatched(I, Bo, null) && holds(I, Bo, null)) { shrink(I, Bo, null); return counterexample(); }
      }
    }

    // ---------- CDCL(T): watched literals, 1UIP clause learning, backjumping ----------
    const assign = [], level = [], reason = [], seen = [];
    const trail = [], lim = [];
    let qhead = 0, theoryDirty = true;
    const cls = [];                 // every clause the search knows, original and learned
    const watches = new Map();      // literal -> clause ids watching it
    let synced = 0;                 // clauses[] entries attached so far
    const val = (l) => { const a = assign[Math.abs(l)] || 0; return l > 0 ? a : -a; };
    const curLevel = () => lim.length;
    const watchLit = (l, ci) => { let w = watches.get(l); if (!w) watches.set(l, (w = [])); w.push(ci); };
    const enqueue = (l, r) => {
      const v = Math.abs(l); assign[v] = l > 0 ? 1 : -1; level[v] = curLevel(); reason[v] = r; trail.push(l);
      if (atomOf[v]) theoryDirty = true;
    };
    const backtrack = (lv) => {
      if (curLevel() <= lv) return;
      const to = lim[lv];
      for (let k = trail.length - 1; k >= to; k--) { const v = Math.abs(trail[k]); assign[v] = 0; reason[v] = undefined; if (atomOf[v]) theoryDirty = true; }
      trail.length = to; lim.length = lv; qhead = Math.min(qhead, to);
    };
    // implications between bounds on the same linear form (x <= 3 gives x <= 5, and not x >= 7)
    const formAtoms = new Map(); let atomsSeen = 0;
    const litBound = (l) => boundOf(l);
    const within = (a, b) => (a.hi !== null && b.hi !== null && a.hi <= b.hi) || (a.lo !== null && b.lo !== null && a.lo >= b.lo);
    const apart = (a, b) => (a.hi !== null && b.lo !== null && b.lo > a.hi) || (a.lo !== null && b.hi !== null && a.lo > b.hi);
    function linkAtoms() {
      for (; atomsSeen <= nb; atomsSeen++) {
        const v = atomsSeen, a = atomOf[v];
        if (!a) continue;
        let list = formAtoms.get(a.f); if (!list) formAtoms.set(a.f, (list = []));
        for (const u of list.length > 40 ? list.slice(-40) : list) for (const la of [v, -v]) for (const lb of [u, -u]) {
          const A = litBound(la), B = litBound(lb);
          if (within(A, B)) clauses.push([-la, lb]);
          if (within(B, A)) clauses.push([-lb, la]);
          if (apart(A, B)) clauses.push([-la, -lb]);
        }
        list.push(v);
      }
    }
    // attach clauses[] entries added since last time; only called at decision level 0
    let rootConflict = false;
    function sync() {
      linkAtoms();
      for (; synced < clauses.length; synced++) {
        let c = [...new Set(clauses[synced])];
        if (c.some((l) => c.includes(-l))) continue;                       // always true
        if (c.some((l) => val(l) > 0)) continue;                           // true for good (level 0)
        c = c.filter((l) => val(l) === 0);
        if (!c.length) { rootConflict = true; return; }
        if (c.length === 1) { enqueue(c[0], -1); continue; }
        const ci = cls.push(c) - 1; watchLit(c[0], ci); watchLit(c[1], ci);
      }
    }
    // the clause ids that make up the goal (original clauses and lemmas): decisions satisfy these
    function propagate() {
      while (qhead < trail.length) {
        const p = trail[qhead++], falseLit = -p;
        const ws = watches.get(falseLit); if (!ws) continue;
        let i = 0, j = 0;
        for (; i < ws.length; i++) {
          const ci = ws[i], c = cls[ci];
          if (c[0] === falseLit) { c[0] = c[1]; c[1] = falseLit; }
          if (val(c[0]) > 0) { ws[j++] = ci; continue; }
          let moved = false;
          for (let k = 2; k < c.length; k++) if (val(c[k]) >= 0) { c[1] = c[k]; c[k] = falseLit; watchLit(c[1], ci); moved = true; break; }
          if (moved) continue;
          ws[j++] = ci;
          if (val(c[0]) < 0) { for (i++; i < ws.length; i++) ws[j++] = ws[i]; ws.length = j; return ci; }
          enqueue(c[0], ci);
        }
        ws.length = j;
      }
      return -1;
    }
    // 1UIP: learn a clause from a conflict, return [clause, backjump level]
    function analyze(confl) {
      const learnt = [0]; let counter = 0, p = 0, idx = trail.length - 1;
      let c = cls[confl];
      const L = curLevel();
      for (;;) {
        for (const q of c) {
          if (q === p) continue;
          const v = Math.abs(q);
          if (!seen[v] && level[v] > 0) { seen[v] = 1; if (level[v] >= L) counter++; else learnt.push(q); }
        }
        while (!seen[Math.abs(trail[idx])]) idx--;
        p = trail[idx--]; seen[Math.abs(p)] = 0; counter--;
        if (counter <= 0) break;
        c = cls[reason[Math.abs(p)]];
      }
      learnt[0] = -p;
      for (const q of learnt) seen[Math.abs(q)] = 0;
      let bj = 0, at = 1;
      for (let k = 1; k < learnt.length; k++) if (level[Math.abs(learnt[k])] > bj) { bj = level[Math.abs(learnt[k])]; at = k; }
      if (learnt.length > 1) [learnt[1], learnt[at]] = [learnt[at], learnt[1]];
      return [learnt, bj];
    }
    // learn a clause whose literals are all false now (from a conflict); false: unsatisfiable
    function learnFalse(c) {
      c = [...new Set(c)];
      let maxL = 0; for (const l of c) maxL = Math.max(maxL, level[Math.abs(l)] || 0);
      if (maxL === 0) return false;
      backtrack(maxL);
      const atTop = c.filter((l) => level[Math.abs(l)] === maxL);
      const ci = cls.push(c) - 1;
      if (atTop.length === 1) {
        // asserting already: jump to the next level down and make it unit there
        const l0 = atTop[0]; const rest = c.filter((l) => l !== l0);
        c.splice(0, c.length, l0, ...rest);
        let bj = 0; for (const l of rest) bj = Math.max(bj, level[Math.abs(l)] || 0);
        if (c.length > 1) { let at = 1; for (let k = 1; k < c.length; k++) if ((level[Math.abs(c[k])] || 0) === bj) { at = k; break; } [c[1], c[at]] = [c[at], c[1]]; watchLit(c[0], ci); watchLit(c[1], ci); }
        backtrack(bj); enqueue(l0, ci); return true;
      }
      // sort so two current-level literals are watched, then analyze it as a conflict
      c.sort((x, y) => (level[Math.abs(y)] || 0) - (level[Math.abs(x)] || 0));
      watchLit(c[0], ci); watchLit(c[1], ci);
      return handleConflict(ci);
    }
    function handleConflict(ci) {
      if (curLevel() === 0) return false;
      const [learnt, bj] = analyze(ci);
      backtrack(bj);
      const li = cls.push(learnt) - 1;
      if (learnt.length > 1) { watchLit(learnt[0], li); watchLit(learnt[1], li); }
      enqueue(learnt[0], learnt.length > 1 ? li : -1);
      return true;
    }
    const theoryLits = () => trail.filter((l) => atomOf[Math.abs(l)]);
    const prodVal = (model, v) => { const x = model.get(v); return x === undefined ? 0n : x[0]; };
    let rounds = 0;
    stats = () => `rounds ${rounds} clauses ${clauses.length} learned ${cls.length} products ${products.length} bb ${bbNodes} trail ${trail.length} vars ${nb} level ${curLevel()}`;
    const result = (() => {
      sync();
      if (rootConflict) return { status: 'proven' };
      for (;;) {
        tick();
        const confl = propagate();
        if (confl >= 0) { if (!handleConflict(confl)) return { status: 'proven' }; continue; }
        if (theoryDirty) {
          theoryDirty = false;
          const lits = theoryLits();
          if (lits.length && !feasible(lits, false)) { if (!learnFalse(core(lits, false).map((l) => -l))) return { status: 'proven' }; continue; }
        }
        // next decision: make the first goal clause that isn't satisfied yet true. Once every
        // one holds, unassigned atoms don't matter, so they never reach the arithmetic.
        let pick = 0;
        for (const c of clauses) {
          let sat = false, free = 0;
          for (const l of c) { const v = val(l); if (v > 0) { sat = true; break; } if (v === 0 && !free) free = l; }
          if (!sat && free) { pick = free; break; }
        }
        if (pick) { lim.push(trail.length); enqueue(pick, -1); continue; }
        // complete assignment: integers, then products
        const lits = theoryLits();
        const model = lits.length ? intSolve(boundsOf(lits)) : new Map();
        if (!model) { if (!learnFalse(core(lits, true).map((l) => -l))) return { status: 'proven' }; continue; }
        if (fromModel(model)) { try { shrink(new Map(ints), new Map(bools), model); } catch (e) { if (!(e instanceof Unknown)) throw e; fromModel(model); } return counterexample(); }
        const bad = products.filter((p) => prodVal(model, p.m) !== prodVal(model, p.a) * prodVal(model, p.b));
        if (bad.length) {
          if (++rounds > 400) throw new Unknown('nonlinear refinement budget');
          for (const p of bad) for (const c of refine(p, model, lits)) clauses.push(c);
          addProductLemmas();
          // the new lemmas may be false right now: start again from the facts that always hold
          backtrack(0); sync();
          if (rootConflict) return { status: 'proven' };
          continue;
        }
        throw new Unknown('model check failed');
      }
    })();
    return result;

  }

  function solveSMT(text, opts) {
    try { return solve(text, opts); }
    catch (e) { if (e instanceof Unknown) return { status: 'unknown', reason: e.message }; throw e; }
  }
  V.solveSMT = solveSMT;

  // ---------- `sprout verify`: solve every obligation of a program and write the report ----------
  const KIND_MSG = {
    ensures: (o, fn) => `can't prove \`ensures ${o.text}\` of '${fn}'`,
    call: (o) => `can't prove this call meets \`requires ${o.text}\` of '${o.callee}'`,
    'invariant-entry': (o) => `can't prove \`invariant ${o.text}\` holds when the loop starts`,
    'invariant-kept': (o) => `can't prove \`invariant ${o.text}\` is kept by every iteration`,
    assert: (o) => `can't prove \`assert ${o.text}\``,
    overflow: (o) => `${o.text} can overflow: its result might not fit in a 64-bit int`,
    'decreases-bound': (o) => `can't prove \`decreases ${o.text}\` stays at 0 or above while the loop runs`,
    decreases: (o) => `can't prove \`decreases ${o.text}\` goes down on every iteration`,
    'spec-index': (o) => (o.text === 'this key' ? 'can\'t prove this key is in the map (contracts may only read keys that are there)' : 'can\'t prove this index is inside the array (contracts may only read elements that exist)'),
    'decreases-call': (o) => `can't prove \`decreases ${o.text}\` goes down (and stays at 0 or above) at this recursive call`,
  };

  // Termination: a function always ends when its while loops and calls to itself have proven
  // decreases clauses, and everything it calls always ends too. Ranges in for-loops always end.
  function termination(gen) {
    const reportOf = new Map(gen.fns.map((r) => [r.fn, r]));
    const skip = ['rec', 'scope', 'ty', 'sig', 'module', 'modRec', 'refs', 'fn', 'resultRec', 'calls'];
    const scan = (body) => {
      const out = { calls: new Set(), whiles: [], indirect: null };
      (function walk(x) {
        if (!x || typeof x !== 'object') return;
        if (Array.isArray(x)) { x.forEach(walk); return; }
        if (x.kind === 'Fn' || x.kind === 'Lambda') return;
        if (x.kind === 'While') out.whiles.push(x);
        if (x.kind === 'Call' && !x.callee.builtin) {
          const rec = x.callee.kind === 'Ident' ? x.callee.rec : x.callee.modRec;
          if (rec && rec.kind === 'fn' && rec.fn) out.calls.add(rec.fn);
          else if (!(rec && rec.kind === 'extern') && !out.indirect) out.indirect = x;
        }
        for (const k in x) if (!skip.includes(k)) walk(x[k]);
      })(body);
      return out;
    };
    const memo = new Map();
    const local = (f, r, sc) => {
      if (r) {
        if (r.status !== 'verified') return `the prover can't follow it yet (${r.reason})`;
        if (r.endless.length) return r.endless[0].why;
        if (r.obligations.some((o) => o.kind.startsWith('decreases') && o.result.status !== 'proven')) return 'its decreases clause isn\'t proven';
        return null;
      }
      if (sc.whiles.length) return `the loop at line ${sc.whiles[0].line} has no decreases clause`;
      if (sc.calls.has(f)) return `'${f.name}' calls itself and has no decreases clause`;
      return null;
    };
    const ends = (f, stack = []) => {
      if (memo.has(f)) return memo.get(f);
      if (stack.includes(f)) return `it is part of a cycle of calls (${[...stack.slice(stack.indexOf(f)), f].map((g) => g.name).join(' → ')}), which the prover can't follow yet`;
      const sc = scan(f.body);
      let why = f.provenStd ? null : local(f, reportOf.get(f), sc);
      if (!why && sc.indirect) why = 'it calls a function value, which the prover can\'t follow';
      if (!why) for (const g of sc.calls) {
        if (g === f) continue;
        const w = ends(g, [...stack, f]);
        if (w) { why = `it calls '${g.name}', which isn't proven to end: ${w}`; break; }
      }
      if (!stack.length || !why || !why.startsWith('it is part of a cycle')) memo.set(f, why);
      return why;
    };
    return ends;
  }
  // values for a report: arrays come as name.len plus name.0 .. name.5; show them as lists
  // could these maps be real? Each must have room for every key asked about.
  function fits(values) {
    const has = values.filter(([n, v]) => /%\d+\.has$/.test(n) && String(v) === 'true').length;
    return !values.some(([n]) => n.endsWith('%5.has')) && values.every(([n, v]) => !n.endsWith('%len') || Number(v) >= has || (has <= 2 && !values.some(([k, x]) => k.startsWith(n.slice(0, -3)) && k.endsWith('.has') && String(x) === 'true')));
  }
  // a string is solved for as a number: the ones in the program are known, and any other gets a letter
  function showStrings(values, strings) {
    const names = new Map(strings), taken = new Set(names.values());
    const name = (n) => {
      if (!names.has(n)) { let k = 0, x; do { x = String.fromCharCode(97 + k % 26) + (k > 25 ? Math.floor(k / 26) : ''); k++; } while (taken.has(x)); taken.add(x); names.set(n, x); }
      return JSON.stringify(names.get(n));
    };
    values = values.map(([n, v]) => (n[0] === '$' ? [n.slice(1), name(String(v))] : [n, v]));
    // maps: name%len, and for each key asked about name%0.key, name%0.has, name%0.val
    const maps = new Map(), out = [];
    for (const [n0, v] of values) {
      const n = n0[0] === '~' ? n0.slice(1) : n0, m = /^(.*)%(len|(\d+)\.(key|has|val.*))$/.exec(n);
      if (!m) { out.push([n0, v]); continue; }
      if (!maps.has(m[1])) { maps.set(m[1], { at: out.length, len: 0, els: [] }); out.push([m[1], '']); }
      const q = maps.get(m[1]);
      if (m[2] === 'len') q.len = Number(v); else (q.els[m[3]] = q.els[m[3]] || {})[m[4]] = n0[0] === '~' ? V.showFloat(V.floatOfKey(v)) : v;
    }
    for (const q of maps.values()) {
      const seen = new Map(); for (const x of q.els) if (String(x.has) === 'true') seen.set(x.key, x.val === undefined ? '?' : x.val);
      out[q.at][1] = `{${[...seen].map(([k, v]) => `${k}: ${v}`).join(', ')}${q.len > seen.size ? `${seen.size ? ', ' : ''}… (${q.len} key${q.len === 1 ? '' : 's'})` : ''}}`;
    }
    return out;
  }
  function showValues(values, strings) {
    if (!values.length) return 'any input';
    values = showStrings(values, strings).map(([n, v]) => (n[0] === '~' ? [n.slice(1), V.showFloat(V.floatOfKey(v))] : [n, v]));   // floats are solved for as keys: see floatfacts.js
    const out = []; const arrays = new Map();
    for (const [n, v] of values) {
      const m = /^(.*)\.(len|\d+)$/.exec(n);
      if (m) { if (!arrays.has(m[1])) { arrays.set(m[1], {}); out.push({ arr: m[1] }); } arrays.get(m[1])[m[2]] = v; }
      else out.push({ n, v });
    }
    const at = out.filter((x) => x.n && x.n[0] === '@'), main = out.filter((x) => !(x.n && x.n[0] === '@'));
    const shown = main.map((x) => {
      if (!x.arr) return `${x.n} = ${x.v}`;
      const a = arrays.get(x.arr), n = Number(a.len || 0), els = [];
      for (let k = 0; k < Math.min(n, 6); k++) els.push(a[k] !== undefined ? a[k] : '?');
      return `${x.arr} = [${els.join(', ')}${n > 6 ? `, … (${n} elements)` : ''}]`;
    }).join(', ');
    return at.length ? `${shown || 'any input'}, in a round where ${at.map((x) => `${x.n.slice(1)} = ${x.v}`).join(', ')} (an invariant can rule that round out if it can't happen)` : shown;
  }
  // opts.solveAll(queries) -> results replaces the built-in solver (the CLI's --z3).
  // Returns { lines: [{ kind: 'ok' | 'skip' | 'error' | 'note' | 'summary', text }], proven, broken, unknown }.
  V.showFloat = (x) => (Object.is(x, -0) ? '-0.0' : Number.isInteger(x) && Math.abs(x) < 1e21 ? x.toFixed(1) : String(x)).replace('Infinity', 'infinity');
  V.verifyAll = function (ast, src, file = 'main.spr', opts = {}) {
    const gen = V.verifyGen(ast, { all: !!opts.all });
    const obs = gen.fns.flatMap((f) => f.obligations);
    // built-in solver: first the facts connected to the goal; if that doesn't prove it, everything
    const results = opts.solveAll ? opts.solveAll(obs.map((o) => V.toSMT(o)))
      : obs.map((o, i) => {
        if (opts.progress) opts.progress(i, obs.length);
        const small = V.toSMT(o, { cone: true }), full = V.toSMT(o);
        const r = solveSMT(small, { timeoutMs: opts.timeoutMs || 10000 });
        return r.status === 'proven' || small === full ? r : solveSMT(full, { timeoutMs: opts.timeoutMs || 10000 });
      });
    obs.forEach((o, i) => {       // floats: only an input that really breaks it is a counterexample
      if (!o.rounded || o.quantified || results[i].status === 'proven') return;
      const values = V.breakFloats(o, results[i].values, opts.breakTries);
      results[i] = values ? { status: 'counterexample', values, real: true } : { status: 'unknown', reason: 'rounding' };
    });
    V.applyVerification(ast, gen, results);
    const lines = []; let proven = 0, broken = 0, unknown = 0, ending = 0;
    const ends = termination(gen);
    for (const f of gen.fns) {
      f.endsWhy = ends(f.fn); if (f.endsWhy === null) ending++;
      if (f.status !== 'verified') { lines.push({ kind: 'skip', text: `  ·  ${f.name}: not verified yet (${f.reason}, line ${f.reasonLine}); its contracts stay runtime checks` }); continue; }
      const bad = f.obligations.filter((o) => o.result.status !== 'proven');
      const total = f.obligations.length;
      if (!bad.length) lines.push({ kind: 'ok', text: `  ✓  ${f.name}: ${total} obligation${total === 1 ? '' : 's'} proven${f.endsWhy === null ? ', and it always terminates' : ''}` });
      for (const o of bad) {
        // a counterexample that leans on forall/exists may miss a fact the solver didn't instantiate
        const ce = o.result.status === 'counterexample' && !o.quantified && (!o.loose || (o.loose === 'sizes' && fits(o.result.values)));
        const maybe = o.result.status === 'counterexample' && !ce;
        if (ce) broken++; else unknown++;
        const msg = (KIND_MSG[o.kind] || (() => `can't prove ${o.text}`))(o, f.name);
        const shown = o.result.status === 'counterexample' ? showValues(o.result.values, o.strings) : '';
        const hint = ce ? 'counterexample: ' + shown
          : maybe ? `possible counterexample (${o.quantified ? 'forall/exists make this one' : 'strings and maps can make one'} hard to confirm): ` + shown
          : o.result.reason === 'rounding' ? 'no input that breaks it was found either; the prover knows only some facts about how floats round, so try a simpler claim or a wider margin'
          : 'the solver gave up on this one; try a stronger invariant or a simpler expression';
        lines.push({ kind: 'error', text: V.report(src, new V.SproutError(msg, o.line || f.line, o.col || 1, hint), file) });
      }
      proven += total - bad.length;
      if (f.endsWhy !== null && !(bad.length && f.endsWhy.includes('decreases clause isn'))) lines.push({ kind: 'note', text: `     not proven to terminate: ${f.endsWhy}` });
      for (const n of f.notes) lines.push({ kind: 'note', text: `     note: ${n}` });
    }
    const dropped = [];
    for (const f of gen.all) for (const c of [...(f.requires || []), ...(f.ensures || [])]) if (c.proven) dropped.push(c);
    const one = dropped.length === 1;
    lines.push({ kind: 'summary', text: gen.fns.length
      ? `${proven} proven, ${broken} with counterexamples${unknown ? `, ${unknown} unknown` : ''}. ${ending} of ${gen.fns.length} checked always terminate. ${dropped.length} contract clause${one ? '' : 's'} proven for every caller, so \`--verify\` builds skip ${one ? 'its' : 'their'} runtime check${one ? '' : 's'}.`
      : 'nothing to verify: no requires / ensures / invariant / assert in this file' });
    return { gen, lines, proven, broken, unknown, ending };
  };
})(globalThis.Sprout = globalThis.Sprout || {});
