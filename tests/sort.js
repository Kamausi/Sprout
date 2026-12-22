// Sorting long lists of numbers: WebAssembly (which counts digits from 3000 numbers up) against
// JavaScript's comparing sort, on numbers chosen to be awkward.
//   node tests/sort.js [count] [seed]
'use strict';
const S = require('../src/load.js'); let seed = Number(process.argv[3] || 1), wrong = 0, big = 0; const count = Number(process.argv[2] || 120);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)];
const wide = () => rnd(2 ** 31 - 1) * 2 ** 21 + rnd(2 ** 21);
const INTS = [() => rnd(1000), () => rnd(5) - 2, () => wide() * pick([1, -1]), () => rnd(2 ** 31 - 1) - 2 ** 30, () => 7, () => pick([Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER, 0, -1, 1, 2 ** 32, -(2 ** 32)]), () => rnd(9) * 2 ** 40, () => 0 - rnd(3000)];
const FLOATS = [() => rnd(1000) / 8 - 60, () => pick([0, -0, 1, -1]), () => pick([NaN, 1, -1, Infinity, -Infinity, 0]), () => pick([NaN, -0, 0]), () => (rnd(2e9) - 1e9) * 10 ** (rnd(600) - 300), () => pick([5e-324, -5e-324, 1e-310, 0, Number.MAX_VALUE, -Number.MAX_VALUE, Infinity]), () => wide() / 3, () => 2.5];
const SRC = `fn ints(xs: [int]) { sort(xs) }
fn floats(xs: [float]) { sort(xs) }
fn bad(xs: [int]) -> int <fails> { sort(xs); fail }
fn part(xs: [int]) -> int { let n = bad(xs) or 5; n }
fn nans(xs: [float], huge: float) <fails> { for i in 0..len(xs) { if i % 7 == 0 { xs[i] = huge - huge } }; sort(xs) }`;   // on Intel, that NaN is a negative one
(async () => {
  const m = await S.load(SRC, { wasm: 'always' }), a = m.fns, b = (await S.load(SRC, { wasm: false })).fns;
  const say = (w, x) => { if (!wrong++) console.log('WRONG', w, x); };
  for (let i = 0; i < count; i++) {
    const fl = i % 2, make = pick(fl ? FLOATS : INTS), other = pick(fl ? FLOATS : INTS), n = pick([2999, 3000, 3001, 5000, 9000, 40, 700, 20000]), mix = rnd(3) === 0;
    let xs = Array.from({ length: n }, () => (mix && rnd(50) === 0 ? other() : make())); if (rnd(6) === 0) xs.sort((x, y) => x - y); if (rnd(8) === 0) xs.reverse(); if (n >= 3000) big++;
    const want = xs.map((v, k) => [v, k]).sort((p, q) => (p[0] !== p[0] ? (q[0] !== q[0] ? p[1] - q[1] : 1) : q[0] !== q[0] ? -1 : p[0] - q[0] || (p[0] < q[0] ? -1 : p[0] > q[0] ? 1 : p[1] - q[1]))).map((p) => p[0]);
    for (const [who, r] of [['WebAssembly', a], ['JavaScript', b]]) { const ys = xs.slice(); r[fl ? 'floats' : 'ints'](ys); const k = ys.findIndex((v, j) => !Object.is(v, want[j])); if (k >= 0 || ys.length !== n) say(who, [i, n, k, ys[k], want[k]]); }
    if (!fl) { const ys = xs.slice(); if (a.part(ys) !== 5 || ys.some((v, j) => v !== xs[j])) say('undone after a failure', [i, n]); }
  }
  for (const n of [70, 7000]) { const ys = Array.from({ length: n }, () => rnd(1000) / 4 - 9); a.nans(ys, Infinity); const k = ys.findIndex((v) => v !== v); if (k !== n - n / 7 || ys.slice(k).some((v) => v === v)) say('NaN goes last', [n, k]); }
  console.log(`sort: ${count} lists, ${big} of them long, ${wrong} wrong`); process.exit(wrong ? 1 : 0);
})();
