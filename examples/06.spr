# Fully typed numeric code: eligible for the native LLVM backend.
fn fib(n: int) -> int {
  if n < 2 { return n }
  fib(n - 1) + fib(n - 2)
}

fn sum_primes(limit: int) -> int {
  var total = 0
  for n in 2..limit {
    var prime = true
    var d = 2
    while d * d <= n {
      if n % d == 0 { prime = false; break }
      d += 1
    }
    if prime { total += n }
  }
  total
}

print("fib(27) =", fib(32))
print("sum of primes below 50000 =", sum_primes(200000))
