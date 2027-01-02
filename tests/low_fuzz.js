// Bit operations look at the low 32 bits of a whole number and at nothing else, so what only goes into them is worked out in 32 bits (`low` in
// wasm.js and llvm.js), 32 bits turned round are one instruction (`turned`), and a shift whose copies of the sign are masked away needs none.
// Variables that always fit in 32 bits, and are used where that's enough, are kept in 32 bits in WebAssembly (`wordVars` in wasm.js).
// Every backend must give the same answers as JavaScript, which works with whole numbers of any size, and stop where it does.
//   node tests/low_fuzz.js [programs] [seed]        (each program holds 8 functions, each called 14 times; count 0: only the cases)
// NATIVE=0 leaves native out; SPROUT=folder tests the compiler in another folder; ONLY=text picks cases by name.
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), home = path.resolve(process.env.SPROUT || path.join(__dirname, '..'));
const S = require(path.join(home, 'src/load.js')), { buildNative } = require(path.join(home, 'src/native.js'));
const N = +(process.argv[2] || 40); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)];
// One function for each thing that has to hold: [what it gives for a, b, c and k, in how many places of its own WebAssembly sees that 32 bits are turned round (default: none),
// and how many of its variables are kept in 32 bits there (default: not looked at)].
const HEAD = `struct P { x: int, y: int }
struct Q { p: P, n: int }
fn turn(x: int, k: int) -> int { ((x >> k) & ((1 << (32 - k)) - 1)) | (x << (32 - k)) }
fn left(x: int, k: int) -> int { (x << k) | ((x >> (32 - k)) & ((1 << k) - 1)) }
fn bits(x: int) -> int { var n = x & 65535; var r = 0; while n != 0 { n = n & (n - 1); r += 1 }; r }
fn mixed(h: int, x: int) -> int { let m = (h ^ x) & -1; let n = m >> 3; (m << 5) ^ n }
fn odd(x: int) -> int <fails> { let y = x & 255; if (y & 1) == 0 { fail }; y ^ 3 }
`;
const CASES = {
  'to the right, by a variable': ['((a >> k) & ((1 << (32 - k)) - 1)) | (a << (32 - k))', 1],
  'to the left, by a variable': ['(a << k) | ((a >> (32 - k)) & ((1 << k) - 1))', 1],
  'by a number': ['((a >> 7) & 33554431) | (a << 25)', 1],
  'by a number, the other way round': ['(a << 9) | (511 & (a >> 23))', 1],
  'by a number, with the mask worked out': ['(a << 9) | ((a >> 23) & ((1 << 9) - 1))', 1],
  'by 1, and by 31': ['((a << 1) | ((a >> 31) & 1)) ^ ((b << 31) | ((b >> 1) & 2147483647))', 2],
  'with ^ in place of |': ['(a << k) ^ (((1 << k) - 1) & (a >> (32 - k)))', 1],
  'with + in place of |, where only bits are looked at': ['((a << k) + ((a >> (32 - k)) & ((1 << k) - 1))) & c', 1],
  'with + in place of |, all of it': ['(a << k) + ((a >> (32 - k)) & ((1 << k) - 1))'],
  'in a function': ['turn(a, k) + left(b, k)'],
  'in a function, by numbers': ['turn(a, 7) ^ turn(a, 18) ^ left(b, 3) ^ turn(c, 0)'],
  'a field': ['let p = P { x: a, y: b }; ((p.x >> k) & ((1 << (32 - k)) - 1)) | (p.x << (32 - k))', 1],
  'a field in a field': ['let q = Q { p: P { x: a, y: b }, n: k }; (q.p.y << q.n) | ((q.p.y >> (32 - q.n)) & ((1 << q.n) - 1))', 1],
  'two different fields': ['let p = P { x: a, y: b }; ((p.x >> k) & ((1 << (32 - k)) - 1)) | (p.y << (32 - k))'],
  'a mask with a one too few': ['((a >> 7) & 16777215) | (a << 25)'],
  'a mask with a one too many': ['((a >> 7) & 67108863) | (a << 25)'],
  'a mask that is one more': ['((a >> 7) & 33554432) | (a << 25)'],
  'two different numbers': ['((a >> 7) & 33554431) | (b << 25)'],
  '31 in all': ['((a >> 7) & 16777215) | (a << 24)'],
  '33 in all': ['((a >> 8) & 33554431) | (a << 25)'],
  'by 0, and by 32': ['((a >> 0) & 4294967295) | (a << 32)'],
  'by 40, and by -8': ['((a >> 40) & 16777215) | (a << -8)'],
  'by two variables': ['((a >> k) & ((1 << (32 - k)) - 1)) | (a << (32 - c))'],
  'a mask of another variable': ['((a >> k) & ((1 << (32 - c)) - 1)) | (a << (32 - k))'],
  'a mask of the wrong side': ['((a >> k) & ((1 << k) - 1)) | (a << (32 - k))'],
  'a mask of twos': ['((a >> k) & ((2 << (32 - k)) - 1)) | (a << (32 - k))'],
  'a mask with 2 off': ['((a >> k) & ((1 << (32 - k)) - 2)) | (a << (32 - k))'],
  '33 less a variable': ['((a >> k) & ((1 << (33 - k)) - 1)) | (a << (33 - k))'],
  'without a mask': ['(a >> k) | (a << (32 - k))'],
  '31 less a variable': ['(a << k) | ((a >> (31 - k)) & ((1 << k) - 1))'],
  '32 less another variable': ['(a << k) | ((a >> (32 - c)) & ((1 << k) - 1))'],
  'the same field of two things': ['let p = P { x: a, y: b }; let q = P { x: b, y: a }; ((p.x >> k) & ((1 << (32 - k)) - 1)) | (q.x << (32 - k))'],
  'times, in place of a shift': ['(a << 3) | (7 & (a * 29))'],
  'added to, in place of a shift': ['(a << 3) | (7 & (a + 29))'],
  'divided, in place of a shift': ['(a << 3) | (7 & (a / 29))'],
  'the other shift the same way': ['(a << 3) | (7 & (a << 29))'],
  'both to the left': ['((a << k) & ((1 << (32 - k)) - 1)) | (a << (32 - k))'],
  '& in place of |': ['((a >> k) & ((1 << (32 - k)) - 1)) & (a << (32 - k))'],
  '| in place of &': ['((a >> k) | ((1 << (32 - k)) - 1)) | (a << (32 - k))'],
  '- in place of |': ['(a << k) - ((a >> (32 - k)) & ((1 << k) - 1))'],
  'a shift without its sign': ['((a >> 5) & 134217727) * 3 + ((a >> 1) & 2147483647) + ((a >> 31) & 1)'],
  'a shift with a little of its sign': ['((a >> 5) & 268435455) * 3 + ((a >> 1) & 4294967295) + ((a >> 31) & 3)'],
  'a shift by 0, or by 32': ['((a >> 0) & 4294967295) + ((b >> 32) & 0) + ((a >> 33) & 2147483647)'],
  'filled with zeros': ['(a >>> 5) * 3 + (b >>> 31) + (c >>> 1)'],
  'filled with zeros, by anything': ['(a >>> k) ^ (b >>> (k + 1)) + (c >>> -k)'],
  'filled with zeros, by 0 and by 32: what 32 bits are without a sign': ['(a >>> 0) * 1000 + (b >>> 32) % 1000 + (c >>> 64) / 1000000'],
  'filled with zeros, and compared': ['(if a >>> 0 > b >>> 0 { 1 } else { 0 }) + (if a >>> 31 == 1 { 2 } else { 0 }) + (if (c >>> k) < 16 { 4 } else { 0 }) + (if (b >>> 1) >= (a >>> 1) { 8 } else { 0 })'],
  'filled with zeros, and kept': ['let x = a >>> 0; let y = b >>> 1; let z = c >>> 20; var w = a & 255; w = w ^ (x >>> 24); (x ^ y) + z * 3 + (x >>> 16) + (y >>> 16) + x / 7 + w', 0, 3],
  'filled with zeros, in one another': ['((a >>> 3) >>> 4) + (a >>> 3 >> 4) + ((a >> 3) >>> 4) + ((a << 3) >>> 4) + ((a >>> 0) >> 0) + -(b >>> 9)'],
  'filled with zeros, as a float, and as text': ['floor(float(a >>> 0) / 4294967295.0 * 1000.0) * 100 + len(str(b >>> 0)) + floor(float(c >>> 8) * 0.25)'],
  'filled with zeros, where in a list': ['let xs = [a, b, c, 4, 5, 6, 7, 8]; ((xs[a >>> 29] or 1) ^ (xs[b >>> 28] or 2) ^ (xs[c >>> 0] or 3)) & 65535'],
  'filled with zeros, one of two': ['var x = a & -1; for i in 0..(k & 15) { if (x & 1) == 1 { x = (x >>> 1) ^ -306674912 } else { x = x >>> 1 } }; x >>> 0'],
  'filled with zeros, right at the limits': ['let x = a >>> 1; let y = b >>> 33; let z = ((c & 127) | 896) >>> 1; (if x * 2 > 5 { 1 } else { 0 }) + (if y * 2 > 5 { 2 } else { 0 }) + (if z * 8421504 > 5 { 4 } else { 0 }) + ((x ^ y ^ z) & 1016)', 0, 2],
  'turned round without a mask': ['(a << 7) | (a >>> 25)', 1],
  'turned round without a mask, the other way round': ['(b >>> 3) | (b << 29)', 1],
  'turned round without a mask, with ^ and +': ['((a << 9) ^ (a >>> 23)) + (((b << 1) + (b >>> 31)) & -1)', 2],
  'turned round without a mask, by a variable': ['(a << k) | (a >>> (32 - k))', 1],
  'turned round without a mask, by a variable, to the right': ['(a >>> k) | (a << (32 - k))', 1],
  'without a mask, by a variable that may be 0, with ^': ['(a << k) ^ (a >>> (32 - k))'],
  'without a mask, 33 in all': ['(a << 8) | (a >>> 25)'],
  'without a mask, two different numbers': ['(a << 7) | (b >>> 25)'],
  'without a mask, by 0 and by 32': ['(a << 0) | (a >>> 32)'],
  // variables of which only the lowest 32 bits count
  'a product that only bits look at': ['let n = wrap_mul(a, 1274126177); n ^ (n >>> 16)', 0, 1],
  'one after the other': ['let x = wrap_add(wrap_mul(a, 374761393), wrap_mul(b, 668265263)); let y = wrap_mul(x ^ (x >>> 13), 1274126177); let z = wrap_sub(y, x); (y ^ (y >>> 16) ^ z) >>> 0', 0, 3],
  'one that changes': ['var h = 2166136261; for i in 0..(k & 15) { h = wrap_mul(h ^ ((a >> i) & 255), 16777619) }; h >>> 0'],
  'one that is looked at in full once': ['let n = wrap_mul(a, 1274126177); (n ^ (n >>> 16)) & 1023 + (if n > b { 1 } else { 0 })'],
  'one that goes into another that is looked at in full': ['let n = wrap_mul(a, 77); let m = wrap_mul(n, 99); (n & 255) + m % 1000'],
  'one that goes into another by itself': ['let n = wrap_mul(a, 77); let m = n; var o = 5; o = m; (n & 255) + (o & 1023)'],
  'one that goes into another by itself, in full': ['let n = wrap_mul(a, 77); let m = n; (n & 255) + m % 1000'],
  'one that is added to': ['var n = wrap_mul(a % 1000003, 1274126177); n += 5; n & 1023'],
  'one that is added to, maybe too much': ['var n = wrap_mul(a, 1274126177); n *= 1000003; n & 1023'],
  'one that is divided, and what is left of it': ['var n = wrap_mul(a % 1000003, 77777777); n = n / 3; var m = wrap_mul(b % 1000003, 77777777); m = m % 1000003; (n & 1023) + (m & 1023)'],
  'one that goes into another later, in full': ['let n = wrap_mul(a % 1000003, 77777777); var o = 5; if k > 3 { o = n }; (n & 255) + o % 1000'],
  'one that a function looks at in full': ['let n = wrap_mul(a % 1000003, 77777777); let m = wrap_mul(b % 1000003, 77777777); (min(n, 1000) & 255) + (max(m, 7) >>> 3)'],
  'one that sometimes is something else': ['var n = b; if a > 0 { n = wrap_mul(a, 1274126177) } else if a < -5 { n = wrap_add(a, b) }; n >>> 7'],
  'one in a list': ['let n = wrap_mul(a % 1000003, 65537); let xs = [n, 5]; (xs[0] or 1) % 1000 + (n & 7)'],
  'one that is handed on': ['let n = wrap_mul(a % 1000003, 65537); turn(n, 3) + mixed(n, 5) % 1000'],
  'one that is given back': ['let n = wrap_mul(a, 77); if (n & 1) == 1 { return n }; n & 255'],
  'one as a place': ['let xs = [3, 4, 5, 6]; let n = wrap_mul(a, 77); (xs[n & 3] or 1) + (xs[n] or 2)'],
  'one that a failure undoes': ['var n = wrap_mul(a, 77); try { n = wrap_mul(n, 99); if (n & 3) == 1 { fail } } else { n = wrap_add(n, 1) }; n & 65535'],
  'sums that only bits look at': ['(a + b + c) & 65535'],
  'sums that are looked at in full': ['(a % 1000003 + b % 1000003 * 4097) + ((a % 1000003 + b % 1000003 * 4097) & 255)'],
  'products': ['((a & 1048575) * (b & 1048575) + (c & 65535) * -3) ^ k'],
  'products that may be too large': ['(a * b) & 255'],
  'sums that may be too large': ['(a + b - c * 3) | 1'],
  'the other sign': ['(-a & 255) ^ (-(a + b) >> 3) ^ -(a % 77)'],
  'shifts by anything': ['(a << b) ^ (c >> (a + k)) ^ (1 << (k - 40))'],
  'numbers beyond 32 bits': ['(a & 4294967295) ^ (b | 1099511627776) ^ (c & 9007199254740991) ^ (a & -4294967296)'],
  'which of two': ['(if a < b { a + 1 } else { b * 2 + k }) & c'],
  'what is left, and how often': ['((a % 4096) ^ (b / 16)) + ((a / 3) & 1023) - ((a & 31) % 7)'],
  'compared': ['(if (a & 1) == 1 { 1 } else { 0 }) + (if (a ^ b) < 0 { 2 } else { 0 }) + (if (a & 255) == (b & 255) { 4 } else { 0 }) + (if (a | b) >= (c << 3) { 8 } else { 0 }) + (if (a & c) != b { 16 } else { 0 })'],
  'out of a list': ['let xs = [a, b, c, -1, 4294967295, k]; ((xs[k & 3] or 7) + (xs[4] or 0)) & (xs[(a >> 2) & 1] or 9)'],
  'where in a list': ['let xs = [a, b, c, -1, 5, k, 8, 9]; (xs[a & 7] or 1) % 1000 + (xs[(b >> 3) & 7] or 2) % 1000 * 1000'],
  'as a float, and as text': ['let u = float(a & c) * 0.5 + float((a ^ b) >> 1); len(str(a | b)) * 100 + (if u < 0.0 { 1 } else { 0 })'],
  'as many rounds': ['var h = c; for i in (a & 3)..(b & 63) { h = (turn(h + i, i) ^ (h * 5)) % 1000003 }; h', 1],
  'a hash': ['var h = 2166136261; for i in 0..(k & 15) { h = ((h ^ ((a >> i) & 255)) * 16777619) & -1 }; h'],
  'a hash of 64 bits, wrapped': ['var h = a; for i in 0..(k & 15) { h = wrap_add(wrap_mul(h, 1099511628211), b >> i) & 281474976710655 }; h & c'],
  'wrapped, and all of it handed back': ['wrap_add(wrap_mul(a, 1000003), b)'],
  'wrapped, less something': ['wrap_sub(wrap_mul(a, c), b)'],
  'wrapped, and compared': ['(if wrap_mul(a, b) > c { 1 } else { 0 }) + (if wrap_sub(a, b) < k { 2 } else { 0 }) + (if wrap_add(a, b) == wrap_add(b, a) { 4 } else { 0 })'],
  'wrapped, and divided': ['wrap_mul(a, b | 1) / 1000 % 1000 + wrap_mul(b, 99991) % 77'],
  'wrapped, and then as a float, and as text': ['int(float(wrap_mul(a, 4097)) * 0.001 % 1000.0) + len(str(wrap_mul(b, 65537)))'],
  'wrapped, and kept': ['var h = a; for i in 0..(k & 7) { h = wrap_mul(h, 31); h = wrap_add(h, b & 255) }; h'],
  'wrapped, and small': ['wrap_mul(a & 65535, b & 65535) + wrap_add(a % 1000, 7) - wrap_sub(b % 1000, c % 1000)'],
  'one round of a hash': ['var x = a & -1; var y = b & -1; var z = c & -1; for i in 0..(k & 31) { let s = turn(x, 6) ^ turn(x, 11) ^ turn(x, 25); let t = z + s + ((x & y) ^ ((x ^ -1) & z)) + i * 1116352408; z = y; y = x; x = (t + a) & -1 }; x ^ y ^ z', 3],
  'a random number, step by step': ['var s = (a & 2147483647) + 1; for i in 0..(k & 15) { s = s ^ (s << 13); s = s ^ ((s >> 17) & 32767); s = s ^ (s << 5) }; s'],
  'in a condition that goes on': ['var n = a & 1048575; var r = 0; while n != 0 { n = n & (n - 1); r += 1 }; r'],
  'after something was undone': ['var x = a & 255; let r = try { x = (x + b) ^ c; if (x & 1) == 1 { fail }; x } else { x * 1000 }; r + x'],
  // variables in 32 bits
  'kept in 32 bits': ['var x = a & -1; x = x ^ (x << 5); x = x ^ (b & 255); x', 0, 1],
  'below 0, and then as all of it': ['let x = a ^ b; let y = (x >> 3) ^ x; y * 1000003 + (y & 7)', 0, 2],
  'right at the limits': ['let x = (a & 1) * 4294967295 - 2147483648; let y = (b & 1) * -4294967295 + 2147483647; (x ^ y) + (x & 3) + (y & 3) + (if x > y { 1 } else { 0 }) + (if x == y { 2 } else { 0 })', 0, 2],
  'one beyond the limit': ['let x = (a & 1) * 4294967296 - 2147483648; let y = (b & 1) * -4294967296 + 2147483647; (x ^ y) + (x & 3) + (y & 3) + (if x > y { 1 } else { 0 }) + (if x == y { 2 } else { 0 })', 0, 0],
  'only ever as all of it': ['let x = a & -1; x * 3 + x / 7 + x % 11', 0, 0],
  'compared with others in 32 bits': ['let x = a & -1; let y = b & -1; let z = c & 255; (if x < y { 1 } else { 0 }) + (if x <= z { 2 } else { 0 }) + (if y > z { 4 } else { 0 }) + (if y >= x { 8 } else { 0 }) + (if x == y { 16 } else { 0 }) + (if x != z { 32 } else { 0 }) + (if x < -5 { 64 } else { 0 })', 0, 3],
  'compared with larger ones': ['let x = a & -1; let y = (x ^ 5) & 255; (if x < c { 1 } else { 0 }) + (if x == b { 2 } else { 0 }) + (if x > -4294967296 { 4 } else { 0 }) + (if x >= 4294967296 { 8 } else { 0 }) + (if y != a { 16 } else { 0 }) + ((x ^ y) & 7) + ((x << 3) & 56) + ((x >> 9) & 7)', 0, 2],
  'sums that fit, compared': ['let x = a & 65535; let y = b & 65535; (if x + y < 65536 { 1 } else { 0 }) + (if x - y < 0 { 2 } else { 0 }) + (if x * 3 > y * 5 { 4 } else { 0 }) + (if x + 1 == y { 8 } else { 0 })', 0, 2],
  'sums that do not fit, compared': ['let x = a & 2147483647; let y = b & 2147483647; (if x + y < 65536 { 1 } else { 0 }) + (if -x - y < 5 { 2 } else { 0 }) + (if x * 3 > y { 4 } else { 0 }) + ((x ^ y) & 1016) + ((x | y) & 7) + ((x & y) & 96) + ((x ^ y ^ 5) & 384) + ((x << 1 ^ y >> 2) & 3072)', 0, 2],
  'products': ['let x = a & 65535; let y = b & 65535; let z = c & 32767; ((x * y) & 255) + (if x * z > y { 1 } else { 0 }) + ((x ^ y ^ z) & 7) + x * y', 0, 3],
  'a place in a list, also below 0': ['let xs = [a, b, c, 7, 8]; let i = (a & 15) - 6; let j = i ^ 1; ((xs[i] or 9) ^ (xs[j] or 5)) & 1048575', 0, 2],
  'a place far outside a list': ['let xs = [a, b, c, 7, 8]; let i = a & -1; let j = b | -2147483648; ((xs[i] or 9) ^ (xs[j] or 5)) & 1048575', 0, 2],
  'where in a list something goes': ['let xs = [a, b, c, 7, 8]; let i = (a & 7) - 1; try { xs[i] = i } else { }; try { xs[i ^ 2] += i ^ b } else { }; ((xs[0] or 1) ^ (xs[1] or 2) ^ (xs[2] or 3) ^ (xs[3] or 4) ^ (xs[4] or 5)) & -1', 0, 1],
  'put in a list, and back': ['let xs = [1, 2, 3]; let x = a ^ c; try { xs[1] = x; xs[2] = x + 1 } else { }; let y = (xs[1] or 0) & -1; (xs[2] or 0) - y + (x ^ y) + ((x >> 3) & 77)', 0, 2],
  'in a struct': ['let x = a ^ b; let p = P { x: x, y: x & 15 }; let y = p.x & 1023; p.x + p.y * 3 + (y ^ x)', 0, 2],
  'handed on, and given back': ['let x = a ^ b; let y = turn(x, 7) & 65535; bits(y) * 65536 + (mixed(x, y) & 65535) + mixed(a, x)'],
  'functions in place of their calls': ['var h = a & -1; for i in 0..(k & 7) { h = mixed(h, b >> i) }; h'],
  'a float, and a text': ['let x = a ^ b; let y = x & 255; floor(float(x) * 0.5) * 7 + len(str(x)) + floor(float(y) * 0.25) + ((x ^ y) & 3)', 0, 2],
  'divided, and what is left': ['let x = a & -1; let y = (b & 1023) + 1; x / 16 + x % 1000 + (x / y or 1) + (x % y or 2) + ((x ^ y) & 7) + ((x & y) << 3) + ((x | y) & 56) + ((x >> 5) ^ 9)', 0, 2],
  'counted up': ['var i = 0; var h = a & -1; while i < 40 { h = h ^ (i << (h & 7)); i += 3 }; h + i'],
  'changed by nothing much': ['var x = a & 255; var y = b & -1; x += c & 0; y -= c % 1; x *= 1; y = y ^ x; y += 0; x = (x ^ y) & 1023; x -= c & 0; x ^ y', 0, 2],
  'counted down': ['var i = 40; var h = a & -1; while i > 0 { h = h ^ (i << (h & 7)); i -= 3 }; h + i'],
  'one of two': ['let x = a & -1; let y = b & 255; let z = if (x & 4) == 4 { x ^ 1 } else { y }; let w = if a < b { z } else { x }; (z ^ w) + (z & 3)'],
  'one of two, both worked out': ['var x = a & 255; for i in 0..(k & 15) { if (x & 1) == 1 { x = (x >> 1) ^ 140 } else { x = x >> 1 } }; x', 0, 1],
  'in place of a failure': ['let xs = [a, b, c]; let x = (xs[k & 3] or 9) & 1023; let y = odd(a) or (b & 255); let z = (odd(b) or odd(c)) or 77; (x ^ y) + (y << 3) + (z ^ x) + (z & 15)'],
  'undone': ['var x = a & 255; var y = b & 255; try { x = x ^ y; y = y ^ 85; if ((x ^ c) & 1) == 1 { fail }; x = x ^ 512 } else { y = y ^ 1024 }; (x ^ y) * 4096 + (x & y)'],
  'undone in a condition': ['var x = a & 255; if let y = try { x = x ^ 7; odd(b) } else { x = x ^ 11; odd(c) or -1 } { x = x ^ (y & 1023) }; x * 3 + (x & 9)'],
  'undone, one in the other': ['var x = a & 255; var r = 0; for i in 0..5 { try { x = (x ^ (b >> i)) & 1023; try { x = x ^ 1; if (x & 6) == 2 { fail } } else { r += x & 3 }; if (x & 9) == 9 { fail } } else { x = x ^ i; r += 100 } }; r * 1024 + (x ^ 5)'],
  'left with return, break and continue': ['var x = a & -1; var n = 0; for i in 0..20 { x = x ^ (x << 1) ^ i; if (x & 7) == 3 { continue }; if (x & 31) == 9 { break }; if (x & 1023) == 77 { return x }; n += x & 15 }; n * 4 + (x & 3)'],
  'in loops in loops': ['var h = a & -1; var t = 0; for i in 0..(k & 7) + 2 { let r = (h >> i) & 255; for j in 0..5 { h = h ^ (r << j); t = (t + (h & 255)) & 65535 }; h = h ^ t }; h + t'],
  'sums over a list': ['let xs = [a, b, c, -1, k, 5, 6, 7, 8, 9, 10, 11]; var h = 0; var m = 0; for x in xs { h = h ^ x; m = m | (x & 4095) }; for i in 0..len(xs) { h = h ^ ((xs[i] or 0) >> 3) }; h + m', 0, 2],
  'letters': ['let s = str(a) + ":" + str(b); var h = 5381; for i in 0..len(s) { let c = code(s[i]) or 0; h = ((h << 5) ^ h ^ c) & -1 }; h'],
  'bytes': ['let u = bytes_of(str(a) + ":" + str(b)); var h = 5381; for c in u { let d = c ^ 32; h = ((h << 5) ^ h ^ d) & -1 }; let i = (k & 31) - 3; h ^ (u[i] or 77) ^ (u[i + 1] or 5)'],
  'into bytes': ['let u = new_bytes(9); let x = a & -1; for i in 0..4 { try { u[i] = x >> (i * 8); u[8 - i] = x + i } else { } }; var t = 0; for c in u { t = (t * 31 + c) % 1000003 }; t'],
  'set by a function': ['var p = P { x: a & -1, y: 3 }; p.x = turn(p.x, k) + 1; p.y = (p.x + p.y) & 1023; p.x ^ p.y'],
};
// ---- random ones
const NUM = () => pick(['0', '1', '2', '3', '7', '13', '31', '32', '255', '65535', '1048576', '16777619', '2147483647', '2147483648', '4294967295', '4294967296', '1099511627775', '-1', '-2', '-255', '-65536', '-2147483648']);
const COUNT = () => pick(['1', '3', '7', '13', '17', '25', '31', '0', '32', '33', '-3', 'k', 'k', '(32 - k)', '(k + 1)']);
const ONES = [1, 2, 4, 7, 8, 9, 15, 16, 17, 24, 25, 30, 31];
function round(v, d) {       // 32 bits turned round, or nearly
  const x = pick(v.i), y = rnd(6) ? x : pick(v.i), n = pick(ONES), m = rnd(6) ? n : pick(ONES), f = rnd(6) ? 32 : pick([31, 33]), o = pick(['|', '|', '|', '^', '+']);
  return pick([() => `${pick(['turn', 'left'])}(${E(v, d - 1)}, ${COUNT()})`, () => `(((${x} >> ${n}) & ${2 ** (32 - m) - 1}) ${o} (${y} << ${f - n}))`, () => `((${x} << ${n}) ${o} (${2 ** m - 1} & (${y} >> ${f - n})))`,
    () => `(((${x} >> k) & ((1 << (${f} - k)) - 1)) ${o} (${y} << (32 - k)))`, () => `((${x} << k) ${o} ((${y} >> (32 - k)) & ((1 << k) - ${rnd(6) ? 1 : 2})))`, () => `((${x} >> ${n}) & ${2 ** (32 - m) - 1})`,
    () => `((${x} << ${n}) ${o} (${y} >>> ${f - n}))`, () => `((${x} ${rnd(2) ? '<<' : '>>>'} k) ${o} (${y} ${rnd(2) ? '>>>' : '<<'} (${f} - k)))`])();
}
function E(v, d) {
  if (d <= 0) return rnd(4) ? pick(v.i) : NUM(); const e = () => E(v, d - 1), small = () => `(${e()} ${pick(['& 1023', '% 1000', '& 65535', '% 4096', '& 1048575'])})`;
  return pick([() => `(${e()} ${pick(['&', '|', '^'])} ${e()})`, () => `(${e()} ${pick(['&', '|', '^'])} ${e()})`, () => `(${e()} ${pick(['<<', '>>', '>>>'])} ${COUNT()})`, () => `(${e()} ${pick(['<<', '>>', '>>>'])} ${rnd(32)})`, () => round(v, d), () => round(v, d),
    () => `((${e()} ${pick(['+', '-'])} ${e()}) & ${pick([-1, 255, 65535, 4294967295, 2147483647])})`, () => `(${small()} ${pick(['+', '-', '*'])} ${small()})`, () => `(${small()} * ${pick(['31', '16807', '-3', '1000003'])} + ${small()})`, () => `((${e()} & -1) * ${pick([3, 5, 31, 33, 16777619])} ${pick(['&', '^', '|'])} ${e()})`,
    () => `((${e()} >> ${rnd(32)}) & ${pick([1, 3, 7, 255])})`, () => `(-${small()})`, () => `(if ${B(v, d - 1)} { ${e()} } else { ${e()} })`, () => `(${e()} ${pick(['/', '%'])} ${pick([2, 3, 16, 1000, 65536, 4294967296])})`, () => `(xs[${e()} & 7] or ${pick(v.i)})`, () => `${pick(['min', 'max'])}(${e()}, ${e()})`,
    () => `(${pick(['wrap_add', 'wrap_sub', 'wrap_mul'])}(${e()}, ${e()})${pick([' & -1', ' & 65535', ' & 281474976710655', ' % 1000003', ''])})`, () => E(v, 0)])();
}
function B(v, d) { return pick([() => `(${E(v, d)} & ${pick([1, 2, 255, 2147483648])}) ${pick(['==', '!='])} 0`, () => `${E(v, d)} ${pick(['<', '<=', '>', '>=', '==', '!='])} ${E(v, d)}`, () => `(${E(v, 0)} ^ ${E(v, 0)}) ${pick(['<', '>='])} ${pick(['0', '1', pick(v.i)])}`])(); }
let id = 0;
function stmts(v, deep) {
  const w = { i: [...v.i], s: [...v.s] }, o = [], fit = (t) => pick([`(${t}) & -1`, `(${t}) & -1`, `(${t}) % 1000003`, `(${t}) ^ ${pick(v.i)}`, `(${t}) >>> ${rnd(3)}`]), wrap = () => `${pick(['wrap_mul', 'wrap_mul', 'wrap_add', 'wrap_sub'])}(${E(w, 1)}, ${rnd(2) ? E(w, 1) : pick(['1274126177', '374761393', '16777619', '-1640531535'])})`;
  for (let n = 1 + rnd(3); n; n--) pick([
    () => o.push(`${pick(w.s)} = ${fit(E(w, 2))}`), () => o.push(`${pick(w.s)} = ${fit(E(w, 2))}`), () => { const x = 'l' + id++; o.push(`let ${x} = ${E(w, 2)}`); w.i.push(x); }, () => { const x = 'l' + id++; o.push(`let ${x} = ${pick(w.s)} % 1000003 + (${E(w, 1)} & 65535) + (${E(w, 1)} & 4095) * 7`); w.i.push(x, x); },
    () => { const x = 'h' + id++; o.push(`let ${x} = ${wrap()}`); o.push(`${pick(w.s)} = ${x} ^ (${x} >>> ${rnd(32)})${rnd(4) ? '' : ` ^ ${x} % 77`}`); }, () => { const x = 'h' + id++, t = () => `${x} = wrap_mul(${x} ^ ${E(w, 0)}, 16777619)`; o.push(`var ${x} = ${rnd(2) ? '2166136261' : wrap()}`); o.push(pick([() => `for i${id} in 0..${1 + rnd(5)} { ${t()} }`, () => `if ${B(w, 0)} { ${t()} }`, t])()); o.push(`${pick(w.s)} = ${pick([`${x} >>> ${rnd(32)}`, `${x} & 1023`, `(${x} >> 3) ^ ${x}`, `${x} % 1000`])}`); },
    () => o.push(`if ${B(w, 1)} { ${stmts(w, deep - 1)} }${rnd(2) ? ` else { ${stmts(w, deep - 1)} }` : ''}`), () => o.push(`${pick(w.s)} = ${fit(round(w, 1))}`),
    () => { if (deep < 1) return; const i = 'i' + id++; o.push(`for ${i} in ${rnd(3)}..${pick([3, 5, 9, 17, '(k & 7)'])} { ${stmts({ i: [...w.i, i], s: w.s }, deep - 1)} }`); },
    () => { if (deep < 1) return; const x = pick(w.s); o.push(`try { ${x} = ${fit(E(w, 1))}; if ${B(w, 0)} { fail }; ${stmts(w, 0)} } else { ${x} = ${fit(E(w, 1))} }`); },
    () => o.push(`xs[${pick(w.i)} & 7] = ${E(w, 1)} or { }`.replace(/^(.*?) = (.*) or \{ \}$/, 'try { $1 = $2 } else { }')),
  ])();
  return o.join('; ') || `${pick(w.s)} = ${fit(E(w, 1))}`;
}
const body = () => { const v = { i: ['a', 'b', 'c', 'x', 'y', 'z'], s: ['x', 'y', 'z'] }; return `let xs = [a, b, c, -1, 4294967295, k, 77, -2147483648]; var x = ${pick(['a & -1', 'a', 'c ^ a'])}; var y = ${pick(['b & 65535', 'b', 'b << 3'])}; var z = ${pick(['c', '0', 'c >> 1'])}; ${stmts(v, 2)}; ${stmts(v, 2)}; ${pick(['x ^ y ^ z', 'x % 1000003 + y % 1000003 * 7 + z % 1000003 * 13', '(x + y + z) & -1', 'if x < y { z } else { y }', E(v, 1)])}`; };
const LARGE = () => pick([0, 1, -1, rnd(100), rnd(2147483647), -rnd(2147483647), 2147483647, 2147483648, -2147483648, -2147483649, 4294967295, 4294967296, 305419896, -559038737, 2 ** 40 + rnd(1000), 2 ** 53 - 1, -(2 ** 53 - 1), rnd(2147483647) * 4194301]), HUGE = () => pick([2n ** 53n, -(2n ** 53n) - 1n, 2n ** 62n + 5n, 2n ** 63n - 1n, -(2n ** 63n), 6148914691236517205n]);
const ARGS = (j) => [j === 13 ? HUGE() : LARGE(), j === 12 ? HUGE() : LARGE(), j === 11 ? HUGE() : LARGE(), j < 8 ? [0, 1, 7, 16, 31, 32, 33, -1][j] : pick([rnd(32), rnd(32), rnd(70), -rnd(40)])];
const why = (m) => String(m).replace(/^! /, '').replace(/\n[^]*/, '').trim();
(async () => {
  const HAS = S.compile(`${HEAD}fn f(a: int) -> int { a }`, { wasm: 'always' }).wasm.words; let bad = 0, calls = 0, stops = 0, dropped = 0, turns = 0, words = 0, bails = 0, programs = 0; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'low-')), exe = path.join(dir, 'p');
  const wrong = (what, src) => { if (bad++ < 5) { fs.writeFileSync(`/tmp/low_bad${bad}.spr`, src); console.log(`WRONG: ${what}   (/tmp/low_bad${bad}.spr)`); } };
  async function check(list, what) {       // [[name, body, how many turns], ...]
    const good = list.filter(([n, b]) => { const e = S.compile(`${HEAD}fn f(a: int, b: int, c: int, k: int) -> int { ${b} }`, { wasm: false }).errors; if (e.length) { dropped++; if (n || process.env.WHY) console.log(`not a program (${n}): ${e[0].message}\n${b}`); } return !e.length; }); programs++;
    const src = HEAD + good.map(([n, b], i) => `fn f${i}(a: int, b: int, c: int, k: int) -> int { ${b} }\n`).join(''), c = S.compile(src, { wasm: 'always' });
    if (c.wasm.error || !c.wasm.bytes) return wrong(`${what}: WebAssembly: ${c.wasm.error || JSON.stringify(c.wasm.skipped)}`, src);
    good.forEach(([n], i) => { if (!c.wasm.fns.includes(`f${i}`)) wrong(`${n || what}: f${i} isn't in WebAssembly: ${JSON.stringify(c.wasm.skipped.find((x) => x.name === `f${i}`) || '')}`, src); });
    for (const [n, b, t = 0, kept] of good) if (n) { const w = S.compile(`${HEAD}fn f(a: int, b: int, c: int, k: int) -> int { ${b} }`, { wasm: 'always' }).wasm, own = w.turns - 2; if (own !== t) wrong(`${n}: 32 bits are turned round in ${own} places, not in ${t}`, b); turns += own; words += w.words - HAS; if (kept !== undefined && w.words - HAS !== kept) wrong(`${n}: ${w.words - HAS} variables are kept in 32 bits, not ${kept}`, b); }      // (two are in HEAD)
    const js = await S.load(src, { wasm: false }), wa = await S.load(src, { wasm: 'always' }), fine = [], stopped = [];
    for (const [i, [n]] of good.entries()) for (let j = 0; j < 14; j++) {
      const args = ARGS(j), run = (m) => { try { return String(m.fns[`f${i}`](...args)); } catch (e) { return '! ' + e.message; } }, a = run(js), b = run(wa); calls++; if (a[0] === '!') stops++; (a[0] === '!' ? stopped : fine).push([i, args, a]);
      if (a !== b) wrong(`${n || what}: f${i}(${args}) is ${why(a)} on JavaScript, ${why(b)} on WebAssembly`, src);
    }
    if (process.env.NATIVE === '0') return;
    const test = `${src}\nfn go(which: int, a: int, b: int, c: int, k: int) -> int {\n${good.map((_, i) => `if which == ${i} { return f${i}(a, b, c, k) }`).join('\n')}\n0\n}\nlet calls = split(text(read_file("calls") or new_bytes(0)), " ")\nfor i in 0..len(calls) / 5 { try { print(go(to_int(calls[5 * i]), to_int(calls[5 * i + 1]), to_int(calls[5 * i + 2]), to_int(calls[5 * i + 3]), to_int(calls[5 * i + 4]))) } else { print("no number") } }\n`;
    const n = S.compile(test, {}), r = n.errors.length ? { reason: n.errors[0].message } : S.nativeReport(n.ast); if (!r.ok) return wrong(`${what}: not native: ${r.reason}`, test);
    buildNative(S, r, exe, { portable: programs % 2 === 0 }); const run = (l) => { fs.writeFileSync(path.join(dir, 'calls'), l.map(([i, a]) => [i, ...a].join(' ')).join(' ')); const x = cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000, cwd: dir }); return (x.stdout + x.stderr).trim(); };
    const got = run(fine).split('\n'); fine.forEach(([i, args, w], z) => { if (got[z] !== w) wrong(`${good[i][0] || what}: f${i}(${args}) is ${w} on JavaScript, ${got[z]} natively`, test); });
    for (const q of stopped) { const x = run([q]); if (why(x) !== why(q[2])) wrong(`${good[q[0]][0] || what}: f${q[0]}(${q[1]}) is ${why(q[2])} on JavaScript, ${x} natively`, test); }
  }
  const all = Object.entries(CASES).filter(([n]) => !process.env.ONLY || n.includes(process.env.ONLY)).map(([n, [b, t, w]]) => [n, b, t, process.env.WORD ? undefined : w]);
  for (let i = 0; i < all.length; i += 16) await check(all.slice(i, i + 16), 'cases');
  for (let p = 0; p < N; p++) await check(Array.from({ length: 8 }, () => ['', body()]), `program ${p}, seed ${process.argv[3] || 1}`);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`low: ${all.length} cases and ${N} programs, ${calls} calls (${stops} stop), ${turns} turns and ${words} variables in 32 bits in the cases, ${dropped} not programs, ${bad} wrong`); process.exit(bad || (all.length && dropped > N * 4) ? 1 : 0);
})();
