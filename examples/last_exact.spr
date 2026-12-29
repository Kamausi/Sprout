# Around 2^53, the last number up to which JavaScript's own numbers are exact. An int is exact on both sides of it,
# whichever way it was made, and equal to the same number made in another way.
struct Pair { a: int, b: int }

fn plus(a: int, b: int) -> int { a + b }
fn minus(a: int, b: int) -> int { a - b }
fn times(a: int, b: int) -> int { var t = 0; for i in 0..3 { t = a * b }; t }
fn negative(a: int) -> int { -a }
fn whole(x: float) -> int { int(x) }
fn round_up(x: float, y: float) -> int { round(x * y) }
fn grow(from: int, by: int, n: int) -> int { var t = from; for i in 0..n { t += by }; t }
fn shrink(from: int, by: int, n: int) -> int { var t = from; for i in 0..n { t -= by }; t }
fn double(from: int, n: int) -> int { var t = from; for i in 0..n { t *= 2 }; t }
fn in_list(a: int, b: int) -> [int] { let xs = array(3, a); for i in 0..3 { try { xs[i] = a + b * i } else { } }; xs }
fn in_struct(a: int, b: int) -> Pair { Pair { a: a + b, b: a - b } }
fn sum(xs: [int]) -> int { var t = 0; for x in xs { t += x }; t }
fn is(a: int, b: int) -> str { if a == b { "same" } else { "NOT the same: " + str(a) + " and " + str(b) } }

let last = 9007199254740991
print(is(plus(last, 1), 9007199254740992), is(plus(last, 2), 9007199254740993), is(plus(last, 0), 9007199254740991))
print(is(minus(0 - last, 1), -9007199254740992), is(minus(0 - last, 2), -9007199254740993), is(minus(1, 0 - last), 9007199254740992))
print(is(times(321, 28059810762433), 9007199254740993), is(times(-321, 28059810762433), -9007199254740993), is(times(94906266, 94906267), 9007199420969022))
print(is(times(4503599627370496, 2), 9007199254740992), is(times(-4503599627370496, 2), -9007199254740992), is(times(441650591, 20394401), last))
print(is(negative(plus(last, 1)), -9007199254740992), is(negative(minus(0 - last, 1)), 9007199254740992))
print(is(whole(9007199254740992.0), 9007199254740992), is(whole(-9007199254740992.0), -9007199254740992), is(whole(9007199254740991.0), last), is(round_up(4503599627370496.0, 2.0), 9007199254740992))
print(is(grow(last - 3, 1, 4), 9007199254740992), is(grow(last - 3, 1, 5), 9007199254740993), is(shrink(3 - last, 1, 4), -9007199254740992), is(double(1, 53), 9007199254740992), is(double(-1, 53), -9007199254740992))
let xs = in_list(last, 1)
print(xs, is(xs[1] or 0, 9007199254740992), is(xs[2] or 0, 9007199254740993), sum([last, 1]) == 9007199254740992, sum([0 - last, -1]) == -9007199254740992)
let p = in_struct(4503599627370496, 4503599627370496)
let q = in_struct(9007199254740990, 1)
print(p == Pair { a: 9007199254740992, b: 0 }, q == Pair { a: 9007199254740991, b: 9007199254740989 }, in_struct(-1, last) == Pair { a: 9007199254740990, b: -9007199254740992 })
