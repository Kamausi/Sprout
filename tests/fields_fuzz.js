// Loops over lists and numbers that are in a struct, or that stand outside all functions: while the backends are at work, such a loop has
// variables of its own for them (src/fields.js). Here structs go by several names, are handed over as values and as places, and change under
// every one of those names: in the loop, in functions that it calls, one put in the place of another, and put back by a failure. The program
// as written, as JavaScript, has to say the same as the JavaScript with those variables in it (where every round also looks whether they're
// still what's in the struct), as WebAssembly and as native code.
//   node tests/fields_fuzz.js [programs] [seed]        0 programs: only the cases. NATIVE=0, VALGRIND=1 and SPROUT=folder as in the others
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), home = process.env.SPROUT || path.join(__dirname, '..');
const S = require(path.join(home, 'src/load.js')), { buildNative } = require(path.join(home, 'src/native.js'));
const N = +(process.argv[2] || 60), native = process.env.NATIVE !== '0', mem = !!process.env.VALGRIND; let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)], often = (p) => rnd(100) < p;

const TYPES = `struct Size { w: int, h: int }
struct Pack { xs: [int], n: int, size: Size }
struct World { xs: [int], ys: [int], fs: [float], raw: bytes, n: int, k: int, f: float, on: bool, size: Size, pack: Pack, ps: [Pack] }
enum Box { Empty, Full(p: Pack, m: int) }
fn row(n: int, q: int) -> [int] {
  let l: [int] = []
  var z = q + 1
  for i in 0..n { z = (z * 131 + 17) % 10007; push(l, z % 41 - 20) }
  l
}
fn pack(n: int, q: int) -> Pack { Pack { xs: row(n, q + 5), n: q % 6, size: Size { w: q % 7, h: q % 5 } } }
fn world(n: int, q: int) -> World {
  let fs: [float] = []
  let raw = new_bytes(max(n, 0))
  for i in 0..n { push(fs, float((i * 5 + q) % 19) / 4.0); try { raw[i] = ((i * 7 + q) % 256 + 256) % 256 } else { } }
  World { xs: row(n, q), ys: row(n, q + 1), fs: fs, raw: raw, n: n, k: q % 9, f: float(q % 5) / 2.0, on: q % 2 == 0, size: Size { w: q % 8, h: q % 3 }, pack: pack(n, q + 3), ps: [pack(n, q + 4), pack(n, q + 6), pack(n, q + 8)] }
}
fn mix(h: int, x: int) -> int { (h * 31 + x % 1000 + 1000) % 1000003 }
fn sum(h0: int, l: [int]) -> int { var h = mix(h0, len(l)); for x in l { h = mix(h, x) }; h }
fn packed(h: int, p: Pack) -> int { mix(mix(mix(sum(h, p.xs), p.n), p.size.w), p.size.h) }
fn whole(h0: int, w: World) -> int {
  var h = packed(mix(mix(sum(sum(h0, w.xs), w.ys), w.size.w), w.size.h), w.pack)
  for x in w.fs { h = mix(h, int(x * 4.0)) }
  for i in 0..len(w.raw) { h = mix(h, w.raw[i] or 0) }
  h = mix(mix(mix(mix(h, w.n), w.k), int(w.f * 4.0)), if w.on { 1 } else { 0 })
  for p in w.ps { h = packed(h, p) }
  h
}
var g = world(6, 3)
let c = pack(5, 4)
var gl = row(6, 9)
let cl = row(6, 10)
var gn = 6
let cn = 2 + 3
let K = 4
fn refill(l: [int], n: int, q: int) { while len(l) > 0 { let z = pop(l) or 0 }; for x in row(n, q) { push(l, x) } }
`;
// fns: [{ code, value, fails }]: f0, f1 and so on
const GO = (fns) => `fn go(which: int, n: int, q: int) -> int {
  g = world(n, q + 100); gl = row(n, q + 200); gn = n; refill(cl, n, q + 300); refill(c.xs, n, q + 400)
  var w = world(n, q)
  let v = world(n, q + 50)
  let b = if q % 3 == 0 { Box.Empty } else { Box.Full(pack(n, q + 60), q % 10) }
  var h = which
${fns.map((f, i) => `  if which == ${i} { h = f${i}(${f.value ? 'w' : '&w'}, v, b, n, q)${f.fails ? ' or 5' : ''} }`).join('\n')}
  h = whole(whole(whole(mix(h, h / 1000), w), v), g)
  match b { Empty => { h += 1 }, Full(p, m) => { h = packed(h, p) + m } }
  sum(sum(sum(mix(h, gn), gl), cl), c.xs)
}
`;

