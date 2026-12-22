# Small functions, and indexes worked out on the way: the fast forms must do just what the plain ones do.
struct Pair { a: int, b: int }
struct Shelf { size: int, items: [int] }

fn smaller(a: int, b: int) -> int { if a < b { a } else { b } }
fn larger(a: int, b: int) -> int { if a > b { return a }; b }
fn swapped(p: Pair) -> Pair { Pair { a: p.b, b: p.a } }
fn minus(a: int, b: int) -> int { a - b }
fn widen(p: Pair) -> int { var q = p; q.a += 10; q.a * q.b + p.a }
fn spread(a: int, b: int) -> int { let d = larger(a, b) - smaller(a, b); if d > 100 { return 100 }; d }
fn item(s: Shelf, k: int) -> int <fails> { if k == 3 { fail }; s.items[k] }
fn put(s: Shelf, k: int, x: int) <fails> { s.items[k] = x; if x < 0 { fail } }
fn half(x: int) -> float { if x == 0 { return 0.0 }; float(x) / 2.0 }
fn as_float(x: float) -> float { x + 0.5 }
fn down(n: int) -> int { if n <= 0 { return 0 }; n + down(n - 1) }
fn even(n: int) -> bool { if n == 0 { return true }; odd(n - 1) }
fn odd(n: int) -> bool { if n == 0 { return false }; even(n - 1) }

# the same variables, crossed over and changed between
fn crossed(x: int, y: int) -> int {
  var a = x
  var b = y
  a = minus(b, a)
  b = minus(b, minus(a, b))
  let c = minus({ a += 1; a }, a) + minus(a, { a += 5; a })
  a * 10000 + b * 100 + c
}
fn copies(x: int) -> int {
  let p = Pair { a: x, b: 3 }
  let w = widen(p)
  let q = swapped(swapped(swapped(p)))
  w * 1000 + p.a * 100 + q.a * 10 + q.b
}
# a failure inside goes to whoever catches it, and what it wrote is undone
fn caught(s: Shelf, k: int) -> int {
  let a = item(s, k) or -1
  try { put(s, 0, 50 + k); put(s, 1, k - 5); put(s, k, 7) } else { return a - 1000 }
  a
}
fn uncaught(s: Shelf, k: int) -> int <fails> { put(s, 2, 70 + k); item(s, k) + item(s, 0) }
fn totals(n: int) -> int {
  var t = 0
  for i in 0..n { t += smaller(i % 7, larger(i % 5, 2)) + spread(i, 40) }
  t
}
fn floats(n: int) -> float { var t = 0.0; for i in 0..n { t += half(i % 9) * as_float(half(i % 4)) }; t }

# far-off indexes: out of range is a failure, an int past 2^53 is not
fn near(xs: [int], i: int) -> int { xs[i * 3 + 1] or -1 }
fn sum_at(xs: [int], i: int, j: int) -> int { xs[i + j] or -1 }
fn back(xs: [int], i: int) -> int { xs[7 - i - 2 + 1] or -1 }
fn cell(xs: [int], x: int, y: int, w: int) -> int { xs[y * w + x] or -1 }
fn store(xs: [int], i: int) -> int { try { xs[i * 2 + 1] = 9; xs[i * 512 - 2] = 8 } else { return -1 }; xs[1] or 0 }
fn times(a: int, b: int) -> int { a * b + a * 7 + b * -512 }

let shelf = Shelf { size: 4, items: [10, 20, 30, 40, 50, 60, 70, 80] }
print(crossed(3, 8), crossed(-5, 2), copies(4), copies(-10))
for k in 0..10 { print(k, caught(shelf, k), shelf.items) }
for k in 1..9 { print(uncaught(shelf, k) or -7, shelf.items) }
print(totals(50000), floats(50000))
print(down(50), even(10), odd(10), spread(5, 500), spread(-3, 4))
let xs = [0, 1, 2, 3, 4, 5, 6, 7]
for i in 0 - 2..4 { print(near(xs, i), sum_at(xs, i, 3), sum_at(xs, 9, i), back(xs, i), cell(xs, i, 2, 3), store(xs, i)) }
let big = 2000000000000000
print(near(xs, big), near(xs, -big), sum_at(xs, big * 2, -big * 2 + 3), sum_at(xs, big * 2, big * 2), back(xs, big * 4), cell(xs, 2, 1, 4))
print(times(3, 5), times(-3, 5), times(100000, 90000), times(2147483647, 4000000), times(-2147483648, -4000000))
let huge = 9000000000000000
fn sums(a: int, b: int, c: int) -> int { a + b - c + a * 3 - (b - c) * 100 }
fn order(a: int, b: int) -> int { if a * 400 < b - 1 { 1 } else if a - b == b - a { 2 } else if a * 3 > a + b { 3 } else { 4 } }
print(sums(1, 2, 3), sums(huge, huge, huge), sums(-huge, huge, -huge), sums(huge, -huge, huge))
print(order(1, 500), order(huge, huge), order(-huge, huge), order(huge, -huge), order(huge, 2), order(3, 1))
print(xs[huge * 500 - huge * 500 + 3] or -1, near(xs, huge * 2), near(xs, -huge * 3))
let vast = 4611686018427387904
fn past(x: int) -> bool { x + vast + vast > 0 }
fn beyond(x: int) -> bool { x * 512 + 4611686018427387904 > x }
print(past(-huge * 1000), beyond(huge), beyond(-huge))
# past 2^53, where a float would lose the last digits
let odd_one = 9007199254740991
fn thrice(x: int) -> int { x * 3 }
fn less_two(x: int) -> int { x * 5 - x * 2 - 2 }
fn two_more(x: int) -> int { x * 5 - x * 2 + 2 }
fn product(a: int, b: int) -> int { a * b }
fn chain(x: int) -> bool { x * 1000 * 1000 * 1000 > x * 7 }
fn chained(x: int) -> int { x * 1000 * 1001 * 1003 + x }
fn halves(n: int) -> float { as_float(n) + as_float(n + 1) }
print(thrice(odd_one), less_two(odd_one), thrice(-odd_one), two_more(-odd_one), product(1000003, 90000000001), product(90000000001, 1000003))
print(chain(5), chain(9000000000), chained(1234567), chained(8000001), halves(7), halves(0))
fn tried(n: int) -> str { let r = try { str(chain(n)) } else { "caught" }; r }
print(tried(3))
fn wraps(x: int) -> int { x * 400 * 400 }
print(wraps(115292150460685))     # a little past 2^64, so it would come back as a small number: stops here
