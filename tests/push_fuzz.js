// Lists that get longer while a loop runs, and what a function is handed of a struct. In WebAssembly, a loop that pushes to a list keeps in registers how
// long it is and where the next one goes (V.growing in src/places.js, `growing` in src/wasm.js), which only holds if nobody else makes that list longer or
// shorter: under another name, in a function that's called, in a `try` that puts it back. And a function only gets the numbers of a struct that it looks at
// (`needed` in src/wasm.js). JavaScript, WebAssembly and native code have to say the same.
//   node tests/push_fuzz.js [programs] [seed]        0 programs: only the cases, which also say which lists, and how much of a struct, that has to be
//   NATIVE=0, VALGRIND=1 and SPROUT=folder as in the others; ONLY='text\|other' picks cases by name. Run it under stress.js too, with ANY=1, TIDY=1 and NOTES=1.
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), home = process.env.SPROUT || path.join(__dirname, '..');
const S = require(path.join(home, 'src/load.js')), { buildNative } = require(path.join(home, 'src/native.js')); S.sayGone = true;
const N = +(process.argv[2] || 60), native = process.env.NATIVE !== '0', mem = !!process.env.VALGRIND, only = process.env.ONLY && new RegExp(process.env.ONLY.replace(/\\\|/g, '|')); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)], often = (p) => rnd(100) < p;

const TYPES = `struct P { a: float, b: int, c: bool }
struct Q { a: float, b: int, c: bool, d: float }
struct Pair { l: [int], r: [int], name: str, at: P, n: int }
struct Deep { p: Pair, q: Pair, w: int, fs: [float] }
fn mix(h: int, x: int) -> int { (h * 31 + x % 1000 + 1000) % 1000003 }
fn row(n: int, q: int) -> [int] {
  let l: [int] = []
  var z = q + 1
  for i in 0..n { z = (z * 131 + 17) % 10007; push(l, z % 41 - 20) }
  l
}
fn sum(h0: int, l: [int]) -> int { var h = mix(h0, len(l)); for x in l { h = mix(h, x) }; h }
fn sumf(h0: int, l: [float]) -> int { var h = mix(h0, len(l)); for x in l { h = mix(h, floor(x * 4.0)) }; h }
fn sumb(h0: int, l: [bool]) -> int { var h = mix(h0, len(l)); for x in l { h = mix(h, if x { 3 } else { 5 }) }; h }
fn sumt(h0: int, l: [str]) -> int { var h = mix(h0, len(l)); for x in l { h = mix(h, len(x) * 7 + (code(x) or 1)) }; h }
fn sump(h0: int, l: [P]) -> int { var h = mix(h0, len(l)); for x in l { h = mix(h, floor(x.a * 4.0) + x.b * 3 + if x.c { 1 } else { 0 }) }; h }
fn sumq(h0: int, l: [Q]) -> int { var h = mix(h0, len(l)); for x in l { h = mix(h, floor(x.a * 4.0) + x.b * 3 + floor(x.d) + if x.c { 1 } else { 0 }) }; h }
fn more(l: [int], n: int) { for i in 0..n { push(l, i * 3 + n) } }
fn moref(l: [float], n: int) { for i in 0..n { push(l, float(i) + 0.25) } }
fn less(l: [int], n: int) -> int { var h = 0; for i in 0..n { h = mix(h, pop(l) or -1) }; h }
fn some(l: [int], n: int) <fails> { for i in 0..n { push(l, i); if i == 3 { fail } } }
fn pair(n: int, q: int) -> Pair { Pair { l: row(n, q), r: row(q % 6, q + 2), name: "n" + str(q % 13), at: P { a: float(q % 9) / 2.0, b: q % 7, c: q % 2 == 0 }, n: n } }
fn deep(n: int, q: int) -> Deep { let fs: [float] = []; moref(fs, n); Deep { p: pair(n, q), q: pair(q % 5, q + 1), w: q % 11, fs: fs } }
`;
const PARAMS = 'xs: [int], ys: [int], zs: [int], fs: [float], bs: [bool], ts: [str], ps: [P], qs: [Q], n: int, q: int', ARGS = 'xs, ys, zs, fs, bs, ts, ps, qs, n, q';
// same: 0, all three are lists of their own; 1, the first two are the same one; 2, the last two; 3, all three
const GO = (count) => `fn go(which: int, same: int, n: int, q: int) -> int {
  let xs = row(n, q)
  let ys = if same == 1 || same == 3 { xs } else { row(q % 7, q + 1) }
  let zs = if same >= 2 { ys } else { row(q % 3, q + 2) }
  let fs = [0.5]; let bs = [true]; let ts = ["a", "bc"]; let ps = [P { a: 1.5, b: 2, c: false }]; let qs: [Q] = []
  var h = 0
${Array.from({ length: count }, (_, i) => `  if which == ${i} { h = f${i}(${ARGS}) }`).join('\n')}
  sumq(sump(sumt(sumb(sumf(sum(sum(sum(h, xs), ys), zs), fs), bs), ts), ps), qs)
}
`;