// ---- one case for each rule in fields.js ----
// [what, the places that the function's loops get a variable for, its code, functions it needs]. In names, _ becomes the number of the case.
const BUMP = 'fn bump_(w: inout World) { w.n += 1 }\n', CASES = [
  ['a value', 'v.k v.size.w v.xs', 'for i in 0..len(v.xs) { h += (v.xs[i] or 0) * v.k + v.size.w }'],
  ['a place that nobody writes to', 'w.k w.xs w.ys', 'try { for i in 0..len(w.xs) { w.ys[i] = w.xs[i] * w.k } } else { h += 1 }'],
  ['floats, bytes and bools', 'w.f w.fs w.on w.raw', 'for i in 0..len(w.fs) { if w.on { h += int((w.fs[i] or 0.0) * w.f * 4.0) } }\n  for i in 0..len(w.raw) { h += w.raw[i] or 0 }'],
  ['deep inside', 'w.pack.size.w w.pack.xs', 'for i in 0..len(w.pack.xs) { h += (w.pack.xs[i] or 0) + w.pack.size.w }'],
  ['a number that is added to', 'w.xs', 'for i in 0..len(w.xs) { w.n += w.xs[i] or 0; h = mix(h, w.n) }'],
  ['a list that is replaced', 'w.k w.ys', 'for i in 0..w.k { h = mix(h, w.xs[i] or 0); if i == 2 { w.xs = w.ys } }'],
  ['a list that is replaced and put back', 'w.k w.pack.xs w.ys', 'for i in 0..w.k { h = mix(h, w.xs[i] or 0); try { w.xs = w.ys; w.xs[0] = w.pack.xs[i] + i } else { h += len(w.xs) }; h = mix(h, w.xs[0] or 5) }'],
  ['a list that grows', 'w.xs', 'for i in 0..6 { push(w.xs, i); h = mix(h, len(w.xs)) }'],
  ['by a function that it calls', 'w.k w.xs', 'for i in 0..w.k { h = mix(h, w.n + (w.xs[0] or 3)); bump_(&w) }', BUMP],
  ['by a function further on', 'w.k', 'for i in 0..w.k { h = mix(h, w.n); on_(&w) }', `${BUMP}fn on_(w: inout World) { bump_(&w) }`],
  ['by a function that somebody gives it', '', 'let up = fn(z: int) -> int { g.n += z; g.n }\n  for i in 0..3 { h = mix(h, g.n + up(i)) }'],
  ['a struct in its place', 'w.k w.pack.n', 'for i in 0..w.k { h = mix(h, w.size.w * 10 + w.pack.n); if i == 1 { w.size = Size { w: 50, h: 3 } } }'],
  ['a struct that it is a part of', 'w.k w.size.w', 'for i in 0..w.k { h = mix(h, w.pack.size.w * 10 + w.size.w); if i == 1 { w.pack = pack(3, i + 9) } }'],
  ['the whole struct', 'v.k', 'for i in 0..v.k { h = mix(h, w.n + (w.xs[0] or 1)); if i == 1 { w = world(4, q + 7) } }'],
  ['the whole struct, by a function that it calls', 'v.k', 'for i in 0..v.k { h = mix(h, w.n + w.pack.size.h + (w.xs[0] or 1)); if i == 1 { new_(&w) } }', 'fn new_(w: inout World) { w = world(4, 77) }'],
  ['another name for the same struct', 'w.ps', 'for &p in w.ps { for i in 0..3 { h = mix(h, p.n); try { w.ps[0].n = i + 40 } else { } } }'],
  ['another struct in the same place', 'w.ps', 'for &p in w.ps { for i in 0..3 { h = mix(h, p.n + (p.xs[0] or 1)); try { w.ps[0] = pack(2, i) } else { } } }'],
  ['taken off the list, and another put there', 'w.ps', 'for &p in w.ps { for i in 0..2 { h = mix(h, p.n); let z = pop(w.ps) or pack(1, 1); push(w.ps, pack(2, i)) } }'],
  ['a part of a struct that is written over', '', 'h += two_(&w, &w.pack, q)', 'fn two_(w: inout World, p: inout Pack, q: int) -> int { var h = 0; for i in 0..4 { h = mix(h, p.n * 100 + p.size.w); if i == 1 { w = world(3, q + 9) } }; h }'],
  ['a part that is written over by its other name', '', 'h += two_(&w, &w.pack, q)', 'fn two_(w: inout World, p: inout Pack, q: int) -> int { var h = 0; for i in 0..4 { h = mix(h, p.n * 100 + p.size.w); if i == 1 { w.pack = pack(2, q + 5) } }; h }'],
  ['a struct in it that is written over by its other name', 'w.k', 'h += two_(&w, &w.size, q)', 'fn two_(w: inout World, s: inout Size, q: int) -> int { var h = 0; for i in 0..4 { h = mix(h, w.size.w * 10 + w.k); if i == 1 { s = Size { w: 70 + q % 5, h: 1 } } }; h }'],
  ['a field of that name in another struct', 'w.k w.pack.n', 'for i in 0..w.k { h = mix(h, w.pack.n); w.n += 1 }'],
  ['a copy, while the original changes', 'p.n p.size.w p.xs', 'let p = w.pack\n  for i in 0..3 { h = mix(h, p.n * 3 + p.size.w + (p.xs[i] or 0)); w.pack.n += 1; w.pack.size = Size { w: 60 + i, h: 1 }; w.pack.xs = [i, 7, 8, 9] }'],
  ['a copy that changes itself', 'p.n p.size.w', 'var p = w.pack\n  for i in 0..3 { h = mix(h, p.n); p.size.h += 1; w.n += p.size.w }\n  h = mix(h, p.size.h * 10 + w.pack.size.h)'],
  ['outside all functions', 'g.k g.xs', 'for i in 0..len(g.xs) { h += (g.xs[i] or 0) * g.k }'],
  ['lists and numbers outside all functions', 'cl cn gl gn', 'for i in 0..gn { h += (gl[i] or 0) + (cl[i] or 0) * cn + K }'],
  ['lists outside, replaced by a function', 'cl', 'for i in 0..5 { h = mix(h, (gl[i] or 0) + (cl[i] or 0) + gn); other_() }', 'fn other_() { gl = cl; gn += 1 }'],
  ['a struct outside, replaced by a function', '', 'for i in 0..5 { h = mix(h, (g.xs[i] or 0) + g.n + g.size.w); if i == 2 { other_() } }', 'fn other_() { g = world(3, 5) }'],
  ['made in the loop', 'p.n p.xs w.ps', 'for i in 0..3 { let p = w.ps[i] or v.pack; for j in 0..len(p.xs) { h = mix(h, (p.xs[j] or 0) * p.n) } }'],
  ['made in the loop, and different every time', 'w.ps', 'for i in 0..3 { let p = w.ps[i] or v.pack; h = mix(h, p.n + (p.xs[0] or 0)) }'],
  ['a loop over structs', 'w.ps', 'for p in w.ps { h = mix(h, p.n + (p.xs[0] or 0)) }'],
  ['what a match finds', 'p.n p.xs', 'match b { Empty => { h += 1 }, Full(p, m) => { for i in 0..len(p.xs) { h = mix(h, (p.xs[i] or 0) + p.n * m) } } }'],
  ['what a match finds, in a loop', '', 'for i in 0..3 { match b { Empty => { h += 1 }, Full(p, m) => { h = mix(h, p.n + (p.xs[i] or m)) } } }'],
  ['what an if finds', 'p.n p.size.h', 'if let p = w.ps[1] { for i in 0..3 { h = mix(h, p.n + p.size.h + i) } }'],
  ['what an if finds, in a loop', 'w.ps', 'for i in 0..3 { if let p = w.ps[i] { h = mix(h, p.n + len(p.xs)) } }'],
  ['a try that only reads', '', 'h += try { w.xs[2] + w.xs[3] } else { 5 }'],
  ['a try that writes', 'w.k w.xs w.ys', 'try { w.xs[0] = 5; w.ys[1] = w.xs[0] + w.k; w.xs[q % 9] = 6; w.ys[q % 11] = 7 } else { h += 3 }\n  h = mix(h, w.xs[0] or 1)'],
  ['a try that writes, as a value', 'w.xs w.ys', 'let z = try { w.xs[0] = 5; w.xs[q % 9] = 6; w.ys[0] } else { 3 }\n  h = mix(h, z)\n  h += try { w.ys[q % 7] = 1; w.xs[0] = 9; 4 } else { 8 }'],
  ['a try that is what the function gives', 'w.xs', 'h += last_(&w, q)', 'fn last_(w: inout World, q: int) -> int { try { w.xs[0] = 5; w.xs[q % 9] = 6; 1 } else { 2 } }'],
  ['a try that writes to bytes', 'w.k w.raw', 'try { write_i32(w.raw, 4, w.k); copy_bytes(w.raw, q % 9, w.raw, q % 5, 4) } else { h += 3 }\n  h = mix(h, w.raw[5] or 1)'],
  ['a try that only reads such bytes', '', 'let r = new_bytes(8)\n  try { copy_bytes(r, 0, w.raw, q % 9, 4) } else { h += 3 }\n  h = mix(h, r[1] or 1)'],
  ['a list that is replaced in a try', 'w.ys', 'try { w.xs[0] = 5; w.xs = w.ys; w.xs[1] = 7; if q % 2 == 0 { fail } } else { h += w.xs[0] or 3 }\n  h = mix(h, w.xs[1] or 4)'],
  ['a list that is replaced where the else is', 'w.xs', 'try { w.xs[0] = 5; w.xs[q % 9] = 6 } else { w.pack.xs = w.xs; h += w.pack.xs[0] or 3 }'],
  ['a list that is replaced before the try begins', '', 'let zs = [1, 2, 3]\n  try { zs[shift_(&w)] = try { w.xs[0] = 5; 1 } else { 2 } } else { h += 1 }\n  h = sum(h, zs)', 'fn shift_(w: inout World) -> int { w.xs = w.ys; 1 }'],
  ['a function in the function', 'v.k v.xs', 'let add = fn(z: int) -> int { var s = z; for i in 0..3 { s += (v.xs[i] or 0) * v.k }; s }\n  h += add(2)'],
  ['a function made in the loop, and called when it is over', '', 'var m = w.pack\n  var get = fn(z: int) -> int { z }\n  for i in 0..2 { get = fn(z: int) -> int { m.n + z } }\n  m.n = 50\n  h += get(1)'],
  ['an invariant', 'w.k', 'for i in 0..w.k invariant w.k >= 0 && h >= 0 { h = mix(h, w.k) }'],
  ['an invariant that does not hold for long', 'w.k', 'for i in 0..w.k invariant w.k > i * 2 - 9 { h = mix(h, w.k) }'],
  ['an invariant about a list', 'w.n w.xs', 'for i in 0..w.n invariant len(w.xs) == w.n || h == 0 { h = mix(h, i) }'],
  ['an assertion', 'w.n', 'for i in 0..5 { h = mix(h, w.n); assert w.n + i != 12 }'],
  ['the same names in the function', 'w.k w.xs', 'let xs = [5, 6, 7]\n  let k = 2\n  for i in 0..3 { h = mix(h, (xs[i] or 0) * k + (w.xs[i] or 0) * w.k) }'],
  ['the same names in the loop', 'w.k w.xs', 'for i in 0..3 { let y = (w.xs[i] or 0) * w.k; let xs = [i, 6, 7]; let k = 2; h = mix(h, (xs[i] or 0) * k + y + (w.xs[0] or 1) * w.k) }'],
  ['the end of a loop changes in it', '', 'for i in 0..w.n { w.n -= 1; h = mix(h, w.n) }'],
  ['a while', 'w.n w.xs', 'var i = 0\n  while i < w.n { h = mix(h, w.xs[i] or 0); i += 1 }'],
  ['a while that changes its end', '', 'var i = 0\n  while i < w.n { w.n -= 1; i += 1; h = mix(h, w.n) }'],
  ['a loop that never ends', 'w.k', 'var i = 0\n  if q % 5 == 1 { while i <= w.k * 0 { h = 5 } }'],
  ['a loop that never ends, though it writes', 'w.k w.xs', 'let s = v.size\n  let i = 0\n  if q % 5 == 1 { while i <= w.k * 0 { w.size = s; try { w.xs[0] = 5 } else { h = 5 } } }'],
  ['a loop whose end is written to, though it stays the same', '', 'var i = 0\n  while i < w.n { w.n = w.n; i += 1; h = mix(h, i) }'],
  ['an arena', 'w.xs', 'arena { for i in 0..3 { h = mix(h, w.xs[i] or 0) } }'],
  ['a block that is a value', 'w.xs', 'let z = { var s = 0; for i in 0..3 { s += w.xs[i] or 0 }; s }\n  h = mix(h, z)'],
  ['a loop in a loop', 'w.k w.pack.n w.xs w.ys', 'for y in 0..w.k { w.n += 1; for x in 0..3 { h = mix(h, (w.xs[x] or 0) * (w.ys[y] or 0) + w.pack.n) } }'],
  ['only the inner loop leaves it alone', 'w.n w.xs', 'for y in 0..3 { w.n += 1; for x in 0..3 { h = mix(h, (w.xs[x] or 0) * w.n) } }'],
];

