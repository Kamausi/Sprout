# Three hundred thousand short texts, sorted by the language's own sort.
fn run(n: int) -> int {
  let xs: [str] = []
  var s = 7
  for i in 0..n { s = (s * 16807) % 2147483647; push(xs, "k" + str(s % 1000000) + "-" + str(i % 10)) }
  sort(xs)
  var t = 0
  for i in 0..n { if i % 100 == 0 { t = (t * 31 + (to_int(slice(xs[i] or "", 1, 3) or "0") or 0) + len(xs[i] or "")) % 1000000007 } }
  t
}
print(run(300000))
