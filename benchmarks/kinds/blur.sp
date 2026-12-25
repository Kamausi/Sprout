# Makes a picture of 1,000 by 1,000 less sharp, across and down, ten times.
fn across(a: [float], b: [float], w: int, h: int) <fails> {
  for y in 0..h {
    for x in 2..w - 2 {
      let i = y * w + x
      b[i] = a[i - 2] * 0.0625 + a[i - 1] * 0.25 + a[i] * 0.375 + a[i + 1] * 0.25 + a[i + 2] * 0.0625
    }
  }
}
fn down(a: [float], b: [float], w: int, h: int) <fails> {
  for y in 2..h - 2 {
    for x in 0..w {
      let i = y * w + x
      b[i] = a[i - 2 * w] * 0.0625 + a[i - w] * 0.25 + a[i] * 0.375 + a[i + w] * 0.25 + a[i + 2 * w] * 0.0625
    }
  }
}
fn run(w: int, h: int, rounds: int) -> float {
  let a: [float] = []
  var s = 7
  for i in 0..w * h { s = (s * 16807) % 2147483647; push(a, float(s % 256)) }
  let b = array(w * h, 0.0)
  try { for r in 0..rounds { across(a, b, w, h); down(b, a, w, h) } } else { return -1.0 }
  var sum = 0.0
  for x in a { sum += x }
  sum
}
print(round(run(1000, 1000, 10)))
