# Loops over whole numbers, many rounds at once. Nobody may notice: a sum that gets too large
# still stops the program, a number far too large in the middle of a list still counts, and
# what happens in the rounds before it has happened.
struct Shot { x: int, y: int, hit: bool }

fn numbers(n: int, k: int) -> [int] { let xs = array(n, 0); for i in 0..n { try { xs[i] = (i * 7919 + k) % 1000 - 300 } else { } }; xs }
fn total(xs: [int]) -> int { var t = 0; for x in xs { t += x }; t }
fn over(xs: [int], k: int) -> int { var n = 0; for x in xs { if x > k { n += 1 } }; n }
fn evens(xs: [int]) -> int { var t = 0; for x in xs { if x % 2 == 0 { t += x } }; t }
fn dot(xs: [int], ys: [int]) -> int { var t = 0; for i in 0..len(xs) { t += (xs[i] or 0) * (ys[i] or 1) }; t }
fn ends(xs: [int]) -> str { var low = INT_MAX; var high = INT_MIN; for x in xs { low = min(low, x); if x > high { high = x } }; str(low) + " to " + str(high) }
fn apart(xs: [int], ys: [int]) -> int { var t = 0; for i in 0..len(xs) { let d = (xs[i] or 0) - (ys[i] or 0); t += if d < 0 { -d } else { d } }; t }
fn hits(shots: [Shot]) -> int { var t = 0; for s in shots { if s.hit && s.x * s.x < s.y * 100 { t += s.y } }; t }
fn mixed(xs: [int]) -> int { var t = 0; var i = 0; while i < len(xs) { let x = xs[i] or 0; if x < 0 { t -= x / 3 } else if x % 7 == 3 { t += x * 2 }; i += 1 }; t }
fn thrice(xs: [int]) -> int { for i in 0..len(xs) { try { xs[i] = xs[i] * 3 + i % 4 } else { } }; total(xs) }

for n in [0, 1, 5, 100, 5000, 20000] {
  let xs = numbers(n, 3)
  let ys = numbers(n, 500)
  var shots: [Shot] = []
  for i in 0..n { push(shots, Shot { x: xs[i] or 0, y: ys[i] or 0, hit: i % 3 != 1 }) }
  print(n, "numbers:", total(xs), over(xs, 250), evens(xs), dot(xs, ys), apart(xs, ys), hits(shots), mixed(xs), if n > 0 { ends(xs) } else { "none" })
  # one of them is very large, and one is very small
  try { xs[n - 2] = 3000000000000000000; xs[n / 2] = -3000000000000000000 } else { print("  too short") }
  print("  and two far away:", total(xs), over(xs, 250), evens(xs), mixed(xs), if n > 0 { ends(xs) } else { "none" })
  print("  three times as large:", thrice(numbers(n, 8)))
}

# Below 0 it stays exact too
print(evens([-9223372036854775807 - 1, 9223372036854775806]), ends([-9223372036854775807 - 1]))

# Halfway through 6,000 numbers the sum gets too large. What was written until then stays written.
let seen = array(6000, 0)
let big = numbers(6000, 1)
try { big[3000] = 9223372036854775807; big[2999] = 500 } else { }
fn count(xs: [int], seen: [int]) -> int { var t = 0; for i in 0..len(xs) { try { t += xs[i]; seen[i] = 1 } else { } }; t }
print("before it gets too large:", count(slice(big, 0, 3000) or [], seen), total(seen))
print(count(big, seen))