// ---- whole programs: code outside functions, and modules ----
// [what, its modules, its code, the places that its loops get a variable for (mine and own aren't used by any function, so they're variables of the code there already)]
const PROGRAMS = [
  ['code outside functions', {}, `struct P { xs: [int], n: int }\nvar p = P { xs: [3, 1, 4, 1, 5], n: 2 }\nlet own = P { xs: [9, 2, 6], n: 3 }\nlet zs = [5, 3, 5, 8]\nlet mine = [2, 7, 1, 8]\nvar count = 4\nfn more() -> int { p.n += 1; count += 1; zs[0] or 0 }\nvar h = 0
for i in 0..len(p.xs) { h = (h * 31 + (p.xs[i] or 0) * p.n + (own.xs[i] or 0) * own.n + (zs[i] or 0) + (mine[i] or 0) * count) % 1000003 }\nprint(h)
for i in 0..3 { h = (h * 31 + p.n * 10 + count + more() + (p.xs[i] or 0)) % 1000003 }\nprint(h, p, count)
try { p.xs[1] = 50; zs[2] = p.xs[1] + count; mine[1] = zs[2]; p.xs[h % 9] = 1; zs[7] = 2 } else { print("undone") }\nprint(p, zs, mine)
var i = 0\nwhile i < p.n { i += 1; p.xs = [i, i]; h += p.xs[0] or 5 }\nprint(h, p)
{ let q = p; for j in 0..3 { q.xs[0] = j or 0; p.n = j; h += q.n } }`.replace('q.xs[0] = j or 0', 'push(q.xs, j)') + '\nprint(h, p)', 'count count own.n own.xs p.n p.n p.xs p.xs p.xs q.n q.xs zs zs'],
  ['a module', { shop: `struct Shelf { items: [int], room: int }\nvar shelf = Shelf { items: [4, 5, 6, 7], room: 3 }\nvar prices = [10, 20, 30, 40]\nlet sizes = [1, 2, 3, 4]\nvar tax = 2\nfn swap() { prices = sizes; tax += 1; shelf.room += 1 }\nfn worth() -> int { var s = 0; for i in 0..len(prices) { s += (prices[i] or 0) * (sizes[i] or 0) + tax + (shelf.items[i] or 0) * shelf.room }; s }\nfn odd() -> int { var s = 0; for i in 0..4 { s += (prices[i] or 0) * tax; if i == 1 { swap() } }; s }\nfn put(k: int) -> int { try { prices[0] = 5; shelf.items[k] = 9; prices[1] = shelf.items[0] + tax; 1 } else { 0 } }\nfn the() -> Shelf { shelf }` },
    `import shop\nlet mine = shop.the()\nfn all() -> int { var s = 0; for i in 0..len(mine.items) { s += (mine.items[i] or 0) * mine.room; if i == 1 { shop.swap() } }; s }
print(shop.worth(), all())\nprint(shop.odd(), all(), shop.worth())\nprint(shop.put(2), shop.put(20), shop.worth(), shop.the(), mine)`, 'mine.items mine.room prices prices shelf.items shelf.items shelf.room sizes tax tax'],
  ['a contract names what is in the program', {}, `struct P { xs: [int], n: int }\nfn f(p: P, k: int) -> int requires k < 10 ensures result >= 0 { var h = 0; for i in 0..p.n invariant h < p.n * 5 { h += p.xs[i] or p.n }; h }\nprint(f(P { xs: [1, 2, 3], n: 3 }, 2))\nprint(f(P { xs: [1, 20, 3], n: 3 }, 2))`, 'p.n p.xs'],
];

