# The largest stretch of an endless table of fractions (spectral norm), 2,000 by 2,000 of it.
fn cell(i: int, j: int) -> float { 1.0 / float((i + j) * (i + j + 1) / 2 + i + 1) }
fn times(v: [float], out: [float], turned: bool) <fails> {
  let n = len(v)
  for i in 0..n {
    var sum = 0.0
    if turned { for j in 0..n { sum += cell(j, i) * v[j] } } else { for j in 0..n { sum += cell(i, j) * v[j] } }
    out[i] = sum
  }
}
fn run(n: int) -> float {
  let u = array(n, 1.0)
  let v = array(n, 0.0)
  let t = array(n, 0.0)
  try {
    for q in 0..5 { times(u, t, false); times(t, v, true); times(v, t, false); times(t, u, true) }
    var a = 0.0
    var b = 0.0
    for i in 0..n { a += u[i] * v[i]; b += v[i] * v[i] }
    sqrt(a / b)
  } else { -1.0 }
}
print(round(run(2000) * 1000000000.0))
