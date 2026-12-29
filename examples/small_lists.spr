# Loops over small lists keep them in registers, if the lists are as long as they look (src/small.js).

# Every index is known beforehand: three points that pull at each other
fn pull(x: [float], y: [float], vx: [float], vy: [float], m: [float], steps: int) -> float <fails> {
  let n = len(m)
  var most = 0.0
  for s in 0..steps {
    for i in 0..n {
      for j in i + 1..n {
        let dx = x[i] - x[j]
        let dy = y[i] - y[j]
        let d = dx * dx + dy * dy + 0.1
        let f = 0.01 / (d * sqrt(d))
        vx[i] = vx[i] - dx * m[j] * f
        vy[i] = vy[i] - dy * m[j] * f
        vx[j] = vx[j] + dx * m[i] * f
        vy[j] = vy[j] + dy * m[i] * f
      }
    }
    for i in 0..n { x[i] = x[i] + vx[i] * 0.01; y[i] = y[i] + vy[i] * 0.01 }
    most = most * 0.5 + abs(vx[0])
  }
  most
}

# Small functions, conditions and the loop's own counter
fn sq(x: float) -> float { x * x }
fn put(v: [float], i: int, x: float) <fails> { v[i] = x }
fn halve(v: [float], i: int) -> float <fails> { v[i] = v[i] * 0.5 + 0.1; v[i] }
fn dot(a: [float], b: [float]) -> float <fails> { var t = 0.0; for i in 0..3 { t += a[i] * b[i] }; return t }
fn calls(v: [float], w: [float], n: int) -> float <fails> {
  for s in 0..n {
    put(v, 1, sq(w[0]) + (v[0] or 2.0))
    v[0] += halve(w, 1)
    v[2] = v[0] - halve(w, 1) * v[0] + dot(v, w) * 0.01
    var i = 0
    while i < 4 { if i == 2 { i += 2; continue }; w[i % 3] += float(s) * 0.001; i += 1 }
    for k in 0..9 { if k > 2 { break }; v[k] = if k % 2 == 0 { v[k] * 0.5 } else { -v[k] } }
  }
  v[1] + v[2] * 3.0
}

# What a list held goes to another one, and both change
fn hand_over(a: [float], b: [float], n: int) -> float <fails> {
  for s in 0..n { b[0] = a[0]; a[0] = a[0] + 1.0; b[1] = a[1]; b[2] = b[3] }
  a[0]
}
fn swap(a: [float], b: [float], n: int) -> float <fails> {
  for s in 0..n { for i in 0..4 { let t = a[i]; a[i] = b[i]; b[i] = t } }
  a[0]
}
fn both_ways(a: [float], b: [float], n: int) -> float <fails> {
  for s in 0..n { a[0] = a[1] - b[1]; b[0] = b[1] - a[1]; a[1] = 0.0; b[1] = -0.0 }
  1.0 / a[1] - 1.0 / b[1]
}

# The lists aren't always what they look like: longer, shorter, or one list with two names
fn mix(a: [float], b: [float], n: int) -> float <fails> {
  let k = len(a)
  for s in 0..n { for i in 0..k { a[i] = a[i] * 0.5 + b[i] } }
  a[0]
}
fn last(a: [float], n: int) -> float <fails> { for s in 0..n { a[2] = a[2] * 0.5 + a[0] }; a[2] }

# A loop that's undone, and one that stops
fn undone(a: [float], n: int, bad: int) -> float <fails> {
  for s in 0..n { for i in 0..4 { a[i] = a[i] * 0.5 + float(i) } }
  if a[bad] > 0.0 { a[0] } else { fail }
}
fn inside(a: [float], n: int) -> float <fails> {
  let x = undone(a, n, 9) or -1.0
  a[1] += 1.0
  x
}
fn stops(a: [float], n: int) -> float <fails> { for s in 0..n { a[0] += 1.0; if len(a) == 3 { break }; a[1] += 1.0 }; a[0] }

fn main() <fails> {
  var x = [0.0, 1.0, 0.5]
  var y = [0.0, 0.2, 1.0]
  var vx = [0.0, 0.1, 0.0]
  var vy = [0.1, 0.0, -0.1]
  for n in 0..4 { print(pull(x, y, vx, vy, [1.0, 0.5, 0.25], n * n * 400), x, y, vx, vy) }
  var a = [1.0, 2.0, 0.5, 0.25]
  var b = [3.0, 0.7, 5.0, 6.0]
  print(calls(a, b, 5), a, b)
  print(hand_over(a, b, 3), a, b)
  print(hand_over(a, a, 2), a)
  print(swap(a, b, 3), a, b)
  print(swap(a, b, 1026), a, b)
  print(both_ways([1.0, 2.0], [3.0, 4.0], 0), both_ways([1.0, 2.0], [3.0, 4.0], 1), both_ways([1.0, 2.0], [3.0, 4.0], 7))
  var c = [1.0, 2.0]
  var d = [0.5, 0.25]
  print(mix(c, d, 3), c, d)
  push(c, 3.0)
  print(mix(c, d, 3) or -1.0, c)
  push(d, 4.0)
  print(mix(c, d, 3), c, mix(c, c, 2), c)
  print(last(c, 3), last(d, 3), pop(d), last(d, 3) or -1.0, d)
  print(undone(a, 5, 1), a, undone(a, 5, 7) or -1.0, a)
  print(inside(a, 6), a)
  try { print(undone(a, 7, 2)); fail } else { print("undone", a) }
  print(stops([0.0, 0.0, 0.0], 5), stops([0.0, 0.0], 5))
}
try { main() } else { print("failed") }
