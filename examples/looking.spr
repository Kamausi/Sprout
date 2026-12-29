# Loops that only look for something and leave when they find it: several places are asked at once.
# Loops in which only every so-manieth round does anything: they go straight from one of those to the next.
# What comes out is what the loop as written gives, also at the ends, below 0 and with nan.

fn in_order(xs: [int]) -> bool {
  for i in 1..len(xs) { if xs[i - 1] > xs[i] { return false } }
  true
}

fn differ(a: [float], b: [float]) -> int {     # the first place where two lists aren't the same, or -1
  for i in 0..min(len(a), len(b)) { if a[i] != b[i] { return i } }
  if len(a) == len(b) { -1 } else { min(len(a), len(b)) }
}

fn holds(xs: [int], y: int) -> bool {
  for x in xs { if x == y { return true } }
  false
}

fn off(flags: [bool], from: int) -> int {      # the first that's off, from here on
  var i = from
  while i < len(flags) {
    if !flags[i] { break }
    i += 1
  }
  i
}

fn far(xs: [float], from: float, most: float) -> int {
  for i in 0..len(xs) {
    if abs(xs[i] - from) > most || xs[i] != xs[i] { return i }
  }
  -1
}

var xs: [int] = []
for i in 0..100 { push(xs, i * 3) }
print(in_order(xs), holds(xs, 297), holds(xs, 298))
try { xs[99] = 5 } else { }
print(in_order(xs), holds(xs, 5))
try { xs[1] = -1 } else { }
print(in_order(xs), holds([], 0), in_order([4]))

var a = array(70, 1.5)
var b = array(70, 1.5)
print(differ(a, b), far(a, 1.0, 0.5), far(a, 1.0, 0.4))
try { b[69] = float("nan"); a[69] = float("nan") } else { }      # nan is not the same as nan
print(differ(a, b), far(a, 1.0, 0.5))
push(a, 2.0)
try { b[41] = -1.5 } else { }
print(differ(a, b), differ([], a), differ(a, []))

var flags = array(90, true)
print(off(flags, 0), off(flags, 90), off(flags, 95))
for i in [80, 33, 8, 7, 0] { try { flags[i] = false } else { }; print(off(flags, 0), off(flags, i + 1)) }

# Every so-manieth: also from below 0 (where % gives a number below 0, or 0), and with & instead.
fn sevens(from: int, to: int, rest: int) -> [int] {
  let out: [int] = []
  for i in from..to { if i % 7 == rest { push(out, i) } }
  out
}
fn eighths(from: int, to: int) -> [int] {
  let out: [int] = []
  for i in from..to { if i & 7 == 5 { push(out, i) } }
  out
}
print(sevens(-15, 15, 0), sevens(-15, 15, 1), sevens(3, 3, 3), sevens(3, 4, 3))
print(eighths(-20, 20), sevens(9223372036854775790, 9223372036854775807, 0))

fn uneven(n: int) -> int {                     # the body may move the counter and the end
  var i = 0
  var to = n
  var sum = 0
  while i <= to {
    if i % 5 == 0 && i != 10 { sum = sum * 10 + i % 7; if i == 20 { i += 3 }; if sum % 2 == 1 { to -= 2 } }
    i += 1
  }
  sum * 100 + i
}
print(uneven(4), uneven(5), uneven(40), uneven(63))
