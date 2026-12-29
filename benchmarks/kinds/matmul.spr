# Two square matrices of floats multiplied, each one list of n * n.
fn make(n: int, k: int) -> [float] { let out: [float] = []; for i in 0..n * n { push(out, float((i * k + 1) % 97) / 7.0) }; out }
fn mul(a: [float], b: [float], n: int) -> [float] {
  let c: [float] = array(n * n, 0.0)
  for i in 0..n { for k in 0..n {
    let x = a[i * n + k] or 0.0
    for j in 0..n { try { c[i * n + j] += x * b[k * n + j] } else { } }
  } }
  c
}
fn run(n: int) -> int {
  let c = mul(make(n, 3), make(n, 5), n)
  var t = 0.0
  for x in c { t += x }
  floor(t)
}
print(run(500))
