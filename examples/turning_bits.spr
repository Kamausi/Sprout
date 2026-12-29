# Bit operations look at the low 32 bits of a whole number and at nothing else. So what only goes into them is worked out in 32 bits, and
# 32 bits turned round, however that's written, are one instruction. The answers stay the same.

# to the right by k, and to the left by k
fn turn(x: int, k: int) -> int { ((x >> k) & ((1 << (32 - k)) - 1)) | (x << (32 - k)) }
fn left(x: int, k: int) -> int { (x << k) | ((x >> (32 - k)) & ((1 << k) - 1)) }

fn hex(x: int) -> str {
  var out = ""
  for i in 0..8 { let d = (x >> (28 - 4 * i)) & 15; out += "0123456789abcdef"[d] or "?" }
  out
}

# SHA-256, as it's written down in the standard
fn sha256(message: [int]) -> str {
  var k: [int] = []
  var p = 2
  while len(k) < 64 {
    var prime = true
    for d in 2..p { if (p % d or 0) == 0 { prime = false; break } }
    if prime { let r = pow(float(p), 1.0 / 3.0); push(k, floor((r - float(floor(r))) * 4294967296.0) & -1) }
    p += 1
  }
  let bytes = concat(message, [128])
  while len(bytes) % 64 != 56 { push(bytes, 0) }
  for i in 0..8 { push(bytes, if i < 4 { 0 } else { ((len(message) * 8) >> (56 - 8 * i)) & 255 }) }
  let h = [1779033703, 3144134277, 1013904242, 2773480762, 1359893119, 2600822924, 528734635, 1541459225]
  let w: [int] = array(64, 0)
  try {
    for b in 0..len(bytes) / 64 {
      for i in 0..16 { let j = 64 * b + 4 * i; w[i] = (bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3] }
      for i in 16..64 {
        let x = w[i - 15]
        let y = w[i - 2]
        let s0 = turn(x, 7) ^ turn(x, 18) ^ ((x >> 3) & 536870911)
        let s1 = turn(y, 17) ^ turn(y, 19) ^ ((y >> 10) & 4194303)
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) & -1
      }
      var a = h[0]; var bb = h[1]; var c = h[2]; var d = h[3]; var e = h[4]; var f = h[5]; var g = h[6]; var hh = h[7]
      for i in 0..64 {
        let s1 = turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)
        let t1 = hh + s1 + ((e & f) ^ ((e ^ -1) & g)) + k[i] + w[i]
        let s0 = turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)
        hh = g; g = f; f = e; e = (d + t1) & -1
        d = c; c = bb; bb = a
        a = (t1 + s0 + ((bb & c) ^ (bb & d) ^ (c & d))) & -1
      }
      h[0] = (h[0] + a) & -1; h[1] = (h[1] + bb) & -1; h[2] = (h[2] + c) & -1; h[3] = (h[3] + d) & -1
      h[4] = (h[4] + e) & -1; h[5] = (h[5] + f) & -1; h[6] = (h[6] + g) & -1; h[7] = (h[7] + hh) & -1
    }
  } else { return "?" }
  var out = ""
  for x in h { out += hex(x) }
  out
}
print(sha256([97, 98, 99]))
print(sha256([]))
print(sha256(array(200, 7)))

# the same turns, written with numbers: as it should be, and with a mask that's one too small or too large, which is something else
fn seven(x: int) -> str { hex(((x >> 7) & 33554431) | (x << 25)) + " " + hex(((x >> 7) & 16777215) | (x << 25)) + " " + hex(((x >> 7) & 67108863) | (x << 25)) }
print(seven(305419896), seven(-2), seven(4294967296 + 128))
print(hex(turn(305419896, 0)), hex(turn(305419896, 32)), hex(turn(305419896, 36)), hex(left(305419896, 4)), hex(left(305419896, -4)))
print(turn(1, 1), left(-2147483648, 1), turn(-1, 9), left(6, 31))

# a hash of a text (FNV-1a), and random numbers made with shifts
fn fnv(s: str) -> int { var h = 2166136261; for c in s { h = ((h ^ (code(c) or 0)) * 16777619) & -1 }; h }
fn next(s: int) -> int { let a = s ^ (s << 13); let b = a ^ ((a >> 17) & 32767); b ^ (b << 5) }
print(hex(fnv("")), hex(fnv("a")), hex(fnv("sprout")))
var s = 1
for i in 0..5 { s = next(s); print(s) }

# sums that only bits look at can be larger than 32 bits, and than 2^53. What's looked at in full stays whole.
fn mix(a: int, b: int) -> int { let t = a * 3 + b; ((t & 65535) ^ (t >> 4)) + (if t > 4294967296 { 1000000 } else { 0 }) }
print(mix(1431655765, 5), mix(3000000000000000, 1), mix(-7, 2), (9007199254740991 + 9007199254740991) & 255, (-9007199254740991 - 5) & 65535)

# a function that nobody calls inside a `try` has nothing to remember, one that's called there has: also through another function
fn set(xs: [int], i: int, v: int) <fails> { xs[i] = v }
fn both(xs: [int], v: int) <fails> { set(xs, 0, v); set(xs, 5, v) }
let xs = [1, 2, 3]
try { both(xs, 9) } else { print("back again") }
print(xs)
fn fill(xs: [int], v: int) { for i in 0..len(xs) { try { xs[i] = v + i } else { } } }
fill(xs, 4)
print(xs)
try { fill(xs, 70); set(xs, 3, 1) } else { print("back again") }
print(xs)
