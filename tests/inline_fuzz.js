// Small functions that a loop calls, and small structs that it works with: while the backends are at work, the functions stand in the place of
// their calls, and such a struct is as many variables as it has fields (src/inline.js). Here functions change what they were handed, or what
// that came from, and what's worked out next to them; they stop, fail, leave early and call each other; and everything that has an order writes
// down when its turn came. The program as written, as JavaScript, has to say the same as the JavaScript of the rewritten one, as WebAssembly
// and as native code.
//   node tests/inline_fuzz.js [programs] [seed]        0 programs: only the cases. NATIVE=0, VALGRIND=1, ONLY='text|other' and SPROUT=folder as in the others
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), home = process.env.SPROUT || path.join(__dirname, '..');
const S = require(path.join(home, 'src/load.js')), { buildNative } = require(path.join(home, 'src/native.js'));
const N = +(process.argv[2] || 60), native = process.env.NATIVE !== '0', mem = !!process.env.VALGRIND, only = process.env.ONLY && new RegExp(process.env.ONLY); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)], often = (p) => rnd(100) < p;

const TYPES = `struct V { x: float, y: float, z: float }
struct P { i: int, f: float, on: bool }
struct Q { a: V, p: P, k: int }
struct W { xs: [int], fs: [float], ps: [P], n: int, f: float, v: V, q: Q }
fn mix(h: int, x: int) -> int <pure> { (h * 31 + x % 1000 + 1000) % 1000003 }
fn mixf(h: int, x: float) -> int <pure> { mix(h, if x > -1000000.0 && x < 1000000.0 { int(x * 8.0) } else { 7 }) }
fn mixv(h: int, v: V) -> int <pure> { mixf(mixf(mixf(h, v.x), v.y), v.z) }
fn mixp(h: int, p: P) -> int <pure> { mix(mixf(mix(h, p.i), p.f), if p.on { 1 } else { 0 }) }
fn mixq(h: int, q: Q) -> int <pure> { mix(mixp(mixv(h, q.a), q.p), q.k) }
fn row(n: int, q: int) -> [int] { let l: [int] = []; var z = q + 1; for i in 0..n { z = (z * 131 + 17) % 10007; push(l, z % 41 - 20) }; l }
fn floats(n: int, q: int) -> [float] { let l: [float] = []; for x in row(n, q + 7) { push(l, float(x) / 4.0) }; l }
fn thing(q: int) -> P <pure> { P { i: q % 7, f: float(q % 9) / 2.0, on: q % 3 == 0 } }
fn spot(q: int) -> V <pure> { V { x: float(q % 5), y: float(q % 7) / 2.0, z: float(q % 3) - 1.0 } }
fn both(q: int) -> Q <pure> { Q { a: spot(q + 1), p: thing(q + 2), k: q % 6 } }
fn world(n: int, q: int) -> W { let ps: [P] = []; for i in 0..min(n, 5) { push(ps, thing(q + i)) }; W { xs: row(n, q), fs: floats(n, q), ps: ps, n: n, f: float(q % 5) / 2.0, v: spot(q + 3), q: both(q + 4) } }
fn mixb(h: int, b: bool) -> int <pure> { mix(h, if b { 3 } else { 5 }) }
fn sum(h0: int, l: [int]) -> int <pure> { var h = mix(h0, len(l)); for x in l { h = mix(h, x) }; h }
fn whole(h0: int, w: W) -> int { var h = mixq(mixv(mixf(mix(sum(h0, w.xs), w.n), w.f), w.v), w.q); for x in w.fs { h = mixf(h, x) }; for p in w.ps { h = mixp(h, p) }; mix(h, len(w.ps)) }
var g = world(6, 3)
var gl = row(6, 9)
var gn = 6
var gf = 1.5
var gv = spot(3)
let K = 4
let BIG = 3037000500
var seen = 1
fn note(k: int) -> int { seen = mix(seen, k); k }
fn notef(x: float) -> float { seen = mixf(seen, x); x }
`;
// fns: [{ code, value, fails, refs }]: f0, f1 and so on. refs: they also get a reference to a part of something that they can reach by another name
const GO = (fns) => `fn go(which: int, n: int, q: int) -> int {
  g = world(n, q + 100); gl = row(n, q + 200); gn = n; gf = float(q % 11) / 4.0; gv = spot(q + 5); seen = 1
  var w = world(n, q)
  let v = spot(q + 9)
  var h = which
${fns.map((f, i) => { const go = (w, r) => `f${i}(${f.value ? w : `&${w}`}, ${f.refs ? `&${r}, ` : ''}v, n, q)${f.fails ? ' or 5' : ''}`; return `  if which == ${i} { h = ${f.refs ? `if q % 4 == 0 { ${go('g', 'g.v')} } else if q % 4 == 1 { ${go('g', 'gv')} } else if q % 4 == 2 { ${go('w', 'w.v')} } else { ${go('w', 'g.q.a')} }` : go('w')} }`; }).join('\n')}
  mix(mixf(mix(sum(mixv(whole(whole(mix(h, h / 1000), w), g), gv), gl), gn), gf), seen)
}
`;

