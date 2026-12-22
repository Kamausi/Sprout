# Claims that are false, each for a reason that's easy to miss. None of these may be proven.

struct Item { count: int, weight: float, sizes: [int] }

# What one side of an if finds out says nothing about the other: ys can be empty.
fn sides(xs: [int], ys: [int], left: bool) -> int {
  let v = if left { xs[0] or -1 } else { ys[0] or -1 }
  assert v >= 0
  v
}

# The right side of || runs only when the left is false.
fn skipped(xs: [int], b: bool) -> bool requires len(xs) == 1 {
  let r = b || (pop(xs) or 0) == 0
  assert len(xs) == 0
  r
}

# The value is worked out before the store, and takes the last element away.
fn late(xs: [int]) requires len(xs) == 1 {
  try { xs[0] = pop(xs) + 1 } else { }
  assert len(xs) == 0
}

# Two names for one list, inside two structs.
fn shared(a: Item, b: Item) requires len(a.sizes) == 1 && len(b.sizes) == 1 {
  try { a.sizes[0] = 1; b.sizes[0] = 2 } else { }
  assert (a.sizes[0] or 0) == 1
}

# Changing a copy leaves the original alone, so the copy's new count isn't the old one's.
fn copied(item: Item) requires item.count == 1 {
  var c = item
  c.count = 2
  assert item.count == 2
}

# An inout call can change every field it doesn't promise to keep.
fn refill(i: inout Item) ensures i.count == 10 { i.count = 10; i.weight = 1.0 }
fn emptied(start: Item) requires start.weight == 5.0 {
  var i = start
  refill(&i)
  assert i.count == 10
  assert i.weight == 5.0
}

# Rounding: the order of additions matters, and so does the size of the numbers.
fn sum3(a: float, b: float, c: float) requires 0.0 <= a && a <= 1.0 && 0.0 <= b && b <= 1.0 && 0.0 <= c && c <= 1.0 {
  assert (a + b) + c == a + (b + c)
}
fn there_and_back(x: float) requires 1.0 <= x && x <= 2.0 { assert x / 49.0 * 49.0 == x }
fn tiny(x: float) requires x > 0.0 { assert x / 2.0 > 0.0 }
fn widen(n: int) { assert float(n) != float(n + 1) || n > 9223372036854775806 }

# -0.0 equals 0.0, but dividing by it goes the other way.
fn zeros(x: float) requires x == 0.0 { assert 1.0 / x == 1.0 / 0.0 }

# Not a number is neither below, above nor equal.
fn ordered(x: float, y: float) { assert x < y || x >= y }
fn minus_zero(x: float) requires x == 1.0 { assert x / -0.0 == x / 0.0 }

# A list of floats and a list of ints change separately, and so do two fields of one struct.
fn fields(items: [Item]) requires len(items) == 1 {
  try { items[0].weight = 0.0; items[0].count = 7 } else { }
  assert (items[0].count or 0) == 0
}

# Past 2^53 a float skips whole numbers.
fn doubled(n: int) requires 0 <= n && n < 4611686018427387904 { assert floor(float(n) + float(n)) == n + n }
fn back(n: int) requires 0 <= n && n < 4611686018427387904 { assert floor(float(n)) == n }

# A round trip of the loop can use up the last item.
fn drained(xs: [int], n: int) requires len(xs) == 3 && n >= 0 {
  for i in 0..n { let got = pop(xs) or 0 }
  assert len(xs) == 3
}
fn kept(start: Item, n: int) requires start.count == 0 {
  var i = start
  for k in 0..n { refill(&i) }
  assert i.count == 0
}
fn either(xs: [int], b: bool) -> int requires len(xs) == 2 {
  let v = if b { pop(xs) or 0 } else { 0 }
  assert len(xs) == 1
  v
}
fn guess(xs: [int], b: bool) -> int requires len(xs) == 1 {
  let v = (if b { xs[5] } else { 1 }) or 2
  assert v == 1
  v
}
fn added(n: int, m: int) requires 0 <= n && n <= 9007199254740992 && 0 <= m && m <= 9007199254740992 { assert floor(float(n) + float(m)) == n + m }

# A float too large for an int stops the program: that has to be ruled out first.
fn huge(x: float) -> int requires x >= 0.0 { floor(x) }

fn grow(xs: [int]) -> bool ensures len(xs) == len(old(xs)) + 1 { push(xs, 0); true }
fn maybe(xs: [int], b: bool) -> bool requires len(xs) == 1 {
  let r = b || grow(xs)
  assert len(xs) == 2
  r
}
fn mixed_up(items: [Item]) requires len(items) == 1 {
  try { items[0].count = 7 } else { }
  assert (items[0].count or 0) <= 0
}

# old(xs) is the list as it was, even though xs names the same list.
fn changed(xs: [int]) requires len(xs) > 0 ensures xs[0] == old(xs)[0] { try { xs[0] = 5 } else { } }
fn longer(xs: [int]) ensures len(xs) == len(old(xs)) { push(xs, 0) }
fn resized(i: inout Item) ensures len(i.sizes) == len(old(i).sizes) { push(i.sizes, 0) }
