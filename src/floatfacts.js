// What the prover knows about floats. Used by src/verify.js.
//
// A float is held as one exact integer, its key: the bits of its absolute value, negated below
// zero. Keys are in the same order as the floats, so comparing, negating, abs, min and max are
// exact, and the integer solver decides them. Both zeros have key 0; INF is the largest key that
// is a number and one past it (either sign) is NaN, which every comparison rules out.
//
// The result of + - * / sqrt and friends is a symbol: the prover doesn't do the rounding. What it
// gets instead are facts true of every correctly rounded result, chiefly that rounding never
// swaps an order: if a <= b then round(a) <= round(b). So x + y with y >= 0 is at least x; and
// for x * 3.0 with x <= 4.0, at most 12.0, worked out here with real floats.
// The same expression on the same terms gets the same symbol, so a term must pin down the value
// itself, not only its key: -0.0 is a symbol of its own.
(function (V) {
  const INF = 0x7ff0000000000000n, NAN = INF + 1n, P53 = 2n ** 53n, P63 = 2n ** 63n;
  const dv = new DataView(new ArrayBuffer(8));
  const keyOf = (x) => { if (x !== x) return NAN; dv.setFloat64(0, x); const b = dv.getBigUint64(0); return b >> 63n ? -(b & (2n ** 63n - 1n)) : b; };
  const ofKey = (k) => { const a = k < 0n ? -k : k; if (a > INF) return NaN; dv.setBigUint64(0, a); const x = dv.getFloat64(0); return k < 0n ? -x : x; };
  const bv = (n) => (n < 0n ? `(- ${-n})` : `${n}`);
  const ONE = bv(keyOf(1));
  const MAX_LANDMARKS = 28, MAX_PAIRS = 24;

  // declare(name, sort): make a symbol. floats, ints: the numbers this function mentions.
  V.floatFacts = function (declare, sym, floats, ints) {
    const defs = [];                       // { need: symbols, fact }: the fact joins a query that mentions them all
    const def = (need, fact) => defs.push({ need, fact });
    const memo = new Map(), once = (key, mk) => { let v = memo.get(key); if (v === undefined) { v = mk(); memo.set(key, v); } return v; };
    const and = (...xs) => { const p = xs.flat(Infinity).filter((x) => x !== 'true'); return p.length > 1 ? `(and ${p.join(' ')})` : p[0] || 'true'; };
    const imp = (g, ...xs) => (g === 'true' ? and(...xs) : `(=> ${g} ${and(...xs)})`);

    // ---- values that are known
    const NZ = sym('fl:-0'); let nzUsed = false;
    const lit = (x) => { if (Object.is(x, -0)) { if (!nzUsed) { nzUsed = true; declare(NZ, 'Int'); def([NZ], `(= ${NZ} 0)`); } return NZ; } return bv(keyOf(x)); };
    const isLit = (t) => t === NZ || /^(\(- \d+\)|\d+)$/.test(t);
    const valOf = (t) => (t === NZ ? -0 : ofKey(BigInt(t.replace(/[()\s]/g, ''))));
    const lo = (t) => (isLit(t) ? 'true' : `(<= ${bv(-INF)} ${t})`), hi = (t) => (isLit(t) ? 'true' : `(<= ${t} ${bv(INF)})`);
    const ok = (t) => and(lo(t), hi(t));   // t isn't NaN
    const range = (t) => `(and (<= ${bv(-NAN)} ${t}) (<= ${t} ${bv(NAN)}))`;
    const isInf = (t) => (isLit(t) ? String(Math.abs(valOf(t)) === Infinity) : `(or (= ${t} ${bv(INF)}) (= ${t} ${bv(-INF)}))`);
    const mag = (t) => (isLit(t) ? lit(Math.abs(valOf(t))) : `(ite (>= ${t} 0) ${t} (- ${t}))`);
    const calc = new Map();                // how to work a symbol out from others: r -> [operation, a, b]
    const fresh = (name) => { const s = declare(sym('fl:' + name), 'Int'); def([s], range(s)); return s; };

    // ---- landmarks: numbers a term is compared with, so bounds carry over from step to step
    const baseI = [...new Set([0n, 1n, -1n, P53, -P53, ...ints.flatMap((c) => [c, c - 1n, c + 1n]), ...floats.filter((x) => Number.isInteger(x) && Math.abs(x) < 2 ** 62).map(BigInt)])]
      .filter((k) => k >= -P63 && k <= P63).slice(0, MAX_LANDMARKS);
    const baseF = [...new Set([0, 1, -1, ...floats.flatMap((x) => [x, -x]), ...baseI.map(Number)])].slice(0, 2 * MAX_LANDMARKS);
    const sizes = [...new Set([1e150, ...floats.map(Math.abs).filter((x) => x >= 1 && x < 1e300)])].slice(0, 6);
    const marks = new Map(), marksOf = (t) => marks.get(t) || baseF;

    const cmp = (op, a, b) => {
      if (op === '>') return cmp('<', b, a);
      if (op === '>=') return cmp('<=', b, a);
      if (isLit(a) && isLit(b)) { const x = valOf(a), y = valOf(b); return String(op === '<' ? x < y : op === '<=' ? x <= y : op === '==' ? x === y : x !== y); }
      if (op === '==') return and(`(= ${a} ${b})`, isLit(b) ? 'true' : ok(a));
      if (op === '!=') return `(not ${cmp('==', a, b)})`;
      return and(`(${op} ${a} ${b})`, lo(a), hi(b));
    };
    const neg = (a) => (isLit(a) ? lit(-valOf(a)) : /^\(- (.*)\)$/s.test(a) ? a.slice(3, -1) : `(- ${a})`);

    // ---- floats that are whole numbers: { r, n, g }: when g holds, r is exactly n (up to rounding of n)
    const wholes = [], toInts = [];
    const shadows = new Map();
    const shadow = (t) => { if (isLit(t)) { const x = valOf(t); return Number.isInteger(x) && Math.abs(x) <= 2 ** 53 ? { n: bv(BigInt(x)), g: 'true' } : null; } return shadows.get(t) || null; };
    const small = (n) => `(and (<= ${bv(-P53)} ${n}) (<= ${n} ${P53}))`;
    function whole(r, n, g) {
      const facts = [];
      for (const K of baseI) {
        const k = lit(Number(K));
        if (K > -P53 && K < P53) facts.push(`(= (< ${n} ${bv(K)}) (< ${r} ${k}))`, `(= (= ${n} ${bv(K)}) (= ${r} ${k}))`);
        else facts.push(`(=> (<= ${n} ${bv(K)}) (<= ${r} ${k}))`, `(=> (>= ${n} ${bv(K)}) (>= ${r} ${k}))`);
        if (K === P53) facts.push(`(= (< ${n} ${K}) (< ${r} ${k}))`); if (K === -P53) facts.push(`(= (> ${n} ${bv(K)}) (> ${r} ${k}))`);
      }
      def([r], imp(g, facts));
      const w = { r, n, g };
      for (const o of wholes.slice(-MAX_PAIRS)) def([r, o.r], imp(and(g, o.g), `(=> (<= ${n} ${o.n}) (<= ${r} ${o.r}))`, `(=> (>= ${n} ${o.n}) (>= ${r} ${o.r}))`,
        `(=> ${and(small(n), small(o.n))} (and (=> (< ${n} ${o.n}) (< ${r} ${o.r})) (=> (> ${n} ${o.n}) (> ${r} ${o.r}))))`));
      for (const t of toInts.slice(-MAX_PAIRS)) meet(t, w);
      wholes.push(w);
    }
    // float(n), for an int n
    const fromInt = (n) => (isLit(n) ? lit(Number(n.replace(/[()\s]/g, ''))) : once('int ' + n, () => {
      const r = fresh('float'); calc.set(r, ['float', n]);
      def([r], and(`(<= ${bv(-keyOf(2 ** 63))} ${r})`, `(<= ${r} ${bv(keyOf(2 ** 63))})`));
      shadows.set(r, { n, g: small(n) }); whole(r, n, 'true'); return r;
    }));

    // ---- floor, round and int: { x, n, how }
    const fits = (x) => (isLit(x) ? String(Math.abs(valOf(x)) < 2 ** 63 || valOf(x) === -(2 ** 63)) : `(and (<= ${bv(-keyOf(2 ** 63))} ${x}) (< ${x} ${bv(keyOf(2 ** 63))}))`);
    function meet(t, w) {      // a rounded-down x against a whole number m that's also a float s
      const { x, n, how } = t, m = w.n, s = w.r, g = and(fits(x), w.g, small(m));
      const f = how === 'floor' ? `(= (>= ${x} ${s}) (>= ${n} ${m}))`
        : how === 'round' ? `(and (=> (>= ${x} ${s}) (>= ${n} ${m})) (=> (<= ${x} ${s}) (<= ${n} ${m})))`
          : `(and (=> (> ${m} 0) (= (>= ${x} ${s}) (>= ${n} ${m}))) (=> (< ${m} 0) (= (<= ${x} ${s}) (<= ${n} ${m}))) (=> (= ${m} 0) (and (=> (>= ${x} 0) (>= ${n} 0)) (=> (<= ${x} 0) (<= ${n} 0)))))`;
      def([n, s], imp(g, f));
    }
    function toInt(x, how) {
      if (isLit(x)) { const v = valOf(x), r = how === 'floor' ? Math.floor(v) : how === 'round' ? Math.round(v) : Math.trunc(v); if (Math.abs(r) <= 2 ** 53) return bv(BigInt(r)); }
      return once(how + ' ' + x, () => {
        const n = declare(sym('fl:' + how), 'Int'), t = { x, n, how }, facts = []; calc.set(n, [how, x]);
        def([n], `(and (<= ${bv(-P63)} ${n}) (< ${n} ${P63}))`);
        const Ks = new Set(baseI); for (const v of marksOf(x)) if (Math.abs(v) < 2 ** 51) { const f = BigInt(Math.floor(v)); Ks.add(f); Ks.add(f + 1n); }
        for (const K of Ks) {
          if (K > P53 || K < -P53 || (how === 'round' && (K > 2n ** 51n || K < -(2n ** 51n)))) continue;     // where K - 0.5 is exact too
          const k = lit(Number(K));
          if (how === 'floor' || (how === 'int' && K > 0n)) facts.push(`(= (>= ${x} ${k}) (>= ${n} ${bv(K)}))`);
          else if (how === 'round') facts.push(`(= (>= ${x} ${lit(Number(K) - 0.5)}) (>= ${n} ${bv(K)}))`);
          else if (K < 0n) facts.push(`(= (<= ${x} ${k}) (<= ${n} ${bv(K)}))`);
          else facts.push(`(=> (>= ${x} 0) (>= ${n} 0))`, `(=> (<= ${x} 0) (<= ${n} 0))`);
        }
        def([n], imp(fits(x), facts));
        const s = shadow(x); if (s) def([n], imp(s.g, `(= ${n} ${s.n})`));
        for (const o of toInts) if (o.how === how) def([n, o.n], imp(and(fits(x), fits(o.x)), `(=> (<= ${x} ${o.x}) (<= ${n} ${o.n}))`, `(=> (>= ${x} ${o.x}) (>= ${n} ${o.n}))`));
        for (const w of wholes.slice(-MAX_PAIRS)) meet(t, w);
        toInts.push(t); return n;
      });
    }

    // ---- + * / and functions of one float
    const REAL = { '+': (a, b) => a + b, '*': (a, b) => a * b, '/': (a, b) => a / b };
    const made = [];     // { op, a, b, r }
    function bin(op, a, b) {
      if (op === '-') return bin('+', a, neg(b));
      if (isLit(a) && isLit(b) && REAL[op]) { const v = REAL[op](valOf(a), valOf(b)); if (v === v) return lit(v); }
      if ((op === '+' || op === '*') && (isLit(a) || (!isLit(b) && a > b))) [a, b] = [b, a];      // the order doesn't matter to the result
      if ((op === '*' || op === '/') && b === ONE) return a;
      return once(`${a} ${op} ${b}`, () => {
        const r = fresh({ '+': 'sum', '*': 'product', '/': 'quotient', '%': 'rest' }[op]); calc.set(r, [op, a, b]);
        const A = mag(a), B = mag(b), M = mag(r), facts = [];
        if (op === '+') {
          def([r], `(= ${ok(r)} ${and(ok(a), ok(b), `(not (and ${isInf(a)} ${isInf(b)} (distinct ${a} ${b})))`)})`);
          facts.push(`(=> (>= ${b} 0) (>= ${r} ${a}))`, `(=> (<= ${b} 0) (<= ${r} ${a}))`, `(=> (>= ${a} 0) (>= ${r} ${b}))`, `(=> (<= ${a} 0) (<= ${r} ${b}))`,
            `(= (>= ${r} 0) (>= ${a} ${neg(b)}))`, `(= (<= ${r} 0) (<= ${a} ${neg(b)}))`, `(=> ${isInf(a)} (= ${r} ${a}))`, `(=> ${isInf(b)} (= ${r} ${b}))`);
        } else if (op === '*') {
          if (a === b) def([r], and(`(= ${ok(r)} ${ok(a)})`));
          else def([r], `(= ${ok(r)} ${and(ok(a), ok(b), `(not (and (= ${a} 0) ${isInf(b)}))`, `(not (and (= ${b} 0) ${isInf(a)}))`)})`);
          if (a === b) facts.push(`(>= ${r} 0)`);
          else facts.push(`(=> (or (and (>= ${a} 0) (>= ${b} 0)) (and (<= ${a} 0) (<= ${b} 0))) (>= ${r} 0))`, `(=> (or (and (>= ${a} 0) (<= ${b} 0)) (and (<= ${a} 0) (>= ${b} 0))) (<= ${r} 0))`);
          facts.push(`(=> (<= ${B} ${ONE}) (<= ${M} ${A}))`, `(=> (>= ${B} ${ONE}) (>= ${M} ${A}))`, `(=> (<= ${A} ${ONE}) (<= ${M} ${B}))`, `(=> (>= ${A} ${ONE}) (>= ${M} ${B}))`);
        } else if (op === '/') {
          def([r], `(= ${ok(r)} ${and(ok(a), ok(b), `(not (and (= ${a} 0) (= ${b} 0)))`, `(not (and ${isInf(a)} ${isInf(b)}))`)})`);
          facts.push(`(=> (or (and (>= ${a} 0) (> ${b} 0)) (and (<= ${a} 0) (< ${b} 0))) (>= ${r} 0))`, `(=> (or (and (>= ${a} 0) (< ${b} 0)) (and (<= ${a} 0) (> ${b} 0))) (<= ${r} 0))`,
            `(=> (>= ${B} ${ONE}) (<= ${M} ${A}))`, `(=> (<= ${B} ${ONE}) (>= ${M} ${A}))`, `(=> (= ${b} 0) ${isInf(r)})`,
            `(=> (<= ${A} ${B}) (<= ${M} ${ONE}))`, `(=> (< ${A} ${B}) (< ${M} ${ONE}))`, `(=> (>= ${A} ${B}) (>= ${M} ${ONE}))`);
        }
        def([r], imp(ok(r), facts));
        // with a known second number: bounds on a become bounds on the result
        if (op !== '%' && isLit(b) && valOf(b) === valOf(b) && !(op !== '+' && valOf(b) === 0)) {
          const k = valOf(b), up = op === '+' || k > 0, out = new Set(), fs = [];
          for (const L of marksOf(a)) {
            const v = REAL[op](L, k); if (v !== v) continue;
            out.add(v); const [ge, le] = up ? ['>=', '<='] : ['<=', '>='];
            fs.push(`(=> (<= ${a} ${lit(L)}) (${le} ${r} ${lit(v)}))`, `(=> (>= ${a} ${lit(L)}) (${ge} ${r} ${lit(v)}))`);
          }
          def([r], imp(ok(r), fs));
          marks.set(r, [...new Set([...out, ...baseF])].slice(0, 2 * MAX_LANDMARKS));
        }
        // two numbers of modest size can't reach infinity
        if (!isLit(b) && op !== '%') for (const L of sizes) {
          if (op !== '/') { const v = lit(REAL[op](L, L)); def([r], `(=> (and (<= ${A} ${lit(L)}) (<= ${B} ${lit(L)})) (<= ${M} ${v}))`); }
        }
        // the same operation elsewhere, sharing a number: a larger operand can't give a smaller result
        for (const o of made.filter((x) => x.op === op).slice(-MAX_PAIRS)) {
          const mono = (x, y, z, zpos) => def([r, o.r], imp(and(ok(r), ok(o.r)), `(=> ${zpos} (and (=> (<= ${x} ${y}) (<= ${r} ${o.r})) (=> (>= ${x} ${y}) (>= ${r} ${o.r}))))`,
            op === '+' ? 'true' : `(=> (< ${z} 0) (and (=> (<= ${x} ${y}) (>= ${r} ${o.r})) (=> (>= ${x} ${y}) (<= ${r} ${o.r}))))`));
          const zp = (z) => (op === '+' ? 'true' : `(> ${z} 0)`);
          if (b === o.b) mono(a, o.a, b, zp(b));
          else if (op !== '/') { if (a === o.a) mono(b, o.b, a, zp(a)); else if (a === o.b) mono(b, o.a, a, zp(a)); else if (b === o.a) mono(a, o.b, b, zp(b)); }
        }
        made.push({ op, a, b, r });
        // whole numbers stay whole while they are small enough
        const x = shadow(a), y = shadow(b);
        if (x && y && (op === '+' || (op === '*' && isLit(b)))) {
          const n = `(${op} ${x.n} ${y.n})`, g = and(x.g, y.g, small(n));
          shadows.set(r, { n, g }); whole(r, n, g);
        }
        return r;
      });
    }
    function fn(name, a) {
      return once(name + ' ' + a, () => {
        if (name === 'sqrt' && isLit(a) && valOf(a) >= 0) return lit(Math.sqrt(valOf(a)));
        const r = fresh(name), when = (g, ...fs) => def([r], imp(g, fs)); calc.set(r, [name, a]);
        if (name === 'abs') { def([r], `(= ${r} ${mag(a)})`); marks.set(r, marksOf(a)); }
        else if (name === 'sqrt') {
          def([r], `(= ${ok(r)} ${and(ok(a), `(>= ${a} 0)`)})`);
          when(ok(r), `(>= ${r} 0)`, `(= (= ${r} 0) (= ${a} 0))`, `(=> (>= ${a} ${ONE}) (and (>= ${r} ${ONE}) (<= ${r} ${a})))`, `(=> (<= ${a} ${ONE}) (and (<= ${r} ${ONE}) (>= ${r} ${a})))`,
            marksOf(a).filter((L) => L > 0).flatMap((L) => [`(=> (<= ${a} ${lit(L)}) (<= ${r} ${lit(Math.sqrt(L))}))`, `(=> (>= ${a} ${lit(L)}) (>= ${r} ${lit(Math.sqrt(L))}))`]));
          for (const o of made.filter((x) => x.op === name)) def([r, o.r], imp(and(ok(r), ok(o.r)), `(=> (<= ${a} ${o.a}) (<= ${r} ${o.r}))`, `(=> (>= ${a} ${o.a}) (>= ${r} ${o.r}))`));
          made.push({ op: name, a, r });
        } else if (name === 'log') {
          def([r], `(= ${ok(r)} ${and(ok(a), `(>= ${a} 0)`)})`);
          when(ok(r), `(=> (>= ${a} ${ONE}) (>= ${r} 0))`, `(=> (< ${a} ${ONE}) (< ${r} 0))`, `(=> (= ${a} ${ONE}) (= ${r} 0))`, `(= (= ${a} 0) (= ${r} ${bv(-INF)}))`, `(= (= ${a} ${bv(INF)}) (= ${r} ${bv(INF)}))`,
            `(=> (> ${a} 0) (> ${r} ${lit(-746)}))`, `(=> (< ${a} ${bv(INF)}) (< ${r} ${lit(710)}))`);
        } else if (name === 'exp') { def([r], `(= ${ok(r)} ${ok(a)})`); when(ok(r), `(>= ${r} 0)`); }
        else if (name === 'sin' || name === 'cos') { def([r], `(= ${ok(r)} ${and(ok(a), `(not ${isInf(a)})`)})`); when(ok(r), `(<= ${bv(-keyOf(1))} ${r})`, `(<= ${r} ${ONE})`); }
        return r;
      });
    }
    const pick = (name, a, b) => once(`${name} ${a} ${b}`, () => {      // min and max: NaN if either is
      const r = fresh(name); calc.set(r, [name, a, b]); def([r], `(= ${ok(r)} ${and(ok(a), ok(b))})`);
      def([r], imp(and(ok(a), ok(b)), `(= ${r} (ite (${name === 'min' ? '<=' : '>='} ${a} ${b}) ${a} ${b}))`));
      marks.set(r, [...new Set([...marksOf(a), ...(isLit(a) ? [valOf(a)] : []), ...(isLit(b) ? [valOf(b)] : []), ...marksOf(b)])].slice(0, 2 * MAX_LANDMARKS)); return r;
    });
    return { defs, calc, landmarks: baseF, lit, isLit, ok, range, cmp, neg, bin, fn, pick, fromInt, toInt, fits, fresh };
  };
  // The solver doesn't do the rounding, so its counterexample may not be one. This looks for an
  // input that really breaks an obligation, with real float arithmetic: values for the symbols
  // nothing defines, plain ones first, and everything else worked out from them.
  V.breakFloats = function (o, hint, tries = 4000) {
    const toks = (s) => s.match(/\|[^|]*\||[()]|[^\s()]+/g), parse = (s) => { const t = toks(s); let i = 0; const one = () => { const x = t[i++]; if (x !== '(') return x; const l = []; while (t[i] !== ')') l.push(one()); i++; return l; }; return one(); };
    const flat = (t) => (Array.isArray(t) && t[0] === 'and' ? t.slice(1).flatMap(flat) : [t]);
    const facts = o.plain.map(parse).flatMap(flat), goal = parse(o.phi), eqs = new Map();
    for (const t of facts) if (t[0] === '=' && t.length === 3) for (const [x, y] of [[t[1], t[2]], [t[2], t[1]]]) if (typeof x === 'string' && x[0] === '|' && !o.calc.has(x) && !eqs.has(x)) { eqs.set(x, y); break; }
    const OPS = { '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b, '%': (a, b) => a % b, atan2: Math.atan2, pow: Math.pow, min: Math.min, max: Math.max };
    const terms = new Map(), termOf = (s) => { let t = terms.get(s); if (t === undefined) terms.set(s, t = parse(s)); return t; };
    const uniq = (xs) => xs.filter((x, i) => xs.findIndex((y) => Object.is(x, y)) === i);    // keeps -0 apart from 0
    const plainF = uniq([0, 1, -1, 2, 0.5, 10, -2, 100, 0.1, 3, -0, ...o.landmarks, ...o.landmarks.flatMap((x) => [x / 2, x + 1, x - 1]), 1e16, 1e-9, 1e150, 1e300, 0.3, 1 / 3, 1e-300, 5e-324, NaN, Infinity, -Infinity]);
    const plainI = [...new Set([0n, 1n, 2n, -1n, 3n, 10n, 100n, 7n, ...o.landmarks.filter((x) => Number.isInteger(x) && Math.abs(x) < 2 ** 62).flatMap((x) => [BigInt(x), BigInt(x) - 1n, BigInt(x) + 1n]), P53 + 1n, P63 - 1n, -P63])];
    let seed = 11; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
    const isF = (s) => s.startsWith('|fl:') || o.watch.some((w) => w[1] === s && w[2] === 'float');
    const attempt = (given, wide) => {
      const env = new Map(), busy = new Set(), free = [], real = new Map();     // real: floats whose key loses the sign of a zero
      const get = (s) => {
        if (env.has(s)) return env.get(s);
        let v; const c = o.calc.get(s), e = eqs.get(s);
        if (c && !busy.has(s)) {
          busy.add(s); const [op, a, b] = c, put = (r) => { if (r === 0) real.set(s, r); v = keyOf(r); };
          if (op === 'float') put(Number(val(termOf(a))));
          else if (op === 'floor' || op === 'round' || op === 'int') { const f = float(termOf(a)), r = op === 'floor' ? Math.floor(f) : op === 'round' ? Math.round(f) : Math.trunc(f); v = Math.abs(r) < 2 ** 63 ? BigInt(r) : 0n; }
          else put(OPS[op] ? OPS[op](float(termOf(a)), float(termOf(b))) : (op === 'sin' ? V.sine : op === 'cos' ? V.cosine : Math[op])(float(termOf(a))));
        } else if (e !== undefined && !busy.has(s)) { busy.add(s); v = val(e); if (env.has(s)) return env.get(s); if (v === 0n && isF(s) && rnd(2)) real.set(s, -0); }      // equal to 0.0 is either zero
        else if (given.has(s)) { v = given.get(s); if (v === NEG0) { real.set(s, -0); v = 0n; } free.push(s); }
        else { free.push(s); v = o.decls.get(s) === 'Bool' ? rnd(2) === 1 : isF(s) ? (v = plainF[rnd(Math.min(wide, plainF.length))], v === 0 && real.set(s, v), keyOf(v)) : plainI[rnd(Math.min(wide, plainI.length))]; }
        env.set(s, v); return v;
      };
      const float = (t) => { if (typeof t === 'string' && t[0] === '|') { const v = get(t); return v === 0n && isNeg0(t) ? -0 : ofKey(v); } return t[0] === '-' && t.length === 2 ? -float(t[1]) : t[0] === 'ite' ? float(val(t[1]) ? t[2] : t[3]) : ofKey(val(t)); };
      const isNeg0 = (s) => s.startsWith('|fl:-0.') || Object.is(real.get(s), -0);
      const val = (t) => {
        if (typeof t === 'string') return t === 'true' ? true : t === 'false' ? false : t[0] === '|' ? get(t) : BigInt(t);
        const [h, ...a] = t, all = (f) => { let p = val(a[0]); for (let i = 1; i < a.length; i++) { const q = val(a[i]); if (!f(p, q)) return false; p = q; } return true; };
        switch (h) {
          case 'and': return a.every(val); case 'or': return a.some(val); case 'not': return !val(a[0]); case '=>': return !val(a[0]) || val(a[1]); case 'ite': return val(val(a[0]) ? a[1] : a[2]);
          case '=': return all((x, y) => x === y); case 'distinct': return !all((x, y) => x === y); case '<': return all((x, y) => x < y); case '<=': return all((x, y) => x <= y); case '>': return all((x, y) => x > y); case '>=': return all((x, y) => x >= y);
          case '+': return a.map(val).reduce((x, y) => x + y); case '*': return a.map(val).reduce((x, y) => x * y); case '-': { const x = a.map(val); return x.length === 1 ? -x[0] : x.reduce((y, z) => y - z); }
        }
        throw new Error('unknown ' + h);
      };
      if (!facts.every((f) => val(f) === true) || val(goal) !== false) return null;
      const values = o.watch.map(([n, t, k]) => [n, k === 'float' && Object.is(float(termOf(t)), -0) ? '-0' : String(val(termOf(t))), k]);
      return { free: new Map(free.map((s) => [s, isNeg0(s) ? NEG0 : env.get(s)])), values };
    };
    const NEG0 = {}, start = new Map((hint || []).map(([n, v]) => { const w = o.watch.find((x) => x[0] === n); return w && w[1][0] === '|' ? [w[1], v === 'true' ? true : v === 'false' ? false : BigInt(String(v).replace(/[()\s]/g, ''))] : null; }).filter(Boolean));
    try {
      let hit = attempt(start, 4);
      for (let k = 0; !hit && k < tries; k++)      // counted, not timed: the same report on every device
         hit = attempt(k % 4 ? new Map() : new Map([...start].filter(() => rnd(2))), 3 + k / 20);
      if (!hit) return null;
      for (const [s, v] of hit.free) if (typeof v === 'bigint') for (const p of (isF(s) ? plainF.slice(0, 10).map(keyOf) : plainI.slice(0, 8))) {      // the plainest values that still do it
        if (p === v) break;
        const h = attempt(new Map(hit.free).set(s, p), 1); if (h) { hit = h; break; }
      }
      return hit.values;
    } catch (e) { return null; }       // something this can't work out, such as a division of ints
  };
  V.floatOfKey = (s) => (s === '-0' ? -0 : ofKey(BigInt(String(s).replace(/[()\s]/g, ''))));
})(globalThis.Sprout = globalThis.Sprout || {});
