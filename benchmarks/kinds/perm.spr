# Goes through all orders of ten things, one after the other, and adds up a sum for each.
fn next(p: [int]) -> bool <fails> {
  var i = len(p) - 2
  while i >= 0 && (p[i] or 0) >= (p[i + 1] or 0) { i -= 1 }
  if i < 0 { return false }
  var j = len(p) - 1
  while (p[j] or 0) <= (p[i] or 0) { j -= 1 }
  let t = p[i]; p[i] = p[j]; p[j] = t
  var lo = i + 1
  var hi = len(p) - 1
  while lo < hi { let u = p[lo]; p[lo] = p[hi]; p[hi] = u; lo += 1; hi -= 1 }
  true
}
fn run(n: int) -> int {
  let p: [int] = []
  for i in 0..n { push(p, i) }
  var best = 0
  var more = true
  try {
    while more {
      var sum = 0
      for i in 0..n { sum += p[i] * i * (i % 3 + 1) }
      best = max(best, sum)
      more = next(p)
    }
  } else { return -1 }
  best
}
print(run(10))
