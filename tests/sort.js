// Sorting lists of numbers: WebAssembly (which sorts ints by their digits, if they lie close enough together),
// with and without vectors, against JavaScript's comparing sort, on numbers and lengths chosen to be awkward.
// Then native code, which picks between several ways to sort (needs clang; NATIVE=0 leaves it out).
//   node tests/sort.js [count] [seed]
'use strict';
const S = require('../src/load.js'); let seed = Number(process.argv[3] || 1), wrong = 0, big = 0; const count = Number(process.argv[2] || 400);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)];
const wide = () => rnd(2 ** 31 - 1) * 2 ** 21 + rnd(2 ** 21);
let base = 0, room = 1;   // numbers close enough together to sort as 4 bytes each, or just not
const INTS = [() => base + Math.floor(rnd(2 ** 31 - 1) / (2 ** 31 - 1) * room), () => base + pick([0, 1, room - 1, room]), () => rnd(1000), () => rnd(5) - 2, () => wide() * pick([1, -1]), () => rnd(2 ** 31 - 1) - 2 ** 30, () => 7, () => pick([Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER, 0, -1, 1, 2 ** 32, -(2 ** 32)]), () => rnd(9) * 2 ** 40, () => 0 - rnd(3000)];
const FLOATS = [() => rnd(1000) / 8 - 60, () => pick([0, -0, 1, -1]), () => pick([NaN, 1, -1, Infinity, -Infinity, 0]), () => pick([NaN, -0, 0]), () => (rnd(2e9) - 1e9) * 10 ** (rnd(600) - 300), () => pick([5e-324, -5e-324, 1e-310, 0, Number.MAX_VALUE, -Number.MAX_VALUE, Infinity]), () => wide() / 3, () => 2.5];
const SRC = `fn ints(xs: [int]) { sort(xs) }
fn floats(xs: [float]) { sort(xs) }
fn bad(xs: [int]) -> int <fails> { sort(xs); fail }
fn part(xs: [int]) -> int { let n = bad(xs) or 5; n }
fn nans(xs: [float], huge: float) <fails> { for i in 0..len(xs) { if i % 7 == 0 { xs[i] = huge - huge } }; sort(xs) }`;   // on Intel, that NaN is a negative one
// Every kind of number in every size at which native code changes its way: a summary of the sorted list, where a wrong place shows.
const SIZES = [2, 39, 40, 47, 48, 49, 300, 2999, 3000, 49999, 50000, 99999, 100000, 260000];
const NATIVE = `fn next(s: int) -> int { (s * 48271) % 2147483647 }
fn whole(kind: int, a: int, b: int) -> int {
  if kind == 0 { a } else if kind == 1 { a % 5 - 2 } else if kind == 2 { a % 1000 - 500 } else if kind == 3 { a % 65536 } else if kind == 4 { wrap_add(wrap_mul(a, 4294967296 * 2 + 1), b * 8193) }
  else if kind == 5 { if a % 1000 == 0 { a * b } else { a % 7 } } else if kind == 6 { a % 9 * 1099511627776 } else if kind == 7 { if a % 2 == 0 { 9223372036854775807 } else { -9223372036854775807 - 1 + a % 3 } } else { a % 4096 * 1048576 - 7 }
}
fn part(kind: int, a: int, b: int, huge: float) -> float {
  let x = float(a) / 2147483647.0
  if kind == 0 { x } else if kind == 1 { x - 0.5 } else if kind == 2 { float(a % 100000) - 50000.0 } else if kind == 3 { float(a % 3 - 1) * (0.0 - 1.0) } else if kind == 4 { if a % 50 == 0 { huge - huge } else { x * float(b) } }
  else if kind == 5 { x * 1.0e-310 } else if kind == 6 { if a % 9 == 0 { huge } else if a % 9 == 1 { 0.0 - huge } else { x * float(b) - 9.0 } } else { float(a % 200) * 0.25 }
}
fn main() -> int <fails> {
  let huge = 1.0e308 * 10.0
  var s = SEED
  for n in [${SIZES.join(', ')}] {
    for kind in 0..9 {
      var xs = array(n, 0)
      for i in 0..n { let a = next(s); s = next(a); xs[i] = whole(kind, a, s) }
      let first = xs[n / 2]; let u = xs[0]; sort(xs)
      var h = 0
      for i in 0..n { h = wrap_add(wrap_mul(h, 1000003), xs[i]) }
      print(n, kind, h, xs[0], xs[n / 2], xs[n - 1])
    }
    for kind in 0..8 {
      var xs = array(n, 0.0)
      for i in 0..n { let a = next(s); s = next(a); xs[i] = part(kind, a, s, huge) }
      sort(xs)
      var h = 0; var down = 0
      for i in 0..n { h = wrap_add(wrap_mul(h, 1000003), if xs[i] < 1.0e12 && xs[i] > -1.0e12 { int(xs[i] * 1000.0) } else { 77 }); if i > 0 && xs[i] < xs[i - 1] { down += 1 }; if 1.0 / xs[i] < 0.0 { h = wrap_add(h, i) } }
      print(n, kind, h, down, xs[0], xs[n / 2], xs[n - 1])
    }
  }
  0
}
print(main() or -1)`;
async function native() {
  const fs = require('fs'), os = require('os'), path = require('path'), src = NATIVE.replace('SEED', String(seed)), c = S.compile(src, {}), rep = c.errors.length ? { reason: c.errors[0].message } : S.nativeReport(c.ast);
  if (!rep.ok) { console.log('no native program: ' + rep.reason); return 1; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sort-')), exe = path.join(dir, 'p'); require('../src/native.js').buildNative(S, rep, exe);
  const got = require('child_process').spawnSync(exe, { encoding: 'utf8' }), js = []; fs.rmSync(dir, { recursive: true }); await S.run(src, { wasm: false, out: (x) => js.push(x) });
  const a = js.join('\n').trim().split('\n'), b = (got.stdout + got.stderr).trim().split('\n'), k = a.findIndex((x, i) => x !== b[i]);
  if (k >= 0 || a.length < 200) console.log(`WRONG natively: ${a[k]}\n            but: ${b[k]}`); console.log(`sort, native: ${a.length - 1} lists, ${k >= 0 ? 'wrong' : '0 wrong'}`); return k >= 0 || a.length < 200 ? 1 : 0;
}
(async () => {
  const m = await S.load(SRC, { wasm: 'always' }), m2 = await S.load(SRC, { wasm: 'always', simd: false }), a = m.fns, plain = m2.fns, b = (await S.load(SRC, { wasm: false })).fns;
  const say = (w, x) => { if (!wrong++) console.log('WRONG', w, x); };
  // the lengths at which something changes: how many are put in place one by one, bits in a digit, stretches of 16384, shares
  const LENGTHS = [0, 1, 2, 3, 5, 17, 46, 47, 48, 49, 50, 51, 52, 64, 100, 300, 700, 1500, 2999, 3000, 3001, 5000, 9000], LONG = [16383, 16384, 16385, 16387, 20000, 32769, 49999, 131071, 131072, 131073, 131075, 140001, 270000];
  for (let i = 0; i < count; i++) {
    base = wide() * pick([1, -1, 0]) - pick([0, 5, 2 ** 31, 2 ** 32]); room = pick([1, 2, 200, 2 ** 11, 2 ** 12 + 1, 2 ** 24 - 1, 2 ** 24, 2 ** 25, 2 ** 31, 2 ** 32 - 1, 2 ** 32]); base = Math.max(-(2 ** 53) + 1, Math.min(2 ** 53 - 1 - room, base));
    const fl = i % 3 === 2, make = pick(fl ? FLOATS : INTS), other = pick(fl ? FLOATS : INTS), n = fl ? pick([2999, 3000, 3001, 5000, 9000, 40, 700, 20000]) : pick(rnd(5) ? LENGTHS : LONG), mix = rnd(3) === 0;
    let xs = Array.from({ length: n }, () => (mix && rnd(50) === 0 ? other() : make())); const order = rnd(12);
    if (order < 3) xs.sort((x, y) => x - y); if (order === 1) xs.reverse(); if (order === 2 && n > 1) { const k = pick([0, n - 2, 16382, 16383, 16384, rnd(n)]) % (n - 1); [xs[k], xs[k + 1]] = [xs[k + 1], xs[k]]; }     // in order, backwards, all but two in order
    if (!fl && n && rnd(4) === 0) { if (rnd(2)) xs = xs.map(() => rnd(1000)); xs[pick([0, n - 1, rnd(n), rnd(n)])] = pick([2 ** 31 - 1, 2 ** 31, -(2 ** 31), -(2 ** 31) - 1, 2 ** 32 - 1, 2 ** 32, 2 ** 32 + 999, -(2 ** 32), 2 ** 40]); }      // one that doesn't fit in 4 bytes, found early or late
    if (n >= 3000) big++;
    const want = xs.map((v, k) => [v, k]).sort((p, q) => (p[0] !== p[0] ? (q[0] !== q[0] ? p[1] - q[1] : 1) : q[0] !== q[0] ? -1 : p[0] - q[0] || (p[0] < q[0] ? -1 : p[0] > q[0] ? 1 : p[1] - q[1]))).map((p) => p[0]);
    for (const [who, r] of [['WebAssembly', a], ['WebAssembly without vectors', plain], ['JavaScript', b]]) { const ys = xs.slice(); r[fl ? 'floats' : 'ints'](ys); const k = ys.findIndex((v, j) => !Object.is(v, want[j])); if (k >= 0 || ys.length !== n) say(who, [i, n, k, ys[k], want[k]]); }
    if (!fl) { const ys = xs.slice(); if (a.part(ys) !== 5 || ys.some((v, j) => v !== xs[j])) say('undone after a failure', [i, n]); }
  }
  for (const n of [70, 7000]) { const ys = Array.from({ length: n }, () => rnd(1000) / 4 - 9); a.nans(ys, Infinity); const k = ys.findIndex((v) => v !== v); if (k !== n - n / 7 || ys.slice(k).some((v) => v === v)) say('NaN goes last', [n, k]); }
  { const n = 2 ** 23 + 5, ys = Array.from({ length: n }, () => Math.floor(Math.random() * 2 ** 32) - 2 ** 31), before = ys.reduce((s, v) => s + v, 0); a.ints(ys); if (ys.some((v, i) => i && ys[i - 1] > v) || ys.reduce((s, v) => s + v, 0) !== before) say('over 8 million numbers', n); }
  for (const [who, r] of [['with', m], ['without', m2]]) if (r.ast.wasm.error || r.ast.wasm.skipped.length || r.wasmStats.calls < count || r.wasmStats.bails) say(`WebAssembly ${who} vectors didn't do the sorting`, [r.ast.wasm.error, r.wasmStats]);
  console.log(`sort: ${count} lists, ${big} of them long, ${wrong} wrong`); const n = process.env.NATIVE === '0' ? 0 : await native(); process.exit(wrong || n ? 1 : 0);
})();
