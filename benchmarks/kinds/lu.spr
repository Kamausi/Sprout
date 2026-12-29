# Solves 500 equations with 500 unknowns: Gaussian elimination, the largest number first.
fn solve(a: [float], b: [float], n: int) -> float <fails> {
  for c in 0..n {
    var top = c
    for r in c + 1..n { if abs(a[r * n + c]) > abs(a[top * n + c]) { top = r } }
    if top != c {
      for k in 0..n { let t = a[c * n + k]; a[c * n + k] = a[top * n + k]; a[top * n + k] = t }
      let t = b[c]; b[c] = b[top]; b[top] = t
    }
    for r in c + 1..n {
      let f = a[r * n + c] / a[c * n + c]
      for k in c..n { a[r * n + k] = a[r * n + k] - f * a[c * n + k] }
      b[r] = b[r] - f * b[c]
    }
  }
  var sum = 0.0
  for q in 0..n {
    let r = n - 1 - q
    var x = b[r]
    for k in r + 1..n { x -= a[r * n + k] * b[k] }
    b[r] = x / a[r * n + r]
    sum += b[r]
  }
  sum
}
fn run(n: int, rounds: int) -> float {
  var total = 0.0
  var s = 7
  for q in 0..rounds {
    let a: [float] = []
    let b: [float] = []
    for i in 0..n * n { s = (s * 16807) % 2147483647; push(a, float(s % 2000 - 1000) / 100.0) }
    for i in 0..n { s = (s * 16807) % 2147483647; push(b, float(s % 2000 - 1000) / 100.0) }
    total += solve(a, b, n) or 0.0
  }
  total
}
print(round(run(500, 4) * 1000.0))