// [what, the lists that a loop keeps in registers, the body of a function, functions before it, what those are handed (name: per parameter), how many of them get a copy that cannot fail]
const CASES = [
  ['one list', 'xs', 'for i in 0..n { push(xs, i * q) }'],
  ['two that may be the same one', 'xs ys', 'for i in 0..n + 9 { push(xs, i); push(ys, i * 2) }'],
  ['three of them', 'xs ys zs', 'for i in 0..n + 3 { push(xs, i); push(ys, i * 2); if i % 3 == 0 { push(zs, i + q) } }'],
  ['its length, and others may be the same one', 'xs ys', 'for i in 0..n { push(xs, len(ys)); push(ys, len(xs)) }'],
  ['its length', 'xs', 'for i in 0..n { push(xs, len(xs) + len(ys) * 100) }'],
  ['lists of every kind', 'bs fs ps ts xs', 'for i in 0..n { push(xs, i); push(fs, float(i) / 4.0); push(bs, i % 3 == 0); push(ts, "x" + str(i)); push(ps, P { a: float(q), b: i, c: i % 2 == 0 }) }'],
  ['four numbers in one', '', 'for i in 0..n { push(qs, Q { a: float(q), b: i, c: i % 2 == 0, d: 2.5 }) }'],
  ['only some rounds', 'xs', 'for i in 0..n * 2 { if (i * q) % 3 != 1 { push(xs, i) } }'],
  ['one on each side', 'xs ys', 'for i in 0..n * 2 { if (i * q) % 3 != 1 { push(xs, i) } else { push(ys, i) } }'],
  ['what it reads is what it wrote', 'xs', 'for i in 0..n { push(xs, ((xs[len(xs) - 1] or 1) + (xs[len(xs) - 2] or 1)) % 1000) }'],
  ['until it is long enough', 'xs', 'while len(xs) < n * 3 + 2 { push(xs, len(xs) * q) }'],
  ['a push in what is pushed', 'xs', 'for i in 0..n { push(xs, { push(xs, i); push(xs, i + 1); len(xs) }) }'],
  ['a function that pushes', '', 'for i in 0..n { push(xs, i); more(ys, 2); push(xs, i + 1) }'],
  ['a function that pushes to others', 'xs', 'for i in 0..n { push(xs, i); moref(fs, 2); push(xs, i + 1) }'],
  ['a function that takes away', '', 'for i in 0..n + 4 { push(xs, i); push(xs, i * 2); h = mix(h, less(ys, 1)) }'],
  ['taking away in between', '', 'for i in 0..n + 4 { push(xs, i); push(xs, i * 2); h = mix(h, pop(ys) or 9) }'],
  ['taking away from another kind', 'xs', 'for i in 0..n + 4 { push(xs, i); h = mix(h, floor(pop(fs) or 9.0)) }'],
  ['a push that may be undone', '', 'for i in 0..n { push(xs, i); try { push(ys, i); if i % 2 == 0 { fail } } else { h = mix(h, len(ys)) }; push(xs, i + 100) }'],
  ['a push that may be undone, of another kind', 'xs', 'for i in 0..n { push(xs, i); try { push(fs, 1.5); if i % 2 == 0 { fail } } else { h = mix(h, len(fs)) }; push(xs, len(xs)) }'],
  ['a push after a failure', 'xs', 'for i in 0..n { try { if i % 2 == 0 { fail }; h = mix(h, i) } else { push(xs, i) } }'],
  ['a push on the left of an or', '', 'for i in 0..n { push(xs, i); h = mix(h, ({ push(ys, 5); ys[i * 2] }) or 3) }'],
  ['a push on the right of an or', 'xs', 'for i in 0..n { h = mix(h, (xs[i * 2] or { push(xs, i); 3 })) }'],
  ['a push in what an if asks', '', 'for i in 0..n { push(xs, i); if let x = ({ push(ys, 5); ys[i * 2] }) { h = mix(h, x) } else { h = mix(h, len(ys)) } }'],
  ['all of the loop is undone', 'xs', 'try { for i in 0..n + 5 { push(xs, i) }; push(ys, 7); if q % 2 == 0 { fail } } else { h = mix(h, len(xs) + len(ys)) }; push(xs, 1)'],
  ['a list made in a try', 'l', 'try { let l: [int] = []; for i in 0..n + 5 { push(l, i) }; h = sum(h, l); if q % 2 == 0 { fail } } else { h = mix(h, 3) }'],
  ['a loop that a failure ends', 'xs', 'try { for i in 0..n + 5 { push(xs, i); if i == q % 9 { fail } } } else { h = mix(h, len(xs)) }; push(xs, 1)'],
  ['a loop that a function fails in', '', 'try { for i in 0..n + 5 { push(xs, i); some(ys, i) } } else { h = mix(h, len(xs) + len(ys)) }; push(xs, 1)'],
  ['another list in the loop', '', 'var l = xs; for i in 0..n { push(l, i); if i % 3 == 1 { l = ys }; if i % 5 == 2 { l = zs } }'],
  ['another list before the loop', 'l', 'var l = xs; if q % 2 == 0 { l = ys }; for i in 0..n { push(l, i) }; l = zs; push(l, 3)'],
  ['one list under two names', 'k l', 'let k = xs; let l = if q % 2 == 0 { xs } else { ys }; for i in 0..n + 1 { push(k, i); push(l, i + 1); h = mix(h, len(k)) }'],
  ['a list from the loop itself', 'l', 'for i in 0..n { let l: [int] = []; for j in 0..i % 5 { push(l, j) }; h = sum(h, l) }'],
  ['a list from a loop in a loop', 'l', 'for i in 0..n { for j in 0..i % 6 { let l: [int] = []; push(l, i); push(l, j); for k in 0..j { push(l, k) }; h = sum(h, l) } }'],
  ['a list from the loop that is one from outside', '', 'for i in 0..n { let l = if i % 2 == 0 { xs } else { ys }; push(l, i); push(xs, len(l)) }'],
  ['a loop in a loop', 'xs', 'for i in 0..n { push(xs, i); for j in 0..i % 4 { push(xs, j + 10) }; push(xs, len(xs)) }'],
  ['the inner one pushes to others', 'xs ys', 'for i in 0..n { push(xs, i); for j in 0..i % 4 { push(ys, j + len(xs)) } }'],
  ['only the inner one can', 'xs', 'for i in 0..n { for j in 0..i % 7 { push(xs, j) }; more(xs, 2) }'],
  ['out in the middle', 'xs', 'for i in 0..n * 9 { push(xs, i); if i * 7 % 11 == q % 11 { break }; if i % 2 == 0 { continue }; push(xs, i + 1) }; push(xs, 77)'],
  ['back in the middle', 'xs', 'for i in 0..n * 9 { push(xs, i); if i * 7 % 11 == q % 11 { return len(xs) } }; push(xs, 77)'],
  ['long enough to move', 'xs', 'for i in 0..n * 5000 { push(xs, i % 100) }; push(xs, 5)'],
  ['long enough to move, and out of there', 'bs fs', 'for i in 0..90000 { push(fs, float(i % 100) / 4.0); push(bs, i % 7 == 0); if i == n * 9000 { return len(fs) } }'],
  ['a long loop in a short one', 'xs ys', 'for i in 0..3 { push(ys, i); for j in 0..n * 2000 { push(xs, j % 100) }; push(ys, len(xs)) }'],
  ['new texts all the time', 'ts', 'var s = "a"; for i in 0..n * 20 { s = slice(s + str(i), 0, 5) or s + "b"; push(ts, s + "!") }; h = mix(h, len(s))'],
  ['a list for every round', 'all', 'let all: [[int]] = []; for i in 0..n { push(all, row(i % 4, q)) }; for l in all { h = sum(h, l) }'],
  ['a list of lists, and what is in it', '', 'let all: [[int]] = [xs]; for i in 0..n { let l = all[0] or ys; push(l, i); push(xs, len(l)) }'],
  ['what is in a list of lists, by its place', '', 'let all: [[int]] = [xs, ys]; for i in 0..n { try { push(all[i % 3], i) } else { h = mix(h, i) }; push(xs, len(ys)) }'],
  ['lists in a struct', 'p.l p.r', 'let p = Pair { l: xs, r: ys, name: "a", at: P { a: 1.5, b: 2, c: true }, n: n }; for i in 0..n + 2 { push(p.l, i); push(p.r, len(p.l)) }'],
  ['the numbers are worked out', 'fs', 'for i in 0..n { push(fs, sqrt(float(i)) * 0.5 + float(q % 3)) }'],
  ['over the letters of a text', 'xs', 'for c in "some text " + str(q) { push(xs, code(c) or 0) }'],
  ['over a list, and a longer one comes out', 'zs', 'if len(xs) != len(zs) { for x in xs { push(zs, x); push(zs, x + 1) } }'],
  // what's handed over
  ['one number of five', '', 'let p = pair(n, q); for i in 0..n { h = mix(h, one(p, i)) }', 'fn one(p: Pair, i: int) -> int { if i > 1000 { return one(p, i - 1) }; p.at.b * i + 1 }', 'one: 1 of 7, 1'],
  ['a list of five, and it gets longer', '', 'let p = pair(n, q); for i in 0..3 { put(p, i) }; h = sum(sum(h, p.l), p.r)', 'fn put(p: Pair, i: int) { for j in 0..i + 1 { push(p.r, j) } }', 'put: 1 of 7, 1'],
  ['a struct in a struct', '', 'let d = deep(n, q); for i in 0..n { h = mix(h, inner(d, i)) }', 'fn inner(d: Deep, i: int) -> int { var s = 0; for x in d.q.r { s += x * i }; s + d.w + d.p.n }', 'inner: 3 of 16, 1'],
  ['handed on', '', 'let d = deep(n, q); for i in 0..n { h = mix(h, outer(d, i)) }', 'fn last(p: Pair, i: int) -> int { var s = i; for x in p.l { s += x }; s + if p.at.c { 1 } else { 0 } }\nfn outer(d: Deep, i: int) -> int { var s = last(d.q, i); for j in 0..2 { s += last(d.p, j) }; s + len(d.fs) }', 'last: 2 of 7, 1; outer: 5 of 16, 1'],
  ['handed round and round', '', 'let p = pair(n, q); h = mix(h, ping(p, 9))', 'fn ping(p: Pair, i: int) -> int { if i <= 0 { return p.n }; mix(pong(p, i - 1), i) }\nfn pong(p: Pair, i: int) -> int { if i <= 0 { return len(p.name) }; mix(ping(p, i - 1), i + p.at.b) }', 'ping: 3 of 7, 1; pong: 3 of 7, 1'],
  ['handed on as another', '', 'let d = deep(n, q); h = mix(h, swap(d, 5))', 'fn swap(d: Deep, i: int) -> int { if i <= 0 { return len(d.p.l) * 100 + d.w }; swap(Deep { p: d.q, q: d.p, w: d.w + 1, fs: d.fs }, i - 1) }', 'swap: 16, 1'],
  ['all of it is given back', '', 'let p = pair(n, q); let r = same(p, 3); h = sum(mix(h, r.n + len(r.name)), r.r)', 'fn same(p: Pair, i: int) -> Pair { if i > 0 { return same(p, i - 1) }; p }', 'same: 7, 1'],
  ['all of it is compared', '', 'let p = pair(n, q); for i in 0..3 { if alike(p, pair(n, q + i), 2) { h += 1 } }', 'fn alike(p: Pair, r: Pair, i: int) -> bool { if i > 0 { return alike(p, r, i - 1) }; p.at == r.at }', 'alike: 3 of 7, 3 of 7, 1'],
  ['kept in a variable', '', 'let p = pair(n, q); for i in 0..3 { h = mix(h, held(p, i)) }', 'fn held(p: Pair, i: int) -> int { var k = p; for j in 0..i { k.n += j }; k.n + p.at.b }', 'held: 7, 1'],
  ['from a list, or it fails', '', 'let l = [pair(n, q), pair(n + 1, q + 1)]; for i in 0..4 { h = mix(h, one(l[i], i) or 5) }', 'fn one(p: Pair, i: int) -> int { if i > 1000 { return one(p, i - 1) }; p.at.b * i + p.n }', 'one: 2 of 7, 1'],
  ['one after the other in a list', '', 'let l = [pair(n, q), pair(n + 1, q + 1)]; for p in l { h = mix(h, one(p, 2)) }; for &p in l { p.n += 1; h = mix(h, one(p, 3)) }', 'fn one(p: Pair, i: int) -> int { if i > 1000 { return one(p, i - 1) }; p.at.b * i + p.n }', 'one: 2 of 7, 1'],
  ['fresh from a function', '', 'for i in 0..3 { h = mix(h, one(pair(n, q + i), i)) }', 'fn one(p: Pair, i: int) -> int { if i > 1000 { return one(p, i - 1) }; len(p.name) * i + len(p.l) }', 'one: 2 of 7, 1'],
  ['one or the other', '', 'let a = pair(n, q); let b = pair(3, q + 1); for i in 0..3 { h = mix(h, one(if i % 2 == 0 { a } else { b }, i)) }', 'fn one(p: Pair, i: int) -> int { if i > 1000 { return one(p, i - 1) }; p.n * i + len(p.r) }', 'one: 2 of 7, 1'],
  ['as it was before the next one is worked out', '', 'var p = pair(n, q); for i in 0..3 { h = mix(h, two(p, bump(&p), i)) }', 'fn bump(p: inout Pair) -> int { p.n += 1; p.at.b += 2; p.n }\nfn two(p: Pair, k: int, i: int) -> int { if i > 1000 { return two(p, k, i - 1) }; p.n * 100 + k * 10 + p.at.b }', 'two: 2 of 7, 1, 1; bump: 7'],
  ['a place, and one that is looked at', '', 'var p = pair(n, q); for i in 0..3 { shift(p, &p.at, p.n + i) }; h = mix(h, p.at.b)', 'fn shift(p: Pair, a: inout P, i: int) { if i > 1000 { shift(p, &a, i - 1) }; a.b += p.at.b + i }', 'shift: 1 of 7, 3, 1'],
  ['what it requires', '', 'let p = pair(n, q); for i in 0..3 { h = mix(h, sound(p, i)) }', 'fn sound(p: Pair, i: int) -> int requires len(p.l) == p.n ensures result >= p.n + min(p.at.b, 0) { if i > 1000 { return sound(p, i - 1) }; p.n + i }', 'sound: 3 of 7, 1'],
  ['how it was at first', '', 'let p = pair(n, q); for i in 0..3 { grew(p, i) }; h = sum(h, p.l)', 'fn grew(p: Pair, i: int) ensures len(p.l) == len(old(p.l)) + 1 { if i > 1000 { grew(p, i - 1) } else { push(p.l, p.at.b) } }', 'grew: 2 of 7, 1'],
  ['it can fail', '', 'let p = pair(n, q); for i in 0..5 { h = mix(h, find(p, i) or 6) }', 'fn find(p: Pair, i: int) -> int <fails> { if i > 1000 { return find(p, i - 1) }; p.l[i * 2] + p.n }', 'find: 2 of 7, 1'],
  ['a small one, in place of its call', '', 'let d = deep(n, q); for i in 0..n { h = mix(h, tiny(d.q, i)) }; h = mix(h, tiny(d.p, tiny(deep(2, q).q, 3)))', 'fn tiny(p: Pair, i: int) -> int { p.at.b * i + p.n }', 'tiny: 2 of 7, 1'],
  ['nothing of it', '', 'let p = pair(n, q); for i in 0..3 { h = mix(h, none(p, i)) }', 'fn none(p: Pair, i: int) -> int { if i > 1000 { return none(p, i - 1) }; i * 3 }', 'none: 0 of 7, 1'],
  ['it calls itself', '', 'let p = pair(n + 1, q); h = mix(h, walk(p, 0, n))', 'fn walk(p: Pair, a: int, b: int) -> int { if a >= b { return 0 }; let m = (a + b) / 2; let x = p.l[m] or 0; mix(walk(p, a, m), x) + walk(p, m + 1, b) % 100 + p.at.b }', 'walk: 2 of 7, 1, 1'],
  ['it calls itself, in a copy that cannot fail', '', 'let p = pair(n, q); h = mix(h, firm(xs, p, 3 + q % 3) or 7)', 'fn firm(l: [int], p: Pair, i: int) -> int <fails> { if i <= 0 { return p.at.b + l[2] }; l[3] = l[3] + i; l[i % 4] = l[3] % 100; firm(l, p, i - 1) % 1000 + p.n }', 'firm: 1, 2 of 7, 1', 1],
];

