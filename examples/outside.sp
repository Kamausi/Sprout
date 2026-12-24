# Code outside functions: natively, what no function mentions is as good as a variable of a function's own, so it's as fast as inside
# one. What a function does mention can change at every call.
struct Spot { x: int, y: int, name: str }
let w = 40
let h = 30
let grid: [int] = array(w * h, 0)
var count = 0
var last = Spot { x: -1, y: -1, name: "none" }
let trail: [str] = []
fn note(x: int, y: int) -> int { count += 1; last.x = x; last.y = y; push(trail, str(x) + ":" + str(y)); count }
fn spoil() <fails> { count = 0; last.name = "spoiled"; push(trail, "spoiled"); fail }

# a grid, with a list that only the code outside functions knows and one that a function writes in
try {
  for y in 0..h { for x in 0..w { grid[y * w + x] = (x * x + y * 3) % 10 } }
  for round in 0..3 {
    let next: [int] = array(w * h, 0)
    for y in 1..h - 1 {
      for x in 1..w - 1 {
        let at = y * w + x
        next[at] = (grid[at] + grid[at - 1] + grid[at + 1] + grid[at - w] + grid[at + w]) % 10
        if next[at] == 9 && x % 8 == y % 5 { let k = note(x, y) }
      }
    }
    for i in 0..len(grid) { grid[i] = next[i] }
  }
} else { print("never") }
var sum = 0
for v in grid { sum = (sum * 3 + v) % 1000007 }
print(sum, count, last, len(trail), trail[0] or "-")

# flags, and the numbers that are left
let n = 5000
let off: [bool] = array(n + 1, false)
let primes: [int] = []
try {
  for i in 2..n + 1 {
    if off[i] { continue }
    push(primes, i)
    var j = i * i
    while j <= n { off[j] = true; j += i }
  }
} else { print("never") }
print(len(primes), primes[len(primes) - 1] or 0)

# what a failure puts back: only here (`mine`), and where functions look as well (`count`, `last`, `trail`)
var mine = 1
let own: [int] = [1, 2, 3]
let words: map[int] = dict()
for k in 0..4 {
  try {
    mine += 10; own[k] = mine; words["w" + str(k)] = k; push(own, k)
    last = Spot { x: k, y: k, name: "try " + str(k) }
    if k % 2 == 1 { spoil() }
    count += 100
  } else { mine -= 1; print("undone", k, mine, own, len(words), count, last, len(trail)) }
}
print(mine, own, words, count, last)

# `if let`, a match and a loop over structs, texts and maps
enum Shape { Dot, Box(w: int, h: int), Name(of: str) }
let spots = [Spot { x: 1, y: 2, name: "a" }, Spot { x: 3, y: 4, name: "b" }]
for &s in spots { s.x += s.y; s.name = s.name + "!" }
for s in spots { let copy = s; print(copy.name, s.x) }
for shape in [Shape.Dot, Shape.Box(3, 4), Shape.Name("tree")] {
  match shape { Dot => { print("dot") } Box(a, b) => { let k = note(a, b); print("box", a * b, k) } Name(t) => { print(t + "s") } }
}
var line = ""
for c in "outside" { line = c + line; if let v = words["w" + str(len(line))] { line = line + str(v) } }
print(line, len(line))
for key in words { print(key, words[key] or -1) }

# nothing comes out of these: only that they went well counts
fn fill(xs: [int], i: int) <fails> { xs[i] = 5 }
if let u = if len(own) > 3 { fill(own, 2) } else { fill(own, 9) } { print("filled", own) } else { print("no", own) }
if let u = { own[0] = 9; fill(own, 99) } { print("filled", own) } else { print("no", own) }
if let u = try { fill(own, 99) } else { fill(own, 0) } { print("filled", own) } else { print("no", own) }
