# Loops whose rounds don't depend on each other. Natively the first part of each round, which only
# computes, runs for eight rounds side by side (each with its own number of inner rounds); the rest
# runs in order. The answers are the same everywhere, to the last digit.
fn row(cy: float, width: int, iters: int) -> str {
  var line = ""
  for px in 0..width {
    let cx = float(px) * 3.0 / float(width) - 2.0
    var x = 0.0
    var y = 0.0
    var k = 0
    while k < iters && x * x + y * y <= 4.0 { let t = x * x - y * y + cx; y = 2.0 * x * y + cy; x = t; k += 1 }
    line += if k == iters { "#" } else { if k > 6 { "+" } else { "." } }
  }
  line
}
for r in 0..9 { print(row(float(r) / 4.0 - 1.0, 60, 50)) }

# Newton's method: each root takes a different number of steps
fn roots(out: [float]) -> int <fails> {
  var steps = 0
  for i in 0..len(out) {
    let a = float(i)
    var x = a
    var k = 0
    for j in 0..60 { if abs(x * x - a) <= 1e-12 * a { break }; x = 0.5 * (x + a / x); k = j + 1 }
    out[i] = x
    steps += k
  }
  steps
}
let r = array(21, 0.0)
print(roots(r) or -1, r)

# The ordered part may leave early, and an overflow in one round is reported as if they ran one by one
fn upto(n: int, big: int, stop: int) -> float {
  var sum = 0.0
  for i in 0..n {
    var x = float(i)
    var c = big + i * 2
    var k = 0
    while k < i { x = x * 0.5 + 1.0; k += 1 }
    if i == stop { break }
    if i == 4 { continue }
    sum += x + float(c - big)
  }
  sum
}
print(upto(30, 0, 99), upto(30, 0, 13), upto(5, 0, 99))
print(upto(30, 9223372036854775800, 99))
