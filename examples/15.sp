# Arrays and structs compile to native code too (v0.2).
# Structs are values: `var b = a` copies. `for &p in ps` changes the elements in place.
# Check the "native" pill above, then open the LLVM tab.
struct Particle { x: float, y: float, vx: float, vy: float }

fn step(ps: [Particle], dt: float) {
  for &p in ps {
    p.vy -= 9.8 * dt
    p.x += p.vx * dt
    p.y += p.vy * dt
    if p.y < 0.0 { p.y = 0.0 - p.y; p.vy = 0.0 - p.vy * 0.8 }  # bounce
  }
}

var ps: [Particle] = []
for i in 0..5 { push(ps, Particle { x: float(i), y: 2.0, vx: 1.0, vy: 0.0 }) }
for t in 0..100 { step(ps, 0.01) }
print(ps[0] or Particle { x: 0.0, y: 0.0, vx: 0.0, vy: 0.0 })

# Failure + rollback work natively as well: a failed try undoes its writes.
var stock = [3, 0, 5]
fn take(i: int) <fails> {
  stock[i] -= 1
  if (stock[i] or 0) < 0 { fail }
}
try { take(0) } else { print("none left at 0") }
try { take(1) } else { print("none left at 1") }
print(stock)
