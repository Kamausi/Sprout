// Loops of which each round works out a whole number by a loop of its own, that nobody knows beforehand how long it takes (`while n != 1`): native
// code runs eight of them side by side (planLanes in src/lanes.js, with `whole`), also when that inner loop is in a function that's called.
// Against JavaScript, to the last digit: chains that end at different times, sums that are too large in one of the eight, or only in one that has
// ended, bits, shifts and dividing for numbers below 0 and beyond 32 bits, functions called twice or in each other, and what comes after, in order.
//   node tests/chains_fuzz.js [programs] [seed]        (each program holds 12 functions, each called with 6 sizes; count 0: only the cases)
// SPROUT=folder as elsewhere; VALGRIND=1 isn't needed (no memory is used); WHY=1 says which functions aren't planned; ONLY=text picks cases by name.
const path = require('path'), root = path.resolve(process.env.SPROUT || path.join(__dirname, '..')), S = require(path.join(root, 'src/load.js')), { buildNative } = require(path.join(root, 'src/native.js'));
const fs = require('fs'), os = require('os'), cp = require('child_process');
const N = +(process.argv[2] || 20); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)];
// Which function is called with which numbers comes from a file: so one build does for all of them, clang can't work anything out, and a sum that's too large ends only that one call.
const HEAD = `let which = to_int(text(read_file("which") or new_bytes(0))) or 0
var seen = 0
fn note(x: int) { seen = if x % 7 == 3 { 1 } else { seen + 1 } }
fn mixed(h: int, x: int) -> int { (h * 31 + x % 1000003 + 1000003) % 1000003 }
`;
const COLLATZ = 'fn g(start: int) -> int { var n = start; var k = 0; while n != 1 { n = if n % 2 == 0 { n / 2 } else { 3 * n + 1 }; k += 1 }; k }', SUM = 'let s = g(i); t = mixed(t, s)';
const loop = (body, lo = 1) => `for i in ${lo}..n { ${body} }`, SIZES = [[40, 9, 5], [9, 3, 2 ** 31 - 1], [73, 30, 2 ** 40 + 3], [8, 5, 7], [25, 12, 2 ** 52]];
// One loop for each thing that has to hold: [functions it calls, the loop, the sizes [n, m, big], false: it shouldn't be done side by side]
const CASES = {
  'the chain of halving and tripling': [COLLATZ, loop(SUM), [[1, 0, 0], [2, 0, 0], [8, 0, 0], [9, 0, 0], [10, 0, 0], [17, 0, 0], [300, 0, 0]]],
  'without a function': ['', loop('var x = i; var k = 0; while x != 1 { x = if x % 2 == 0 { x / 2 } else { 3 * x + 1 }; k += 1 }; t = mixed(t, k * 100 + x)')],
  'the longest one': [COLLATZ, loop('let s = g(i); if s > best { best = s; at = i }'), [[1000, 0, 0]]],
  'too large in one of the eight': ['fn g(a: int, b: int) -> int { var x = a; var k = 0; while x < b && k < 200 { x = x * 3 + 1; k += 1 }; k * 1000 + x % 1000 }', loop('let s = g(if i == 13 { 3000000000000000000 } else { i }, 4000000000000000000); t = mixed(t, s)'), [[13, 0, 0], [14, 0, 0], [20, 0, 0]]],
  'too large just above what fits': ['fn g(a: int) -> int { var x = a; var k = 0; while x % 2 == 0 && k < 3 { x = if x % 4 == 0 { x + 2 } else { x * 3 + 1 }; k += 1 }; x }', loop('let s = g((big - 8 + i) * 2); t = mixed(t, s)'), [[7, 0, 1537228672809129301], [12, 0, 1537228672809129301], [40, 0, 1537228672809129200]]],
  'too large, below 0': ['fn g(a: int) -> int { var x = a; var k = 0; while x % 2 != 1 && k < 3 { x = if x % 4 == 0 { x - 2 } else { x * 3 - 1 }; k += 1 }; x }', loop('let s = g(0 - (big - 8 + i) * 2); t = mixed(t, s)'), [[7, 0, 1537228672809129301], [12, 0, 1537228672809129301], [40, 0, 1537228672809129200]]],
  'too large only after it has ended': ['fn g(a: int) -> int { var x = a; var k = 0; while x < 1000000000 { x = x * 1000; k += 1 }; x / 1024 + k }', loop(SUM), [[200, 0, 0]]],
  'too large only on the side not taken': ['fn g(a: int) -> int { var x = a; var k = 0; while x > 1 && k < 40 { x = if x < 100000 { (x + 9223372036854675000) % 1048576 / 1024 + k } else { x / 65536 }; k += 1 }; k * 1000 + x }', loop('let s = g(i * big); t = mixed(t, s)'), [[60, 0, 300000000000000], [60, 0, 3]]],
  'products in what it asks': ['fn g(a: int, c: int) -> int { var x = 0; var y = 0; var k = 0; while k < 60 && x * x + y * y < 17179869184 { let t = (x * x - y * y) / 65536 + a; y = x * y / 32768 + c; x = t; k += 1 }; k * 1000 + (x ^ y) % 1000 }', loop('let s = g(i * 9000 - 200000, m * 5000); t = mixed(t, s)')],
  'a product too large in what it asks': ['fn g(a: int, b: int) -> int { var x = a; var k = 0; while x * x < b && k < 200 { x = x * 3 + 1; k += 1 }; k * 1000 + x % 1000 }', loop('let s = g(if i == 13 { 3037000500 } else { i }, 9000000000000000000); t = mixed(t, s)'), [[12, 0, 0], [13, 0, 0], [14, 0, 0], [40, 0, 0]]],
  'a product too large in an if': ['fn g(a: int) -> int { var x = a; var h = 0; var k = 0; while k < 9 || x % 8 == 3 { if x * x > 1000000 { h += 1 }; x = (x * 3 & 1048575) + a; k += 1 }; h * 100 + k }', loop('let s = g(if i == 21 { 3037000500 + m } else { i * 50 }); t = mixed(t, s)'), [[20, 2 ** 60, 0], [22, 0, 0], [40, 0, 0]]],
  'products that nobody knows to fit': ['fn g(a: int, b: int, c: int, d: int) -> int { var x = a; var k = 0; while x < 1000000000000 && k < 50 { x = x * b * c * d + 1; k += 1 }; k * 100 + x % 100 }', loop('let s = g(i + big, m * big, big, 0 - big); t = mixed(t, s)'), [[9, 3, 2], [30, 1, 7], [40, 1, 2 ** 40 + 3]], false],
  'one that never ends': ['fn g(a: int) -> int { var x = a; var k = 0; while x != 1 { x = x / 2 + 5; k += 1 }; k }', loop(SUM), [[1, 0, 0], [9, 0, 0], [40, 0, 0]]],
  'one that never ends for one in eight': ['fn g(a: int) -> int { var x = a; var k = 0; while x > 0 { x = x / 2 + 5; k += 1 }; k }', loop('let s = g(if i % 8 == 5 { 3 } else { 0 - i }); t = mixed(t, s)'), [[5, 0, 0], [40, 0, 0]]],
  'one that never ends for three in eight': ['fn g(a: int) -> int { var x = a; var k = 0; while x > 0 { x = x / 2 + 5; k += 1 }; k }', loop('let s = g(if i % 8 < 3 { 3 } else { 0 - i }); t = mixed(t, s)'), [[1, 0, 0], [40, 0, 0]]],
  'one that never ends, in another': ['fn g(a: int) -> int { var x = a; var k = 0; while x > 0 { var y = x; while y != 7 { y = if y > 7 { y / 2 } else { y + 1 }; k += 1; if x == 30 { y = 9 } }; x -= 3; k += 1 }; k }', loop(SUM), [[25, 0, 0], [60, 0, 0]]],
  'without a counter': ['fn g(a: int) -> int { var x = a; while x != 1 { x = if x % 2 == 0 { x / 2 } else { 3 * x + 1 } }; x }', loop('let s = g(i) + i; t = mixed(t, s)')],
  'bits, filled with zeros': ['fn g(a: int) -> int { var x = a; var k = 0; while x != 1 && k < 90 { x = if (x & 1) == 1 { (x >>> 1) ^ -306674912 } else { x >>> 1 }; k += 1 }; k * 1000 + (x >>> 5) % 1000 }', loop('let s = g(i * 7919 - 90000); t = mixed(t, s)')],
  'bits, filled with zeros, by 32 and more': ['fn g(a: int) -> int { var x = a; var k = 0; while x != 1 && k < 90 { x = ((x >>> 33) ^ (x >>> 0)) + (x >>> (k + 20)) - k; k += 1 }; k * 1000 + (x >>> 32) % 1000 }', loop('let s = g(i * 7919 - 90000); t = mixed(t, s)')],
  'bits taken away one by one': ['fn g(a: int) -> int { var x = a; var n = 0; while x != 0 { x = x & (x - 1); n += 1 }; n }', loop('let s = g(i * 7919); t = mixed(t, s)')],
  'one that never ends, without a counter': ['fn g(a: int) -> int { var x = a; while x > 0 { x = x / 2 + 5 }; x }', loop('let s = g(if i % 8 < 5 { 3 } else { 0 - i }); t = mixed(t, s)'), [[1, 0, 0], [40, 0, 0]]],
  'one with a float that never ends': ['fn g(a: int) -> int { var x = float(a); var k = 0; while x > 0.5 { x = x * 0.5 + 1.0; k += 1 }; k }', loop(SUM), [[1, 0, 0], [40, 0, 0]]],
  'counting past the largest number': ['fn g(a: int, c: int) -> int { var x = a; var k = c; while x != 1 { x = if x % 2 == 0 { x / 2 } else { 3 * x + 1 }; k += 1 }; k % 1000 }', loop('let s = g(i, big); t = mixed(t, s)'), [[30, 0, '9223372036854775790'], [30, 0, '9223372036854775700'], [9, 0, '9223372036854775787'], [9, 0, '9223372036854775788'], [9, 0, '9223372036854775789']]],
  'numbers below 0, halved': ['fn g(a: int) -> int { var x = a; var k = 0; while x < 0 - 1 || x > 1 { x = if x % 2 == 0 { x / 2 } else if x % 4 == 0 - 1 { x / 4 - 1 } else { x + 1 }; k += 1; if k > 90 { break } }; x * 100 + k }', loop('let s = g(i * 7 - 150); t = mixed(t, s)')],
  'what is left after dividing, below 0': ['fn g(a: int) -> int { var x = a; var h = 0; var k = 0; while x != 0 && k < 40 { h = h * 3 % 65536 + x % 16; x = x / 8; k += 1 }; h * 64 + k }', loop('let s = g((i - 20) * big); t = mixed(t, s)')],
  'bits': ['fn g(a: int) -> int { var x = a; var k = 0; while x != 0 { x = x & (x - 1); k += 1 }; k }', loop('let s = g(i * big); t = mixed(t, s)')],
  'bits of numbers beyond 32 bits, and below 0': ['fn g(a: int, m: int) -> int { var x = a; var h = 1; var k = 0; while k < m && h != 77 { h = (h ^ x) | (x & 255); x = (x << 3) + (x >> 2) - (h & a) * 4097; k += 1 }; h % 65536 + x % 1024 }', loop('let s = g((i - 11) * big, m); t = mixed(t, s)')],
  'shifts by more than 31, and by less than 0': ['fn g(a: int, b: int) -> int { var x = a; var k = 0; while x != 0 && k < 9 { x = (x << b) ^ (a >> k * 9 - b); k += 1 }; x }', loop('let s = g(i * 1234567, i - 9); t = mixed(t, s)'), [[60, 0, 0]]],
  'the smaller and the larger one': ['fn g(a: int, b: int) -> int { var x = a; var y = b; var k = 0; while x != y { let l = min(x, y); y = max(x, y) - l; x = l; if x == 0 { break }; k += 1 }; k * 100 + y }', loop('let s = g(i * 6, 90 + i); t = mixed(t, s)')],
  'which is larger, with a float': ['fn g(a: int) -> int { var x = a; var u = 0.5; var k = 0; while x > 1 && u < 1e6 { x = if x % 2 == 0 { x / 2 } else { x * 3 + 1 }; u = u * 1.5 + float(x) * 0.25; k += 1 }; k * 1000 + (if u > 1234.5 { 7 } else { 9 }) }', loop(SUM)],
  'numbers from outside': [COLLATZ, 'let c = m * 2; for i in 1..n { let s = g(i + c); t = mixed(t, s + c) }'],
  'one function in another': ['fn h(a: int, b: int) -> int { var x = a; var k = 0; while x > b { x = x - b - k % 2; k += 1 }; x + k }\nfn g(a: int) -> int { let u = h(a * 3, 2); let v = h(u + a, 3); u * 100 + v }', loop(SUM)],
  'what one gives, given to it again': [COLLATZ, loop('let s = g(g(i) + 1); t = mixed(t, s)')],
  'twice in one sum': [COLLATZ, loop('let s = g(i) * 1000 - g(i + 5); t = mixed(t, s)')],
  'the second thing it is given calls it too': ['fn g(a: int, b: int) -> int { var x = a * 5 + 3; var k = 0; while x > b { x = x - 1 - k * b; k += 1 }; x + 40 + k }', loop('let s = g(i, g(i + 9, 2)); t = mixed(t, s)')],
  'the first thing it is given calls it too': ['fn g(a: int, b: int) -> int { var x = a * 5 + 3; var k = 0; while x > b { x = x - 1 - k * b; k += 1 }; x + 40 + k }', loop('let s = g(g(i + 9, 2), i); t = mixed(t, s)')],
  'only called sometimes': [COLLATZ, loop('var s = 5; if i % 3 == 1 { s = g(i) } else if i > 20 { let q = g(i + 1); s = q * 2 }; t = mixed(t, s)')],
  'only called if the first is so': [COLLATZ, loop('var s = 0; if i > 5 && g(i) > 9 { s = 1 }; let q = g(i); t = mixed(t, s + q)'), SIZES, false],
  'a function that calls itself': ['', loop('if m > 0 { let s = f(i, m - 1, big); t = mixed(t, s) } else { let q = i * 3; t = mixed(t, q) }'), [[20, 0, 0], [12, 1, 0]], false],
  'a loop in a loop in there': ['fn g(a: int) -> int { var x = a; var k = 0; while x > 0 { var y = x; while y % 2 == 0 && y > 0 { y = y / 2; k += 1 }; x = y - 1; k += 1 }; k }', loop(SUM)],
  'left in the middle': ['fn g(a: int, m: int) -> int { var x = a; var k = 0; while k < 100 { k += 1; if x % 16 == m % 16 { break }; x = (x * 5 + 3) % 65536; if x > 60000 { x = x - 7; break } }; x * 128 + k }', loop('let s = g(i, m); t = mixed(t, s)')],
  'as many rounds as something says': ['fn g(a: int, b: int) -> int { var x = 1; for k in b..a { x = (x * 5 + k) % 65536; if x % 32 == 7 { break } }; x }', loop('let s = g(i, i % 5); t = mixed(t, s)')],
  'a variable outside functions that it reads': ['var base = 3\nfn g(a: int) -> int { var x = a + base; var k = 0; while x != 1 { x = if x % 2 == 0 { x / 2 } else { 3 * x + 1 }; k += 1 }; k + base }', loop('let s = g(i); t += s % 1000')],
  'a variable outside functions that it reads, set afterwards': ['var base = 3\nfn g(a: int) -> int { var x = a + base; var k = 0; while x != 1 { x = if x % 2 == 0 { x / 2 } else { 3 * x + 1 }; k += 1 }; k + base }', loop('let s = g(i); t += s % 1000; base = s % 50'), SIZES, false],
  'a variable outside functions that it reads, set by a call': ['fn g(a: int) -> int { var x = a + seen; var k = 0; while x > 1 { x = if x % 2 == 0 { x / 2 } else { 3 * x + 1 }; k += 1 }; k + seen }', loop(`${SUM}; note(s)`), SIZES, false],
  'one that changes something': ['fn g(a: int) -> int { var x = a; var k = 0; seen += 1; while x != 1 { x = if x % 2 == 0 { x / 2 } else { 3 * x + 1 }; k += 1 }; k + seen }', loop(SUM), SIZES, false],
  'one that prints': ['fn g(a: int) -> int { var x = a; var k = 0; while x != 1 { x = if x % 2 == 0 { x / 2 } else { 3 * x + 1 }; k += 1 }; if k == 7 { print(a) }; k }', loop(SUM), SIZES, false],
  'one that can fail': ['fn g(a: int) -> int <fails> { var x = a; var k = 0; while x != 1 { x = if x % 2 == 0 { x / 2 } else { 3 * x + 1 }; k += 1 }; if k == 7 { fail }; k }', loop('let s = g(i) or 0 - 5; t = mixed(t, s)'), SIZES, false],
  'one that wants something': ['fn g(a: int) -> int requires a != 21 { var x = a; var k = 0; while x != 1 { x = if x % 2 == 0 { x / 2 } else { 3 * x + 1 }; k += 1 }; k }', loop(SUM), [[9, 0, 0], [40, 0, 0]], false],
  'one that promises something': ['fn g(a: int) -> int ensures result < 100 { var x = a; var k = 0; while x != 1 { x = if x % 2 == 0 { x / 2 } else { 3 * x + 1 }; k += 1 }; k }', loop(SUM), [[9, 0, 0], [40, 0, 0]], false],
  'one that leaves early': ['fn g(a: int) -> int { if a % 5 == 2 { return 0 - 1 }; var x = a; var k = 0; while x != 1 { x = if x % 2 == 0 { x / 2 } else { 3 * x + 1 }; k += 1 }; k }', loop(SUM), SIZES, false],
  'a call in the condition of an else if': [COLLATZ, loop('var s = 0; if i % 3 == 1 { s = 1 } else if g(i) > 9 { s = 2 } else { s = i }; t = mixed(t, s)')],
  'one that gets a list': ['fn g(xs: [int], a: int) -> int { var x = a + len(xs); var k = 0; while x != 1 { x = if x % 2 == 0 { x / 2 } else { 3 * x + 1 }; k += 1 }; k }', `let xs = [5, 7, 9]; ${loop('let s = g(xs, i); t = mixed(t, s)')}`, SIZES, false],
  'one that gives back a text': ['fn g(a: int) -> str { var x = a; var k = 0; while x != 1 { x = if x % 2 == 0 { x / 2 } else { 3 * x + 1 }; k += 1 }; str(k) }', loop('let s = len(g(i)); t = mixed(t, s)'), SIZES, false],
  'something else made of what it gives': [`enum Way { Up(by: int), Down }\n${COLLATZ}`, loop('let s = g(i); let w = if s % 2 == 0 { Way.Up(s) } else { Way.Down }; t = mixed(t, match w { Up(by) => { by } Down => { 1 } })')],
  'something else made of it at once': [`enum Side { Left(by: int), Right }\n${COLLATZ}`, loop('let s = g(i); let w = Side.Left(s + 1); t = mixed(t, match w { Left(by) => { by } Right => { 1 } })')],
  'nothing says that every round moves something': ['fn g(a: int) -> int { var x = a; while x > 9 { x = x / 2 + 1 }; x }', loop(SUM)],
  'nothing but counting': ['fn g(a: int, m: int) -> int { var h = 0; var k = 0; while k < m { h = (h + a * k) % 65536; k += 1 }; h }', loop('let s = g(i, m); t = mixed(t, s)'), SIZES, false],
  'dividing by what is no power of 2': ['fn g(a: int) -> int { var x = a; var k = 0; while x > 0 { x = x / 10; k += 1 }; k }', loop('let s = g(i * i); t = mixed(t, s)'), SIZES, false],
  'dividing by a variable': ['fn g(a: int, b: int) -> int { var x = a; var k = 0; while x > 0 && k < 99 { x = x / b or 0; k += 1 }; k }', loop('let s = g(i * i, 2); t = mixed(t, s)'), SIZES, false],
  'dividing by any number, before the loop': [COLLATZ, loop('let s = g(i / 3 + i % 7 + 1); t = mixed(t, s)')],
  'dividing by any number, before the loop, below 0': ['fn g(a: int) -> int { var x = a; var k = 0; while x != 0 && k < 60 { x = x / 2; k += 1 }; k }', loop('let s = g((i * 7 - 90) / 3 + (i * 5 - 80) % 7); t = mixed(t, s)')],
  'print in order': [COLLATZ, loop('let s = g(i); if s % 5 == 0 { print(i, s) }')],
  'a call in what a while asks': ['fn h(a: int) -> int { var x = a; var k = 0; while x > 3 { x = x / 2; k += 1 }; k }', loop('var x = i * 100; var k = 0; while h(x) > 2 { x = x / 4 + k; k += 1 }; t = mixed(t, x + k)'), SIZES, false],
  'a call in what a while asks, and more': ['fn h(a: int) -> int { var x = a; var k = 0; while x > 3 { x = x / 2; k += 1 }; k }', loop('var x = i * 100; var k = 0; while h(x) > 2 && x % 8 != 3 { x = x / 4 + k; k += 1 }; t = mixed(t, x + k)'), SIZES, false],
  'too large, where it may be below 0 too': ['fn g(a: int, b: int) -> int { var x = a; var k = 0; while x < b && x > 0 - 1000000000000000 && k < 30 { x = x * 3 + 1; k += 1 }; k * 1000 + x % 1000 }', loop('let s = g(if i == 13 { 4000000000000000000 } else { i - 5 }, 5000000000000000000); t = mixed(t, s)'), [[13, 0, 0], [14, 0, 0], [20, 0, 0]]],
  'the larger one is what makes it too large': ['fn g(a: int, b: int) -> int { var x = a; var k = 0; while k < 5 || x % 8 == 3 { x = max(x, b) * 4 + k; k += 1; if k > 30 { break } }; k * 1000 + x % 1000 }', loop('let s = g(i, if i == 13 { big } else { 3 }); t = mixed(t, s)'), [[12, 0, '4611686018427387904'], [14, 0, '4611686018427387904'], [20, 0, '4611686018427387904'], [30, 0, 5]]],
  'the smaller one is what makes it too large': ['fn g(a: int, b: int) -> int { var x = 0 - a; var k = 0; while k < 5 || x % 8 == 3 { x = min(x, b) * 4 + k; k += 1; if k > 30 { break } }; k * 1000 + x % 1000 }', loop('let s = g(i, if i == 13 { 0 - big } else { 0 - 3 }); t = mixed(t, s)'), [[12, 0, '4611686018427387904'], [14, 0, '4611686018427387904'], [20, 0, '4611686018427387904'], [30, 0, 5]]],
  'five numbers added up, too large in one of the eight': ['fn g(a: int, b: int, c: int, d: int, e: int) -> int { var x = a; var k = 0; while x % 64 != 7 && k < 90 { x = x + b + c + d + e; k += 1 }; k * 1000 + x % 1000 }', loop('let q = if i == 13 { big } else { 3 }; let s = g(i, q, q, q, q + 1); t = mixed(t, s)'), [[12, 0, '4611686018427387904'], [14, 0, '4611686018427387904'], [20, 0, '4611686018427387904'], [30, 0, 5]]],
  'too large in all eight, and they would never get there': ['fn g(a: int, b: int, c: int, d: int, e: int) -> int { var x = a; var k = 0; while x < 0 - 7 || x > 7 { x = x + b + c + d + e; k += 1 }; k * 1000 + x }', loop('let s = g(i % 8 + 9, big, big, big, big + 1024); t = mixed(t, s)'), [[7, 0, '4611686018427387904'], [12, 0, '4611686018427387904'], [20, 0, '4611686018427387904']]],
  'five numbers added up, that would never get there': ['fn g(a: int, b: int, c: int, d: int, e: int) -> int { var x = a; var k = 0; while x < 0 - 7 || x > 7 { x = x + b + c + d + e; k += 1 }; k * 1000 + x }', loop('let q = if i == 13 { big } else { 0 - 1 }; let s = g(if i == 13 { 9 } else { i * 4 }, q, q, q, q + (if i == 13 { 1024 } else { 0 })); t = mixed(t, s)'), [[12, 0, '4611686018427387904'], [14, 0, '4611686018427387904'], [20, 0, '4611686018427387904']]],
  'the smaller of two that aren\'t whole': ['fn g(a: int) -> int { var x = float(a); var k = 0; while x > 1.5 && k < 50 { x = min(x * 0.7, x - 0.1); k += 1 }; k }', loop(SUM), SIZES, false],
  'stop halfway': [COLLATZ, loop('let s = g(i); if s > 110 { break }; t = mixed(t, s)'), [[60, 0, 0]]],
  'on with the next': [COLLATZ, loop('let s = g(i); if s % 2 == 0 { continue }; t = mixed(t, s)')],
  'from the largest numbers on': ['fn g(a: int, b: int) -> int { var x = b - a; var k = 0; while x > 1 { x = x / 2; k += 1 }; x + k }', 'for i in big - 20..big { let s = g(i, big); t = mixed(t, s) }', [[0, 0, '9223372036854775807'], [0, 0, 5]]],
};
// ---- random ones
const num = () => pick(['0', '1', '2', '3', '5', '7', '16', '255', '1000', '65535', '1048576', '4294967297']);
function E(v, d) {       // a whole number
  if (d <= 0) return rnd(5) ? pick(v.i) : num(); const e = () => E(v, d - 1), small = () => pick(['& 1023', '% 256', '& 65535', '% 4096', '/ 16', '>> 3']);
  return pick([() => `(${e()} ${pick(['+', '-'])} ${e()})`, () => `(${e()} ${pick(['+', '-'])} ${e()})`, () => `(${e()} ${small()})`, () => `(${e()} ${small()})`, () => `(${E(v, 0)} * ${pick(['3', '5', '0 - 3', '17', '1000003', pick(v.i)])})`, () => `(${e()} ${pick(['&', '|', '^'])} ${e()})`,
    () => `(${e()} ${pick(['<<', '>>', '>>>'])} ${rnd(35)})`, () => `(${e()} ${pick(['/', '%'])} ${pick([1, 2, 4, 8, 1024])})`, () => `${pick(['min', 'max'])}(${e()}, ${e()})`, () => `(if ${B(v, d - 1)} { ${e()} } else { ${e()} })`, () => E(v, 0)])();
}
function B(v, d) { return pick([() => `${E(v, d)} ${pick(['<', '<=', '>', '>=', '==', '!='])} ${E(v, d)}`, () => `${E(v, d)} ${pick(['<', '>', '!='])} ${E(v, d)}`, () => `${pick(v.i)} % 2 == ${rnd(2)}`, () => (d > 0 ? `(${B(v, d - 1)} ${pick(['&&', '||'])} ${B(v, d - 1)})` : `${pick(v.i)} != 1`)])(); }
let id = 0;
function stmts(v, d, inLoop) {
  const w = { i: [...v.i], s: [...v.s] }, o = [];
  for (let n = 1 + rnd(3); n; n--) pick([
    () => o.push(`${pick(w.s)} = ${E(w, 2)}`), () => o.push(`${pick(w.s)} = ${E(w, 1)} ${pick(['& 65535', '% 1024', '/ 2'])}`), () => o.push(`${pick(w.s)} ${pick(['+=', '-=', '+=', '*='])} ${E(w, 0)}`), () => { const x = 'l' + id++; o.push(`let ${x} = ${E(w, 2)}`); w.i.push(x); },
    () => o.push(`if ${B(w, 1)} { ${stmts(w, d - 1, false)} }${rnd(2) ? ` else { ${stmts(w, d - 1, false)} }` : ''}`), () => o.push(inLoop ? `if ${B(w, 0)} { break }` : `${pick(w.s)} = ${E(w, 1)}`),
    () => { if (d < 1) return; const k = 'k' + id++; o.push(`var ${k} = 0; while ${k} < ${2 + rnd(4)} && ${B(w, 0)} { ${stmts({ i: [...w.i, k], s: w.s }, d - 1, true)}; ${k} += 1 }`); },
  ])(); return o.join('; ') || `${pick(w.s)} += 1`;
}
function chainFn(name, others) {
  const v = { i: ['a', 'b', 'x', 'y'], s: ['x', 'y'] }, start = { i: ['a', 'b'], s: [] }, first = others.length && rnd(3) === 0 ? `let z = ${pick(others)}(${E(start, 0)}, ${E(start, 0)}); ` : ''; if (first) { v.i.push('z'); start.i.push('z'); }
  return `fn ${name}(a: int, b: int) -> int { ${first}var x = ${E(start, 1)}; var y = ${E(start, rnd(2))}; var k = 0; while ${rnd(4) ? `${B(v, 0)} && ` : ''}k < ${pick([3, 9, 30, 90])} { ${stmts({ i: [...v.i, 'k'], s: v.s }, 2, true)}; k += ${pick([1, 1, 1, 2])} }; ${pick(['x + k', 'k', 'y - x', 'x ^ y', `if ${B(v, 0)} { x } else { y }`])} }`;
}
function randomFn(k) {
  const own = [chainFn(`g${k}`, [])]; if (rnd(3) === 0) own.push(chainFn(`h${k}`, [`g${k}`])); const names = own.map((x) => x.match(/fn (\w+)/)[1]), v = { i: ['i', 'm'], s: [] };
  const arg = (deep = 0) => pick([() => 'i', () => 'i', () => 'm', () => `i * big`, () => `big - i`, () => `i - 9`, () => `(i ^ m)`, () => (deep ? 'i' : call(1))])(), call = (deep) => `${pick(names)}(${arg(deep)}, ${arg(deep)})`;
  const start = pick([() => `let s = ${call()}`, () => `let s = ${call()}`, () => `let s = ${call()} % 1000 + ${call()} % 77`, () => `var s = i; if ${B(v, 0)} { s = ${call()} }`, () => `var s = i; let q = i * 3; ${stmts({ i: ['i', 'm', 's', 'q'], s: ['s'] }, 1, false)}; var j = 0; while j < 20 && ${B({ i: ['s', 'i', 'j'] }, 0)} { ${stmts({ i: ['i', 'm', 's', 'q', 'j'], s: ['s'] }, 1, true)}; j += 1 }`])();
  const rest = pick(['t = mixed(t, s)', 't = mixed(t, s)', 'if s > best { best = s; at = i }', 't = mixed(t, s); note(s)', 'if s % 9 == 4 { continue }; t = mixed(t, s)', 't = mixed(t, s); if s % 31 == 7 { break }', 'if s % 7 == 0 { print(i, s) }; t = mixed(t, s)']);
  return [own.join('\n'), loop(`${start}; ${rest}`, pick(['0', '1', 'm']))];
}
const fnOf = (k, [fns, body]) => `${fns.replace(/\b([gh])\b(?=\()/g, `$1_${k}`).replace(/\bbase\b/g, `base_${k}`)}\nfn f${k}(n: int, m: int, big: int) -> int { var t = 0; var best = 0; var at = 0; ${body.replace(/\b([gh])\b(?=\()/g, `$1_${k}`).replace(/\bbase\b/g, `base_${k}`).replace(/\bf\(/g, `f${k}(`)}; t * 7 + at * 1000 + best }\n`;
const STEP = 100, callsOf = (k, sizes) => sizes.map((s, j) => `if which == ${k * STEP + j} { let r = f${k}(${s.join(', ')}); print("${k}/${j}", r, seen) }\n`).join('');
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chains-')), exe = path.join(dir, 'p'); let bad = 0, wide = 0, runs = 0, stops = 0, dropped = 0, blind = 0, programs = 0;
  async function check(list, what) {        // [[name, functions, loop, sizes, side by side or not], ...]
    const good = list.filter((x) => { const e = S.compile(HEAD + fnOf(0, [x[1], x[2]]), { wasm: false }).errors; if (e.length) { dropped++; if (process.env.WHY || x[0]) console.log(`not a program (${x[0]}): ${e[0].message}\n${fnOf(0, [x[1], x[2]])}`); } return !e.length; });
    const src = HEAD + good.map((x, k) => fnOf(k, [x[1], x[2]]) + callsOf(k, x[3])).join(''), c = S.compile(src, { wasm: false }), rep = S.nativeReport(c.ast); programs++; if (c.errors.length) { bad++; console.log(`not a program (${what}): ${c.errors[0].message}`); return; }
    const file = path.join(dir, 'prog.spr'), keep = () => { const to = `/tmp/chains_bad${bad}.spr`; fs.writeFileSync(to, src); return to; }; fs.writeFileSync(file, src); if (!rep.ok) { bad++; console.log(`not native (${what}): ${rep.reason}, ${keep()}`); return; }
    for (const [k, x] of good.entries()) {      // is it done side by side?
      const a = rep.ir.indexOf(`@sprout.f${k}(`, rep.ir.indexOf(`define internal i64 @sprout.f${k}(`)), ir = rep.ir.slice(a, rep.ir.indexOf('\n}', a)), is = /^lanes\.body\d+:/m.test(ir); if (is) wide++;
      if (x[4] !== undefined && is !== x[4]) { blind++; console.log(`${x[0]}: ${is ? 'done side by side' : 'not done side by side'}, that tests something else`); } if (process.env.WHY && !is) console.log(`one by one: ${x[0] || k}`);
    }
    buildNative(S, rep, exe, { portable: programs % 2 === 0 }); const run = new Function('$out', '$host', '$fs', c.js);
    for (const [k, x] of good.entries()) for (const j of x[3].keys()) {
      const id = k * STEP + j, L = []; let stop = ''; const bytes = new TextEncoder().encode(String(id));
      try { await run((s) => L.push(s), { $tooLong() { throw new Error('too long'); } }, { read: () => bytes, write() {}, exists: () => true }); } catch (e) { stop = String(e.message || e); }
      fs.writeFileSync(path.join(dir, 'which'), String(id)); const r = cp.spawnSync(exe, { cwd: dir, encoding: 'utf8', timeout: 20000 }); runs++; if (stop) stops++;
      const want = L.join('\n').trim() + '|' + stop.replace(/ with \w+ = .*/, ''), got = r.stdout.trim() + '|' + r.stderr.trim();      // (a contract that doesn't hold: only JavaScript says with which numbers)
      if (want !== got && bad++ < 4) console.log(`WRONG (${x[0] || what}, sizes ${x[3][j].join(' ')}): JavaScript says ${want.slice(-200)}\n  native says ${got.slice(-200)} ${r.signal || ''}\n${fnOf(k, [x[1], x[2]])}  ${keep()}, which = ${id}`);
    }
  }
  const all = Object.entries(CASES).filter(([n]) => !process.env.ONLY || n.includes(process.env.ONLY)).map(([n, [f, l, z = SIZES, is = true]]) => [n, f, l, z, is]);
  for (let i = 0; i < all.length; i += 16) await check(all.slice(i, i + 16), 'cases');
  if (blind) bad += blind;
  for (let p = 0; p < N; p++) await check(Array.from({ length: 12 }, (_, k) => { const [f, l] = randomFn(k); return ['', f, l, Array.from({ length: 6 }, () => [pick([0, 5, 8, 9, 17, 30, 64]), rnd(20), pick([1, 3, 1000, 2 ** 31 - 1, 2 ** 40 + 3, '4611686018427387000'])])]; }), `program ${p}, seed ${process.argv[3] || 1}`);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`chains: ${all.length} cases and ${N} programs, ${wide} loops done 8 rounds side by side, ${runs} calls (${stops} stop), ${dropped} not programs, ${bad} wrong`); process.exit(bad ? 1 : 0);
})();
