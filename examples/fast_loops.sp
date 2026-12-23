# Loops the compiler does several rounds of at once. They must act as if they went one by one.

# Looking for a place in a list, from either end, with and without a limit.
fn first_big(xs: [int], p: int, from: int) -> int {
  var i = from
  while i < len(xs) && (xs[i] or 0) < p { i += 1 }
  i
}
fn last_small(xs: [float], p: float) -> int {
  var i = len(xs) - 1
  while (xs[i] or p) > p { i -= 1 }
  i
}
var ints: [int] = []
var floats: [float] = []
for i in 0..40 { push(ints, i * 3); push(floats, float(i % 25)) }
for p in 0..6 { print(first_big(ints, p * 25, p), last_small(floats, float(p * 5) - 5.0)) }
print(first_big([], 5, 0), first_big([1, 2], 5, 0), first_big([1, 2], 5, 9), last_small([], 0.0))

# Something big for each flag that's on, where a round may switch others on or off.
fn sieve(n: int) -> [int] <fails> {
  var on: [bool] = []
  for i in 0..n + 1 { push(on, i > 1) }
  var found: [int] = []
  var i = 0
  while i <= n {
    if on[i] { push(found, i); var j = i * i; while j <= n { on[j] = false; j += i } }
    i += 1
  }
  found
}
for n in [0, 1, 2, 100] { print(sieve(n) or []) }
print(len(sieve(5000) or []))
fn wake(on: [bool], n: int) -> int <fails> {
  var h = 1
  for i in 0..n { if !on[i] { for k in 1..4 { h = (h * 7 + i) % 9973; if i + k * 3 < len(on) { on[i + k * 3] = k == 2 } } } }
  h
}
for size in [0, 7, 8, 9, 30] { var on: [bool] = []; for i in 0..size { push(on, i != size / 2) }; print(wake(on, size) or -1, wake(on, size + 5) or -1, on) }

# Sorting: short and long lists, narrow and wide numbers, with what's equal and what isn't a number.
fn tidy(xs: [int]) -> int { var bad = 0; for i in 1..len(xs) { if (xs[i - 1] or 0) > (xs[i] or 0) { bad += 1 } }; bad }
for size in [10, 1000, 120000] {
  for wide in [1000, 4000000000, 1000000000000000] {
    var xs: [int] = []
    var r = 12345
    var sum = 0
    for i in 0..size { r = (r * 1103515245 + 12345) % 2147483648; let x = (r * 1048576 % wide or 0) - wide / 2; push(xs, x); sum = (sum + x % 1000003 + 1000003) % 1000003 }
    sort(xs)
    var again = 0
    for y in xs { again = (again + y % 1000003 + 1000003) % 1000003 }
    print(size, wide, tidy(xs), sum == again, xs[0] or 0, xs[size - 1] or 0)
  }
}
var odd = [2.5, -0.0, 0.0, -1.0, float("nan"), 0.001]
sort(odd)
print(odd)

# Many short words as keys, and numbers turned into text.
var seen: map[int] = dict()
for i in 0..3000 { let k = "w" + str(i * 7 % 501); seen[k] = (seen[k] or 0) + 1 }
print(len(seen), seen["w0"] or 0, seen["w255"] or 0, seen["w256"] or 0, seen["w500"] or 0, seen["w501"] or 0)
var long: map[int] = dict()
for i in 0..60 { var k = ""; for j in 0..i { k = k + str(j % 10) }; long[k] = i }
print(len(long), long[""] or -1, long["0123456"] or -1, long["01234567"] or -1, long["012345678"] or -1, long["01234567890123456"] or -1)
