#!/usr/bin/env node
// The standard library's proofs, cross-checked by running it: every std function runs on random
// input (arrays, and ints near the 64-bit limits) with all of its contracts checked at runtime (none skipped), and its results are compared
// with plain JavaScript. A broken contract here would mean the prover accepted something false.
const S = require('../src/load.js');
let seed = 12345; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
const arr = () => { const n = rnd(8); return Array.from({ length: n }, () => rnd(11) - 5); };
const sorted = () => arr().sort((a, b) => a - b);
const lit = (xs) => '[' + xs.join(', ') + ']';
const cases = [];
for (let k = 0; k < 400; k++) {
  const xs = arr(), ys = sorted(), x = rnd(11) - 5;
  const prog = [];
  const want = [];
  const add = (expr, js) => { prog.push(`print(${expr})`); want.push(js); };
  prog.push(`import arrays`, `var xs: [int] = ${lit(xs)}`, `var ys: [int] = ${lit(ys)}`);
  if (xs.length) { add('arrays.largest(xs)', String(Math.max(...xs))); add('arrays.smallest(xs)', String(Math.min(...xs))); }
  add(`arrays.index_of(xs, ${x})`, String(xs.indexOf(x)));
  add(`arrays.contains(xs, ${x})`, String(xs.includes(x)));
  add(`arrays.count(xs, ${x})`, String(xs.filter((v) => v === x).length));
  add('arrays.sum(xs)', String(xs.reduce((a, b) => a + b, 0)));
  add('arrays.is_sorted(xs)', String(xs.every((v, i) => i === 0 || xs[i - 1] <= v)));
  { const i = S && ys.indexOf(x); add(`arrays.binary_search(ys, ${x}) >= 0`, String(i >= 0)); }
  add('arrays.copy(xs)', lit(xs));
  add('arrays.reversed(xs)', lit(xs.slice().reverse()));
  if (xs.length >= 2) { const i = rnd(xs.length), j = rnd(xs.length); const z = xs.slice(); [z[i], z[j]] = [z[j], z[i]];
    prog.push(`var zs = arrays.copy(xs)`, `arrays.swap(zs, ${i}, ${j})`); add('zs', lit(z)); }
  prog.push(`arrays.fill(xs, 3)`); add('xs', lit(xs.map(() => 3)));
  cases.push({ src: prog.join('\n'), want: want.join('\n') });
}
// rand and stats: nothing to compare with here (tests/library.js does that), but with every contract
// checked and the wildest floats, none may break and nothing may stop the program
const EDGE = ['0.0', '(-1.0 * 0.0)', '1.0', '(-1.0)', '0.1', '1e300', '(-1e300)', '1.7976931348623157e308', '(-1.7976931348623157e308)', '5e-324', '1e-300', '(1.0 / 0.0)', '(-1.0 / 0.0)', '(0.0 / 0.0)', '9007199254740993.0'];
const fl = () => (rnd(3) ? `(${((rnd(2001) - 1000) / 8).toFixed(3)})` : EDGE[rnd(EDGE.length)]), fls = (n) => lit(Array.from({ length: n }, fl));
for (let k = 0; k < 300; k++) {
  const n = 1 + rnd(8), prog = ['import rand', 'import stats', `let r = rand.seeded(${rnd(2) ? rnd(1000000) - 500000 : (-9223372036854775807n + BigInt(rnd(1000))).toString()})`, `let xs: [float] = ${fls(n)}`, `let ys: [float] = ${fls(n)}`];
  prog.push('var a = [stats.sum(xs), stats.mean(xs), stats.median(xs), stats.lowest(xs), stats.highest(xs)]', `push(a, stats.quantile(xs, ${['0.0', '1.0', '0.5', '0.999999', '5e-324'][rnd(5)]}))`);
  if (n > 1) prog.push('push(a, stats.variance(xs))', 'push(a, stats.stdev(xs))', 'if let l = stats.fit(xs, ys) { push(a, l.slope) }');
  const [lo, hi] = [['0.0', '1.0'], ['(-125.0)', '125.0'], ['5e-324', '1e-323'], ['(-4e299)', '4e299'], ['1.0', '1.0000000000000002']][rnd(5)];
  prog.push(`var h = stats.histogram(xs, ${lo}, ${hi}, ${1 + rnd(9)})`, 'rand.shuffle(r, h)');
  prog.push(`push(a, rand.unit(r) + rand.normal(r, ${fl()}, ${fl()}) + rand.exponential(r, ${['1.0', '5e-324', '1e308', '(1.0 / 0.0)'][rnd(4)]}))`, `print(rand.chance(r, ${fl()}) || true, rand.between(r, ${-rnd(5)}, ${1 + rnd(1000)}) < 1000)`);
  cases.push({ src: prog.join('\n'), want: 'true true' });
}
// math: random and edge values, checked against exact BigInt arithmetic
const MAX = (1n << 63n) - 1n, MIN = -(1n << 63n);
const edge = () => [0n, 1n, -1n, 2n, -2n, 7n, -7n, 99n, MAX, MIN, MAX - 1n, MIN + 1n, 3037000499n, 3037000500n][rnd(14)];
const big = () => (rnd(3) === 0 ? edge() : BigInt(rnd(2000001) - 1000000) * BigInt(rnd(3) === 0 ? 1000000007 : 1));
const fdiv = (a, b) => { let q = a / b; if ((a % b !== 0n) && ((a < 0n) !== (b < 0n))) q -= 1n; return q; };
const isqrt = (n) => { if (n < 2n) return n; let x = BigInt(Math.floor(Math.sqrt(Number(n)))); while (x * x > n) x--; while ((x + 1n) * (x + 1n) <= n) x++; return x; };
const gcd = (a, b) => (b === 0n ? a : gcd(b, a % b));
for (let k = 0; k < 300; k++) {
  const a = big(), b = big(), c = big();
  const prog = ['import math'], want = [];
  const add = (expr, js) => { prog.push(`print(${expr})`); want.push(js); };
  const L = (x) => (x < 0n ? `(${x})` : `${x}`);
  if (a > MIN) add(`math.abs(${L(a)})`, String(a < 0n ? -a : a));
  add(`math.sign(${L(a)})`, String(a > 0n ? 1 : a < 0n ? -1 : 0));
  add(`math.midpoint(${L(a)}, ${L(b)})`, String(fdiv(a + b, 2n)));
  const [lo, hi] = a <= b ? [a, b] : [b, a];
  add(`math.clamp(${L(c)}, ${L(lo)}, ${L(hi)})`, String(c < lo ? lo : c > hi ? hi : c));
  if (a >= 0n) { add(`math.isqrt(${L(a)})`, String(isqrt(a))); add(`math.digits(${L(a)})`, String(String(a).length)); }
  if (b > 0n) { add(`math.div_floor(${L(a)}, ${L(b)})`, String(fdiv(a, b))); add(`math.mod_floor(${L(a)}, ${L(b)})`, String(a - b * fdiv(a, b))); }
  if (a >= 0n && b >= 0n) add(`math.gcd(${L(a)}, ${L(b)})`, String(gcd(a, b)));
  const sum = a + b; add(`math.checked_add(${L(a)}, ${L(b)}) or 0`, String(sum > MAX || sum < MIN ? 0n : sum));
  const dif = a - b; add(`math.checked_sub(${L(a)}, ${L(b)}) or 0`, String(dif > MAX || dif < MIN ? 0n : dif));
  cases.push({ src: prog.join('\n'), want: want.join('\n') });
}
(async () => {
  let ok = 0, bad = 0;
  for (const c of cases) {
    const out = [];
    let err = '';
    try {
      // checkStd: compile the library with every contract live, as if nothing were proven
      const r = await S.run(c.src, { out: (s) => out.push(s), official: true, checkStd: true });
      if (r.errors && r.errors.length) err = r.errors.map((e) => e.message).join(' | ');
    } catch (e) { err = String(e.message || e); }
    if (!err && out.join('\n') === c.want) ok++;
    else { bad++; if (bad <= 3) console.log('FAIL\n' + c.src + '\n--- want\n' + c.want + '\n--- got\n' + out.join('\n') + '\n' + err); }
  }
  console.log(`std property test: ${ok} of ${cases.length} programs matched, all contracts checked at runtime${bad ? `, ${bad} FAILED` : ''}`);
  process.exit(bad ? 1 : 0);
})();
