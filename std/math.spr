# math: integer functions, each one proven by `sprout verify` for every input it accepts.
#
# Plain `+`, `-` and `*` on ints must never overflow, and in verified code the prover makes you
# show they can't. These help when you can't show it: checked_add and friends fail instead of
# overflowing, and midpoint, isqrt and the floor functions are right at the 64-bit edges too.
#
#   import math
#   print(math.midpoint(9223372036854775806, 9223372036854775807), math.isqrt(99))

fn abs(x: int) -> int <pure> requires x > INT_MIN
    ensures result >= 0 && (result == x || result == -x) {
  if x < 0 { -x } else { x }
}

fn sign(x: int) -> int <pure>
    ensures (x > 0 && result == 1) || (x == 0 && result == 0) || (x < 0 && result == -1) {
  if x > 0 { 1 } else { if x < 0 { -1 } else { 0 } }
}

fn min(a: int, b: int) -> int <pure>
    ensures result <= a && result <= b && (result == a || result == b) {
  if a < b { a } else { b }
}

fn max(a: int, b: int) -> int <pure>
    ensures result >= a && result >= b && (result == a || result == b) {
  if a > b { a } else { b }
}

fn clamp(x: int, lo: int, hi: int) -> int <pure> requires lo <= hi
    ensures lo <= result && result <= hi
    ensures (x < lo && result == lo) || (x > hi && result == hi) || (lo <= x && x <= hi && result == x) {
  if x < lo { return lo }
  if x > hi { return hi }
  x
}

# The point halfway between a and b, rounded down: exactly floor((a + b) / 2), proven. The
# obvious (a + b) / 2 overflows, and so does the usual fix a + (b - a) / 2 when a and b have
# opposite signs; this can't.
fn midpoint(a: int, b: int) -> int <pure>
    ensures 2 * result <= a + b && a + b <= 2 * result + 1 {
  # floor halves of each, then the two leftover bits (each 0 or 1)
  let ha = if a % 2 < 0 { a / 2 - 1 } else { a / 2 }
  let hb = if b % 2 < 0 { b / 2 - 1 } else { b / 2 }
  ha + hb + ((a - 2 * ha) + (b - 2 * hb)) / 2
}

# The largest r with r * r <= n, for every n >= 0 up to INT_MAX.
fn isqrt(n: int) -> int <pure> requires n >= 0
    ensures result >= 0 && result * result <= n && (result + 1) * (result + 1) > n {
  var lo = 0
  var hi = 3037000500           # 3037000500 squared is just past INT_MAX
  if n < hi { hi = n + 1 }
  while hi - lo > 1
      invariant 0 <= lo && lo < hi && hi <= 3037000500 && lo * lo <= n && hi * hi > n
      decreases hi - lo {
    let mid = lo + (hi - lo) / 2
    assert lo < mid && mid < hi       # so mid * mid can't overflow
    if mid * mid <= n { lo = mid } else { hi = mid }
  }
  lo
}

# Division rounding toward minus infinity, and the remainder that goes with it (0 <= r < b).
fn div_floor(a: int, b: int) -> int <pure> requires b > 0
    ensures b * result <= a && a < b * result + b {
  let q = a / b or 0       # b > 0, so this never fails
  if (a % b or 0) < 0 { q - 1 } else { q }
}

fn mod_floor(a: int, b: int) -> int <pure> requires b > 0
    ensures 0 <= result && result < b {
  let r = a % b or 0
  if r < 0 { r + b } else { r }
}

# Greatest common divisor, by Euclid. Only 0 when both are 0.
fn gcd(a: int, b: int) -> int <pure> requires a >= 0 && b >= 0 decreases b
    ensures result >= 0 && (result > 0 || (a == 0 && b == 0)) && result <= max(a, b) {
  if b == 0 { return a }
  gcd(b, a % b or 0)
}

# How many decimal digits n has (0 has one).
fn digits(n: int) -> int <pure> requires n >= 0
    ensures 1 <= result && result <= 19 {
  var d = 1
  var p = 10
  while d < 19 && p <= n
      invariant 1 <= d && d <= 19 && 10 <= p && p <= 1000000000000000000
      decreases 19 - d {
    d += 1
    if p > 100000000000000000 { break }
    p *= 10
  }
  d
}

# Arithmetic that fails instead of overflowing.
fn checked_add(a: int, b: int) -> int <pure, fails> ensures result == a + b {
  if (b > 0 && a > INT_MAX - b) || (b < 0 && a < INT_MIN - b) { fail }
  a + b
}

fn checked_sub(a: int, b: int) -> int <pure, fails> ensures result == a - b {
  if (b < 0 && a > INT_MAX + b) || (b > 0 && a < INT_MIN + b) { fail }
  a - b
}