// V8 has two compilers for WebAssembly, and functions of both call each other. Four lists come back from a function here, two of them over the stack, where a
// lot of large numbers have been before: every mixture of the two has to say the same (see `sent` in src/wasm.js).
const MIXED = (m) => `struct Four { a: [int], b: [int], c: [int], d: [int] }
fn deep(n: int, a: int, b: int, c: int, d: int, e: int, f: int, g: int, h: int) -> int { var z = 0; for i in 0..1 { z += i }; if n + z <= 0 { return a ^ b ^ c ^ d ^ e ^ f ^ g ^ h }; deep(n - 1, b * 3 + 1, c - n, d + 4294967296 * 5, e + 99999999999, f + 7777777777, g + 55555555555, h + 3333333333, a + 123456789012) % 1000000007 }
fn four(n: int) -> Four { let l: [int] = []; for i in 0..3 { push(l, n + i) }; Four { a: l, b: [n + 1], c: [n + 2], d: [n + 3] } }
fn first(l: [int], i: int) -> int { var s = l[0] or -1; for j in 0..i { s += j }; s }
fn inner(n: int, k: int) -> int { var s = 0; for i in 0..k { let f = four(n + i); s += first(f.c, 0) * 100 + first(f.d, 0) * 10000 }; s }
fn go(n: int) -> int { let x = deep(20 + n % 7, n, 2, 3, 4, 5, 6, 7, 8); x % 10 + inner(n, n % 5) + ${m} }`;

