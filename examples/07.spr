# Mixed mode: fully typed functions compile to WebAssembly in your browser, with no install:
# numbers, bools, structs of those and arrays of those. Untyped code keeps running on
# JavaScript, and the two call each other. Arrays are copied into WebAssembly memory and back.
fn mandel(w: int, h: int, iters: int) -> int {
  var inside = 0
  for py in 0..h {
    for px in 0..w {
      let cx = (float(px) + 0.5) / float(w) * 3.0 - 2.0
      let cy = (float(py) + 0.5) / float(h) * 2.0 - 1.0
      var x = 0.0
      var y = 0.0
      var i = 0
      while i < iters && x * x + y * y <= 4.0 {
        let t = x * x - y * y + cx
        y = 2.0 * x * y + cy
        x = t
        i += 1
      }
      if i == iters { inside += 1 }
    }
  }
  inside
}

# The same loop with no types: this one stays on JavaScript.
fn mandel_untyped(w, h, iters) {
  var inside = 0
  for py in 0..h {
    for px in 0..w {
      let cx = (px + 0.5) / w * 3.0 - 2.0
      let cy = (py + 0.5) / h * 2.0 - 1.0
      var x = 0.0
      var y = 0.0
      var i = 0
      while i < iters && x * x + y * y <= 4.0 {
        let t = x * x - y * y + cx
        y = 2.0 * x * y + cy
        x = t
        i += 1
      }
      if i == iters { inside += 1 }
    }
  }
  inside
}

# Integer work with failure handled on the spot also compiles.
fn primes_below(n: int) -> int {
  var count = 0
  for k in 2..n {
    var d = 2
    var prime = true
    while d * d <= k {
      if k % d == 0 { prime = false; break }
      d += 1
    }
    if prime { count += 1 }
  }
  count
}

fn primes_untyped(n) {
  var count = 0
  for k in 2..n {
    var d = 2
    var prime = true
    while d * d <= k {
      if k % d == 0 { prime = false; break }
      d += 1
    }
    if prime { count += 1 }
  }
  count
}

# Arrays of structs: a particle system, typed (WebAssembly) and untyped (JavaScript).
struct Particle { x: float, y: float, vx: float, vy: float }
fn step(ps: [Particle], dt: float) {
  for &p in ps {
    p.vy -= 9.8 * dt
    p.x += p.vx * dt
    p.y += p.vy * dt
    if p.y < 0.0 { p.y = 0.0 - p.y; p.vy = 0.0 - p.vy * 0.8 }
  }
}
fn step_untyped(ps, dt) {
  for i in 0..len(ps) {
    try {
      ps[i].vy -= 9.8 * dt
      ps[i].x += ps[i].vx * dt
      ps[i].y += ps[i].vy * dt
      if ps[i].y < 0.0 { ps[i].y = 0.0 - ps[i].y; ps[i].vy = 0.0 - ps[i].vy * 0.8 }
    } else { }
  }
}
fn particles(n: int) -> [Particle] {
  var ps: [Particle] = []
  for i in 0..n { push(ps, Particle { x: float(i), y: 10.0 + float(i % 7), vx: 1.0, vy: 0.0 }) }
  ps
}
fn mean_y(ps: [Particle]) -> int { var s = 0.0; for p in ps { s += p.y }; floor(s / float(len(ps)) * 1000.0) }

fn ms(t0: float) -> int { floor((now() - t0) * 1000.0) }
# One warm-up frame each: both engines optimize hot code after its first run.
var a = mandel(400, 300, 200)
var b = mandel_untyped(400, 300, 200)
var t0 = now()
for frame in 0..3 { a = mandel(400, 300, 200) }
let m1 = ms(t0)
t0 = now()
for frame in 0..3 { b = mandel_untyped(400, 300, 200) }
let m2 = ms(t0)
t0 = now()
let p = primes_below(200000)
let p1 = ms(t0)
t0 = now()
let q = primes_untyped(200000)
let p2 = ms(t0)
let ps1 = particles(5000)
let ps2 = particles(5000)
step(ps1, 0.001)
step_untyped(ps2, 0.001)
t0 = now()
for t in 0..100 { step(ps1, 0.001) }
let s1 = ms(t0)
t0 = now()
for t in 0..100 { step_untyped(ps2, 0.001) }
let s2 = ms(t0)
print("points inside the Mandelbrot set:", a, b)
print("primes below 200000:", p, q)
print("3 Mandelbrot frames  typed (WebAssembly):", m1, "ms   untyped (JavaScript):", m2, "ms")
print("primes               typed (WebAssembly):", p1, "ms   untyped (JavaScript):", p2, "ms")
print("particles, mean height:", mean_y(ps1), mean_y(ps2))
print("100 particle steps   typed (WebAssembly):", s1, "ms   untyped (JavaScript):", s2, "ms")
