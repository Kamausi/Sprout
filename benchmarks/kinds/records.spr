# A list of small records that move, bounce and are added up.
struct Body { x: float, y: float, vx: float, vy: float, hits: int }
fn make(n: int) -> [Body] {
  let out: [Body] = []
  var seed = 7
  for i in 0..n {
    seed = (seed * 16807) % 2147483647
    let a = float(seed % 1000) / 10.0 + 0.05
    seed = (seed * 16807) % 2147483647
    push(out, Body { x: a, y: float(seed % 1000) / 10.0 + 0.05, vx: float(seed % 701) / 97.0 - 3.6, vy: float(seed % 1103) / 101.0 - 5.4, hits: 0 })
  }
  out
}
fn step(bs: [Body], dt: float) {
  for &b in bs {
    b.x += b.vx * dt
    b.y += b.vy * dt
    if b.x < 0.0 || b.x > 100.0 { b.vx = -b.vx; b.hits += 1 }
    if b.y < 0.0 || b.y > 100.0 { b.vy = -b.vy; b.hits += 1 }
  }
}
fn run(n: int, rounds: int) -> int {
  let bs = make(n)
  for r in 0..rounds { step(bs, 0.0517) }
  var hits = 0
  var sum = 0.0
  for b in bs { hits += b.hits; sum += b.x + b.y }
  hits * 1000 + floor(sum) % 1000
}
print(run(100000, 200))
