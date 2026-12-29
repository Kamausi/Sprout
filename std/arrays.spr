# arrays: everyday functions on [int], each one proven by `sprout verify`.
#
# Every ensures, invariant and assert here is proven for every input, so none of them costs
# anything at runtime. The requires are your side of the deal: they are checked when you call,
# unless your own code is verified, in which case the prover checks each call site instead.
#
#   import arrays
#   let xs = [3, 1, 4, 1, 5]
#   print(arrays.largest(xs), arrays.contains(xs, 4), arrays.count(xs, 1))

# The largest element: it is in the array, and nothing is bigger.
fn largest(xs: [int]) -> int <pure> requires len(xs) > 0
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

# The smallest element: it is in the array, and nothing is smaller.
fn smallest(xs: [int]) -> int <pure> requires len(xs) > 0
    ensures forall i in 0..len(xs): xs[i] >= result
    ensures exists i in 0..len(xs): xs[i] == result {
  var best = xs[0] or 0
  var i = 1
  while i < len(xs)
      invariant 1 <= i && i <= len(xs)
      invariant forall j in 0..i: xs[j] >= best
      invariant exists j in 0..i: xs[j] == best
      decreases len(xs) - i {
    let x = xs[i] or 0
    if x < best { best = x }
    i += 1
  }
  best
}

# Where x first is, or -1 when it isn't there at all.
fn index_of(xs: [int], x: int) -> int <pure>
    ensures -1 <= result && result < len(xs)
    ensures result >= 0 || (forall i in 0..len(xs): xs[i] != x)
    ensures result < 0 || (xs[result] == x && (forall i in 0..result: xs[i] != x)) {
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

# Whether x is in the array.
fn contains(xs: [int], x: int) -> bool <pure>
    ensures result == (exists i in 0..len(xs): xs[i] == x) {
  index_of(xs, x) >= 0
}

# How many elements equal x.
fn count(xs: [int], x: int) -> int <pure>
    ensures 0 <= result && result <= len(xs)
    ensures result == 0 || (exists i in 0..len(xs): xs[i] == x) {
  var n = 0
  for i in 0..len(xs) invariant 0 <= n && n <= i && (n == 0 || (exists j in 0..i: xs[j] == x)) {
    if (xs[i] or 0) == x && i < len(xs) { n += 1 }
  }
  n
}

# The sum. Each element must be within a billion either way, so no total can overflow.
fn sum(xs: [int]) -> int <pure>
    requires len(xs) <= 1000000000
    requires forall i in 0..len(xs): -1000000000 <= xs[i] && xs[i] <= 1000000000
    ensures -1000000000 * len(xs) <= result && result <= 1000000000 * len(xs) {
  var s = 0
  for i in 0..len(xs) invariant -1000000000 * i <= s && s <= 1000000000 * i {
    s += xs[i] or 0
  }
  s
}

# Whether every element is at most the next one.
fn is_sorted(xs: [int]) -> bool <pure>
    ensures result == (forall i in 0..len(xs) - 1: xs[i] <= xs[i + 1]) {
  var i = 0
  while i + 1 < len(xs)
      invariant 0 <= i && (i == 0 || i < len(xs))
      invariant forall j in 0..i: xs[j] <= xs[j + 1]
      decreases len(xs) - i {
    if (xs[i] or 0) > (xs[i + 1] or 0) && i + 1 < len(xs) { return false }
    i += 1
  }
  true
}

# Binary search in a sorted array: an index where x is, or -1.
fn binary_search(xs: [int], x: int) -> int <pure>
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

# A new array with the same elements.
fn copy(xs: [int]) -> [int]
    ensures len(result) == len(xs)
    ensures forall i in 0..len(xs): result[i] == xs[i] {
  var out: [int] = []
  for i in 0..len(xs) invariant len(out) == i && (forall k in 0..i: out[k] == xs[k]) {
    push(out, xs[i] or 0)
  }
  out
}

# A new array with the elements in the opposite order.
fn reversed(xs: [int]) -> [int]
    ensures len(result) == len(xs)
    ensures forall i in 0..len(xs): result[i] == xs[len(xs) - 1 - i] {
  var out: [int] = []
  for i in 0..len(xs) invariant len(out) == i && (forall k in 0..i: out[k] == xs[len(xs) - 1 - k]) {
    push(out, xs[len(xs) - 1 - i] or 0)
  }
  out
}

# Set every element to v, in place. The length stays the same.
fn fill(xs: [int], v: int)
    ensures len(xs) == len(old(xs))
    ensures forall i in 0..len(xs): xs[i] == v {
  for i in 0..len(xs) invariant forall j in 0..i: xs[j] == v {
    try { xs[i] = v } else { }
  }
}

# Swap two elements in place; everything else stays where it was.
fn swap(xs: [int], i: int, j: int)
    requires 0 <= i && i < len(xs) && 0 <= j && j < len(xs)
    ensures len(xs) == len(old(xs))
    ensures xs[i] == old(xs[j]) && xs[j] == old(xs[i])
    ensures forall k in 0..len(xs): k == i || k == j || xs[k] == old(xs[k]) {
  try {
    let a = xs[i]
    let b = xs[j]
    xs[i] = b
    xs[j] = a
  } else { }
}
