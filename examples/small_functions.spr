# Small functions that a loop calls, and small structs that it works with. Natively and in WebAssembly the functions stand in the
# place of their calls, and a struct is as many numbers as it has fields: it has to come to the same in every way.
struct V { x: float, y: float, z: float }
fn v(x: float, y: float, z: float) -> V { V { x: x, y: y, z: z } }
fn add(a: V, b: V) -> V { v(a.x + b.x, a.y + b.y, a.z + b.z) }
fn sub(a: V, b: V) -> V { v(a.x - b.x, a.y - b.y, a.z - b.z) }
fn scale(a: V, k: float) -> V { v(a.x * k, a.y * k, a.z * k) }
fn dot(a: V, b: V) -> float { a.x * b.x + a.y * b.y + a.z * b.z }
fn length(a: V) -> float { sqrt(dot(a, a)) }
fn unit(a: V) -> V { let d = length(a); if d == 0.0 { return a }; scale(a, 1.0 / d) }
fn point(xs: [float], i: int) -> V { v(xs[3 * i] or 0.0, xs[3 * i + 1] or 0.0, xs[3 * i + 2] or 0.0) }
fn near(a: V, b: V) -> bool { length(sub(a, b)) < 2.0 }

struct World { px: [float], py: [float], moved: [int] }
fn is_thing(w: World, id: int) -> bool <pure> { id >= 0 && id < len(w.px) }
fn place(w: World, id: int, x: float, y: float) requires is_thing(w, id) {
  try { w.px[id] = x; w.py[id] = y; w.moved[id >> 6] += 1 } else { }
}

let xs: [float] = []
for i in 0..60 { push(xs, float(i * i % 17) * 0.25) }

# the box that everything is in, and how far from its middle the farthest point is
fn ball(xs: [float]) -> float {
  var lo = v(99.0, 99.0, 99.0)
  var hi = v(-99.0, -99.0, -99.0)
  for i in 0..len(xs) / 3 {
    let p = point(xs, i)
    lo = v(min(lo.x, p.x), min(lo.y, p.y), min(lo.z, p.z))
    hi = v(max(hi.x, p.x), max(hi.y, p.y), max(hi.z, p.z))
  }
  let middle = scale(add(lo, hi), 0.5)
  var far = 0.0
  for i in 0..len(xs) / 3 { far = max(far, length(sub(point(xs, i), middle))) }
  print(lo, hi, middle)
  far
}
print(ball(xs))

# numbers that change places, a struct that another function changes, and one that a failure puts back
fn turn(p: inout V, by: float) { p = v(p.y, -p.x, p.z + by) }
fn walk(xs: [float], n: int) -> V {
  var p = v(1.0, 2.0, 0.0)
  var close = 0
  for i in 0..n {
    turn(&p, 0.5)
    try { p.z += 100.0; p.x += xs[i * 4]; p.z -= 100.0 } else { close += 1 }
    if near(V { x: 1.0, y: -1.0, z: float(i) }, p) { close += 10 }
    p = add(p, scale(unit(p), 0.25))
  }
  print(close)
  p
}
print(walk(xs, 9), walk(xs, 30))

let w = World { px: array(200, 0.0), py: array(200, 0.0), moved: array(4, 0) }
for i in 0..200 { place(w, i, float(i) * 0.5, sin(float(i))) }
var s = 0.0
for i in 0..200 { s += (w.px[i] or 0.0) * (w.py[i] or 0.0) }
print(w.moved, s)

# what's handed over is worked out first, from left to right, and keeps its value
var count = 0
fn next() -> int { count += 1; count }
fn row(a: int, b: int, c: int) -> int { count += 10; a * 10000 + b * 100 + c }
for i in 0..3 { print(row(count, next(), next() + i), count) }
