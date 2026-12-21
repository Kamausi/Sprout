# [bool] arrays crossing between backends: WebAssembly keeps one byte per flag in its own memory,
# and flags go in, change and come back without disturbing their neighbours.
fn flip(xs: [bool]) -> int {
  var n = 0
  for i in 0..len(xs) { try { xs[i] = !xs[i]; if xs[i] { n += 1 } } else { n = -1 } }
  n
}
fn evens(n: int) -> [bool] {
  var out: [bool] = []
  for i in 0..n { push(out, i % 2 == 0) }
  out
}
fn count(xs: [bool]) -> int { var n = 0; for x in xs { if x { n += 1 } }; n }
fn undone(n: int, at: int) -> [bool] {             # writes, pushes and pops rolled back byte by byte
  var xs = array(n, true)
  try { xs[at] = false; push(xs, false); xs[at + 1] = false; fail } else { push(xs, false) }
  try { let a = pop(xs); let b = pop(xs); xs[0] = a && b; fail } else { push(xs, true) }
  xs
}
fn mixed(n: int) -> int <fails> {                  # flags beside 8-byte numbers
  var flags = [true, false, true]
  var nums = array(n, 7)
  flags[1] = true
  nums[0] = 1
  push(flags, false); push(flags, true); push(flags, true)
  nums[n - 1] = 2
  var t = 0
  for f in flags { if f { t += 100 } }
  for x in nums { t += x }
  if flags[3] { t = -1 }
  if flags[60] { t = -2 } else { t += 1000 }       # out of range: the else branch
  t + (if pop(flags) { 10000 } else { 0 })
}

var xs = [true, false, false, true, false]
print(flip(xs), xs)
print(evens(9), count(evens(1001)))
print(undone(5, 1))
print(mixed(4) or -9)
print(evens(0), count([]), len(array(-3, true)))