// ---- one case for each rule in inline.js ----
// [what, the functions that stand in its loops | the structs that are as many variables there, its code, functions it needs]. In names, _ becomes the number of the case.
const CASES = [
  // what's handed over
  ['numbers in, a number out', 'two_ |', 'for i in 0..n { h = mix2_(h, two_(i, q)) }', 'fn two_(a: int, b: int) -> int { a * 3 + b % 7 }\nfn mix2_(h: int, x: int) -> int { for i in 0..1 { h = h }; mix(h, x) }'.replace('for i in 0..1 { h = h }; ', 'var s = h; for i in 0..1 { s = s + i }; ')],
  ['a variable that a later argument changes', 'two_ |', 'var x = q % 5\n  for i in 0..n { h = h * 7 % 10007 + two_(x, { x += 3; x }) }', 'fn two_(a: int, b: int) -> int { a * 10 + b }'],
  ['a variable outside that a later argument changes', 'two_ |', 'for i in 0..n { h = h * 7 % 10007 + two_(gn, up_()) }', 'fn two_(a: int, b: int) -> int { a * 10 + b }\nfn up_() -> int { for i in 0..1 { gn += 2 }; note(gn) }'.replace('note(gn)', 'gn')],
  ['a variable outside that the function changes', 'f_ |', 'for i in 0..n { h = h * 7 % 10007 + f_(gn) }', 'fn f_(k: int) -> int { gn += 1; k * 10 + gn }'],
  ['a field that the function changes', 'f_ f_ |', 'for i in 0..n { h = h * 7 % 10007 + f_(g.n) + f_(g.q.k) }', 'fn f_(k: int) -> int { g.n += 1; g.q.k += 2; k * 10 + g.n }'],
  ['a struct that the function changes', 'f_ | v', 'for i in 0..n { h = mixf(h, f_(g.v)); g.v.y += 1.0 }', 'fn f_(v: V) -> float { g.v.x = v.y + 9.0; v.x + g.v.x * 2.0 }'],
  ['a struct whose place is taken by another', 'f_ | v', 'for i in 0..n { h = mixf(h, f_(g.v, float(i))) }', 'fn f_(v: V, z: float) -> float { g = world(2, 5); v.x + g.v.x * 2.0 + z }'],
  ['a big struct that the function changes', '|', 'for i in 0..n { h = mix(h, f_(g)) }', 'fn f_(w: W) -> int { g.n += 1; w.n * 10 + g.n }'],
  ['a big struct that stays as it is', 'at_ |', 'for i in 0..n { h = mix(h, at_(w, i)) }', 'fn at_(w: W, i: int) -> int { (w.xs[i] or 3) * w.n }'],
  ['a list whose place is taken by another', 'f_ |', 'for i in 0..n { h = mix(h, f_(gl, i)) }', 'fn f_(xs: [int], i: int) -> int { gl = [i, 7]; (xs[i] or 5) * 10 + len(gl) }'],
  ['a list that is a value', 'f_ |', 'for i in 0..n { h = mix(h, f_([i, 7, i * 2], i % 4)) }', 'fn f_(xs: [int], i: int) -> int { (xs[i] or 5) * 10 + len(xs) }'],
  ['a whole number where a float is wanted', 'half_ half_ |', 'for i in 0..n { h = mixf(h, half_(i)); h = mixf(h, half_(i + q % 3)) }', 'fn half_(x: float) -> float { x / 2.0 + x * x }'],
  ['a whole number that is divided', 'part_ |', 'let k = 4\n  for i in 0..n { h = mixf(h, part_(i, k)) }', 'fn part_(x: float, k: float) -> float { x / k }'],
  ['whole numbers that are the same as floats', 'less_ less_ | p', 'let m = 9007199254740992\n  let k = m + 1\n  for i in 0..n { if less_(m, k) { h += 1 }; if less_(m + i % 2, m + 1 - i % 2) { h += 2 }; let p = V { x: m, y: k, z: 0.5 }; if p.x < p.y { h += 4 } }', 'fn less_(a: float, b: float) -> bool { a < b }'],
  ['whole numbers in a struct of floats', 'v3_ | p r', 'let k = 4\n  for i in 0..n { let p = V { x: i, y: k, z: n }; let r = v3_(k, i, 2); h = mixf(h, p.x / p.y + p.z / p.y + r.y / r.x) }', 'fn v3_(x: float, y: float, z: float) -> V { V { x: x, y: y, z: z } }'],
  ['a minus and a constant', 'f_ |', 'for i in 0..n { h = mixf(h, f_(-1.5, K, true)) }', 'fn f_(x: float, k: int, on: bool) -> float { if on { x * float(k) } else { x } }'],
  ['a text', 'tag_ |', 'var s = ""\n  for i in 0..n { s = tag_(s, "ab", i); if len(s) > 40 { s = "x" } }\n  h = mix(h, len(s) + (code(s) or 3))', 'fn tag_(s: str, t: str, i: int) -> str { if i % 2 == 0 { return s + t }; t + str(i) + s }'],
  ['another function as an argument', 'one_ one_ two_ |', 'for i in 0..n { h = mix(h, two_(one_(i), one_(q))) }', 'fn two_(a: int, b: int) -> int { a * 10 + b }\nfn one_(a: int) -> int { let z = a % 9; z * z }'],
  ['the function itself as an argument', 'one_ one_ |', 'for i in 0..n { h = mix(h, one_(one_(i))) }', 'fn one_(a: int) -> int { let z = a % 9; z * z + 1 }'],
  ['whole numbers where the function gives a float', 'f_ |', 'for i in 0..n { h = mixf(h, f_(i - q % 4) / 4.0) }', 'fn f_(k: int) -> float { if k > 2 { return 1 }; if k > 1 { return k }; 0.5 }'],
  // used once: does it stand where it's used?
  ['used once, and it changes something', 'f_ |', 'for i in 0..n { h = mix(h, f_(up_(3))) }', 'fn up_(k: int) -> int { for i in 0..2 { gn += k }; gn % 100 }\nfn f_(a: int) -> int { gn * 10 + a }'],
  ['used once, and it is not there', 'f_ |', 'for i in 0..n + 3 { let y = if i < n { 2 } else { BIG }; h = mix(h, f_(w.xs[i], y) or 4) }', 'fn f_(a: int, k: int) -> int { k * k % 5 + a }'],
  ['used once, after a change', 'f_ |', 'for i in 0..n { h = mix(h, f_(gn)) }', 'fn up_(k: int) -> int { for i in 0..2 { gn += k }; gn % 100 }\nfn f_(a: int) -> int { up_(2) * 10 + a }'],
  // in which order
  ['a sum that is too large, before one in the function', 'over_ |', 'let x = if n > 3 { BIG } else { 2 }\n  for i in 0..n {\n    h = mix(h, over_(\n      x * x,\n      x))\n  }', 'fn over_(a: int, b: int) -> int {\n  let z = b * b + 1\n  a % 5 + z % 7\n}'],
  ['the same, and what is handed over comes later there', 'over_ |', 'let x = if n > 3 { BIG } else { 2 }\n  for i in 0..n {\n    h = mix(h, over_(\n      x * x,\n      x))\n  }', 'fn over_(a: int, b: int) -> int {\n  (b * b) % 7 + a % 5\n}'],
  ['too large, and only needed sometimes', 'some_ |', 'let x = if n > 3 { BIG } else { 2 }\n  for i in 0..n { h = mix(h, some_(q % 2 == 0, x * x * i)) }', 'fn some_(on: bool, a: int) -> int { if on { a % 9 } else { 1 } }'],
  ['too large, and never needed', 'none_ |', 'let x = if n > 3 { BIG } else { 2 }\n  for i in 0..n { h = mix(h, none_(x * x * i)) }', 'fn none_(a: int) -> int { 3 }'],
  ['two that are too large', 'two_ |', 'let x = if n > 3 { BIG } else { 2 }\n  for i in 0..n {\n    h = mix(h, two_(\n      x * x,\n      x * x + 1))\n  }', 'fn two_(a: int, b: int) -> int { b % 7 + a % 5 }'],
  // (of two things that go wrong it has to be the first one: they're on lines of their own, so that what the program says tells which)
  ['too large, before a contract', 'f_ |', 'let x = if n > 3 { BIG } else { 2 }\n  for i in 0..n { h = mixf(h, float(x * x) +\n    f_(float(x))) }', 'fn f_(k: float) -> float requires k < 100.0 { let z = k * 0.5; z * z }'],
  ['too large, before something is added', 'f_ |', 'let x = if n > 3 { BIG } else { 2 }\n  for i in 0..n { h = mix(h, x * x % 5 +\n    f_(x)) }', 'fn f_(k: int) -> int {\n  var z = k\n  z += 9223372036854775000\n  z % 7 }'],
  ['too large, before a call that stays', 'f_ |', 'let x = if n > 3 { BIG } else { 2 }\n  for i in 0..n { h = mix(h, x * x % 5 +\n    f_(x)) }', 'fn low_(k: int) -> int <pure> { var s = 0; for i in 0..2 {\n  s = s / 2 + k * k }; s }\nfn f_(k: int) -> int { let z = low_(k); z % 7 + z % 3 }'],
  ['too large, before a place that is not there', 'f_ |', 'let x = if n > 3 { BIG } else { 2 }\n  for i in 0..n { try { h = mix(h, x * x % 5 + f_(w.xs[i * 3])) } else { h += 1 } }', 'fn f_(k: int) -> int { let z = k % 7; z * z + k }'],
  ['a float of what is too large, before a place that is not there', 'f_ |', 'for i in 0..n + 3 { let y = if i < n { 2 } else { BIG }; try { h = mixf(h, float(y * y) + f_(w.fs[i])) } else { h += 1 } }', 'fn f_(k: float) -> float { let z = k * 0.5; z * z + k }'],
  ['a place that is not there, before something stops', 'f_ |', 'for i in 0..n + 3 { let y = if i < n { 2 } else { BIG }; try { h = mix(h, w.xs[i] + f_(y * y)) } else { h += 1 } }', 'fn f_(k: int) -> int { let z = k % 7; z * z + k % 9 }'],
  ['a float that somebody changes, before it is read', 'two_ |', 'for i in 0..n { h = mixf(h, up_(0.5) + two_(gf)) }', 'fn up_(k: float) -> float { for i in 0..2 { gf = gf * 0.5 + k }; gf }\nfn two_(k: float) -> float { let z = k * 0.5; z * z + k }'],
  ['a place that is not there, before what is too large', 'f_ |', 'let x = if n > 3 { BIG } else { 2 }\n  for i in 0..n { try { h = mix(h, w.xs[i + n] + f_(x * x)) } else { h += 1 } }', 'fn f_(k: int) -> int { let z = k % 7; z * z + k % 9 }'],
  ['what somebody changes, before it is read', 'two_ |', 'for i in 0..n { h = mix(h, up_(3) * 10 + two_(gn)) }', 'fn up_(k: int) -> int { for i in 0..2 { gn += k }; gn % 100 }\nfn two_(k: int) -> int { let z = k % 5; z * z + k }'],
  ['two floats made of what is too large', 'f_ |', 'let x = if n > 3 { BIG } else { 2 }\n  for i in 0..n { h = mixf(h, f_(\n    float(x * x),\n    float(x * x))) }', 'fn f_(a: float, b: float) -> float { b * 0.5 + a }'],
  ['a minus that is too large', 'f_ |', 'let x = if n > 3 { BIG } else { 2 }\n  let m = if n > 2 { 0 - 9223372036854775807 - 1 } else { 5 }\n  for i in 0..n { h = mixf(h, f_(\n    float(x * x), m)) }', 'fn f_(a: float, m: int) -> float { float(-m) + a }'],
  ['too large, though nobody asks', 'f_ |', 'let x = if n > 3 { BIG } else { 2 }\n  for i in 0..n { if f_(i > 20, x * x) { h += 1 } }', 'fn f_(on: bool, a: int) -> bool { on && a > 5 }'],
  ['too large, and so is something in a call', 'f_ |', 'let x = if n > 3 { BIG } else { 2 }\n  for i in 0..n { h = mixf(h, f_(\n    float(x * x), x)) }', 'fn low_(k: int) -> float <pure> { var s = 0; for i in 0..2 {\n  s = s / 2 + k * k }; float(s) }\nfn f_(a: float, m: int) -> float { low_(m) + a }'],
  ['everything in its turn', 'note note note note |', 'for i in 0..n { h = mix(h, note(i) + (w.xs[i] or 2) * note(q % 7) - note(3) * note(i + 1)) }'],
  ['what is read before somebody changes it', 'up_ up_ |', 'for i in 0..n { h = mix(h, gn + up_(1) * 3 + gn); h = mix(h, (gl[0] or 1) + up_(i) + (gl[0] or 1)) }', 'fn up_(k: int) -> int { gn += k; gl = [gn, 5]; gn * 2 }'],
  ['several, of which one stays a call', 'two_ |', 'for i in 0..n { let l = [gn, up_(3), two_(i)]; h = sum(h, l) }', 'fn up_(k: int) -> int { for i in 0..2 { gn += k }; gn }\nfn two_(k: int) -> int { let z = k % 5; z * z }'],
  ['a text of what is outside, before that', 'two_ |', 'for i in 0..n { let l = [str(gn), str(up_(3)), str(two_(i))]; for s in l { h = mix(h, code(s) or 4) } }', 'fn up_(k: int) -> int { for i in 0..2 { gn += k }; gn }\nfn two_(k: int) -> int { let z = k % 5; z * z }'],
  ['a text that somebody changes, before that', 'two_ |', 'for i in 0..n { let l = [str(up_(3)), str(two_(gn))]; for s in l { h = mix(h, code(s) or 4) } }', 'fn up_(k: int) -> int { for i in 0..2 { gn += k }; gn }\nfn two_(k: int) -> int { let z = k % 5; z * z + k }'],
  ['a function that is replaced', 'f_ |', 'next_ = add_\n  for i in 0..n { h = mix(h, next_(f_(i))) }', 'fn add_(z: int) -> int { z + 1 }\nfn more_(z: int) -> int { z * 3 }\nvar next_ = add_\nfn swap_(k: int) { for i in 0..k { next_ = more_ } }\nfn f_(k: int) -> int { swap_(k); let z = k % 4; z * z }'],
  ['a question that asks a function', 'f_ f_ |', 'for i in 0..n { if f_(i) > 3 { h += 5 } else { h += f_(q % 7) }; if (w.xs[i] or 2) > gn % 9 { h += 1 } }', 'fn f_(k: int) -> int { gn += k; let z = k % 4; z * z }'],
  ['a question that may have no answer', 'f_ f_ |', 'for i in 0..n { if f_(w.xs[i * 2]) > 3 { h += 5 } else { h += 1 }; let a = f_(w.xs[i + 2]) or 5; h = mix(h, a) }', 'fn f_(k: int) -> int { let z = k % 4; z * z + k }'],
  ['a struct outside that somebody changes', 'up_ up_ |', 'for i in 0..n { h = mixf(h, gv.x + up_(1.5) + gv.x); h = mixv(h, gv); h = mixf(h, up_(0.5) - gv.x) }', 'fn up_(k: float) -> float { gv.x += k; gv.x * 2.0 }'],
  ['only if the left side says so', 'odd_ odd_ |', 'for i in 0..n { if i % 3 != 0 && odd_(i) { h = mix(h, 5) }; if i % 2 == 0 || odd_(i + 1) { h = mix(h, 6) } }', 'fn odd_(k: int) -> bool { seen = mix(seen, k); let z = k % 4; z * z > 2 }'],
  ['only if the place is not there', 'f_ f_ |', 'for i in 0..n { h = mix(h, w.xs[i + 2] or f_(i)); h = mix(h, (w.xs[f_(i) % 9] or 4)) }', 'fn f_(k: int) -> int { seen = mix(seen, k); let z = k % 4; z * z }'],
  ['on both sides of an or', 'f_ f_ |', 'for i in 0..n { h = mix(h, { f_(i) + w.xs[i * 2] } or f_(q % 5)) }', 'fn f_(k: int) -> int { gn += k; seen = mix(seen, gn); let z = k % 4; z * z }'],
  ['only one side of an if', 'f_ f_ f_ |', 'for i in 0..n { h = mix(h, if f_(i) > 3 { f_(q % 7) } else { f_(2) + i }) }', 'fn f_(k: int) -> int { seen = mix(seen, k); let z = k % 4; z * z }'],
  // where a value goes
  ['the place first, and then the value', 'note note |', 'for i in 0..n { try { w.xs[note(i) % 7] = note(q % 11) } else { h += 1 } }'],
  ['a place in a list in a list', 'f_ note |', 'let grid = [[1, 2, 3], [4], [5, 6]]\n  for i in 0..n { try { grid[note(i)][over_(i)] = f_(i) } else { h += 1 } }\n  for l in grid { h = sum(h, l) }', 'fn over_(k: int) -> int { var z = BIG; for i in 0..1 { z = if k > 2 { BIG } else { 2 } }; z * z % 3 }\nfn f_(k: int) -> int { let l = [k, 2]; let z = l[k] or 3; z + k }'],
  ['a list in a list that the value replaces', 'swap_ |', 'let grid = [[1, 2, 3], [4], [5, 6]]\n  for i in 0..n { let was = grid[0] or [9]; try { grid[0][0] = swap_(grid, i) } else { h += 1 }; for l in grid { h = sum(h, l) }; h = sum(h, was) }', 'fn swap_(g: [[int]], k: int) -> int { try { g[0] = [k, 8, k] } else { }; k * 3 }'],
  ['adding to what the value changes', 'set_ |', 'for i in 0..n { try { w.xs[0] += set_(w.xs, i) } else { h += 1 }; h = sum(h, w.xs) }', 'fn set_(xs: [int], k: int) -> int { try { xs[0] = k } else { }; 3 }'],
  ['adding what is too large to a place that is not there', 'f_ |', 'for i in 0..n + 3 { let y = if i < n { 2 } else { BIG }; try { w.xs[i] += f_(y) } else { h += 1 } }', 'fn f_(k: int) -> int { let z = k * k; z % 7 + z % 5 }'],
  ['a list that the value replaces', 'f_ |', 'for i in 0..n { try { gl[i] = f_(i) } else { h += 1 }; h = sum(h, gl) }', 'fn f_(k: int) -> int { gl = [k, k + 1, k + 2]; k * 2 + 50 }'],
  ['a number of the place that the value changes', 'f_ |', 'gn = 0\n  for i in 0..n { try { w.xs[gn] = f_(i) } else { h += 1 } }', 'fn f_(k: int) -> int { gn += 1; k * 2 + gn }'],
  ['a list that the value makes longer or shorter', 'less_ more_ |', 'for i in 0..n { try { w.xs[len(w.xs)] = more_(w.xs, i) } else { h += 1 }; try { w.xs[len(w.xs) - 1] = less_(w.xs) } else { h += 3 } }', 'fn more_(xs: [int], k: int) -> int { push(xs, k); k + 1 }\nfn less_(xs: [int]) -> int { pop(xs) or 4 }'],
  ['a number that is added to', 'f_ f_ f_ |', 'for i in 0..n { gn += f_(i); try { w.xs[i % 5] += f_(q % 5) } else { h += 1 }; w.n += f_(1) }', 'fn f_(k: int) -> int { gn += k; let z = gn % 6; z * z + k }'],
  ['a place that is not there, before the value', 'f_ |', 'for i in 0..n { try { w.xs[i + 3] += f_(i) } else { h += 1 } }', 'fn f_(k: int) -> int { let z = if k > 6 { BIG } else { 2 }; z * z % 7 }'],
  ['a field of a struct in a list', 'f_ f_ thing thing |', 'for i in 0..n { try { w.ps[i].i = f_(w.ps, i) } else { h += 1 }; try { w.ps[0].f = float(f_(w.ps, 1)) } else { h += 2 } }', 'fn f_(ps: [P], k: int) -> int { try { ps[0] = thing(k) } else { }; k * 2 }'],
  ['a field whose struct is replaced', 'f_ spot |', 'for i in 0..n { g.v.x = f_(i); h = mixv(h, g.v) }', 'fn f_(k: int) -> float { g.v = spot(k); float(k) + 0.5 }'],
  ['a map', 'f_ key_ |', 'let m: map[int] = dict()\n  for i in 0..n { m[key_(i)] = f_(i) }\n  h = mix(h, len(keys(m)))\n  for k in keys(m) { h = mix(h, len(k)) }', 'fn key_(k: int) -> str { seen = mix(seen, k); let z = k % 3; "k" + str(z * z * 7) }\nfn f_(k: int) -> int { seen = mix(seen, k + 1); let z = k % 4; z * z }'],
  // how a function ends
  ['leaving early', 'sign_ |', 'for i in 0..n { h = mix(h, sign_(i - q % 5)) }', 'fn sign_(k: int) -> int { if k > 0 { return 1 }; if k < 0 { return -1 }; 0 }'],
  ['leaving early, one if in another', 'f_ |', 'for i in 0..n { h = mix(h, f_(i, q % 4)) }', 'fn f_(a: int, b: int) -> int { let z = a % 5; if z > 1 { if b > 1 { return z * 2 }; seen = mix(seen, z) } else { return b }; let y = z + b; y * 10 }'],
  ['leaving early on both sides', 'f_ |', 'for i in 0..n { h = mix(h, f_(i)) }', 'fn f_(a: int) -> int { if a % 3 == 0 { return 7 } else if a % 3 == 1 { seen = mix(seen, a); return a } else { seen = mix(seen, 1); return a * 2 }; 5 }'],
  ['leaving a function that gives nothing', 'f_ |', 'for i in 0..n { f_(w, i) }', 'fn f_(w: W, i: int) { if i % 3 == 0 { return }; try { w.xs[i] = i } else { seen = mix(seen, i) }; if i > 4 { return }; push(w.fs, 0.5) }'],
  ['leaving in the middle of a question', '|', 'for i in 0..n { h = mix(h, f_(i) * 2) }', 'fn f_(a: int) -> int { if { if a % 5 == 3 { return 7 }; a % 2 == 0 } { return 5 }; a }'],
  ['leaving in the middle of leaving', '|', 'for i in 0..n { h = mix(h, f_(i) * 2) }', 'fn f_(a: int) -> int { return { if a % 5 == 3 { return 7 }; a * 2 } }'],
  ['leaving in the middle of something', '|', 'for i in 0..n { h = mix(h, f_(i) + g_(i)) }', 'fn f_(a: int) -> int { let z = if a % 3 == 0 { return 7 } else { a }; z * 2 }\nfn g_(a: int) -> int { try { if a % 2 == 0 { return 4 }; gl[a] = 5; 1 } else { 2 } }'],
  ['with a loop in it', '|', 'for i in 0..n { h = mix(h, f_(i % 5)) }', 'fn f_(a: int) -> int { var s = 0; for i in 0..a { s += i }; s }'],
  ['one that calls itself', '|', 'for i in 0..min(n, 9) { h = mix(h, fib_(i)) }', 'fn fib_(k: int) -> int { if k < 2 { return k }; fib_(k - 1) + fib_(k - 2) }'],
  ['two that call each other', '|', 'for i in 0..n { h = mix(h, if even_(i) { 3 } else { 4 }) }', 'fn even_(k: int) -> bool { if k == 0 { true } else { odd_(k - 1) } }\nfn odd_(k: int) -> bool { if k == 0 { false } else { even_(k - 1) } }'],
  ['too long to stand there', '|', 'for i in 0..n { h = mix(h, f_(i)) }', `fn f_(a: int) -> int { var s = a; ${Array.from({ length: 24 }, (_, i) => `s = (s * ${i + 3} + 1) % 1009`).join('; ')}; s }`],
  ['a match and an if that finds something', 'f_ | p', 'for i in 0..n { h = mix(h, f_(w, i)) }', 'enum Shape_ { Dot, Box(a: int, b: int) }\nfn f_(w: W, i: int) -> int { let s = if i % 2 == 0 { Shape_.Dot } else { Shape_.Box(i, 3) }; let a = match s { Dot => 1, Box(x, y) => x * y }; let p = P { i: a, f: 0.5, on: true }; if let r = w.ps[i] { return r.i + p.i }; a }'.replace(/Shape_/g, 'Shape0')],
  ['one that can fail', '|', 'for i in 0..n { h = mix(h, f_(w, i) or 3) }', 'fn f_(w: W, i: int) -> int <fails> { w.n += 1; w.xs[i * 2] + w.n }'.replace('w.n += 1; ', '')],
  ['with a try of its own', 'put_ put_ |', 'for i in 0..n { h = mix(h, put_(w, i)); try { h += put_(w, i + 1); w.xs[i * 3] = 5 } else { h += 1 } }', 'fn put_(w: W, i: int) -> int { try { w.xs[i] = 7; w.fs[i + 2] = 0.5; 1 } else { 2 } }'],
  ['undone, with all that it wrote', 'put_ |', 'for i in 0..n { h = mix(h, { put_(w, i); w.xs[i + 3] } or 6) }', 'fn put_(w: W, i: int) { gn += i; try { w.xs[i] = gn } else { }; push(w.fs, 1.0) }'],
  ['a function that it is given', '|', 'for i in 0..n { h = mix(h, on_(fn(z: int) -> int { z * 2 + q % 3 }, i)) }', 'fn on_(f: fn(int) -> int, i: int) -> int { f(i) + 1 }'],
  // contracts
  ['what it requires', 'f_ note note |', 'for i in 0..n { h = mix(h, f_(note(i), note(2))) }', 'fn f_(k: int, m: int) -> int requires k < 9 { seen = mix(seen, k + m); k * 2 }'],
  ['what it requires, by a function', 'f_ fine_ |', 'for i in 0..n { h = mix(h, f_(w, i * 2)) }', 'fn fine_(w: W, k: int) -> bool <pure> { k < len(w.xs) + 9 }\nfn f_(w: W, k: int) -> int requires fine_(w, k) { w.xs[k] or 4 }'],
  ['two things that it requires', 'f_ |', 'for i in 0..n { h = mix(h, f_(i, q % 14)) }', 'fn f_(a: int, b: int) -> int requires a < 13 requires b < 12 && a >= 0 { a * b }'],
  ['what it promises, and cannot be proven', '|', 'for i in 0..n { h = mix(h, f_(i * 3)) }', 'fn f_(a: int) -> int ensures result < 20 { a * 2 % 31 }'],
  ['an assertion in it', 'f_ |', 'for i in 0..n { h = mix(h, f_(i, w.n)) }', 'fn f_(a: int, b: int) -> int { let z = a * 2; assert z + b != 14; z }'],
  ['an invariant about a struct', 'step_ | p', 'var p = P { i: 0, f: 1.0, on: true }\n  for i in 0..n invariant p.i >= 0 && p.i < 40 { p = step_(p, i) }\n  h = mixp(h, p)', 'fn step_(p: P, i: int) -> P { P { i: p.i + i, f: p.f * 0.5, on: !p.on } }'],
  ['a loop that has to go down', 'step_ | p', 'var p = P { i: n * 2, f: 1.0, on: true }\n  while p.i > 0 decreases p.i { p = step_(p); h = mixp(h, p) }', 'fn step_(p: P) -> P { P { i: p.i - (if p.i == 6 { 0 } else { 1 }), f: p.f + 0.5, on: !p.on } }'],
  // structs that change by reference
  ['a struct that is changed there', 'step_ | p', 'var p = thing(q)\n  for i in 0..n { step_(&p, i); h = mixp(h, p) }', 'fn step_(p: inout P, k: int) { p.i += k; p.f *= 0.5; if k % 3 == 0 { p.on = !p.on } }'],
  ['a part of a struct', 'step_ step_ | r', 'var r = both(q)\n  for i in 0..n { step_(&r.p, i); step_(&w.q.p, r.p.i % 5); h = mixq(h, r) }', 'fn step_(p: inout P, k: int) { p.i += k; p.f *= 0.5; if k % 3 == 0 { p.on = !p.on } }'],
  ['a struct that is replaced there', 'new_ | p', 'var p = thing(q)\n  for i in 0..n { h = mix(h, new_(&p, i)); h = mixp(h, p) }', 'fn new_(p: inout P, k: int) -> int { let was = p.i; p = P { i: k, f: p.f + 1.0, on: p.on || k > 3 }; was }'],
  ['twice the same one', '|', 'var p = thing(q)\n  for i in 0..n { two_(&p, &p); h = mixp(h, p) }', 'fn two_(a: inout P, b: inout P) { a.i += 1; b.i *= 2; a.f += float(b.i) }'],
  ['a struct, and a number in it', '|', 'var p = thing(q)\n  for i in 0..n { f_(&p, p.i); h = mixp(h, p) }', 'fn f_(p: inout P, k: int) { p.i += 1; p.f = float(p.i * 10 + k) }'],
  ['a struct in a list', '|', 'for i in 0..n { try { step_(&w.ps[i % 6], i) } else { h += 1 } }', 'fn step_(p: inout P, k: int) { p.i += k; p.f *= 0.5 }'],
  ['a struct that a loop goes over', 'step_ |', 'for &p in w.ps { step_(&p, q % 7); h = mixp(h, p) }', 'fn step_(p: inout P, k: int) { p.i += k; p.f *= 0.5 }'],
  ['one outside, with another in its place', '|', 'for i in 0..n { f_(&g.v, float(i)) }', 'fn f_(v: inout V, z: float) { g.v = spot(int(z) + 1); v.x = z; seen = mixv(seen, g.v) }'],
  ['a struct in the place of one that somebody holds', 'set_ step_ thing |', 'for &p in w.ps { for i in 0..3 { set_(&p, i); step_(&p, i) }; h = mixp(h, p) }\n  h = mixf(h, f_(&g.v) + f_(&gv) + f_(&w.v))', 'fn set_(p: inout P, k: int) { p = thing(k + p.i) }\nfn step_(p: inout P, k: int) { p.i += k; p.f *= 0.5 }\nfn new_(v: inout V, z: float) { v = V { x: z, y: v.x, z: 1.0 } }\nfn f_(v: inout V) -> float { var t = 0.0; for i in 0..3 { new_(&g.v, float(i)); new_(&gv, t); new_(&v, v.x + 0.5); t = t * 0.5 + v.x; v.x += 1.0 }; t }'],
  ['another struct in the place of what it was given', '|', 'for i in 0..n { f_(&gv, float(i)); h = mixv(h, gv) }', 'fn f_(v: inout V, z: float) { gv = spot(int(z) + 1); v.x = z; seen = mixv(seen, gv) }'],
  ['a big struct that is changed there', 'put_ spot |', 'for i in 0..n { put_(&w, i) }', 'fn put_(w: inout W, i: int) { w.n += i; push(w.xs, w.n); if w.n % 5 == 0 { w.xs = [w.n]; w.v = spot(i) } }'],
  // structs as so many variables
  ['made in the loop', 'add_ dot_ v3_ | c d p', 'for i in 0..n { let p = V { x: float(i), y: 1.0, z: 0.5 }; let d = v3_(p.y, p.x, 2.0); let c = add_(p, d); h = mixf(h, dot_(c, p)) }', 'fn v3_(x: float, y: float, z: float) -> V { V { x: x, y: y, z: z } }\nfn add_(a: V, b: V) -> V { V { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z } }\nfn dot_(a: V, b: V) -> float { a.x * b.x + a.y * b.y + a.z * b.z }'],
  ['the smallest and the largest', 'v3_ v3_ | hi lo', 'var lo = V { x: 99.0, y: 99.0, z: 99.0 }\n  var hi = V { x: -99.0, y: -99.0, z: -99.0 }\n  for i in 0..len(w.fs) - 2 { let a = w.fs[i] or 0.0; let b = w.fs[i + 1] or 0.0; let c = w.fs[i + 2] or 0.0; lo = v3_(min(lo.x, a), min(lo.y, b), min(lo.z, c)); hi = v3_(max(hi.x, a), max(hi.y, b), max(hi.z, c)) }\n  h = mixv(mixv(h, lo), hi)', 'fn v3_(x: float, y: float, z: float) -> V { V { x: x, y: y, z: z } }'],
  ['numbers that change places', '| p', 'var p = spot(q)\n  for i in 0..n { p = V { x: p.y, y: p.x + 0.5, z: p.x }; h = mixv(h, p) }'],
  ['round and round', '| p', 'var p = spot(q)\n  for i in 0..n { p = V { x: p.y, y: p.z, z: p.x }; h = mixv(h, p) }'],
  ['fields as they are written', 'note note note notef notef notef notef notef notef v3_ | a r', 'for i in 0..n { let a = V { z: notef(1.5), x: notef(float(i)), y: notef(0.5) }; h = mixv(h, a); let r = Q { k: note(i), p: P { on: note(3) > i, i: note(q % 9), f: 0.5 }, a: v3_(notef(2.0)) }; h = mixq(h, r) }', 'fn v3_(x: float) -> V { V { z: notef(x), y: x, x: notef(x + 1.0) } }'],
  ['picked by an if', '| a p', 'var p = spot(q)\n  for i in 0..n { let a = if i % 2 == 0 { V { x: 1.0, y: p.x, z: 0.5 } } else if i % 3 == 0 { p } else { let z = p.y + 1.0; V { x: z, y: z * 0.5, z: 2.0 } }; h = mixv(h, a); p = if a.x > 1.0 { V { x: p.y, y: p.x, z: a.z } } else { a } }\n  h = mixv(h, p)'],
  ['a struct in a struct', 'turn_ | r', 'var r = both(q)\n  for i in 0..n { r = turn_(r, i); r.a.x += 0.5; r.p = P { i: r.k, f: r.a.y, on: !r.p.on }; h = mixq(h, r) }\n  h = mixq(h, r)', 'fn turn_(r: Q, i: int) -> Q { Q { k: r.p.i + i, a: V { x: r.a.z, y: r.a.x, z: r.a.y * 0.5 }, p: P { i: r.k, f: r.a.x, on: r.p.on } } }'],
  ['a part with something to do before', 'note note note | r', 'for i in 0..n { let r = Q { k: h % 5, a: { h += note(2); V { x: 1.0, y: float(h % 9), z: 0.5 } }, p: P { i: note(3), f: 0.5, on: note(4) > i } }; h = mixq(h, r) }'],
  ['a part of it, picked by an if', 'note | r', 'var r = both(q)\n  for i in 0..n { r = Q { a: if i % 2 == 0 { V { x: r.a.y, y: r.a.x, z: 0.0 } } else { r.a }, p: P { i: note(r.k) % 9, f: r.a.x, on: true }, k: r.p.i + 1 }; h = mixq(h, r) }'],
  ['all of it at once', 'thing | a', 'let l: [P] = []\n  for i in 0..n { let a = P { i: i, f: 0.5, on: i > 2 }; push(l, a); if a == thing(i) { h = mix(h, 4) }; h = mixp(h, a) }\n  for p in l { h = mixp(h, p) }'],
  ['a copy, while the original changes', '| a p', 'var p = spot(q)\n  for i in 0..n { let a = p; p.x += 1.0; p.y = a.x; h = mixv(mixv(h, a), p) }'],
  ['a copy of what is outside', '| a', 'for i in 0..n { let a = g.v; g.v.x += 1.0; g.v = V { x: a.y, y: g.v.x, z: a.x }; h = mixv(mixv(h, a), g.v) }'],
  ['with a part from a list', 'note thing |', 'var p = thing(q)\n  for i in 0..n { let r = Q { a: v, p: w.ps[i] or thing(note(i)), k: 1 }; h = mixq(h, r) }\n  h = mixp(h, p)'],
  ['from a list, or not', 'note thing |', 'for i in 0..n { let p = if i % 2 == 0 { w.ps[i] or thing(note(i)) } else { P { i: 1, f: 0.5, on: true } }; h = mixp(h, p) }'],
  ['another one from a list', 'note thing |', 'var p = thing(q)\n  for i in 0..n { p.i += 1; p = w.ps[i] or thing(note(i)); h = mixp(h, p) }'],
  ['changed here and elsewhere', '|', 'var p = thing(q)\n  for i in 0..n { p.i += 1; slow_(&p); p.f += 1.0; h = mixp(h, p) }', 'fn slow_(p: inout P) { for i in 0..2 { p.i += i + 1; p.f *= 0.5 } }'],
  ['from a list', 'thing |', 'for i in 0..n { let p = w.ps[i] or thing(i); h = mixp(h, p) }'],
  ['too many fields', 'both spot spot thing |', 'for i in 0..n { let l = Big0 { a: both(i), b: spot(i), c: i, d: 0.5, e: 1.5 }; h = mixq(h, l.a); h = mixv(h, l.b) }', 'struct Big0 { a: Q, b: V, c: int, d: float, e: float }'],
  ['the loop is left', '| p', 'var p = spot(q)\n  for i in 0..n { p.x += 1.0; if p.x > 4.0 { break }; if i % 2 == 0 { continue }; p.y += p.x }\n  h = mixv(h, p)'],
  ['the function is left', '| p', 'var p = spot(q)\n  for i in 0..n { p.x += 1.0; if p.x > 5.0 { return mixv(h, p) } }\n  h = mixv(h, p)'],
  ['undone in the loop', '| p', 'var p = thing(q)\n  for i in 0..n { try { p.i += 1; p = P { i: p.i * 2 % 11, f: p.f + 0.5, on: !p.on }; w.xs[i + 2] = p.i } else { p.f += 9.0 }; h = mixp(h, p) }'],
  ['undone with the whole loop', '| p', 'var p = thing(q)\n  try { p.f = 3.0; for i in 0..n { p.i += 1; w.xs[i + q % 3] = p.i }; p.f = 7.0 } else { p.f += 9.0 }\n  h = mixp(h, p)'],
  ['a loop in a loop', 'step_ step_ | p r', 'var p = thing(q)\n  for i in 0..min(n, 6) { var r = P { i: i, f: p.f, on: false }; for j in 0..3 { step_(&r, j); step_(&p, r.i % 3) }; h = mixp(mixp(h, r), p) }', 'fn step_(p: inout P, k: int) { p.i = (p.i * 3 + k) % 101; p.f = p.f * 0.5 + 1.0 }'],
  ['a while', 'far_ step_ | p', 'var p = spot(q)\n  while far_(p) < 60.0 { p = step_(p); h = mixv(h, p) }', 'fn far_(p: V) -> float { p.x * p.x + p.y * p.y }\nfn step_(p: V) -> V { V { x: p.x + 1.5, y: p.x - p.y * 0.25, z: p.z } }'],
  ['a while that asks a function with a variable of its own', '|', 'var i = 0\n  while less_(i, n) { i += 1 + q % 2; h = mix(h, i) }', 'fn less_(a: int, b: int) -> bool { let z = a * 2; let y = z % 100; y + z < b }'],
  ['a loop that never ends', '| p', 'var p = spot(q)\n  let s = p\n  var i = 0\n  if q % 5 == 1 { while i <= 0 { p = s; h = 5 } }\n  h = mixv(h, p)'],
  ['how often a loop goes round', 'note up_ up_ up_ |', 'for y in 0..3 { for i in note(y)..up_(3) { h = mix(h, i); if i > 9 { break } }; for i in up_(1) - 4..up_(0) { h = mix(h, i); if i > 20 { break } } }', 'fn up_(k: int) -> int { gn = gn % 9 + k; let z = gn + 1; z }'],
  ['a loop over what a function gives', 'some_ |', 'for y in 0..3 { for x in some_(w, y) { h = mix(h, x) } }', 'fn some_(w: W, y: int) -> [int] { let k = y * 2; slice(w.xs, 0, k) or [k, 5] }'],
  ['a function in the function', '| p', 'var p = thing(q)\n  let get = fn(z: int) -> int { z + n }\n  for i in 0..n { p.i += get(i) }\n  h = mixp(h, p)'],
  ['a struct that a function in the function changes', '|', 'var p = thing(q)\n  let up = fn(z: int) -> int { p.i += z; p.i }\n  for i in 0..n { p.f += 1.0; h = mix(h, up(i) + p.i) }\n  h = mixp(h, p)'],
  ['a loop in such a function', '|', 'var p = thing(q)\n  let get = fn() -> int { p.i }\n  let up = fn(z: int) -> int { var s = 0; for i in 0..z { p.i += 1; s += get() }; s }\n  h = mix(h, up(n))\n  h = mixp(h, p)'],
  ['a loop where nothing changes', '|', 'for i in 0..n { h = mix(h, i) }'.replace('mix(h, i)', '(h * 31 + i) % 1000003')],
];

