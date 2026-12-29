# Loops inside loops where the inner ones are the long ones, left in every way there is. In WebAssembly a long
# inner loop goes on in a copy of its own, and has to hand back all that it changed.
struct Best { at: int, value: float }

fn sieve(n: int) -> int <fails> {                 # one that climbs by a changing step
  var flags = array(n + 1, true)
  var count = 0
  for i in 2..n + 1 {
    if flags[i] { count += 1; var j = i * i; while j <= n { flags[j] = false; j += i } }
  }
  count
}
fn sums(n: int) -> [int] {                        # two inner loops, each changing what the other reads
  var a = 0
  var b = 1
  var out = [0]
  for r in 0..4 {
    for i in 0..n { a = (a + b * i) % 10007; if i == n - r { break } }
    for i in 0..n { if i % 3 == r { continue }; b = (b + a + i) % 9973 }
    push(out, a * 10000 + b)
  }
  out
}
fn find(xs: [int], want: int) -> int {            # returns from the middle of an inner loop
  for round in 0..3 {
    for i in 0..len(xs) { if (xs[i] or 0) + round == want { return i * 10 + round } }
  }
  -1
}
fn upto(xs: [int], n: int) -> int <fails> {       # fails in the middle of one, past the end of the list
  var t = 0
  for r in 0..3 { var i = 0; while i <= n { t += xs[i] + r; i += 1 } }
  t
}
fn tidy(xs: [int], n: int) -> int {               # and what it wrote is undone
  var kept = 0
  for r in 0..3 {
    let got = try { var i = 0; while i <= n { xs[i] = xs[i] + 1; i += 1 }; i } else { -1 }
    kept += got
  }
  kept * 1000 + (xs[0] or 0) + (xs[len(xs) - 1] or 0)
}
fn best(xs: [float]) -> Best {                    # a struct, floats and a list walked through
  var b = Best { at: -1, value: -1.0 }
  for scale in 1..4 {
    var at = 0
    for x in xs { let v = x * float(scale) % 97.0; if v > b.value { b = Best { at: at + scale, value: v } }; at += 1 }
  }
  b
}
fn deep(n: int) -> int {                          # long in the middle, short inside, and long three deep
  var t = 0
  for a in 0..2 {
    for b in 0..n { for c in 0..3 { t = (t * 3 + a + b * c) % 1000003 } }
    for b in 0..2 { var k = n; while k > 0 { t = (t + k * b + a) % 1000003; k -= 1 } }
  }
  t
}
fn collatz(n: int) -> int {                       # one whose length nobody can tell beforehand
  var most = 0
  for i in 1..n { var x = i; var k = 0; while x != 1 { if x % 2 == 0 { x = x / 2 } else { x = 3 * x + 1 }; k += 1 }; if k > most { most = k } }
  most
}
fn big(n: int) -> int {                           # needs ints past 2^53 in an inner loop: done again on JavaScript
  var t = 0
  for r in 1..3 { for i in 0..n { t += 90000000000 * r } }
  t
}

fn marks(xs: [int], n: int) -> int <fails> {      # the outer loop writes too, far into the list, from its first round on
  var t = 0
  var j = 0
  while j <= n { var i = 0; while i < 70000 { t = (t + i * j) % 1000003; i += 1 }; xs[j + 131080] = 1000000007 + t; j += 1 }
  let got = try { xs[0] = 1; xs[1] = 2; xs[n + 131090] } else { -1 }      # and a failure after it is undone
  got + xs[0] + xs[1]
}
fn count(words: [str], want: str) -> int {        # returns from a loop inside a `try` that also changes a map
  var seen: map[int] = dict()
  let got = try {
    seen["a"] = 1
    for r in 0..3 {
      for i in 0..len(words) { if words[i] == want { return i + r }; seen["a"] = (seen["a"] or 0) + 1 }
      if r == 1 { seen["b"] += 1 }
    }
    0
  } else { -(seen["a"] or 0) - 5 }
  got
}
fn look(seen: map[int], xs: [int], want: int) -> int {      # the same with a map from outside
  try {
    seen["looks"] = (seen["looks"] or 0) + 1
    for r in 0..2 { for i in 0..len(xs) { if xs[i] == want { return i } } }
    seen["missing"] = want
    len(xs)
  } else { -2 }
}
fn both(seen: map[int], xs: [int], want: int) -> int {
  try { seen["before"] = want; let at = look(seen, xs, want); seen["at"] = at; at + xs[len(xs)] } else { -(seen["looks"] or 0) - 10 }
}
fn half(n: int) -> int ensures result * 2 <= n + 1 {   # a promise that's checked when it returns from in there
  for r in 0..2 { for i in 0..n { if i * 2 + r >= n { return i } } }
  0
}

var xs = [0]
for i in 1..60000 { push(xs, i * 7919 % 100003) }
var fs = [0.0]
for i in 1..50000 { push(fs, float(i) * 0.37) }
print(sieve(300000) or -1, sums(50000))
print(find(xs, xs[41000] or 0), find(xs, 100005), find([], 1))
print(upto(xs, 59999) or -1, upto(xs, 60000) or -1)
var ys = [0]
for i in 1..40000 { push(ys, i) }
print(tidy(ys, 39999), tidy(ys, 40000))
let b = best(fs)
print(b.at, b.value, deep(40000), collatz(3000), big(70000))
var zs = [5, 6]
for i in 2..131083 { push(zs, i) }
print(marks(zs, 2) or -9, zs[1] or 0, zs[131079] or 0, zs[131080] or 0, zs[131082] or 0, marks(zs, 3) or -9, zs[131080] or 0)
var words = ["w0"]
for i in 1..30000 { push(words, "w" + str(i % 25000)) }
print(count(words, "w24000"), count(words, "none"), count(words, "w24000"), count([], "x"))
print(half(50000), half(50001))
var seen: map[int] = dict()
let there = xs[45000] or 0
print(look(seen, xs, there), both(seen, xs, there), len(seen), look(seen, xs, -1), both(seen, xs, -1), len(seen), seen["looks"] or 0)
