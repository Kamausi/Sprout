# An `if` that only picks a number: the compiler works out both sides and takes one. The side that isn't taken must never matter.
fn steps(start: int) -> int {
  var n = start
  var count = 0
  while n != 1 { n = if n % 2 == 0 { n / 2 } else { 3 * n + 1 }; count += 1 }
  count
}
fn next(n: int) -> int { if n % 2 == 0 { n / 2 } else { 3 * n + 1 } }
fn quarter(n: int) -> int { if n % 4 != 0 { -(n % 4) } else { n / 4 } }
fn both(a: int, b: int) -> str {
  var x = a
  var y = b
  if (a + b % 7) % 3 == 0 { x = y; y = 3 } else if a % 5 == 1 { y = x * 2 } else { x = x - 1; y = y + 1 }
  str(x) + " " + str(y)
}
print("steps:", steps(27), steps(97), steps(871))
let big = 9223372036854775807
for n in [0, 1, -1, 7, -7, 8, -8, 3074457345618258602, 3074457345618258601, big - 1, 1 - big, -big - 1] {
  print(n, "quarter", quarter(n), "both", if n > -big { both(n / 3, 5) } else { "-" })
  if n % 2 == 0 || (n < 3074457345618258602 && n > -3074457345618258603) { print("  next", next(n)) }
}
print(next(3074457345618258603))
