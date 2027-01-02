// Loops over whole numbers that run a stretch of rounds at a time without looking after their sums (stretch.js): as long as the numbers are small.
// Here they're small, or right at the limits the compiler worked out, or one in a thousand is far too large. A loop has to give the same
// answer whichever it is, and stop with an overflow in the same line as JavaScript does.
//   node tests/stretch_fuzz.js [programs] [seed]        0 programs: only the cases. NATIVE=0 leaves native out; SPROUT=folder tests the compiler in another folder; FIRST=1 ends with the first wrong answer;
//   PART=0/4 does the first of four parts of the cases, ONLY='bits|dividing' those that have one of these in their name
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), home = process.env.SPROUT || path.join(__dirname, '..');
const S = require(path.join(home, 'src/load.js')), { buildNative } = require(path.join(home, 'src/native.js'));
const N = +(process.argv[2] || 40); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)], one = (a) => { const f = pick(a); return typeof f === 'function' ? f() : f; };
const TOP = 9223372036854775807n, SAFE = 2n ** 53n - 1n;

// Every function gets two lists and two numbers. make(n, how, seed, m): n numbers. how: 0 small ones, 1 the same with a single m among them,
// 2 all of them m, -m or next to one of those, 3 ones and zeros, 4 anything up to m, 5 small ones with a few times m among them,
// 6 all of them m or m - 1, 7 all -m or 1 - m, 8 small ones with m first, 9 with m last, 10 half of them small and then like 6, 11 like 7
const HEAD = `struct P { x: int, y: int, f: float }
fn make(n: int, how: int, seed: int, m: int) -> [int] {
  let xs: [int] = []
  var q = seed % 1000000 + 1
  for i in 0..n {
    q = (q * 16807) % 2147483647
    let e = q / 1000 % 7
    push(xs, if how == 0 || how == 1 { q % 2001 - 1000 } else if how == 2 { if e == 0 { m } else if e == 1 { 0 - m } else if e == 2 { m - 1 } else if e == 3 { 1 - m } else if e == 4 { 0 - m / 2 } else if e == 5 { m / 2 } else if m == 9223372036854775807 { 0 - m - 1 } else { 0 - m } } else if how == 3 { q / 7 % 2 } else if how == 5 { if q / 7 % 60 == 0 { m } else { q % 2001 - 1000 } } else if how == 6 || (how == 10 && i * 2 >= n) { m - q / 7 % 2 } else if how == 7 || (how == 11 && i * 2 >= n) { q / 7 % 2 - m } else if how >= 10 { q % 2001 - 1000 } else if how == 8 || how == 9 { if i == (if how == 8 { 0 } else { n - 1 }) { m } else { q % 2001 - 1000 } } else { (q % (if m > 0 { m } else { 1 - m })) or 0 })
  }
  if how == 1 && n > 0 { try { xs[q % n] = m } else { } }
  xs
}
fn points(xs: [int], ys: [int]) -> [P] { let ps: [P] = []; for i in 0..len(xs) { push(ps, P{x: xs[i] or 0, y: ys[i] or 0, f: float(xs[i] or 0)}) }; ps }
fn sum(zs: [int]) -> int { var h = 7; for z in zs { h = (h * 31 + z % 1000003) % 1000000007 }; h }
fn odd(xs: [int]) -> [float] { let fs: [float] = []; for x in xs { let q = x % 7; push(fs, if q == 0 { 0.0 } else if q == 1 { -0.0 } else if q == 2 { 0.0 / 0.0 } else if q == 3 { 1.0 / 0.0 } else if q == -3 { -1.0 / 0.0 } else { float(x % 5) }) }; fs }
fn told(fs: [float]) -> int { var h = 7; for f in fs { h = (h * 31 + if f != f { 1 } else if f == 0.0 { if 1.0 / f < 0.0 { 2 } else { 3 } } else if f > 1000.0 { 4 } else if f < -1000.0 { 5 } else { int(f * 2.0) + 50 }) % 1000000007 }; h }
`;
const F = (name, body) => `fn ${name}(xs: [int], ys: [int], a: int, b: int) -> int { ${body} }`;
// ---- one for each rule: [what it's about, functions] ----
const CASES = [
  ['adding up', [F('f', 'var t = 0; for x in xs { t += x }; t'), F('g', 'var t = a; for x in xs { t -= x }; t'), F('h', 'var t = b; for i in 0..len(xs) { t += (xs[i] or 0) * (ys[i] or 0) }; t'), F('k', 'var t = 0; for x in xs { t += x * x * x - x * 7 + 2 }; t')]],
  ['counting', [F('f', 'var t = a; for x in xs { if x > b { t += 1 } }; t'), F('g', 'var t = a; var u = b; for x in xs { if x % 2 == 0 { t += 1 } else { u -= 1 } }; t / 3 + u / 5'), F('h', 'var t = 0; for x in xs { if x >= a && x < b { t += x } }; t'), F('k', 'var t = a; for x in xs { if x > 0 || x < b { t += 3 } }; t')]],
  ['what the round makes of it first', [F('f', 'var t = 0; for x in xs { let d = x * 3; if d < 0 { t += 0 - d } else { t += d } }; t'), F('g', 'var t = 0; for x in xs { var d = x; if d < 0 { d = -d }; d += 5; t += d * 2 }; t'), F('h', 'var t = 0; for i in 1..len(xs) { let d = (xs[i] or 0) - (xs[i - 1] or 0); t += if d < 0 { 0 - d } else { d } }; t'), F('k', 'var t = 0; for x in xs { let d = if x < 0 { x * 5 } else { x }; let e = d - 3; t += e }; t')]],
  ['the smallest and the largest', [F('f', 'var m = 0; var t = 0; for x in xs { m = max(m, x + 1); t += 1 }; m / 2 + t'), F('g', 'var m = 1000; var t = 0; for x in xs { let d = x - 5; if d < m { m = d }; t += d }; m / 2 + t / 3'), F('h', 'var m = a; var t = 0; for x in xs { m = min(x * 2, m); t = t + x }; m / 2 + t / 3')]],
  ['one adds up what the other adds up', [F('f', 'var t = a; var u = 0; for x in xs { t += x; u += t }; t / 3 + u / 5'), F('g', 'var t = 0; var u = 0; var v = 0; for x in xs { t += x; u += t; v += u }; v'), F('h', 'var t = 0; var best = 0; for x in xs { t = max(t + x, x); best = max(best, t) }; best')]],
  ['it goes round in a circle', [F('f', 'var t = a; var u = b; for x in xs { let s = t; t = u + x; u = s + 1 }; t / 3 + u / 5'), F('g', 'var t = a % 1000 + 1; var n = 0; for x in xs { t = t * 2; n += x; if t > 1000000 { t = 1 } }; t + n'), F('h', 'var t = a; for x in xs { t = (t * 31 + x) % 1000003 }; t'), F('k', 'var t = a; var n = 0; for x in xs { t = t / 2 + x; n += t }; t / 3 + n')]],
  ['numbers from outside', [F('f', 'var t = 0; for x in xs { t += x * a }; t'), F('g', 'var t = 0; for i in a..b { t += i * 3 }; t'), F('h', 'var t = 0; for i in a..b { if i % 3 == 1 { t += i - a } }; t'), F('k', 'var t = 0; for x in xs { t += x - a + b }; t'), F('m', 'var t = 0; let k = a * 2; for x in xs { t += if x > k { k } else { 1 } }; t'),
    F('n', 'var t = 0; for i in a..b { t += i * i % 1000 }; t'), F('o', 'var t = 0; for i in a..b { if i * 5000 < 0 { t += 1 } }; t')]],
  ['the place is part of the sum', [F('f', 'var t = 0; for i in 0..len(xs) { t += i * (xs[i] or 0) }; t'), F('g', 'var t = 0; for i in 0..len(xs) { t += i - (xs[i] or 0) }; t'), F('h', 'var t = 0; for i in 0..len(xs) - 1 { t += (xs[i + 1] or 0) - (xs[i] or 0) * 2 }; t')]],
  ['writing to another list', [F('f', 'let zs = array(len(xs), 5); for i in 0..len(xs) { try { zs[i] = (xs[i] or 0) * 3 + 1 } else { } }; sum(zs)'), F('g', 'let zs = array(len(xs), 5); for i in 0..len(xs) { try { zs[i] = (xs[i] or 0) - (ys[i] or 0) } else { } }; sum(zs)'),
    F('h', 'let zs = array(len(xs), 5); var t = 0; for i in 0..len(xs) { try { t += xs[i]; zs[i] = t } else { } }; sum(zs) + t'), F('k', 'let zs = array(len(xs), 5); for i in 0..len(xs) { try { let x = xs[i]; zs[i] = if x > a { x * 2 } else { x + 1 } } else { } }; sum(zs)')]],
  ['writing only sometimes', [F('f', 'let zs = array(len(xs), 5); for i in 0..len(xs) { try { let x = xs[i]; if x > 0 { zs[i] = x * 3 } } else { } }; sum(zs)'), F('g', 'let zs = array(len(xs), 5); for i in 0..len(xs) { try { let d = xs[i] * 3; if d > 0 { zs[i] = d } } else { } }; sum(zs)'),
    F('h', 'let zs = array(len(xs), 5); for i in 0..len(xs) { let d = (xs[i] or 0) * 1000; if d < 0 { continue }; try { zs[i] = i } else { } }; sum(zs)'), F('k', 'let zs = array(len(xs), 5); var t = 0; for i in 0..len(xs) { try { let d = xs[i] * xs[i]; if d < 0 { zs[i] = 1 }; t += d } else { } }; sum(zs) + t'),
    F('m', 'let zs = array(len(xs), 5); var t = 0; for i in 0..len(xs) { try { t += xs[i] * 5; let y = if t < 0 { zs[i] = 1; 3 } else { 4 }; t += y } else { } }; sum(zs) + t')]],
  ['the list it reads is the one it writes to', [F('f', 'for i in 0..len(xs) { try { xs[i] = xs[i] * 3 } else { } }; sum(xs)'), F('g', 'let zs = xs; for i in 0..len(xs) { try { zs[i] = xs[i] * 3 } else { } }; sum(xs)'), F('h', 'let zs = xs; for i in 1..len(xs) { try { zs[i - 1] = xs[i] * 3 } else { } }; sum(xs)'),
    F('k', 'let zs = xs; var i = 0; for x in xs { try { zs[i] = x * 3 + 1 } else { }; i += 1 }; sum(xs)'), F('m', 'let zs = if a % 2 == 0 { xs } else { array(len(xs), 1) }; for i in 1..len(xs) { try { zs[i] = xs[i - 1] + 7 } else { } }; sum(xs) + sum(zs)')]],
  ['what fails later is put back', [F('put', 'let zs = array(len(xs), 5); try { for i in 0..len(xs) { zs[i] = xs[i] * 3 }; if b % 2 == 0 { fail }; zs[0] = 1 } else { }; sum(zs)'), F('low', 'var t = a; try { for x in xs { t += x }; if b % 2 == 0 { fail } } else { t = t / 2 }; t'),
    'fn all(xs: [int], zs: [int], a: int) -> int <fails> { for i in 0..len(xs) { zs[i] = xs[i] + a }; if a % 2 == 0 { fail }; 1 }', F('g', 'let zs = array(len(xs), 5); let r = all(xs, zs, b) or 0; sum(zs) + r')]],
  ['globals', ['var total = 0', 'var most = 0', F('f', 'total = a; for x in xs { total += x }; total'), F('g', 'total = 0; most = b; for x in xs { let d = x * 2; if d > most { most = d }; total += 1 }; total + most / 2'), F('h', 'total = 5; try { for x in xs { total += x * 2 }; if b % 2 == 0 { fail } } else { }; total')]],
  ['the last round there is', [F('f', 'var t = 0; let e = 9007199254740991; var i = e - len(xs); while i <= e { t += i % 10; i += 1 }; i'), F('g', 'if f(xs, ys, a, b) == 9007199254740992 { 1 } else { 0 }'), F('h', 'var t = 0; let e = 9007199254740991; var i = e - len(xs); while i < e { t += i % 10; i += 1 }; t + i % 1000'),
    F('k', 'if m(xs, ys, a, b) == 9223372036854775807 { 1 } else { 0 }'), F('m', 'var t = 0; let e = 9223372036854775806; var i = e - len(xs); while i <= e { t += i % 10; i += 1 }; i'),
    F('n', 'var t = 0; let e = 9007199254740991; var i = e - len(xs); while i <= e { t += 1; i += 1 }; i'), F('o', 'if n(xs, ys, a, b) == 9007199254740992 { 1 } else { 0 }')]],
  ['a place that is only there when a sum says so', [F('f', 'var t = 0; try { for j in 0..3 { let c = ys[j] % 40; for i in 0..len(xs) { if i + c >= 0 && i + c < len(xs) { t += xs[i + c] } } } } else { return -1 }; t'),
    F('g', 'var t = 0; let zs = array(len(ys), 0); try { for j in 0..len(ys) { let c = ys[j] % 40; zs[j] = c; ys[j] += 1; for i in 0..len(xs) { let k = i + c; if !(k < 0 || k >= len(xs)) { t += xs[k] } } } } else { return -1 }; t + sum(zs)'),
    F('h', 'var t = 0; let zs = array(len(ys), 0); try { for j in 0..len(ys) { let c = ys[j] % 40; zs[j] = c; ys[j] += 1; for i in 0..len(xs) { let k = i + c; if k < 0 || k >= len(xs) { continue }; t += xs[k] } } } else { return -1 }; t + sum(zs)')]],
  ['with while', [F('f', 'var t = 0; var i = 0; while i < len(xs) { t += xs[i] or 0; i += 1 }; t + i'), F('g', 'var t = 0; var i = a; while i <= b { t += i * 2; i += 1 }; t + i'), F('h', 'var t = 0; var i = 0; let n = len(xs) - 1; while i < n { if (xs[i] or 0) < (xs[i + 1] or 0) { t += 1 }; i += 1 }; t * 10 + i'),
    F('k', 'var t = 0; var i = 0; while i < len(xs) { let x = xs[i] or 0; i += 1; if x % 2 == 0 { continue }; t += x }; t + i'), F('m', 'var t = 0; var i = 0; var n = len(xs); while i < n { t += xs[i] or 0; if t % 5 == 0 { n -= 1 }; i += 1 }; t + i'), F('n', 'var t = 0; var i = 0; while i < len(xs) * 1 + 0 { t += i * a; i += 1 }; t + i')]],
  ['with while: not one after the other', [F('f', 'var t = 0; var i = 0; while i < len(xs) { t += xs[i] or 0; i += 2 }; t + i'), F('g', 'var t = 0; var i = 0; while i < len(xs) - i { t += xs[i] or 0; i += 1 }; t * 3 + i'), F('h', 'var t = 0; var i = 0; while i < len(xs) { let x = xs[i] or 0; if x % 4 == 1 { i += 3 }; t += x; i += 1 }; t * 3 + i'),
    F('k', 'var t = 0; var n = 0; var i = 0; while i < len(xs) { n += 1; if n % 3 == 0 { continue }; t += (xs[i] or 0) + n; i += 1 }; t * 3 + n'), F('m', 'var t = 0; var n = 0; var i = 0; while i < len(xs) { if n % 3 == 0 { n += 1; continue }; n += 1; t += (xs[i] or 0) * n; i += 1 }; t * 3 + n')]],
  ['a contract for every round', [F('f', 'var t = a; for x in xs invariant t >= 0 - 1000000 { t += x * 2 }; t'), F('g', 'var t = 0; var i = 0; while i < len(xs) invariant t < 5000 { t += xs[i] or 0; i += 1 }; t')]],
  ['counting with a global', ['var at = 0', F('f', 'at = 0; var t = 0; try { while at < len(xs) { t += xs[at] or 0; at += 1 }; if b % 2 == 0 { fail } } else { }; t * 3 + at'), F('g', 'at = 5; var t = 0; try { while at < len(xs) { t += (xs[at] or 0) * 2; at += 1 }; if len(xs) % 2 == 0 { fail } } else { t = 1 }; t / 3 + at')]],
  ['going on with the next one', [F('f', 'var t = 0; for x in xs { if x < 0 { continue }; t += x * 2 }; t'), F('g', 'var t = 0; var n = 0; for x in xs { let d = x * 9; if d > 100 { n += 1; continue }; t += if d < 0 { continue; 1 } else { d } }; t + n')]],
  ['numbers with a point, and yes and no', [F('f', 'let ps = points(xs, ys); var n = a; for p in ps { if p.f > 0.5 { n += 1 } }; n'), F('g', 'let bs = array(len(xs), false); for i in 0..len(xs) { try { bs[i] = xs[i] * 2 > a } else { } }; var n = 0; for b in bs { if b { n += 3 } }; n'), F('h', 'var any = false; var t = 0; for x in xs { if x * 2 == 6 { any = true }; t += x }; t + (if any { 1 } else { 0 })'),
    F('k', 'let fs: [float] = array(len(xs), 0.5); var t = 0; for i in 0..len(xs) { try { fs[i] = float(xs[i] * 3) / 2.0; t += 1 } else { } }; var s = 0.0; for f in fs { s += f }; int(s / 1000.0) + t')]],
  ['fields', [F('f', 'let ps = points(xs, ys); var t = 0; for p in ps { t += p.x * p.y }; t'), F('g', 'let ps = points(xs, ys); var t = 0; for i in 0..len(ps) { try { t += ps[i].x - ps[i].y } else { } }; t'), F('h', 'let ps = points(xs, ys); var t = 0; for i in 0..len(ps) { try { let p = ps[i]; if p.x > p.y { t += p.x } } else { } }; t'),
    F('k', 'var p = P{x: a, y: b, f: 0.5}; var t = 0; for x in xs { t += x * p.x }; t'), F('m', 'var p = P{x: a, y: b, f: 0.5}; for x in xs { p.x += x }; p.x')]],
  ['bytes', [F('f', 'let bs = new_bytes(len(xs)); for i in 0..len(xs) { try { bs[i] = (xs[i] % 200 + 200) % 200 } else { } }; var t = a; for b in bs { t += b * 3 }; t')]],
  ['a place that a wrong sum leads to', [F('f', 'var t = 0; let n = len(xs); for i in 0..n { let k = (xs[i] or 0) * 4; if k >= 0 && k < n { t += xs[k] or 0 } }; t'), F('g', 'var t = 0; let n = len(xs); if n > 0 { for i in 0..n { try { let k = (xs[i] * 4 % n + n) % n; t += ys[k] } else { } } }; t'), F('h', 'let c = array(10, 0); for x in xs { try { let k = (x * 4 % 10 + 10) % 10; c[k] = c[k] + 1 } else { } }; sum(c)')]],
  ['a place that a condition with a wrong sum leads to', [F('f', 'var t = 0; let n = len(ys); for x in xs { let e = x + 1099511627776; if x >= 0 && e < n + 1099511627776 { t += (ys[x] or 0) * 3 } }; t'), F('g', 'var t = 0; let n = len(ys); for x in xs { let e = x * 4; if x < 0 || e >= n * 4 { continue }; t += (ys[x] or 0) * 3 }; t'),
    F('h', 'var t = 0; let n = len(ys); for x in xs { t += if x < 0 { 1 } else if x + 9000000000000000000 < n + 9000000000000000000 { (ys[x] or 0) * 3 } else { 5 } }; t'), F('k', 'var t = 0; let n = len(ys); for x in xs { if x >= 0 && x < n { t += (ys[x] or 0) * 3 } }; t'),
    F('m', 'var t = 0; let n = len(ys); for i in 0..len(xs) { try { let d = xs[i] * 8; if d >= 0 && d < n && i < n { t += ys[i] * 5 } } else { } }; t'), F('n', 'var t = 0; let n = len(ys); for x in xs { let e = x + 4000000000000000000; if x >= 0 && (e < n + 4000000000000000000 && (ys[x] or 0) > 1) { t += 2 } }; t')]],
  ['a place some way from the counter', [F('f', 'var t = 0; for i in 0..len(xs) { t += (xs[i + a] or 1) * 3 }; t'), F('g', 'var t = 0; for i in 0..len(xs) { t += (xs[i - 1] or 5) * 2 - (xs[i + 2] or 9) }; t'), F('h', 'var t = 0; for i in 0..len(xs) { t += (xs[i + a - b] or 1) * 3 }; t'), F('k', 'var t = 0; let p = a % 9; for i in 0..len(xs) { let j = i + p; let k = j - 3; t += (xs[k] or 7) * 3 + (ys[p] or 2) }; t'),
    F('m', 'var t = 0; let p = a % 100; let q = b % 100; for i in 0..len(xs) { t += (xs[i + p * q] or 1) * 3 }; t'), F('n', 'var t = 0; for i in 0..len(xs) { t += (xs[i + len(ys) - 10] or 1) * 3 }; t'), F('o', 'var t = 0; for i in 0..len(xs) { t += (xs[i + a * b] or 1) * 3 }; t'), F('p', 'var t = 0; for i in a..b { t += (xs[i] or 1) * 3 }; t'),
    F('q', 'var t = 0; for i in 0..200 { if i < len(xs) { t += (xs[i] or 1) * 3 } }; t'), F('r', 'var t = 0; for i in 9223372036854775000..9223372036854775700 { let j = i + a; if j < 100 { t += (xs[j] or 1) * 3 } }; t'), F('s', 'var t = 0; for i in 9223372036854775000..9223372036854775700 { let j = i + a; if j >= 0 && j < len(xs) { t += (xs[j] or 1) * 3 } }; t'), F('u', 'var t = 0; for i in a..b { let j = i - a; if j >= 0 && j < len(xs) { t += (xs[j] or 1) * 3 } }; t')]],
  ['a place in a list that is written to, some way from the counter', [F('f', 'let zs = array(len(xs), 5); let p = a % 9; for i in 0..len(xs) { try { zs[i + p] = xs[i] * 3 } else { } }; sum(zs)'), F('g', 'let zs = array(len(xs), 5); for i in 0..len(xs) { try { zs[i + a] = xs[i] * 3 } else { try { zs[0] = i } else { } } }; sum(zs)'),
    F('h', 'let zs = array(len(xs), 5); for i in 0..len(xs) { try { zs[i - 1] = xs[i] * 3; zs[i] = 4 } else { } }; sum(zs)'), F('k', 'let zs = array(len(xs), 5); let p = b % 9; for i in 0..len(xs) { try { zs[p] = xs[i] * 3 } else { } }; sum(zs)')]],
  ['the place it reads is the one it writes to', [F('f', 'for i in 0..len(xs) { try { xs[i] += a; xs[i] = xs[i] * 3 } else { } }; sum(xs)'), F('g', 'var t = 0; for i in 0..len(xs) { try { xs[i] = xs[i] * 1000; t += xs[i] } else { } }; sum(xs) + t / 3'), F('h', 'var t = 0; for i in 0..len(xs) { try { if xs[i] > 0 { xs[i] = xs[i] * 3000 }; t += xs[i] * 2 } else { } }; sum(xs) + t / 3'),
    F('k', 'for i in 0..len(xs) { try { xs[i] -= ys[i] * 2 } else { } }; sum(xs)'), F('m', 'let p = a % 5; for i in 0..len(xs) { try { xs[i + p] = (if xs[i + p] % 2 == 0 { xs[i + p] / 2 } else { xs[i + p] * 3 + 1 }) } else { } }; sum(xs)'), F('n', 'let zs = array(len(xs), 5); for i in 0..len(xs) { try { zs[i] = xs[i] * 5; let k = zs[i]; if k >= 0 && k < len(ys) { zs[i] = ys[k] } } else { } }; sum(zs)'),
    F('o', 'var t = 0; for r in 0..4 { for i in 0..len(xs) { try { xs[i] = xs[i] * 7 + r; if i % 3 == 0 { continue }; t += xs[i] } else { } } }; sum(xs) + t / 3'), F('p', 'for i in 0..len(ys) { try { if i < len(xs) { xs[i] = xs[i] * 3 } } else { } }; sum(xs)')]],
  ['what to do when a place is not there', [F('f', 'var t = 0; for i in 0..len(xs) { try { t += xs[i + 1] * 2 } else { t -= 7 } }; t'), F('g', 'var t = 0; for i in 0..len(xs) { if (xs[i] or 0) > 0 && (xs[i + 3] or 9) > 3 { t += 2 } else { t += 5 } }; t'), F('h', 'var t = 0; for i in 0..len(xs) { t += try { let d = xs[i + 2]; d * 3 } else { 4 } }; t'), F('k', 'var t = 0; for i in 0..len(xs) { if xs[i + 1] > 3 { t += 2 } else { t += 5 } }; t')]],
  ['the end moves with the counter', [F('f', 'var t = 0; var i = 0; while i < 1000 - i { t += i * a; i += 1 }; t + i'), F('g', 'var t = 0; var i = b % 100; while i <= 9223372036854775807 - i { t += i * a; i += 1; if i > 50 { i = 9223372036854775000 } }; t + i % 1000')]],
  ['up to the very last number', [F('f', 'var t = 0; var i = 9223372036854775000; while i <= 9223372036854775807 { t += i % 10 + a % 3; i += 1 }; t'), F('g', 'var t = 0; for i in 9223372036854775000..9223372036854775807 { t += i % 10 + a % 3 }; t'), F('h', 'var t = 0; for i in 9223372036854775000..9223372036854775807 { t += i - a }; t')]],
  ['one loop in another', [F('f', 'var t = 0; for r in 0..5 { for x in xs { t += x * r } }; t'), F('g', 'let zs = array(len(xs), 0); for r in 0..3 { for i in 0..len(xs) { try { zs[i] = (xs[i] or 0) + r * a } else { } } }; sum(zs)'), F('h', 'var t = 0; let n = min(len(xs), 40); for i in 0..n { for j in i..n { let d = (xs[i] or 0) - (xs[j] or 0); if d > 3 { t += d } } }; t')]],
  ['wrapping on purpose', [F('f', 'var t = 0; for x in xs { let d = wrap_mul(x, 4611686018427387905) % 1000; t += d }; t'), F('g', 'var t = 0; for x in xs { t += (x & 255) * 3 - (x >> 2) + (x ^ a) }; t')]],
  ['a minus in front', [F('f', 'var t = 0; for x in xs { t += -x }; t'), F('g', 'var t = 0; for x in xs { let d = -(x % 1000); t += -d * 2 }; t'), F('h', 'var m = 0; for x in xs { if -x > m { m = -x } }; m / 2'), F('k', 'var m = 0; for x in xs { m = max(m, -x) }; m / 2')]],
  ['a name for what is in a place', [F('f', 'var t = 0; for i in 0..len(xs) { if let v = xs[i] { t += v * 3 } }; t'), F('g', 'var t = 0; for i in 0..len(xs) { t += if let v = xs[i] { v * 3 } else { 5 } }; t')]],
  ['dividing by something that can be 0', [F('f', 'var t = 0; for x in xs { try { t += x / b } else { t -= 1 } }; t'), F('g', 'var t = 0; for x in xs { try { t += x % a * 5 } else { t -= 1 } }; t')]],
  ['a place that is only sometimes there', [F('f', 'var t = 0; for i in 0..len(xs) { try { t += ys[xs[i]] * 2 } else { t -= 7 } }; t'), F('g', 'var t = 0; for x in xs { t += (ys[x] or 5) * 3 }; t'), F('h', 'var t = 0; for x in xs { if (ys[x] or 0) > 1 { t += x * 2 } }; t')]],
  ['a place under a condition with a wrong sum, inside a value', [F('f', 'var t = 0; let n = len(ys); for x in xs { t += if x < 0 { 1 } else if x + 1099511627776 < n + 1099511627776 { (ys[x] or 0) * 3 } else { 5 } }; t'),
    F('g', 'var t = 0; let n = len(ys); for x in xs { let e = x + 1099511627776; if x >= 0 && (e < n + 1099511627776 && (ys[x] or 0) > 1) { t += 2 } }; t'), F('h', 'var t = 0; let n = len(ys); for x in xs { let e = x + 1099511627776; if x < 0 || (e >= n + 1099511627776 || (ys[x] or 0) > 1) { t += 2 } }; t')]],
  ['a place that a variable leads to', [F('f', 'var t = 0; var k = 0; for i in 0..len(xs) { t += (xs[i + k] or 1) * 3; if i % 7 == 3 { k += 1 } }; t + k'), F('g', 'var t = 0; for i in 0..len(xs) { var j = i + 1; if (xs[i] or 0) > 0 { j = 0 }; t += (xs[j] or 1) * 3 }; t'), F('h', 'var t = 0; for i in 0..len(xs) { let j = i + a; let k = j - b; t += (xs[k] or 1) * 3 - (xs[j] or 2) }; t')]],
  ['a place that moves some other way', [F('f', 'var t = 0; for i in 0..len(xs) { t += (xs[len(xs) - 1 - i] or 1) * 3 }; t'), F('g', 'var t = 0; for i in 0..len(xs) { t += (xs[9 - i] or 1) * 3 }; t'), F('h', 'var t = 0; for i in 0..len(xs) { t += (xs[i + i] or 1) * 3 }; t'), F('k', 'var t = 0; for i in 0..len(xs) { t += (xs[1 + i] or 5) * 3 - (xs[a + i] or 2) }; t'), F('m', 'var t = 0; for i in 0..len(xs) { t += (xs[i * 1] or 5) * 3 - (xs[-i] or 2) }; t')]],
  ['places that are nearly the same', [F('f', 'let p = a % 5; let q = b % 5; var t = 0; for i in 0..len(xs) { t += (xs[i + p * q] or 1) * 3 - (xs[i + (p + q)] or 2) }; t'), F('g', 'var t = 0; for i in 0..len(xs) { t += (xs[i + 1] or 1) * 3 - (xs[i + 2] or 7) }; t'), F('h', 'var t = 0; for i in 0..len(xs) { t += (xs[i + 3] or 1) * 3 - (xs[3] or 2) }; t'), F('k', 'var t = 0; for i in 0..len(xs) { t += (xs[i + 1] or 1) * 3 - (ys[i + 1] or 2) + (xs[i - 1] or 3) }; t'), F('m', 'let p = a % 5; var t = 0; for i in 0..len(xs) { t += (xs[i + (p - 2)] or 1) * 3 - (xs[i + (2 - p)] or 2) }; t')]],
  ['a place that is only right after going wrong', [F('f', 'var t = 0; for i in 0..len(xs) { t += (xs[i + 9223372036854775807 + 9223372036854775807 + 2] or 1) * 3 }; t'), F('g', 'var t = 0; for i in 0..len(xs) { t += (xs[i + a * b - a * b] or 1) * 3 }; t'), F('h', 'var t = 0; for i in 0..len(xs) { t += (xs[i - 9223372036854775807 - 9223372036854775807 - 2] or 1) * 3 }; t')]],
  ['what leads to a place is set in more ways than one', [F('f', 'var t = 0; let n = len(ys); for x in xs { var k = x * 4; if x > 5 { k = k + 1 }; if k >= 0 && k < n { t += ys[k] or 0 } }; t'), F('g', 'var t = 0; var k = 0; let n = len(ys); for x in xs { k = x * 4; if k >= 0 && k < n { t += ys[k] or 0 } }; t + k % 9'), F('h', 'var t = 0; let n = len(ys); for x in xs { let k = -x; if k >= 0 && k < n { t += (ys[k] or 0) * 2 } }; t'),
    F('k', 'var t = 0; let n = len(ys); let zs = array(len(xs), 0); for i in 0..len(xs) { try { zs[i] = xs[i] * 4; let k = zs[i]; if k >= 0 && k < n { t += ys[k] } } else { } }; t')]],
  ['writing to the list it reads, one place on', [F('f', 'for i in 0..len(xs) - 1 { try { xs[i] = xs[i + 1] * 3 } else { } }; sum(xs)'), F('g', 'for i in 1..len(xs) { try { xs[i] = xs[i - 1] + xs[i] } else { } }; sum(xs)'), F('h', 'let n = len(xs); if n > 0 { for i in 0..n { try { let k = (ys[i] % n + n) % n; xs[i] = (xs[k] + 1) * 3 } else { } } }; sum(xs)'), F('k', 'for i in 0..len(xs) { try { xs[i] = xs[0] + xs[i] * 3 } else { } }; sum(xs)')]],
  ['the smallest number there is', [F('f', 'var m = 0; for x in xs { m = min(m, x) }; -m'), F('g', 'var m = 0; var t = 0; for x in xs { m = min(m, x); t += -m % 5 }; t'), F('h', 'var m = 0; for x in xs { if x < m { m = x } }; m / 2'), F('k', 'var m = INT_MAX; for x in xs { m = min(m, x) }; m / 2'), F('m', 'var m = INT_MIN; var k = 0; for x in xs { m = max(m, x / 3); k = max(k, 1 - x / 2) }; m / 2 + k / 2')]],
  ['dividing by what one over it is a little too small for', [F('f', 'var t = a; for x in xs { t += x / 49 - x / 103 + x % 98 }; t'), F('g', 'var t = a; for x in xs { let d = (x % 1000) * 107; t += d / 107 + d % 107 + x * 0 }; t'), F('h', 'var t = 0; for x in xs { let d = (x % 100000) * 49; if d / 49 == x % 100000 { t += 1 } }; t'),
    F('k', 'var t = 0; for x in xs { if x % 49 == 0 { t += 1 }; if x / 161 * 161 == x { t += 1000 } }; t')]],
  ['dividing', [F('f', 'var t = a; for x in xs { t += x / 3 - x / 7 + x / 1 }; t'), F('g', 'var t = a; for x in xs { t += x % 3 - x % 7 + x % 1 }; t'), F('h', 'var t = a; for x in xs { t += x / 8 - x / 1024 }; t'), F('k', 'var t = a; for x in xs { t += x % 8 - x % 1024 }; t'), F('m', 'var t = a; for x in xs { t += x / 1000003 * 5 + x % 1000003 }; t'), F('n', 'var t = a; for i in 0..len(xs) { t += i / 3 + i % 7 * 2 + i / 4 + i % 16 }; t'), F('o', 'var t = 0; for i in a..b { t += i / 3 + i % 7 * 2 + i / 4 + i % 16 }; t')]],
  ['is it even?', [F('f', 'var t = 0; for x in xs { if x % 2 == 1 { t += 1 }; if x % 4 == 3 { t += 10 }; if x % 4 != 3 { t += 100 } }; t'), F('g', 'var t = 0; for x in xs { if x % 4 == -3 { t += 1 }; if x % 4 == 0 { t += 10 }; if x % 4 != 0 { t += 100 }; if x % 4 == 5 { t += 1000 } }; t'), F('h', 'var t = 0; for x in xs { if x % 3 == 1 { t += 1 }; if x % 3 == -1 { t += 10 }; if x % 3 != 0 { t += 100 } }; t'), F('k', 'var t = 0; for x in xs { if x / 4 == 1 { t += 1 }; if x / 3 == 0 { t += 10 }; if x / 5 < x % 5 { t += 100 } }; t')]],
  ['without its sign', [F('f', 'var t = 0; for x in xs { t += if x < 0 { 0 - x } else { x } }; t'), F('g', 'var t = 0; for x in xs { t += if x > 5 { x } else { -x } }; t'), F('h', 'var t = 0; for i in 0..len(xs) { let d = (xs[i] or 0) - (ys[i] or 0); t += if d > 0 { d } else { -d } }; t'), F('k', 'var t = 0; for x in xs { t += if x < 0 { 0 } else { x }; t += if x < 9 { x } else { 0 }; t -= if x % 2 == 0 { -x } else { x } }; t'), F('m', 'var t = 0; for x in xs { t += if x < 0 { -x } else { x + 1 }; t += if x > 3 { x - 1 } else { -(x - 1) } }; t')]],
  ['times a number', [F('f', 'var t = 0; for x in xs { t += x * 3 + x * -5 }; t'), F('g', 'var t = 0; for x in xs { t += x * 255 - x * 1000003 }; t'), F('h', 'var t = 0; for x in xs { t += 7 * x - x * 8 + x * 1 + x * 0 }; t'), F('k', 'var t = 0; for x in xs { let d = x % 1000; t += d * d - d * 4095 + d * x }; t'), F('m', 'var t = 0; for x in xs { t += x * -1 + x * 2147483648 - x * -2147483649 }; t'), F('n', 'let zs = array(len(xs), 0); for i in 0..len(xs) { try { zs[i] = xs[i] * ys[i] } else { } }; sum(zs)')]],
  ['bits', [F('f', 'var t = 0; for x in xs { t += (x & 1023) + (4095 & x) }; t'), F('g', 'var t = 0; for x in xs { let d = x % 100000; t += (d ^ 77) + (d | 1024) + (d & -8) }; t'), F('h', 'var t = 0; for x in xs { let d = x % 1000; t += (d << 3) - (d >> 2) + (d << 30) }; t'), F('k', 'var t = 0; for x in xs { t += (x >> 1) + (x << 1) + (x & -2) }; t'), F('m', 'var t = 0; for i in 0..len(xs) { t += (i & 3) + (i >> 3) + (i ^ 5) }; t')]],
  ['bits, filled with zeros', [F('f', 'var t = 0; for x in xs { t += (x >>> 5) + (x >>> 31) }; t'), F('g', 'var t = 0; for x in xs { t += (x >>> 0) % 1024 + (x >>> 33) }; t'), F('h', 'var t = 0; for x in xs { t += x >>> 0 }; t'), F('k', 'var t = 0; for x in xs { if x >>> 31 == 1 { t += 1 }; if x >>> 0 > 3000000000 { t += 1000 }; t += (x ^ a) >>> 7 }; t'), F('m', 'var t = 0; for i in 0..len(xs) { t += (i >>> 3) + ((xs[i] or 0) * 4 >>> 1) }; t'), F('n', 'let zs = array(len(xs), 0); for i in 0..len(xs) { try { zs[i] = (xs[i] >>> 9) + (ys[i] >>> 1) } else { } }; sum(zs)')]],
  ['the smallest and the largest, with a point', [['f', 'min(fs[i], 2.0)'], ['g', 'max(-1.0, fs[i])'], ['h', 'min(fs[i], 0.0)'], ['k', 'min(fs[i], -0.0)'], ['m', 'min(-0.0, fs[i])'], ['p', 'max(fs[i], 0.0)'], ['q', 'max(0.0, fs[i])'], ['r', 'max(-0.0, fs[i])'], ['s', 'min(max(fs[i], -2.0), 2.0)'], ['t', 'max(min(fs[i], 0.0), -0.0)']]
    .map(([name, what]) => F(name, `let fs = odd(xs); let gs = array(len(xs), 0.5); for i in 0..len(xs) { try { gs[i] = ${what} } else { } }; told(gs)`))],
  ['numbers with a point made of whole ones', [F('f', 'let fs: [float] = array(len(xs), 0.5); for i in 0..len(xs) { try { fs[i] = 1.0 / float(xs[i] / 1000) } else { } }; var n = 0; for f in fs { if f < 0.0 { n += 1 }; if f > 1.0 { n += 1000 } }; n'), F('g', 'let fs: [float] = array(len(xs), 0.5); for i in 0..len(xs) { try { fs[i] = float(xs[i] * 0) * 2.0 + float(xs[i] % 10) } else { } }; var s = 0.0; for f in fs { s += f }; int(s) + (if str(fs) == "x" { 1 } else { len(str(fs)) })'),
    F('h', 'let ps = points(xs, ys); var n = 0; for p in ps { if p.f > p.x { n += 1 }; if p.f * 0.5 < p.y { n += 1000 } }; n'), F('k', 'let ps = points(xs, ys); var n = 0; for p in ps { let f = sqrt(abs(p.x)); if f > 20.0 && f * f <= max(p.f, 1000.0) { n += 1 }; if min(p.f, 0.5) == 0.5 { n += 1000 } }; n'), F('m', 'let ps = points(xs, ys); var n = 0; let c = float(a); for p in ps { if -p.f + c > 0.25 || p.f / 3.0 > c { n += 1 } }; n')]],
  ['going on in the middle of something', [F('f', 'var t = 0; var m = 0; for x in xs { t += if x < 0 { continue; 1 } else { x * 2 }; m = max(m, if x > 500 { continue; 1 } else { x }) }; t + m'), F('g', 'var t = 0; for x in xs { var d = 1; d = if x < 0 { continue; 1 } else { x }; d += 2; t += d }; t'), F('h', 'let zs = array(len(xs), 1); for i in 0..len(xs) { try { zs[i] = (if xs[i] < 0 { continue; 1 } else { xs[i] * 2 }) } else { } }; sum(zs)')]],
  ['the largest, but not of all', [F('f', 'var m = b % 1000; var k = 0; for x in xs { if x % 2 == 0 { m = max(m, x + 1) } else { k = min(k, x * 2) } }; m / 2 + k / 3'), F('g', 'var m = 0; for i in 0..len(xs) { let x = xs[i] or 0; if x > a { if x > m { m = x } } }; m / 2'), F('h', 'var m = 0; for x in xs { if x < a || x > b { continue }; if m < x { m = x } }; m / 2')]],
  ['yes or no', [F('f', 'var any = false; for x in xs { if x > a { any = true } }; var all = true; for x in xs { if x > b { all = false } }; (if any { 1 } else { 0 }) + (if all { 2 } else { 0 })'), F('g', 'var any = a > b; var n = 0; for x in xs { if x == a || x % 7 == 6 { any = true; n += 1 } }; n * 2 + (if any { 1 } else { 0 })'), F('h', 'var any = a > b; for x in xs { any = any }; if any { 1 } else { 0 }')]],
  ['what was written before it failed', [F('f', 'try { for i in 0..len(ys) { ys[i] = (xs[i + 1] or a) + 1 }; ys[len(ys)] = 1 } else { }; sum(ys)'), F('g', 'try { for i in 0..len(ys) { ys[i] = (xs[i + 2] or 1) - (xs[i] or 0) }; if a % 2 == 0 { fail } } else { }; sum(ys)'),
    F('h', 'for r in 0..3 { try { for i in 0..len(ys) { ys[i] += xs[i] or r; if i == b % 100 { fail } } } else { } }; sum(ys)')]],
  ['going on with a place that only a wrong sum lets through', [F('f', 'var t = 0; let n = len(ys); for v in xs { if v < 0 || v + 5 >= n { continue }; t += (ys[v] or 0) * 3 }; t'), F('g', 'var t = 0; let n = len(ys); for v in xs { if v < 0 { continue }; if v + 1 > n { continue }; t += (ys[v] or 0) * 3 }; t'),
    F('h', 'var t = 0; let n = len(ys); for v in xs { let e = v + 5; if v < 0 || e >= n { continue }; t += (ys[v] or 0) * 3 }; t'), F('k', 'var t = 0; let n = len(ys); for v in xs { if v >= 0 && v + 5 < n { t += (ys[v] or 0) * 3 } }; t'),
    F('m', 'var t = 0; let n = len(ys); if a >= 0 { for v in xs { if v >= 0 { let s = v + a; if s < n { t += (ys[s] or 0) * 3 } } } }; t'), F('n', 'var t = 0; let n = len(ys); for v in xs { var k = v; if v > 5 { k = v * 4 }; if k >= 0 && k < n { t += ys[k] or 0 } }; t')]],
  ['asking about a place that the round makes up', [F('f', 'var t = 0; let n = len(ys); for v in xs { if v >= 0 && v < n { if (ys[v] or 0) > a { t += 1 } } }; t'), F('g', 'var t = 0; let n = len(ys); for v in xs { if v < 0 || v >= n { continue }; if (ys[v] or 0) > a { t += 1 } }; t'),
    F('h', 'var t = 0; let n = len(ys); for i in 0..len(xs) { let v = (xs[i] or 0) & 63; if v < n { if (ys[v] or 0) > a { t += 1 } } }; t')]],
  ['the list ends long before the loop does', [F('f', 'var t = 0; let n = if a == 3 { 9000000 } else { len(xs) + 5 }; for i in 0..n { var d = 0; if i < len(xs) && b > 0 { d = xs[i] or 0 }; if i >= len(xs) { continue }; t += d + (xs[i] or 0) }; t'),
    F('g', 'var t = 0; let n = if a == 3 { 9000000 } else { len(xs) + 5 }; for i in 0..n { let d = if i < len(xs) { xs[i] or 0 } else { 0 }; if i >= len(xs) { continue }; t += d + (xs[i] or 0) }; t')]],
  ['an if in an if, and what else', [F('f', 'var t = 0; for x in xs { if x > 0 { if x % 2 == 0 { t += 3 } else { t += x } } }; t'), F('g', 'var n = 0; var k = 0; for x in xs { if x > a { if x < b { n += 1 } else { k += x } } else { if x < 0 { n += 5 } else { k += 7 } } }; n * 3 + k'),
    F('h', 'var t = 0; for x in xs { var d = 1; if x > 0 { if x > 100 { d = 2 } else { d = x } }; t += d * 3 }; t'), F('k', 'var t = 0; for x in xs { var d = 1; if x > 0 { d = 5 } else { if x < a { d = 2 } else if x % 3 == 0 { d = 7 } }; t += d }; t'), F('m', 'var t = 0; for x in xs { var d = x % 1000; if x > 0 { d *= 3 } else { d -= 2 }; t += d }; t')]],
  ['reading anywhere in the list it writes to', [F('f', 'let n = len(ys); for i in 0..n { let v = xs[i] or 0; if v >= 0 && v < n { try { ys[i] = ys[v] + 1000 } else { } } }; sum(ys)'), F('g', 'let n = len(ys); for i in 0..n { let v = xs[i] or 0; if v >= 0 && v < n { try { ys[i] += xs[v] } else { } } }; sum(ys)'),
    F('h', 'let n = len(xs); for i in 0..n { let v = ys[i] or 0; if v >= 0 && v < n { try { xs[i] = xs[i] + ys[i] * 3 + (ys[v] or 0) } else { } } }; sum(xs)'),
    F('k', 'let n = len(ys); let zs = array(n, 5); for i in 0..n { let v = i * 7 % 64; if v < n { try { zs[i] += ys[v] * 3 } else { } } }; sum(zs)'), F('m', 'let n = len(ys); for i in 0..len(xs) { try { let v = xs[i] & 63; if v < n { xs[i] = xs[i] + ys[v] * 3 } } else { } }; sum(xs)')]],
  ['it adds up what it has added up', [F('f', 'var t = a; for x in xs { t += t + x % 3 }; t'), F('g', 'var t = a; var u = b; for x in xs { t += u; u += t; if u > 1000000000000 { u = x % 5 } }; t / 3 + u'), F('h', 'var t = 1; var u = 1; for x in xs { let s = t + u; t = u; u = s - x % 2 }; t / 3 + u / 5')]],
  ['wrapping, and then not', [F('f', 'var t = 0; for x in xs { let q = wrap_mul(x, b); if q + 7 > a { t += 1 } }; t'), F('g', 'var t = 0; for x in xs { let q = wrap_add(x, b); t += if q - 9 < 0 { 1 } else { 2 } }; t'), F('h', 'var t = 0; for x in xs { t += wrap_sub(x, b) / 4 }; t')]],
  ['adding up before going on', [F('f', 'var t = 0; var u = 0; for x in xs { if x % 2 != 0 { t += x; continue }; u += 1 }; t + u'), F('g', 'var t = 0; var u = a; for x in xs { t = t + 1; if x > 0 { u = u + x * 2; continue }; t += 1 }; t + u / 3')]],
  ['one list under two names', ['fn up(xs: [int], ys: [int], a: int) { for i in 0..len(xs) { try { ys[i] = xs[i] * 3 + a } else { } } }', F('k', 'up(xs, xs, b % 9); sum(xs)'), F('m', 'let zs = array(len(xs), 5); for i in 0..len(xs) { try { zs[i] = xs[i] } else { } }; let ws = zs; for i in 0..len(xs) { try { ws[i] = zs[i] * 3 + a } else { } }; sum(zs)'),
    F('n', 'let zs = array(len(xs), 5); for i in 0..len(xs) { try { zs[i] = xs[i] } else { } }; var ws = array(len(xs), 5); if a % 2 == 0 { ws = zs }; for i in 0..len(xs) { try { ws[i] = zs[i] * 3 + a } else { } }; sum(zs) + sum(ws)'), 'fn two(xs: [int], ys: [int], a: int) -> int { for i in 0..len(xs) - 1 { try { ys[i + 1] = xs[i] + a } else { } }; sum(ys) }', 'fn too(xs: [int], ys: [int], a: int) -> int { for i in 0..len(xs) { try { ys[i] = xs[i] * 3 + (xs[len(xs) - 1] or 0) } else { } }; sum(ys) }',
    F('f', 'two(xs, xs, a) * 3 + two(xs, ys, b)'), F('g', 'too(xs, xs, a) * 3 + too(xs, ys, b)'), F('h', 'let zs = if a > b { xs } else { ys }; two(zs, xs, 3) * 3 + too(ys, zs, 5)')]],
  ['adding to a place some way on', [F('f', 'for i in 0..len(xs) - 1 { try { xs[i + 1] = xs[i + 1] * 3 + a } else { } }; sum(xs)'), F('g', 'for i in 3..len(xs) { try { xs[i - 3] -= ys[i] * 2 } else { } }; sum(xs)'), F('h', 'let p = b % 7; for i in 0..len(xs) { try { xs[i + p] += xs[i + p] } else { } }; sum(xs)')]],
  ['a whole number next to one with a point', [F('f', 'let ps = points(xs, ys); var n = 0; for p in ps { if p.x * 0.5 > p.f { n += 1 }; if p.f - p.y > 100.0 { n += 1000 } }; n'), F('g', 'var n = 0; for x in xs { if x * 0.25 > 562949953421311.5 { n += 1 }; let f: float = x; if f * 0.5 > 1125899906842623.0 { n += 1000 } }; n'),
    F('h', 'let fs: [float] = array(len(xs), 0.5); for i in 0..len(xs) { try { fs[i] = xs[i] } else { } }; var n = 0; for f in fs { if f > 4503599627370495.0 { n += 1 }; if f == 1.0 { n += 1000 } }; n'),
    F('k', 'let fs: [float] = array(len(xs), 0.5); for i in 0..len(xs) { try { fs[i] = xs[i] } else { } }; var s = 0.0; for f in fs { s = s * 0.5 + f * 0.001 }; int(s)'), F('m', 'let fs: [float] = array(len(xs), 0.5); for i in 0..len(xs) { try { fs[i] = xs[i] * 0.001 } else { } }; var s = 0.0; for f in fs { s = s * 0.5 + f }; int(s)')]],
  ['given a value in more ways than one', [F('f', 'var t = 0; for x in xs { if x % 7 == 0 { t = 0 }; t += x }; t'), F('g', 'var t = 0; for x in xs { if x % 2 == 0 { t += x } else { t = max(t, x) } }; t'), F('h', 'var m = a; for x in xs { m = max(m, x); m = min(m, 500) }; m'),
    F('k', 'var t = 0; for x in xs { t += x; if t > 100 { t = 5 } }; t'), F('m', 'var t = 0; for i in 0..len(xs) { let x = xs[i] or 0; if x > 0 { t = max(t, x) } else { t += 1 } }; t')]],
  ['the smallest, with enormous ones among them', [F('f', 'var m = 1000; for x in xs { m = min(m, x * 500) }; m'), F('g', 'var m = 0 - 1000; for x in xs { m = max(m, x * 512) }; m'), F('h', 'var m = 1000; for x in xs { let d = 0 - x * 512; if d < m { m = d } }; m'),
    F('k', 'var m = 0 - 1000; var n = 5; for x in xs { let d = x * 400 - 7; m = max(m, 0 - d); n = min(n, d) }; m + n')]],
  ['nearly the largest', [F('f', 'var m = 0; for x in xs { if x > m { m = x - 1 } }; m'), F('g', 'var m = 0; for x in xs { if x * 2 > m { m = x } }; m'), F('h', 'var m = 1000; for x in xs { if x + 1 < m { m = x } }; m'), F('k', 'var m = 0; for x in xs { m = max(m, m - x) }; m'), F('m', 'var m = 0; for x in xs { m = max(m + 1, x) }; m')]],
  ['something minus what it has added up', [F('f', 'var t = 0; for x in xs { t = x - t }; t'), F('g', 'var t = a; for x in xs { t = 7 - t }; t'), F('h', 'var t = a; for x in xs { t = t - x }; t'), F('k', 'var t = a; for x in xs { t = x + t }; t')]],
  ['looked at under a condition, and then without', [F('f', 'var t = 0; for i in 0..len(xs) { let x = xs[i] or 0; if x > 0 { t += (ys[i] or 0) * 2 }; t += (ys[i] or 0) * 3 }; t'), F('g', 'var t = 0; for i in 0..len(xs) { if (xs[i] or 0) % 2 == 0 && (ys[i] or 0) * 5 > a { t += 1 }; t += (ys[i] or 0) * 3 }; t'),
    F('h', 'var t = 0; for i in 0..len(xs) { let d = if (xs[i] or 0) > 5 { (ys[i] or 0) * 3 } else { 1 }; t += d - (ys[i] or 0) * 7 }; t'), F('k', 'var t = 0; for i in 0..len(xs) { let x = xs[i] or 0; if x > 0 { t += (ys[i] or 0) * 2 }; t += (ys[i] or 0) * 3 % 1000 }; t'), F('m', 'var t = 0; for i in 0..len(xs) { let x = (xs[i] or 0) % 9; t += (if x > 0 { (ys[i] or 0) / 7 } else { 1 }) + (ys[i] or 0) / 49 * 3 % 1000 }; t')]],
  ['a field that is yes or no', ['struct Q { on: bool, n: int }', 'fn some(xs: [int], ys: [int]) -> [Q] { let qs: [Q] = []; for i in 0..len(xs) { push(qs, Q{on: (xs[i] or 0) > 0, n: ys[i] or 0}) }; qs }', F('f', 'let qs = some(xs, ys); var t = 0; for q in qs { if q.on { t += q.n } }; t'),
    F('g', 'let qs = some(xs, ys); var t = 0; for q in qs { if !q.on && q.n > a { t += q.n * 2 } else if q.on == (q.n > 5) { t += 1 } }; t')]],
  ['a little more than 32 bits', [F('f', 'var t = 0; for x in xs { t += (x % 1000) * 3000000000 }; t'), F('g', 'var t = 0; for x in xs { t += (x % 3000000000) * 5 }; t'), F('h', 'var t = 0; for x in xs { t += (x % 1000) * (if x % 2 == 0 { 2147483648 } else { 5 }) }; t'),
    F('k', 'var t = 0; for x in xs { t += (x % 2147483649) * 5 }; t'), F('m', 'var t = 0; for x in xs { t += (if x > 5 { -2147483648 } else { 7 }) * (x % 100) }; t'), F('n', 'var t = 0; for x in xs { t += (x & -8) + (-16 & x) }; t'), F('o', 'var t = 0; for x in xs { let d = x % 4294967296; t += d * (x % 7) }; t'),
    F('p', 'var t = 0; for x in xs { t += (x & 1023) * 3000000001 }; t'), F('q', 'var t = 0; for x in xs { t += (x & 1023) * (if x % 2 == 0 { 2147483648 } else { 5 }) }; t'), F('r', 'var t = 0; for x in xs { t += (x | 1024) % 1000 }; t'), F('s', 'var t = 0; for x in xs { t += (x ^ 77) % 1000 }; t'),
    F('u', 'var t = 0; for x in xs { t += (x >> 3) % 1000 }; t'), F('v', 'var t = 0; for x in xs { t += (x << 2) % 1000 }; t'), F('w', 'var t = 0; for x in xs { if x * x + 1 > x * x { t += 1 } }; t'), F('y', 'var t = 0; for x in xs { let d = x % 1000000000; if d * d * 4 + 1 > d * d * 4 { t += 1 } }; t'),
    F('z', 'var t = 0; for x in xs { let d = if x % 2 == 0 { 2147483648 } else { x % 1000 }; let e = x % 2000000000; if d * e < 0 { t += 1 } }; t'), F('zz', 'var t = 0; for x in xs { let d = if x % 2 == 0 { 3000000000 } else { x % 1000 }; let e = x % 1000000000; if d * e < 0 { t += 1 } }; t')]],
  ['almost without its sign', [F('f', 'var t = 0; for x in xs { t += if x < 0 { 5 - x } else { x } }; t'), F('g', 'var t = 0; for x in xs { t += if x > 0 { x } else { a - x } }; t'), F('h', 'var t = 0; for x in xs { if x < 0 { t += 7 - x } else { t += x } }; t')]],
  ['looked at twice in a round, in a list that nobody else has', [F('f', 'let zs = array(len(xs), 5); let p = a % 5; for i in 0..len(zs) { try { zs[i + p] = (if zs[i + p] % 2 == 0 { zs[i + p] / 2 + b % 7 } else { zs[i + p] * 3 + 1 }) } else { } }; sum(zs)'),
    F('g', 'let zs = array(len(xs), 5); let p = b % 5; var t = 0; for i in 0..len(zs) { try { t += zs[i + p] * 3; zs[i + p] = t % 1000 + (xs[i] or 0) } else { } }; sum(zs) + t % 1000'), F('h', 'let zs = array(len(ys), 5); for i in 0..len(xs) { try { let v = zs[i] * 3 + xs[i]; zs[i] = v } else { } }; sum(zs)'),
    F('k', 'let zs = array(len(xs) / 2, 5); var t = 0; for r in 0..3 { for i in 0..len(xs) { try { if zs[i + r] > 4 { zs[i + r] -= xs[i] }; t += 1 } else { } } }; sum(zs) + t')]],
  ['a place that stays the same', [F('f', 'var t = 0; for x in xs { t += x * (ys[0] or 1) }; t'), F('g', 'let p = a % 5; var t = 0; for i in 0..len(xs) { t += (xs[i] or 0) * (ys[p] or 1) + (xs[p] or 0) * 7 }; t'), F('h', 'var m = 0; for x in xs { m = max(m, x - (ys[0] or 1)) }; m'),
    F('k', 'let p = b % 5; var n = 0; for x in xs { if x * 3 < (ys[p] or 5) + 1 { n += 1 } }; n')]],
  ['a field from outside', [F('f', 'let p = P{x: a, y: b, f: 0.5}; var t = 0; for x in xs { t += x * p.x - p.y }; t'), F('g', 'let p = P{x: a, y: b, f: 0.5}; var n = 0; for x in xs { if x * 2 > p.x + p.y { n += 1 } }; n')]],
];

