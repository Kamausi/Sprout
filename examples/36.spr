# A name bound by `if let` holds a new value each round. The native backend once checked an index like
# that against its value from before the loop, and read outside the array.
fn id(x: int) -> int { x }
fn total(a: [int], b: [int], n: int) -> int <fails> {
  var t = 0
  for k in 0..2 {
    t += id(k)
    for i in 0..n { if let x = a[i] { t += b[x] } }
    a[id(3)] = 90000000        # the second time round, a[3] is far outside b
  }
  t
}
fn go() -> int <fails> { var a = [0, 1, 2, 3]; total(a, [5, 6, 7, 8], 4) }
print(go() or -1)

# Indexes checked once before the loop, over arrays of structs and bools.
struct P { x: int, y: float }
fn step(ps: [P], seen: [bool], n: int) -> float <fails> {
  var sum = 0.0
  for i in 0..n {
    ps[i].x += i
    ps[n - 1 - i].y *= 0.5
    seen[ps[i].x % n] = true
    if seen[i] { sum += ps[i].y }
  }
  for p in ps { sum += float(p.x) }
  sum
}
fn both() <fails> {
  var ps = [P { x: 1, y: 8.0 }, P { x: 2, y: 4.0 }, P { x: 3, y: 2.0 }]
  var seen = array(3, false)
  print(step(ps, seen, 3), ps, seen)
  print(step(ps, seen, 4) or -1.0, ps, seen)      # one too many: fails, and nothing changed
}
try { both() } else { print("failed") }
