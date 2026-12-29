# Long loops. In WebAssembly a loop that's still running after ~16,000 rounds moves to a copy of
# itself that the engine can optimize; every way out of the loop must still work from there.
# Each loop here runs well past that point.

fn sum_to(n: int) -> int {
  var total = 0
  for i in 0..n { total += i % 7 }
  total
}

fn first_over(n: int, limit: int) -> int {    # return from inside the loop
  var acc = 0
  var i = 0
  while i < n {
    acc += i
    if acc > limit { return i }
    i += 1
  }
  -1
}

fn break_at(n: int, stop: int) -> int {       # break from inside the loop
  var count = 0
  for i in 0..n {
    if i == stop { break }
    if i % 3 == 0 { continue }
    count += 1
  }
  count
}

fn nested(rows: int, cols: int) -> float {    # nested loops: the inner ones spend the budget too
  var s = 0.0
  for r in 0..rows {
    for c in 0..cols { s += float(r * c % 11) * 0.5 }
  }
  s
}

struct Cell { v: int, w: float }
fn over_array(n: int) -> int {                # for &c in cs and for c in cs, both long
  var cs = array(n, Cell { v: 1, w: 0.5 })
  for &c in cs { c.v = c.v * 3; c.w += 1.0 }
  var t = 0
  for c in cs { t += c.v + int(c.w) }
  t
}

fn reach(xs: [int], n: int) -> int <fails> {  # a failure from deep inside: out-of-range index
  var t = 0
  for i in 0..n { t += xs[i] }
  t
}

fn grows(n: int) -> int {                     # ints past 2^53 leave WebAssembly mid-loop
  var x = 1
  for i in 0..n { x = x * 3 % 9007199254740993 + i }
  x
}

print(sum_to(100000))
print(first_over(1000000, 500000000))
print(first_over(1000, 500000000))
print(break_at(1000000, 70000))
print(nested(300, 300))
print(over_array(50000))
var big = array(40000, 2)
print(reach(big, 40000) or -1)
print(reach(big, 40001) or -1)                # fails at the very end, after 40,000 rounds
try { print(reach(big, 50000)) } else { print("caught") }
print(grows(30000))

fn guarded(xs: [int], n: int) -> int {        # a failure caught by a try in the same function:
  var t = 0                                   # the try undoes t, so a failed run gives 0
  try { for i in 0..n { t += xs[i] } } else { t = -1 - t }
  t
}
print(guarded(big, 40000), guarded(big, 40001))

fn late_big(n: int) -> int {                  # crosses 2^53 after ~90,000 rounds
  var x = 0
  for i in 0..n { x += 100000000000 }
  x
}
print(late_big(100000))

fn count_keys(n: int, stop: int) -> int {     # map writes inside a try, returning from the middle
  var m: map[int] = dict()
  var misses = 0
  for i in 0..n {
    try { m[str(i % 5000)] = i; if i == stop { return -len(m) } } else { misses += 1 }
  }
  len(m) + misses
}
print(count_keys(30000, 25000), count_keys(100, 1000))
