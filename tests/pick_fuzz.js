// `if`s that only pick a number, like `if n % 2 == 0 { n / 2 } else { 3 * n + 1 }`: both sides are worked out and one is taken, after a test that
// no sum on either side can be too large (V.planPick in ranges.js, bothSides in llvm.js), or with a look at what was taken (V.sidesOf, `both` in wasm.js).
// V.pickAny makes them do so for every question, also where it wouldn't be quicker. A side that isn't taken must never stop the program, and one that is must stop it exactly where JavaScript does.
//   node tests/pick_fuzz.js [programs] [seed]        0 programs: only the cases. NATIVE=0 leaves native out; SPROUT=folder tests the compiler in another folder
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), home = process.env.SPROUT || path.join(__dirname, '..');
const S = require(path.join(home, 'src/load.js')), { buildNative } = require(path.join(home, 'src/native.js'));
S.pickAny = true;
const N = +(process.argv[2] || 40); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)], one = (a) => { const f = pick(a); return typeof f === 'function' ? f() : f; };
const TOP = 9223372036854775807n, LOW = -9223372036854775808n, P53 = 9007199254740992n;

// ---- one for each rule: [what it's about, functions, arguments; every function gets all of them] ----
const E = [P53 - 3n, 0n, 1n, -1n, 2n, -2n, 3n, 7n, -7n, 27n, P53 - 1n, 1n - P53, P53, P53 + 1n, (TOP - 1n) / 3n, (TOP - 1n) / 3n + 1n, (TOP - 1n) / 3n + 2n, -(TOP / 3n), -(TOP / 3n) - 1n, 1n << 62n, -(1n << 62n), TOP - 1n, TOP, LOW, LOW + 1n];
const CASES = [
  ['the side not taken is too large', `fn f(a: int, b: int) -> int { if a % 2 == 0 { a / 2 } else { 3 * a + 1 } }
fn g(a: int, b: int) -> int { if a % 2 != 0 { 3 * a + 1 } else { a / 2 } }
fn h(a: int, b: int) -> int { if a < b { a } else { a * 5 - 3 } }`],
  ['two variables', `fn f(a: int, b: int) -> int { if a > b { a - b } else { b - a } }
fn g(a: int, b: int) -> int { if a > b { a + b } else { a } }
fn h(a: int, b: int) -> int { if a < b { a * 2 + b * 3 } else { a - 2 * b } }`],
  ['with statements', `fn f(a: int, b: int) -> int { var x = a; var y = b; if a > b { x = a - 1; y += 1 } else { x += b }; x / 2 - y / 2 }
fn g(a: int, b: int) -> int { var x = a; if a > b { x += 1 }; x }
fn h(a: int, b: int) -> int { var x = a; var y = 1; if a > b { x -= 3 } else { y = b * 3 }; x / 2 + y / 2 }`],
  ['what a side already changed', `fn f(a: int, b: int) -> int { var x = a; var y = b; if a < b { x = x * 1000; y = x * 1000 }; x / 3 + y / 3 }
fn g(a: int, b: int) -> int { var x = a; if a < b { x = x + 1; x = x + 1 } else { x = x * 3; x -= 5 }; x }
fn h(a: int, b: int) -> int { var x = a; if a < b { let t = x * 4; x = t * 4 - 1 } else { let t = x + 9; x = t }; x }`],
  ['both sides change it: no trace of what the other did', `fn f(a: int, b: int) -> int { var x = a; var y = 5; if b > 0 { x = 1; y = 2 } else { y = x }; x / 2 + y / 2 }
fn g(a: int, b: int) -> int { var x = a; if b % 3 == 1 { x = x / 2 } else { x = x / 3 }; x }
fn h(a: int, b: int) -> int { var x = a % 1000; for i in 0..9 { if (x + b % 7) % 3 == 0 { x = x * 2 + 1 } else { x = x - 7 } }; x }`],
  ['one inside another', `fn f(a: int, b: int) -> int { if a < b { if a % 3 == 0 { a / 3 } else { a * 2 } } else if a % 2 == 0 { a + 2 } else { b - 1 } }
fn g(a: int, b: int) -> int { var x = b; if a < b { x = if a < 0 { a - 1 } else { a + 1 } } else { x = 4 * b }; x }
fn h(a: int, b: int) -> int { var x = a; if a < b { x += 1 } else if a % 5 == 0 { x -= 1 } else { x = x * 2 }; x }`],
  ['one inside another, with sums around them', `fn f(a: int, b: int) -> int { if a < b { (if a < 0 { 1 } else { a * 4 }) + b } else { b } }
fn g(a: int, b: int) -> int { if a < b { a + 1 } else if a * 4 > 100 { 2 } else { 3 } }
fn h(a: int, b: int) -> int { var x = a; var y = b; if a < b { x += 1 } else if a % 5 == 0 { y = 3 } else { y = a + 2 }; x / 2 + y / 2 }
fn k(a: int, b: int) -> int { var x = a; if a < b { x = 1 } else { if a > 0 { x = x * 5 } else { x = 2 }; x = x + 100 }; x }
fn l(a: int, b: int) -> int { var x = a; if a < b { x = 1 } else { if a > 0 { x = 2 } else { x = x * 5 }; x = x - 100 }; x }
fn m(a: int, b: int) -> int { var x = 1; if a < b { x = 2 } else if a * 3 > b { x = b - 1 }; x }
fn n(a: int, b: int) -> int { if a < b { (if b % 2 == 0 { a * 3 } else { 1 }) / 2 } else { 5 } }
fn p(a: int, b: int) -> int { let r = if a < b { if a % 2 == 1 { a * 5 } else { 1 } } else { 2 }; if r * 300 > 0 { 1 } else { 0 } }`],
  ['numbers with a known range', `fn f(a: int, b: int) -> int { if a < b { a + b % 1000 } else { a - b % 1000 } }
fn g(a: int, b: int) -> int { if a < b { (a & 255) + b } else { b - (a & 255) } }
fn h(a: int, b: int) -> int { if a < b { (a << 5) + b } else { b - (a << 5) } }
fn k(a: int, b: int) -> int { if a < b { a / 2 + b } else { b - a / 3 } }
fn n(a: int, b: int) -> int { let t = b % 1000; if a < b { a + t } else { a - t } }
fn p(a: int, b: int) -> int { let t = b & 255; if a < b { a + t } else { 3 } }
fn m(a: int, b: int) -> int { var t = 0; for i in 0..200 { if (a + b % 1000 + i) % 3 == 0 { t += 9000000000000000 } else { t = t - i } }; t }`],
  ['a side that can fail', `fn half(a: int, b: int) -> int <fails> { if a < b { a / b } else { a + 1 } }
fn rest(a: int, b: int) -> int <fails> { var x = 1; if a < b { x = b % a } else { x = a + 1 }; x }
fn f(a: int, b: int) -> int { half(a, b) or -5 }
fn g(a: int, b: int) -> int { rest(a, b) or -5 }`],
  ['each gets what the other had', `fn f(a: int, b: int) -> int { var x = a; var y = b; if a < b { y = x; x = 3 } else { x = y; y = 3 }; x / 2 - y / 3 }
fn g(a: int, b: int) -> int { var x = a; var y = b; if a % 3 == 1 { y = x + 1; x = y - 1 } else { x = y }; x / 2 - y / 3 }
fn h(a: int, b: int) -> int { var x = a; var y = b; if a < b { x = x * 3; y = x * 5 }; x / 2 - y / 3 }`],
  ['a minus in front', `fn f(a: int, b: int) -> int { if a < b { -a } else { a } }
fn g(a: int, b: int) -> int { if a % 3 == 0 { -(a + 1) } else { -a } }`],
  ['dividing with nothing left, on the right side only', `fn f(a: int, b: int) -> int { if a % 4 == 0 { a / 4 } else { a / 4 - 1 } }
fn g(a: int, b: int) -> int { if a % 2 != 0 { a / 2 } else { a / 2 + 1 } }
fn h(a: int, b: int) -> int { if a % 2 == 0 { a / 8 } else { b / 2 } }
fn k(a: int, b: int) -> int { var x = a; if a % 8 == 0 { x = x / 8; x = x / 8 } else { x = 1 }; x }
fn m(a: int, b: int) -> int { var x = a; if x % 2 == 0 { x = x + 1; x = x / 2 } else { x = x - 1 }; x }
fn n(a: int, b: int) -> int { if a % 2 == 0 { b / 2 } else { a + 1 } }
fn p(a: int, b: int) -> int { if a % 3 == 1 { a / 3 } else { b - 1 } }
fn q(a: int, b: int) -> int { if a % 3 == 0 { a / 3 } else { a - 1 } }
fn r(a: int, b: int) -> int { if a % 4 != 0 { a - 1 } else { a / 4 } }`],
  ['32 bits', `fn f(a: int, b: int) -> int { if a % 2 == 0 { (a & 255) + b } else { (a >> 3) - b } }
fn g(a: int, b: int) -> int { if a < b { (a << 5) * 3 } else { (a ^ b) + 1 } }
fn h(a: int, b: int) -> int { if (a & 6) == 2 { a | 1 } else { a + 1 } }`],
  ['a remainder', `fn f(a: int, b: int) -> int { if a % 16 == 0 { 1 } else { a % 16 } }
fn g(a: int, b: int) -> int { var n = 0; if a % 16 != 0 { n += 1 }; if a % 7 == 0 { n += 2 }; if a % 1 == 0 { n += 4 }; if (a + b % 100) % 8 == 0 { n += 8 }; n }
fn h(a: int, b: int) -> int { if a > b { (a % 1000) * (b % 1000) } else { (a % 1000003) * 3 - b % 5 } }`],
  ['two large numbers multiplied', `fn f(a: int, b: int) -> int { if a < b { a * b } else { 1 } }
fn g(a: int, b: int) -> int { if a % 2 == 0 { a * 3 } else { b * b } }`],
  ['a flag, and a number with a point', `fn f(a: int, b: int) -> int { let odd = a % 2 == 1; let r = if odd { a * 3 } else { b }; let s = if a < b { odd } else { b > 5 }; if s { r } else { r / 2 } }
fn g(a: int, b: int) -> int { var t = 1.5; var n = 0; if a % 3 == 0 { t = t * 2.0; n = a + 1 } else { t = t - 0.5; n = 7 }; n / 2 + int(t * 4.0) }`],
  ['a global, a list and something that fails stay as they are', `var total = 0
fn f(a: int, b: int) -> int { total = 3; if a < b { total += a } else { total -= 1 }; total }
fn g(a: int, b: int) -> int { let xs = [1, 2, 3]; let r = if a < b { xs[a % 3] or a } else { xs[5] or b }; r }
fn h(a: int, b: int) -> int { let r = if a < b { (a / b) or 1 } else { (a % b) or 2 }; r }
fn k(a: int, b: int) -> int { (if a < b { try { if a % 2 == 0 { fail }; a } else { b } } else { a / 2 }) }`],
  ['a condition that does something', `struct P { n: int }
fn bump(p: inout P) -> bool { p.n += 1; p.n % 2 == 0 }
fn f(a: int, b: int) -> int { var p = P{n: a % 100}; var x = 0; if bump(&p) { x = p.n * 3 } else { x = p.n - 1 }; x * 10 + p.n }
fn g(a: int, b: int) -> int { var p = P{n: 7}; var x = b; if a % 2 == 0 { p.n = 9; x = a / 2 } else { x = 3 }; x + p.n }
fn h(a: int, b: int) -> int { var p = P{n: 6}; let r = if a < b { if bump(&p) { a + 1 } else { 2 } } else { 3 }; r / 2 + p.n }
fn k(a: int, b: int) -> int { var p = P{n: 6}; var x = 1; if a < b { if bump(&p) { x = a + 1 } else { x = 2 } }; x / 2 + p.n }`],
  ['sums that the condition has worked out already, and some that look like it', `fn f(a: int, b: int) -> int { var x = a; if x + 1 <= b { x = x + 1; x = x + 1 }; x / 2 }
fn g(a: int, b: int) -> int { var x = a; var y = b; if x + 1 <= b { y = y + 1 }; x / 2 + y / 2 }
fn h(a: int, b: int) -> int { var x = a; if x + 1 <= b { x = x + 2 }; x / 2 }
fn k(a: int, b: int) -> int { var x = a; if x - b < 5 { x = b - x }; x / 2 }
fn l(a: int, b: int) -> int { var x = a; if x + 2 < b { x = x * 2 }; x / 2 }
fn m(a: int, b: int) -> int { var x = a; if x + 1 < b { x += 1 } else { x = 1 + x }; if x - 1 > b { x -= 1 }; if 3 * x > b { x = x * 3 }; x / 2 }
fn n(a: int, b: int) -> int { var x = a; if x * 2 < b { x = x + 2 } else { x = 2 * x }; x / 2 }
fn p(a: int, b: int) -> int { var x = a; if x + 1 < b { let t = x + 1; x = t * 2 } else { let t = 5; x = t + 1 }; x / 2 }
fn q(a: int, b: int) -> int { var x = a; var y = b; if x + 1 < b { x = b; y = x + 1 }; x / 2 + y / 2 }`],
  ['sums that only half of the condition has worked out', `fn f(a: int, b: int) -> int { var x = a; if a > b && a + 1 > 5 { x = 1 } else { x = a + 1 }; x / 2 }
fn g(a: int, b: int) -> int { var x = a; if a > b || a + 1 > 5 { x = a + 1 } else { x = 3 }; x / 2 }
fn h(a: int, b: int) -> int { var x = a; if a < b && a + 1 < b { x = a + 1 } else { x = b - 1 }; x / 2 }
fn k(a: int, b: int) -> int { var x = a; if !(a > b && a + 1 > 5) { x = a + 1 }; x / 2 }
fn l(a: int, b: int) -> int { var x = a; if (a < b && a - 1 < 5) || b % 2 == 0 { x = a - 1 }; x / 2 }
fn m(a: int, b: int) -> int { var x = a; if (a > b || a - 1 > 5) && b % 2 == 0 { x = a - 1 }; x / 2 }
fn n(a: int, b: int) -> int { var x = a; if a % 3 == 0 && (a > b || a - 1 > 5) { x = a - 1 } else { x = 7 }; x / 2 }
fn p(a: int, b: int) -> int { var x = a; if (a < b) == (a < 3 && a - 1 < b) { x = a - 1 }; x / 2 }
fn q(a: int, b: int) -> int { var x = a; if !(a >= b || a - 1 < 5) { x = 3 } else { x = a - 1 }; x / 2 }
fn r(a: int, b: int) -> int { var x = a; if !(a > b && a + 1 > 5) && b % 2 != 0 { x = a + 1 } else { x = 3 }; x / 2 }
fn s(a: int, b: int) -> int { var x = a; if !(a < b || a - 1 < 5) || b % 3 == 0 { x = a - 1 } else { x = 2 }; x / 2 }
fn t(a: int, b: int) -> int { let xs = [a, b, 3]; var x = 0; if (xs[0] or a + 1) <= b { x = a + 1 } else { x = 4 }; x / 2 }`],
  ['a condition with a name, of two answers that are there', `fn f(a: int, b: int) -> int { let xs = [a < b, b % 2 == 0]; if let v = xs[0] && xs[1] { if v { 1 } else { 2 } } else { 3 } }
fn g(a: int, b: int) -> int { let xs = [a < b, b % 2 == 0]; var x = 5; if let v = xs[0] || xs[1] { x = if v { a / 2 } else { b / 2 } } else { x = 3 }; x }`],
  ['a condition in two halves', `fn f(a: int, b: int) -> int { let xs = [a, b, 3, -1, a / 2]; var c = 0; var s = 0; while c < 4 { var d = c + 1; if d + 1 < 5 && (xs[d + 1] or 0) < (xs[d] or 0) { d += 1 }; s = s * 3 + d; c = d }; s }
fn g(a: int, b: int) -> int { let xs = [a, b, 3, -1, a / 2]; var c = 0; var s = 0; while c < 4 { let d = if c + 2 >= 5 || (xs[c + 1] or 0) > (xs[c + 2] or 0) { c + 1 } else { c + 2 }; s = s * 3 + d; c = d }; s }
fn h(a: int, b: int) -> int { let r = if a < b && a % 2 == 0 { a / 2 } else { b - 1 }; let s = if a < b || a % 2 == 0 { a / 2 } else { b - 1 }; r / 2 + s / 2 }
fn k(a: int, b: int) -> int { var x = 0; if a < 5 && b < 5 { x = 1 } else { x = a * 3 }; x }
fn l(a: int, b: int) -> int { var x = 0; if a < 5 || b < 5 { x = a * 3 } else { x = 1 }; x }
fn m(a: int, b: int) -> int { var x = 0; var y = b; if a < 5 && b < 5 { y = 3 }; if a < 5 || b < 5 { x = y / 2 }; if a > 5 && b % 2 == 0 { x = y / 2 + 1 } else if a > 5 || b % 3 == 0 { x = 9; y = 1 }; x + y / 2 }
fn n(a: int, b: int) -> int { let r = if a < b && a > 0 { if a % 2 == 0 && b % 2 == 0 { 1 } else { a * 3 } } else { if a % 2 == 0 || b % 2 == 0 { a - 1 } else { 2 } }; r / 2 }
fn p(a: int, b: int) -> int { let r = if a < 9 && a / b > 3 { 1 } else { 2 }; let s = if a < 9 || a / b > 3 { 3 } else { 4 }; let u = if a / b > 3 && a < 9 { 5 } else { 6 }; r * 100 + s * 10 + u }`],
  ['elements of lists, some of them missing', `fn f(a: int, b: int) -> int { let xs = [a, b]; var m = 0; if xs[1] < xs[0] { m = 1 }; let r = if xs[0] < xs[1] { 3 } else { 4 }; m * 10 + r }
fn g(a: int, b: int) -> int { let xs = [a, b]; var m = 5; let i = if a % 2 == 0 { 1 } else { 7 }; if xs[i] < xs[0] { m = a / 2 } else { m = b / 2 }; m }
fn h(a: int, b: int) -> int { let xs = [a, b, 5, 6]; var m = 0; for i in 1..4 { if xs[i] < xs[m] { m = i } }; var u = 1; for i in 0..4 { let j = i; if xs[j] <= xs[u] && i != u { u = j } }; m * 10 + u }
fn k(a: int, b: int) -> int { let xs = [a, b, 5]; var m = 0; var n = 0; for i in 0..5 { var t = i; if xs[i + 1] < xs[i] { t = i + 1 }; m = m * 5 + t; if i < 2 && xs[i] < b { n += i } else { n -= 1 } }; m * 100 + n }
fn l(a: int, b: int) -> int { let xs = [a, b]; let r = if xs[0] < xs[1] { a * 3 } else { b * 3 }; r / 2 }
fn n(a: int, b: int) -> int { let xs = [a, b]; var x = a; if xs[0] / xs[1] > 2 { x = 1 } else { x = a / 2 }; x }`],
  ['a condition that changes what it asked about', `var total = 0
fn up(n: int) -> bool { total = n; true }
fn f(a: int, b: int) -> int { total = 1; var x = 0; if total + 1 < b && up(b) { x = total + 1 }; x / 2 }
fn g(a: int, b: int) -> int { total = 1; var x = 0; if up(b) && total - 1 < a { x = total - 1 } else { x = 4 }; x / 2 }`],
  ['counting in a loop', `fn f(a: int, b: int) -> int { var n = a % 100000; var up = 0; var down = 0; for i in 0..200 { n = (n * 1103515 + 12345) % 2147483648; if n % 3 == 0 { up += n } else { down -= n }; if n > 1000000000 { up += 1 } }; up / 3 + down }
fn g(a: int, b: int) -> int { var n = a % 1000000; var steps = 0; if n < 1 { n = 1 - n }; while n != 1 && steps < 300 { n = if n % 2 == 0 { n / 2 } else { 3 * n + 1 }; steps += 1 }; steps }
fn h(a: int, b: int) -> int { var x = a; for i in 0..70 { x = if x % 2 == 0 { x + b % 3 } else { x * 2 + 1 } }; x }`],
];