// ---- random programs ----
const STRUCTS = { Size: { w: 'int', h: 'int' }, Pack: { xs: '[int]', n: 'int', size: 'Size' }, World: { xs: '[int]', ys: '[int]', fs: '[float]', raw: 'bytes', n: 'int', k: 'int', f: 'float', on: 'bool', size: 'Size', pack: 'Pack', ps: '[Pack]' } };
const paths = (t) => [['', t], ...Object.entries(STRUCTS[t] || {}).flatMap(([f, u]) => paths(u).map(([p, x]) => [`.${f}${p}`, x]))], PATHS = {}; for (const t of ['int', 'bool', 'float', '[int]', '[float]', 'bytes', '[Pack]', 'Box', ...Object.keys(STRUCTS)]) PATHS[t] = paths(t);
// every place of type t in reach. set: only those that may get another value (a variable's `set`: the whole of it, `part`: what's in it)
const places = (c, t, set) => c.vars.flatMap((v) => PATHS[v.type].filter(([p, u]) => u === t && (!set || (p ? v.part : v.set))).map(([p]) => v.name + p));
const inner = (c, more) => ({ ...c, vars: [...c.vars], here: new Set(), deep: c.deep + 1, ...more }), some = (l) => { for (let i = 0; i < 9; i++) { const x = pick(l)(); if (x) return x; } return null; };
let fns = [];      // the functions there are already: { name, params: [[type, inout]], outside }
function make(c, type, more, fresh) { let n = pick(['xs', 'ys', 'n', 'k', 'size', 'a', 'p', 'r', 'fs']); while (c.here.has(n) || (fresh && c.vars.some((v) => v.name === n))) n += rnd(9); c.here.add(n); return { name: n, type, ...more }; }
const keep = (c, v) => { c.vars = c.vars.filter((x) => x.name !== v.name); c.vars.push(v); return v.name; };
const num = () => String(rnd(8)), at = (c) => { const i = c.vars.filter((v) => v.counts); return i.length && often(75) ? pick([(x) => x, (x) => x, (x) => x, (x) => `${x} + 1`, (x) => `${x} - 1`])(pick(i).name) : often(40) ? num() : int(c, 0); };
function call(c, f, d) {
  const args = f.params.map(([t, io]) => (io ? (() => { const l = places(c, t, true), e = t === 'Pack' && c.can ? places(c, '[Pack]') : []; return l.length + e.length ? '&' + pick([...l, ...e.map((x) => `${x}[${rnd(4)}]`)]) : null; })() : ex(t, c, d)));
  return args.includes(null) ? null : `${f.name}(${args.join(', ')})`;
}
const calls = (c) => fns.filter((f) => c.outside || !f.outside);
function int(c, d = 2) {
  const l = places(c, 'int'), xs = places(c, '[int]'), raw = places(c, 'bytes'), fl = places(c, '[float]'), all = [num, ...(l.length ? [0, 1, 2].map(() => () => pick(l)) : [])], can = (p) => (c.can && often(60) ? p : `(${p} or ${num()})`);
  if (d > 0) {
    if (xs.length) all.push(...[0, 1, 2].map(() => () => can(`${pick(xs)}[${at(c)}]`)), () => `len(${pick(xs)})`); if (raw.length) all.push(() => can(`${pick(raw)}[${at(c)}]`)); if (fl.length) all.push(() => `int((${pick(fl)}[${at(c)}] or 0.5) * 4.0)`);
    all.push(() => `(${int(c, d - 1)} ${pick(['+', '-', '+'])} ${int(c, d - 1)})`, () => `(${int(c, d - 1)} * ${pick([num(), num(), int(c, 0)])} % 97)`, () => `(if ${bool(c, d - 1)} { ${int(c, d - 1)} } else { ${int(c, d - 1)} })`);
    const f = calls(c); if (f.length) all.push(() => call(c, pick(f), 0));
  }
  return some(all) || num();
}
function bool(c, d = 1) { const l = places(c, 'bool'); return some([() => `${int(c, d)} ${pick(['<', '>', '==', '!=', '<='])} ${int(c, 0)}`, () => `${int(c, d)} ${pick(['<', '>', '==', '>='])} ${int(c, 0)}`, ...(l.length ? [() => pick(l), () => `!${pick(l)}`] : [])]); }
function float(c, d = 1) { const l = places(c, 'float'), fl = places(c, '[float]'); return some([() => `${rnd(6)}.${pick([0, 5, 25])}`, () => `float(${int(c, 0)} % 9)`, ...(l.length ? [() => pick(l), () => pick(l)] : []), ...(fl.length ? [() => `(${pick(fl)}[${at(c)}] or 0.5)`] : []), ...(d ? [() => `(${float(c, 0)} * 0.5 ${pick(['+', '-'])} ${float(c, 0)} * 0.25)`] : [])]); }
function ex(t, c, d = 1) {
  const l = places(c, t), has = l.length ? [() => pick(l), () => pick(l)] : [];
  if (t === 'int') return int(c, d); if (t === 'bool') return bool(c, d); if (t === 'float') return float(c, d);
  if (t === '[int]') return some([...has, ...has, () => `row(${rnd(7)}, ${int(c, 0)})`, () => `[${int(c, 0)}, ${int(c, 0)}, ${num()}]`, ...(l.length ? [() => `(slice(${pick(l)}, 0, ${rnd(4)}) or [${num()}])`] : [])]);
  if (t === 'Size') return some([...has, () => `Size { w: ${int(c, 0)}, h: ${int(c, 0)} }`]);
  if (t === 'Pack') { const ps = places(c, '[Pack]'); return some([...has, () => `pack(${rnd(5)}, ${int(c, 0)})`, () => `Pack { xs: ${ex('[int]', c, 0)}, n: ${int(c, 0)} % 13, size: ${ex('Size', c, 0)} }`, ...(ps.length ? [() => `(${pick(ps)}[${at(c)}] or pack(2, ${num()}))`] : [])]); }
  if (t === 'World') return some([...has, ...has, () => `world(${rnd(6)}, ${int(c, 0)})`]);
  if (t === 'Box') return some([...has, () => `Box.Full(${ex('Pack', c, 0)}, ${num()})`]);
  return has.length ? pick(l) : null;      // (lists of floats and of structs, bytes)
}
const block = (c, n) => `{ ${Array.from({ length: n }, () => st(c)).join('; ')} }`, loose = (c, s) => (c.can && often(50) ? s : `try { ${s} } else { h += ${1 + rnd(5)} }`);
const upTo = (c) => { const l = places(c, 'int'), xs = places(c, '[int]'); return some([() => String(1 + rnd(5)), ...(l.length ? [() => `min(${pick(l)}, 9)`, () => `min(${pick(l)}, 9)`] : []), ...(xs.length ? [0, 1, 2].map(() => () => `len(${pick(xs)})`) : [])]); };
// loops of the kinds that the backends do several rounds of at once
function plain(c) {
  const xs = () => pick(places(c, '[int]')), fl = places(c, '[float]'), n = () => pick([...places(c, 'int'), num()]), i = make(c, 'int', {}, true).name, s = make(c, 'int', {}, true).name; if (!places(c, '[int]').length) return null;
  return some([() => { const x = xs(); return `var ${s} = 0; for ${i} in 0..len(${x}) { ${s} += ${x}[${i}] or 0 }; h = mix(h, ${s})`; }, () => { const x = xs(), y = xs(), k = n(), m = n(); return `try { for ${i} in 0..len(${x}) { ${y}[${i}] = (${x}[${i}] * ${k} + ${m}) % 97 } } else { h += 1 }`; },
    () => { const x = xs(), y = xs(), k = n(); return `try { for ${i} in 0..min(${k}, 9) { ${y}[${i}] = (${y}[${i}] + ${x}[${i}]) % 97 } } else { h += 2 }`; }, () => { const x = xs(), y = xs(); return `try { for ${i} in 1..len(${x}) - 1 { ${y}[${i}] = (${x}[${i} - 1] + ${x}[${i} + 1]) / 2 } } else { h += 3 }`; },
    () => { const x = xs(), y = xs(), k = n(); return `var ${s} = 0; for ${i} in 0..len(${x}) { if (${x}[${i}] or 0) > ${k} { ${s} += (${y}[${i}] or 0) + ${k} } }; h = mix(h, ${s})`; }, () => { if (!fl.length) return null; const x = pick(fl), y = pick(fl), f = pick([...places(c, 'float'), '1.5']); return `try { for ${i} in 0..len(${x}) { ${y}[${i}] = ${x}[${i}] * 0.5 + ${f} } } else { h += 4 }`; },
    () => { const x = xs(), k = n(); return `var ${s} = 0; while ${s} < len(${x}) && (${x}[${s}] or ${k}) != ${k} { ${s} += 1 }; h = mix(h, ${s})`; }]);
}
function st(c) {
  const deep = c.deep < 4, all = [() => `h = mix(h, ${int(c)})`, () => `h = mix(h, ${int(c)})`], xs = places(c, '[int]'), ps = places(c, '[Pack]'), fl = places(c, '[float]'), raw = places(c, 'bytes');
  const put = () => { const t = pick(['int', 'int', 'int', '[int]', '[int]', 'Size', 'Pack', 'World', 'bool', 'float', '[float]', 'bytes', '[Pack]']), l = places(c, t, true); if (!l.length) return null; const p = pick(l); if (t === 'int') return often(50) ? `${p} ${pick(['+=', '-='])} ${1 + rnd(2)}` : `${p} = (${int(c)}) % 13`; const e = ex(t, c); return e && `${p} = ${e}`; };
  all.push(put, put, put); if (deep) all.push(() => plain(c), () => plain(c));
  if (xs.length) all.push(...[0, 1].map(() => () => { const v = int(c); return loose(c, `${pick(xs)}[${at(c)}] = (${v}) % 97`); }), () => { const x = pick(xs); return `if len(${x}) < 12 { push(${x}, ${int(c, 0)}) }`; }, () => `h = mix(h, pop(${pick(xs)}) or 3)`, () => (often(30) ? `sort(${pick(xs)})` : null));
  if (fl.length) all.push(() => loose(c, `${pick(fl)}[${at(c)}] = ${float(c)}`)); if (raw.length) all.push(() => loose(c, `${pick(raw)}[${at(c)}] = ${rnd(200)}`));
  if (ps.length) all.push(() => { const p = `${pick(ps)}[${pick([num, () => String(rnd(3)), () => at(c)])()}]`; return loose(c, some([() => `${p}.n = ${int(c, 1)} % 13`, () => `${p}.xs[${rnd(4)}] = ${int(c, 1)}`, () => `${p}.xs = ${ex('[int]', c)}`, () => `${p}.size = ${ex('Size', c)}`, () => `${p}.size.w += 1`, () => `${p} = ${ex('Pack', c)}`])); }, () => { const x = pick(ps); return often(50) ? `if len(${x}) < 5 { push(${x}, ${ex('Pack', c)}) }` : `h = packed(h, pop(${x}) or pack(1, 1))`; });
  const f = calls(c); if (f.length) all.push(...[0, 1].map(() => () => { const x = call(c, pick(f), 1); return x && (/&\w[^,]*\[/.test(x) ? loose(c, `h = mix(h, ${x})`) : `h = mix(h, ${x})`); }));
  all.push(() => { const t = pick(['Pack', 'Pack', 'Size', '[int]', 'int', 'World', '[Pack]']), e = ex(t, c); if (!e) return null; const set = often(40), v = make(c, t, { set, part: set }); return `${set ? 'var' : 'let'} ${keep(c, v)} = ${e}`; });
  if (deep) {
    const body = (more, n = 1 + rnd(3)) => block(inner(c, more), n);
    if (c.loops < 2) {
      const loop = (type, more, head) => { const v = make(c, type, more), i = inner(c, { loops: c.loops + 1, inLoop: true }); keep(i, v); return `${head(v.name)} ${block(i, 1 + rnd(3))}`; }, count = () => loop('int', { counts: true }, (v) => `for ${v} in 0..${upTo(c)}`);
      all.push(count, count, count, count, () => { const v = make(c, 'int', { counts: true }), i = inner(c, { loops: c.loops + 1, inLoop: false }), e = upTo(c); keep(i, v); keep(c, { ...v, counts: false }); return `var ${v.name} = 0; while ${v.name} < ${e} { ${v.name} += 1; ${block(i, 1 + rnd(2)).slice(2)}`; });
      if (xs.length) all.push(() => { const x = pick(xs), v = make(c, 'int'), i = inner(c, { loops: c.loops + 1, inLoop: true, vars: c.vars }); keep(i, v); return `for ${v.name} in slice(${x}, 0, 5) or ${x} ${block(i, 1 + rnd(2))}`; });
      if (ps.length) all.push(...[0, 1].map(() => () => { const x = pick(ps), r = often(60); return loop('Pack', r ? { set: true, part: true } : {}, (v) => `for ${r ? '&' : ''}${v} in ${x}`); }));
    }
    all.push(() => { const i = inner(c, { can: true }), s = block(i, 1 + rnd(3)).slice(0, -2); return `try ${s}${often(50) ? `; if ${bool(i)} { fail }` : ''} } else ${body({}, 1)}`; }, () => `if ${bool(c)} ${body({})} else ${body({}, 1)}`);
    const bs = places(c, 'Box'); if (bs.length) all.push(() => { const i = inner(c), p = make(i, 'Pack'), m = make(i, 'int'); keep(i, p); keep(i, m); return `match ${pick(bs)} { Empty => ${body({}, 1)}, Full(${p.name}, ${m.name}) => ${block(i, 1 + rnd(2))} }`; });
    if (ps.length) all.push(() => { const i = inner(c), p = make(i, 'Pack'); keep(i, p); return `if let ${p.name} = ${pick(ps)}[${at(c)}] ${block(i, 1 + rnd(2))} else ${body({}, 1)}`; });
    if (often(20)) all.push(() => `arena ${body({ inLoop: false })}`); if (c.inLoop && often(40)) all.push(() => `if ${bool(c)} { ${pick(['break', 'continue'])} }`); if (c.can) all.push(() => `if ${bool(c)} { fail }`); if (often(8)) all.push(() => { const l = places(c, 'int'); return l.length ? `assert ${pick(l)} != ${num()} + ${num()} * ${1 + rnd(9)}` : null; });      // (natively an assert can't read from a list)
  }
  return some(all) || 'h += 1';
}
const OUTSIDE = [{ name: 'g', type: 'World', set: true, part: true }, { name: 'c', type: 'Pack' }, { name: 'gl', type: '[int]', set: true }, { name: 'cl', type: '[int]' }, { name: 'gn', type: 'int', set: true }, { name: 'cn', type: 'int' }, { name: 'K', type: 'int' }];
function program() {
  fns = []; const outside = often(45), code = [], tests = [], context = (params, more) => { const c = { vars: [...(more.outside ? OUTSIDE : [])], here: new Set(['h']), deep: 1, loops: 0, ...more }; for (const [name, type, io] of params) { c.here.add(name); keep(c, { name, type, set: io, part: io }); } return c; };
  const text = (params) => params.map(([n, t, io]) => `${n}: ${io ? 'inout ' : ''}${t}`).join(', '), lines = (c, n) => Array.from({ length: n }, () => `  ${st(c)}\n`).join('');
  const HELP = [[['w', 'World', true]], [['p', 'Pack', true]], [['ps', '[Pack]']], [['xs', '[int]']], [['s', 'Size', true]], [['w', 'World']], [['w', 'World', true], ['p', 'Pack', true]], [['p', 'Pack', true], ['s', 'Size', true]], ...(outside ? [[], []] : [])];
  for (let k = 0; k < 2 + rnd(3); k++) { const params = [...pick(HELP), ['q', 'int']], out = outside && (params.length === 1 || often(30)), c = context(params, { outside: out, deep: 2, loops: 1 }); code.push(`fn help${k}(${text(params)}) -> int {\n  var h = q % 10\n${lines(c, 1 + rnd(3))}  h\n}`); fns.push({ name: `help${k}`, params: params.map(([, t, io]) => [t, io]), outside: out }); }
  for (let k = 0; k < 2; k++) { const value = often(25), fails = often(30), params = [['w', 'World', !value], ['v', 'World'], ['b', 'Box'], ['n', 'int'], ['q', 'int']], c = context(params, { outside, can: fails }); tests.push({ value, fails, code: `fn f${k}(${text(params)}) -> int${fails ? ' <fails>' : ''} {\n  var h = 7\n${lines(c, 3 + rnd(4))}  h\n}` }); }
  return { tests, more: code.join('\n') };
}

// ---- running them ----
const SKIP = new Set(['rec', 'scope', 'module', 'modRec', 'sig', 'ty', 'refs', 'fn', 'stuck', 'structs']);
const each = (n, f, seen = new Set()) => { if (!n || typeof n !== 'object' || seen.has(n)) return; seen.add(n); if (Array.isArray(n)) { for (const x of n) each(x, f, seen); return; } f(n); if (n.kind === 'Import' && n.module) each(n.module.body, f, seen); for (const k in n) if (!SKIP.has(k)) each(n[k], f, seen); };
const lets = (ast) => { const s = new Set(); each(ast.body, (n) => { if (n.kind === 'Let') s.add(n); }); return s; }, textOf = (e) => (e.kind === 'Field' ? textOf(e.obj) + '.' : '') + S.plainName(e.name);
// While `own` is on, JavaScript has those variables too, and every round looks whether they're still what they were taken from
let own = false, taken = 0; const toJS = S.toJS, LIMIT = 5000, ROUNDS = 80;
S.toJS = (ast) => (!own || !S.withFields ? toJS(ast, LIMIT) : ((had) => S.withFields(ast, () => {
  const put = [], blocks = []; each(ast.body, (n) => { if (Array.isArray(n.stmts)) blocks.push([n, 'stmts']); }); blocks.push([ast, 'body']);
  const set = (o, k, v) => { put.push([o, k, o[k]]); o[k] = v; }, still = (l) => l.map((x) => ({ kind: 'Assert', asked: true, line: x.line, clause: { expr: { kind: 'Bin', op: '==', l: { kind: 'Ident', name: x.name, rec: x.rec, ty: x.value.ty, line: x.line }, r: x.value, ty: { k: 'bool' }, line: x.line }, text: `${x.name} is still ${textOf(x.value)}`, line: x.line } }));
  for (const [n, at] of blocks) {
    const list = n[at], to = []; let mine = [];
    list.forEach((s, i) => {
      to.push(s); if (s.kind === 'Let' && !had.has(s)) { mine.push(s); return; } if (!mine.length || s.asked) return; taken += mine.length; const loop = s.kind === 'For' || s.kind === 'While', body = loop ? s.body : (s.kind === 'ExprStmt' ? s.expr : s.value).body, l = body.stmts;
      set(body, 'stmts', [...still(mine), ...(loop ? [...l, ...still(mine)] : [...l.slice(0, -1), ...still(mine), ...l.slice(-1)])]); if (loop || i < list.length - 1) to.push(...still(mine)); mine = [];
    });
    if (to.length > list.length) put.push([n, at, list]), n[at] = to;
  }
  try { return toJS(ast, LIMIT); } finally { for (const [o, k, was] of put.reverse()) o[k] = was; }
}))(lets(ast)));
const TOO_LONG = new Error('too long'); let turns = 0; const host = { $tooLong() { if (++turns > ROUNDS) throw TOO_LONG; return 0; } };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fields-')), exe = path.join(dir, 'p'), stats = { web: 0, js: 0, calls: 0, stops: 0, long: 0, invalid: 0 }, why = {}; let bad = 0;
  const wrong = (at, what, src) => { if (bad++ < 6) { console.log(`WRONG, ${at}: ${what}`); if (bad < 4) fs.writeFileSync(`/tmp/fields_bad${bad}.spr`, src); } };
  const build = (at, src, modules) => { const n = S.compile(src, { wasm: false, modules }), r = n.errors.length ? { reason: `line ${n.errors[0].line}: ${n.errors[0].message}` } : S.nativeReport(n.ast); if (!r.ok) { wrong(at, `not native: ${r.reason}`, src); return false; } buildNative(S, r, exe, mem ? { portable: true, check: true } : {}); return true; };
  const start = () => { const x = mem ? cp.spawnSync('valgrind', ['-q', '--error-exitcode=9', '--leak-check=full', '--errors-for-leak-kinds=definite', '--show-leak-kinds=definite', exe], { encoding: 'utf8', timeout: 120000, cwd: dir, maxBuffer: 1e9 }) : cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000, cwd: dir, maxBuffer: 1e9 }); return (x.stdout + x.stderr).trim() + (x.signal ? ` (${x.signal})` : ''); };
  async function test(name, fns, more, times, names, both = native) {
    const at = (i) => (names ? `case "${names[i]}"` : name), src = `${TYPES}${more}\n${fns.map((f) => f.code).join('\n')}\n${GO(fns)}`; if (process.env.SHOW) console.log(src);
    const js = await S.load(src, { wasm: false, host }); if (js.errors.length) { const e = js.errors[0]; why[e.message] = (why[e.message] || 0) + 1; if (names || process.env.WHY) console.log(`not a program (${name}): line ${e.line}: ${e.message}\n${src.split('\n')[e.line - 1]}`); stats.invalid++; return null; }
    own = true; const mine = await S.load(src, { wasm: false, host }); own = false; const wa = await S.load(src, { wasm: 'always', host }); if (wa.wasm.error) { wrong(name, `WebAssembly: ${wa.wasm.error}`, src); return null; } stats.web += wa.wasm.fns.length; stats.js += wa.wasm.skipped.length;
    if (S.withFields) {
      const same = (a, b) => a.size === b.size && [...a].every((x) => b.has(x)), before = lets(mine.ast), [one, two] = [0, 1].map(() => S.withFields(mine.ast, () => lets(mine.ast)));
      if (!same(before, lets(mine.ast))) wrong(name, 'the program is not put back as it was', src); if (!same(one, two)) wrong(name, 'the variables are not the same ones the second time', src);
    }
    const fine = [], stopped = [];
    for (let i = 0; i < times; i++) {
      const a = [names ? i % fns.length : rnd(fns.length), pick([0, 1, 2, 3, 5, 5, 8, 8, 11, 17]), rnd(9999)], run = (m) => { turns = 0; try { return String(m.fns.go(...a)); } catch (e) { return e === TOO_LONG ? null : '! ' + e.message.split('\n')[0]; } }, x = run(js); if (x === null) { stats.long++; if (names) wrong(at(a[0]), `go(${a}) goes on and on`, src); continue; }
      stats.calls++; if (x[0] === '!') stats.stops++; (x[0] === '!' ? stopped : fine).push([a, x]); const y = run(mine), z = run(wa); if (y !== null && x !== y) wrong(at(a[0]), `go(${a}) is ${x}, but ${y} with variables of its own`, src); else if (z !== null && x !== z) wrong(at(a[0]), `go(${a}) is ${x} on JavaScript, ${z} on WebAssembly`, src);
    }
    if (!both || !build(name, `${src}let calls = split(text(read_file("calls") or new_bytes(0)), " ")\nfor i in 0..len(calls) / 3 { try { print(go(to_int(calls[i * 3]), to_int(calls[i * 3 + 1]), to_int(calls[i * 3 + 2]))) } else { print("no") } }\n`)) return mine.ast;
    const say = (list) => { fs.writeFileSync(path.join(dir, 'calls'), list.map(([a]) => a.join(' ')).join(' ')); return start(); }, first = (x) => x.replace(/^! /, '').split('\n')[0];
    const got = say(fine).split('\n'); let shown = 0; fine.forEach(([a, x], i) => { if (got[i] !== x && shown++ < 1) wrong(at(a[0]), `go(${a}) is ${x} on JavaScript, ${got[i]} natively`, src); }); if (got.length > Math.max(fine.length, 1)) wrong(name, `natively it also says ${got.slice(fine.length).join(' / ').slice(0, 300)}`, src);
    for (const s of names ? fns.map((_, i) => stopped.find(([a]) => a[0] === i)).filter(Boolean) : stopped.slice(0, 4)) { const x = say([s]); if (first(x) !== first(s[1])) wrong(at(s[0][0]), `go(${s[0]}): ${first(s[1])} on JavaScript, ${first(x)} natively`, src); }
    return mine.ast;
  }
  // the cases, all in one program
  const cases = CASES.map(([what, want, code, more = '']) => ({ what, want, code, more })), as = (s, i) => s.replace(/\b([a-z]+)_(?=\()/g, `$1${i}x`), head = (i) => `fn f${i}(w: inout World, v: World, b: Box, n: int, q: int) -> int {\n  var h = 7\n  `;
  for (const values of [false, true]) {      // (native code has no functions as values)
    const some = cases.filter((k) => /\bfn\(/.test(k.code) === values), ast = await test('the cases', some.map((k, i) => ({ code: as(`${head(i)}${k.code}\n  h\n}`, i) })), some.map((k, i) => as(k.more, i)).join('\n'), some.length * 40, some.map((k) => k.what), native && !values);
    if (!ast || !S.withFields) continue;
    const had = lets(ast), got = some.map(() => new Set()); S.withFields(ast, () => each(ast.body, (n) => { const m = n.kind === 'Fn' && /^(?:f(\d+)|\w+?(\d+)x)$/.exec(n.name); if (m) each(n.body, (x) => { if (x.kind === 'Let' && !had.has(x)) got[+(m[1] || m[2])].add(textOf(x.value)); }); }));
    some.forEach((k, i) => { const x = [...got[i]].sort().join(' '); if (x !== k.want) wrong(`case "${k.what}"`, `the loops have variables for ${x || 'nothing'}, and should have them for ${k.want || 'nothing'}`, k.code); });
  }
  for (const [what, modules, src, want] of PROGRAMS) {
    const run = async (o) => { const L = []; try { const r = await S.run(src, { modules, host, out: (s) => L.push(s), ...o }); if (r.errors.length) L.push(`line ${r.errors[0].line}: ${r.errors[0].message}`); } catch (e) { L.push(e.message); } return L.join('\n').trim(); }; turns = 0;
    const js = await run({ wasm: false }); if (S.withFields) { const a = S.compile(src, { modules, wasm: false }).ast, had = lets(a), l = []; S.withFields(a, () => each(a.body, (n) => { if (n.kind === 'Let' && !had.has(n)) l.push(textOf(n.value)); })); if (l.sort().join(' ') !== want) wrong(`program "${what}"`, `the loops have variables for ${l.join(' ')}, and should have them for ${want}`, src); } own = true; const mine = await run({ wasm: false }); own = false; const web = await run({ wasm: 'always' }); if (process.env.SHOW) console.log(js);
    for (const [how, x] of [['with variables of its own', mine], ['on WebAssembly', web], ...(native && build(what, src, modules) ? [['natively', start()]] : [])]) if (x !== js) wrong(`program "${what}"`, `${how} it says\n${x}\ninstead of\n${js}`, src);
  }
  let made = 0; while (made < N && stats.invalid < 20 + 9 * N) { const at = `seed ${seed}`, p = program(); if (await test(at, p.tests, p.more, 60)) made++; }
  fs.rmSync(dir, { recursive: true }); if (process.env.WHY) console.log(why);
  console.log(`fields: ${cases.length} cases, ${PROGRAMS.length} whole programs and ${made} random ones, ${taken} places with a variable, ${stats.web} functions in WebAssembly and ${stats.js} not, ${stats.stops} of ${stats.calls} calls stop, ${stats.long} went on for too long, ${stats.invalid} not programs, ${bad} wrong`);
  process.exitCode = bad || made < N || (S.withFields && !taken) || !stats.stops ? 1 : 0;
})();
