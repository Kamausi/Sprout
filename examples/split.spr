# Sharing a list out around a value, the inner loop of quicksort, written in several ways. The compiler looks at
# 64 places at each end at once and works out which pairs change places; every way must end where the loop as
# written does: the same swaps in the same order, and both counters in the same place.
fn classic(a: [int], p: int, lo: int, hi: int) -> [int] <fails> {
  var i = lo
  var j = hi
  while i <= j {
    while (a[i] or p) < p { i += 1 }
    while (a[j] or p) > p { j -= 1 }
    if i <= j { let t = a[i]; a[i] = a[j]; a[j] = t; i += 1; j -= 1 }
  }
  [i, j]
}
fn swap(a: [float], x: int, y: int) <fails> { let t = a[x]; a[x] = a[y]; a[y] = t }
fn hoare(a: [float], p: float, lo: int, hi: int) -> int <fails> {      # the big ones first; a nan stops both searches
  var i = lo - 1
  var j = hi + 1
  while true {
    i += 1
    while i < hi && (a[i] or p) > p { i += 1 }
    j -= 1
    while j > lo && (a[j] or p) < p { j -= 1 }
    if i >= j { return j }
    swap(a, i, j)
  }
  -1
}
fn upTo(a: [int], p: int, n: int) -> int <fails> {        # those up to p first, then the others
  var i = 0
  var j = n - 1
  while true {
    while i < n && (a[i] or p) <= p { i += 1 }
    while j >= 0 && (a[j] or p) > p { j -= 1 }
    if i > j { break }
    let t = a[j]
    a[j] = a[i]
    a[i] = t
    j -= 1
    i += 1
  }
  i
}
fn sorted(a: [int], lo: int, hi: int) <fails> {
  if lo < hi {
    let e = classic(a, a[(lo + hi) / 2], lo, hi)
    sorted(a, lo, e[1])
    sorted(a, e[0], hi)
  }
}
fn make(n: int, most: int) -> [int] <fails> {
  var a: [int] = []
  var s = n * 7919 + 13
  for k in 0..n { s = (s * 16807) % 2147483647; push(a, s / 1024 % most) }
  a
}
fn mark(a: [int]) -> int { var h = 7; for x in a { h = (h * 31 + x) % 1000003 }; h }
fn row(n: int, most: int, nan: float) -> [int] <fails> {
  let a = make(n, most)
  let b = make(n, most)
  let c = make(n, most)
  var f: [float] = []
  for x in a { push(f, float(x) / 4.0) }
  f[n / 3] = nan
  let p = a[n / 2]
  let e = classic(a, p, 0, n - 1)
  let j = hoare(f, float(p) / 4.0, 0, n - 1)
  let i = upTo(b, p, n)
  var g = 0
  for x in f { g = (g * 31 + (if x != x { 5 } else { floor(x * 4.0) })) % 1000003 }
  sorted(c, 0, n - 1)
  [e[0], e[1], mark(a), j, g, i, mark(b), mark(c)]
}
let nan = float("nan")
for n in [9, 63, 64, 65, 127, 128, 129, 200, 1000] {
  for most in [3, 50, 100000] { print(n, most, row(n, most, nan) or []) }
}
# What a failure undoes: a list from before the block, changed by the swaps, by single writes and by a block inside.
fn undone(a: [int], deep: bool) -> int <fails> {
  a[3] = -1
  let last = pop(a)      # its place in the list still holds it, and undoing the pop counts on that
  let e = classic(a, 50, 0, len(a) - 1)
  push(a, last + 77)
  if deep { try { a[5] = -2; let f = classic(a, 20, 0, 90); fail } else { a[6] = -3 } }
  a[7] = -4
  if e[0] > 0 { fail }
  e[0]
}
let old = make(300, 100) or []
let before = mark(old)
print(undone(old, false) or -9, len(old), mark(old) == before, undone(old, true) or -9, len(old), mark(old) == before)
