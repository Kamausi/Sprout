// Loops that do several rounds at once, side by side (planAbreast in src/abreast.js): sines, rows of numbers that go into bytes, conditions, and
// something at the end of each round that has to happen in order. Eight rounds natively, two in WebAssembly, against JavaScript to the last bit.
//   node tests/abreast_fuzz.js [programs] [seed]       (each program holds 8 functions, each called with 10 sizes; count 0: only the cases)
// It complains about a case that isn't done several rounds at once, or that is though it can't be. Loops that aren't worth it are done that way
// too (V.abreastAny). PART=0/4 to 3/4 share the programs out; ONLY='text|other' picks cases by name, WHY=1 says which random loops aren't done that way. NATIVE=0, VALGRIND=1 and SPROUT=folder
// as elsewhere; SHOW=folder keeps the programs.
const path = require('path'), root = path.resolve(process.env.SPROUT || path.join(__dirname, '..')), S = require(path.join(root, 'src/load.js')), { buildNative } = require(path.join(root, 'src/native.js'));
const fs = require('fs'), os = require('os'), cp = require('child_process');
const N = +(process.argv[2] || 30); let seed = +(process.argv[3] || 1); const [PART, OF] = (process.env.PART || '0/1').split('/').map(Number);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)], ONLY = process.env.ONLY && new RegExp(process.env.ONLY);
// Lists with all kinds of numbers in them (odd: every so often one that is none, or too far out for the usual steps of a sine), and a number for all that's in a
// list, to the last bit. (`+ zero`: nobody can know how large the whole numbers are. Natively a test before a loop would say so, and every place in a list were there or not.)
const HEAD = `let zero = to_int(text(read_file("zero") or new_bytes(0))) or 0
fn put(xs: [float], i: int, v: float) { try { xs[i] = v } else { } }
fn list(n: int, k: int, odd: int) -> [float] {
  let out: [float] = []; let nothing = float(zero) / float(zero); let huge = 1.0 / float(zero)
  for i in 0..n { push(out, float((i * k + k) % 97 - 40) / 7.0) }
  if odd > 0 { for i in 0..n { let q = (i * 7 + k) % (odd * 11) or 0; if q == 3 { put(out, i, nothing) } else if q == 5 { put(out, i, huge) } else if q == 7 { put(out, i, -huge) } else if q == 9 { put(out, i, 3.0e7 + float(i)) } else if q == 1 { put(out, i, -0.0) } else if q == 2 { put(out, i, 0.0) } } }
  out
}
fn ints(n: int, k: int) -> [int] { let out: [int] = []; for i in 0..n { push(out, (i * k + k) % 97 - 40 + zero) }; out }
fn flags(n: int, k: int) -> [bool] { let out: [bool] = []; for i in 0..n { push(out, (i * k + k) % 5 < 3) }; out }
fn filled(n: int, k: int) -> bytes { let out = new_bytes(n); for i in 0..n { try { out[i] = (i * k + k) % 61 } else { } }; out }
fn sum(xs: [float]) -> int { let b = new_bytes(8); var h = 7; for x in xs { write_f64(b, 0, x) or { }; h = (h * 31 + (read_i32(b, 0) or 0) % 1000003 + (read_i32(b, 4) or 0) % 1000003 + 2000006) % 1000003 }; h }
fn sumi(xs: [int]) -> int { var h = 7; for x in xs { h = (h * 31 + x % 1000003 + 1000003) % 1000003 }; h }
fn sumb(xs: [bool]) -> int { var h = 7; for x in xs { h = (h * 31 + if x { 1 } else { 0 }) % 1000003 }; h }
fn sumy(xs: bytes) -> int { var h = 7; for x in xs { h = (h * 31 + x) % 1000003 }; h }
fn inside(i: int, n: int) -> bool <pure> { i >= 0 && i < n }
fn half(v: float, i: int, n: int) -> float requires inside(i, n) { v * 0.5 }
fn set(xs: [float], i: int, v: float) requires i >= 0 && i < len(xs) { try { xs[i] = v } else { } }
fn over(i: int, n: int) -> bool requires i > n { i > 2 * n }
fn above(v: float, low: float) -> float requires v > low { v - low }
fn other(i: int, n: int) -> bool requires i != n { i > 2 * n }
fn but(v: float, i: int, n: int) -> float requires i != n { v * 0.5 }
`;
const ARGS = 'x: [float], y: [float], z: [float], w: [float], m: [int], on: [bool], b: bytes, d: bytes, n: int, r: int, u: float';
// One loop for each thing that has to hold: [the code, which lists it's handed, the sizes (n, r, odd), whether it's done several rounds at once, and in WebAssembly if that's something else]
const BIG = [[0, 0, 0], [1, 0, 0], [7, 1, 1], [8, 0, 0], [9, 1, 2], [16, 1, 0], [17, 2, 1], [33, 1, 3], [64, 0, 9], [150, 3, 12]], ALL = 'XYZWMOBD', no = (code, lists = ALL, sizes = BIG) => [code, lists, sizes, false], only = (code, lists = ALL, sizes = BIG) => [code, lists, sizes, true];
const row = (n, as, by, from, gap = 0, order = (c) => c) => { const wide = as === 'f64' ? 8 : 4; return Array.from({ length: n }, (_, k) => order(k)).map((c) => `write_${as}(b, ${by} * j + ${from + c * wide}, ${as === 'i32' ? `m[j + ${c % 5}]` : [`x[j + ${c % 7}]`, `y[j] * ${c}.5`, `u + ${c}.25`, `x[j] - y[j + ${c % 5}]`][c % 4]})`).join('; '); };
// Numbers that no sum in a loop may be too large for: right at the limits of the look that's taken at them before the loop, and beyond
const HUGE = [...BIG.slice(0, 7), ...[2 ** 43 - 1, 2 ** 43, -(2 ** 43), -(2 ** 43) - 1, 1286742750677284, 2 ** 53 - 40, 2 ** 53, -(2 ** 53), 2 ** 59, -(2 ** 59)].map((r) => [33, BigInt(r), 0])];
const CASES = {
  // sines
  'a sine': only('for j in 0..n { z[j] = sin(x[j]) }'),
  'a cosine': only('for j in 0..n { z[j] = cos(x[j]) }'),
  'a sine and a cosine of one number': only('for j in 0..n { let a = x[j] * 0.5; z[j] = sin(a) * y[j] + cos(a) }'),
  'sines of many numbers': only('for j in 0..n { z[j] = sin(x[j]) * cos(y[j]) + sin(x[j] + y[j]) }'),
  'a sine of a sine': only('for j in 0..n { z[j] = sin(sin(x[j] * 3.0) * 3.0) }'),
  'a sine that is only used sometimes': only('for j in 0..n { z[j] = if on[j] { sin(x[j]) } else { y[j] } }'),
  'a sine of the counter': only('for j in 0..n { z[j] = sin(float(j) * u) }'),
  'a sine of a number that stays the same': only('for j in 0..n { z[j] = sin(u) * x[j] - cos(u * 1.0e9) }'),
  'a sine that adds up': only('for j in 0..n { s += sin(x[j]) * y[j] }'),
  'a sine that adds up, after the rest': only('for j in 0..n { k += 1; s = s * 0.5 + sin(x[j]) }'),
  'a sine of what adds up': no('for j in 0..n { s += sin(s + x[j]) }'),
  // what a value may be
  'sums of all kinds': only('for j in 0..n { let a = x[j] / 3.0 - y[j] * x[j + 1]; z[j] = (a + u) / (a - u) }'),
  'roots and distances': only('for j in 0..n { z[j] = sqrt(abs(x[j])) + abs(y[j] - u) + sqrt(x[j]) }'),
  'the smallest and the largest': only('for j in 0..n { z[j] = min(x[j], y[j]); w[j] = max(x[j], y[j]) }'),
  'the smallest and the largest, of others': only('for j in 0..n { z[j] = min(y[j], x[j + 2]); w[j] = max(y[j + 1], x[j]) }'),
  'the smallest and the largest, of a number': only('for j in 0..n { z[j] = min(x[j], 2.5) - max(y[j], -1.0) + min(3.0, y[j]) }'),
  'the smallest and the largest, of nothing': only('for j in 0..n { z[j] = min(x[j], 0.0); w[j] = max(-0.0, y[j]) }'),
  'the smallest and the largest, of nothing below 0': only('for j in 0..n { z[j] = min(x[j], -0.0); w[j] = max(0.0, y[j]) }'),
  'the smallest and the largest, of nothing, the other way round': only('for j in 0..n { z[j] = min(-0.0, x[j]); w[j] = max(y[j], 0.0) }'),
  'with the other sign': only('for j in 0..n { z[j] = -x[j]; w[j] = -(x[j] + y[j]) }'),
  'one of two': only('for j in 0..n { z[j] = if x[j] > y[j] { x[j] } else { y[j] * 2.0 } }'),
  'one of three': only('for j in 0..n { z[j] = if x[j] > 1.0 { x[j] } else if x[j] < -1.0 { let a = y[j] * u; a - 1.0 } else { 0.5 } }'),
  'comparisons': only('for j in 0..n { z[j] = (if x[j] < y[j] { 1.0 } else { 0.0 }) + (if x[j] <= y[j] { 2.0 } else { 0.0 }) + (if x[j] > y[j] { 4.0 } else { 0.0 }) + (if x[j] >= y[j] { 8.0 } else { 0.0 }) + (if x[j] == y[j] { 16.0 } else { 0.0 }) + (if x[j] != y[j] { 32.0 } else { 0.0 }) }'),
  'comparisons of whole numbers': only('for j in 0..n { z[j] = (if m[j] < j { 1.0 } else { 0.0 }) + (if m[j] <= r { 2.0 } else { 0.0 }) + (if m[j] > j { 4.0 } else { 0.0 }) + (if m[j] >= 20 { 8.0 } else { 0.0 }) + (if m[j] == j { 16.0 } else { 0.0 }) + (if m[j] != 9 { 32.0 } else { 0.0 }) }'),
  'and, or, not': only('for j in 0..n { let p = x[j] > 0.0; let q = y[j] > 0.0 || on[j]; z[j] = if p && !q { 1.0 } else if p || q && !on[j + 1] { 2.0 } else { 3.0 } }'),
  'whole numbers as floats': only('for j in 0..n { z[j] = float(m[j]) * x[j] + float(j) + float(r) + float(3 * j + r) }'),
  'the counter goes down': only('for j in 0..min(n, 1000) { z[j] = float(1000 - j) * u - float(-2 * j + 1) }'),
  'a whole number, the smaller one': only('for j in 0..n { z[j] = float(min(m[j], m[j + 1])) - float(max(m[j], 3)) }'),
  'a place or something else': only('for j in 0..n { z[j] = (x[j] or 0.5) * (y[j + 1] or u) }'),
  'a place that is not there, or something else': only('for j in 0..n { z[j] = (x[j * 9] or 0.5) * u }'),
  'a block that says a number': only('for j in 0..n { z[j] = { let a = x[j]; let c = a * a; c + y[j] } }'),
  // where the places are
  'every other place': only('for j in 0..n { z[2 * j] = x[j * 2 + 1] * y[2 * j] + x[2 * j] }'),
  'every third place': only('for j in 0..n { z[3 * j + 1] = x[3 * j] * x[3 * j + 1] - x[3 * j + 2]; z[3 * j] = x[j] }'),
  'every fourth place': only('for j in 0..n { z[4 * j + 3] = x[4 * j] * x[4 * j + 1] - x[4 * j + 2] * x[4 * j + 3]; z[4 * j] = u }'),
  'every fifth place': only('for j in 0..n { z[5 * j + 3] = x[5 * j + 1] * u; w[5 * j] = y[j * 5] }'),
  'from the end': only('for j in 0..n { z[n - 1 - j] = x[n - j] * y[j] + u }'),
  'from the end, every third': only('for j in 0..n { z[3 * n - 3 * j] = x[3 * n + 2 - 3 * j] * y[j] + u }'),
  'from a place that stays the same': only('for j in 0..n { z[j + r] = x[r * 2 + j] * y[j + r + 1] + x[r] }'),
  'a row of a table': only('for i in 0..3 { for j in 0..n { z[i * n + j] = x[i * n + j] * y[j] + y[i] } }'),
  'a column of a table': only('for i in 0..3 { for j in 0..n { z[j * 3 + i] = x[j * 3 + i] * y[i] / 3.0 } }'),
  'a place in a variable': only('for j in 0..n { let at = j * 3; let to = at + 1; z[to] = x[at] * x[at + 2] }'),
  'a place that the rest needs too': only('for j in 0..n { let at = j * 3; z[at] = x[at] * u; k += at; s += float(at % 7) }'),
  'a number below nothing in a place': only('for j in 0..n { z[j + 3] = x[j + 3 + -2] * x[j + 1 - 1] }'),
  'from 3': only('for j in 3..n { z[j - 3] = x[j - 2] * x[j - 1] }'),
  'from below nothing': only('for j in 0 - 3..n { z[j + 3] = x[j + 4] * float(j) }'),
  'to a length': only('for j in 0..len(x) - 1 { z[j] = x[j + 1] * u }'),
  // yes and no in lists
  'a yes or no is written': only('for j in 0..n { on[j] = x[j] * u > y[j] }'),
  'a yes or no is read and written': only('for j in 0..n { on[j] = (on[j] || x[j] * u > y[j]) && !on[j + 1] }').slice(0, 3).concat(false),
  'a yes or no from every other place': only('for j in 0..n { on[2 * j] = x[j] * u > y[j] || on[2 * j + 1] }'),
  'whole numbers are written': only('for j in 0..n { m[j] = if x[j] * u > y[j] { j } else { m[j] } }'),
  // writing
  'added to': only('for j in 0..n { z[j] += x[j] * u; z[j] *= 0.5 }'),
  'read after it was written': only('for j in 0..n { z[j] = x[j] * u; w[j] = z[j] + 1.0; z[j] = w[j] * z[j] }'),
  'written on one side only': only('for j in 0..n { if x[j] > u { z[j] = y[j] / 2.0 } }'),
  'written on both sides': only('for j in 0..n { if x[j] > u { z[j] = y[j] / 2.0; w[j] = 1.0 } else { w[j] = x[j]; z[j] += 3.0 } }'),
  'written in a condition in a condition': only('for j in 0..n { if x[j] > u { z[j] = y[j] / 2.0; if y[j] > 0.0 { z[j] += 1.5 } else if on[j] { w[j] = z[j] } } }'),
  'a variable set in a condition': only('for j in 0..n { var a = x[j]; var c = 1.0; if a > u { a = y[j]; c = a * 2.0 } else { c -= a }; if c > 1.0 { a += c }; z[j] = a * c }'),
  'the place after it': no('for j in 0..n { z[j + 1] = z[j] * 0.5 + x[j] }'),
  'the place before it': no('for j in 0..n { z[j] = z[j + 1] * 0.5 + x[j] }'),
  'the place in between': only('for j in 0..n { z[2 * j + 1] = z[2 * j] * 0.5 + x[j] }'),
  'one place too far': no('for j in 0..n { z[2 * j + 2] = z[2 * j] * 0.5 + x[j] }'),
  // columns in one list: a place that another round of the same eight (or two) comes to mustn't be among them
  'columns side by side': only('for j in 0..n { z[j + 16] = x[j] * z[j]; z[j + 32] = y[j] - z[j + 16]; z[j] += z[j + 48] }'),
  'a column that is eight further on': only('for j in 0..n { z[j + 8] = z[j] * 0.5 + x[j] }'),
  'a column that is seven further on': no('for j in 0..n { z[j + 7] = z[j] * 0.5 + x[j] }').concat(true),
  'a column that is eight back': only('for j in 0..n { z[j] = z[j + 8] * 0.5 + x[j] }'),
  'a column that is seven back': no('for j in 0..n { z[j] = z[j + 7] * 0.5 + x[j] }').concat(true),
  'a column that is two further on': no('for j in 0..n { z[j + 2] = z[j] * 0.5 + x[j] }').concat(true),
  'columns of every other place': only('for j in 0..n { z[2 * j + 16] = z[2 * j] * 0.5 + x[j]; z[2 * j + 1] = z[2 * j + 17] }'),
  'columns of every other place, one round too close': no('for j in 0..n { z[2 * j + 14] = z[2 * j] * 0.5 + x[j] }').concat(true),
  'columns of every other place that never meet': only('for j in 0..n { z[2 * j + 15] = z[2 * j] * 0.5 + x[j] }'),
  'columns from the end': only('for j in 0..n { z[n - j] = z[n - j + 8] * 0.5 + x[j] }'),
  'columns from the end, one round too close': no('for j in 0..n { z[n - j + 7] = z[n - j] * 0.5 + x[j] }').concat(true),
  'columns of bytes': only('for j in 0..n { write_f32(b, 4 * j + 64, (read_f32(b, 4 * j) or 0.0) * 0.5 + x[j]); write_f32(b, 4 * j + 32, y[j]) }'),
  'columns of bytes, one round too close': no('for j in 0..n { write_f32(b, 4 * j + 28, (read_f32(b, 4 * j) or 0.0) * 0.5 + x[j]) }').concat(true),
  'columns of bytes, half a number too close': no('for j in 0..n { write_f32(b, 4 * j + 30, (read_f32(b, 4 * j) or 0.0) * 0.5 + x[j]) }').concat(true),
  'columns of numbers wider than a step': no('for j in 0..n { write_f64(b, 4 * j, x[j] * u) }'),
  'a column that the rest looks at': only('for j in 0..n { z[j + 8] = sin(x[j]); s = s * 0.5 + z[j] }'),
  'a column that the rest looks at, one round too close': no('for j in 0..n { z[j + 7] = sin(x[j]); s = s * 0.5 + z[j] }').concat(true),
  'a column that the rest looks at before it is written': no('for j in 0..n { z[j] = sin(x[j]); s = s * 0.5 + z[j + 7] }').concat(true),
  'the same place in every round': no('for j in 0..n { z[r] = z[r] * 0.5 + x[j] }'),
  'the same place in every round, written only': no('for j in 0..n { z[r] = x[j] * 2.0 }'),
  'a place from a list': only('for j in 0..n { z[max(m[j], 0)] = x[j] * u }'),
  'the same place is read, and others are written': no('for j in 0..n { z[j] = sin(x[j]) * z[r] }'),
  'a place from a place that stays the same': no('for j in 0..n { z[j] = (x[m[r]] or 0.5) * y[j] }'),
  'another way to the same list': no('for j in 0..n { z[j] = z[2 * j] * u }'),
  'another way to the same list, further on': no('for j in 0..n { z[2 * j] = z[j + 1] * u }'),
  'both ways along the list': no('for j in 0..n { z[j] = z[n - j] * u }'),
  // two lists that are the same one
  'x is y': only('for j in 0..n { z[j] = sin(x[j]) * y[j + 1] }', 'XXZWMOBD'),
  'x is z': only('for j in 0..n { z[j + 1] = sin(x[j]) }', 'ZYZWMOBD'),      // (a test before the loop says so)
  'z is w': only('for j in 0..n { z[j] = sin(x[j]); w[j + 1] = cos(x[j]) }', 'XYZZMOBD'),
  'x is z, the same place': only('for j in 0..n { z[j] = sin(x[j]) }', 'ZYZWMOBD'),
  'b is d': only(`for j in 0..n { ${row(4, 'f32', 16, 0)}; if on[j] { copy_bytes(d, 16 * k, b, 16 * j, 16); k += 1 } }`, 'XYZWMOBB'),
  'd lies in b': only(`for j in 0..n { ${row(4, 'f32', 16, 0)}; if on[j] { copy_bytes(d, 16 * k, b, 16 * j, 16); k += 1 } }`, 'XYZWMOBV'),
  'b lies in d': only(`for j in 0..n { ${row(4, 'f32', 16, 0)}; if on[j] { copy_bytes(d, 16 * k, b, 16 * j, 16); k += 1 } }`, 'XYZWMOVB'),
  // rows of numbers that go into bytes
  ...Object.fromEntries(Array.from({ length: 17 }, (_, k) => [`a row of ${k + 1}`, only(`for j in 0..n { ${row(k + 1, 'f32', 4 * k + 4, 0)} }`)])),
  ...Object.fromEntries(Array.from({ length: 9 }, (_, k) => [`a row of ${k + 1} doubles`, only(`for j in 0..n { ${row(k + 1, 'f64', 8 * k + 8, 0)} }`)])),
  ...Object.fromEntries([1, 2, 3, 4, 5, 8, 11, 16, 17].map((k) => [`a row of ${k}, with room after it`, only(`for j in 0..n { ${row(k, 'f32', 4 * k + 5, 3)} }`)])),
  ...Object.fromEntries([1, 2, 3, 4, 5, 7, 8].map((k) => [`a row of ${k} doubles, with room after it`, only(`for j in 0..n { ${row(k, 'f64', 8 * k + 4, 1)} }`)])),
  ...Object.fromEntries([1, 2, 4, 6, 8].map((k) => [`a row of ${k} whole numbers`, only(`for j in 0..n { ${row(k, 'i32', 4 * k, 0)} }`)])),
  'a row of floats and whole numbers': only('for j in 0..n { write_f32(b, 16 * j, x[j]); write_i32(b, 16 * j + 4, m[j]); write_f32(b, 16 * j + 8, y[j]); write_i32(b, 16 * j + 12, j * 7) }'),
  'a row of floats and doubles': only('for j in 0..n { write_f32(b, 24 * j, x[j]); write_f64(b, 24 * j + 4, y[j]); write_f32(b, 24 * j + 12, y[j]); write_f64(b, 24 * j + 16, x[j + 1]) }'),
  'a row in another order': only(`for j in 0..n { ${row(8, 'f32', 32, 0, 0, (c) => (c * 3) % 8)} }`),
  'a row with a hole in it': only('for j in 0..n { write_f32(b, 20 * j, x[j]); write_f32(b, 20 * j + 4, y[j]); write_f32(b, 20 * j + 12, u); write_f32(b, 20 * j + 16, x[j + 1]) }'),
  'rows from the end': only('for j in 0..n { write_f32(b, 16 * (n - j), x[j]); write_f32(b, 16 * (n - j) + 4, y[j]); write_f32(b, 16 * (n - j) + 8, u); write_f32(b, 16 * (n - j) + 12, x[j + 1]) }'),
  'two rows': only(`for j in 0..n { ${row(4, 'f32', 16, 0)}; ${row(4, 'f32', 16, 0).replace(/\(b,/g, '(d,')} }`),
  'a row too close to the next one': no(`for j in 0..n { ${row(4, 'f32', 12, 0)} }`),
  'two numbers in one place': no('for j in 0..n { write_f32(b, 16 * j, x[j]); write_f32(b, 16 * j + 2, y[j]) }'),
  'one place written twice': only('for j in 0..n { write_f32(b, 16 * j, x[j] * u); write_f32(b, 16 * j, y[j]) }'),
  'rows written on both sides': only('for j in 0..n { if on[j] { write_f32(b, 8 * j, x[j]); write_f32(b, 8 * j + 4, y[j]) } else { write_f32(b, 8 * j + 4, u); write_f32(b, 8 * j, y[j]) } }'),
  ...Object.fromEntries([['f32', 4], ['f64', 8]].map(([as, w]) => [`no number in a row, all the way (${as})`, only(`let q = u / float(r) - u / float(r); for j in 0..n { ${[0, 1, 2, 3].map((c) => `write_${as}(b, ${4 * w} * j + ${c * w}, ${c % 2 ? 'q' : `x[j + ${c}]`})`).join('; ')} }`)])),
  'a number alone, and it is none': only('let q = u / float(r) - u / float(r); for j in 0..n { write_f32(b, 12 * j, q); write_f64(d, 12 * j + 4, q); write_f32(d, 12 * j, x[j]) }'),
  'numbers from bytes': only('for j in 0..n { z[j] = read_f32(b, 12 * j) * u + read_f64(b, 12 * j + 4) + float(read_i32(d, 4 * j)) }'),
  'a double is read back': only('for j in 0..n { write_f64(b, 8 * j, x[j] * u); z[j] = read_f64(b, 8 * j) }'),
  'a float is read back, which has less room': only('for j in 0..n { write_f32(b, 8 * j, x[j] / 3.0); write_f32(b, 8 * j + 4, y[j]); s += read_f32(b, 8 * j) }'),
  // sums that are in no index: they fit if none of the numbers in them is huge
  'a sum in no index': only('for j in 0..n { let q = j * 3 + r; z[j] = float(q) * u + float(q - 7 * r + 2) }', ALL, HUGE),
  'sums in a row, in no index': only('for j in 0..n { let q = r + j; write_i32(b, 12 * j, q); write_i32(b, 12 * j + 4, q + 1); write_i32(b, 12 * j + 8, j * 5 - q) }', ALL, HUGE),
  'a sum in a condition, in no index': only('for j in 0..n { let q = j * 2 - r; z[j] = if q > 5 { x[j] } else { x[j] * u }; w[j] = if q + r == 4 { 1.0 } else { y[j] - u } }', ALL, HUGE),
  'a sum that is needed at the end too': only('for j in 0..n { let q = j + r; let a = sin(x[j]); z[j] = a * float(q); if a > 0.0 { k += q % 1000 }; s += a }', ALL, HUGE),
  'a counter that begins far out': only('for j in r..r + n { z[j - r] = float(j * 3) * u + float(5 - j) }', ALL, HUGE),
  'a sum that goes into a list, in no index': only('for j in 0..n { let q = j * 3 + r; m[j] = q; z[j] = float(q) * u }', ALL, HUGE),
  'a sum with the counter that goes into a list, in no index': only('for j in r..r + n { m[j - r] = j * 2 + 1; z[j - r] = float(j) * u }', ALL, HUGE),
  'five hundred times a number, in no index': only('for j in 0..n { let q = r * 500 + j; m[j] = q; z[j] = float(q) * u }', ALL, HUGE.filter(([, r]) => r < 2 ** 53 && r > -(2 ** 53))),
  'a sum of 512 numbers': only('for j in 0..n { z[j] = float(j * 511 + r) * u }', ALL, HUGE),
  'a sum of 513 numbers': no('for j in 0..n { z[j] = float(j * 512 + r) * u }', ALL, HUGE.slice(0, -2)),
  'a sum of 600 numbers, half of them taken away': no('for j in 0..n { z[j] = float(j * 300 - r * 300) * u }', ALL, HUGE.slice(0, 9)),
  'a sum of 600 numbers, all taken away': no('for j in 0..n { z[j] = float(r - j * 600) * u }', ALL, HUGE.slice(0, 9)),
  'a sum with a large number': only('for j in 0..n { z[j] = float(j + r + 1125899906842623) * u }', ALL, HUGE),
  'a sum with a number that is too large': no('for j in 0..n { z[j] = float(j + r - 1125899906842624) * u }', ALL, HUGE),
  'a sum with a number from a list': only('for i in 0..3 { for j in 0..n { z[j + i] = float(m[i] * 2 + r - j) * x[j] } }', ALL, HUGE),
  'a sum of sums that do not fit': only('for j in 0..n { let q = r * 8 + j; z[j] = float(q - r * 9) * u }', ALL, HUGE),
  'a whole number is read back, which has less room': only('for j in 0..n { write_i32(b, 4 * j, wrap_mul(j, 1)); let q = x[j] * u; z[j] = q; k += read_i32(b, 4 * j) }'),
  // what a division leaves, and how often it goes in
  'what a division leaves': only('for j in 0..n { z[j] = float(j % 10) * u + x[j] }'),
  'how often it goes in': only('for j in 0..n { z[j] = float(j / 10) * u + x[j] }'),
  'both, of a sum': only('let q = max(r, 0); for j in 0..n { let at = 3 * j + q + 2; z[j] = float(at % 100) * u + float(at / 100) }'),
  'both, from 3': only('for j in 3..n { z[j - 3] = float(j % 11) * u + float(j / 11) - x[j] }'),
  'both, as whole numbers': only('for j in 0..n { m[j] = j % 10 + j / 9; z[j] = x[j] * u }'),
  'both, in bytes': only('for j in 0..n { write_i32(b, 12 * j, j % 13); write_i32(b, 12 * j + 4, j / 13); write_f32(b, 12 * j + 8, x[j]) }'),
  'a number that is eight times the step': only('for j in 0..n { z[j] = float(3 * j % 24) * u + float((3 * j + 5) / 24) }'),
  'a number that is less than eight times the step': no('for j in 0..n { z[j] = float(3 * j % 23) * u }').concat(true),
  'a number that is less than twice the step': no('for j in 0..n { z[j] = float(12 * j % 23) * u }'),
  'a number that is twice the step': no('for j in 0..n { z[j] = float(12 * j % 24) * u + float(12 * j / 24) }').concat(true),
  'powers of two': only('for j in 0..n { z[j] = float(j % 16) * u + float(j / 8) + float((5 * j + 3) % 4) - float((5 * j + 3) / 2) }'),
  'powers of two, of any number': only('for j in 0..n { let q = max(m[j], 0); z[j] = float(q % 16) * u + float(q / 4) }'),
  'one goes into everything': only('for j in 0..n { z[j] = float(j % 1) * u + float(j / 1) * x[j] }'),
  'a division of what may be below nothing': no('for j in 0..n { z[j] = float((j - r) % 10) * u }'),
  'a division by a power of two, of what may be below nothing': no('for j in 0..n { z[j] = float((j - r) / 8) * u }'),
  'a division of any number': no('for j in 0..n { z[j] = float(max(m[j], 0) % 10) * u }'),
  'a division of what goes down': no('for j in 0..min(n, 1000) { z[j] = float((1000 - j) % 100) * u }'),
  'a division by a number that nobody knows': no('for j in 0..n { z[j] = float(j % (r + 9)) * u }'),
  'a division, and groups that do not count': only('for j in 0..n { z[j] = sin(x[j]) * float(j % 10) + float((7 * j + 1) / 90) }'),
  'a division in an index': no('for j in 0..n { z[j] = x[j % 10] * u }'),
  'a division that is needed at the end': only('for j in 0..n { let q = j % 10; let a = sin(x[j]) * float(q); if a > 0.1 { s = s * 0.5 + a; k += q } }'),
  // lengths
  'a length in a condition': only('for j in 0..n { z[j] = if 5 * j + 58 < len(y) { x[j] * u } else { y[j] - u } }'),
  'a length in an index': only('for j in 0..n { z[j] = x[len(y) - 1 - j] * u }'),
  'a length of what grows': no('var more = [1.5]; for j in 0..n { let a = sin(x[j]); s += a * float(len(more)); if a > 0.5 { push(more, a) } }'),
  'comparisons at the ends of what a number can be': only('for j in 0..n { let q = j % 10; z[j] = (if q < 9 { 1.0 } else { 0.0 }) + (if q < 10 { 2.0 } else { 0.0 }) + (if q <= 8 { 4.0 } else { 0.0 }) + (if q <= 9 { 8.0 } else { 0.0 }) + (if q > 0 { 16.0 } else { 0.0 }) + (if q > -1 { 32.0 } else { 0.0 }) + (if q >= 1 { 64.0 } else { 0.0 }) + (if q >= 0 { 128.0 } else { 0.0 }) + (if 9 > q { 256.0 } else { 0.0 }) + (if 10 > q { 512.0 } else { 0.0 }) + (if 8 >= q { 1024.0 } else { 0.0 }) + (if 9 >= q { 2048.0 } else { 0.0 }) + (if 0 < q { 4096.0 } else { 0.0 }) + (if -1 < q { 8192.0 } else { 0.0 }) + (if 1 <= q { 16384.0 } else { 0.0 }) + (if 0 <= q { 32768.0 } else { 0.0 }) + (if q < 0 { 65536.0 } else { 0.0 }) + (if q > 9 { 131072.0 } else { 0.0 }) + (if q <= -1 { 262144.0 } else { 0.0 }) + (if q >= 10 { 524288.0 } else { 0.0 }) + (if q < 1 { 1048576.0 } else { 0.0 }) + (if q > 8 { 2097152.0 } else { 0.0 }) + (if q <= 0 { 4194304.0 } else { 0.0 }) + (if q >= 9 { 8388608.0 } else { 0.0 }) }'),
  // whole numbers as floats
  'whole numbers beyond 2^51 as floats': only('for j in 0..n { z[j] = float(if on[j] { 4000000000000001 } else { -4000000000000003 }) * u + float(if on[j + 1] { 2251799813685248 } else { -2251799813685248 }) }'),
  'large whole numbers as floats': only('for j in 0..n { m[j] = m[j] * 70368744177664 + j }; for j in 0..n { z[j] = float(m[j]) * u + x[j] }'),
  'small whole numbers as floats': only('for j in 0..n { z[j] = float(max(min(m[j], 30), -30)) * u + x[j] }'),
  'counters as floats': only('for j in 0..n { z[j] = float(7 * j - 1000) * u + float(5 - 3 * j) * x[j] }'),
  // what a contract asks for: it has to hold in every round that comes to it
  'a contract about the counter': only('for j in 0..n { assert j < n + r; z[j] = sin(x[j]) }'),
  'a contract about a number': only('for j in 0..n { let q = m[j]; assert q < 1000; z[j] = x[j] * u - y[j] }'),
  'a contract about a float': only('for j in 0..n { let a = y[j]; let c = x[j]; assert a == a || c != u; z[j] = c * u - a }'),
  'a contract about a length': only('for j in 0..n { assert j < len(z); z[j] = x[j] * u - y[j] }'),
  'a contract in a small function': only('for j in 0..n { z[j] = half(x[j], j, n) - y[j] }'),
  'contracts in small functions that write': only('for j in 0..n { set(z, j, x[j] * u); set(w, 2 * j, y[j] - u) }'),
  'a contract, and whole numbers that are written': only('for j in 0..n { assert j < n + r; m[j] = j * 2 - r }'),
  'a contract, and yes or no is written': only('for j in 0..n { assert j < n + r; on[j] = j % 3 == 1 }'),
  'contracts in small functions that only write': only('for j in 0..n { set(z, j, x[j]); set(w, j, y[j]) }'),
  'a contract that some rounds come to': only('for j in 0..n { let p = on[j]; if p { assert p && j >= 0; z[j] = sin(x[j]) } }'),
  'a contract that the other rounds come to': only('for j in 0..n { let p = on[j]; if p { z[j] = sin(x[j]) } else { assert !p; z[j] = 0.5 } }'),
  'a contract in a value': only('for j in 0..n { z[j] = if x[j] > 1.0 { above(x[j], 1.0) * u } else { y[j] } }'),
  'a contract in the other value': only('for j in 0..n { z[j] = if x[j] > 1.0 { y[j] * u } else if x[j] <= 1.0 { above(2.5, x[j]) } else { 0.25 } }'),
  'a contract in a condition in a condition': only('for j in 0..n { let a = x[j]; let c = y[j]; let p = on[j]; if p { if a > 0.5 { assert p && a > 0.5; z[j] = above(a, 0.5) * u } else if c > 0.0 { assert c > 0.0; z[j] = u - c } } }'),
  'a contract behind an and': only('for j in 0..n { let p = j > 4 && over(j, 4); z[j] = if p { x[j] * u } else { y[j] } }'),
  'a contract behind an or': only('for j in 0..n { let p = j <= 4 || over(j, 4); z[j] = if p { x[j] * u } else { y[j] } }'),
  'a contract at the end': only('for j in 0..n { let a = sin(x[j]); if j > 4 && over(j, 4) && a > 0.0 { s = s * 0.5 + a } }'),
  'a contract at the end, behind something in order': only('for j in 0..n { let a = sin(x[j]); if s < 9.0 && j > 4 && over(j, 4) { s = s * 0.5 + a } }'),
  'a contract that no round comes to': only('for j in 0..n { let p = on[j]; if p && !p { assert j < 0; z[j] = 1.5 }; w[j] = sin(x[j]) }'),
  'a contract that never holds, and no round comes to it': only('for j in 0..n { if j > n { assert n < 0; z[j] = 1.5 }; w[j] = sin(x[j]) }'),
  'a comparison that always says yes, of a place that is not there': only('let c = array(n, 5); for j in 0..n { if c[j + 3] < 100 { z[j] = sin(x[j]) } }'),
  'a comparison that always says yes, of a place from a list': no('let c = array(n, 5); for j in 0..n { if c[m[j] + 9] < 100 { z[j] = sin(x[j]) } }'),
  // something in order at the end
  'adding up what is large': only('for j in 0..n { if x[j] * x[j] > y[j] { s += x[j]; k += 1 } }'),
  'copying what is large': only('for j in 0..n { write_f32(b, 8 * j, x[j]); write_f32(b, 8 * j + 4, y[j] * u); if x[j] + y[j] > 0.5 { copy_bytes(d, 8 * k, b, 8 * j, 8); k += 1 } }'),
  'noting what is large': only('for j in 0..n { if x[j] * u + y[j] > 0.5 { z[k] = x[j]; m[k] = j; k += 1 } }'),
  'two conditions, one in order': only('for j in 0..n { if x[j] * u > 0.1 && s < 9.0 { s += x[j] } }'),
  'two conditions, one in order first': only('for j in 0..n { if s < 9.0 && x[j] * u > 0.1 { s += x[j] } }'),
  'three conditions': only('for j in 0..n { if x[j] * u > 0.1 && y[j] < 3.0 && on[j] { s += x[j] - y[j] } }'),
  'or something else to do': only('for j in 0..n { let a = x[j] * u; if a > y[j] { s += a } else { s = s * 0.5 } }'),
  'what the start worked out': only('for j in 0..n { let a = x[j] * u; let q = a > y[j]; let c = a - y[j]; if q { s += c } else { k += 1 }; s = s * 0.9 }'),
  'the counter in the rest': only('for j in 0..n { let a = x[j] * u; s += a * float(j % 3); k += j }'),
  'left early': only('for j in 0..n { if sin(x[j]) > 0.9 { s = float(j); break } }'),
  'left early for good': only('for j in 0..n { if sin(x[j]) > 0.9 { return float(j) } }'),
  'left early, with something written': no('for j in 0..n { z[j] = sin(x[j]); if z[j] > 0.9 { s = float(j); break } }'),
  'a round left early': only('for j in 0..n { let a = sin(x[j]); if a < 0.3 { continue }; s += a }'),
  'something that may fail at the end': no('for j in 0..n { z[j] = sin(x[j]); s += y[m[j] * 9] }'),
  'something that may fail at the end, nothing written': only('for j in 0..n { let a = sin(x[j]); s += a * y[m[j] * 9] }'),
  'something that may fail, caught': only('for j in 0..n { z[j] = sin(x[j]); try { s += z[j] * y[m[j] * 9] } else { s = 0.5 } }'),
  'something that may fail, or something else': only('for j in 0..n { z[j] = sin(x[j]); s += (z[j] * y[m[j] * 9]) or 0.5 }'),
  'a condition that may fail': only('for j in 0..n { let a = sin(x[j]); if a > 0.1 && y[m[j] * 9] > 0.0 { s += a } }'),
  'a condition that may fail first': only('for j in 0..n { let a = sin(x[j]); if y[m[j] * 9] > 0.0 && a > 0.1 { s += a } else { s = s * 0.5 } }'),
  'the rest writes what the start reads': no('for j in 0..n { let a = sin(x[j]); if a > 0.5 { x[j + 1] = a } }'),
  'the rest writes the place that the start reads': only('for j in 0..n { let a = sin(x[j]); if a > 0.5 { x[j] = a } }'),
  'the rest reads what the start writes': only('for j in 0..n { z[j] = sin(x[j]); if on[j] { s += z[j] } }'),
  'the rest reads what the next round writes': no('for j in 0..n { z[j] = sin(x[j]); if on[j] { s += z[j + 1] } }'),
  'the rest reads any place that the start writes': no('for j in 0..n { z[j] = sin(x[j]); if on[j] { s += z[k]; k += 1 } }'),
  'the rest asks how long it is': only('for j in 0..n { z[j] = sin(x[j]); k += len(z) }'),
  'the rest reads what it wrote itself': only('for j in 0..n { s += sin(x[j]); z[j] = s; s = s * 0.5 + z[j] * u }'),
  'the rest reads the bytes that it wrote itself': only('for j in 0..n { s += sin(x[j]); write_f64(b, 8 * j, s); s = s * 0.5 + read_f64(b, 8 * j) * u }'),
  'the rest changes what the start worked out': only('for j in 0..n { var a = x[j] * u; s += sin(y[j]); a += s; s = s * 0.5 + a * 2.0 }'),
  'the rest sorts what the start reads': no('for j in 0..n { let a = sin(x[j]); s += a; if a > 0.9 { sort(x) } }'),
  'the rest takes away what the start reads': no('for j in 0..n { let a = sin(x[j]); s += a; if a > 0.9 { s += pop(x) or 0.5 } }'),
  'the rest writes through another name': no('for j in 0..n { let a = sin(x[j]); let t = x; t[j + 1] = a * 0.5; s += a }'),
  'the rest reads through another name': no('for j in 0..n { z[j] = sin(x[j]); let t = z; s += t[j + 1] or 0.5 }'),
  'a counter that goes down too': only('for j in 0..n { if x[j] * u > y[j] { z[k] = x[j]; k += 1 } else { k -= 1 } }'),
  'a counter that starts again': only('for j in 0..n { if x[j] * u > y[j] { z[k * 90] = x[j]; k += 1 } else { k = 0 } }'),
  'a write and something in order in one condition': only('for j in 0..n { let a = sin(x[j]); if on[j] { z[j] = a; s = s * 0.5 + a } }'),
  'an index and something in order in one condition': only('for j in 0..n { let a = sin(x[j]); if a > 0.2 { let at = j * 2; s = s * 0.5 + y[at]; k += at } }'),
  'a text in the rest': only('var t = ""; for j in 0..n { let a = sin(x[j]); if a > 0.5 { t = t + str(j) } }; k = len(t)').concat(false),
  'a list that grows': no('let out: [float] = []; for j in 0..n { let a = sin(x[j]); if a > 0.0 { push(out, a) } }; for v in out { s += v }'),
  'the start needs what the rest changed': only('for j in 0..n { let a = x[j] * u; s += a; let c = s * 0.5; if c > 2.0 { s -= c * sin(a) } }'),
  'printing': only('for j in 0..n { let a = sin(x[j]); if a > 0.99 { print(j, a) } }'),
  'a loop that says what holds': no('for j in 0..n invariant k == j { let a = sin(x[j]); if a > 0.0 { s += a }; k += 1 }'),
  'the rest writes to a place that changes': no('for j in 0..n { var q = j; let a = sin(z[j]); s += a; if on[j] { q += 1 }; z[q] = a }'),
  'the rest goes over a list': no('for j in 0..n { z[j] = sin(x[j]); if on[j] { for v in w { s = s * 0.5 + v } } }').concat(true),
  'the rest goes over a list, which may be the same one': no('for j in 0..n { z[j] = sin(x[j]); if on[j] { for v in y { s = s * 0.5 + v } } }', 'XZZWMOBD').concat(true),
  // loops around it
  'in a try': only(`try { for j in 0..n { ${row(4, 'f32', 16, 0)} } } else { s = 9.0 }`),
  'in a longer loop': only('for q in 0..r + 1 { for j in 0..n { z[j] = sin(x[j]) + float(q) }; s += z[0] }'),
  'over what it made itself': only('for q in 0..r + 1 { for j in 0..n { z[j] = sin(z[j]) + 0.25 } }'),
  'counting on in a longer loop': only('for q in 0..r + 1 { for j in 0..n { if x[j] * u > y[j] { z[k] = x[j]; k += 1 } } }'),
  'a loop in the rest': only('for j in 0..n { let a = sin(x[j]); if a > 0.5 { for q in 0..3 { s = s * 0.5 + a * float(q) } } }'),
  'a while loop around it': only('var q = 0; while q < 3 { for j in 0..n { z[j] = sin(x[j]) * float(q) }; q += 1 }'),
  // what a failure after the loop puts back
  'undone, a list': only('try { for j in 0..n { z[j] = sin(x[j]) }; s = y[n * 1000] } else { s = 9.0 }'),
  'undone, a list written on one side only': only('try { for j in 0..n { if x[j] > u { z[j] = sin(x[j]) } }; s = y[n * 1000] } else { s = 9.0 }'),
  'undone, bytes': only(`try { for j in 0..n { ${row(4, 'f32', 16, 0)} }; s = y[n * 1000] } else { s = 9.0 }`),
  'undone, slices of the same bytes': only(`try { for j in 0..n { ${row(4, 'f32', 16, 0)}; if on[j] { copy_bytes(d, 16 * k, b, 16 * j, 16); k += 1 } }; s = y[n * 1000] } else { s = 9.0 }`, 'XYZWMOBV'),
  'undone, what the rest writes': only('try { for j in 0..n { let a = sin(x[j]); if a > 0.1 { z[k] = a; k += 1 } }; s = y[n * 1000] } else { s = 9.0 }'),
  'a counter in a loop in the rest': only('for j in 0..n { let a = sin(x[j]); if a > 0.1 { for q in 0..3 { z[k] = a; k += 1 } } }'),
  // whether the places are there
  'too short': only('try { for j in 0..n { z[j * 9] = sin(x[j]) } } else { s = 9.0 }'),
  'too short for a row': only('try { for j in 0..n { write_f32(b, 400 * j, x[j]); write_f32(b, 400 * j + 4, y[j]) } } else { s = 9.0 }'),
  'too short to note it all': only('try { for j in 0..n { if x[j] * u + y[j] > -90.0 { z[k * 9] = x[j]; k += 1 } } } else { s = 9.0 }'),
  'places that are only there in some rounds': only('let out = array(r, 0.0); for j in 0..n { let q = 3 * j; if q < r { out[q] = sin(x[j]) } }; for v in out { s += v }').concat(false),
  'places that are only read in some rounds': no('let some = array(r, 0.5); for j in 0..n { let q = 3 * j; z[j] = if q < r { some[q] * sin(x[j]) } else { y[j] } }'),
  'too short for a loop in the rest': only('try { for j in 0..n { if x[j] * u + y[j] > -90.0 { for q in 0..3 { z[k * 3] = x[j]; k += 1 } } } } else { s = 9.0 }'),
  // a variable that counts what was found, where the start writes something: then the places it stands for have to be known to be there before the loop begins
  'counting, a list that is just long enough': only('let out = array(n, 0.0); for j in 0..n { let a = sin(x[j]); w[j] = a; if x[j] * 0.0 != 1.0 { out[k] = a; k += 1 } }; for v in out { s = s * 0.5 + v }'),
  'counting first, a list that is one too short': only('let out = array(n, 0.0); for j in 0..n { let a = sin(x[j]); w[j] = a; if x[j] * 0.0 != 1.0 { k += 1; out[k] = a } }; for v in out { s = s * 0.5 + v }'),
  'counting by two, a list that is one too short': only('let out = array(max(2 * n - 2, 0), 0.0); for j in 0..n { let a = sin(x[j]); w[j] = a; if x[j] * 0.0 != 1.0 { out[k] = a; k += 2 } }; for v in out { s = s * 0.5 + v }'),
  'counting in two places': only('let out = array(2 * n, 0.0); for j in 0..n { let a = sin(x[j]); w[j] = a; if x[j] * 0.0 != 1.0 { out[k] = a; k += 1 }; if on[j] || !on[j] { out[k] = a * 2.0; k += 1 } }; for v in out { s = s * 0.5 + v }'),
  'counting in two places, a list that is one too short': only('let out = array(max(2 * n - 1, 0), 0.0); for j in 0..n { let a = sin(x[j]); w[j] = a; if x[j] * 0.0 != 1.0 { out[k] = a; k += 1 }; if on[j] || !on[j] { out[k] = a * 2.0; k += 1 } }; for v in out { s = s * 0.5 + v }'),
  'counting in a loop in the rest, too short': only('for j in 0..n { let a = sin(x[j]); w[j] = a; if a < 2.0 { for q in 0..3 { z[k * 2] = a; k += 1 } } }'),
  'counting in a loop beside it, too short': only('for j in 0..n { let a = sin(x[j]); w[j] = a; if a < 2.0 { z[k * 2] = a; for q in 0..3 { k += 1 } } }'),
  'counting down too': no('for j in 0..n { let a = sin(x[j]); w[j] = a; if a > 0.0 { z[k] = a; k += 1 } else { k -= 1 } }'),
  'counting from the start again': no('for j in 0..n { let a = sin(x[j]); w[j] = a; if a > 0.0 { z[k] = a; k += 1 } else { k = 1 } }'),
  'counting by a number that changes': no('for j in 0..n { let a = sin(x[j]); w[j] = a; if a > 0.0 { z[k] = a; k += m[j] } }'),
  'counting by less than nothing': no('for j in 0..n { let a = sin(x[j]); w[j] = a; if a > 0.0 { z[k] = a; k += -1 } }'),
  'places that are only there sometimes': only('for j in 0..n { if j * 9 < len(z) { z[j * 9] = sin(x[j]) } }'),
};
// Programs that stop, the last of their sizes: with nothing said that JavaScript doesn't say (32: no round is left over that would stop, too)
const STOPS = {
  'a sum in the rest that is too large': only('for j in 0..n { let a = sin(x[j]); if a > 0.0 { k += r * 1000000007 * 1000000007 * 1000000007 }; s += a }', ALL, [[9, 0, 0], [32, 2, 0]]),
  'a sum in a condition that is too large': only('for j in 0..n { let a = sin(x[j]); if j * r * 1000000007 * 1000000007 * 100 > 5 && a > 2.0 { s += a } }', ALL, [[9, 0, 0], [32, 2, 0]]),
  'a sum with the counter that is too large': no('for j in 0..n { z[j] = float(j * r * 1000000007 * 1000000007 * 3) * u }', ALL, [[9, 0, 0], [32, 2, 0]]),
  'so many times the counter, which is too large': no('for j in 0..n { z[j] = float(j * 300000000000000000) * u }', ALL, [[9, 0, 0], [32, 2, 0]]),
  'a sum with the counter that is too large, in a variable': no('for j in 0..n { let q = j * r * 1000000007 * 1000000007 * 3; z[j] = float(q) * u }', ALL, [[9, 0, 0], [32, 2, 0]]),
  'a loop that says what does not hold': no('for j in 0..n invariant j < 20 { z[j] = sin(x[j]) }', ALL, [[9, 0, 0], [32, 2, 0]]),
  'a sum of whole numbers that is too large': no('for j in 0..n { z[j] = float((m[j] + 50) * r * 1000000007 * 1000000007) * u }', ALL, [[9, 0, 0], [32, 2, 0]]),
  'a sum in no index that is too large': only('for j in 0..n { z[j] = float(j * 3 + r) * u }', ALL, [[9, 0, 0], [32, 9223372036854775750n, 0]]),
  'a sum in no index that is too small': only('for j in 0..n { let q = r - j; write_i32(b, 8 * j, q); write_i32(b, 8 * j + 4, j) }', ALL, [[9, 0, 0], [40, -9223372036854775780n, 0]]),
  // (Everywhere else in WebAssembly a whole number is taken to be within 2^53. These are so large that eight times as much, or 512 times, comes out small again in 64 bits.)
  'a sum in a list that is too large for what comes later': only('for j in 0..n { let q = r * 511 + j; m[j] = q; z[j] = float(q) * u }; for j in 0..n { k += m[j] * 8 % 1000 }', ALL, [[9, 0, 0], [40, 4512412933881985n, 0]]),
  'a sum in a list that is a little too large for what comes later': only('for j in 0..n { let q = r * 511 + j; m[j] = q; z[j] = float(q) * u }; for j in 0..n { k += m[j] * 512 % 1000 }', ALL, [[9, 0, 0], [40, 70506452091907n, 0]]),
  'a counter that is too large for what comes later': only('for j in r..r + n { m[j - r] = j * 511; z[j - r] = float(j) * u }; for j in 0..n { k += m[j] * 8 % 1000 }', ALL, [[9, 0, 0], [40, 4512412933881985n, 0]]),
  'a sum halfway that is too large': only('for j in 0..n { z[j] = float(j + r * 9 - r * 9) * u }', ALL, [[9, 0, 0], [40, 1152921504606846976n, 0]]),
  'a counter that begins too far out': only('for j in r..r + n { z[j - r] = float(j * 3) * u }', ALL, [[9, 0, 0], [40, 3074457345618258590n, 0]]),
  'five hundred times a number that is too large': only('for j in 0..n { z[j] = float(r * 500 + j) * u }', ALL, [[9, 0, 0], [40, 36028797018963968n, 0]]),
  'counting past the largest number': only('let q = 4611686018427387900 * r; k = q; for j in 0..n { let a = sin(x[j]); w[j] = a; if x[j] * 0.0 != 1.0 { z[k - q] = a; k += 1 } }', ALL, [[9, 0, 0], [9, 1, 0], [32, 2, 0]]),
  // what a contract asks for, and doesn't get: in each place that a round can have among those that are done at once
  ...Object.fromEntries([0, 1, 2, 3, 6, 7].map((k) => [`a contract that breaks in round ${16 + k}`, only('for j in 0..n { assert j != r; z[j] = sin(x[j]) }', ALL, [[40, 90, 0], [40, 16 + k, 0]])])),
  'a contract that breaks in the first round': only('for j in 0..n { assert j != r; z[j] = sin(x[j]) }', ALL, [[40, 90, 0], [40, 0, 0]]),
  'a contract that breaks in the last round': only('for j in 0..n { assert j != r; z[j] = sin(x[j]) }', ALL, [[40, 90, 0], [40, 39, 0]]),
  'a contract that never holds': only('for j in 0..n { assert n < 0; z[j] = sin(x[j]) }', ALL, [[0, 0, 0], [40, 0, 0]]),
  'a contract in a small function that breaks': only('for j in 0..n { z[j] = half(x[j], j, r) - y[j] }', ALL, [[40, 40, 0], [40, 21, 0]]),
  'a contract in a small function that writes breaks': only('for j in 0..n { set(z, j * r, x[j] * u) }', ALL, [[40, 1, 0], [40, 9, 0]]),
  'a contract that some rounds come to breaks': only('for j in 0..n { if on[j] { assert j != r; z[j] = sin(x[j]) } }', ALL, [[40, 14, 0], [40, 15, 0]]),
  'a contract that the other rounds come to breaks': only('for j in 0..n { if on[j] { z[j] = sin(x[j]) } else { assert j != r; z[j] = 0.5 } }', ALL, [[40, 15, 0], [40, 14, 0]]),
  'a contract in a value breaks': only('for j in 0..n { let a = float(j); let c = float(r); z[j] = if a > c { above(a, c + 4.0) * u } else { y[j] } }', ALL, [[40, 40, 0], [40, 17, 0]]),
  'a contract behind an and breaks': only('for j in 0..n { let p = j > 4 && over(j, r); z[j] = if p { x[j] * u } else { y[j] } }', ALL, [[40, 4, 0], [40, 5, 0]]),
  'a contract behind an or breaks': only('for j in 0..n { let p = j <= 4 || over(j, r); z[j] = if p { x[j] * u } else { y[j] } }', ALL, [[40, 4, 0], [40, 5, 0]]),
  // (These hold in all rounds but one, and that one is on the side that's named)
  'a contract in the first value breaks, in one round': only('for j in 0..n { z[j] = (if on[j] { but(x[j], j, r) } else { y[j] }) * u }', ALL, [[40, 14, 0], [40, 15, 0]]),
  'a contract in the other value breaks, in one round': only('for j in 0..n { z[j] = (if on[j] { y[j] } else { but(x[j], j, r) }) * u }', ALL, [[40, 15, 0], [40, 14, 0]]),
  'a contract behind an and breaks, in one round': only('for j in 0..n { let p = on[j] && other(j, r); z[j] = if p { x[j] * u } else { y[j] } }', ALL, [[40, 14, 0], [40, 15, 0]]),
  'a contract behind an or breaks, in one round': only('for j in 0..n { let p = on[j] || other(j, r); z[j] = if p { x[j] * u } else { y[j] } }', ALL, [[40, 15, 0], [40, 14, 0]]),
  'a contract that can never hold': only('for j in 0..n { assert j < 0; z[j] = sin(x[j]) }', ALL, [[0, 0, 0], [40, 0, 0]]),
  'a contract that can never hold, on one side': only('for j in 0..n { if x[j] > float(r) { assert j < 0; z[j] = y[j] * u } }', ALL, [[40, 90, 0], [40, 0, 0]]),
  'a contract at the end breaks': only('for j in 0..n { let a = sin(x[j]); if j > 4 && over(j, r) && a > 0.0 { s = s * 0.5 + a } }', ALL, [[40, 4, 0], [40, 5, 0]]),
  'a contract about a length breaks': only('for j in 0..n { assert j * r < len(z); z[j] = x[j] * u - y[j] }', ALL, [[40, 1, 0], [40, 12, 0]]),
  'a contract about what a division leaves breaks': only('for j in 0..n { assert j % 10 != r; z[j] = x[j] * u - y[j] }', ALL, [[40, 12, 0], [40, 9, 0]]),
  'a contract about a float breaks': only('for j in 0..n { let a = x[j]; assert a < float(r); z[j] = a * u - y[j] }', ALL, [[40, 90, 0], [40, 7, 0]]),
  'a contract that breaks after something was printed': only('for j in 0..n { assert j != r; let a = sin(x[j]); if a > 0.0 { print(j, a) } }', ALL, [[40, 90, 0], [40, 21, 0]]),
  'what adds up gets too large': only('k = 9223372036854775000; for j in 0..n { let a = sin(x[j]); if a > 0.0 { k += r * 90 }; s += a }', ALL, [[9, 0, 0], [32, 2, 0]]),
};
// Each is called twice: with lists that were there before, all of which a failure has to put back, and with new ones. (Natively a loop has a quick copy for the first
// kind only if remembering whole lists costs little next to what it does, and that's never so here if it writes to two of them.)
const called = (k, name, lists, len = (l, x) => x) => {
  const made = `let X = list(${len('X', '5 * n + 60')}, 3, odd); let Y = list(${len('Y', '5 * n + 60')}, 5, odd); let Z = list(${len('Z', '5 * n + 60')}, 7, 0); let W = list(${len('W', '5 * n + 60')}, 11, 0); let M = ints(5 * n + 60, 3); let O = flags(5 * n + 60, 3); let B = filled(${len('B', '140 * n + 200')}, 3); let D = filled(${len('D', '140 * n + 200')}, 5); let V = slice(B, 40, len(B)) or B`;
  const call = `f${k}(${[...lists].join(', ')}, n, r, 1.25)`, all = 'n, r, odd, s, sum(X), sum(Y), sum(Z), sum(W), sumi(M), sumb(O), sumy(B), sumy(D), sumy(V)';
  return `fn go${k}(n: int, r: int, odd: int) {\n  ${made}\n  let s = ${call} or -7.0\n  print(${name}, ${all})\n}\nfn new${k}(n: int, r: int, odd: int) -> bool <fails> {\n  ${made}\n  let s = ${call}\n  print(${name}, "new", ${all})\n  true\n}\n`;
}, calls = (k, sizes) => sizes.map((s) => { const a = s.map((x) => `${x} + zero`).join(', '); return `if !(new${k}(${a}) or false) { print(${k}, "not") }; go${k}(${a})\n`; }).join('');
const one = ([name, [body, lists, sizes = BIG]], i) => `fn f${i}(${ARGS}) -> float <fails> {\n  var s = 0.1\n  var k = 0\n  ${body}\n  s + float(k)\n}\n${called(i, `"${name}"`, lists || ALL)}${calls(i, sizes)}`;
// ---- random loops ----
const num = () => pick(['0.5', '1.5', '-0.75', '3.1', '0.1', '2.0', '-1.0', '0.0', '-0.0']);
function loop(k) {
  const v = { f: [], i: [], b: [] }, by = {}, L = { x: 'f', y: 'f', z: 'f', w: 'f', m: 'i', on: 'b' }, out = [], late = [], wild = () => rnd(14) === 0; let named = 0; const name = (t) => `${t}${named++}`;
  const base = {}, place = (l, own) => {      // a place in a list: `own` if this list is written to, which every round then has to do in a part of its own
    if (!by[l]) by[l] = pick(own ? [1, 1, 1, 2, 3, 4, 5, -1, -2] : [1, 1, 1, 1, 2, 3, 4, 5, -1, -3]); if (!base[l]) base[l] = pick(['', '', '', ' + r', ' + 2 * r', ' + 1']); const n = Math.abs(by[l]), at = own && !wild() ? rnd(n) + (rnd(4) ? 0 : pick([8, 8, 16, 24, 7, 2].filter((x) => x * n <= 48)) * n) : rnd(6), step = own && !wild() ? by[l] : pick([by[l], by[l], 1]), q = Math.abs(step);
    const go = step < 0 ? (q === 1 ? '(n - j)' : `${q} * (n - j)`) : q === 1 ? 'j' : pick([`${q} * j`, `j * ${q}`]), ints = v.i.filter((x) => x.at); if (!own && ints.length && rnd(4) === 0) return `${l}[${pick(ints).name}${at ? ` + ${at}` : ''}]`;
    return `${l}[${go}${own ? base[l] : pick(['', '', base[l]])}${at ? ` + ${at}` : ''}]`;
  };
  const written = [...['z', 'w', 'x'], 'on', 'm'].filter((l) => rnd(l === 'x' ? 9 : l === 'm' || l === 'on' ? 6 : 2) === 0), readable = Object.keys(L).filter((l) => l !== 'm'), get = (t) => { const l = pick(Object.keys(L).filter((x) => L[x] === t)), p = place(l, written.includes(l)); return t !== 'i' && rnd(6) === 0 ? `(${p} or ${t === 'f' ? num() : 'false'})` : p; };
  const f = (d) => { if (!d) return pick([() => get('f'), () => get('f'), () => (v.f.length ? pick(v.f) : get('f')), () => (v.f.length ? pick(v.f) : 'u'), num, () => 'u', () => `float(${i(0)})`])(); return pick([() => `(${f(d - 1)} ${pick(['+', '-', '*', '+', '*', '/'])} ${f(d - 1)})`, () => `(${f(d - 1)} ${pick(['+', '-', '*'])} ${f(0)})`, () => `sin(${f(d - 1)})`, () => `cos(${f(d - 1)})`, () => `sqrt(abs(${f(d - 1)}))`, () => `abs(${f(d - 1)})`, () => `-${f(0)}`.replace('--', '- -'), () => `min(${f(d - 1)}, ${f(0)})`, () => `max(${f(0)}, ${f(d - 1)})`, () => `(if ${b(d - 1)} { ${f(d - 1)} } else { ${f(d - 1)} })`, () => `{ let q = ${f(d - 1)}; q * q - ${f(0)} }`])(); };
  const i = (d) => { if (!d) return pick(['j', 'j', 'r', '3', 'n', ...v.i.map((x) => x.name), ...v.i.map((x) => x.name), place('m', written.includes('m'))]); return pick([() => `(${i(0)} + ${i(0)})`, () => `(j * ${1 + rnd(5)})`, () => `(${i(0)} - ${1 + rnd(9)})`, () => `min(${i(0)}, ${i(0)})`, () => `(if ${b(0)} { ${i(0)} } else { ${i(0)} })`, part, part, () => `len(${pick(['x', 'y', 'z', 'b'])})`])(); };
  const part = () => `(${pick(['j', 'j', '(j + 5)', '(3 * j + 2)', '(j + max(r, 0))', '(2 * j)', '(max(n, 0) + j * 4)'])} ${pick(['%', '%', '/'])} ${pick(['10', '16', '100', '24', '8', '33', wild() ? '3' : '40'])})`;
  const b = (d) => { if (!d) return pick([() => `${f(0)} ${pick(['<', '>', '<=', '>=', '==', '!='])} ${f(0)}`, () => `${f(0)} > ${num()}`, () => get('b'), () => (v.b.length ? pick(v.b) : `${i(0)} < ${i(0)}`), () => `${i(0)} ${pick(['<', '>', '==', '!='])} ${i(0)}`])(); return pick([() => `${f(d)} ${pick(['<', '>', '<=', '>='])} ${f(d - 1)}`, () => `(${b(d - 1)} && ${b(d - 1)})`, () => `(${b(d - 1)} || ${b(0)})`, () => `!(${b(d - 1)})`])(); };
  // (contracts that always hold, about anything)
  const asks = (d) => { for (;;) { const c = b(d); if (!c.includes('[')) return pick([`(${c}) || !(${c})`, `!((${c}) && !(${c}))`, 'j >= 0', 'j < j + 1']); } };
  const vars = [], step = (deep) => pick([
    () => `assert ${asks(rnd(2))}`, () => `${(() => { const x = name('a'); if (!deep) v.f.push(x); return `let ${x}`; })()} = half(${v.f.length > 1 ? v.f[0] : 'x[j]'}, ${pick(['j', 'j + 3', '2 * j'])}, 1000000)`,
    () => { const x = name('a'), t = `${rnd(4) ? 'let' : 'var'} ${x} = ${f(1 + rnd(2))}`; if (!deep) { v.f.push(x); if (t.startsWith('var')) vars.push(x); } return t; }, () => { const x = name('p'), t = `let ${x} = ${b(rnd(2))}`; if (!deep) v.b.push(x); return t; },
    () => { const x = name('i'), at = rnd(2), t = `let ${x} = ${at ? pick(['j', 'j + 2', '2 * j', 'j * 3 + r', 'n - j']) : i(1)}`; if (!deep) v.i.push({ name: x, at }); return t; }, ...(vars.length ? [() => `${pick(vars)} ${pick(['=', '+=', '-=', '*='])} ${f(1)}`] : []),
    ...(written.length ? Array(4).fill(() => { const l = pick(written), t = L[l]; return `${place(l, true)} ${t === 'f' ? pick(['=', '=', '=', '+=', '*=']) : '='} ${t === 'f' ? f(1 + rnd(2)) : t === 'b' ? b(1) : i(0)}`; }) : []),
    ...(deep < 2 ? [() => `if ${b(1)} { ${step(deep + 1)} }${rnd(2) ? ` else { ${step(deep + 1)} }` : ''}`] : []),
  ])();
  for (let q = 1 + rnd(5); q > 0; q--) out.push(step(0));
  let W = 0; if (rnd(2)) {      // a row that goes into bytes
    const as = pick(['f32', 'f32', 'f32', 'f64', 'i32', '']), n = 1 + rnd(as === 'f64' ? 6 : rnd(4) ? 8 : 17), cols = []; let at = pick([0, 0, 0, 3, 4]); for (let c = 0; c < n; c++) { const how = as || pick(['f32', 'f32', 'i32', 'f64']); cols.push([at, how]); at += (how === 'f64' ? 8 : 4) + (rnd(12) ? 0 : 1 + rnd(5)); }
    W = Math.min(at + pick([0, 0, 0, 4, 1]), 136) - (wild() ? 4 : 0); if (rnd(3) === 0) cols.sort(() => rnd(3) - 1); const where = pick([`${W} * j`, `${W} * j`, `j * ${W}`, `${W} * (n - j)`]), text = (deep) => cols.filter(([a]) => a < 132).map(([a, how]) => `write_${how}(b, ${where}${a ? ` + ${a}` : ''}, ${how === 'i32' ? i(0) : f(rnd(2))})`).join('; ');
    out.push(rnd(6) ? text() : `if ${b(0)} { ${text()} } else { ${text()} }`);
  }
  const cond = () => (rnd(5) ? b(1) : `${b(0)} && ${pick(['s < 40.0', b(0), 'k < 20'])}`), rest = () => pick([() => `s += ${f(1)}`, () => `s = s * 0.5 + ${f(1)}`, () => 'k += 1', () => `k += ${i(0)}`, () => `if ${cond()} { s += ${f(0)}; k += 1 }`, () => `if ${cond()} { ${rnd(3) ? 'k += 1' : `s -= ${f(1)}`} } else { s = s * 0.25 }`,
    ...(W >= 4 ? [() => `if ${cond()} { copy_bytes(d, ${W} * c, b, ${W} * j, ${Math.min(W, 4 * (1 + rnd(8)))}); c += 1 }`] : []), () => `if ${cond()} { ${pick(['w', 'z'])}[c] = ${f(0)}; c += 1 }`, () => `if ${cond()} { s = s * 0.5; ${pick(['break', 'continue', 'break', 'return s'])} }`, () => `if ${cond()} { for q in 0..2 { s = s * 0.5 + ${f(0)} } }`, () => `s += ${pick(['z[c]', 'x[k]', 'y[j * 6]'])} or 0.25`,
  ])();
  for (let q = pick([0, 0, 1, 1, 1, 2, 3]); q > 0; q--) late.push(rest()); let body = [...out, ...late].join('; ');
  let text = `for j in ${pick(['0', '0', '0', '0', '1', 'r', '2'])}..${pick(['n', 'n', 'n', 'n', 'n - 1', 'len(y) / 6', 'n - r'])} { ${body} }`; if (rnd(4) === 0) text = `for q0 in 0..2 { ${text} }`; if (rnd(4) === 0) text = `try { ${text} } else { s = 77.0 }`;
  const lists = rnd(5) ? ALL : pick(['XXZWMOBD', 'ZYZWMOBD', 'XYZZMOBD', 'WYZWMOBD', 'XYZWMOBB', 'XYZWMOBV', 'XYZWMOVB', 'XZZWMOBD']), short = rnd(5) === 0 ? pick(['X', 'Y', 'Z', 'W', 'B', 'D']) : '', len = (l, x) => (l === short ? pick([x.replace('5 *', '1 *').replace('140 *', '8 *'), x.replace('+ 60', '- 30').replace('+ 200', '- 90'), 'n']) : x);
  return `fn f${k}(${ARGS}) -> float <fails> {\n  var s = 0.1\n  var k = 0\n  var c = 0\n  ${text}\n  s + float(k)\n}\n${called(k, k, lists, len)}`;
}
const SIZES = () => [...[[0, 0, 0], [5, 1, 0], [8, 0, 1], [17, 1, 0], [34, 2, 9], [70, 1, 3]], ...Array.from({ length: 4 }, () => [rnd(90), rnd(4), pick([0, 0, 1, 2, 5, 12])])];
let dropped = 0; const why = {};
const program = () => { const fns = []; for (let k = 0; fns.length < 8 && k < 200; k++) { const f = loop(k), e = S.compile(HEAD + f, {}).errors; if (e.length) { dropped++; why[e[0].message.replace(/`[^`]*`|\d+/g, '.')] = f; } else fns.push(f + calls(k, SIZES())); } return HEAD + fns.join(''); };

const run = async (src, o) => { const out = []; let r = null; try { r = await S.run(src, { ...o, out: (x) => out.push(x) }); } catch (e) { out.push('! ' + e.message); } return [out.join('\n'), r]; };
const chosen = Object.entries(CASES).filter(([k]) => !ONLY || ONLY.test(k)), every = chosen.map(one), PROGRAMS = {}; for (let i = 0; i < every.length; i += 12) PROGRAMS[`cases ${i + 1} to ${Math.min(i + 12, every.length)}`] = [HEAD + every.slice(i, i + 12).join(''), chosen.slice(i, i + 12).map((x, k) => [i + k, ...x])];
for (const [i, x] of Object.entries(STOPS).filter(([k]) => !ONLY || ONLY.test(k)).entries()) PROGRAMS[`stops: ${x[0]}`] = [HEAD + one(x, i), [[i, ...x]]];
const bodies = (text, start) => { const m = new Map(); for (const x of text.split(start).slice(1)) { const n = /\bf(\d+)\b/.exec(x.slice(0, x.indexOf('('))); if (n) m.set(+n[1], x); } return m; };
(async () => {
  let bad = 0, planned = 0, web = 0, invalid = 0, off = 0, stopped = 0, fns = 0; const st = { calls: 0, bails: 0 }; S.abreastAny = true;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abreast-')); fs.writeFileSync(path.join(dir, 'zero'), '0');
  const all = [...Object.entries(PROGRAMS).map(([k, v]) => [k, () => v]), ...Array.from({ length: ONLY ? 0 : N }, (_, i) => [`program ${i}`, () => [program(), null]])].filter((_, i) => i % OF === PART); if (OF > 1) seed = (seed * 7919 + PART * 104729) % 2147483647;
  const pairs = S.planPairs, stretch = S.planStretch;      // (plain sums over lists, and what's only compared or picked, have planners of their own in WebAssembly: here this one gets them too, but for half of the random programs)
  for (const [i, [name, make]] of all.entries()) {
    const all = i % 2 && name.startsWith('program '); S.planPairs = all ? pairs : () => null; S.planStretch = all ? stretch : () => null;
    const at = seed, [src, cases] = make(), c = S.compile(src, {}); if (process.env.SHOW) fs.writeFileSync(path.join(process.env.SHOW, `abreast_${name.replace(/\W+/g, '_')}.spr`), src);
    if (c.errors.length) { invalid++; for (const e of c.errors.slice(0, 5)) console.log(`not a program (${name}): line ${e.line}: ${e.message}\n${src.split('\n')[e.line - 1].slice(0, 300)}`); continue; } if (c.wasm.error) { bad++; console.log(`WebAssembly couldn't be made (${name}, seed ${at}): ${c.wasm.error}`); } off += c.wasm.skipped.length;
    const [js] = await run(src, { wasm: false }), got = {}; const stops = js.includes('! '); if (stops !== name.startsWith('stops: ')) { stopped++; console.log(`${name} (seed ${at}) ${stops ? 'stops: ' + js.slice(-200) : "doesn't stop"}`); continue; }
    { const [o, r] = await run(src, { host: { wasmStats: st } }); got.WebAssembly = o; if (r && r.wasm) {
      const there = new Set(r.wasm.abreast || []), left = new Map(c.wasm.skipped.map((x) => [x.name, x.reason])); web += (r.wasm.abreast || []).length;
      if (cases) for (const [k, title, [code, , , here, yes = here]] of cases) if (!code.includes('print(')) { const how = left.has(`f${k}`) ? `left out of WebAssembly: ${left.get(`f${k}`)}` : there.has(`f${k}`) === yes ? '' : yes ? 'NOT DONE side by side in WebAssembly' : 'DONE side by side in WebAssembly'; if (how) { bad++; console.log(`${how}: ${title}\n   ${code}`); } }
      else if (process.env.WHY) for (let k = 0; src.includes(`\nfn f${k}(`); k++) if (!there.has(`f${k}`)) console.log(`not side by side in WebAssembly (${name}, f${k}${left.has(`f${k}`) ? ': ' + left.get(`f${k}`) : ''}):\n   ${(src.split('\nfn ').find((x) => x.startsWith(`f${k}(`)) || '').split('\n').slice(4, 5).join('')}`);
    } } [got['WebAssembly without vectors']] = await run(src, { simd: false });
    if (process.env.NATIVE !== '0') {
      const exe = path.join(dir, 'p'), r = S.nativeReport(c.ast), vg = process.env.VALGRIND === '1'; if (!r.ok) { bad++; console.log(`not native (${name}): ${r.reason}`); continue; }
      const text = bodies(r.ir, '\ndefine '), groups = (k) => ((text.get(k) || '').match(/^abreast\.body\d*:/gm) || []).length;
      if (cases) for (const [k, title, [code, , , yes]] of cases) { if (!text.has(k)) { if (process.env.TOP) continue; bad++; console.log(`where is the code of "${title}"?`); } else if ((groups(k) > 0) !== yes) { bad++; console.log(yes ? `NOT DONE side by side: ${title}\n   ${code}` : `DONE side by side: ${title}\n   ${code}`); } else planned += yes; }
      else for (const [k] of text) { fns++; if (groups(k)) planned++; else if (process.env.WHY) console.log(`not side by side (${name}, f${k}):\n   ${(src.split('\nfn ').find((x) => x.startsWith(`f${k}(`)) || '').split('\n').slice(4, 5).join('')}`); }
      try { buildNative(S, r, exe, vg ? { portable: true, check: true } : {}); } catch (e) { bad++; console.log(`clang refused it (${name}, seed ${at}): ${String(e.message).slice(0, 600)}`); continue; }
      const x = vg ? cp.spawnSync('valgrind', ['-q', '--error-exitcode=9', exe], { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28 }) : cp.spawnSync(exe, { cwd: dir, encoding: 'utf8', timeout: 60000, maxBuffer: 1 << 28 }); got.native = stops && x.status ? `${x.stdout}${js.slice(js.indexOf('! '))}` : (x.stdout + x.stderr).trimEnd();
    }
    for (const how in got) if (got[how].trimEnd() !== js.trimEnd()) {
      const a = js.split('\n'), b = got[how].split('\n'), l = a.findIndex((x, i) => x !== b[i]), title = cases && cases.find((x) => (a[l] || '').startsWith(x[1] + ' ')), g = title ? title[0] : (a[l] || '').split(' ')[0];
      if (bad++ < 6) console.log(`WRONG: ${how}, ${name} (seed ${at}), line ${l + 1}\n  js   ${a[l]}\n  here ${b[l]}\n${(src.split('\nfn ').find((x) => x.startsWith(`f${g}(`)) || '').slice(0, 1800)}`);
    }
  }
  fs.rmSync(dir, { recursive: true }); if (process.env.WHY) for (const x in why) console.log(`doesn't compile: ${x}\n${why[x].split('\n').slice(4, 5)}`);
  console.log(`abreast: ${chosen.length + Object.keys(STOPS).length} cases and ${ONLY ? 0 : N} programs, ${planned} loops done side by side natively (${fns} random functions), ${web} in WebAssembly, ${st.calls} calls there (${st.bails} handed back, ${off} functions left out), ${dropped} functions that don't compile, ${invalid + stopped} not programs, ${bad} wrong`);
  process.exitCode = bad || invalid || stopped || (N && !ONLY && process.env.NATIVE !== '0' && planned < (chosen.length / 2 + N * 3) / OF) ? 1 : 0;
})();
