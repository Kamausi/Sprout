# The sieve over `bytes` (1 byte per flag) instead of `[bool]` (8 bytes per flag).
fn sieve(n: int) -> int <fails> {
  var flags = new_bytes(n + 1)
  var count = 0
  var i = 2
  while i <= n {
    if flags[i] == 0 {
      count += 1
      var j = i * i
      while j <= n { flags[j] = 1; j += i }
    }
    i += 1
  }
  count
}
print(sieve(20000000) or -1)
