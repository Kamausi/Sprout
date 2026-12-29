# Lists of flags that a sieve switches: the compiler keeps these as bits, 64 to a word. They must behave like any other
# list: the same flags, the same length, and the same failure for a place that isn't there.
fn sieve(n: int) -> [bool] <fails> {
  var on = array(n, true)
  for i in 0..min(n, 2) { on[i] = false }
  var i = 2
  while i * i < n {
    if on[i] {
      var j = i * i
      while j < n { on[j] = false; j += i }
    }
    i += 1
  }
  on
}
fn total(flags: [bool]) -> int { var c = 0; for x in flags { if x { c += 1 } }; c }
for n in [-5, 0, 1, 2, 3, 63, 64, 65, 127, 128, 129, 1000, 100000] {
  let flags = sieve(n) or [true]
  print(n, len(flags), total(flags), flags[len(flags) - 1] or false)
}

# pairs of primes two apart, and the longest stretch without any
fn gaps(n: int) -> [int] <fails> {
  var on = array(n + 1, true)
  for i in 2..n + 1 {
    if on[i] {
      var j = i + i
      while j <= n { on[j] = false; j += i }
    }
  }
  var twins = 0
  for i in 2..n - 1 { if on[i] && on[i + 2] { twins += 1 } }
  var longest = 0
  var at = 0
  var i = 2
  while i <= n {
    let start = i
    while i <= n && !(on[i] or true) { i += 1 }
    if i - start > longest { longest = i - start; at = start }
    while i <= n && (on[i] or false) { i += 1 }
  }
  [twins, longest, at]
}
print(gaps(100) or [], gaps(1000) or [], gaps(50000) or [])

# a limit past the end of the list: the last write fails, and so does the call
fn past(n: int, limit: int, step: int) -> int <fails> {
  var on = array(n, false)
  for i in 1..3 {
    var j = i
    while j < limit { on[j] = true; j += step * i }
  }
  var c = 0
  for x in on { if !x { c += 1 } }
  c
}
print(past(1000, 1000, 1) or -1, past(1000, 1001, 1) or -1, past(1000, 1000, 7) or -1, past(1000, 1003, 7) or -1, past(1000, 5000, 40) or -1)
print(past(1000, 1000, 999) or -1, past(1000, 1000, 5000000000000) or -1, past(1000, 1001, 100) or -1)

# lights: person k switches every k-th one; writes under `try` go back when it fails
fn lights(n: int, people: int) -> [int] <fails> {
  var out: [int] = []
  for round in 0..2 {
    var on = array(n, round == 1)
    for k in 1..people + 1 {
      var j = k
      if k % 3 == 0 { while j < len(on) { on[j] = true; j += k } } else { while j < len(on) { on[j] = false; j += k } }
    }
    try { on[0] = true; on[1] = true; if round == 1 { fail } } else { push(out, -1) }
    var c = 0
    for i in 0..n { if on[i] { c += 1 } }
    push(out, c)
    if on[0] { push(out, 1) }
    if on[1] { push(out, 1) }
  }
  out
}
print(lights(10, 4) or [], lights(500, 30) or [], lights(10000, 200) or [])

# a value whose own code switches other flags of the same byte
fn order(n: int) -> [int] <fails> {
  var on = array(n, true)
  for i in 2..n { var j = i * i; while j < n { on[j] = false; j += i } }
  on[8] = if on[7] { on[9] = true; on[10] = true; true } else { false }
  on[11] = if on[8] { on[8] = false; on[13] = false; false } else { true }
  var out: [int] = []
  for i in 0..n { if on[i] { push(out, i) } }
  out
}
print(order(40) or [])
