# Sieve of Eratosthenes: array writes and tight int loops.
fn sieve(n: int) -> int <fails> {
  var flags = array(n + 1, true)
  var count = 0
  var i = 2
  while i <= n {
    if flags[i] {
      count += 1
      var j = i * i
      while j <= n { flags[j] = false; j += i }
    }
    i += 1
  }
  count
}
print(sieve(20000000) or -1)
