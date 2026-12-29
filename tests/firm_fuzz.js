// Functions that call themselves and can only fail because a place isn't in a list that they were handed: a test, and then a copy that can't fail,
// so it keeps no notes for undoing (`planFirm` in fastloops.js). Whatever the lists are like, every backend must give the same answers as JavaScript,
// and leave the same in the lists.
//   node tests/firm_fuzz.js [programs] [seed]        (count 0: only the cases, one for each rule)
// NATIVE=0 leaves native out; VALGRIND=1 also checks its memory; SPROUT=folder tests the compiler in another folder; ONLY='text|other' picks cases by name.
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), home = path.resolve(process.env.SPROUT || path.join(__dirname, '..'));
const S = require(path.join(home, 'src/load.js')), { buildNative } = require(path.join(home, 'src/native.js'));
const N = +(process.argv[2] || 40); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)];
// Each case is a program with `f`, the function, and `t(a, b, z)`: what it does with lists of a and of b numbers (z is 0, which the compiler doesn't know).
// [does it get a copy that can't fail, the program, 'native' if it isn't in WebAssembly]
const HEAD = `struct B { n: int, m: int }
struct P { x: int, y: float }
var g = B { n: 0, m: 0 }
fn list(n: int, z: int) -> [int] { let l: [int] = []; for i in 0..n { push(l, (i * 7 + 3 + z) % 10) }; l }
fn floats(n: int, z: int) -> [float] { let l: [float] = []; for i in 0..n { push(l, float(i + z) + 0.5) }; l }
fn less(xs: [int]) -> int { if len(xs) > 0 { let x = pop(xs) or 0; x } else { 0 } }
fn put(xs: [int], i: int, v: int) -> int <fails> { let was = xs[i]; xs[i] = v; was }
fn both(xs: [int], i: int, j: int) -> int <fails> { xs[i] = 77; xs[j] = 78; i }
`;
const two = 'fn t(a: int, b: int, z: int) -> str { let xs = list(a, z); let ys = list(b, z); let r = f(xs, ys, 4 + z) or -1; str(r) + " " + str(xs) + " " + str(ys) }';
const CASES = {
  'tries, and takes back': [true, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    var at = -1
    for i in 0..5 { if xs[i] % 2 == 1 { at = i } }
    if at < 0 || n < 0 { return ys[1] }
    let c = at % 3
    for d in 1..4 {
      let was = xs[at]
      xs[at] = d * 2; ys[c] = ys[c] + d
      if f(xs, ys, n - 1) > 90 { return d }
      xs[at] = was; ys[c] = ys[c] - d
    }
    7
  }
  ${two}`],
  'an answer in place of a failure': [true, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    if n <= 0 { return xs[2] }
    xs[3] = xs[3] + n; ys[n % 4] = xs[3]
    let r = f(xs, ys, n - 1) or -5
    xs[1] = r % 10
    r + xs[0] + ys[3]
  }
  ${two}`],
  'in a try of its own': [true, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    if n <= 0 { return 1 }
    var s = 0
    try { xs[n % 3] = n; s = f(xs, ys, n - 1); ys[2] = s } else { s = 50 }
    s + ys[n % 2]
  }
  ${two}`],
  'handed on, and not dealt with': [true, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    if n <= 0 { return 0 }
    xs[n % 5] = xs[n % 5] + 1; ys[n % 2] = n
    let r = f(xs, ys, n - 1)
    r + xs[4] * 2
  }
  ${two}`],
  'a place that what is at another place says': [true, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    if n <= 0 { return xs[2] }
    let far = ys[xs[0]] or -4
    ys[1] = n
    let r = f(xs, ys, n - 1)
    r * 10 + far + (xs[ys[0]] or 6)
  }
  ${two}`],
  'more than one call': [true, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    if n <= 0 { return xs[0] }
    xs[0] = xs[0] + 1; ys[n % 3] = n
    (f(xs, ys, n - 1) * 3 + f(xs, ys, n - 2) + ys[0]) % 1000
  }
  ${two}`],
  'a number says how long the lists have to be': [true, `fn f(xs: [int], ys: [int], n: int, left: int) -> int <fails> {
    if left == 0 { return 0 }
    var s = 0
    for i in 0..n { s += xs[i] * ys[n - 1 - i]; xs[i] = (xs[i] + left) % 10 }
    if f(xs, ys, n, left - 1) < 0 { return -1 }
    s + xs[0]
  }
  fn t(a: int, b: int, z: int) -> str { let xs = list(a, z); let ys = list(b, z); let r = f(xs, ys, 3 + z, 3) or -1; str(r) + " " + str(xs) + " " + str(ys) }`],
  'a table with rows, by two numbers': [true, `fn f(xs: [int], ys: [int], w: int, h: int, left: int) -> int <fails> {
    if left == 0 { return 0 }
    var s = 0
    for y in 0..h { for x in 0..w { s += xs[y * w + x]; xs[y * w + x] = s % 10 }; ys[y] = s }
    let r = f(xs, ys, w, h, left - 1) or -7
    s + r
  }
  fn t(a: int, b: int, z: int) -> str { let xs = list(a, z); let ys = list(b, z); let r = f(xs, ys, 2 + z, 2 + z, 3) or -1; str(r) + " " + str(xs) + " " + str(ys) }`],
  'the number that the test looks at is another one': [false, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    if n < 0 { return 0 }
    xs[n] = xs[n] + 1; ys[0] = n
    let r = f(xs, ys, n - 1)
    r + xs[n]
  }
  ${two}`],
  'the same, where it is dealt with': [null, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    if n < 0 { return 0 }
    if n > 9 { return 9 }
    xs[n] = xs[n] + 1; ys[0] = n
    let r = f(xs, ys, n + 1) or -3
    r + xs[n]
  }
  ${two}`],
  'the lists the other way round': [null, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    if n <= 0 { return 1 }
    xs[4] = n; ys[1] = xs[3]
    let r = f(ys, xs, n - 1) or -3
    ys[0] = r % 10
    r + xs[2]
  }
  ${two}`],
  'a list of its own handed on': [null, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    if n <= 0 { return xs[3] }
    let own = [n, 2, 3]
    xs[1] = ys[0]
    let r = f(own, ys, n - 1) or -3
    r + xs[2] + own[0]
  }
  ${two}`],
  'the same list twice': [true, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    if n <= 0 { return 1 }
    xs[1] = xs[1] + n; ys[2] = xs[1] % 10
    let r = f(xs, ys, n - 1) or -3
    r + xs[2]
  }
  fn t(a: int, b: int, z: int) -> str { let xs = list(a, z); let r = f(xs, xs, 4 + z) or -1; let q = f(xs, xs, b) or -2; str(r) + " " + str(q) + " " + str(xs) }`],
  'it takes something out of a list': [false, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    if n <= 0 { return xs[1] }
    ys[2] = n
    let x = pop(xs)
    let r = f(xs, ys, n - 1) or -3
    r + x + xs[0]
  }
  ${two}`],
  'a function it calls takes something out of a list': [false, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    if n <= 0 { return xs[1] }
    ys[2] = n
    let x = less(ys)
    let r = f(xs, ys, n - 1) or -3
    r + x + xs[0]
  }
  ${two}`],
  'it puts something in a list': [false, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    if n <= 0 { return xs[1] }
    push(ys, n)
    let r = f(xs, ys, n - 1) or -3
    r + ys[3]
  }
  ${two}`],
  'it can fail for another reason too': [false, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    if n <= 0 { return xs[1] }
    xs[0] = xs[0] + 1
    if xs[0] == 6 { fail }
    let r = f(xs, ys, n - 1) or -3
    xs[0] = xs[0] + 2
    r + ys[3]
  }
  ${two}`],
  'it divides by something that may be 0': [false, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    if n <= 0 { return xs[1] }
    xs[0] = xs[0] - 1
    let q = 100 / xs[0]
    let r = f(xs, ys, n - 1) or -3
    q + r + ys[3]
  }
  ${two}`],
  'it calls another function that can fail': [false, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    if n <= 0 { return xs[1] }
    xs[0] = xs[0] - 1
    let q = put(ys, n, 5)
    let r = f(xs, ys, n - 1) or -3
    q + r + ys[1]
  }
  ${two}`],
  'the same, where that is dealt with': [true, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    if n <= 0 { return xs[1] }
    xs[0] = xs[0] - 1
    let q = put(ys, n, 5) or 9
    let r = f(xs, ys, n - 1) or -3
    q + r + xs[2]
  }
  ${two}`],
  'another function fails after it wrote something': [true, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    if n <= 0 { return xs[1] }
    xs[0] = xs[0] - 1
    let q = both(ys, 0, n) or 9
    let r = f(xs, ys, n - 1) or -3
    q + r + xs[2] + (ys[0] or 5)
  }
  ${two}`],
  'a place in a list of its own': [false, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    if n <= 0 { return xs[1] }
    let own = list(n, 0)
    xs[0] = own[2]
    let r = f(xs, ys, n - 1) or -3
    r + ys[1]
  }
  ${two}`],
  'a place nobody can say anything about': [false, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    if n <= 0 { return xs[1] }
    ys[xs[0]] = n
    let r = f(xs, ys, n - 1) or -3
    r + ys[1]
  }
  ${two}`],
  'below 0': [true, `fn f(xs: [int], ys: [int], n: int, k: int) -> int <fails> {
    if n <= 0 { return xs[1] }
    ys[k - 2] = n; ys[k] = xs[k - 1]
    let r = f(xs, ys, n - 1, k) or -3
    r + ys[k - 2]
  }
  fn t(a: int, b: int, z: int) -> str { let xs = list(6, z); let ys = list(b, z); let r = f(xs, ys, 3 + z, a) or -1; str(r) + " " + str(xs) + " " + str(ys) }`],
  'undone from outside': [true, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    if n <= 0 { return xs[1] }
    xs[n % 4] = n + 20; ys[2] = ys[2] + n
    let r = f(xs, ys, n - 1) or -3
    r + ys[1]
  }
  fn t(a: int, b: int, z: int) -> str { let xs = list(a, z); let ys = list(b, z); var r = 0; try { r = f(xs, ys, 4 + z); if r > z { fail }; r += 1 } else { r = -r - 1 }; str(r) + " " + str(xs) + " " + str(ys) }`],
  'undone in the middle of it': [true, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    if n <= 0 { return xs[1] }
    var r = 0
    try { xs[n % 4] = n + 20; r = f(xs, ys, n - 1); if n % 2 == 1 { fail }; ys[2] = ys[2] + n } else { r = r * 2 + 1 }
    r + ys[1]
  }
  ${two}`],
  'a struct of the caller is changed': [true, `fn f(xs: [int], b: inout B, n: int) -> int <fails> {
    b.n += 1
    if n <= 0 { return xs[1] }
    xs[n % 4] = n + 20; b.m = b.m * 3 + xs[3]
    let r = f(xs, &b, n - 1) or -3
    r + b.m
  }
  fn t(a: int, b: int, z: int) -> str { let xs = list(a, z); var s = B { n: b, m: 1 }; let r = f(xs, &s, 4 + z) or -1; str(r) + " " + str(xs) + " " + str(s.n) + " " + str(s.m) }`],
  'the struct is one that everybody can see': [false, `fn f(xs: [int], b: inout B, n: int) -> int <fails> {
    g.n = n % 3
    if n <= 0 { return xs[1] }
    xs[g.n] = xs[g.n] + 1
    b.n = b.n + 3
    let r = f(xs, &b, n - 1) or -3
    r + xs[g.n]
  }
  fn t(a: int, b: int, z: int) -> str { let xs = list(a, z); g.n = 0; g.m = b; let r = f(xs, &g, 4 + z) or -1; let q = g.n; str(r) + " " + str(xs) + " " + str(q) }`, 'native'],
  'an index that is known because of the test before it': [true, `fn f(xs: [int], ys: [int], n: int, at: int) -> int <fails> {
    if n <= 0 || at < 0 || at >= len(ys) { return xs[1] }
    ys[at] = ys[at] + 1; xs[at % 3] = n
    let r = f(xs, ys, n - 1, at + 1) or -3
    ys[at] = ys[at] * 2
    r + xs[2]
  }
  fn t(a: int, b: int, z: int) -> str { let xs = list(a, z); let ys = list(b, z); let r = f(xs, ys, 4 + z, z) or -1; str(r) + " " + str(xs) + " " + str(ys) }`],
  'contracts': [true, `fn f(xs: [int], ys: [int], n: int) -> int <fails>
    requires n < 9
    ensures result < 1000 {
    if n <= 0 { return xs[1] }
    xs[n % 4] = n + 20; ys[2] = ys[2] + n
    let r = f(xs, ys, n - 1) or -3
    r + ys[1]
  }
  ${two}`],
  'it gives back a text': [true, `fn f(xs: [int], ys: [int], n: int) -> str <fails> {
    if n <= 0 { return "end " + str(xs[1]) }
    xs[n % 4] = n + 20; ys[2] = ys[2] + n
    let r = f(xs, ys, n - 1) or "no"
    r + " " + str(ys[1])
  }
  fn t(a: int, b: int, z: int) -> str { let xs = list(a, z); let ys = list(b, z); let r = f(xs, ys, 4 + z) or "failed"; r + " " + str(xs) + " " + str(ys) }`],
  'it gives back a struct': [true, `fn f(xs: [int], ys: [int], n: int) -> P <fails> {
    if n <= 0 { return P { x: xs[1], y: 0.5 } }
    xs[n % 4] = n + 20; ys[2] = ys[2] + n
    let r = f(xs, ys, n - 1) or P { x: -3, y: 1.0 }
    P { x: r.x + ys[1], y: r.y * 1.5 }
  }
  fn t(a: int, b: int, z: int) -> str { let xs = list(a, z); let ys = list(b, z); let r = f(xs, ys, 4 + z) or P { x: -1, y: 0.0 }; str(r.x) + " " + str(r.y) + " " + str(xs) + " " + str(ys) }`],
  'it gives back a list': [true, `fn f(xs: [int], ys: [int], n: int) -> [int] <fails> {
    if n <= 0 { return [xs[1]] }
    xs[n % 4] = n + 20; ys[2] = ys[2] + n
    let r = f(xs, ys, n - 1) or [ys[0]]
    [len(r), ys[1], n]
  }
  fn t(a: int, b: int, z: int) -> str { let xs = list(a, z); let ys = list(b, z); let r = f(xs, ys, 4 + z) or [0]; str(r) + " " + str(xs) + " " + str(ys) }`],
  'it gives back nothing': [true, `fn f(xs: [int], ys: [int], n: int) <fails> {
    if n <= 0 { xs[1] = 9; return }
    xs[n % 4] = n + 20; ys[2] = ys[2] + n
    try { f(xs, ys, n - 1) } else { ys[0] = 44 }
    xs[2] = xs[2] + ys[1]
  }
  fn t(a: int, b: int, z: int) -> str { let xs = list(a, z); let ys = list(b, z); var r = 1; try { f(xs, ys, 4 + z) } else { r = 2 }; str(r) + " " + str(xs) + " " + str(ys) }`],
  'floats, and yes and no': [true, `fn f(xs: [float], on: [bool], n: int) -> float <fails> {
    if n <= 0 { return xs[1] }
    xs[n % 4] = xs[n % 4] * 1.5; on[n % 2] = !on[2]
    let r = f(xs, on, n - 1) or -3.0
    r + xs[3] + (if on[1] { 1.0 } else { 0.0 })
  }
  fn t(a: int, b: int, z: int) -> str { let xs = floats(a, z); let on = array(b, z == 0); let r = f(xs, on, 4 + z) or -1.0; str(r) + " " + str(xs) + " " + str(on) }`],
  'structs in a list': [true, `fn f(ps: [P], ys: [int], n: int) -> int <fails> {
    if n <= 0 { return ps[1].x }
    ps[n % 4].x = ps[n % 4].x + n; ps[0].y = float(ys[1]); ys[2] = ps[3].x
    let r = f(ps, ys, n - 1) or -3
    ps[2] = ps[1]
    r + ps[3].x
  }
  fn t(a: int, b: int, z: int) -> str { let ps: [P] = []; for i in 0..a { push(ps, P { x: i + z, y: 0.5 }) }; let ys = list(b, z); let r = f(ps, ys, 4 + z) or -1; str(r) + " " + str(ps) + " " + str(ys) }`],
  'texts in a list': [true, `fn f(ws: [str], ys: [int], n: int) -> int <fails> {
    if n <= 0 { return len(ws[1]) }
    let was = ws[n % 4]
    ws[n % 4] = was + str(n); ys[2] = len(ws[3])
    let r = f(ws, ys, n - 1) or -3
    ws[0] = was
    r + ys[1]
  }
  fn t(a: int, b: int, z: int) -> str { let ws: [str] = []; for i in 0..a { push(ws, "w" + str(i + z)) }; let ys = list(b, z); let r = f(ws, ys, 4 + z) or -1; str(r) + " " + join(ws, ",") + " " + str(ys) }`],
  'bytes, which it only looks at': [true, `fn f(u: bytes, ys: [int], n: int) -> int <fails> {
    if n <= 0 { return u[1] }
    ys[2] = u[n % 4]
    let r = f(u, ys, n - 1) or -3
    r + ys[1]
  }
  fn t(a: int, b: int, z: int) -> str { let u = new_bytes(a); let ys = list(b, z); let r = f(u, ys, 4 + z) or -1; str(r) + " " + str(ys) }`],
  'numbers in bytes': [true, `fn f(u: bytes, ys: [int], n: int) -> int <fails> {
    if n <= 0 { return u[1] }
    write_i32(u, n % 3, ys[1] * 1000 + n); u[0] = u[0] + 1
    let r = f(u, ys, n - 1) or -3
    write_f32(u, 0, float(r)); ys[0] = read_i32(u, 1) % 100
    r + u[5]
  }
  fn t(a: int, b: int, z: int) -> str { let u = new_bytes(a * 2); let ys = list(b, z); let r = f(u, ys, 4 + z) or -1; str(r) + " " + str(u) + " " + str(ys) }`],
  'bytes copied, as many as a number says': [true, `fn f(u: bytes, v: bytes, k: int, n: int) -> int <fails> {
    if n <= 0 || k < 0 { return u[1] }
    v[0] = v[0] + n
    copy_bytes(u, 1, v, 0, k)
    let r = f(u, v, k, n - 1) or -3
    copy_bytes(v, 2, u, 0, 3)
    r + u[k] * 3
  }
  fn t(a: int, b: int, z: int) -> str { let u = new_bytes(6 + z); var r = ""; let v = new_bytes(8 + z); for i in 0..6 { try { v[i] = i + 9 } else { } }; let c = f(u, v, b - 1, a) or -1; r = str(c) + " " + str(u) + " " + str(v); let s = slice(u, 0, a) or u; let d = f(s, u, 2 + z, b) or -1; r + " " + str(d) + " " + str(u) }`],
  'what it is handed comes from itself': [true, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    if n <= 0 { return xs[1] }
    xs[n % 4] = n + 20; ys[2] = ys[2] + n
    let r = f(xs, ys, min(n - 1, f(xs, ys, n - 2))) or -3
    r + ys[1]
  }
  ${two}`],
  'a small one, with tests before anything else': [true, `fn f(xs: [int], n: int, left: int) -> int <fails> {
    if left <= 0 { return 0 }
    if n > 50 { return 1 }
    xs[0] = xs[0] + 1
    f(xs, n + 1, left - 1) + f(xs, n + 2, left - 2) + xs[0]
  }
  fn t(a: int, b: int, z: int) -> str { let xs = list(a, z); let r = f(xs, z, b) or -1; str(r) + " " + str(xs) }`],
  'the way out of loops': [true, `fn f(xs: [int], ys: [int], n: int) -> int <fails> {
    var s = 0
    for i in 0..4 {
      if xs[i] == 0 { continue }
      for j in 0..3 { if ys[j] > 7 { break }; ys[j] = ys[j] + 1; if n > 0 && f(xs, ys, n - 1) > 20 { return s + ys[0] } }
      s += xs[i]
    }
    s
  }
  ${two}`],
};
// ---- random ones: a function that goes down by one, with places in its lists that hang on numbers which stay the same, or don't
function program() {
  const L = [], ints = ['w', 'k'], lists = ['xs', 'ys'], fails = rnd(8) === 0 ? 1 : 0; let id = 0, odd = false;
  const at = (v) => pick([() => String(rnd(5)), () => `(n % ${1 + rnd(5)})`, () => pick(v.i), () => pick(v.i), () => `(${pick(v.i)} + ${rnd(3)})`, () => `(w - 1 - ${pick(v.i)})`, () => `(${pick(v.i)} / 2)`, () => `(${pick(v.i)} * w + ${pick(v.i)})`, () => `min(${pick(v.i)}, ${rnd(5)})`, () => `(${pick(v.i)} - 1)`])();
  const raw = rnd(3) === 0, spot = (v) => `${pick(raw ? ['xs', 'ys', 'us'] : lists)}[${at(v)}]`, num = (v) => pick([at(v), at(v), `4 * ${at(v)}`]);
  const E = (v, d) => (d <= 0 ? pick([() => pick(v.i), () => pick(v.n), () => String(rnd(9)), () => spot(v)])() : pick([() => `(${E(v, d - 1)} + ${E(v, d - 1)})`, () => `(${E(v, d - 1)} - ${E(v, d - 1)})`, () => `(${E(v, d - 1)} * 3)`, () => spot(v), () => `(${spot(v)} or ${rnd(9)})`, () => `(${E(v, d - 1)} % 7)`, () => `max(${E(v, d - 1)}, ${rnd(9)})`])());
  const C = (v) => `${E(v, 1)} ${pick(['<', '>', '==', '!=', '<=', '>='])} ${E(v, 0)}`;
  const me = () => { const same = rnd(5) > 0; if (!same) odd = true; const w = same ? 'w' : pick(['w', 'k', '3', 'w - 1']), k = same ? 'k' : pick(['k', 'w', '1', 'k - 1']), l = rnd(12) ? 'xs, ys' : pick(['ys, xs', 'xs, xs', 'ys, ys']); return `f(${l}, ${w}, ${k}, n - ${1 + rnd(2)}${b ? ', &b' : ''}${raw ? ', us' : ''})`; };
  const b = rnd(3) === 0; let calls = 0;
  const S1 = (v, deep) => pick([
    () => `${spot(v)} = ${E(v, 1)} % 100`, () => `${spot(v)} = ${E(v, 1)} % 100`, () => `${pick(v.s)} = (${E(v, 2)}) % 1000`, () => { const x = `l${id++}`, r = `let ${x} = ${E(v, 1)} % 50`; v.n.push(x); return r; },
    () => { const x = `i${id++}`, r = `let ${x} = ${pick([`${pick(v.i)} % ${1 + rnd(5)}`, `n % ${1 + rnd(4)}`, `${pick(v.i)} / 2`])}`; v.i.push(x); return r; },
    () => (deep < 1 ? `s = s + 1` : `if ${C(v)} { ${B(v, deep - 1)} }${rnd(2) ? ` else { ${B(v, deep - 1)} }` : ''}`),
    () => { if (deep < 1) return `s = s + ${rnd(5)}`; const i = `i${id++}`; return `for ${i} in 0..${pick(['w', 'w', '4', 'k', '3'])} { ${B({ i: [...v.i, i, i], n: [...v.n, i], s: v.s }, deep - 1)} }`; },
    () => (deep < 1 || rnd(3) ? `s = (s * 3 + ${E(v, 0)}) % 1000` : `try { ${B(v, deep - 1)}${rnd(3) ? '' : `; if ${C(v)} { fail }`} } else { ${B(v, 0)} }`),
    () => (b ? `b.${pick(['n', 'm'])} = (${E(v, 1)}) % 100` : `s = s + 2`), () => (fails ? `if ${C(v)} { fail }` : 's = s + 3'),
    ...(raw ? some(3, () => () => pick([() => `write_i32(us, ${num(v)}, ${E(v, 1)})`, () => `write_f32(us, ${num(v)}, float(${E(v, 1)}))`, () => `s = (s + read_i32(us, ${num(v)}) % 100) % 1000`, () => `copy_bytes(us, ${num(v)}, us, ${num(v)}, ${pick(['4', '3', 'w', 'k', `${pick(v.i)} - 1`])})`, () => `s = (s + (read_i32(us, ${num(v)}) or 5) % 100) % 1000`])()) : []),
    ...some(3, () => () => { if (calls >= 3) return 's = s + 1'; calls++; return pick([() => `s = (s + ${me()}) % 1000`, () => `s = (s + (${me()} or ${rnd(9)})) % 1000`, () => `if ${me()} > ${rnd(500)} { ${pick(['return s', B(v, 0), 's += 1'])} }`, () => `try { ${B(v, 0)}; s = (s * 2 + ${me()}) % 1000; ${B(v, 0)} } else { ${B(v, 0)} }`])(); }),
  ])();
  function some(n, f) { return Array.from({ length: n }, f); }
  const B = (v, deep) => { const w = { i: [...v.i], n: [...v.n], s: v.s }; return some(1 + rnd(3), () => S1(w, deep)).join('; '); };
  const v = { i: [...ints], n: ['s', 'n', 'w', 'k'], s: ['s'] };
  const text = [`if n <= 0 { return ${pick([spot(v), String(rnd(9)), 'w'])} }`, 'var s = n', B(v, 2), B(v, 2), ...(calls ? [] : [`s = (s + ${me()}) % 1000`]), B(v, 1), 's'];
  L.push(`fn f(xs: [int], ys: [int], w: int, k: int, n: int${b ? ', b: inout B' : ''}${raw ? ', us: bytes' : ''}) -> int <fails> {\n${text.join('\n')}\n}`);
  L.push(`fn t(a: int, b: int, z: int) -> str { let xs = list(a * 2, z); let ys = list(b * 2, z); ${raw ? `let us = new_bytes(${pick(['a * 4', 'b * 4', 'a + 9', '40'])} + z); ` : ''}${b ? 'var q = B { n: 1, m: 2 }; ' : ''}let r = f(xs, ys, ${1 + rnd(4)} + z, ${rnd(4)} + z, 4 + z${b ? ', &q' : ''}${raw ? ', us' : ''}) or -1; str(r) + " " + str(xs) + " " + str(ys)${raw ? ' + " " + str(us)' : ''}${b ? ' + " " + str(q.n) + " " + str(q.m)' : ''} }`);
  return L.join('\n');
}
const why = (m) => String(m).replace(/^! /, '').replace(/\n[^]*/, '').replace(/^(contract broken: .* \(line \d+\)) with .*/, '$1').trim(), SIZES = [0, 1, 2, 3, 4, 5, 6];
(async () => {
  let bad = 0, calls = 0, stops = 0, web = 0, native = 0, dropped = 0, programs = 0; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'firm-')), exe = path.join(dir, 'p'); fs.writeFileSync(path.join(dir, 'zero'), '0');
  const wrong = (what, src) => { if (bad++ < 5) { fs.writeFileSync(`/tmp/firm_bad${bad}.spr`, src); console.log(`WRONG: ${what}   (/tmp/firm_bad${bad}.spr)`); } };
  async function check(name, src, want, where) {
    const c = S.compile(src, { wasm: 'always' }); if (c.errors.length) { dropped++; if (name[0] !== '#' || process.env.WHY) console.log(`not a program (${name}): line ${c.errors[0].line}: ${c.errors[0].message}\n${src.split('\n')[c.errors[0].line - 1]}`); if (name[0] !== '#') bad++; return; } programs++;
    if (c.wasm.error) return wrong(`${name}: WebAssembly: ${c.wasm.error}`, src); if (where !== 'native' && !c.wasm.fns.includes('f')) return wrong(`${name}: f isn't in WebAssembly: ${JSON.stringify(c.wasm.skipped)}`, src);
    if (typeof want === 'boolean' && where !== 'native' && !!c.wasm.firms !== want) wrong(`${name}: ${want ? 'no' : 'a'} copy that can't fail in WebAssembly`, src); web += c.wasm.firms || 0;
    const js = await S.load(src, { wasm: false }), wa = await S.load(src, { wasm: 'always' }), fine = [];
    for (const a of SIZES) for (const b of SIZES) {
      const run = (m) => { try { return String(m.fns.t(a, b, 0)); } catch (e) { return '! ' + e.message; } }, x = run(js), y = run(wa); calls++; if (x[0] === '!') stops++; else fine.push([a, b, x]);
      if (x !== y && (x[0] !== '!' || y[0] !== '!')) wrong(`${name}: t(${a}, ${b}) is ${why(x)} on JavaScript, ${why(y)} on WebAssembly`, src);
    }
    if (process.env.NATIVE === '0' || (name[0] === '#' && programs % (+process.env.NATIVE || 4))) return;
    const test = `${src}\nlet zero = to_int(text(read_file("zero") or new_bytes(0))) or 1\n${fine.map(([a, b]) => `print(t(${a} + zero, ${b} + zero, zero))`).join('\n')}\n`, n = S.compile(test, {}), r = n.errors.length ? { reason: n.errors[0].message } : S.nativeReport(n.ast);
    if (!r.ok) return wrong(`${name}: not native: ${r.reason}`, test); const has = r.ir.includes('$firm('); if (has) native++; if (typeof want === 'boolean' && has !== want) wrong(`${name}: ${want ? 'no' : 'a'} copy that can't fail natively`, src);
    const mem = process.env.VALGRIND === '1'; try { buildNative(S, r, exe, mem ? { portable: true, check: true } : { portable: programs % 2 === 0 }); } catch (e) { return wrong(`${name}: doesn't build: ${why(e.message)}`, test); }
    const x = mem ? cp.spawnSync('valgrind', ['-q', '--error-exitcode=9', '--leak-check=full', exe], { encoding: 'utf8', timeout: 120000, cwd: dir }) : cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000, cwd: dir }), got = x.stdout.split('\n');
    if (mem && x.status === 9) wrong(`${name}: valgrind: ${x.stderr.split('\n').slice(0, 3).join(' ')}`, test);
    for (const [i, [a, b, w]] of fine.entries()) if (got[i] !== w) { wrong(`${name}: t(${a}, ${b}) is ${w} on JavaScript, ${got[i]} natively${x.stderr ? `: ${x.stderr.slice(0, 100)}` : ''}`, test); break; }
  }
  const only = process.env.ONLY ? process.env.ONLY.split('|') : null; for (const [n, [want, src, where]] of Object.entries(CASES)) if (!only || only.some((o) => n.includes(o))) await check(n, HEAD + src, want, where);
  if (!only) for (let i = 0; i < N; i++) { const at = seed; await check(`# seed ${at}`, HEAD + program(), null); }
  fs.rmSync(dir, { recursive: true });
  console.log(`${programs} programs, ${calls} calls, ${stops} of them stop; copies that can't fail: ${web} in WebAssembly, ${native} natively; ${dropped} not programs, ${bad} wrong`);
  process.exitCode = bad || (N >= 40 && !only && (dropped > N / 3 || web < N / 8)) ? 1 : 0;
})();
