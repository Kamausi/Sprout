# Integers never silently wrap: a result that doesn't fit in 64 bits stops the program, whatever
# backend it runs on. Hashes and the like, which want wrapping, say so.
fn fnv(s: str) -> int {
  var h = -3750763034362895579
  for b in bytes_of(s) { h = wrap_mul(wrap_add(h, b), 1099511628211) }
  h
}
print(fnv("sprout"), wrap_add(9223372036854775807, 1), wrap_sub(-9223372036854775807, 2))

fn bits(a: int, b: int) -> str { str(a << b) + " " + str(a >> b) + " " + str(a & b) + " " + str(a | b) + " " + str(a ^ b) }
print(bits(1, 40), "|", bits(3000000000, 1), "|", bits(-8, 1))          # bit operations work on 32 bits
fn rem(a: int, b: int) -> int <fails> { a % b }
print(rem(-9223372036854775807 - 1, -1) or 7, rem(7, 0) or -1)

# These loops end, though not every round moves every variable: none may be stopped.
fn collatz(start: int) -> int {
  var n = start
  var steps = 0
  while n != 1 { if n % 2 == 0 { n = n / 2 } else { n = 3 * n + 1 }; steps += 1 }
  steps
}
fn toggles(rounds: int) -> int {               # a goes back and forth; k decides
  var a = true
  var k = 0
  while a || k < rounds { a = !a; if a { k += 1 } }
  k
}
fn drains(xs: [int]) -> int { var n = 0; while len(xs) > 0 { n += pop(xs) or 0 }; n }
fn waits(xs: [int]) -> int <fails> {           # nothing in the condition moves; the array does
  var n = 0
  while (xs[0] or 9) < 5 { n += 1; xs[0] = xs[0] + n }
  n
}
fn leaves() -> int { var i = 0; while true { i += 1; if i * i > 50 { return i } }; -1 }
fn decays(x0: float) -> int { var x = x0; var n = 0; while x > 0.0 { x = x * 0.5; n += 1 }; n }
fn nested(n: int) -> int {                     # an inner loop entered many times, with a checked decreases
  var t = 0
  var i = 0
  while i < n {
    var j = 3
    while j > 0 decreases j { j -= 1; t += 1 }
    i += 1
  }
  t
}
print(collatz(27), toggles(4), drains([1, 2, 3]), waits([0]) or -1, leaves(), decays(1.0), nested(5))

fn walk(n: int, step: int) -> int {
  var i = 0
  var steps = 0
  while i < n { i += step; steps += 1 }
  steps
}
print(walk(100000, 1), walk(10, 3))
print(walk(10, 0))                             # can never end: stopped on its second round
