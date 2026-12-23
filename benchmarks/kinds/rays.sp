# Rays against spheres, with small structs handed back from functions.
struct V { x: float, y: float, z: float }
fn add(a: V, b: V) -> V { V { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z } }
fn sub(a: V, b: V) -> V { V { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z } }
fn mul(a: V, k: float) -> V { V { x: a.x * k, y: a.y * k, z: a.z * k } }
fn dot(a: V, b: V) -> float { a.x * b.x + a.y * b.y + a.z * b.z }
fn norm(a: V) -> V { mul(a, 1.0 / sqrt(dot(a, a))) }
struct Ball { at: V, r: float, shine: float }
fn hit(b: Ball, from: V, dir: V) -> float {
  let o = sub(b.at, from)
  let along = dot(o, dir)
  let d = dot(o, o) - along * along
  let rr = b.r * b.r
  if along < 0.0 || d > rr { return -1.0 }
  let h = along - sqrt(rr - d)
  if h > 0.001 { h } else { -1.0 }
}
fn trace(balls: [Ball], from: V, dir: V, depth: int) -> float {
  var best = 1000000.0
  var which = -1
  for i in 0..len(balls) {
    if let b = balls[i] { let t = hit(b, from, dir); if t > 0.0 && t < best { best = t; which = i } }
  }
  if which < 0 { return 0.5 + 0.5 * dir.y }
  if let b = balls[which] {
    let p = add(from, mul(dir, best))
    let n = norm(sub(p, b.at))
    let light = norm(V { x: 1.0, y: 1.0, z: -1.0 })
    var c = max(0.0, dot(n, light)) * (1.0 - b.shine)
    if depth > 0 && b.shine > 0.0 {
      let r = sub(dir, mul(n, 2.0 * dot(dir, n)))
      c += b.shine * trace(balls, p, r, depth - 1)
    }
    return c
  }
  0.0
}
fn run(w: int) -> int {
  let balls: [Ball] = []
  for i in 0..8 { push(balls, Ball { at: V { x: float(i % 3) * 2.0 - 2.0, y: float(i / 3) * 2.0 - 2.0, z: 5.0 + float(i % 2) }, r: 0.9, shine: float(i % 4) * 0.25 }) }
  var sum = 0.0
  for y in 0..w { for x in 0..w {
    let dir = norm(V { x: float(x) / float(w) - 0.5, y: 0.5 - float(y) / float(w), z: 0.7 })
    sum += trace(balls, V { x: 0.0, y: 0.0, z: -1.0 }, dir, 3)
  } }
  floor(sum * 1000.0)
}
print(run(700))
