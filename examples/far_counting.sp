# Counting across 2^53. Beyond it, JavaScript's own numbers can't tell a number from the next one, so an int is kept
# in another way there: a loop has to get into that part, and out of it again.
fn count(a: int, b: int) -> int { var n = 0; for i in a..b { n += 1 }; n }
fn seen(a: int, b: int, what: int) -> int { var n = 0; for i in a..b { if i == what { n += 1 } }; n }
fn thirds(a: int, b: int) -> int { var t = 0; for i in a..b { if i % 3 == 1 { t += i - a } else if i % 3 == -1 { t += 100 } }; t }
fn pairs(a: int, b: int) -> int { var n = 0; for i in a..b { for k in i..b { if k - i == 2 { n += 1 } } }; n }
fn last(a: int, b: int) -> int { var l = 0; for i in a..b { l = i }; l }

let far = 9007199254740991
for d in 0..4 { print(count(far - 5, far + d), count(0 - far - d, 0 - far + 5), count(far + d, far + d), count(far + d, 0 - far)) }
print(seen(far - 3, far + 3, far - 1), seen(far - 3, far + 3, far), seen(far - 3, far + 3, far + 1), seen(far - 3, far + 3, far + 3))
print(seen(0 - far - 3, 3 - far, 0 - far - 2), seen(0 - far - 3, 3 - far, 0 - far), seen(0 - far - 3, 3 - far, 1 - far), seen(0 - far - 3, 3 - far, 3 - far))
print(thirds(far - 10, far + 80), thirds(0 - far - 80, 10 - far), thirds(far + 5, far + 50), thirds(0 - far, 50 - far))
print(pairs(far - 5, far + 5), pairs(0 - far - 5, 5 - far))
print(last(far - 1, far + 1), last(far - 1, far + 2), last(0 - far - 2, 0 - far), last(0 - far - 2, 2 - far))
print(count(9223372036854775800, 9223372036854775807), last(9223372036854775800, 9223372036854775807), count(-9223372036854775807, -9223372036854775800))
for i in -9007199254740993..-9007199254740989 { print(i, i == -9007199254740990, i < -9007199254740991) }
for i in -2..2 { print(i, i == -1, 7 / (i * 2 + 1) or 0) }
