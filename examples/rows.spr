# Loops over a row that ask in every round whether they're at its edge. Rows of every length, also of none at all.
fn row(w: int, seed: int) -> [int] {
  let xs = array(w, 0)
  var q = seed
  for i in 0..w { q = (q * 16807) % 2147483647; try { xs[i] = q / 1000 % 10 } else { } }
  xs
}

# a world whose left side is next to its right side, and whose top is next to its bottom
fn life(w: int, h: int, steps: int) -> int {
  var now = row(w * h, w * 31 + h + 1)
  for i in 0..len(now) { try { now[i] = now[i] % 2 } else { } }
  var then = array(w * h, 0)
  for step in 0..steps {
    for y in 0..h {
      let up = (if y == 0 { h - 1 } else { y - 1 }) * w
      let down = (if y == h - 1 { 0 } else { y + 1 }) * w
      let here = y * w
      for x in 0..w {
        let l = if x == 0 { w - 1 } else { x - 1 }
        let r = if x == w - 1 { 0 } else { x + 1 }
        try {
          let n = now[up + l] + now[up + x] + now[up + r] + now[here + l] + now[here + r] + now[down + l] + now[down + x] + now[down + r]
          then[here + x] = if n == 3 || (n == 2 && now[here + x] == 1) { 1 } else { 0 }
        } else { }
      }
    }
    let old = now
    now = then
    then = old
  }
  var alive = 0
  for v in now { alive += v }
  alive
}

# each one becomes the middle of itself and its neighbours; at the ends, a neighbour that isn't there is itself
fn smooth(xs: [int]) -> [int] {
  let w = len(xs)
  let out = array(w, 0)
  for x in 0..w { try { out[x] = (xs[max(x - 1, 0)] + xs[x] * 2 + xs[min(x + 1, w - 1)]) / 4 } else { } }
  out
}

# around in a ring, with a remainder
fn ring(xs: [int], w: int) -> int {
  var h = 7
  for x in 0..w { h = (h * 31 + (xs[(x + 1) % w or 0] or 0) * 3 + (xs[(x + w - 1) % w or 0] or 0)) % 1000003 }
  h
}

# how many are higher than both neighbours, and what stands at the ends
fn hills(xs: [int]) -> int {
  var n = 0
  for i in 0..len(xs) {
    if i > 0 && i + 1 < len(xs) { if (xs[i] or 0) > (xs[i - 1] or 0) && (xs[i] or 0) > (xs[i + 1] or 0) { n += 1 } } else { n += 100 * (xs[i] or 0) }
  }
  n
}

for w in 0..12 {
  let xs = row(w, 5 + w)
  print(w, "alive:", life(w, 5, 4), life(w, w, 3), " smooth:", smooth(xs), " ring:", ring(xs, w), " hills:", hills(xs))
}
print("larger:", life(64, 40, 20), life(100, 3, 7), sum(smooth(row(1000, 3))), ring(row(1000, 3), 1000), hills(row(1000, 3)))
fn sum(xs: [int]) -> int { var t = 0; for x in xs { t += x }; t }

# as long as it says here, and outside of any function
let xs = row(40, 9)
var h = 0
for x in 0..40 {
  let l = if x == 0 { 39 } else { x - 1 }
  h = (h * 7 + (xs[l] or 0) + (xs[(x + 1) % 40] or 0) * 2) % 10007
}
print("known:", h)

# it fails at the very last one, and all it wrote is put back
fn halfway(ys: [int], w: int) -> int <fails> {
  for x in 0..w { ys[x] = ys[x] * 2 + (if x == 0 { 100 } else { ys[x - 1] }); if x == w - 1 { fail } }
  1
}
let ys = row(9, 4)
print("before:", ys)
print(halfway(ys, 9) or 0, "after:", ys)
print(halfway(ys, 20) or 0, "after:", ys)

# the end is the largest number there is: one more than that is no number
fn far(xs: [int], end: int) -> int {
  var n = 0
  for x in 0..end { if x == end - 1 { return 1000 }; if x + 1 == end { return 2000 }; try { n += xs[x] } else { return n } }
  n
}
print("far:", far(xs, 9223372036854775807), far(xs, 41), far(xs, 7), far(xs, 0))
