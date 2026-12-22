# rand: random numbers you can replay. The same seed gives the same numbers on every device and
# every backend. (The builtin random() is different every time.)
#
# This is MRG32k3a, Pierre L'Ecuyer's generator: two small recurrences combined, with a period of
# about 2^191. Every step fits in 53 bits, so it's exact in JavaScript too. For games, simulations
# and tests; not for passwords or keys.
#
#   import rand
#   let r = rand.seeded(42)
#   print(rand.between(r, 1, 7), rand.unit(r), rand.normal(r, 0.0, 1.0))
#
# Every function is proven by `sprout verify`: no overflow, always in the range it promises, always ends.

# A generator: six ints that each draw moves along.
fn seeded(seed: int) -> [int]
    ensures len(result) == 6 {
  var a = seed % 2147483646            # two numbers below 2^31, from the two halves of the seed
  if a < 0 { a += 2147483646 }
  var b = seed / 2147483646 % 2147483646
  if b < 0 { b += 2147483646 }
  let c = a * 16807 % 2147483647
  let d = b * 48271 % 2147483647
  let r = [a + 1, c + 1, 12345, b + 1, d + 1, 67890]
  for i in 0..12 invariant len(r) == 6 { let skip = draw(r) }     # so that seeds 1 and 2 have nothing in common
  r
}

# The next number, from 0 to 4294967086, each equally likely.
fn draw(r: [int]) -> int requires len(r) == 6
    ensures len(r) == 6
    ensures 0 <= result && result < 4294967087 {
  let a0 = (r[0] or 0) % 4294967087
  let a1 = (r[1] or 0) % 4294967087
  let a2 = r[2] or 0
  let b0 = (r[3] or 0) % 4294944443
  let b1 = r[4] or 0
  let b2 = (r[5] or 0) % 4294944443
  var x = (1403580 * a1 - 810728 * a0) % 4294967087
  if x < 0 { x += 4294967087 }
  var y = (527612 * b2 - 1370589 * b0) % 4294944443
  if y < 0 { y += 4294944443 }
  try { r[0] = a1; r[1] = a2; r[2] = x; r[3] = b1; r[4] = b2; r[5] = y } else { }
  if x > y { x - y - 1 } else { x - y + 4294967086 }
}

# A whole number from lo up to but not including hi, each equally likely.
fn between(r: [int], lo: int, hi: int) -> int
    requires len(r) == 6
    requires lo < hi && hi - lo <= 4294967087
    ensures len(r) == 6
    ensures lo <= result && result < hi {
  let span = hi - lo
  let fair = 4294967087 - (4294967087 % span or 0)      # draws past the last whole multiple would favour small numbers
  var x = draw(r)
  var tries = 64                                 # each draw is thrown away less than half the time
  while x >= fair && tries > 0
      invariant len(r) == 6 && 0 <= x && tries >= 0
      decreases tries {
    x = draw(r)
    tries -= 1
  }
  lo + (x % span or 0)
}

# Puts xs in a random order, every order equally likely (Fisher-Yates).
fn shuffle(r: [int], xs: [int]) requires len(r) == 6 && len(xs) < 4294967087 {
  let n = len(xs)
  var i = n - 1
  while i > 0
      invariant len(r) == 6 && len(xs) == n && i < n && i >= -1
      decreases i {
    let j = between(r, 0, i + 1)
    try { let t = xs[i]; xs[i] = xs[j]; xs[j] = t } else { }
    i -= 1
  }
}

# A float from 0.0 up to but not including 1.0, using 53 random bits.
fn unit(r: [int]) -> float requires len(r) == 6
    ensures len(r) == 6
    ensures 0.0 <= result && result < 1.0 {
  let high = between(r, 0, 134217728)            # 27 bits
  let low = between(r, 0, 67108864)              # 26 bits
  (float(high) * 67108864.0 + float(low)) / 9007199254740992.0
}

# True with probability p.
fn chance(r: [int], p: float) -> bool requires len(r) == 6 ensures len(r) == 6 { unit(r) < p }

# A float from the bell curve with this mean and standard deviation (Marsaglia's polar method).
fn normal(r: [int], mean: float, sd: float) -> float requires len(r) == 6 ensures len(r) == 6 {
  for tries in 0..200 invariant len(r) == 6 {      # each try works 4 times in 5: all 200 failing is a chance in 10^133
    let x = 2.0 * unit(r) - 1.0
    let y = 2.0 * unit(r) - 1.0
    let s = x * x + y * y
    if s < 1.0 && s > 0.0 { return mean + sd * x * sqrt(-2.0 * log(s) / s) }
  }
  mean
}

# Waiting time until the next event, when they come `rate` times per unit on average.
fn exponential(r: [int], rate: float) -> float requires len(r) == 6 && rate > 0.0
    ensures len(r) == 6
    ensures result >= 0.0 { -log(1.0 - unit(r)) / rate }
