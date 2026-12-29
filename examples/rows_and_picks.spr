# Loops that add to a whole row again and again: the compiler does several rounds of them in one go. Every place must still get
# the same numbers in the same order, also where rows meet, where a list is given twice and where a place isn't there.
fn grid(w: int, h: int, k: int) -> [float] { let out: [float] = []; for i in 0..w * h { push(out, float((i * k + k) % 97 - 40) / 7.0) }; out }
fn sum(xs: [float]) -> float { var s = 0.0; for x in xs { s = s * 0.99 + x }; s }

fn times(a: [float], b: [float], c: [float], n: int, m: int, w: int) <fails> {
  for i in 0..n { for k in 0..m { let x = a[i * m + k]; for j in 0..w { c[i * w + j] += x * b[k * w + j] } } }
}
fn sideways(a: [float], b: [float], c: [float], n: int, m: int, w: int) <fails> {
  for k in 0..m { for i in 0..n { let x = a[i * m + k] / 3.0; for j in 0..w { c[i * w + j] = c[i * w + j] - x * b[k * w + j] + 0.1 } } }
}
# Rows that are `step` apart, but `w` long: with a small step they run into each other
fn slanted(b: [float], c: [float], n: int, w: int, step: int) <fails> {
  for i in 0..n { for k in 0..5 { for j in 0..w { c[i * step + j] += b[k * w + j] * (float(i) + 0.5) / float(k + 1) } } }
}
fn onto(xs: [float], c: [float], w: int) <fails> {
  for k in 0..6 { let x = 0.5 + float(k); for j in 0..w { c[j] += x * (xs[k * w + j] or 0.25) } }
}
for size in [1, 2, 3, 4, 5, 8, 9, 17, 23] {
  let a = grid(size, size + 1, 3)
  let b = grid(size + 1, 20, 5)
  let c = grid(size, 20, 7)
  times(a, b, c, size, size + 1, 20) or print("no")
  let once = sum(c)
  sideways(a, b, c, size, size + 1, 20) or print("no")
  print(size, once, sum(c))
}
let b = grid(30, 30, 11)
for step in [0, 1, 7, 29, 30, 31, -30, -7] {
  let c = grid(30, 40, 13)
  slanted(b, c, 9, 30, step) or print("not all there, so nothing changed")
  print("step", step, sum(c))
}
let own = grid(20, 6, 3)
onto(own, own, 20) or print("no")
let other = grid(20, 6, 3)
onto(own, other, 20) or print("no")
let short = grid(20, 3, 3)
onto(short, other, 20) or print("no")
print(sum(own), sum(other))

# Which of two elements is smaller is a coin toss, so no processor can guess it: the compiler takes one of the two without a jump.
fn sift(heap: [int], start: int) <fails> {
  var i = start
  while true {
    var c = 2 * i + 1
    if c >= len(heap) { return }
    if c + 1 < len(heap) && heap[c + 1] < heap[c] { c += 1 }
    if heap[i] <= heap[c] { return }
    let was = heap[i]; heap[i] = heap[c]; heap[c] = was
    i = c
  }
}
fn sorted(xs: [int]) -> [int] <fails> {
  let heap = slice(xs, 0, len(xs))
  for i in 0..len(heap) / 2 { sift(heap, len(heap) / 2 - 1 - i) }
  let out: [int] = []
  while len(heap) > 0 {
    push(out, heap[0])
    let last = pop(heap)
    if len(heap) > 0 { heap[0] = last; sift(heap, 0) }
  }
  out
}
print(sorted([5, 3, 9, 1, 1, 8, -4, 7]) or [], sorted([2]) or [], sorted([3, 2, 1]) or [])
fn merged(a: [int], b: [int]) -> [int] <fails> {
  let out: [int] = []
  var i = 0
  var j = 0
  while i < len(a) || j < len(b) {
    let left = if i < len(a) && (j >= len(b) || a[i] <= b[j]) { true } else { false }
    if left { push(out, a[i]); i += 1 } else { push(out, b[j]); j += 1 }
  }
  out
}
print(merged([1, 4, 6, 9], [2, 3, 4, 10, 11]) or [])
# The side that isn't taken may be too large for a number, and one that is taken stops the program
let top = 9223372036854775807
fn up(x: int, y: int) -> int { var z = x; if x > y || x + 1 > 5 { z = y } else { z = x + 1 }; z }
print(up(top, 3), up(-7, 3), up(7, 9), up(4, 9))
fn next(x: int, y: int) -> int { var z = x; if x + 1 <= y { z = x + 1; z = z + 1 }; z }
print(next(3, 9), next(9, 3))
print(next(top - 1, top))