// ---- random ones ----
function body() {
  let temps = 0; const over = pick(['x', 'x', 'i', 'i', 'i', 'w', 'p', 'r']), vars = ['t', 'u', 'm'], L = [], lets = [], writes = rnd(3) === 0 && over !== 'x' && over !== 'p';
  const at = () => (over === 'x' || over === 'p' ? pick(['k', 'k + 1']) : pick(['i', 'i', 'i', 'i + 1', 'i - 1', 'i + k', 'i - k + 1', 'k', 'i + a - b'])), read = () => { const k = at(); return over === 'x' && rnd(9) ? 'x' : writes && rnd(6) === 0 ? `(zs[i] or 3)` : over === 'p' && rnd(9) ? pick(['p.x', 'p.x', 'p.y']) : `(${pick(['xs', 'xs', 'ys'])}[${k}] or ${pick([0, 0, 1])})`; };
  const num = () => String(one([() => rnd(10), () => rnd(10), () => rnd(1000), () => 2 ** pick([10, 20, 31, 40])])), atom = () => one([read, read, read, num, () => pick(['a', 'b', ...(over === 'i' || over === 'w' ? ['i'] : []), ...lets, ...lets]), () => (rnd(4) ? read() : pick(vars))]);
  const sum = (d) => one([atom, atom, () => `${atom()} + ${atom()}`, () => `${atom()} - ${atom()}`, () => `${atom()} * ${num()}`, () => `${atom()} * ${atom()}`, () => `${atom()} % ${pick([1 + rnd(1000), 2 ** rnd(12)])}`, () => `${atom()} / ${pick([1 + rnd(9), 2 ** rnd(12), 1000003])}`, () => `${atom()} * ${pick(['3', '-5', '7', '255', '1000003', '-1'])}`, () => `(-${atom()})`, () => `${pick(['min', 'max'])}(${atom()}, ${atom()})`,
    () => `(${atom()} ${pick(['&', '|', '^', '>>', '<<', '>>>'])} ${1 + rnd(20)})`, ...(d ? [() => `(${sum(d - 1)}) + (${sum(d - 1)})`, () => `(${sum(d - 1)}) * ${1 + rnd(9)}`, () => `(if ${cond(0)} { ${sum(d - 1)} } else { ${sum(d - 1)} })`, () => { const x = atom(); return `(if ${x} ${pick(['<', '>', '>='])} ${pick(['0', '0', num()])} { ${pick([`0 - ${x}`, `-${x}`, '0'])} } else { ${x} })`; }] : [])]);
  const cond = (d) => one([() => `${atom()} ${pick(['<', '<=', '>', '>=', '==', '!='])} ${atom()}`, () => `${sum(0)} > ${num()}`, () => `${atom()} % ${2 + rnd(4)} ${pick(['==', '==', '!='])} ${rnd(3)}`, 'flag', ...(d ? [() => `${cond(0)} && ${cond(0)}`, () => `${cond(0)} || ${cond(0)}`, () => `!(${cond(0)})`] : [])]);
  const set = () => one([() => `t += ${sum(1)}`, () => `t += ${sum(0)}`, () => `u -= ${sum(0)}`, () => `u += ${pick(['1', '1', 't', num()])}`, () => `m = ${pick(['min', 'max'])}(m, ${sum(0)})`, () => { const e = sum(0); return `if ${e} ${pick(['<', '>'])} m { m = ${e} }`; }, () => `${pick(vars)} = ${sum(1)}`, () => `${pick(vars)} = (${sum(1)}) % ${2 + rnd(1e6)}`, () => `flag = ${cond(0)}`,
    () => `t *= ${rnd(4)}`, ...(writes ? [() => `try { zs[${pick(['i', 'i', 'i + 1', 'i - 1', 'i + k'])}] = ${sum(1)} } else { }`, () => `try { zs[i] = ${sum(0)} } else { }`, () => `try { zs[i] ${pick(['+=', '-='])} ${sum(0)} } else { }`,
      () => { const p = pick(['i', 'i + k', 'i + k', 'i + 1', 'i - 1']); return `try { ${pick([`zs[${p}] = zs[${p}] * 3 + ${atom()}`, `let v = zs[${p}] + ${atom()}; zs[${p}] = v % 1000`, `if zs[${p}] % 2 == 0 { zs[${p}] = ${sum(0)} }`, `t += zs[${p}] * 2; zs[${p}] -= ${atom()}`])} } else { }`; }] : [])]);
  const line = (d) => one([set, set, set, () => { const v = `d${temps++}`, x = `let ${v} = ${sum(1)}`; if (d) lets.push(v); return x; }, () => `if ${cond(1)} { ${set()} }`, () => `if ${cond(1)} { ${set()} } else { ${set()} }`, ...(over === 'w' ? [] : [() => (rnd(4) ? set() : `if ${cond(0)} { ${rnd(2) ? `${set()}; ` : ''}continue }`)])]);
  if (rnd(3)) vars.splice(rnd(3), 1);
  L.push(`var t = ${pick(['0', '0', 'a', 'b'])}`, `var u = ${pick(['0', 'a', '7'])}`, `var m = ${pick(['0', 'b', '1000'])}`, 'var flag = a > b', `let k = ${pick(['a % 7', 'a % 7', 'b % 3 + 1', 'a'])}`, `let zs = ${pick(['array(len(xs), 3)', 'array(len(xs), 3)', 'array(len(xs), 3)', 'ys', 'xs', 'array(len(xs) / 2, 1)'])}`, 'let ps = points(xs, ys)');
  const lines = Array.from({ length: 1 + rnd(4) }, () => line(1)), out = rnd(4) === 0;
  if (out) L.push(`for r in 0..${1 + rnd(3)} {`);
  if (over === 'w') L.push(`var i = ${pick([0, 0, 1])}`, `while i ${pick(['<', '<', '<='])} ${pick(['len(xs)', 'len(xs)', 'len(xs) - 1', 'b % 3000'])} {`, ...lines, 'i += 1', '}');
  else L.push(over === 'x' ? 'for x in xs {' : over === 'p' ? 'for p in ps {' : over === 'r' ? 'for i in a % 3000..b % 3000 {' : `for i in ${pick([0, 0, 1])}..${pick(['len(xs)', 'len(xs)', 'len(xs) - 1', 'len(ys)'])} {`, ...lines, '}');
  if (out) L.push('}');
  return [...L, 'sum(zs) + (t % 1000003) * 7 + (u % 1000003) * 3 + m % 1000003 + (if flag { 1 } else { 0 })'].join('\n');
}
const FNS = 6, program = () => Array.from({ length: FNS }, (_, k) => F(`f${k}`, `\n${body()}\n`));
const outside = (x) => (x >= -SAFE && x <= SAFE ? Number(x) : x), why = (m) => String(m).replace(/^! /, '').replace(/\n[^]*/, '').replace(/(contract broken: .*?\(line \d+\)).*/, '$1').trim();

