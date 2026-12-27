// Bytes in WebAssembly's memory (src/wasm.js, `bnew` and its neighbours in src/text.js, BYTES in src/tidy.js): slices that look into others, what a
// failure has to put back, bytes that move when a loop cleans up, and how they go in and out. One function does whatever a long list of random numbers
// tells it, to bytes in variables, fields, lists and enum values; what comes back, and who shares memory with whom, has to be what JavaScript says.
// The compiler runs as it is, and once more with little room for notes and loops that clean up in every round (see notes_web.js). Before each call,
// memory is full of what was there before. Then a case for each rule that random numbers hardly ever need. Natively all of it runs too, as one program.
//   node tests/bytes_fuzz.js [rounds] [seed]        SPROUT=folder tests the compiler in another folder. 0 rounds: only the cases. ONLY='text|slice': only
//   those with one of these in their name. NATIVE=0 leaves native out, VALGRIND=1 also checks its memory
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process'), home = process.env.SPROUT || path.join(__dirname, '..');
const { often } = require('./notes_web.js'), N = +(process.argv[2] || 60), first = +(process.argv[3] || 1), native = process.env.NATIVE !== '0' && !process.env.ONLY;
let state = 1; const rnd = (n) => { state = Math.imul(state ^ state >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; state ^= state >>> 12; state = Math.imul(state, 0x297a2d39); state ^= state >>> 15; return (state >>> 0) % n; };

const DIRT = `fn dirt(n: int) -> int { let z = array(n, 1.5); var s = 0.0; for x in z { s += x }; int(s) }
`;
const HEAD = `struct Part { data: bytes, at: int }
struct Two { l: bytes, r: Part }
enum Bit { None, Raw(b: bytes), Pair(l: bytes, n: int, r: bytes) }
enum Tree { Leaf, Node(l: Tree, b: bytes, r: Tree) }
fn sum(b: bytes) -> int { var h = len(b); for x in b { h = (h * 31 + x) % 1000003 }; h }
fn few(b: bytes, n: int) -> int <fails> { for i in 0..n { b[i * 7 % len(b)] = i * 5 }; if n % 2 == 1 { fail "odd" }; n }
fn next(b: bytes) -> bytes { let r = new_bytes(len(b)); for i in 0..len(b) { try { r[i] = b[i] * 7 + i } else { } }; r }
fn part(b: bytes, i: int, j: int) -> bytes { slice(b, i, j) or new_bytes(0) }
fn put(p: inout Part, x: int) <fails> { p.data[p.at] = x; p.at += 1 }
fn words(s: str) -> int { var h = 0; for i in 0..len(s) { h = (h * 31 + (code(s[i]) or 0)) % 1000003 }; h * 1000 + len(s) }
fn weigh(t: Tree) -> int { match t { Leaf => 1  Node(l, b, r) => (weigh(l) * 3 + sum(b) + weigh(r) * 7) % 1000003 } }
fn give(b: bytes) -> bytes { b }
fn hold(l: [bytes], b: bytes) { push(l, b) }
fn set(b: bytes, i: int, x: int) -> int <fails> { b[i] = x; if x > 200 { fail "large" }; x }
fn setPart(b: bytes, i: int, x: int) -> int <fails> { let s = slice(b, i, len(b)); s[0] = x; if x > 200 { fail "large" }; x }
fn bits(b: Bit) -> int { match b { None => 1  Raw(x) => sum(x) + 2  Pair(x, n, y) => (sum(x) * 3 + n * 5 + sum(y)) % 1000003 } }
`;
// one rule each: name -> body of `fn f(b: bytes, n: int) -> int`
const CASES = {
  'read by number, one at a time': 'var t = 0; for i in 0..len(b) + 2 { t = (t * 7 + (b[i] or 300)) % 1000003 }; t + (b[0 - 1] or 5) + (b[n] or 7)',
  'read one after another': 'var t = 0; for x in b { if x == 11 { continue }; if x > 240 && n > 5 { break }; t = (t * 7 + x) % 1000003 }; t',
  'a number too large for a byte, and one below 0': 'try { b[0] = 256 + n; b[1] = 0 - 1 - n; b[2] = 1000000007; b[3] += 250; b[4] -= 200; b[5] *= 77 } else { }; sum(b)',
  'written while a loop reads them': 'var t = 0; var i = 0; for x in b { t = (t * 7 + x) % 1000003; try { b[i + 1] = x + n } else { }; i += 1 }; t + sum(b)',
  'a slice looks into the same bytes': 'let s = part(b, 2, 9); let u = part(s, 1, 5); try { s[0] = 1; u[0] = 2; b[4] = 3; s[3] = 4 } else { }; sum(b) + sum(s) * 3 + sum(u) * 7',
  'slices that are out of bounds': 'var t = 0; for i in 0 - 2..len(b) + 2 { for j in 0 - 2..len(b) + 2 { let s = slice(b, i, j) or new_bytes(3); t = (t * 5 + sum(s)) % 1000003 } }; t',
  'a slice of a slice that is out of bounds, though the bytes go on': 'let s = part(b, 3, 7); var t = 0; for j in 0..9 { t = (t * 5 + sum(slice(s, 1, j) or new_bytes(2)) + (s[j] or 400)) % 1000003 }; t',
  'the variable gets other bytes': 'var c = b; var t = 0; for i in 0..6 { t = (t * 3 + (c[i] or 0) + len(c)) % 1000003; if i % 2 == n % 2 { c = part(c, 1, len(c) - 1) } else { c = concat(c, b) } }; t',
  'the value gives the variable other bytes': 'var c = b; let d = new_bytes(20); try { c[1] = if n >= 0 { c = d; 77 } else { 0 }; c[2] = 5 } else { }; sum(b) + sum(c) * 3 + sum(d) * 7',
  'the value gives the variable fewer bytes, or more': 'var c = b; let d = new_bytes(3); var t = 0; try { c[len(b) - 1] = if n >= 0 { c = d; 77 } else { 0 } } else { t = 1 }; c = d; try { c[5] = if n >= 0 { c = b; 78 } else { 0 } } else { t += 2 }; sum(b) + sum(c) * 3 + sum(d) * 7 + t * 11',
  'the index gives the variable other bytes': 'var c = b; let d = bytes_from([9, 8, 7]); var t = 0; try { t = c[if n >= 0 { c = d; 1 } else { 0 }]; c[if n >= 0 { c = b; 2 } else { 0 }] = 200; t += c[2] } else { t += 1000 }; sum(b) + sum(c) * 3 + sum(d) * 7 + t',
  'the value fails after the place was worked out': 'var t = 0; try { b[1] = b[len(b) + n] } else { t = 1 }; try { b[len(b)] = 7 } else { t += 2 }; sum(b) + t',
  'a loop goes on over what the variable had': 'var c = b; var t = 0; for x in c { c = new_bytes(3); t = (t * 3 + x + len(c)) % 1000003 }; t',
  'a failure puts bytes back, and variables': 'var c = b; var t = 0; try { c[0] = 9; c = new_bytes(5); c[1] = 3; t = c[1]; if n >= 0 { fail "no" } } else { t += 1 }; sum(c) + t + (c[1] or 0) * 3 + len(c)',
  'a failure puts back what a slice changed': 'let s = part(b, 4, 12); var t = 0; try { for i in 0..len(s) { s[i] = i }; try { s[1] = 77; b[5] = 78; if n > 0 { fail "no" } } else { }; t = sum(b); if n > 5 { fail "no" } } else { t += 1 }; sum(b) + sum(s) * 3 + t',
  'many changes, then they are remembered whole': 'var t = 0; try { t = few(b, 40) } else { t = 1 }; try { t += few(b, 41) } else { t += 1 }; try { t += few(b, 30); try { t += few(part(b, 3, 9), 31) } else { t += sum(b) }; if n > 0 { fail "no" } } else { }; sum(b) + t',
  'remembered whole through one slice, changed through another': 'var t = 0; let s = part(b, 1, 9); let u = part(b, 2, 14); try { t = few(s, 60); try { for i in 0..5 { u[i] = i * 3; b[i] = 5 }; if n > 0 { fail "no" } } else { }; t += sum(b); if n > 5 { fail "no" } } else { t += 1 }; sum(b) + sum(u) * 3 + t',
  'made in the context, and sliced there': 'var t = 0; var k = b; try { let c = next(b); let s = part(c, 2, 8); s[0] = 200; k = s; t = few(s, 20); if n > 5 { fail "no" }; b[0] = c[3] } else { t += 1 }; sum(k) + sum(b) * 3 + t',
  'new ones are 0, however full memory was': 'var t = 0; for i in 0..70 { t = (t * 3 + sum(new_bytes(i * n))) % 1000003 }; t + sum(new_bytes(0 - 5)) + sum(new_bytes(3000))',
  'put together, at every length': 'var t = 0; for i in 0..len(b) + 1 { let c = concat(part(b, 0, i), part(b, i / 2, len(b))); t = (t * 3 + sum(c)) % 1000003; try { c[i] = 1 } else { } }; t + sum(b) + sum(concat(b, new_bytes(0))) + len(concat(new_bytes(0), new_bytes(0)))',
  'long ones put together': 'var c = b; for i in 0..8 { c = concat(c, part(c, i, len(c) - i)) }; sum(c)',
  'from a list of numbers': 'let xs = array(len(b) + 1, 1000 + n); for i in 0..len(b) { try { xs[i] = b[i] * 1000003 - 77 } else { } }; let e: [int] = []; sum(bytes_from(xs)) + sum(bytes_from([n, 0 - n, n * 300, 255])) + sum(bytes_from(e))',
  'text to bytes, and back': 'var t = 0; for s in ["", "a", "abc", "abcd", "plain text, a bit longer", "caf\u00e9", "\u20ac5", "x\u{1f600}y", "\u{1f600}", "aaaa\u00e9", "aaaaaaa\u20ac", "\u07ff\u0800\uffff"] { let c = bytes_of(s); t = (t * 7 + sum(c) + words(text(c))) % 1000003; if text(c) != s { t += 1 }; let d = bytes_of(s + s + "!"); t += sum(d) + words(text(part(d, 0, len(d) - 1))) }; t',
  'half of a pair': 'var t = 0; let s = "ab\u{1f600}cd\u{1f601}"; for i in 0..len(s) + 1 { for j in i..len(s) + 1 { let p = slice(s, i, j) or "-"; t = (t * 7 + sum(bytes_of(p)) + sum(bytes_of(p + "z")) + words(text(bytes_of(p)))) % 1000003 } }; t',
  'bytes that are no text': 'var t = 0; for c in [bytes_from([200, 65, 66]), bytes_from([65, 0xe2, 0x82]), bytes_from([0xef, 0xbb, 0xbf, 65]), bytes_from([0, 1, 127]), bytes_from([0xf0, 0x9f, 0x98, 0x80]), part(bytes_from([128, 65, 66, 128]), 1, 3), b] { t = (t * 7 + words(text(c)) + words(text(part(c, 1, len(c))))) % 1000003 }; t',
  'a long text that grew, to bytes': 'var s = ""; for i in 0..60 { s = s + str(i * n) + "\u00e9," }; let c = bytes_of(s); sum(c) + words(text(c)) + words(text(part(c, 0, 1000)))',
  'floats in bytes': 'let c = concat(concat(f64_bytes(float(n) + 0.1), f32_bytes(0.1 - float(n))), concat(b, f64_bytes(1.0e300))); var t = 0; for i in 0 - 2..len(c) + 2 { let x = read_f32(c, i) or 0.5; let y = read_f64(c, i) or 0.25; if x > 0.0 - 1000.0 && x < 1000.0 { t = (t * 3 + floor(x * 64.0)) % 1000003 }; if y > 0.0 - 1000.0 && y < 1000.0 { t = (t * 5 + floor(y * 64.0)) % 1000003 }; if y > 1.0e299 { t += 7 } }; t + sum(f32_bytes(1.0e300)) + sum(f64_bytes(0.0 - 0.0)) + sum(f32_bytes(1.0 / 3.0))',
  'floats in a slice, not beyond it': 'let c = concat(b, new_bytes(16)); let s = part(c, 3, 12); var t = 0; for i in 0..9 { let x = read_f32(s, i) or 9.0; let y = read_f64(s, i) or 8.0; if x == 9.0 { t += i }; if y == 8.0 { t += i * 100 } }; t',
  'numbers written, at every place': 'let c = concat(b, new_bytes(9)); var t = 0; for i in 0 - 9..len(c) + 2 { try { write_i32(c, i, i * 77777777 + n) } else { t += 1 }; t = (t * 3 + sum(c)) % 1000003; try { write_f32(c, i + 1, float(i * n) * 0.37) } else { t += 2 }; t = (t * 3 + sum(c)) % 1000003; try { write_f64(c, i, 1.0 / float(i - n)) } else { t += 4 }; t = (t * 3 + sum(c)) % 1000003; t += (read_i32(c, i) or 5) % 1000 }; t',
  'numbers written to a slice, not beyond it': 'let s = part(b, 3, 12); var t = 0; for i in 0 - 1..10 { try { write_f32(s, i, float(n) + 0.5) } else { t += 1 }; try { write_f64(s, i, float(n) + 0.25) } else { t += 10 }; try { write_i32(s, i, n - 70000) } else { t += 100 }; t += sum(b) }; t',
  'what is no number looks the same everywhere': 'let big = 1.0e300 * 1.0e300; let c = new_bytes(40); try { write_f32(c, 0, big - big); write_f64(c, 8, big - big); write_f32(c, 16, 0.0 - (big - big)); write_f64(c, 24, sqrt(0.0 - float(n + 1))); write_f32(c, 32, big); write_f32(c, 36, 0.0 - 1.0e200) } else { }; (sum(c) * 31 + sum(f32_bytes(big - big)) * 7 + sum(f64_bytes(sqrt(0.0 - 2.0)))) % 1000003',
  'whole numbers, their last 32 bits': 'let c = new_bytes(24); try { write_i32(c, 0, 4294967296 + n); write_i32(c, 4, 0 - 1); write_i32(c, 8, 2147483648); write_i32(c, 12, 0 - 2147483649); write_i32(c, 16, 9007199254740991 - n); write_i32(c, 20, 0 - 9007199254740991) } else { }; var t = sum(c); for i in 0..6 { t = (t * 7 + (read_i32(c, i * 4) or 0)) % 1000003 }; t',
  'copied, all ways to lie across each other': 'var t = 0; for k in [0, 1, 3, 8, 15] { for i in 0..6 { for j in 0..6 { let c = next(b); try { copy_bytes(c, i, c, j, k); copy_bytes(c, i + n, b, j, k) } else { t += 1 }; t = (t * 3 + sum(c)) % 1000003 } } }; t',
  'copied, a fixed number': 'var t = 0; let c = next(b); for i in 0 - 1..len(b) - 5 { try { copy_bytes(c, i, c, i + n, 1); copy_bytes(c, i, c, i + 1, 3); copy_bytes(c, i + 1, c, i, 7); copy_bytes(b, i, c, 2, 12); copy_bytes(c, 0, b, i, 16); copy_bytes(c, 3, c, 0, 17); copy_bytes(c, i, b, 0, 0); copy_bytes(c, 0, c, i, 31) } else { t += 1 }; t = (t * 3 + sum(c) + sum(b)) % 1000003 }; t',
  'copied, outside': 'var t = 0; let e = new_bytes(0); for k in [0 - 1, 0, 1, len(b), len(b) + 1, 9007199254740991] { for i in [0 - 1, 0, 1, len(b), 9007199254740991] { try { copy_bytes(b, i, b, 0, k); t += 1 } else { t += 7 }; try { copy_bytes(b, 0, b, i, k); t += 2 } else { t += 5 }; try { copy_bytes(e, i, b, 0, k); t += 3 } else { t += 11 }; t = (t * 3 + sum(b)) % 1000003 } }; t',
  'written and copied, and all of it undone': 'let c = next(b); let s = part(b, 2, 14); var t = 0; for k in [0, 4, 9, len(b)] { try { write_f32(b, 1, 2.5); write_f64(s, 3, 3.5); write_i32(b, n, k); copy_bytes(b, 0, c, 0, k); copy_bytes(s, 1, b, 0, min(k, 11)); copy_bytes(c, 1, s, 0, 5); if k != 9 { fail "no" } } else { t += 1 }; t = (t * 3 + sum(b) + sum(c) * 5) % 1000003 }; t',
  'undone after a lot was copied': 'let a = new_bytes(5000); for i in 0..len(a) { try { a[i] = i * 7 + n } else { } }; let was = sum(a); var t = 0; for k in [3, 100, 200, 4000, 5000] { try { copy_bytes(a, 5000 - k, a, 0, k); copy_bytes(a, 1, b, 0, 6); t += sum(a); fail "no" } else { t += 1 }; if sum(a) != was { t += 5000000 } }; t',
  'in a loop that only writes numbers': 'let c = new_bytes(400); var t = 0; try { for i in 0..100 { write_i32(c, 4 * i, i * i * 1000 + n) }; for i in 0..100 { t += read_i32(c, 4 * i) }; for i in 0..50 { write_f64(c, 8 * i, float(i) * 0.5 + float(n)) }; var x = 0.0; for i in 0..50 { x += read_f64(c, 8 * i) }; for i in 0..100 { write_f32(c, 4 * i, float(i) * 0.1) }; for i in 0..100 { x += read_f32(c, 4 * i) }; t += floor(x * 1000.0); for i in 0..99 { copy_bytes(c, 4 * i, c, 4 * i + 4, 4) } } else { t = 0 - 1 }; (t + sum(c)) % 1000003',
  'the bytes change hands while the number is worked out': 'var c = next(b); let was = c; let other = new_bytes(20); try { write_i32(c, 0, { c = other; n + 5 }); write_f32(c, { c = was; 4 }, 1.5); copy_bytes(c, 0, { c = other; was }, { c = b; 8 }, 6); write_i32(c, 1, 70000) } else { return 0 - 1 }; (sum(was) + sum(other) * 3 + sum(b) * 5) % 1000003',
  'in a struct': 'var p = Part { data: b, at: 2 }; let q = p; try { p.data[p.at] = 99; p.at = 3; put(&p, 98); put(&p, 97); p.data = next(p.data); p.data[0] = q.data[2] + p.at } else { }; sum(p.data) + sum(q.data) * 3 + p.at * 7 + q.at + len(p.data) + (p.data[1] or 0)',
  'in a struct in a struct, both changed': 'var w = Two { l: b, r: Part { data: next(b), at: 1 } }; let v = w; try { w.r.data[w.r.at] = 200; w.l[w.r.at] = 201; w.r = Part { data: w.l, at: 5 }; w.l = v.r.data; w.r.data[w.r.at] = 202; w.l[0] = len(w.r.data) } else { }; sum(w.l) + sum(w.r.data) * 3 + sum(v.l) * 5 + sum(v.r.data) * 7',
  'in a list': 'var t = 0; let l = [b, next(b), part(b, 1, 6)]; push(l, new_bytes(4)); try { l[1][2] = 5; l[2][0] = 6; l[3] = l[0]; l[3][3] = 7; let x = pop(l); x[4] = 8 } else { t = 1 }; for x in l { t = (t * 7 + sum(x) + len(x)) % 1000003 }; t + sum(b)',
  'in structs in a list': 'var t = 0; let l = array(3, Part { data: b, at: 1 }); try { l[1].data = next(b); l[1].data[2] = 9; for &p in l { p.data[p.at] = p.data[p.at] + 1; p.at += 1; if p.at == 2 { p.data = part(p.data, 0, 5) } }; l[0].data[0] = 3; if n > 5 { fail "no" } } else { t = 1 }; for p in l { t = (t * 7 + sum(p.data) + p.at) % 1000003 }; t + sum(b)',
  'in an enum value': 'var t = 0; var e = Bit.Raw(b); for i in 0..5 { match e { None => { e = Bit.Raw(next(b)) } Raw(x) => { t += (x[i] or 0) + len(x); e = Bit.Pair(part(x, 0, 4), i, x) } Pair(x, k, y) => { try { x[k] = 250; y[k + 1] = 251 } else { }; t += sum(x) + (y[0] or 0); e = if k > n { Bit.None } else { Bit.Raw(y) } } }; t = (t * 3 + bits(e)) % 1000003 }; t + sum(b)',
  'in an enum that holds itself': 'var t = Tree.Leaf; for i in 0..6 { t = Tree.Node(t, if i % 2 == 0 { part(b, i, 9) } else { next(b) }, Tree.Node(Tree.Leaf, b, Tree.Leaf)) }; let w = weigh(t); match t { Leaf => { } Node(l, x, r) => { try { x[0] = 1 } else { } } }; w + weigh(t) * 3 + sum(b)',
  'handed on, and given back': 'let c = part(next(b), 1, 7); let d = part(c, 0, 3); try { d[0] = 11; c[1] = 12 } else { }; sum(c) + sum(d) * 3 + len(part(part(c, 1, 5), 1, 3)) + (part(c, 2, 4)[1] or 0)',
  'thrown away in every round': 'var t = 0; for i in 0..300 { let c = next(b); let s = part(c, i % 5, len(c)); t = (t * 3 + sum(s) + words(text(part(bytes_of("round " + str(i)), 0, 7)))) % 1000003 }; t',
  'other bytes in every round of a long loop': 'var c = b; var s = part(b, 1, 5); let old = part(b, 2, 6); for i in 0..200 { c = next(c); if i % 3 == 0 { s = part(c, i % 4, 9) }; try { s[0] = i; old[1] = i } else { } }; sum(c) + sum(s) * 3 + sum(old) * 5 + sum(b) * 7',
  'slices of what is gone otherwise': 'var s = part(b, 0, 0); var l: [bytes] = []; for i in 0..150 { let c = next(b); try { c[3] = i } else { }; s = part(c, 2, 8); if i % 10 == 0 { l = [s, part(s, 1, 4), c, b] }; try { l[1][0] = i; l[3][1] = i } else { } }; var t = sum(s); for x in l { t = (t * 7 + sum(x)) % 1000003 }; t + sum(b)',
  'a list of bytes that goes on while memory is cleaned up': 'var l = [b]; var t = 0; for i in 0..120 { l = [next(l[0] or b), b, part(l[0] or b, 1, 3)]; t = (t * 3 + sum(l[2] or b)) % 1000003 }; for x in l { t = (t * 7 + sum(x)) % 1000003 }; t',
  'structs and enum values that move': 'var p = Part { data: b, at: 0 }; var e = Bit.None; var k = Tree.Leaf; for i in 0..100 { p = Part { data: next(p.data), at: i }; e = if i % 3 == 0 { Bit.Pair(p.data, i, part(p.data, 1, 4)) } else { e }; if i % 9 == 0 { k = Tree.Node(k, part(p.data, 0, 3), Tree.Leaf) }; try { p.data[i % 7] = 255 } else { } }; sum(p.data) + bits(e) * 3 + weigh(k) * 7',
  'a loop inside a loop, over what the outer one made': 'var t = 0; for i in 0..40 { let c = next(b); for j in 0..len(c) { t = (t * 3 + c[j] * i) % 1000003 or 0 }; for x in part(c, 2, 9) { t = (t * 5 + x) % 1000003 }; var k = 0; while k + 3 < len(c) { t += (c[k] or 0) * (c[k + 3] or 0); k += 2 } }; t',
  'a long loop': 'let c = new_bytes(5000); for i in 0..20000 { try { c[i % 5000] = c[(i + n) % 5000] + b[i % len(b)] + i } else { } }; sum(c)',
  'counted, and looked up': 'let count = array(256, 0); for k in 0..30 { for x in b { try { count[x] += 1 } else { } } }; var t = 0; for x in count { t = (t * 3 + x) % 1000003 }; t',
  'a name for each half': 'var l = part(b, 0, len(b) / 2); var r = part(b, len(b) / 2, len(b)); for i in 0..7 { let x = l; l = r; r = x; try { l[i] = i * 9; r[i] = l[i + 1] } else { } }; sum(l) * 3 + sum(r) + sum(b)',
  'its own, read again after a failure': 'let c = new_bytes(6); var t = 0; try { c[0] = 9; c[n] = 3 } else { t = 1 }; sum(c) + t',
  'its own, not read again': 'var t = 0; let c = new_bytes(6); try { c[0] = 9; c[n] = 3; t = sum(c) } else { t = 1 }; t',
  'its own, read in the else': 'let c = new_bytes(6); var t = 0; try { c[0] = 9; c[n] = 3 } else { t = sum(c) }; t',
  'its own, in every round': 'let c = new_bytes(6); var t = 0; for i in 0..4 { t = (t * 7 + sum(c)) % 1000003; try { c[i] = 9; c[n + i] = 3 } else { } }; t',
  'a slice of its own': 'let c = new_bytes(9); var s = c; try { s = slice(c, 2, 6) } else { }; try { s[0] = 9; s[n] = 3 } else { }; sum(c)',
  'its own, and a slice of it is read again': 'let c = new_bytes(12); var s = c; try { s = slice(c, 0, 6) } else { }; try { c[0] = 9; c[n * 2] = 3 } else { }; sum(s)',
  'its own, but also in a list': 'let c = new_bytes(6); let l = [c]; try { c[0] = 9; c[n] = 3 } else { }; sum(l[0] or b)',
  'its own, but also in a struct': 'let c = new_bytes(6); let p = Part { data: c, at: 1 }; try { c[0] = 9; c[n] = 3 } else { }; sum(p.data)',
  'its own, but also in a field': 'let c = new_bytes(6); var p = Part { data: b, at: 1 }; p.data = c; try { c[0] = 9; c[n] = 3 } else { }; sum(p.data)',
  'its own, but also in an enum value': 'let c = new_bytes(6); let e = Bit.Raw(c); try { c[0] = 9; c[n] = 3 } else { }; bits(e)',
  'its own, but a function put it in a list': 'let c = new_bytes(6); let l: [bytes] = []; hold(l, c); try { c[0] = 9; c[n] = 3 } else { }; sum(l[0] or b)',
  'its own, but a function gave it back': 'let c = new_bytes(6); let d = give(c); try { c[0] = 9; c[n] = 3 } else { }; sum(d)',
  'out of a struct': 'let p = Part { data: new_bytes(6), at: 1 }; let d = p.data; try { d[0] = 9; d[n] = 3 } else { }; sum(p.data)',
  'out of a list': 'let l = [new_bytes(6), b]; let d = l[0] or b; try { d[0] = 9; d[n] = 3 } else { }; sum(l[0] or b)',
  'out of a list, one after the other': 'let l = [new_bytes(6), new_bytes(7)]; for x in l { try { x[0] = 9; x[n] = 3 } else { } }; sum(l[0] or b) + sum(l[1] or b) * 3',
  'out of an enum value': 'let e = Bit.Pair(new_bytes(6), 2, b); match e { Pair(x, k, y) => { try { x[0] = 9; y[1] = 8; x[n] = k } else { } } _ => { } }; bits(e) + sum(b)',
  'made of a text, of numbers, of two': 'let c = bytes_of("abcdef"); let d = bytes_from([1, 2, 3, 4, 5, 6]); let e = concat(d, d); let g = f64_bytes(1.5); try { c[0] = 9; d[1] = 8; e[2] = 7; g[3] = 6; c[n] = 1 } else { }; sum(c) + sum(d) * 3 + sum(e) * 5 + sum(g) * 7',
  'a function changes its own, and fails': 'let c = new_bytes(6); try { set(c, 0, 7); set(c, 1, 9 + n * 30) } else { }; sum(c)',
  'a function changes a slice of its own, and fails': 'let c = new_bytes(6); try { setPart(c, 1, 7); setPart(c, 2, 9 + n * 30) } else { }; sum(c)',
  'a function changes what it was handed, and fails': 'try { set(b, 0, 7); set(b, 1, 9 + n * 30) } else { }; try { setPart(b, 3, 7); setPart(b, 2, 9 + n * 30) } else { }; sum(b)',
  'its own and what it was handed, in turns': 'var c = new_bytes(20); var t = 0; for i in 0..4 { let d = if i % 2 == 0 { c } else { b }; try { d[i] = 9 + i; d[n * 3] = 3 } else { t += 1 } }; sum(c) + sum(b) * 3 + t',
  'a contract about them': 'fn g(b: bytes, i: int) -> int <fails> requires i >= 0 && i < len(b) ensures result == b[i] { b[i] }; 0',
};
delete CASES['a contract about them'];
// functions that change a variable outside stay on JavaScript on the web: only natively
const OUTSIDE = {
  'its own, but also in a variable outside': 'let c = new_bytes(6); shown = c; try { c[0] = 9; c[n] = 3 } else { }; sum(shown)',
};

// ---- the program that does what numbers say ----
const PROGRAM = `${HEAD}struct World { a: bytes, b: bytes, c: bytes, list: [bytes], part: Part, bit: Bit, tree: Tree, parts: [Part], seen: [int], count: int, label: str }
fn all(w: World) -> int {
  var h = (w.count * 31 + sum(w.a) * 3 + sum(w.b) * 5 + sum(w.c) * 7 + sum(w.part.data) * 11 + w.part.at + bits(w.bit) + weigh(w.tree) * 13 + words(w.label)) % 1000003
  for x in w.list { h = (h * 3 + sum(x)) % 1000003 }
  for p in w.parts { h = (h * 5 + sum(p.data) + p.at) % 1000003 }
  h
}
struct Out { a: bytes, b: bytes, c: bytes, list: [bytes], part: Part, bit: Bit, parts: [Part], seen: [int], count: int, label: str }      # (a tree can't leave WebAssembly)
fn small(b: bytes) -> bytes { if len(b) > 300 { slice(b, 5, 105) or b } else { b } }
fn step(w: inout World, op: int, r: int) <fails> {
  let a = w.a; let n = len(a)
  if op == 0 { w.count += r } else if op == 1 { a[r % n] = r } else if op == 2 { a[r % n] += 3; a[(r + 1) % n] -= 1 } else if op == 3 { w.b = slice(a, r % (n + 1), n) } else if op == 4 { w.c = concat(small(a), small(w.b)) } else if op == 5 { w.a = w.b }
  else if op == 6 { for i in 0..n { a[i] = a[i] * 3 + r } } else if op == 7 { let i = r % (n + 1); push(w.list, slice(a, i, i + (n - i) / 2)); if len(w.list) > 12 { let x = pop(w.list); w.list[r % len(w.list)] = x; pop(w.list) } } else if op == 8 { w.list[r % len(w.list)] = a }
  else if op == 9 { let x = w.list[r % len(w.list)]; x[r % len(x)] = r } else if op == 10 { w.part.data = w.list[r % len(w.list)]; w.part.at = r % len(w.part.data) } else if op == 11 { w.part.data[w.part.at] = r; put(&w.part, r * 3) }
  else if op == 12 { w.bit = if r % 3 == 0 { Bit.Raw(w.b) } else if r % 3 == 1 { Bit.Pair(a, r, slice(w.c, r % (len(w.c) + 1), len(w.c))) } else { Bit.None } }
  else if op == 13 { match w.bit { None => { w.count += 1 } Raw(b) => { b[r % len(b)] = r; w.a = b } Pair(x, k, y) => { x[k % len(x)] = r; y[r % len(y)] += k; w.bit = Bit.Pair(y, r, x) } } }
  else if op == 14 { w.label = text(slice(a, 0, min(n, r % 40))) } else if op == 15 { w.b = bytes_of(w.label + (if r % 4 == 0 { "\u00e9\u20ac" } else if r % 4 == 1 { "\u{1f600}" } else { "plain" })) } else if op == 16 { w.a = bytes_from([r, r + 1, r * r, 0 - r]) }
  else if op == 17 { let xs = array(r % 40, r); for i in 0..len(xs) { xs[i] = xs[i] * i - 500 }; w.c = bytes_from(xs) }
  else if op == 18 { let x = read_f32(a, r % n) or 0.5; if x > 0.0 - 1000.0 && x < 1000.0 { w.count += floor(x * 8.0) }; let y = read_f64(w.c, r % 9); if y > 0.0 - 1000.0 && y < 1000.0 { w.count += floor(y * 8.0) } }
  else if op == 19 { w.c = if r % 2 == 0 { f32_bytes(float(r) / 7.0) } else { f64_bytes(float(r) / 7.0) } } else if op == 20 { w.count += few(a, r % 50) } else if op == 21 { w.a = new_bytes(r % 90) } else if op == 22 { let x = w.a; w.a = w.c; w.c = x }
  else if op == 23 { push(w.parts, Part { data: a, at: r % 10 }); if len(w.parts) > 9 { let p = pop(w.parts); w.parts[r % len(w.parts)] = p; w.part = pop(w.parts) } } else if op == 24 { w.parts[r % len(w.parts)].data = w.b; w.parts[r % len(w.parts)].at = r }
  else if op == 25 { for &p in w.parts { p.data = slice(p.data, 0, len(p.data) - len(p.data) / 3); p.at += 1; if len(p.data) > 0 { p.data[0] = p.at } } } else if op == 26 { var i = 0; for x in a { w.count = (w.count * 3 + x) % 1000003; if x % 7 == 3 { a[(i + 1) % n] = r }; i += 1 } }
  else if op == 27 { var b = small(a); for k in 0..r % 30 { b = next(b); if k % 4 == 1 { b = concat(part(b, len(b) / 2, len(b)), part(b, 0, len(b) / 2)) } }; w.c = b } else if op == 28 { var v = a; while len(v) > 3 { v = slice(v, 1, len(v) - 1); v[0] = len(v) }; w.b = v }
  else if op == 29 { fail "no" } else if op == 30 { w.tree = match w.tree { Leaf => Tree.Node(Tree.Leaf, a, Tree.Node(Tree.Leaf, w.b, Tree.Leaf))  Node(l, b, rest) => if r % 5 == 0 { Tree.Leaf } else if r % 2 == 0 { Tree.Node(rest, w.c, l) } else { l } } }
  else if op == 31 { match w.tree { Leaf => { w.count += 1 } Node(l, b, rest) => { for i in 0..len(b) { b[i] = b[i] + 1 } } } } else if op == 32 { var t = 0; for i in 0..n { t = (t * 7 + a[i]) % 1000003; if t % 97 == 5 { a[n - 1 - i] = t; fail "later" } }; w.count += t }
  else if op == 37 { write_i32(a, r % n, r * 4000001) } else if op == 38 { write_f32(a, r % n, float(r) / 7.0 - 50.0); w.count += read_i32(a, r % 7) % 100 } else if op == 39 { write_f64(w.b, r % (len(w.b) + 1), float(r) / 9.0) } else if op == 40 { copy_bytes(a, r % n, w.b, r % 5, r * 3 % (n + 1)) }
  else if op == 41 { copy_bytes(a, r % 4, a, r % 3, max(n - 5, 0)); copy_bytes(w.c, r % 4, a, r % 9, 8) } else if op == 42 { for k in 0..n / 4 { write_i32(a, k * 4, k * r); if k == 30 && r % 3 == 0 { fail "later" } } }
  else if op == 33 { let i = r % n; let j = r * 7 % n; let t = a[i]; a[i] = a[j]; a[j] = t } else if op == 34 { w.b = part(w.b, r % 5, len(w.b)); w.b[0] = r } else if op == 35 { var k = 0; while k < n { a[k] = r; k += 3 } } else if op == 36 { w.list = [a, w.b, slice(w.b, 0, len(w.b) / 2)] }
}
# ops from here to there: pairs of what and with what. 100 and up open a context that has the next few to itself; what's behind them says whether it fails
fn go(w: inout World, ops: [int], from: int, to: int) -> int <fails> {
  var i = from
  while i + 1 < to {
    let op = ops[i]; let r = ops[i + 1]; i += 2
    if op < 100 { step(&w, op, r) } else {
      let end = min(to, i + 2 * r)
      if op == 100 { let x = go(&w, ops, i, end) or 0 - 1; w.count += x % 5 } else if op == 101 { try { go(&w, ops, i, end); if r % 2 == 0 { fail "no" } } else { w.count -= 1 } } else if op == 102 { if go(&w, ops, i, end) > 0 { w.count += 3 } else { w.label = "f" } }
      else { var j = i; while j + 1 < end { try { step(&w, ops[j], ops[j + 1]); if j % 6 == 0 { fail "no" } } else { }; j += 2 } }
      push(w.seen, all(w)); i = end
    }
  }
  if ops[to - 1] % 3 == 0 { fail "no" }
  i
}
fn run(ops: [int], reach: int, a: bytes, b: bytes, c: bytes, list: [bytes], part0: Part, bit: Bit) -> Out {
  var w = World { a: a, b: b, c: c, list: list, part: part0, bit: bit, tree: Tree.Node(Tree.Leaf, part(a, 2, 7), Tree.Leaf), parts: [part0], seen: [], count: 0, label: "start" }
  var at = 0
  while at < len(ops) { let end = min(len(ops), at + 2 * (2 + (at * 7 % reach or 0))); let x = go(&w, ops, at, end) or 0 - 1; at = end; push(w.seen, x); push(w.seen, all(w)) }
  Out { a: w.a, b: w.b, c: w.c, list: w.list, part: w.part, bit: w.bit, parts: w.parts, seen: w.seen, count: w.count, label: w.label }
}
`;
// Natively: the same with everything read from a file: a line for each round
const MAIN = (names) => `
fn made(n: int, by: int) -> bytes { let b = new_bytes(n); for i in 0..n { try { b[i] = i * by } else { } }; b }
let input = text(read_file("ops") or new_bytes(0))
for line in split(input, "\\n") {
  if len(line) == 0 { continue }
  let xs: [int] = []
  for x in split(line, " ") { push(xs, to_int(x) or 0) }
  let size = xs[0] or 0; let reach = xs[1] or 1; let ops: [int] = []
  for i in 2..len(xs) { push(ops, xs[i] or 0) }
  let a = made(size, 37); let b = part(a, 1, size / 2); let c = made(size / 2 + 1, 91)
  let w = run(ops, reach, a, b, c, [a, part(c, 2, 5), b], Part { data: part(c, 1, len(c)), at: 0 }, Bit.Pair(b, 3, c))
  print(all(World { a: w.a, b: w.b, c: w.c, list: w.list, part: w.part, bit: w.bit, tree: Tree.Leaf, parts: w.parts, seen: [], count: w.count, label: w.label }), w.count, len(w.seen)); var h = 0; for x in w.seen { h = (h * 31 + x) % 1000003 }; print(h)
}
let base = to_int(slice(input, 0, 0) or "") or 0
${names.map((n, i) => `for size in [20, 33] { for n in [0, 1, 9] { let b = made(size + base, 37); let r = f${i}(b, n + base); print(${JSON.stringify(n)}, size, n, r, sum(b)) } }`).join('\n')}
`;

// Who shares memory with whom: the first bytes on some memory get a number, and all others on it say how far they are from those
const seen = (v) => {
  const at = new Map(), objs = new Map(); let k = 0;
  const go = (x) => {
    if (x instanceof Uint8Array) { let f = at.get(x.buffer); if (!f) at.set(x.buffer, f = { k: k++, o: x.byteOffset }); return `<${f.k}+${x.byteOffset - f.o}:${[...x].join(' ')}>`; }
    if (x === null || typeof x !== 'object') return typeof x === 'bigint' ? `${x}n` : Object.is(x, -0) ? '-0' : JSON.stringify(x);
    if (Array.isArray(x)) { if (objs.has(x)) return `same${objs.get(x)}`; objs.set(x, objs.size); return `[${x.map(go).join(', ')}]`; }
    return `{${Object.keys(x).filter((n) => n[0] !== '$' || n === '$v').map((n) => `${n}: ${go(x[n])}`).join(', ')}}`;
  };
  return go(v);
};
const win = (b, i, j) => { const p = b.subarray(i, j); p.$of = b.$of || b; return p; }, bytes = (n, by) => Uint8Array.from({ length: n }, (_, i) => i * by);

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bytes-')); let bad = 0, calls = 0, cases = 0, printed = 0;
  const sharp = path.join(dir, 'sharp'); for (const d of ['src', 'std']) fs.cpSync(path.join(home, d), path.join(sharp, d), { recursive: true });
  for (const [file, all] of Object.entries(often)) { const p = path.join(sharp, 'src', file); let t = fs.readFileSync(p, 'utf8'); for (const [a, b] of all) { if (t.split(a).length !== 2) { console.log(`src/${file} no longer says: ${a}`); process.exit(1); } t = t.replace(a, () => b); } fs.writeFileSync(p, t); }
  const S = require(path.join(home, 'src/load.js')), T = require(path.join(sharp, 'src/load.js')), wrong = (what) => { if (bad++ < 8) console.log('WRONG ' + what); };
  const ways = [['as it is', S], ['with little room', T]], want = new Map();
  const tryit = (f, ...a) => { try { return f(...a); } catch (e) { return 'stopped: ' + e.message; } };
  for (const [name, body] of Object.entries(CASES)) {
    if (process.env.ONLY && !process.env.ONLY.split('|').some((x) => name.includes(x))) continue; cases++;
    const src = `${DIRT}${HEAD}fn f(b: bytes, n: int) -> int { ${body} }`, c = S.compile(src, { wasm: 'always' }); if (c.errors.length) { wrong(`${name}: not a program: ${c.errors[0].message} (line ${c.errors[0].line})`); continue; }
    if (!c.wasm || !c.wasm.fns.includes('f')) { wrong(`${name}: f isn't in WebAssembly: ${c.wasm && (c.wasm.error || JSON.stringify(c.wasm.skipped))}`); continue; }
    const js = await S.load(src, { wasm: false });
    for (const [how, C] of ways) { const wa = await C.load(src, { wasm: 'always' });
      for (const len of [20, 33]) for (const n of [0, 1, 9]) for (const cut of [false, true]) {      // (cut: a slice of longer ones)
        const mk = () => { const all = cut ? bytes(len + 9, 37) : bytes(len, 37); return [all, cut ? win(all, 4, 4 + len) : all]; }, [x, a] = mk(), [y, b] = mk();
        const r = tryit(js.fns.f, a, n); wa.fns.dirt(4000); const q = tryit(wa.fns.f, b, n); calls++;
        if (!cut) want.set(`${name} ${len} ${n}`, `${r}`);
        if (seen([r, x, a]) !== seen([q, y, b])) wrong(`${name}, ${how}, ${len} bytes${cut ? ', a slice' : ''}, ${n}: JavaScript says\n  ${seen([r, x, a])}\nWebAssembly\n  ${seen([q, y, b])}`);
      }
      if (wa.wasmStats.bails || wa.wasmStats.calls !== 24) wrong(`${name}, ${how}: ${JSON.stringify(wa.wasmStats)}, that tests something else`);
    }
  }
  // ---- in and out ----
  if (!process.env.ONLY) {
    const src = `${DIRT}${HEAD}fn set(a: bytes, b: bytes, i: int, x: int) -> int <fails> { a[i] = x; b[i] = x + 1; a[0] }
fn try_set(a: bytes, b: bytes, i: int, x: int) -> int { set(a, b, i, x) or 0 - 1 }
fn read(a: bytes, b: bytes) -> int { sum(a) * 3 + sum(b) }
fn back(a: bytes, b: bytes, which: int) -> bytes { if which == 0 { a } else if which == 1 { b } else if which == 2 { part(a, 1, 4) } else if which == 3 { part(part(b, 1, 6), 1, 3) } else if which == 4 { next(a) } else if which == 5 { part(next(a), 2, 5) } else { new_bytes(which - 6) } }
fn two(a: bytes, which: int) -> Two { let c = next(a); if which == 0 { Two { l: c, r: Part { data: part(c, 1, 4), at: 1 } } } else if which == 1 { Two { l: part(c, 3, 6), r: Part { data: part(c, 1, 4), at: 1 } } } else { Two { l: a, r: Part { data: part(a, 1, 4), at: 1 } } } }
fn many(a: bytes, n: int) -> [bytes] { let c = next(a); let l: [bytes] = []; for i in 0..n { push(l, part(if i % 3 == 0 { a } else { c }, i, i + 5)); if i % 4 == 1 { push(l, next(a)) } }; l }
fn turn(p: inout Part, l: [bytes], x: int) { let d = p.data; p.data = l[x] or d; try { if x > 1 { l[0] = d } } else { }; p.at += len(l) }
fn mix(l: [bytes], t: Two, e: Bit, x: int) -> Bit { for b in l { try { b[x] = b[x] + 1 } else { } }; try { t.l[x] = 200; t.r.data[0] = 201 } else { }; match e { None => Bit.Raw(t.l)  Raw(b) => Bit.Pair(b, x, t.r.data)  Pair(a, n, b) => Bit.Raw(part(a, 1, 3)) } }
fn joined(l: [bytes]) -> str { var s = ""; for b in l { s = s + text(b) + "|" }; s }
fn quarter(l: [Part]) -> [Part] { let r: [Part] = []; for p in l { push(r, Part { data: part(p.data, 0, len(p.data) / 2), at: p.at * 2 }) }; r }
`;
    const c = S.compile(src, { wasm: 'always' }); if (c.errors.length || c.wasm.error || c.wasm.skipped.length) wrong(`in and out: ${JSON.stringify(c.errors.map((e) => e.message))} ${JSON.stringify(c.wasm && [c.wasm.error, c.wasm.skipped])}`);
    const P = (data, at) => ({ $s: 'Part', data, at }), TWO = (l, r) => ({ $s: 'Two', l, r });
    const tries = [], all = () => { const r = bytes(40, 37); return { r, s: win(r, 3, 20), t: win(r, 10, 30), o: bytes(12, 5), e: new Uint8Array(0), v: new Uint8Array(bytes(30, 3).buffer, 5, 9), q: (b) => new Uint8Array(b.buffer, b.byteOffset + 2, 7) }; };
    for (const f of ['try_set']) for (const i of [0, 3, 16, 100, -1]) { tries.push([f, (g) => [g.r, g.r, i, 7]], [f, (g) => [g.r, g.s, i, 300]], [f, (g) => [g.s, g.t, i, 9]], [f, (g) => [g.o, g.v, i, 9]], [f, (g) => [g.r, g.q(g.r), i, 11]], [f, (g) => [g.q(g.r), g.q(g.r), i, 12]], [f, (g) => [g.t, win(g.t, 1, 9), i, 5]], [f, (g) => [g.e, g.e, i, 5]]); }
    tries.push(['read', (g) => [g.r, g.r]], ['read', (g) => [g.r, g.q(g.r)]], ['read', (g) => [g.s, g.t]], ['read', (g) => [g.e, g.v]], ['read', (g) => [g.r, 'text']], ['read', (g) => [[1, 2], g.r]], ['read', (g) => [Buffer.from('some text'), Buffer.from('more')]], ['try_set', (g) => [Buffer.from('some text'), Buffer.from('more, longer'), 3, 77]]);
    for (let w = 0; w < 10; w++) tries.push(['back', (g) => [g.r, g.s, w]], ['back', (g) => [g.s, g.t, w]], ['back', (g) => [g.r, g.r, w]]);
    for (let w = 0; w < 3; w++) tries.push(['two', (g) => [g.r, w]], ['two', (g) => [g.s, w]]);
    for (const n of [0, 1, 9]) tries.push(['many', (g) => [g.r, n]], ['many', (g) => [g.t, n]]);
    for (const x of [0, 1, 2, 5]) tries.push(['turn', (g) => [P(g.r, 1), [g.s, g.r, g.o], x]], ['turn', (g) => [P(g.s, 1), [g.s, g.t, g.s], x]], ['mix', (g) => [[g.r, g.s, g.o], TWO(g.s, P(g.t, 1)), { $s: 'Bit', $v: 'Raw', b: g.o }, x]], ['mix', (g) => [[g.o], TWO(g.r, P(g.r, 1)), { $s: 'Bit', $v: 'None' }, x]], ['mix', (g) => [[], TWO(g.r, P(g.t, 1)), { $s: 'Bit', $v: 'Pair', l: g.r, n: 2, r: g.s }, x]]);
    tries.push(['joined', (g) => [[Buffer.from('plain'), Buffer.from('caf\u00e9 \u{1f600}'), new Uint8Array([200, 65]), g.e]]], ['quarter', (g) => [[P(g.r, 1), P(g.s, 2), P(g.o, 3)]]]);
    const js = await S.load(src, { wasm: false });
    for (const [how, C] of ways) { const wa = await C.load(src, { wasm: 'always' });
      tries.forEach(([f, args], k) => {
        const one = (m) => { const g = all(), a = args(g); if (m !== js) m.fns.dirt(4000); const r = tryit(m.fns[f], ...a), was = seen([r, a, g.r, g.o, g.v]); const w = []; const mark = (x, d = 0) => { if (x instanceof Uint8Array) { if (x.length) x[x.length - 1] = 111; } else if (x && typeof x === 'object' && d < 5) Object.values(x).forEach((y) => mark(y, d + 1)); }; mark(r); w.push(was, seen([r, a, g.r, g.o, g.v])); return w.join('\n  then '); };
        calls++; const x = one(js), y = one(wa); if (x !== y) wrong(`in and out, ${how}, ${f}, try ${k}: JavaScript says\n  ${x}\nWebAssembly\n  ${y}`);
      });
      if (wa.wasmStats.calls !== 2 * tries.length - 10 || wa.wasmStats.bails) wrong(`in and out, ${how}: ${tries.length} tries, but ${JSON.stringify(wa.wasmStats)}`);      // (ten change bytes that lie across each other, though neither is a slice of the other: JavaScript does those)
    }
    // data that stays in WebAssembly between calls: what comes out of it is the same (what goes in is a copy there, so nothing is said about writing)
    const kept = (await S.open(src)).fns, out = (v) => seen([v && v.read ? v.read() : v]).replace(/<\d+\+-?\d+:/g, '<');      // (`read` copies each of them: which ones share their bytes can't be seen)
    tries.forEach(([f, args], k) => {
      if (!['read', 'back', 'two', 'many', 'joined', 'quarter'].includes(f) || (f === 'read' && !args(all()).every((x) => x instanceof Uint8Array))) return;
      calls++; const x = out(tryit(js.fns[f], ...args(all()))), y = out(tryit(kept[f], ...args(all()))); if (x !== y) wrong(`kept data, ${f}, try ${k}: JavaScript says\n  ${x}\nWebAssembly\n  ${y}`);
    });
  }
  // ---- JavaScript puts back what WebAssembly wrote ----
  if (!process.env.ONLY) {
    const src = `${HEAD}fn up(b: bytes, n: int) -> int { for i in 0..len(b) { try { b[i] = b[i] + n + i } else { } }; n }
let b = bytes_from([1, 2, 3, 4, 5, 6]); let s = part(b, 1, 4)
try { up(b, 5); up(s, 7); fail "no" } else { }
print(sum(b), sum(s))
try { up(b, 5); try { up(s, 9); print(sum(b)); fail "no" } else { }; print(sum(b), sum(s)); up(s, 11); if sum(b) > 0 { fail "no" } } else { print("undone") }
print(sum(b), sum(s), up(b, 1), sum(b), sum(s))`, said = async (C, wasm) => { const l = []; await C.run(src, { wasm, out: (x) => l.push(x) }); return l.join(' | '); }, js = await said(S, false);
    for (const [how, C] of ways) { calls++; const w = C.compile(src, { wasm: 'always' }).wasm, y = await said(C, 'always'); if (!w.fns.includes('up') || y !== js) wrong(`put back by JavaScript, ${how}: ${y}, not ${js}`); }
  }
  // ---- what numbers say ----
  const lines = [], say = new Map();
  if (!process.env.ONLY) {
    const src = DIRT + PROGRAM, c = S.compile(src, { wasm: 'always' }); if (c.errors.length || !c.wasm.fns.includes('run')) { console.log('the program: ' + (c.errors[0] || {}).message + ' ' + (c.errors[0] || {}).line + JSON.stringify(c.wasm && (c.wasm.error || c.wasm.skipped))); process.exit(1); }
    const js = await S.load(src, { wasm: false }), was = []; for (const [how, C] of ways) was.push([how, await C.load(src, { wasm: 'always' })]);
    for (let k = first; k < first + N; k++) {
      state = k * 7919; for (let i = 0; i < 9; i++) rnd(2);
      const size = [6, 12, 40, 150][rnd(4)], ops = [], reach = 3 + k % 20; for (let n = 20 + rnd(160); n; n--) if (rnd(6) === 0) ops.push(100 + rnd(4), 1 + rnd(9)); else ops.push(rnd(43), rnd(1000));
      lines.push([size, reach, ...ops].join(' '));
      const args = () => { const a = bytes(size, 37), b = win(a, 1, size >> 1), c = bytes((size >> 1) + 1, 91); return [[...ops], reach, a, b, c, [a, j(c, 2, 5), b], { $s: 'Part', data: win(c, 1, c.length), at: 0 }, { $s: 'Bit', $v: 'Pair', l: b, n: 3, r: c }]; };
      const j = (x, i, e) => (e > x.length ? new Uint8Array(0) : win(x, i, e));
      const run = (m) => { const a = args(); if (m !== js) m.fns.dirt(4000); const r = tryit(m.fns.run, ...a); return seen([r, a]); }, x = run(js); calls++; if (process.env.SHOW) console.log(k, x.slice(0, 200), x.length);
      for (const [how, wa] of was) { const y = run(wa); if (x !== y) { let i = 0; while (x[i] === y[i]) i++; wrong(`round ${k}, ${how}: from letter ${i} on JavaScript says\n  ${x.slice(Math.max(0, i - 60), i + 100)}\nWebAssembly\n  ${y.slice(Math.max(0, i - 60), i + 100)}`); } }
    }
    for (const [how, wa] of was) if (wa.wasmStats.calls !== 2 * N || wa.wasmStats.bails) wrong(`the program, ${how}: ${JSON.stringify(wa.wasmStats)}`);
  }
  if (native && spawnSync('clang', ['--version']).status === 0) {
    const native1 = { ...CASES, ...OUTSIDE }, names = Object.keys(native1), src = PROGRAM + 'var shown = new_bytes(2)\n' + Object.values(native1).map((b, i) => `fn f${i}(b: bytes, n: int) -> int { ${b} }\n`).join('') + MAIN(names), { buildNative } = require(path.join(home, 'src/native.js'));
    const file = path.join(dir, 'ops'), data = Buffer.from(lines.join('\n')); fs.writeFileSync(file, data);
    const out = []; const r = await S.run(src, { out: (s) => out.push(s), wasm: false, fs: { read: (p) => (p === 'ops' ? new Uint8Array(data) : null) } }); if (r.errors.length) { wrong(`natively: not a program: ${r.errors[0].message} (line ${r.errors[0].line})`); }
    else {
      const rep = S.nativeReport(S.compile(src, {}).ast); if (!rep.ok) wrong(`natively: ${rep.reason} (line ${rep.line})`);
      else {
        const exe = path.join(dir, 'prog'), mem = !!process.env.VALGRIND; buildNative(S, rep, exe, mem ? { portable: true, check: true } : {});
        const p = mem ? spawnSync('valgrind', ['-q', '--error-exitcode=9', '--leak-check=full', '--errors-for-leak-kinds=definite', exe], { cwd: dir, encoding: 'utf8', maxBuffer: 1e9 }) : spawnSync(exe, [], { cwd: dir, encoding: 'utf8', maxBuffer: 1e9 });
        const got = p.stdout.split('\n'), js = out.join('\n').split('\n'); printed = js.length;
        for (let i = 0; i < Math.max(js.length, got.length - 1); i++) if (js[i] !== got[i]) { wrong(`natively, line ${i + 1} of what's printed: ${got[i]}, not ${js[i]}`); break; }
        if (p.status !== 0) wrong(`natively: it ended with ${p.status || p.signal}: ${p.stderr.slice(0, 2000)}`);
      }
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`bytes: ${cases} cases and ${process.env.ONLY ? 0 : N} rounds, ${calls} calls, ${printed} lines natively, ${bad} wrong`); process.exitCode = bad ? 1 : 0;
})();