// ---- random programs: a function that does things to lists, some of which may be the same one ----
let names = 0; const INTS = ['xs', 'ys', 'zs'];
const num = (v) => pick(['i', 's % 100', 'len(xs)', 'len(ys) * 2', `(${pick(INTS)}[${v}] or 3)`, `(${pick(INTS)}[len(${pick(INTS)}) - 1] or 4)`, `${v} * 3 + 1`, 'q % 9', `{ push(${pick(INTS)}, 8); 9 }`, 'len(p.l)']).replace(/\bi\b/g, v);
const push1 = (v) => pick([() => `push(${pick(INTS)}, ${num(v)})`, () => `push(${pick(INTS)}, ${num(v)})`, () => `push(${pick(['l', 'l', 'xs'])}, ${num(v)})`, () => `push(fs, float(${num(v)} % 50) / 4.0)`, () => `push(bs, ${num(v)} % 2 == 0)`, () => `push(ts, "t" + str(${num(v)} % 100))`, () => `push(ps, P { a: 0.5, b: ${num(v)}, c: ${v} % 2 == 0 })`, () => `push(p.l, ${num(v)})`, () => `push(p.r, ${v})`])();
const cond = (v) => pick([`${v} % 2 == 0`, `len(xs) % 3 != 1`, `s % 5 < 3`, `${v} > 2`, 'len(p.r) > 4']);
const act = (d, v) => pick([() => push1(v), () => push1(v), () => push1(v), () => push1(v), () => `s = mix(s, ${num(v)})`, () => `s = mix(s, pop(${pick([...INTS, 'l'])}) or 2)`, () => `if ${cond(v)} { ${act(d - 1, v)} }`, () => `if ${cond(v)} { ${acts(d - 1, v)} } else { ${acts(d - 1, v)} }`,
  () => `try { ${acts(d - 1, v)}; if ${cond(v)} { fail } } else { ${act(d - 1, v)} }`, () => `more(${pick(INTS)}, ${rnd(4)})`, () => `s = mix(s, less(${pick(INTS)}, 1))`, () => 'moref(fs, 2)', () => `l = ${pick([...INTS, 'p.l', 'row(2, q)'])}`, () => `s = mix(s, uses(p, ${num(v)} % 50))`, () => `s = mix(s, uses(Pair { l: ${pick(INTS)}, r: l, name: "z", at: p.at, n: ${v} }, 2))`, () => `s = mix(s, uses(pair(${v} % 5, q), 1))`, () => `s = mix(s, uses(turned(p), ${v} % 6))`, () => 'p = turned(p)', () => `p.n = ${num(v)}`, () => `p.at.b = ${v}`,
  () => `{ let k${++names} = ${pick(INTS)}; push(k${names}, ${v}) }`, () => { const k = `k${++names}`; return `{ let ${k}: [int] = []; push(${k}, ${v}); ${acts(d - 1, v)}; push(${k}, ${num(v)}); s = sum(s, ${k}) }`; }, () => `if ${cond(v)} { ${pick(['break', 'continue', 'break'])} }`, ...(d > 0 ? [() => loop(d - 1, v), () => loop(d - 1, v)] : [])])();
