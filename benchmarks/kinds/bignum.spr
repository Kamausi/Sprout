# 6,000 factorial, digit by digit: nine digits in each number of a list.
fn run(n: int) -> int {
  let d: [int] = [1]
  for f in 2..n + 1 {
    var carry = 0
    for i in 0..len(d) {
      let t = (d[i] or 0) * f + carry
      try { d[i] = t % 1000000000 } else { }
      carry = t / 1000000000
    }
    while carry > 0 { push(d, carry % 1000000000); carry = carry / 1000000000 }
  }
  var sum = 0
  for x in d { var y = x; while y > 0 { sum += y % 10; y = y / 10 } }
  sum * 10000 + len(d)
}
print(run(8000))