// ---- whole programs: code outside functions, and modules ----
// [what, its modules, its code, the functions that stand in its loops | the structs that are variables there]
const PROGRAMS = [
  ['code outside functions', {}, `struct V { x: float, y: float }\nfn add(a: V, b: V) -> V { V { x: a.x + b.x, y: a.y + b.y } }\nfn long(a: V) -> float { let d = a.x * a.x + a.y * a.y; sqrt(d) }\nvar p = V { x: 0.0, y: 1.0 }\nvar q = V { x: 0.5, y: 1.0 }\nlet xs = [3, 1, 4, 1, 5]\nfn see() -> float { q.x }
for i in 0..5 { p = add(p, V { x: 1.0, y: float(xs[i] or 0) }); q.x += long(p); print(p, see()) }\nprint(p, q)
var i = 0\nwhile long(p) > 1.0 { p = V { x: p.y * 0.5, y: p.x * 0.5 }; i += 1 }\nprint(i, p)`, 'add long see | b p'],
  ['a module', { shop: `struct Item { price: int, left: int }\nvar sold = 0\nlet FEE = 3\nfn item(price: int, left: int) -> Item { Item { price: price, left: left } }\nfn cost(i: Item, k: int) -> int { if k > i.left { return 0 }; i.price * k + FEE }\nfn sell(i: inout Item, k: int) -> int requires k >= 0 { let c = cost(i, k); if c > 0 { i.left -= k; sold += k }; c }\nfn total() -> int { sold }` },
    `import shop\nstruct Item { price: float }\nvar a = shop.item(5, 9)\nlet mine = Item { price: 2.5 }\nfn all(n: int) -> int { var s = 0; var b = shop.item(7, 20); for i in 0..n { s = s * 10 + shop.sell(&b, i); let c = shop.item(i, 2); s += c.price }; s + b.left }
for i in 0..4 { print(shop.sell(&a, i), a.left, shop.cost(a, 1), mine.price) }\nprint(all(5), shop.total())\nprint(all(9))\nfor i in 0..3 { print(shop.sell(&a, 1 - i)) }`, 'cost cost cost cost item sell sell sell | a b c'],
  ['two files with a struct of the same name', { left: `struct P { a: int, b: float }\nfn p(a: int) -> P { P { a: a, b: 0.5 } }\nfn up(x: P) -> P { P { a: x.a + 1, b: x.b * 2.0 } }`, right: `struct P { b: int, a: bool }\nfn p(a: int) -> P { P { b: a, a: a > 2 } }\nfn up(x: P) -> P { P { a: !x.a, b: x.b * 2 } }` },
    `import left\nimport right\nvar x = left.p(1)\nvar y = right.p(3)\nfor i in 0..5 { x = left.up(x); y = right.up(y); print(x, y, x.a, y.a) }\nprint(x, y)`, 'up up | x y'],
];

