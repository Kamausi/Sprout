# What the compiler works out about how big numbers can get (src/ranges.js) decides how it divides, and what it still has to check.

# (First, eleven steps that each need room to remember where they were: once, the 32nd name for that was taken)
fn eleven(xs: [int], i: int, k: int) -> int {
  var s = i / k or 0
  s += xs[(i + 0) & 3] or 0
  s += xs[(i + 1) & 3] or 0
  s += xs[(i + 2) & 3] or 0
  s += xs[(i + k) & 3] or 0
  s += xs[(i + k) & 7] or 1
  s += xs[(i - k) & 3] or 0
  s += xs[(i * k) & 3] or 0
  s += xs[(i | k) & 3] or 0
  s += xs[(i & k) & 3] or 0
  s += xs[(i ^ k) & 3] or 0
  s += xs[(i << k) & 3] or 0
  s += xs[(i >> k) & 3] or 0
  s
}
print(eleven([3, 1, 4, 1], 5, 2), eleven([2, 7, 1, 8], -3, 1))

# by a power of two, one less, one more, and a few others; from numbers that can't be below 0
fn small(x: int) -> int {
  let a = x & 2147483647
  var h = a % 8 + a / 8 + a % 7 + a / 7 + a % 9 + a / 9 + a % 1 + a / 1
  h = h * 31 % 1000003 + a % 65536 + a / 65536 + a % 65535 + a / 65535 + a % 65537 + a / 65537
  h = h * 31 % 1000003 + a % 2147483647 + a / 2147483647 + a % 2147483646 + a / 1073741825 + a % 3000000000
  h = h * 31 % 1000003 + (a & 65535) % 255 + (a & 65535) / 255 + (a & 65535) % 254 + (a & 65535) / 3 + (a & 65535) % 10
  h
}
# the same, from any number
fn any(x: int) -> int {
  var h = x % 8 + x / 8 + x % 7 + x / 7 + x % 9 + x / 9
  h = h % 1000003 * 31 + x % 65536 + x / 65536 + x % 65535 + x % 65537 + x / 65537 + x % 9007199254740991
  h = h % 1000003 * 31 + x % 1125899906842624 + x % 1125899906842623 % 1000 + x % 1125899906842625 % 1000 + x / 1125899906842625
  h
}
# by numbers that aren't known beforehand
fn by(x: int, y: int) -> int { (x / y or 1000) * 7 + (x % y or 2000) }
fn by_small(x: int, y: int) -> int { let a = x & 65535; let b = y & 255; (a / b or 1000) * 7 + (a % (b + 1) or 2000) }
fn by_less(x: int, y: int) -> int { let a = x % 1000; let b = y % 10 - 5; (a / b or 1000) * 7 + (a % b or 2000) + (x % -7 or 0) + (x / -8 or 0) }
fn turned(x: int) -> int { (x / -1 or 5) + (x % -1 or 5) }

let numbers = [0, 1, 2, 6, 7, 8, 9, 254, 255, 256, 65534, 65535, 65536, 65537, 131070, 1000003, 1073741823, 1073741824, 1073741825, 2147483645, 2147483646, 2147483647,
  2147483648, 4294967295, 4294967296, 281474976710655, 1125899906842623, 1125899906842624, 1125899906842625, 9007199254740990, 9007199254740991]
var sum = 0
for n in numbers { sum = (sum * 31 + small(n) + small(-n) * 3) % 1000000007 }
print("small", sum)
for n in numbers { sum = (sum * 31 + any(n) % 1000000007 + any(-n) % 1000000007 * 3) % 1000000007 }
print("any", sum)
for n in numbers { for m in numbers { sum = (sum * 31 + by(n, m) % 1000003 + by(-n, m) % 1000003 * 3 + by(n, -m) % 1000003 * 5 + by_small(n, m) + by_less(n, m) + by_less(-n, m) + turned(n)) % 1000000007 } }
print("by", sum)

# The answer of a multiplication can be beyond what a float holds exactly, and beyond an int
fn times(a: int, b: int) -> int { a * b }
fn times_more(a: int, b: int) -> int { let c = a * b; c % 1000 + c / 1000000 }
fn times_again(a: int, b: int) -> int <fails> { let c = (a % 1073741821 - 90) * (b % 9007199254740991 + 50); if c > 1000000 { c % 1000 } else { fail } }
print(times(2147483647, 2147483645), times(-2147483647, 2147483645), times(3037000499, 3037000499), times(94906267, 94906267), times(94906265, 94906267))
print(times_more(2147483647, 2147483645), times_more(94906267, 94906267), times_again(1857665277, 1857665277) or -1, times_again(100, -40) or -1)

# What each variable gets comes from another one, in a loop
fn chase(rounds: int) -> int {
  var last = 0; var before = 0; var start = 0; var h = 7
  for r in 0..rounds {
    for i in start..start + 3 { last = before; before = i; h = (h * 31 + last * 5 + before) % 1000003 }
    start += 4
  }
  h + last % 100 + before / 3
}
print(chase(0), chase(1), chase(9), chase(500))

# The last one doesn't fit
print(times(3037000500, 3037000500))
