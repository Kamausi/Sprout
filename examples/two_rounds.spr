# Float loops that WebAssembly runs two rounds at a time, and the cases where it mustn't.
fn pull(m: [float], x: [float], v: [float], steps: int) <fails> {      # every pair once: v[i] gathers, v[j] moves along
  let n = len(m)
  for s in 0..steps {
    for i in 0..n {
      for j in i + 1..n {
        let d = x[i] - x[j]
        let g = 0.01 / (d * d * sqrt(d * d) + 0.1)
        v[i] = v[i] - d * m[j] * g
        v[j] = v[j] + d * m[i] * g
      }
    }
    for i in 0..n { x[i] += 0.01 * v[i] }
  }
}
fn smear(a: [float], b: [float], n: int) <fails> { for j in 0..n { a[j + 1] = b[j] * 0.5 + 1.0 } }     # a and b may be one list
fn total(a: [float], w: [float], k: int) -> float <fails> {            # a[k] is read by every round after the one that reaches it
  var t = 0.0
  for j in 0..len(a) { a[j] = a[j] / 3.0 + a[k]; t += a[j] / w[j] }
  t
}
fn row(c: [float], a: [float], b: [float], n: int) <fails> {           # one matrix times another
  for i in 0..n { for k in 0..n { for j in 0..n { c[i * n + j] = c[i * n + j] + a[i * n + k] * b[k * n + j] } } }
}
fn all() -> float <fails> {
  var m = [1.0, 0.5, 0.25, 2.0, 0.125]
  var x = [0.0, 1.5, 3.5, -2.0, 7.25]
  var v = [0.0, 0.1, 0.0, -0.1, 0.0]
  pull(m, x, v, 1000)
  print(x)
  print(v)
  var p = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0]
  smear(p, p, 5)
  print(p)
  var q = [9.0, 8.0, 7.0, 6.0, 5.0, 4.0]
  smear(q, p, 5)
  print(q)
  let t = total(p, q, 3)
  print(p, t)
  var c = array(9, 0.0)
  row(c, [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.5], [0.5, 0.0, 1.0, 1.5, 2.0, 0.25, 3.0, 0.1, 0.2], 3)
  print(c)
  t
}
print(all() or -1.0)