// ---- random programs ----
const STRUCTS = { V: { x: 'float', y: 'float', z: 'float' }, P: { i: 'int', f: 'float', on: 'bool' }, Q: { a: 'V', p: 'P', k: 'int' }, W: { xs: '[int]', fs: '[float]', ps: '[P]', n: 'int', f: 'float', v: 'V', q: 'Q' } };
const paths = (t) => [['', t], ...Object.entries(STRUCTS[t] || {}).flatMap(([f, u]) => paths(u).map(([p, x]) => [`.${f}${p}`, x]))], PATHS = {}; for (const t of ['int', 'bool', 'float', '[int]', '[float]', '[P]', ...Object.keys(STRUCTS)]) PATHS[t] = paths(t);
const places = (c, t, set) => c.vars.flatMap((v) => PATHS[v.type].filter(([, u]) => u === t && (!set || v.set)).map(([p]) => v.name + p));
const inner = (c, more) => ({ ...c, vars: [...c.vars], here: new Set(), deep: c.deep + 1, ...more }), some = (l) => { for (let i = 0; l.length && i < 9; i++) { const x = pick(l)(); if (x) return x; } return null; };
let nest = 0; const inside = (f) => { nest++; const x = f(); nest--; return x; };      // how many calls and structs what's being written stands in
let fns = [];      // the functions there are already: { name, params: [[type, inout]], gives, pure }
function make(c, type, more) { let n = pick(['x', 'y', 'k', 'p', 'r', 'v', 'xs', 'a', 'b', 's']); while (c.here.has(n)) n += rnd(9); c.here.add(n); return { name: n, type, ...more }; }
const keep = (c, v) => { c.vars = c.vars.filter((x) => x.name !== v.name); c.vars.push(v); return v.name; }, num = () => String(rnd(8));
const at = (c) => { const i = c.vars.filter((v) => v.counts); return i.length && often(70) ? pick([(x) => x, (x) => x, (x) => `${x} + 1`])(pick(i).name) : often(40) ? num() : int(c, 0); };
function call(c, f, d) {
  const args = inside(() => f.params.map(([t, io]) => (io ? (() => { const l = places(c, t, true), e = t === 'P' && c.can ? places(c, '[P]') : []; return l.length + e.length ? '&' + pick([...l, ...l, ...e.map((x) => `${x}[${rnd(4)}]`)]) : null; })() : ex(t, c, d))));
  return args.includes(null) ? null : `${f.name}(${args.join(', ')})`;
}
// calls that give a value of type t
const calls = (c, t) => fns.filter((f) => f.gives === t && (c.outside || !f.outside) && (!c.pure || f.pure)), tally = (c, t) => (nest < 3 && calls(c, t).length ? [0, 1, 2].map(() => () => call(c, pick(calls(c, t)), 0)) : []);
// a block that does something before it gives a value: { x += 1; x }
const busy = (c, t, d) => { if (c.pure || c.deep > 5) return null; const i = inner(c), s = st({ ...i, loops: 9 }); return `{ ${s}; ${ex(t, i, d)} }`; };
function int(c, d = 2) {
  const l = places(c, 'int'), xs = places(c, '[int]'), all = [num, ...(l.length ? [0, 1, 2].map(() => () => pick(l)) : [])], can = (p) => (c.can && often(60) ? p : `(${p} or ${num()})`);
  if (d > 0) {
    if (xs.length) all.push(...[0, 1].map(() => () => can(`${pick(xs)}[${at(c)}]`)), () => `len(${pick(xs)})`);
    all.push(() => `(${int(c, d - 1)} ${pick(['+', '-', '+'])} ${int(c, d - 1)})`, () => `(${int(c, d - 1)} * ${pick([num(), num(), int(c, 0)])} % 97)`, () => (often(25) ? `sum(${num()}, [${int(c, d - 1)}, ${int(c, d - 1)}, ${int(c, d - 1)}])` : null), () => `(if ${bool(c, d - 1)} { ${int(c, d - 1)} } else { ${int(c, d - 1)} })`, ...tally(c, 'int'), () => (often(30) ? busy(c, 'int', d - 1) : null)); if (!c.pure) all.push(() => `note(${int(c, d - 1)})`);
    if (often(2)) all.push(() => `(${int(c, 0)} * BIG * ${pick(['3', int(c, 0)])} % 11)`);
  }
  return some(all) || num();
}
function bool(c, d = 1) { const l = places(c, 'bool'); return some([() => `${int(c, d)} ${pick(['<', '>', '==', '!=', '<='])} ${int(c, 0)}`, () => `${float(c, d)} ${pick(['<', '>', '>='])} ${float(c, 0)}`, ...(l.length ? [() => pick(l), () => `!${pick(l)}`] : []), ...(d ? [() => `(${bool(c, 0)} ${pick(['&&', '||'])} ${bool(c, 0)})`, ...tally(c, 'bool')] : [])]) || 'true'; }
function float(c, d = 1) {
  const l = places(c, 'float'), fl = places(c, '[float]'), all = [() => `${rnd(6)}.${pick([0, 5, 25])}`, ...(l.length ? [0, 1, 2].map(() => () => pick(l)) : []), ...(fl.length ? [() => (c.can && often(50) ? `${pick(fl)}[${at(c)}]` : `(${pick(fl)}[${at(c)}] or 0.5)`)] : [])];
  if (d > 0) all.push(() => `(${float(c, d - 1)} * 0.5 ${pick(['+', '-'])} ${float(c, d - 1)} * 0.25)`, () => `float(${int(c, d - 1)} % 9)`, () => `${pick(['min', 'max'])}(${float(c, d - 1)}, ${float(c, 0)})`, () => `(if ${bool(c, 0)} { ${float(c, d - 1)} } else { ${float(c, 0)} })`, ...tally(c, 'float'), () => (often(30) ? busy(c, 'float', d - 1) : null)); if (d > 0 && !c.pure) all.push(() => `notef(${float(c, d - 1)})`);
  return some(all) || '0.5';
}
const num2 = (c, t) => (t === 'float' && often(15) ? int(c, 0) : t === 'float' ? float(c, 1) : t === 'int' ? `${int(c, 1)} % 31` : t === 'bool' ? bool(c, 0) : ex(t, c, 1));      // (a whole number where a float is wanted is fine)
const literal = (t, c) => { let l = Object.entries(STRUCTS[t]); if (often(20)) l = [...l].sort(() => rnd(3) - 1); return `${t} { ${inside(() => l.map(([f, u]) => `${f}: ${num2(c, u)}`)).join(', ')} }`; };
function ex(t, c, d = 1) {
  const l = places(c, t), has = l.length ? [() => pick(l), () => pick(l)] : [], fs = tally(c, t);
  if (t === 'int') return int(c, d); if (t === 'bool') return bool(c, d); if (t === 'float') return often(10) ? int(c, 0) : float(c, d);
  if (t === '[int]') return some([...has, ...has, ...fs, ...(c.pure ? [() => `[${int(c, 0)}, ${num()}]`] : [() => `row(${rnd(7)}, ${int(c, 0)} % 50)`])]); if (t === 'W') return some([...has, ...has, ...(c.pure || often(80) ? [] : [() => `world(${rnd(5)}, ${num()})`])]);
  if (STRUCTS[t]) return some([...has, ...has, ...fs, () => literal(t, c), ...(d ? [() => `(if ${bool(c, 0)} { ${ex(t, c, 0)} } else { ${ex(t, c, 0)} })`, () => (often(30) ? busy(c, t, 0) : null)] : []), ...(t === 'P' && places(c, '[P]').length ? [() => `(${pick(places(c, '[P]'))}[${at(c)}] or thing(${num()}))`] : [])]) || literal(t, c);
  return has.length ? pick(l) : null;
}
const block = (c, n) => `{ ${Array.from({ length: n }, () => st(c)).join('; ')} }`, loose = (c, s) => (c.can && often(50) ? s : `try { ${s} } else { ${c.h} += ${1 + rnd(5)} }`);
const hash = (c, t, e) => `${c.h} = ${{ int: 'mix', bool: 'mixb', float: 'mixf', V: 'mixv', P: 'mixp', Q: 'mixq', '[int]': 'sum', W: 'whole' }[t]}(${c.h}, ${e})`;
function st(c) {
  const deep = c.deep < 5, xs = places(c, '[int]'), ps = places(c, '[P]'), fl = places(c, '[float]'), see = () => { const t = pick(['int', 'int', 'float', 'V', 'P', 'Q']), e = ex(t, c, 2); return e && hash(c, t, e); }, all = [see, see, see];
  const put = () => { const t = pick(['int', 'int', 'float', 'float', 'bool', 'V', 'P', 'Q', 'V', 'P', '[int]', 'W']), l = places(c, t, true); if (!l.length) return null; const p = pick(l); if (t === 'int') return often(50) ? `${p} ${pick(['+=', '-='])} ${int(c, 1)} % 9` : `${p} = (${int(c)}) % 13`; if (t === 'float') return often(50) ? `${p} ${pick(['+=', '-='])} ${float(c, 1)}` : `${p} = ${num2(c, 'float')}`; const e = ex(t, c, 1); return e && `${p} = ${e}`; };
  all.push(put, put, put, put);
  if (!c.pure) {
    if (xs.length) all.push(...[0, 1].map(() => () => loose(c, `${pick(xs)}[${pick([at(c), int(c, 1)])}] ${often(70) ? '=' : '+='} (${int(c)}) % 97`)), () => { const x = pick(xs); return `if len(${x}) < 12 { push(${x}, ${int(c, 1)}) }`; }, () => hash(c, 'int', `pop(${pick(xs)}) or 3`));
    if (fl.length) all.push(() => loose(c, `${pick(fl)}[${at(c)}] = ${float(c, 2)}`)); if (ps.length) all.push(() => { const p = `${pick(ps)}[${pick([num(), at(c)])}]`; return loose(c, some([() => `${p}.i = ${int(c, 1)} % 13`, () => `${p}.f += ${float(c, 1)}`, () => `${p} = ${ex('P', c, 1)}`])); }, () => `if len(${pick(ps)}) < 5 { push(${pick(ps)}, ${ex('P', c, 1)}) }`);
    const f = fns.filter((x) => (c.outside || !x.outside) && (!x.gives || x.params.some(([, io]) => io))); if (f.length) all.push(...[0, 1, 2].map(() => () => { const x = pick(f), y = call(c, x, 1); if (!y) return null; const s = x.gives ? hash(c, x.gives, y) : y; return /&\w[^,]*\[/.test(y) ? loose(c, s) : s; }));
  }
  all.push(...[0, 1].map(() => () => { const t = pick(['V', 'V', 'P', 'Q', 'int', 'float', '[int]']), e = ex(t, c, 2); if (!e) return null; const set = often(50), v = make(c, t, { set }); return `${set ? 'var' : 'let'} ${keep(c, v)} = ${e}`; }));
  if (deep) {
    const body = (more, n = 1 + rnd(2)) => block(inner(c, more), n);
    if (c.loops < 2) {
      const upTo = () => some([() => String(1 + rnd(5)), () => `min(${int({ ...c, can: false }, 1)}, 9)`, ...(xs.length ? [() => `len(${pick(xs)})`] : [])]);
      const count = () => { const v = make(c, 'int', { counts: true }), i = inner(c, { loops: c.loops + 1, inLoop: true }); keep(i, v); return `for ${v.name} in ${often(80) ? '0' : num()}..${upTo()} ${block(i, 1 + rnd(4))}`; };
      all.push(count, count, count, count, () => { const v = make(c, 'int', { counts: true }), i = inner(c, { loops: c.loops + 1, inLoop: false }), e = upTo(); keep(i, v); keep(c, { ...v, counts: false }); return `var ${v.name} = 0; while ${v.name} < ${e} { ${v.name} += 1; ${block(i, 1 + rnd(3)).slice(2)}`; });
      if (ps.length) all.push(() => { const x = pick(ps), r = often(60), i = inner(c, { loops: c.loops + 1, inLoop: true }), v = make(c, 'P', { set: r }); keep(i, v); return `for ${r ? '&' : ''}${v.name} in ${x} ${block(i, 1 + rnd(3))}`; });
    }
    if (!c.pure) all.push(() => { const i = inner(c, { can: true }), s = block(i, 1 + rnd(3)).slice(0, -2); return `try ${s}${often(40) ? `; if ${bool(i)} { fail }` : ''} } else ${body({}, 1)}`; }); all.push(() => `if ${bool(c)} ${body({})} else ${body({}, 1)}`);
    if (c.inLoop && often(40)) all.push(() => `if ${bool(c)} { ${pick(['break', 'continue'])} }`); if (c.can) all.push(() => `if ${bool(c)} { fail }`); if (c.test && often(20)) all.push(() => `if ${bool(c, 0)} { return ${c.h} }`);
    if (often(5)) all.push(() => { const l = places(c, 'int'); return l.length ? `assert ${pick(l)} != ${num()} + ${num()} * ${1 + rnd(9)}` : null; });
  }
  return some(all) || `${c.h} += 1`;
}
const OUTSIDE = [{ name: 'g', type: 'W', set: true }, { name: 'gl', type: '[int]', set: true }, { name: 'gn', type: 'int', set: true }, { name: 'gf', type: 'float', set: true }, { name: 'gv', type: 'V', set: true }, { name: 'K', type: 'int' }];
function program() {
  fns = []; const code = [], tests = [], context = (params, more) => { const c = { vars: more.outside ? [...OUTSIDE] : [], here: new Set(['h', 'z']), deep: 1, loops: 0, h: 'h', ...more }; for (const [name, type, io] of params) { c.here.add(name); keep(c, { name, type, set: io }); } return c; };
  const text = (params) => params.map(([n, t, io]) => `${n}: ${io ? 'inout ' : ''}${t}`).join(', ');
  for (let k = 0; k < 5 + rnd(4); k++) {
    const io = often(35), params = Array.from({ length: 1 + rnd(3) }, (_, i) => { const t = pick(['int', 'int', 'float', 'float', 'V', 'V', 'P', 'Q', 'W', '[int]', 'bool']); return [`${pick(['a', 'b', 'v', 'p'])}${i}`, t, io && !!STRUCTS[t]]; });
    const gives = pick(['int', 'int', 'float', 'float', 'V', 'V', 'P', 'Q', 'bool', null]), inout = params.some((p) => p[2]), pure = !inout && !!gives && often(45), outside = !pure && often(50), c = context(params, { outside, pure, deep: 3, loops: often(20) ? 1 : 9 }), lines = [], add = (s) => lines.push(`  ${s}\n`);
    if (!gives || often(55)) { if (pure || !gives) { add(`var h = ${rnd(9)}`); keep(c, { name: 'h', type: 'int', set: true }); } else { c.h = outside ? 'gn' : null; if (!c.h) { add('var z = 1'); keep(c, { name: 'z', type: 'int', set: true }); c.h = 'z'; } } const n = 1 + rnd(2); for (let i = 0; i < n; i++) { add(st(c)); if (often(35)) add(`if ${bool(c, 0)} { return${gives ? ` ${ex(gives, c, 1)}` : ''} }`); } if (c.h === 'gn') add('gn = gn % 1000'); } else c.deep = 9;
    if (gives) add(ex(gives, c, 2)); const asks = params.filter((p) => p[1] === 'int' && !p[2]), need = asks.length && often(8) ? ` requires ${asks[0][0]} < ${40 + rnd(60)}` : ''; const name = `do${k}`;
    code.push(`fn ${name}(${text(params)})${gives ? ` -> ${gives}` : ''}${pure ? ' <pure>' : ''}${need} {\n${lines.join('')}}`); fns.push({ name, params: params.map(([, t, x]) => [t, x]), gives, pure, outside: outside });
  }
  for (let k = 0; k < 3; k++) {
    const value = often(25), can = often(25), outside = often(60), refs = often(40), params = [['w', 'W', !value], ...(refs ? [['r', 'V', true]] : []), ['v', 'V'], ['n', 'int'], ['q', 'int']], c = context(params, { outside, can, test: true }), first = Array.from({ length: 1 + rnd(2) }, () => `  ${st(c)}\n`).join(''), i = inner(c, { loops: 1, inLoop: true }); keep(i, { name: 'i', type: 'int', counts: true });
    tests.push({ value, fails: can, refs, code: `fn f${k}(${text(params)}) -> int${can ? ' <fails>' : ''} {\n  var h = 7\n${first}  for i in 0..n {\n${Array.from({ length: 2 + rnd(3) }, () => `    ${st(i)}\n`).join('')}  }\n  ${st(c)}\n  h\n}` });
  }
  return { tests, more: code.join('\n') };
}

// ---- running them ----
const SKIP = new Set(['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'stuck', 'structs']);
const each = (n, f, seen = new Set()) => { if (!n || typeof n !== 'object' || seen.has(n)) return; seen.add(n); if (Array.isArray(n)) { for (const x of n) each(x, f, seen); return; } f(n); if (n.kind === 'Import' && n.module) each(n.module.body, f, seen); for (const k in n) if (!SKIP.has(k)) each(n[k], f, seen); };
const nodes = (ast) => { const s = new Set(); each(ast.body, (n) => { s.add(n); }); return s; };
let own = false, placed = 0, structs = 0; const toJS = S.toJS, LIMIT = 4000, ROUNDS = 60;      // own: JavaScript gets the rewritten loops too
S.toJS = (ast) => (own && S.withInline ? S.withInline(ast, () => toJS(ast, LIMIT)) : toJS(ast, LIMIT));
const TOO_LONG = new Error('too long'); let turns = 0; const host = { $tooLong() { if (++turns > ROUNDS) throw TOO_LONG; return 0; } };
// 'two_ note | p': the functions that stand in these loops, and the structs that are as many variables there
const summary = (loops) => { const l = loops.flatMap((x) => x.calls.map((f) => S.plainName(f.name).replace(/_\d+x$/, '_'))).filter((x) => !/^(mix[fvpqb]?|sum)$/.test(x)).sort(), p = [...new Set(loops.flatMap((x) => x.apart))].sort(); return `${l.join(' ')} | ${p.join(' ')}`.trim(); };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inline-')), exe = path.join(dir, 'p'), stats = { web: 0, js: 0, calls: 0, stops: 0, long: 0, invalid: 0 }, why = {}; let bad = 0;
  const wrong = (at, what, src) => { if (bad++ < (process.env.ALL ? 999 : 6)) { console.log(`WRONG, ${at}: ${what}`); if (bad < 4) fs.writeFileSync(`/tmp/inline_bad${bad}.spr`, src); } };
  const build = (at, src, modules) => { const n = S.compile(src, { wasm: false, modules }), r = n.errors.length ? { reason: `line ${n.errors[0].line}: ${n.errors[0].message}` } : S.nativeReport(n.ast); if (!r.ok) { wrong(at, `not native: ${r.reason}`, src); return false; } buildNative(S, r, exe, mem ? { portable: true, check: true } : {}); return true; };
  const start = () => { const x = mem ? cp.spawnSync('valgrind', ['-q', '--error-exitcode=9', '--leak-check=full', '--errors-for-leak-kinds=definite', '--show-leak-kinds=definite', exe], { encoding: 'utf8', timeout: 120000, cwd: dir, maxBuffer: 1e9 }) : cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000, cwd: dir, maxBuffer: 1e9 }); return (x.stdout + x.stderr).trim() + (x.signal ? ` (${x.signal})` : ''); };
  async function test(name, fns, more, times, names, both = native) {
    const at = (i) => (names ? `case "${names[i]}"` : name), src = `${TYPES}${more}\n${fns.map((f) => f.code).join('\n')}\n${GO(fns)}`; if (process.env.SHOW) console.log(src);
    const js = await S.load(src, { wasm: false, host }); if (js.errors.length) { const e = js.errors[0]; why[e.message] = (why[e.message] || 0) + 1; if (names || process.env.WHY) console.log(`not a program (${name}): line ${e.line}: ${e.message}\n${src.split('\n')[e.line - 1]}`); stats.invalid++; return null; }
    own = true; const mine = await S.load(src, { wasm: false, host }); own = false; const wa = await S.load(src, { wasm: 'always', host }); if (wa.wasm.error) { wrong(name, `WebAssembly: ${wa.wasm.error}`, src); return null; } stats.web += wa.wasm.fns.length; stats.js += wa.wasm.skipped.length;
    if (S.withInline) {
      const alike = (a, b) => a.size === b.size && [...a].every((x) => b.has(x)), had = nodes(mine.ast), [one, two] = [0, 1].map(() => S.withInline(mine.ast, () => nodes(mine.ast))); for (const l of S.inlined(mine.ast)) { placed += l.calls.length; structs += l.apart.length; each(l.to, (x) => { if (x.kind === 'While' && !('stuck' in x)) wrong(name, 'which variables decide whether a loop can end was not asked about the loop as written', src); }); }
      if (!alike(had, nodes(mine.ast))) wrong(name, 'the program is not put back as it was', src); if (!alike(one, two)) wrong(name, 'the loops are not the same ones the second time', src);
    }
    const fine = [], stopped = [];
    for (let i = 0; i < times; i++) {
      const a = [names ? i % fns.length : rnd(fns.length), pick([0, 1, 2, 3, 5, 5, 8, 8, 11, 17]), rnd(9999)], run = (m) => { turns = 0; try { return String(m.fns.go(...a)); } catch (e) { return e === TOO_LONG ? null : '! ' + String((e && e.message) || e).split('\n')[0].replace(/(\(line \d+\)) with .*/, '$1'); } }, x = run(js); if (x === null) { stats.long++; if (names) wrong(at(a[0]), `go(${a}) goes on and on`, src); continue; }
      stats.calls++; if (x[0] === '!') stats.stops++; (x[0] === '!' ? stopped : fine).push([a, x]); const y = run(mine), z = run(wa); if (y !== null && x !== y) wrong(at(a[0]), `go(${a}) is ${x}, but ${y} with functions in the place of calls`, src); else if (z !== null && x !== z) wrong(at(a[0]), `go(${a}) is ${x} on JavaScript, ${z} on WebAssembly`, src);
    }
    if (!both || !build(name, `${src}let calls = split(text(read_file("calls") or new_bytes(0)), " ")\nfor i in 0..len(calls) / 3 { try { print(go(to_int(calls[i * 3]), to_int(calls[i * 3 + 1]), to_int(calls[i * 3 + 2]))) } else { print("no") } }\n`)) return mine.ast;
    const say = (list) => { fs.writeFileSync(path.join(dir, 'calls'), list.map(([a]) => a.join(' ')).join(' ')); return start(); }, first = (x) => x.replace(/^! /, '').split('\n')[0];
    const got = say(fine).split('\n'); let shown = 0; fine.forEach(([a, x], i) => { if (got[i] !== x && shown++ < 1) wrong(at(a[0]), `go(${a}) is ${x} on JavaScript, ${got[i]} natively`, src); }); if (got.length > Math.max(fine.length, 1)) wrong(name, `natively it also says ${got.slice(fine.length).join(' / ').slice(0, 300)}`, src);
    for (const s of names ? fns.map((_, i) => stopped.find(([a]) => a[0] === i)).filter(Boolean) : stopped.slice(0, 4)) { const x = say([s]); if (first(x) !== first(s[1])) wrong(at(s[0][0]), `go(${s[0]}): ${first(s[1])} on JavaScript, ${first(x)} natively`, src); }
    return mine.ast;
  }
  // the cases, all in one program
  const cases = CASES.map(([what, want, code, more = '']) => ({ what, want, code, more })).filter((k) => !only || only.test(k.what)), as = (s, i) => s.replace(/\b([a-z]+\d?)_(?!\w)/g, `$1_${i}x`), head = (i) => `fn f${i}(w: inout W, v: V, n: int, q: int) -> int {\n  var h = 7\n  `;
  for (const values of [false, true]) {      // (native code has no functions as values)
    const list = cases.filter((k) => /\bfn\(|var next/.test(k.code + k.more) === values); if (!list.length) continue; const ast = await test('the cases', list.map((k, i) => ({ code: as(`${head(i)}${k.code}\n  h\n}`, i) })), list.map((k, i) => as(k.more, i)).join('\n'), list.length * 40, list.map((k) => k.what), native && !values);
    if (!ast || !S.withInline) continue; const loops = S.inlined(ast), inside = list.map(() => []); each(ast.body, (n) => { const m = n.kind === 'Fn' && /^f(\d+)$/.exec(n.name); if (m) each(n.body, (x) => { inside[+m[1]].push(...loops.filter((l) => l.loop === x)); }); });
    list.forEach((k, i) => { const x = summary(inside[i]); if (x !== k.want) wrong(`case "${k.what}"`, `in its loops there is "${x}", and should be "${k.want}"`, k.code); });
  }
  if (!only) for (const [what, modules, src, want] of PROGRAMS) {
    const run = async (o) => { const L = []; try { const r = await S.run(src, { modules, host, out: (s) => L.push(s), ...o }); if (r.errors.length) L.push(`line ${r.errors[0].line}: ${r.errors[0].message}`); } catch (e) { L.push(e.message.split('\n')[0].replace(/(\(line \d+\)) with .*/, '$1')); } return L.join('\n').trim(); }; turns = 0;
    const js = await run({ wasm: false }); if (S.withInline) { const a = S.compile(src, { modules, wasm: false }).ast, x = S.nativeReport(a).ok && summary(S.inlined(a)); if (x !== want) wrong(`program "${what}"`, `in its loops there is "${x}", and should be "${want}"`, src); } own = true; const mine = await run({ wasm: false }); own = false; const web = await run({ wasm: 'always' }); if (process.env.SHOW) console.log(js);
    for (const [how, x] of [['with functions in the place of calls', mine], ['on WebAssembly', web], ...(native && build(what, src, modules) ? [['natively', start()]] : [])]) if (x !== js) wrong(`program "${what}"`, `${how} it says\n${x}\ninstead of\n${js}`, src);
  }
  let made = 0; while (made < N && stats.invalid < 20 + 9 * N) { const at = `seed ${seed}`, p = program(); if (await test(at, p.tests, p.more, 60)) made++; }
  fs.rmSync(dir, { recursive: true }); if (process.env.WHY) console.log(why);
  // Natively, what nobody calls any more isn't there. If it were, it could be handed any number, and nothing would be known about what's in a list.
  // (With TOP=1 the code outside functions doesn't call `still` either.)
  if (!only && S.onlyCalled && !process.env.TOP) {
    const src = 'fn put(xs: [int], k: int) { push(xs, k) }\nfn big(xs: [int], i: int) -> int { (xs[i] or 0) * 8 }\nfn still(k: int) -> int { k + 1 }\nfn go(n: int) -> int { let xs: [int] = []; for i in 0..min(n, 1000) { put(xs, i) }; var h = 0; for i in 0..n { h = max(h, big(xs, i)) }; h }\nprint(go(5), go(still(2000)))\n';
    const ast = S.compile(src, { wasm: false }).ast, { ir } = S.nativeReport(ast), at = ir.indexOf('define internal i64 @sprout.go('), go = ir.slice(at, ir.indexOf('\n}', at));
    if (/@sprout\.(put|big)\(/.test(ir) || !/@sprout\.still\(/.test(ir)) wrong('what nobody calls', 'the wrong functions are there natively', src);
    if (at < 0 || /smul\.with\.overflow/.test(go)) wrong('what nobody calls', 'nothing is known about the numbers in the list', src); if (!ast.body.every((s) => s.kind !== 'Fn' || s.rec.reachable)) wrong('what nobody calls', 'afterwards they count as if nobody called them', src);
  }
  console.log(`inline: ${cases.length} cases, ${PROGRAMS.length} whole programs and ${made} random ones, ${placed} calls with the function in their place and ${structs} structs as variables, ${stats.web} functions in WebAssembly and ${stats.js} not, ${stats.stops} of ${stats.calls} calls stop, ${stats.long} went on for too long, ${stats.invalid} not programs, ${bad} wrong`);
  process.exitCode = bad || made < N || (S.withInline && !placed) || (!only && !stats.stops) ? 1 : 0;
})();
