# matrix: small matrices and linear equations.
#
#   import matrix
#   let a = matrix.of([[2.0, 1.0], [1.0, 3.0]]) or matrix.identity(2)
#   print(matrix.solve(a, [3.0, 5.0]) or [])        # 2x + y = 3, x + 3y = 5  ->  [0.8, 1.4]

# rows * cols numbers, one row after the other.
struct Matrix { rows: int, cols: int, data: [float] }

fn zeros(rows: int, cols: int) -> Matrix requires rows >= 0 && cols >= 0 { Matrix { rows: rows, cols: cols, data: array(rows * cols, 0.0) } }

fn identity(n: int) -> Matrix requires n >= 0 {
  let m = zeros(n, n)
  for i in 0..n { try { m.data[i * n + i] = 1.0 } else { } }
  m
}

# From a list of rows. Fails if they aren't all the same length.
fn of(rows: [[float]]) -> Matrix <fails> {
  let cols = len(rows[0] or [])
  let data: [float] = []
  for row in rows {
    if len(row) != cols { fail }
    for x in row { push(data, x) }
  }
  Matrix { rows: len(rows), cols: cols, data: data }
}

fn at(m: Matrix, row: int, col: int) -> float <fails> {
  if col < 0 || col >= m.cols { fail }
  m.data[row * m.cols + col]
}

fn transpose(m: Matrix) -> Matrix {
  let t = zeros(m.cols, m.rows)
  for r in 0..m.rows { for c in 0..m.cols { try { t.data[c * m.rows + r] = m.data[r * m.cols + c] } else { } } }
  t
}

fn add(a: Matrix, b: Matrix) -> Matrix requires a.rows == b.rows && a.cols == b.cols {
  let out: [float] = []
  for i in 0..len(a.data) { push(out, (a.data[i] or 0.0) + (b.data[i] or 0.0)) }
  Matrix { rows: a.rows, cols: a.cols, data: out }
}

fn scale(m: Matrix, k: float) -> Matrix {
  let out: [float] = []
  for x in m.data { push(out, x * k) }
  Matrix { rows: m.rows, cols: m.cols, data: out }
}

fn mul(a: Matrix, b: Matrix) -> Matrix requires a.cols == b.rows {
  let m = zeros(a.rows, b.cols)
  try { product(a.data, b.data, m.data, a.rows, a.cols, b.cols) } else { }
  m
}
fn product(a: [float], b: [float], out: [float], n: int, k: int, m: int) <fails> {
  for i in 0..n { for j in 0..k {
    let x = a[i * k + j]
    for c in 0..m { out[i * m + c] += x * b[j * m + c] }
  } }
}

# The x with a * x = b. Fails when there isn't exactly one. (Gaussian elimination, each time
# dividing by the largest number left in the column, so small ones don't blow up the rounding.)
fn solve(a: Matrix, b: [float]) -> [float] <fails> requires a.rows == a.cols && len(b) == a.rows {
  let m: [float] = []
  for x in a.data { push(m, x) }
  let x: [float] = []
  for v in b { push(x, v) }
  let d = reduce(m, x, a.rows, 1)
  if d == 0.0 { fail }
  x
}

# The determinant: 0.0 when the rows don't point in different directions.
fn det(a: Matrix) -> float requires a.rows == a.cols {
  let m: [float] = []
  for x in a.data { push(m, x) }
  let none: [float] = []
  reduce(m, none, a.rows, 0) or 0.0
}

# The matrix that undoes a. Fails when there is none.
fn inverse(a: Matrix) -> Matrix <fails> requires a.rows == a.cols {
  let m: [float] = []
  for x in a.data { push(m, x) }
  let out = identity(a.rows)
  let d = reduce(m, out.data, a.rows, a.rows)
  if d == 0.0 { fail }
  out
}

# Works a (n by n) down to a triangle, doing the same to the k columns of b, then solves back up
# into b. Returns the determinant; stops at 0.0.
fn reduce(a: [float], b: [float], n: int, k: int) -> float <fails> {
  var d = 1.0
  for c in 0..n {
    var best = c
    for r in c + 1..n { if abs(a[r * n + c]) > abs(a[best * n + c]) { best = r } }
    let p = a[best * n + c]
    if p == 0.0 || p != p { return 0.0 }
    if best != c {
      d = -d
      for j in 0..n { let t = a[c * n + j]; a[c * n + j] = a[best * n + j]; a[best * n + j] = t }
      for j in 0..k { let t = b[c * k + j]; b[c * k + j] = b[best * k + j]; b[best * k + j] = t }
    }
    d *= p
    for r in c + 1..n {
      let f = a[r * n + c] / p
      if f != 0.0 {
        for j in c..n { a[r * n + j] -= f * a[c * n + j] }
        for j in 0..k { b[r * k + j] -= f * b[c * k + j] }
      }
    }
  }
  if k > 0 {
    var r = n - 1
    while r >= 0 {
      let p = a[r * n + r]
      for j in 0..k {
        var s = b[r * k + j]
        for c in r + 1..n { s -= a[r * n + c] * b[c * k + j] }
        b[r * k + j] = s / p
      }
      r -= 1
    }
  }
  d
}