const acts = (d, v) => Array.from({ length: 1 + rnd(3) }, () => act(d, v)).join('; ').replace(/\b(break|continue|fail)(?=;)/g, 'if s >= 0 { $1 }');
const loop = (d, was) => { const v = `i${++names}`, m = pick(['n', 'n % 7', '5', 'n * 2', 'len(ys) % 9', was ? `${was} % 4` : '3']); return rnd(4) ? `for ${v} in 0..${m} { ${acts(d, v)} }` : `var ${v} = 0\n  while ${v} < ${m} && ${v} < 40 { ${v} += 1; ${acts(d, v)} }`; };
const program = () => { names = 0; const of = (l) => l.filter(() => often(45)), reads = of(['p.n', 'p.at.b', 'len(p.name)', 'sum(3, p.l)', 'sum(5, p.r)', 'floor(p.at.a)', '(if p.at.c { 1 } else { 2 })']);
  return { more: `fn uses(p: Pair, i: int) -> int { ${often(50) ? 'if i > 40 { return uses(p, i % 40) }; ' : ''}var s = i; ${often(40) ? 'for j in 0..i % 3 { push(p.r, j) }; ' : ''}${reads.map((r) => `s = mix(s, ${r}); `).join('')}s }\nfn turned(p: Pair) -> Pair { ${often(60) ? 'for x in p.r { if x > 900 { return p } }; ' : ''}Pair { l: p.r, r: p.l, name: p.name${often(50) ? ' + "."' : ''}, at: p.at, n: p.n + 1 } }`,
    body: `var p = Pair { l: ${pick([...INTS, 'row(3, q)'])}, r: ${pick([...INTS, 'row(1, q)'])}, name: "p", at: P { a: 2.5, b: 1, c: true }, n: 4 }\n  var l = ${pick(INTS)}\n  var s = 1\n  ${Array.from({ length: 2 + rnd(3) }, () => loop(2, null)).join('\n  ')}\n  h = mix(s, uses(p, 3))` }; };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-')), exe = path.join(dir, 'p'), stats = { web: 0, js: 0, calls: 0, stops: 0, grow: 0, less: 0, invalid: 0 }, why = {}; let bad = 0;
  const wrong = (at, what, src) => { if (bad++ < (process.env.ALL ? 1e9 : 6)) { console.log(`WRONG, ${at}: ${what}`); if (bad < 4) fs.writeFileSync(`/tmp/push_bad${bad}.spr`, src); } };
  const start = () => { const x = mem ? cp.spawnSync('valgrind', ['-q', '--error-exitcode=9', '--leak-check=full', '--errors-for-leak-kinds=definite', '--show-leak-kinds=definite', exe], { encoding: 'utf8', timeout: 120000, cwd: dir, maxBuffer: 1e9 }) : cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000, cwd: dir, maxBuffer: 1e9 }); return (x.stdout + x.stderr).trim() + (x.signal ? ` (${x.signal})` : ''); };
  async function test(name, fns, times, whats, both = native) {
    const at = (i) => (whats ? `case "${whats[i]}"` : name), src = `${TYPES}${fns.map((f, i) => `${f.more || ''}\nfn f${i}(${PARAMS}) -> int {\n  var h = 7\n  ${f.body}\n  h\n}`).join('\n')}\n${GO(fns.length)}`; if (process.env.SHOW) console.log(src);
    const js = await S.load(src, { wasm: false }); if (js.errors.length) { const e = js.errors[0]; why[e.message] = (why[e.message] || 0) + 1; if (whats || process.env.WHY) console.log(`not a program (${name}): line ${e.line}: ${e.message}\n${src.split('\n')[e.line - 1].slice(0, 400)}`); if (whats) bad++; stats.invalid++; return null; }
    let wa; try { wa = await S.load(src, { wasm: 'always' }); } catch (e) { wrong(name, `WebAssembly: ${e.message}`, src); return null; } if (wa.wasm.error) { wrong(name, `WebAssembly: ${wa.wasm.error}`, src); return null; } stats.web += wa.wasm.fns.length; stats.js += wa.wasm.skipped.length; stats.grow += (wa.wasm.growing || []).length; stats.less += Object.values(wa.wasm.hands || {}).filter((l) => l.some((x) => typeof x === 'string')).length;
    const fine = [];
    for (let i = 0; i < times; i++) {
      const w = i % fns.length, a = [w, pick([0, 1, 2, 3]), pick([0, 1, 2, 3, 5, 5, 8, 8, 11, 17]), rnd(9999)], run = (m) => { try { return String(m.fns.go(...a)); } catch (e) { return '! ' + e.message.split('\n')[0]; } }, x = run(js), z = run(wa);
      stats.calls++; if (x[0] === '!') stats.stops++; else fine.push([a, x]); if (x !== z) wrong(at(w), `go(${a}) is ${x} on JavaScript, ${z} on WebAssembly`, src);
    }
    if (!both) return wa;
    const c = S.compile(`${src}let calls = split(text(read_file("calls") or new_bytes(0)), " ")\nfor i in 0..len(calls) / 4 { try { print(go(to_int(calls[i * 4]), to_int(calls[i * 4 + 1]), to_int(calls[i * 4 + 2]), to_int(calls[i * 4 + 3]))) } else { print("no") } }\n`, { wasm: false }), r = c.errors.length ? { reason: `line ${c.errors[0].line}: ${c.errors[0].message}` } : S.nativeReport(c.ast);
    if (!r.ok) { wrong(name, `not native: ${r.reason}`, src); return wa; } buildNative(S, r, exe, mem ? { portable: true, check: true } : {});
    fs.writeFileSync(path.join(dir, 'calls'), fine.map(([a]) => a.join(' ')).join(' ')); const got = start().split('\n'); let shown = 0; fine.forEach(([a, x], i) => { if (got[i] !== x && shown++ < 1) wrong(at(a[0]), `go(${a}) is ${x} on JavaScript, ${got[i]} natively`, src); });
    if (got.length > Math.max(fine.length, 1)) wrong(name, `natively it also says ${got.slice(fine.length).join(' / ').slice(0, 300)}`, src); return wa;
  }
  const cases = CASES.filter(([what]) => !only || only.test(what)).map(([what, grow, body, more = '', hands = '', firms = 0]) => ({ what, grow, body, more, hands, firms })), as = (s, k, i) => [...k.more.matchAll(/\bfn (\w+)/g)].reduce((t, [, n]) => t.replace(new RegExp(`\\b${n}\\(`, 'g'), `${n}_${i}(`), s);
  for (const old of [false, true]) {      // (native code has no `old`)
    const l = cases.filter((k) => /\bold\(/.test(k.more) === old); if (l.length) await some(l, native && !old);
  }
  async function some(cases, both) {
    const wa = await test('the cases', cases.map((k, i) => ({ body: as(k.body, k, i), more: as(k.more, k, i) })), cases.length * 30, cases.map((k) => k.what), both);
    const firms = cases.reduce((n, k) => n + k.firms, 0); if (wa && wa.wasm.growing && !process.env.FIELDS && (wa.wasm.firms || 0) !== firms) wrong('the cases', `${wa.wasm.firms || 0} functions with a copy that can't fail, and there should be ${firms}`, '');
    if (wa && wa.wasm.growing && !process.env.FIELDS && !process.env.TOP) cases.forEach((k, i) => {
      const got = wa.wasm.growing.filter((g) => g.startsWith(`f${i}: `)).map((g) => g.slice(`f${i}: `.length)).sort().join(' '), want = k.grow.replace(/p\.(l|r)/g, '$1'); if (got !== want) wrong(`case "${k.what}"`, `the loops keep ${got || 'nothing'} in registers, and should ${want || 'nothing'}`, k.body);
      if (k.hands) { const said = k.hands.split('; ').map((h) => h.split(': ')).filter(([n, l]) => (wa.wasm.hands[`${n}_${i}`] || []).join(', ') !== l).map(([n, l]) => `${n} is handed ${(wa.wasm.hands[`${n}_${i}`] || []).join(', ')}, and should be ${l}`); if (said.length) wrong(`case "${k.what}"`, said.join('; '), k.body); }
      if (wa.wasm.skipped.length) wrong('the cases', `not in WebAssembly: ${wa.wasm.skipped.map((s) => `${s.name}, ${s.reason}`).join('; ')}`, '');
    });
  }
  if (!only || only.test('mixtures')) {
    const v8 = require('v8'), flags = (...l) => l.forEach((f) => v8.setFlagsFromString(f)); let shown = 0; flags('--no-wasm-tier-up');
    for (let m = 0; m < 32; m++) {
      const src = MIXED(m); flags(`--wasm-tier-mask-for-testing=${m}`); const js = await S.load(src, { wasm: false }), wa = await S.load(src, { wasm: 'always' });
      for (let n = 0; n < 12; n++) { const x = js.fns.go(n); let y; try { y = wa.fns.go(n); } catch (e) { y = e.message; } if (x !== y && shown++ < 1) wrong(`the mixture ${m.toString(2).padStart(5, '0')} of V8's compilers`, `go(${n}) is ${x} on JavaScript, ${y} on WebAssembly`, src); }
    }
    flags('--wasm-tier-up', '--wasm-tier-mask-for-testing=0');
  }
  let made = 0; while (made < N && stats.invalid < 20 + 9 * N) { const at = `seed ${seed}`; if (await test(at, [program(), program()], 60)) made++; }
  fs.rmSync(dir, { recursive: true }); if (process.env.WHY) console.log(why);
  console.log(`push: ${cases.length} cases and ${made} random programs, ${stats.grow} lists in registers, ${stats.less} functions handed less than all, ${stats.web} functions in WebAssembly and ${stats.js} not, ${stats.stops} of ${stats.calls} calls stop, ${stats.invalid} not programs, ${bad} wrong`);
  process.exitCode = bad || made < N ? 1 : 0;
})();