// ---- random ones ----
const SMALL = () => String(rnd(10)), C = () => one([SMALL, SMALL, () => String(rnd(2000)), () => String(2 ** pick([4, 8, 16, 31, 32, 40]) + pick([-1, 0, 1]))]);
function body() {
  const vars = ['x', 'y', 'z'], v = () => pick(['x', 'x', 'y', 'z', 'a', 'b', 'i']); let temps = 0;
  const atom = () => (rnd(6) ? v() : C());
  const side = (d) => one([atom, atom, () => `${v()} + ${SMALL()}`, () => `${v()} ${pick(['+', '+', '-', '*'])} ${pick([1, 1, 2])}`, () => `${v()} - ${C()}`, () => `${atom()} + ${atom()}`, () => `${atom()} - ${atom()}`, () => `${1 + rnd(9)} * ${v()}`, () => `${1 + rnd(9)} * ${v()} + ${SMALL()}`, () => `${v()} * ${1 + rnd(9)} - ${v()}`,
    () => `${v()} / ${1 + rnd(9)}`, () => `${v()} / ${2 ** (1 + rnd(4))}`, () => `${v()} % ${1 + rnd(1000)}`, () => `(-${v()})`, () => `(${v()} ${pick(['&', '|', '^'])} ${atom()})`, () => `(${v()} ${pick(['>>', '<<', '>>>'])} ${rnd(9)})`, () => `${v()} * ${v()}`,
    () => `(${v()} % 1000) * (${v()} % 1000)`, () => `(${v()} + ${SMALL()}) / 2`, () => `(${v()} - ${v()}) % 97`, ...(d > 0 ? [() => value(d - 1), () => value(d - 1)] : []), ...(rnd(12) ? [] : [() => `(xs[${v()} & 3] or ${v()})`, () => `min(${v()}, ${v()})`])]);
  const cond = (d = 1, sure = false) => one([       // sure: one that can't fail
    () => `${v()} ${pick(['<', '<=', '>', '>='])} ${atom()}`, () => `${v()} ${pick(['<', '>'])} ${v()}`, () => `${v()} % ${pick([2, 2, 2, 3, 4, 5, 8, 16, 100])} ${pick(['==', '!='])} ${pick([0, 0, 0, 1])}`, () => `(${v()} & ${1 + rnd(15)}) ${pick(['==', '!='])} ${rnd(3)}`,
    'flag', () => `!flag`, () => `(${v()} + ${v()} % 9) % 4 == 0`, () => `${v()} == ${SMALL()}`, () => `${v()} ${pick(['+', '+', '-', '*'])} ${pick([1, 1, 2])} ${pick(['<', '<=', '>'])} ${v()}`,
    () => { const e = () => `xs[${pick([0, 1, 2, 3, `${v()} & 3`, `${v()} % 5`])}]`, o = () => (!sure && rnd(2) ? e() : `(${e()} or ${v()})`); return `${o()} ${pick(['<', '<=', '>'])} ${o()}`; }, ...(d ? [() => `${cond(0, sure)} && ${cond(0, sure)}`, () => `${cond(0, sure)} || ${cond(0, sure)}`] : [])]);
  const value = (d) => `(if ${cond()} { ${side(d)} } else ${rnd(5) ? `{ ${side(d)} }` : value(d - 1).slice(1, -1)})`;
  const sets = (x) => one([() => `${x} = ${side(1)}`, () => `${x} = ${side(0)}`, () => `${x} ${pick(['+=', '-='])} ${atom()}`, () => `${x} *= ${1 + rnd(5)}`, () => (rnd(3) ? `${x} += 1` : `${x} = ${value(0)}`)]);
  const some = () => { const n = pick([1, 1, 1, 2, 2, 3]); return Array.from({ length: n }, () => { if (rnd(9)) return sets(pick(vars)); const t = `t${temps++}`; return `let ${t} = ${side(0)}\n${pick(vars)} = ${t} + 1`; }).join('\n'); };
  const small = (x) => `if ${x} > ${2 ** LIM()} || ${x} < -${2 ** LIM()} { ${x} = ${x} % ${1000 + rnd(1e6)} }`;
  const line = () => one([() => `${pick(vars)} = ${value(1)}`, () => `${pick(vars)} = ${value(1)}`, () => `if ${cond()} { ${some()} } else { ${some()} }`, () => `if ${cond()} { ${some()} }`, () => `if ${cond()} { ${some()} }`, () => `if ${cond()} { ${some()} } else if ${cond()} { ${some()} } else { ${some()} }`,
    () => `flag = ${rnd(2) ? cond(1, true) : `if ${cond()} { ${cond(0, true)} } else { flag }`}`, () => `if ${cond()} { f = f * 0.5 } else { f = f + 1.5 }`, () => { const t = `t${temps++}`; return `let ${t} = ${value(1)}\n${pick(vars)} = ${t}`; }]);
  const L = ['let xs = [a, 3, b, -1]', `var x = ${pick(['a', 'a', 'b', 'a / 3'])}`, `var y = ${pick(['b', 'b', '1', 'a'])}`, `var z = ${pick(['0', '1', 'a', 'b'])}`, 'var flag = a > b', 'var f = 1.0', 'var h = 7'];
  const n = 1 + rnd(4), lines = Array.from({ length: n }, line), rounds = pick([1, 1, 3, 10, 40]); if (rnd(3)) lines.push(...vars.filter(() => rnd(3)).map(small));
  if (rnd(3)) L.push(`for i in 0..${rounds} {`, ...lines, 'h = (h * 31 + x % 1000003 + y % 1000003 - z % 1000003) % 1000000007', '}');
  else L.push('var i = 0', `while i < ${rounds} {`, ...lines, 'h = (h * 31 + x % 1000003 + y % 1000003 - z % 1000003) % 1000000007', 'i += 1', '}');
  return [...L, 'h + int(f) % 1000 + (if flag { 1 } else { 0 })'].join('\n');
}
const LIM = () => (rnd(15) ? pick([20, 40, 50]) : 60);      // a function with a number above 2^53 in it stays on JavaScript
const FNS = 6, program = () => Array.from({ length: FNS }, (_, k) => `fn f${k}(a: int, b: int) -> int {\n${body()}\n}`).join('\n');
const ARG = () => one([() => BigInt(rnd(10)), () => -BigInt(rnd(10)), () => BigInt(rnd(1000)), () => BigInt(rnd(2147483647)), () => -BigInt(rnd(2147483647)), () => BigInt(rnd(2147483647)) * 4194304n, () => pick(E), () => pick(E), () => { const m = near(); return m.length ? pick(m) * (rnd(3) ? 1n : -1n) : pick(E); }]);
const why = (m) => String(m).replace(/^! /, '').replace(/\n[^]*/, '').trim(), outside = (x) => (x > -P53 && x < P53 ? Number(x) : x);

