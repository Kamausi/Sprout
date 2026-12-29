# The shortest way between any two of 500 towns.
fn run(n: int) -> int {
  let d: [int] = []
  var s = 7
  for i in 0..n * n { s = (s * 16807) % 2147483647; push(d, if s % 5 == 0 { 1 + s % 1000 } else { 1000000 }) }
  try {
    for i in 0..n { d[i * n + i] = 0 }
    for k in 0..n {
      for i in 0..n {
        let a = d[i * n + k]
        for j in 0..n { d[i * n + j] = min(d[i * n + j], a + d[k * n + j]) }
      }
    }
  } else { return -1 }
  var sum = 0
  for x in d { sum += x }
  sum
}
print(run(500))
