# Contracts that `sprout verify` proves for every input, so `sprout build --verify` drops their
# runtime checks: the safety costs nothing at runtime. `decreases` proves loops and recursion end.
# Open the Proofs tab (or run `sprout verify` on this file) to prove it on your device.

# The fixed midpoint: subtract first. That only works for indices (lo >= 0), which the
# verifier insists we say: with lo = -1 and hi = INT_MAX, hi - lo overflows too.
# The second ensures says the result lands strictly inside when there's room: isqrt needs it.
fn mid(lo: int, hi: int) -> int <pure> requires 0 <= lo && lo <= hi ensures lo <= result && result <= hi ensures hi - lo < 2 || (lo < result && result < hi) {
  lo + (hi - lo) / 2
}

fn abs(x: int) -> int <pure> requires x != INT_MIN ensures result >= 0 && (result == x || result == -x) {
  if x < 0 { return -x }
  x
}

fn clamp(x: int, lo: int, hi: int) -> int <pure> requires lo <= hi ensures lo <= result && result <= hi {
  max(lo, min(x, hi))
}

# Integer square root by binary search, proven for every n up to a trillion, and proven to end:
# the gap hi - lo shrinks every time round.
fn isqrt(n: int) -> int requires n >= 0 && n <= 1000000000000 ensures result * result <= n && (result + 1) * (result + 1) > n {
  var lo = 0
  var hi = 1000001
  while hi - lo > 1 invariant 0 <= lo && lo < hi && hi <= 1000001 && lo * lo <= n && hi * hi > n decreases hi - lo {
    let m = mid(lo, hi)
    if m * m <= n { lo = m } else { hi = m }
  }
  lo
}

# Sum of 0..n-1 with a loop invariant that pins down the exact closed form.
fn triangle(n: int) -> int requires n >= 0 && n <= 1000000 ensures 2 * result == n * (n - 1) {
  var s = 0
  for i in 0..n invariant 2 * s == i * (i - 1) {
    s += i
  }
  s
}

# Euclid's algorithm, recursive. `decreases b` proves every chain of calls ends: a % b < b.
fn gcd(a: int, b: int) -> int requires a >= 0 && b >= 0 decreases b ensures result >= 0 {
  if b == 0 { return a }
  gcd(b, a % b or 0)  # % can fail on zero, so Sprout asks for a fallback; b > 0 here, so it's never used
}

# A failable function: ensures only has to hold when it returns.
fn checked_div(a: int, b: int) -> int <fails> requires a >= 0 ensures result >= 0 {
  if b <= 0 { fail }
  a / b
}

let r = isqrt(1000000)
assert r == 1000
print("isqrt:", r, isqrt(99), " triangle:", triangle(10), " clamp:", clamp(42, 0, 10), " mid:", mid(3, 11))
print("divide:", checked_div(17, 5) or -1, checked_div(17, 0) or -1, " abs:", abs(-12), " gcd:", gcd(84, 36))
