# Floats and structs. A float claim is about the rounded numbers the program really computes.

struct Ball { x: float, speed: float, bounces: int }

fn clamp(x: float, lo: float, hi: float) -> float
    requires lo <= hi && x == x                  # x == x: not "not a number"
    ensures lo <= result && result <= hi {
  if x < lo { return lo }
  if x > hi { return hi }
  x
}

# Always a real place in the list: the division, the rounding and the last step included.
fn slot(x: float, lo: float, hi: float, slots: int) -> int
    requires -1000.0 <= lo && lo < hi && hi <= 1000.0 && lo <= x && x <= hi
    requires 0 < slots && slots < 1000000
    ensures 0 <= result && result < slots {
  let k = floor((x - lo) / (hi - lo) * float(slots))
  if k >= slots { slots - 1 } else { k }
}

fn step(b: inout Ball)
    requires 0.0 <= b.x && b.x <= 100.0 && -1.0 <= b.speed && b.speed <= 1.0 && b.bounces < 1000
    ensures 0.0 <= b.x && b.x <= 100.0
    ensures abs(b.speed) == abs(old(b).speed) && b.bounces >= old(b).bounces {
  b.x += b.speed
  if b.x < 0.0 || b.x > 100.0 {
    b.x = clamp(b.x, 0.0, 100.0)
    b.speed = -b.speed
    b.bounces += 1
  }
}

fn total(balls: [Ball]) -> int
    ensures forall i in 0..len(balls): balls[i].bounces == old(balls)[i].bounces {
  var most = 0
  for b in balls { most = max(most, b.bounces) }
  most
}

# Two traps. x * x is never below zero, unless x isn't a number ...
fn square(x: float) -> float ensures result >= 0.0 { x * x }

# ... and adding 1.0 to a large number gives the same number back.
fn next(x: float) -> float requires 0.0 <= x && x <= 1e20 ensures result > x { x + 1.0 }

# Wrong, with ints inside a struct.
fn faster(b: Ball) -> Ball ensures result.bounces > 0 { Ball { x: b.x, speed: b.speed * 2.0, bounces: b.bounces } }
