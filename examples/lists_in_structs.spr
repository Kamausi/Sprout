# Loops over lists and numbers that are in a struct, or that stand outside all functions. The compiler gives such a loop variables of its
# own for whatever stays the same while it runs, and then it's as fast as a loop over plain lists. What changes on the way has to show at once.

# --- two lists that change places after every step ---
struct Life { now: [int], next: [int], w: int, h: int, steps: int }
fn life(w: int, h: int) -> Life {
  let l = Life { now: array(w * h, 0), next: array(w * h, 0), w: w, h: h, steps: 0 }
  try { for i in [1, w + 2, 2 * w, 2 * w + 1, 2 * w + 2] { l.now[i] = 1 } } else { print("too small") }
  l
}
fn around(l: Life, x: int, y: int) -> int {
  var n = 0
  for dy in -1..2 { for dx in -1..2 { if dx != 0 || dy != 0 { n += l.now[((y + dy + l.h) % l.h or 0) * l.w + ((x + dx + l.w) % l.w or 0)] or 0 } } }
  n
}
fn run(l: inout Life, steps: int) -> int {
  var alive = 0
  for s in 0..steps {
    alive = 0
    for y in 0..l.h { for x in 0..l.w {
      let n = around(l, x, y)
      let on = if n == 3 || (n == 2 && l.now[y * l.w + x] == 1 or false) { 1 } else { 0 }
      try { l.next[y * l.w + x] = on } else { }
      alive += on
    } }
    let old = l.now
    l.now = l.next
    l.next = old
    l.steps += 1
  }
  alive
}
var glider = life(9, 7)
print(run(&glider, 30), glider.steps, sum_of(glider.now), sum_of(glider.next))
fn sum_of(xs: [int]) -> int { var s = 0; for i in 0..len(xs) { s += (xs[i] or 0) * i }; s }

# --- a struct of lists, all or nothing ---
struct Dots { x: [float], v: [float], wall: float, bounces: int }
fn move(d: inout Dots, dt: float) -> bool {
  try {
    for i in 0..len(d.x) {
      d.x[i] += d.v[i] * dt
      if d.x[i] > d.wall || d.x[i] < 0.0 { d.v[i] = 0.0 - d.v[i]; d.bounces += 1 }
      if d.bounces > 5 { fail }
    }
    true
  } else { false }
}
var dots = Dots { x: [0.5, 1.5, 2.5], v: [1.0, -2.0, 0.5], wall: 3.0, bounces: 0 }
for i in 0..6 { print(move(&dots, 0.5), dots.x, dots.bounces) }

# --- another struct, or another list, comes in its place while the loop runs ---
struct Size { w: int, h: int }
struct Sheet { cells: [int], size: Size }
fn grow(s: inout Sheet) { s.cells = concat(s.cells, [len(s.cells)]); s.size = Size { w: s.size.w + 1, h: s.size.h } }
fn walk(s: inout Sheet, turns: int) -> int {
  var h = 0
  for i in 0..turns { h = (h * 31 + s.size.w * 10 + s.size.h + len(s.cells) + (s.cells[i] or 7)) % 1000003; if i % 2 == 0 { grow(&s) } }
  h
}
var sheet = Sheet { cells: [5, 4, 3], size: Size { w: 3, h: 1 } }
let before = sheet
print(walk(&sheet, 7), sheet, before)

# --- the same struct under two names ---
fn both(sheets: [Sheet]) -> int {
  var h = 0
  for &s in sheets { for i in 0..3 { h = h * 7 % 1000003 + s.size.w + (s.cells[0] or 0); try { sheets[0].size.w += 5; sheets[1].cells = [i] } else { } } }
  h
}
let sheets = [Sheet { cells: [1], size: Size { w: 1, h: 1 } }, Sheet { cells: [2], size: Size { w: 2, h: 2 } }]
print(both(sheets), sheets)

# --- lists outside all functions ---
var prices = [3, 1, 4, 1, 5]
let counts = [2, 7, 1, 8, 2]
var tax = 2
fn worth() -> int { var s = 0; for i in 0..len(prices) { s += (prices[i] or 0) * (counts[i] or 0) + tax }; s }
fn raise() { prices = concat(prices, [tax]); tax += 1 }
fn odd() -> int { var s = 0; for i in 0..6 { s = s * 3 + (prices[i] or 9) + tax; if i % 2 == 1 { raise() } }; s }
print(worth(), odd(), worth(), prices, tax)
print(try { counts[0] = 50; prices[2] = counts[0] + tax; counts[9] = 1; "all" } else { "nothing" }, counts, prices)
