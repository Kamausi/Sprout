// What a failure has to put back in WebAssembly's memory: the notes for undoing in src/wasm.js, and lists that are remembered whole. One function does
// whatever a long list of random numbers tells it, to lists in each other, in contexts inside contexts of which many fail. What it gives back, with
// what there was after each context, has to be what JavaScript gives back. The compiler runs as it is, and once more with hardly any room for notes at
// first, lists remembered whole after a note or two, and loops that clean up after nearly every round. Before each call, memory is full of what
// was there before. Then one case for each rule that random numbers hardly ever need.
//   node tests/notes_web.js [rounds] [seed]        SPROUT=folder tests the compiler in another folder. 0 rounds: only the cases. ONLY=text: only those with that in their name
'use strict';
const often = { 'wasm.js': [['LOG_END = LOG0 + 16 * 65536', 'LOG_END = LOG0 + 16 * 2'], ['NOTES_LEAST = 8, NOTES_WORTH = 5', 'NOTES_LEAST = 2, NOTES_WORTH = 9']],
  'tidy.js': [['V.TIDY_LEAST = 2 ** 24', 'V.TIDY_LEAST = 0'], ['if LEAST == 0 { return HEAP }', 'return n < 65536 ? HEAP : HEAP + n / 64']] };
if (require.main !== module) { module.exports = { often }; return; }
const fs = require('fs'), os = require('os'), path = require('path'), home = process.env.SPROUT || path.join(__dirname, '..');
const N = +(process.argv[2] || 60), first = +(process.argv[3] || 1);
let state = 1; const rnd = (n) => { state = Math.imul(state ^ state >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; state ^= state >>> 12; state = Math.imul(state, 0x297a2d39); state ^= state >>> 15; return (state >>> 0) % n; };

// (what a call leaves behind: large numbers wherever somebody looks at half of one)
const DIRT = `fn dirt(n: int) -> int { let z = array(n, 1.5); var s = 0.0; for x in z { s += x }; int(s) }
`;
const PROGRAM = `${DIRT}struct Small { a: int, b: float, c: int }
struct World { ints: [int], other: [int], big: [int], halves: [float], bits: [bool], words: [str], smalls: [Small], rows: [[int]], seen: [int], count: int, label: str }
fn mks(r: int) -> str { if r % 3 == 0 { "s" + str(r) } else { "a text that's a bit longer, " + str(r) } }
fn add(xs: [int], r: int) { for i in 0..len(xs) { try { xs[i] = xs[i] + r } else { } } }
fn all(w: World) -> int {
  var h = w.count
  for x in w.ints { h = (h * 31 + x) % 1000003 }
  for x in w.other { h = (h * 33 + x) % 1000003 }
  for x in w.big { h = (h * 35 + x) % 1000003 }
  for x in w.halves { h = (h * 37 + floor(x * 4.0) % 1009) % 1000003 }
  for x in w.bits { h = (h * 2 + (if x { 1 } else { 0 })) % 1000003 }
  for x in w.words { h = (h * 39 + len(x) * 7 + (code(x) or 0)) % 1000003 }
  for x in w.smalls { h = (h * 41 + x.a * 3 + x.c + floor(x.b * 4.0) % 1009) % 1000003 }
  for x in w.rows { for y in x { h = (h * 43 + y) % 1000003 } }
  h + len(w.label)
}
fn split(xs: [int], lo: int, hi: int) -> int <fails> {
  let p = xs[(lo + hi) / 2]; var i = lo; var j = hi
  while i <= j {
    while (xs[i] or p) < p { i += 1 }
    while (xs[j] or p) > p { j -= 1 }
    if i <= j { let t = xs[i]; xs[i] = xs[j]; xs[j] = t; i += 1; j -= 1 }
  }
  i
}
fn step(w: inout World, op: int, r: int) <fails> {
  let ints = w.ints; let n = len(ints)
  if op == 0 { w.count += r } else if op == 1 { ints[r % n] = r } else if op == 2 { ints[r % n] += 3; ints[(r + 1) % n] -= 1 } else if op == 3 { push(ints, r) } else if op == 4 { if n > 1 { w.count = pop(ints) } }
  else if op == 5 { sort(ints) } else if op == 6 { for i in 0..n { ints[i] = ints[i] % 1000 + r } } else if op == 7 { for i in n / 3..n / 2 { ints[i] = r - i } } else if op == 8 { for i in 0..r % (n + 3) { ints[i] = i * 3 } }
  else if op == 9 { w.ints = [r, 2, 3, r] } else if op == 10 { w.ints = w.rows[r % len(w.rows)] } else if op == 11 { w.halves[r % len(w.halves)] += 0.5; push(w.halves, float(r)) } else if op == 12 { if len(w.halves) > 1 { w.count += floor(pop(w.halves)) } }
  else if op == 13 { for i in 0..len(w.halves) { w.halves[i] = w.halves[i] * 0.5 + 1.0 } } else if op == 14 { w.bits[r % len(w.bits)] = r % 2 == 0; push(w.bits, r % 3 == 0) } else if op == 15 { for i in 0..len(w.bits) { w.bits[i] = !w.bits[i] } }
  else if op == 16 { if len(w.bits) > 1 { if pop(w.bits) { w.count += 1 } } } else if op == 17 { w.words[r % len(w.words)] = mks(r); push(w.words, w.label) } else if op == 18 { sort(w.words) } else if op == 19 { let i = r % len(w.words); w.words[i] = w.words[i] + "z"; w.label = w.words[0] }
  else if op == 20 { w.smalls[r % len(w.smalls)] = Small { a: r, b: float(r) * 0.25, c: r % 7 } } else if op == 21 { let i = r % len(w.smalls); w.smalls[i].b += 1.0; w.smalls[i].c = r } else if op == 22 { for &s in w.smalls { s.a += 1; s.b = s.b * 0.5 } }
  else if op == 23 { push(w.smalls, w.smalls[0]); if len(w.smalls) > 9 { let x = pop(w.smalls); w.count += x.c; w.smalls[1] = pop(w.smalls) } } else if op == 24 { let y = r % len(w.rows); let row = w.rows[y]; row[r % len(row)] = r } else if op == 25 { w.rows[r % len(w.rows)] = [r, r + 1] }
  else if op == 26 { if len(w.rows) < 40 { push(w.rows, ints) }; w.rows[r % len(w.rows)] = w.other } else if op == 27 { for y in 0..len(w.rows) { let row = w.rows[y]; for x in 0..len(row) { row[x] = (row[x] + 1) % 5000 } } } else if op == 28 { let i = r % n; let j = r * 7 % n; let t = ints[i]; ints[i] = ints[j]; ints[j] = t }
  else if op == 29 { w.count += split(w.big, 0, len(w.big) - 1) } else if op == 30 { for i in 0..r * 9 { w.big[(i * 7919 + r) % len(w.big)] = i } } else if op == 31 { for i in 0..len(w.big) { w.big[i] = (w.big[i] * 3 + i) % 10007 } } else if op == 32 { fail "no" }
  else if op == 33 { var i = r % n; while i < n { ints[i] = ints[i] + 1; if ints[i] % 11 == 0 { fail "eleven" }; i += 3 } } else if op == 34 { let t = w.ints; w.ints = w.other; w.other = t } else if op == 35 { add(ints, r); add(w.other, 1) } else if op == 36 { let x = array(r % 30 + 1, r); add(x, 2); x[r % 9] = 1; w.other = x }
  else if op == 37 { if len(w.rows) > 1 { w.ints = pop(w.rows) } } else if op == 38 { for i in 0..12 { push(ints, i) }; for i in 0..6 { w.count += pop(ints) } } else if op == 39 { sort(w.big) } else if op == 40 { for i in 0..r % len(w.big) { w.big[i] = r } }
}
# ops from here to there: pairs of what and with what. 100 and up open a context that has the next few to itself; what's behind them says whether it fails
fn go(w: inout World, ops: [int], from: int, to: int) -> int <fails> {
  var i = from
  while i + 1 < to {
    let op = ops[i]; let r = ops[i + 1]; i += 2
    if op < 100 { step(&w, op, r) } else {
      let end = min(to, i + 2 * r)
      if op == 100 { let x = go(&w, ops, i, end) or -1; w.count += x % 5 } else if op == 101 { try { go(&w, ops, i, end); if r % 2 == 0 { fail "no" } } else { w.count -= 1 } } else if op == 102 { if go(&w, ops, i, end) > 0 { w.count += 3 } else { w.label = "f" } }
      else { var j = i; while j + 1 < end { try { step(&w, ops[j], ops[j + 1]); if j % 6 == 0 { fail "no" } } else { }; j += 2 } }      # each of them in a context of its own
      push(w.seen, all(w)); i = end
    }
  }
  if ops[to - 1] % 3 == 0 { fail "no" }
  i
}
fn run(ops: [int], reach: int, ints: [int], other: [int], big: [int], halves: [float], bits: [bool], words: [str], smalls: [Small], rows: [[int]]) -> World {
  var w = World { ints: ints, other: other, big: big, halves: halves, bits: bits, words: words, smalls: smalls, rows: rows, seen: [], count: 0, label: "start" }
  var at = 0
  while at < len(ops) { let end = min(len(ops), at + 2 * (2 + (at * 7 % reach or 0))); let x = go(&w, ops, at, end) or -1; at = end; push(w.seen, x); push(w.seen, all(w)) }
  w
}`;
const inputs = (size, large, ops, reach) => { const it = (n, f) => Array.from({ length: n }, (_, i) => f(i)); return [ops, reach, it(size, (i) => i * 7919 % 1000), it(size, (i) => i), it(large, (i) => i * 7919 % 10007), it(size, (i) => i / 4), it(size, (i) => i % 3 === 0), it(size, (i) => 'w' + i * 31 % 100), it(5, (i) => ({ $s: 'Small', a: i, b: i / 2, c: i % 7 })), it(4, (i) => [i, i + 1, i + 2])]; };

// one rule each: name -> body of \`fn f(xs: [int], n: int) -> int\`, or [other functions, that body]
const HEAD = `${DIRT}struct P { a: int, b: float }
fn few(xs: [int], n: int) -> int <fails> { for i in 0..n { xs[i * 7 % len(xs)] = i }; if n % 2 == 1 { fail "odd" }; n }
fn sum(xs: [int]) -> int { var t = 0; for x in xs { t = (t * 31 + x) % 1000003 }; t }
fn next(xs: [int]) -> [int] { let r = array(len(xs), 1); for i in 0..len(xs) { try { r[i] = (xs[i] * 7 + i) % 1009 } else { } }; r }
`;
// (each of these is called in one place only: whether what it writes needs a note depends on that)
const put = (k) => `fn put${k}(xs: [int], i: int, v: int) -> int { try { xs[i] = v } else { }; v }\n`;
const CASES = {
  'a function called in a try': [put(1), 'var t = 0; try { t = put1(xs, 0, 50); t += xs[n + 90] } else { t += 1 }; sum(xs) + t'],
  'one that is called by a function called in a try': [put(2) + 'fn via(xs: [int], i: int) -> int { put2(xs, i, 51) + 1 }\n', 'var t = 0; try { t = via(xs, 0); t += xs[n + 90] } else { t += 1 }; sum(xs) + t'],
  'one called left of an or': [put(3), 'let t = put3(xs, 0, 52) + xs[n + 90] or 3; sum(xs) + t'],
  'one called where an if gives something a name': [put(4), 'var t = 0; if let x = xs[put4(xs, 1, 95)] { t = x } else { t = 1 }; sum(xs) + t'],
  'one called where an if gives something a name, and it can fail in there only': [put(10) + 'fn at(xs: [int], i: int) -> int <fails> { xs[i] }\n', 'var t = 0; if let x = { put10(xs, 1, 94); at(xs, n + 90) } { t = x } else { t = 1 }; sum(xs) + t'],
  'one called in a condition that can fail': [put(5), 'var t = 0; if xs[put5(xs, 1, 96)] > 3 { t = 5 } else { t = 1 }; sum(xs) + t'],
  'one called for what another one gets, in a try': [put(6), 'var t = 0; try { t = sum([put6(xs, 0, 53), xs[n + 90]]) } else { t += 1 }; sum(xs) + t'],
  'one called by a function that fails': [put(7) + 'fn bad(xs: [int], n: int) -> int <fails> { let a = put7(xs, 0, 54); a + xs[n + 90] }\n', 'let t = bad(xs, n) or 4; sum(xs) + t'],
  'one called after a try, and one in its else': [put(8) + put(9), 'var t = 0; try { xs[2] = 1; t = xs[n + 90] } else { t = put8(xs, 1, 55) }; t += put9(xs, 2, 56); sum(xs) + t'],
  'pushed, taken off and sorted by a function called in a try': ['fn more(xs: [int]) -> int { push(xs, 7); let a = pop(xs) or 0; push(xs, a + 1); push(xs, 3); sort(xs); a }\n', 'var t = 0; try { t = more(xs); t += xs[n + 90] } else { t += 1 }; sum(xs) + len(xs) + t'],
  'a list in a struct, changed by a function called in a try': ['struct H { l: [int], b: bytes, m: [P] }\nfn into(h: H) -> int { try { h.l[1] = 5; h.b[2] = 6; h.m[0].a = 9; h.m[1] = h.m[0] } else { }; push(h.m, P { a: 1, b: 2.0 }); 3 }\n', 'var t = 0; let h = H { l: xs, b: new_bytes(5), m: array(2, P { a: 4, b: 5.0 }) }; try { t = into(h); t += xs[n + 90] } else { t += 1 }; for p in h.m { t = t * 7 + p.a }; for x in h.b { t = (t * 7 + x) % 1000003 }; sum(xs) + t'],
  'remembered in a context that fails, then written in the one around it': 'var t = 0; try { xs[0] = 1; t = few(xs, 21) or 5; xs[1] = 2; xs[2] = 3; if n > 0 { fail "no" } } else { t += 1 }; sum(xs) + t',
  'remembered in a context that ends well, and the one around it fails': 'var t = 0; try { xs[0] = 1; t = few(xs, 20) or 5; xs[1] = 2; xs[2] = 3; if n > 0 { fail "no" } } else { t += 1 }; sum(xs) + t',
  'remembered, and then a context inside changes it and fails': 'var t = 0; try { t = few(xs, 20); try { xs[3] = 77; xs[4] = 78; if n > 0 { fail "no" } } else { t += 1 }; t += sum(xs); if n > 5 { fail "no" } } else { t += 2 }; sum(xs) + t',
  'remembered, and the context inside that ended well is followed by another': 'var t = 0; try { t = few(xs, 20); let u = few(xs, 4); try { xs[5] = 7; if n > 0 { fail "no" } } else { }; t += sum(xs) } else { t += 2 }; sum(xs) + t',
  'one context after another': 'var t = 0; for k in 0..12 { try { t += few(xs, 15 + k); xs[k] = 5; if k % 3 == 0 { fail "no" } } else { t += sum(xs) } }; sum(xs) + t',
  'remembered, then it grows into other memory': 'var t = 0; try { t = few(xs, 20); for i in 0..60 { push(xs, i) }; for i in 0..len(xs) { xs[i] = xs[i] + 1 }; if n > 0 { fail "no" } } else { t += 1 }; sum(xs) + t + len(xs)',
  'remembered after something was taken off, and then put on again': 'var t = 0; try { t = pop(xs) + pop(xs); t += few(xs, 20); push(xs, 1); push(xs, 2); xs[len(xs) - 1] = 3; if n > 0 { fail "no" } } else { t += 1 }; sum(xs) + t + len(xs)',
  'remembered, and something is taken off and put on in a context inside': 'var t = 0; try { t = few(xs, 20); try { t += pop(xs); push(xs, 9); push(xs, 10); if n > 0 { fail "no" } } else { }; t += sum(xs); if n > 5 { fail "no" } } else { t += 1 }; sum(xs) + t + len(xs)',
  'sorted, sorted again in a context inside': 'var t = 0; try { sort(xs); try { xs[0] = 500; sort(xs); if n > 0 { fail "no" } } else { }; t = sum(xs); if n > 5 { fail "no" } } else { t += 1 }; sum(xs) + t',
  'a new list in every round, remembered in a context': 'var t = 0; for k in 0..50 { let l = array(20, k); try { t += few(l, 18 + k % 2); l[1] = 5 } else { t += 1 }; try { l[2] = 9; l[3] = 9; if k % 2 == 0 { fail "no" } } else { }; t = (t * 7 + sum(l)) % 1000003 }; t',
  'a list made in the context, and changed in one inside': 'var t = 0; try { let l = array(20, 3); t = few(l, 20); try { l[2] = 9; l[3] = 9; if n > 0 { fail "no" } } else { }; t += sum(l); xs[0] = 1; if n > 5 { fail "no" } } else { t += 1 }; sum(xs) + t',
  'two lists in turn': 'var t = 0; let ys = array(30, 1); try { for i in 0..200 { xs[i * 3 % len(xs)] = i; ys[i % 30] = i; if i == 150 && n > 5 { fail "no" } } } else { t += 1 }; sum(xs) + sum(ys) * 3 + t',
  'the same list by two names': 'var t = 0; let ys = xs; try { t = few(xs, 20); ys[3] = 1; try { ys[4] = 2; xs[5] = 3; if n > 0 { fail "no" } } else { }; t += sum(ys); if n > 5 { fail "no" } } else { t += 1 }; sum(xs) + t',
  'flags': 'var t = 0; let on = array(40, false); try { for i in 0..30 { on[i * 7 % 40] = i % 3 != 0 }; try { on[1] = true; on[2] = !on[2]; if n > 0 { fail "no" } } else { }; for x in on { t = t * 2 % 1000003 + (if x { 1 } else { 0 }) }; if n > 5 { fail "no" } } else { t += 1 }; for x in on { t = t * 2 % 1000003 + (if x { 1 } else { 0 }) }; t',
  'structs in a list': 'var t = 0; let ps = array(12, P { a: 1, b: 2.0 }); try { for i in 0..30 { ps[i % 12].a = i; ps[i % 12].b += 0.5 }; try { ps[1] = P { a: 7, b: 8.0 }; for &p in ps { p.a += 1 }; if n > 0 { fail "no" } } else { }; for p in ps { t = (t * 7 + p.a + int(p.b * 2.0)) % 1000003 }; if n > 5 { fail "no" } } else { t += 1 }; for p in ps { t = (t * 7 + p.a + int(p.b * 2.0)) % 1000003 }; t',
  'lists in a list': 'var t = 0; let g = [xs, array(9, 1), [1, 2, 3]]; try { t = few(g[1], 14); g[1][2] = 4; g[2] = g[0]; g[0][1] = 7; try { g[1] = [5]; g[0][2] = 9; if n > 0 { fail "no" } } else { }; t += sum(g[1]) + sum(g[2]); if n > 5 { fail "no" } } else { t += 1 }; (sum(g[1]) or 0) + (sum(g[2]) or 0) * 3 + sum(xs) + t',
  'texts in a list': 'var t = 0; let ws = ["a", "b", "c", "d"]; try { for i in 0..20 { ws[i % 4] = ws[(i + 1) % 4] + str(i % 3) }; try { ws[0] = "zz"; sort(ws); if n > 0 { fail "no" } } else { }; for w in ws { t = (t * 7 + len(w)) % 1000003 }; if n > 5 { fail "no" } } else { t += 1 }; for w in ws { t = (t * 7 + len(w) + (code(w) or 0)) % 1000003 }; t',
  'far more notes than there is room for': 'var t = 0; let big = array(3000, 1); try { for k in 0..40 { try { for i in 0..70 { big[(i * 41 + k) % 3000] = i; xs[i % len(xs)] = k }; if k % 4 == 1 { fail "no" } } else { t += 1 } }; if n > 5 { fail "no" } } else { t += 1 }; sum(big) + sum(xs) * 3 + t',
  'a list that moved when a loop cleaned up, then changed': 'var t = 0; var l = array(20, 1); for k in 0..30 { l = next(l) }; try { l[1] = 5; l[2] = 6; for i in 3..19 { l[i * 7 % 20] = i }; if n > 0 { fail "no" } } else { t += 1 }; sum(l) + sum(xs) * 3 + t',
  'lists that move while a loop goes on, changed in a context in each round': 'var t = 0; var l = array(20, 1); var g = [array(3, 2), l]; for k in 0..30 { l = next(l); g = [l, next(xs)]; try { l[1] = 5; l[2] = 6; g[1][3] = k; g[1][4] = 1; if (k + n) % 3 == 0 { fail "no" } } else { t += 1 }; try { t = (t * 3 + sum(g[1]) + sum(g[0])) % 1000003 } else { } }; sum(l) + t',
  'the notes move to where lists from earlier rounds were': 'var t = 0; for i in 0..len(xs) { try { xs[i] = 0 - xs[i] - 1 } else { } }; try { for i in 0..len(xs) { let j = i * 7 % len(xs); xs[j] = xs[j] - i }; for k in 0..90 { let l = array(130 - k, k); let m = array(6, k); try { for i in 0..20 { l[i] = i; m[i % 6] = i }; if k % 5 == 4 { fail "no" } } else { t += 1 }; t = (t * 3 + sum(m) + l[3]) % 1000003 }; if n > 0 { fail "no" } } else { t += 1 }; sum(xs) + t',
  'a slice that is remembered, and bytes that begin in it': 'var t = 0; let b = new_bytes(80); let c = new_bytes(80); for i in 0..80 { try { b[i] = i * 7 % 251; c[i] = 200 - i } else { } }; let s = slice(b, 8, 18) or b; try { for i in 0..40 { s[i % len(s)] = i + 100 }; copy_bytes(b, 12, c, 3, 16); if n > 0 { fail "no" } } else { t += 1 }; for x in b { t = (t * 31 + x) % 1000003 }; t + sum(xs)',
  'a slice that is remembered, and bytes that end in it': 'var t = 0; let b = new_bytes(80); let c = new_bytes(80); for i in 0..80 { try { b[i] = i * 7 % 251; c[i] = 200 - i } else { } }; let s = slice(b, 20, 30) or b; try { for i in 0..40 { s[i % len(s)] = i + 100 }; copy_bytes(b, 14, c, 3, 16); if n > 0 { fail "no" } } else { t += 1 }; for x in b { t = (t * 31 + x) % 1000003 }; t + sum(xs)',
  'a short slice that is remembered, in the middle of eight bytes': 'var t = 0; let b = new_bytes(80); let c = new_bytes(80); for i in 0..80 { try { b[i] = i * 7 % 251; c[i] = 200 - i } else { } }; let s = slice(b, 10, 13) or b; try { for i in 0..40 { s[i % len(s)] = i + 100 }; copy_bytes(b, 8, c, 3, 16); if n > 0 { fail "no" } } else { t += 1 }; for x in b { t = (t * 31 + x) % 1000003 }; t + sum(xs)',
  'a slice that is remembered, and all the bytes around it': 'var t = 0; let b = new_bytes(80); let c = new_bytes(80); for i in 0..80 { try { b[i] = i * 7 % 251; c[i] = 200 - i } else { } }; let s = slice(b, 24, 40) or b; try { for i in 0..40 { s[i % len(s)] = i + 100 }; copy_bytes(b, 0, c, 3, 77); if n > 0 { fail "no" } } else { t += 1 }; for x in b { t = (t * 31 + x) % 1000003 }; t + sum(xs)',
  'all the bytes are remembered, and then a slice changes': 'var t = 0; let b = new_bytes(80); let c = new_bytes(80); for i in 0..80 { try { b[i] = i * 7 % 251; c[i] = 200 - i } else { } }; let s = slice(b, 5, 30) or b; try { for i in 0..40 { b[i] = i + 100 }; copy_bytes(s, 1, c, 3, 21); try { copy_bytes(s, 4, c, 40, 15); copy_bytes(b, 20, c, 0, 33); if n > 0 { fail "no" } } else { t += 1 }; for x in b { t = (t * 31 + x) % 1000003 }; if n > 5 { fail "no" } } else { t += 1 }; for x in b { t = (t * 31 + x) % 1000003 }; t + sum(xs)',
  'an empty list, and one with a single number': 'var t = 0; let e: [int] = []; let o = [4]; try { for i in 0..len(e) { e[i] = 1 }; for i in 0..20 { o[0] = o[0] + i }; push(e, 3); e[0] = 4; if n > 0 { fail "no" } } else { t += 1 }; sum(o) + len(e) * 100 + t + sum(xs)',
};
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-')); let bad = 0, calls = 0, cases = 0;
  const sharp = path.join(dir, 'sharp'); for (const d of ['src', 'std']) fs.cpSync(path.join(home, d), path.join(sharp, d), { recursive: true });
  for (const [file, all] of Object.entries(often)) { const p = path.join(sharp, 'src', file); let t = fs.readFileSync(p, 'utf8'); for (const [a, b] of all) { if (t.split(a).length !== 2) { console.log(`src/${file} no longer says: ${a}`); process.exit(1); } t = t.replace(a, () => b); } fs.writeFileSync(p, t); }
  const S = require(path.join(home, 'src/load.js')), T = require(path.join(sharp, 'src/load.js')), wrong = (what) => { if (bad++ < 8) console.log('WRONG ' + what); };
  const ways = [['as it is', S], ['with little room', T]];
  for (const [name, body] of Object.entries(CASES)) {
    if (process.env.ONLY && !name.includes(process.env.ONLY)) continue; cases++;
    const src = `${HEAD}${Array.isArray(body) ? body[0] : ''}fn f(xs: [int], n: int) -> int { ${Array.isArray(body) ? body[1] : body} }`, js = await S.load(src, { wasm: false }), c = S.compile(src, { wasm: 'always' }); if (c.errors.length) { wrong(`${name}: not a program: ${c.errors[0].message}`); continue; }
    if (!c.wasm || !c.wasm.fns.includes('f')) { wrong(`${name}: f isn't in WebAssembly: ${c.wasm && (c.wasm.error || JSON.stringify(c.wasm.skipped))}`); continue; }
    for (const [how, C] of ways) { const wa = await C.load(src, { wasm: 'always' });
      for (const len of [20, 33]) for (const n of [0, 1, 9]) { const a = Array.from({ length: len }, (_, i) => i * 37 % 101), b = [...a], x = JSON.stringify([js.fns.f(a, n), a]); wa.fns.dirt(40000); const y = JSON.stringify([wa.fns.f(b, n), b]); calls++; if (x !== y) wrong(`${name}, ${how}, ${len} numbers, ${n}: JavaScript says\n  ${x}\nand WebAssembly\n  ${y}`); }
      if (wa.wasmStats.bails || !wa.wasmStats.calls) wrong(`${name}, ${how}: ${JSON.stringify(wa.wasmStats)}, that tests something else`); }
  }
  // In a file of its own: a function that's called in a `try` there and nowhere else
  if (!process.env.ONLY) for (const [how, C] of ways) {
    const modules = { other: 'fn put(xs: [int], i: int, v: int) -> int { try { xs[i] = v } else { }; v }\nfn both(xs: [int], n: int) -> int { var t = 0; try { t = put(xs, 0, 50); t += xs[n + 90] } else { t += 1 }; t }' }, src = 'import other\nfn f(xs: [int], n: int) -> int { other.both(xs, n) * 1000 + (xs[0] or 0) }';
    const m = await C.load(src, { modules, wasm: 'always' }), got = m.fns.f([7, 8, 9], 1); calls++; if (got !== 1007 || !m.wasmStats.calls) wrong(`in another file, ${how}: ${got}, and it should be 1007 (${JSON.stringify(m.wasmStats)})`);
  }
  // Data that's kept between calls: a list that came from JavaScript, changed by a call that fails
  if (!process.env.ONLY) for (const [how, C] of ways) {
    const p = await C.open(`${HEAD}struct Box { xs: [int], ps: [P] }
fn keep(xs: [int]) -> Box { Box { xs: xs, ps: [P { a: 1, b: 2.0 }] } }
fn last(xs: [int], v: int) { let i = len(xs) - 1; try { xs[i] = v } else { } }
fn change(b: Box, n: int) -> int <fails> { last(b.xs, 99); for i in 0..12 { b.xs[i * 5 % len(b.xs)] = i }; b.ps[0].a = 7; if n > 0 { fail "no" }; sum(b.xs) }
fn all(b: Box) -> int { var t = sum(b.xs); for p in b.ps { t = t * 3 + p.a }; t }`);
    for (let k = 0; k < 40; k++) {
      p.fns.dirt(500 + 300 * k); if (k % 5 === 4) p.collect(); const b = p.fns.keep(Array.from({ length: 5 + k }, (_, i) => i * 3)), was = p.fns.all(b); calls++;
      for (let j = 0; j < 3; j++) { let r; try { r = p.fns.change(b, 1); } catch (e) { r = e === p.FAIL ? 'failed' : e.message; } const is = p.fns.all(b); if (r !== 'failed' || is !== was) wrong(`kept, ${how}, ${5 + k} numbers: a call that fails says ${r}, and then there is ${is} where there was ${was}`); if (j === 1) p.fns.dirt(700); }
    }
  }
  const c = S.compile(PROGRAM, { wasm: 'always' }); if (c.errors.length || !c.wasm.fns.includes('run')) { console.log('the program: ' + (c.errors[0] || {}).message + JSON.stringify(c.wasm && (c.wasm.error || c.wasm.skipped))); process.exit(1); }
  const js = await S.load(PROGRAM, { wasm: false }), was = []; for (const [how, C] of ways) was.push([how, await C.load(PROGRAM, { wasm: 'always' })]);
  for (let k = first; k < first + N; k++) {
    state = k * 7919; for (let i = 0; i < 9; i++) rnd(2);
    const size = [5, 12, 40, 150][rnd(4)], large = [30, 300, 3000][rnd(3)], ops = []; for (let n = 20 + rnd(160); n; n--) if (rnd(6) === 0) ops.push(100 + rnd(4), 1 + rnd(9)); else ops.push(rnd(5) ? rnd(41) : 1 + rnd(3), rnd(1000));
    const args = () => inputs(size, large, [...ops], 3 + k % 20), say = (m) => { const a = args(); let r; if (m !== js) m.fns.dirt(40000); try { r = m.fns.run(...a); } catch (e) { r = 'stopped: ' + e.message; } return JSON.stringify([r, a], (k, v) => (k === '$tx' ? undefined : v)); }, want = say(js); calls++;
    for (const [how, m] of was) { const got = say(m); if (got !== want) { let i = 0; while (got[i] === want[i]) i++; wrong(`round ${k}, ${how} (${ops.length / 2} steps, ${size} of everything): JavaScript says ...${want.slice(Math.max(0, i - 40), i + 60)}, WebAssembly ...${got.slice(Math.max(0, i - 40), i + 60)}`); } }
  }
  for (const [how, m] of was) if (N && (m.wasmStats.calls < 2 * N || m.wasmStats.bails > N / 10)) wrong(`${how}: only ${JSON.stringify(m.wasmStats)} of ${2 * N} calls ended in WebAssembly`);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`notes in WebAssembly: ${cases} cases and ${N} rounds, ${calls} calls, ${was.map(([h, m]) => `${h}: ${JSON.stringify(m.wasmStats)}`).join(', ')}, ${bad} wrong`); process.exit(bad ? 1 : 0);
})();
