# Two million random floats, sorted by the language's own sort.
fn run(n: int) -> int {
  let xs: [float] = []
  var s = 7
  for i in 0..n { s = (s * 16807) % 2147483647; push(xs, float(s) / 1000.0 - 1000000.0) }
  sort(xs)
  var t = 0.0
  for i in 0..n { if i % 1000 == 0 { t += (xs[i] or 0.0) * float(i % 7 + 1) } }
  floor(t)
}
print(run(2000000))