// Where natively the test says no: the numbers right there are the ones to try
let planned = 0, sided = 0; const edges = new Set();
for (const [f, count] of [['planPick', (r) => { planned++; for (const t of r.tests) edges.add(t.most); }], ['sidesOf', () => sided++]]) { const was = S[f]; if (was) S[f] = (...a) => { const r = was(...a); if (r) count(r); return r; }; }
const near = () => [...edges].flatMap((m) => [m - 2n, m - 1n, m, m + 1n, m + 2n]).filter((x) => x <= TOP);

(async () => {
  let bad = 0, calls = 0, stops = 0, invalid = 0, elsewhere = 0; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pick-'));
  const wrong = (at, what, src) => { if (bad++ < 5) { console.log(`WRONG, ${at}: ${what}`); if (bad < 3) { console.log(src); fs.writeFileSync(`/tmp/pick_bad${bad}.spr`, src); } } };
  async function test(at, src, args) {
    const c = S.compile(src, { wasm: 'always' }); if (process.env.SHOW) console.log(src);
    if (c.errors.length) { const e = c.errors[0]; if (invalid++ < 2) console.log(`not a program (${at}): line ${e.line}: ${e.message}\n${src.split('\n')[e.line - 1]}`); return; }
    if (c.wasm.error) { wrong(at, `WebAssembly: ${c.wasm.error}`, src); return; }
    const fns = [...src.matchAll(/^fn (\w+)\(a: int, b: int\) -> int \{/gm)].map((m) => m[1]); elsewhere += fns.filter((f) => !c.wasm.fns.includes(f)).length;
    edges.clear(); S.nativeReport(S.compile(src, {}).ast);
    const js = await S.load(src, { wasm: false }), wa = await S.load(src, { wasm: 'always' }), fine = [], stopped = [];
    for (const f of fns) for (const a of args(f)) {
      const run = (m) => { try { return String(m.fns[f](...a.map(outside))); } catch (e) { return '! ' + e.message; } }, x = run(js), y = run(wa);
      calls++; if (x[0] === '!') stops++; (x[0] === '!' ? stopped : fine).push([f, a, x]); if (x !== y) wrong(at, `${f}(${a}) is ${why(x)} on JavaScript, ${why(y)} on WebAssembly`, src);
    }
    if (process.env.NATIVE === '0') return;
    // Which calls to make stands in a file, or clang would work out the answers while compiling. All those that work in one go, then those that stop, one by one.
    const text = `${src}\nfn go(which: int, a: int, b: int) -> int {\n${fns.map((f, i) => `if which == ${i} { return ${f}(a, b) }`).join('\n')}\n0\n}\nlet calls = split(text(read_file("calls") or new_bytes(0)), " ")\nfor i in 0..len(calls) / 3 { try { print(go(to_int(calls[3 * i]), to_int(calls[3 * i + 1]), to_int(calls[3 * i + 2]))) } else { print("no number") } }\n`;
    const most = at.startsWith('case') ? 1e9 : 12, stop = stopped.filter((_, i) => i % Math.ceil(stopped.length / most) === 0);
    const n = S.compile(text, {}), r = n.errors.length ? { reason: n.errors[0].message } : S.nativeReport(n.ast), exe = path.join(dir, 'p'); if (!r.ok) { wrong(at, `not native: ${r.reason}`, text); return; }
    buildNative(S, r, exe); const run = (list) => { fs.writeFileSync(path.join(dir, 'calls'), list.map(([f, a]) => [fns.indexOf(f), ...a].join(' ')).join(' ')); const x = cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000, cwd: dir }); return (x.stdout + x.stderr).trim(); };
    const got = run(fine).split('\n'); fine.forEach(([f, a, w], z) => { if (got[z] !== w) wrong(at, `${f}(${a}) is ${w} on JavaScript, ${got[z]} natively`, src); });
    stop.forEach((q) => { const x = run([q]); if (why(x) !== why(q[2])) wrong(at, `${q[0]}(${q[1]}) is ${why(q[2])} on JavaScript, ${x} natively`, src); });
  }
  const pairs = E.flatMap((a, i) => [[a, E[(i * 7 + 3) % E.length]], [a, 5n], [a, a], [a, -3n], [a, TOP], [a, P53 - 1n]]);
  const more = () => { const es = near(), k = es.length; return [...pairs, ...es.flatMap((x, i) => [[x, 5n], [5n, x], [x, x], [x, es[(i + 7) % k]], [-x, x], [x, -x], [-x, -x], [x - 3n, x], [-x, 3n], [-4n, -x], [x, TOP], [x - 1n, x - 2n]])]; };
  for (const [what, src] of CASES) await test(`case "${what}"`, src, more);
  for (let i = 0; i < N; i++) { const at = `seed ${seed}`, src = program(); await test(at, src, () => Array.from({ length: 24 }, () => [ARG(), ARG()])); }
  fs.rmSync(dir, { recursive: true });
  console.log(`pick: ${CASES.length} cases and ${N} programs, ${planned} planned natively and ${sided} for WebAssembly, ${stops} of ${calls} calls stop, ${elsewhere} functions stayed on JavaScript, ${invalid} not programs, ${bad} wrong`);
  process.exitCode = bad || invalid || !stops || (N && !planned && process.env.NATIVE !== '0') || (N && !sided) ? 1 : 0;
})();