// ---- what a plan promises ----
// The rounds of a loop are worked out one after another, as many as a stretch can have, with whole numbers of any size. First with numbers as
// large as the plan allows: nothing may get larger than it says. Then with any numbers at all: a sum that's too large counts as wrong, and so
// does all that comes of it, and no place in a list may depend on one. Returns what isn't so, or null.
function promises(s, o, plan, any) {
  const web = !!o.web, BIG = web ? SAFE : TOP + 1n, FAR = 2n ** 48n, END = {}, NEXT = {}, ids = new Map(), id = (r) => { if (!ids.has(r)) ids.set(r, ids.size); return ids.get(r); };
  const no = (what, e) => { throw { broken: what + (e && e.line ? `, line ${e.line}` : '') }; }, abs = (x) => (x < 0n ? -x : x), least = (a, b) => (a < b ? a : b), most = (a, b) => (a > b ? a : b), mk = (v, bad = false) => ({ v, bad });
  const top = plan.top ? BigInt(plan.top) : null, limits = new Map(plan.limits), env = new Map(), cells = new Map(), signs = new Map(), lengths = new Map(), wrong = new Set(), list = s.iter.kind !== 'Range';
  let j = 0, ctl = 0, from = 0n, seen;
  // a number from lo to hi: right at one end, more often than not, and then mostly the same end for what comes from the same place
  const within = (lo, hi, of) => {
    if (lo > hi) throw END; if (!signs.has(of)) signs.set(of, pick([1, 1, -1, -1, 0])); const g = signs.get(of) || pick([1, -1, 2]);
    if (any && rnd(2)) return most(lo, least(hi, BigInt(rnd(60)) - 20n)); return g === 1 ? most(lo, hi - BigInt(rnd(2))) : g === -1 ? least(hi, lo + BigInt(rnd(2))) : lo + (BigInt(rnd(2147483647)) * 4294967311n + BigInt(rnd(2147483647))) % (hi - lo + 1n);
  };
  const known = (r, m) => { let lo = r && r[0] > -Infinity ? BigInt(Math.ceil(r[0])) : -BIG, hi = r && r[1] < Infinity ? BigInt(Math.floor(r[1])) : web ? BIG : BIG - 1n; if (m) { lo = most(lo, -BigInt(m)); hi = least(hi, BigInt(m) - 1n); } return [lo, hi]; };
  const other = (t) => (t === 'bool' ? rnd(2) === 1 : pick([0.5, -3, 1e300, 0, 1e9 + 0.25]));
  const variable = (r) => {
    if (!env.has(r)) env.set(r, r.type.k === 'int' ? mk(within(...known(o.R.all.get(r), limits.get(r) || (plan.sums.includes(r) ? plan.start : 0)), r)) : r.type.k === 'struct' ? { at: 'v' + id(r) } : mk(other(r.type.k)));
    return env.get(r);
  };
  const length = (r) => { if (!lengths.has(r)) lengths.set(r, BigInt(pick([0, 1, 5, 1000, 2 ** 31, 2 ** 48 - 1]))); return lengths.get(r); };
  const still = (e) => (e.kind === 'Num' ? num(e) : e.kind === 'Unary' ? -still(e.e) : e.kind === 'Call' ? length(e.args[0].rec) : e.constInt ? BigInt(e.constInt) : e.kind === 'Bin' ? { '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b }[e.op](still(e.l), still(e.r)) : variable(e.rec).v);
  const num = (e) => BigInt(e.raw || e.value), bases = new Map(), base = (at) => { if (!bases.has(at)) bases.set(at, at.terms.reduce((n, t) => n + (t.minus ? -still(t.e) : still(t.e)), 0n)); return bases.get(at); };
  // a whole number that was worked out: is it as small as it says?
  const int = (v, e, bad, sum) => {
    const b = web ? plan.bounds.get(e) : undefined, over = (b !== undefined && !(Number(abs(v)) <= b)) || (sum && (any && !web ? v < -BIG || v >= BIG : abs(v) > 2n ** 62n + 2n ** 40n));        // (it reckons with floats, which round)
    if (!any) { if (over) no(`${v} is larger than it says (${b === undefined ? '2^62' : b})`, e); return mk(v); }
    if (sum && !web && plan.exact.has(e) && (over || bad)) no('a sum that counts as exact can be wrong', e); return mk(over ? BigInt.asIntN(64, v) : v, bad || over);
  };
  // (if everything is looked at before the stretch, that goes for whoever reads it)
  const spot = (e) => (e.kind === 'Index' ? plan.spotOf.get(e) : null), early = new Set(plan.first ? [...plan.reads].map(spot).filter(Boolean) : []);
  const cell = (key, e, asked) => {
    asked = asked || early.has(spot(e)); const k = e.ty.k; if (!cells.has(key)) cells.set(key, { v: k === 'int' ? within(...known(o.R.of(e), !any && asked ? plan.top : 0), key.replace(/\[.*?\]/, '')) : other(k), bad: false, written: false });
    const c = cells.get(key); if (k !== 'int' || !asked || top === null || (plan.first && c.written) || (c.v >= -top && c.v < top)) return c;
    if (!any) throw END; return web ? mk(c.v, true) : c;       // too large: that's noticed, and nothing in this stretch counts
  };
  const place = (e) => {
    const i = val(e.idx), at = plan.spotOf.get(e);
    if (at) {
      if (i.bad || i.v !== base(at) + (at.moves ? from + BigInt(j) : 0n)) no('a place is not where it says', e); if (i.v < 0n || i.v >= FAR) throw END; seen.add(at);
      if (at.sure && !at.firm && ctl) no('a place counts as sure, under a condition that can be wrong', e);
    } else if (web || i.bad || ctl) no('a place depends on a sum that can be wrong', e);
    return `${id(e.obj.rec)}[${i.v}]`;
  };
  const where = (e) => (e.kind === 'Index' ? place(e) : e.kind === 'Field' ? `${where(e.obj)}.${e.name}` : e.rec === s.rec ? `${s.iter.rec ? id(s.iter.rec) : 'item'}[${j}]` : variable(e.rec).at);
  const under = (bad, f) => { if (bad) ctl++; try { return f(); } finally { if (bad) ctl--; } }, real = (x) => Number(x.v);
  const same = (x, type) => (type.k === 'float' && typeof x.v === 'bigint' ? mk(Number(x.v), x.bad) : x);
  const maybe = (sides) => {          // whether this ran or not isn't known: nor is what it may have given a value
    S.laneWalk(sides, (n) => {
      if (n.kind === 'Continue') rest = true; if (n.kind !== 'Assign') return; if (n.target.kind === 'Index') { if (web && !plan.first) no('it writes under a condition that can be wrong', n); wrong.add(n.target.obj.rec); }
      else { const x = variable(n.target.rec); env.set(n.target.rec, mk(x.v, true)); }
    });
  };
  let rest = false;
  const either = (e, f) => { const c = val(e.cond); if (e.bind) no('an if with a name', e); try { return under(c.bad, () => { const x = f(c.v ? e.then : e.else); return x && mk(x.v, x.bad || c.bad); }); } finally { if (c.bad) maybe([e.then, e.else].filter(Boolean)); } };
  const val = (e) => {
    const isInt = e.ty.k === 'int';
    switch (e.kind) {
      case 'Num': return isInt ? mk(num(e)) : mk(Number(e.value));
      case 'Bool': return mk(!!e.value);
      case 'Ident':
        if (e.constInt) return mk(BigInt(e.constInt)); if (e.constPI) return mk(Math.PI);
        if (e.rec === s.rec) { if (!list) return int(from + BigInt(j), e, false); const c = cell(where(e), e, plan.item); return isInt ? int(c.v, e, c.bad) : c; }
        { const x = variable(e.rec); return isInt ? int(x.v, e, x.bad) : x; }
      case 'Index': case 'Field': { const c = cell(where(e), e, plan.reads.has(e)), bad = c.bad || wrong.has(e.obj.rec); return isInt ? int(c.v, e, bad) : mk(c.v, bad); }
      case 'Unary': { const x = val(e.e); return e.op === '!' ? mk(!x.v, x.bad) : isInt ? int(-x.v, e, x.bad, e.e.kind !== 'Num') : mk(-x.v, x.bad); }
      case 'Or': return same(val(e.l), e.ty);
      case 'If': return either(e, (b) => same(tail(b), e.ty));
      case 'Block': return tail(e);
      case 'Try': return tail(e.body);
      case 'Call': {
        const f = e.callee.name; if (f === 'len') return int(length(e.args[0].rec), e, false); const xs = e.args.map(val), bad = xs.some((x) => x.bad), [a, b] = xs;
        if (isInt) return int(f === 'min' ? least(a.v, b.v) : f === 'max' ? most(a.v, b.v) : f.startsWith('wrap_') ? BigInt.asIntN(64, { wrap_add: a.v + b.v, wrap_sub: a.v - b.v, wrap_mul: a.v * b.v }[f]) : a.v, e, bad);
        return mk(f === 'min' || f === 'max' ? Math[f](real(a), real(b)) : f === 'float' ? real(a) : Math[f](real(a)), bad);
      }
    }
    const { op } = e, l = val(e.l); if (op === '&&' || op === '||') { if (l.v === (op === '||')) return l; const r = under(l.bad, () => val(e.r)); return mk(r.v, l.bad || r.bad); }
    const r = val(e.r), bad = l.bad || r.bad, ints = e.l.ty.k === 'int' && e.r.ty.k === 'int', a = ints || e.l.ty.k === 'bool' ? l.v : real(l), b = ints || e.l.ty.k === 'bool' ? r.v : real(r), b32 = (x) => BigInt.asIntN(32, x);
    switch (op) { case '==': return mk(a === b, bad); case '!=': return mk(a !== b, bad); case '<': return mk(a < b, bad); case '<=': return mk(a <= b, bad); case '>': return mk(a > b, bad); case '>=': return mk(a >= b, bad); }
    if (!isInt) return mk({ '+': () => a + b, '-': () => a - b, '*': () => a * b, '/': () => a / b, '%': () => a % b }[op](), bad);
    if (op === '/' || op === '%') { if (b === 0n) no('it divides by 0', e); return int(op === '/' ? a / b : a % b, e, bad); } if (op === '+' || op === '-' || op === '*') return int(op === '+' ? a + b : op === '-' ? a - b : a * b, e, bad, true);
    if (op === '>>>') return int(BigInt.asUintN(32, a) >> (b & 31n), e, bad);
    return int(b32({ '&': () => b32(a) & b32(b), '|': () => b32(a) | b32(b), '^': () => b32(a) ^ b32(b), '<<': () => b32(a) << (b & 31n), '>>': () => b32(a) >> (b & 31n) }[op]()), e, bad);
  };
  const tail = (b) => { if (b.kind !== 'Block') return val(b); const n = b.stmts[b.stmts.length - 1], l = n && n.kind === 'ExprStmt' && !b.voidTail ? n.expr : null; for (const x of b.stmts) if (!l || x.expr !== l) st(x); return l && val(l); };
  const st = (n) => {
    if (rest) { rest = false; ctl += 1000; }         // whether it got here isn't known
    if (n.kind === 'Continue') throw NEXT;
    if (n.kind === 'Let') { const t = n.rec.type; if (t.k === 'struct') { env.set(n.rec, { at: where(n.value) }); return; } const x = same(val(n.value), t); env.set(n.rec, mk(x.v, x.bad || ctl > 0)); return; }
    if (n.kind === 'Assign') {
      const g = n.target, at = g.kind === 'Index' ? place(g) : null, x = val(n.value), was = n.op === '=' ? null : at === null ? variable(g.rec) : cell(at, g, plan.reads.has(g)), k = (at === null ? g.rec.type : g.ty).k, o1 = n.op[0];
      const a = was && was.v, b = k === 'float' ? real(x) : x.v, y = n.op === '=' ? mk(b, x.bad) : k === 'float' ? mk(o1 === '+' ? a + b : o1 === '-' ? a - b : a * b, x.bad || was.bad) : int(o1 === '+' ? a + b : o1 === '-' ? a - b : a * b, n, x.bad || was.bad, true), bad = y.bad || ctl > 0;
      if (at !== null) { if (ctl && web && !plan.first) no('it writes under a condition that can be wrong', n); if (web && !any && k === 'int' && abs(y.v) > SAFE) no('it writes a number that is too large', n); cells.set(at, { v: y.v, bad, written: true }); return; }
      const r = o.R.all.get(g.rec); if (k === 'int' && !any && r && (Number(y.v) < r[0] || Number(y.v) > r[1])) throw END;        // (such numbers can't have been there to begin with)
      env.set(g.rec, mk(y.v, bad)); return;
    }
    const e = n.expr, all = (b) => { if (!b) return null; if (b.kind === 'Block') b.stmts.forEach(st); else st({ kind: 'ExprStmt', expr: b }); return null; };
    if (e.kind === 'Block') all(e); else if (e.kind === 'Try') all(e.body); else if (e.kind === 'If') either(e, all); else val(e);
  };
  try {
    // what's written is written in the round's own place, and nobody else has anything to do with that list
    const used = new Map(), add = (r) => { if (!used.has(r)) used.set(r, new Set()); return used.get(r); }, changed = new Set(); if (list && s.iter.rec) add(s.iter.rec).add('all of it');
    const runs = (n) => {          // (what's done when a place isn't there is never part of a stretch)
      if (Array.isArray(n)) { n.forEach(runs); return; } if (!n || typeof n !== 'object') return; if (n.kind === 'Index') add(n.obj.rec).add(plan.spotOf.get(n) || n); if (n.kind === 'Assign' && n.target.kind === 'Index') changed.add(n.target.obj.rec);
      for (const k of ['stmts', 'value', 'target', 'expr', 'cond', 'then', 'e', 'l', 'idx', 'obj', 'args', 'body', ...(n.kind === 'Or' ? [] : ['r']), ...(n.kind === 'Try' ? [] : ['else'])]) runs(n[k]);
    }; runs(s.body);
    for (const w of changed) { if (used.get(w).size > 1 || [...used.get(w)].some((x) => !x.moves)) no('it writes to a list that it needs elsewhere'); for (const r of used.keys()) if (r !== w && !o.differ(w, r) && !plan.apart.some((p) => p.includes(w) && p.includes(r))) no('two lists may be the same one'); }
    const often = web ? S.STRETCH_BLOCK : S.STRETCH + S.STRETCH_FEW; let rounds = BigInt(often);
    if (!list) { let [lo, hi] = known(o.R.all.get(s.rec), plan.ends); hi = least(hi, BIG - 1n); if (lo > hi) return null; rounds = least(rounds, hi - lo + 1n); if (any && plan.spots.some((at) => at.moves)) { lo = most(lo, 0n); hi = least(hi, FAR); } from = within(lo, hi - rounds + 1n, s.rec); }
    for (const at of plan.spots) if (!at.sure) for (const i of at.moves ? [from, from + rounds - 1n] : [0n]) if (base(at) + i < 0n || base(at) + i >= FAR) return null;        // (then it wouldn't have begun)
    for (; j < rounds; j++) {
      seen = new Set(); ctl = 0; rest = false; try { s.body.stmts.forEach(st); } catch (e) { if (e !== NEXT) throw e; }
      for (const at of plan.spots) if ((at.firm || (at.sure && (web || plan.first))) && !seen.has(at)) no('a place counts as sure, but it is not looked up in every round');
      for (const e of plan.free) { const at = plan.spotOf.get(e); if (at.sure && !seen.has(at)) no('a place can be read in every round, it says, but nobody tested that', e); }
    }
  } catch (e) { if (e === END) return null; if (e.broken) return `${any ? 'any numbers' : 'small numbers'}, round ${j}: ${e.broken}`; throw e; }
  return null;
}
let planned = 0, onWeb = 0, checks = 0; const limits = new Set(), broken = [], was = S.planStretch;       // checks: how often what a plan promises is looked at, each time
S.planStretch = (s, o) => {
  const r = was(s, o); if (!r) return r; if (o.web) onWeb++; else planned++;
  for (const p of [r, r.tighter && r.tighter()]) if (p) for (const x of [p.top, p.start, p.ends, ...p.limits.map((l) => l[1])]) if (x) limits.add(BigInt(x));
  const plain = { ...o, exact: () => false, always: () => false }, p = checks && was(s, plain);         // (what was tested before the loop isn't known here: whether it was there after all is looked at as the program runs, `stretchDoubt`)
  for (const q of p ? [p, p.tighter && p.tighter()] : []) if (q) for (let k = 0; k < checks; k++) { const x = promises(s, plain, q, k % 2 === 1); if (x) { broken.push(`${o.web ? 'web' : 'native'}, the loop in line ${s.line}, ${x}`); break; } }
  return r;
};
(async () => {
  let bad = 0, calls = 0, stops = 0, invalid = 0, large = 0; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stretch-'));
  const wrong = (at, what, src) => { if (bad++ < 6) { console.log(`WRONG, ${at}: ${what}`); if (bad < 4) fs.writeFileSync(`/tmp/stretch_bad${bad}.spr`, src); } if (process.env.FIRST) { fs.rmSync(dir, { recursive: true }); console.log('stretches: that was the first'); process.exit(1); } };
  async function test(at, decls, count, sizes) {
    const fns = decls.map((d) => d.match(/^fn (\w+)\(xs: \[int\], ys: \[int\], a: int, b: int\) -> int \{/)).filter(Boolean).map((m) => m[1]);
    const src = `${HEAD}${decls.join('\n')}\nfn go(which: int, len1: int, how: int, seed: int, big: int, len2: int, a: int, b: int) -> int {\nlet xs = make(len1, how, seed, big)\nlet ys = make(len2, (how + seed) % 12, seed + 1, big)\n${fns.map((f, i) => `if which == ${i} { return ${f}(xs, ys, a, b) }`).join('\n')}\n0\n}\n`;
    // the sizes a stretch has: small ones too, so that many go right before one goes wrong
    [S.STRETCH_FIRST, S.STRETCH, S.STRETCH_FEW, S.STRETCH_PAUSE, S.STRETCH_BLOCK] = sizes; limits.clear(); broken.length = 0; checks = sizes[1] > 1000 ? 4 : 12;
    const c = S.compile(src, { wasm: 'always' }); if (process.env.SHOW) console.log(src);
    if (c.errors.length) { const e = c.errors[0]; if (invalid++ < 3) console.log(`not a program (${at}): line ${e.line}: ${e.message}\n${src.split('\n')[e.line - 1]}`); return; }
    if (c.wasm.error) { wrong(at, `WebAssembly: ${c.wasm.error}`, src); return; }
    const text = `${src}let calls = split(text(read_file("calls") or new_bytes(0)), " ")\nfor i in 0..len(calls) / 8 { try { print(go(${[0, 1, 2, 3, 4, 5, 6, 7].map((j) => `to_int(calls[i * 8 + ${j}])`).join(', ')})) } else { print("no") } }\n`;
    const n = S.compile(text, {}), r = n.errors.length ? { reason: n.errors[0].message } : S.nativeReport(n.ast), exe = path.join(dir, 'p'); if (!r.ok) { wrong(at, `not native: ${r.reason}`, text); return; }
    checks = 0; if (broken.length) wrong(at, `a plan says what isn't so: ${broken[0]}`, src);
    const near = [...limits].flatMap((x) => [x - 1n, x, -x, -x - 1n]), M = () => one([() => BigInt(rnd(1000)), () => (near.length ? pick(near) : 5n), () => (near.length ? pick(near) : 5n), () => BigInt(rnd(2147483647)) * 2n ** BigInt(rnd(31)), () => TOP - BigInt(rnd(3)), () => 2n ** BigInt(20 + rnd(43)), () => 2n ** BigInt(50 + rnd(4)) - BigInt(rnd(3))]);
    const A = () => one([() => BigInt(rnd(20)) - 5n, () => BigInt(rnd(2000)) - 1000n, () => BigInt(rnd(20)) - 5n, () => BigInt(rnd(2000)) - 1000n, M, () => -M()]);
    const js = await S.load(src, { wasm: false }), wa = await S.load(src, { wasm: 'always' }), fine = [], stopped = [];
    for (let k = 0; k < fns.length; k++) for (let i = 0; i < count; i++) {
      const len = pick([0, 1, 2, 3, 5, 15, 16, 17, 31, 40, 64, 65, 100, 130, 200, 333, 1000]), a = [k, len, rnd(12), rnd(1e6), M(), pick([len, len, len, len + 1, Math.max(0, len - 1), len >> 1]), A(), A()].map(BigInt);
      const counts = decls.filter((d) => d.startsWith(`fn ${fns[k]}(`)).some((d) => /a\.\.b |i <= b /.test(d));      // it counts from a to b: not too far
      if (counts || rnd(4) === 0) { if (rnd(3)) a[6] = BigInt(rnd(2000)) - 1000n; a[7] = a[6] + BigInt(rnd(500)); if (a[7] > TOP) a[7] = a[6]; }
      const run = (m) => { try { return String(m.fns.go(...a.map(outside))); } catch (e) { return '! ' + e.message; } }, x = run(js), y = run(wa);
      calls++; if (x[0] === '!') stops++; if (a[4] > 1000n) large++; (x[0] === '!' ? stopped : fine).push([a, x]); if (x !== y) wrong(at, `go(${a}) is ${why(x)} on JavaScript, ${why(y)} on WebAssembly`, src);
    }
    if (process.env.NATIVE === '0') return;
    buildNative(S, r, exe); const run = (list) => { fs.writeFileSync(path.join(dir, 'calls'), list.map(([a]) => a.join(' ')).join(' ')); const x = cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000, cwd: dir }); return (x.stdout + x.stderr).trim(); };
    const got = run(fine).split('\n'); fine.forEach(([a, w], z) => { if (got[z] !== w) wrong(at, `${fns[a[0]]}: go(${a}) is ${w} on JavaScript, ${got[z]} natively`, src); });
    const most = at.startsWith('case') ? 60 : 12; stopped.filter((_, i) => i % Math.ceil(stopped.length / most) === 0).forEach((q) => { const x = run([q]); if (why(x) !== why(q[1])) wrong(at, `${fns[q[0][0]]}: go(${q[0]}) is ${why(q[1])} on JavaScript, ${x} natively`, src); });
  }
  const SIZES = [[64, 4096, 16, 65536, 256], [2, 16, 1, 8, 8], [1, 4, 1, 1, 4], [16, 256, 4, 64, 32]];
  const [part, parts] = (process.env.PART || '0/1').split('/').map(Number), only = (process.env.ONLY || '').split('|');
  for (const [what, decls] of CASES.filter(([what]) => only.some((o) => what.includes(o))).filter((_, i) => i % parts === part)) { S.stretchAny = S.stretchDoubt = true; await test(`case "${what}"`, decls, 160, SIZES[1]); await test(`case "${what}", long stretches`, decls, 60, SIZES[0]); }
  for (let i = 0; i < N; i++) { const at = `seed ${seed}`; S.stretchAny = rnd(4) > 0; S.stretchDoubt = rnd(4) > 0; await test(at, program(), 30, pick(SIZES)); }
  fs.rmSync(dir, { recursive: true });
  console.log(`stretches: ${CASES.length} cases and ${N} programs, ${planned} loops planned natively and ${onWeb} for the web, ${stops} of ${calls} calls stop, ${invalid} not programs, ${bad} wrong`);
  process.exitCode = bad || invalid || !stops || !planned || (!onWeb && process.env.NATIVE !== '1') ? 1 : 0;
})();
