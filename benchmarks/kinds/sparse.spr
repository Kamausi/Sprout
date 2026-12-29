# A table that's mostly empty, times a row of numbers: 200,000 lines with 20 numbers in each, ten times.
fn times(starts: [int], cols: [int], vals: [float], x: [float], out: [float]) <fails> {
  for r in 0..len(out) {
    var sum = 0.0
    for k in starts[r]..starts[r + 1] { sum += vals[k] * x[cols[k]] }
    out[r] = sum
  }
}
fn run(n: int, each: int, rounds: int) -> float {
  let starts: [int] = [0]
  let cols: [int] = []
  let vals: [float] = []
  var s = 7
  for r in 0..n {
    for k in 0..each { s = (s * 16807) % 2147483647; push(cols, s % n or 0); push(vals, float(s % 100) / 1000.0) }
    push(starts, len(cols))
  }
  var x = array(n, 1.0)
  var y = array(n, 0.0)
  try { for q in 0..rounds { times(starts, cols, vals, x, y); let t = x; x = y; y = t } } else { return -1.0 }
  var sum = 0.0
  for v in x { sum += v }
  sum
}
print(round(run(200000, 20, 10) * 1000.0))
