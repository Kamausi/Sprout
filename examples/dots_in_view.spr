# Loops whose rounds start with sums of their own and end with something that has to happen in order. The sums are done for several
# rounds at once (sines too), and what's written into bytes goes there row by row. Nobody should see a difference.

# Turns every dot, writes where it is then as two numbers of 4 bytes, and keeps those that lie within reach, one after the other.
fn turned(xs: [float], ys: [float], turn: [float], reach: float, rows: bytes, kept: bytes, who: [int]) -> int {
  var k = 0
  for i in 0..len(xs) {
    try {
      let a = turn[i] * 0.5
      let s = sin(a)
      let c = cos(a)
      let x = xs[i] * c - ys[i] * s
      let y = xs[i] * s + ys[i] * c
      write_f32(rows, 8 * i, x)
      write_f32(rows, 8 * i + 4, y)
      if x * x + y * y <= reach * reach && x >= 0.0 { copy_bytes(kept, 8 * k, rows, 8 * i, 8); who[k] = i; k += 1 }
    } else { }
  }
  k
}
fn look(n: int, odd: float) {
  let xs = array(n, 0.0)
  let ys = array(n, 0.0)
  let turn = array(n, 0.0)
  for i in 0..n { try { xs[i] = float(i * 7 % 20) - 10.0; ys[i] = float(i * 13 % 20) - 10.0; turn[i] = float(i) * 0.75 } else { } }
  try { turn[n / 2] = odd } else { }
  let rows = new_bytes(8 * n)
  let kept = new_bytes(8 * n)
  let who = array(n, -1)
  let k = turned(xs, ys, turn, 9.0, rows, kept, who)
  var sum = 0.0
  for i in 0..k { sum += (read_f32(kept, 8 * i) or 0.0) * float(i + 1) - (read_f32(kept, 8 * i + 4) or 0.0) }
  print(n, "dots,", k, "kept, the last one is", who[k - 1] or -1, "and", who[n - 1] or -1, "comes to", sum)
  print("  the odd one lies at", read_f32(rows, 8 * (n / 2)) or 0.0, read_f32(rows, 8 * (n / 2) + 4) or 0.0)
}
for n in [0, 1, 2, 7, 8, 9, 30, 41] { look(n, 1.0) }

# An angle so large that it takes another way to its sine, one without end, and one that's no number
for odd in [1.0e7, -3.0e15, 1.0 / 0.0, 0.0 / 0.0] { look(30, odd) }

# What the end of a round changes may be what the start of the next one reads: then it's one round after the other
fn chain(xs: [float]) { for i in 0..len(xs) - 1 { try { let a = sin(xs[i]) + 1.0; if a > 0.25 { xs[i + 1] = xs[i + 1] * 0.5 + a } } else { } } }
let xs = [0.5, 1.5, -2.5, 3.5, 0.0, 0.25, -1.0, 2.0, 4.0, 1.0]
chain(xs)
print(xs)

# Out of the loop in the middle, and a total: floats are added in order, one after the other
fn total(xs: [float], most: float) -> float {
  var sum = 0.0
  for i in 0..len(xs) { let part = sqrt(abs(xs[i] or 0.0)) * cos(float(i)); if sum > most { break }; sum += part }
  sum
}
print(total(xs, 100.0), total(xs, 0.5), total([], 1.0))

# Flags, and one of two values for each round
fn sorts(xs: [float], low: [bool], out: [float]) { for i in 0..len(xs) { try { low[i] = xs[i] < 1.0 || xs[i] > 2.5; out[i] = if low[i] { xs[i] * 2.0 - 1.0 } else { cos(xs[i]) } } else { } } }
let low = array(10, false)
let out = array(10, 0.0)
sorts(xs, low, out)
print(low, out)
