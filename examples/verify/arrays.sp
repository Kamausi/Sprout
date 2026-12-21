# Arrays in proofs: reads, writes, lengths and `forall`, proven for every input.
# Arrays are shared references, so the prover tracks which arrays a call or a loop can change.

# The largest element. `result` is in the array and nothing is bigger.
fn largest(xs: [int]) -> int requires len(xs) > 0
    ensures forall i in 0..len(xs): xs[i] <= result
    ensures exists i in 0..len(xs): xs[i] == result {
  var best = xs[0] or 0
  var i = 1
  while i < len(xs)
      invariant 1 <= i && i <= len(xs)
      invariant forall j in 0..i: xs[j] <= best
      invariant exists j in 0..i: xs[j] == best
      decreases len(xs) - i {
    let x = xs[i] or 0
    if x > best { best = x }
    i += 1
  }
  best
}

# Where x is, or -1. When it says -1, x really isn't there.
fn index_of(xs: [int], x: int) -> int
    ensures -1 <= result && result < len(xs)
    ensures result >= 0 || (forall i in 0..len(xs): xs[i] != x)
    ensures result < 0 || xs[result] == x {
  var i = 0
  while i < len(xs)
      invariant 0 <= i && i <= len(xs)
      invariant forall j in 0..i: xs[j] != x
      decreases len(xs) - i {
    if (xs[i] or 0) == x && i < len(xs) { return i }
    i += 1
  }
  -1
}

# Binary search in a sorted array.
fn search(xs: [int], x: int) -> int
    requires forall i in 0..len(xs) - 1: xs[i] <= xs[i + 1]
    ensures -1 <= result && result < len(xs)
    ensures result < 0 || xs[result] == x {
  var lo = 0
  var hi = len(xs)
  while lo < hi
      invariant 0 <= lo && lo <= hi && hi <= len(xs)
      decreases hi - lo {
    let mid = lo + (hi - lo) / 2
    let v = xs[mid] or 0
    if v == x && mid < len(xs) { return mid }
    if v < x { lo = mid + 1 } else { hi = mid }
  }
  -1
}

# Set every element to v, in place: the caller's array changes, its length doesn't.
fn fill(xs: [int], v: int)
    ensures len(xs) == len(old(xs))
    ensures forall i in 0..len(xs): xs[i] == v {
  for i in 0..len(xs) invariant forall j in 0..i: xs[j] == v {
    try { xs[i] = v } else { }
  }
}

# The sum, with every partial sum kept within 64 bits by the requires.
fn total(xs: [int]) -> int
    requires len(xs) <= 1000
    requires forall i in 0..len(xs): 0 <= xs[i] && xs[i] <= 1000000
    ensures 0 <= result && result <= 1000 * 1000000 {
  var s = 0
  for i in 0..len(xs) invariant 0 <= s && s <= i * 1000000 {
    s += xs[i] or 0
  }
  s
}

# A bug: this "first" reads before checking the array has anything in it.
fn first_or_zero(xs: [int]) -> int ensures result == xs[0] {
  xs[0] or 0
}

let data = [4, 8, 15, 16, 23, 42]
print("largest:", largest(data), " index of 15:", index_of(data, 15), " search 23:", search(data, 23))
print("total:", total(data))
var buf = [1, 2, 3]
fill(buf, 7)
print("filled:", buf, " first:", first_or_zero(buf))
