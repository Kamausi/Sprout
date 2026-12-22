# Arrays inside structs, enums and other arrays. An array is shared, not copied: two places can hold
# the same one, and sorting or growing it shows in both, whichever backend runs the function.
struct Grid { w: int, h: int, cells: [float] }
struct Team { name_id: int, scores: [int] }
enum Move { Stay, Path(steps: [int]) }

fn blank(w: int, h: int) -> Grid {
  let cells: [float] = []
  for i in 0..w * h { push(cells, float(i % 7)) }
  Grid { w: w, h: h, cells: cells }
}
fn blur(g: Grid) -> Grid {
  let out = blank(g.w, g.h)
  for y in 1..g.h - 1 { for x in 1..g.w - 1 {
    let i = y * g.w + x
    try { out.cells[i] = (g.cells[i - 1] + g.cells[i + 1] + g.cells[i - g.w] + g.cells[i + g.w]) / 4.0 } else { }
  } }
  out
}
fn total(g: Grid) -> float { var t = 0.0; for c in g.cells { t += c }; t }
let big = blur(blur(blank(400, 300)))      # more than the memory WebAssembly starts with
print(total(big), big.cells[401] or -1.0)

# rows of rows: big enough that copying one row in makes the memory grow
fn triangle(n: int) -> [[int]] {
  let rows: [[int]] = []
  for i in 0..n { let r: [int] = []; for k in 0..i { push(r, i * k % 1000) }; push(rows, r) }
  rows
}
fn sums(rows: [[int]]) -> [int] { let out: [int] = []; for r in rows { var t = 0; for x in r { t += x }; push(out, t) }; out }
let rows = triangle(900)
let s = sums(rows)
print(len(rows), s[1] or -1, s[450] or -1, s[899] or -1)

# the same array in several places stays the same array
fn finish(teams: [Team], all: [[int]]) {
  for t in teams { sort(t.scores); push(t.scores, 0 - t.name_id) }
  for r in all { push(r, 100) }
}
let red = [30, 10, 20]
let blue = [5, 9, 1]
let teams = [Team { name_id: 1, scores: red }, Team { name_id: 2, scores: blue }, Team { name_id: 3, scores: red }]
finish(teams, [red, blue])
print(red, blue)
push(red, 7)
for t in teams { print(t.name_id, t.scores) }

# one array passed twice
fn shift(from: [int], to: [int]) { for i in 1..len(from) { try { to[i] = from[i - 1] } else { } } }
let line = [1, 2, 3, 4]
shift(line, line)
print(line)
shift(line, red)
print(red)

# sort: not-a-number last, equal zeros in the order they stood, undone by a failure
fn order(xs: [float], undo: bool) -> int <fails> { for i in 0..1 { sort(xs) }; if undo { fail }; len(xs) }
let nan = 0.0 / 0.0
let fs = [2.5, 0.0, nan, -0.0, -1.5, 0.0]
print(order(fs, true) or -1, fs)
print(order(fs, false) or -1, fs)
for x in fs { if x == 0.0 { print(1.0 / x) } }     # 0.0, -0.0, 0.0
fn best(xs: [int], keep: int) -> int {
  var t = 0
  for i in 0..2 { try { sort(xs); t += xs[0] * 10 + xs[len(xs) - 1]; xs[keep] = 99; push(xs, 50) } else { t += 1000 } }
  t
}
let nums = [4, 2, 8]
print(best(nums, 9), nums)                 # xs[9] fails: the old order comes back
print(best(nums, 1), nums)
fn flags(bs: [bool]) -> int { var n = 0; for i in 0..1 { sort(bs) }; for b in bs { if b { n += 1 } }; n }
let bs = [true, false, true, false]
print(flags(bs), bs)

# enums that hold arrays
fn walk(ms: [Move]) -> int {
  var n = 0
  for m in ms { match m { Stay => { n += 1 }, Path(steps) => { for x in steps { n += x }; push(steps, n) } } }
  push(ms, Move.Path([n]))
  n
}
let steps = [1, 2, 3]
let moves = [Move.Stay, Move.Path(steps), Move.Path(steps)]
print(walk(moves), steps, len(moves))
print(walk(moves), steps)

# a number past 2^53 sends the call back to JavaScript, with nothing changed twice
fn huge(ts: [Team], n: int) -> int { var t = 9007199254740000; for x in ts { push(x.scores, 1); t += n }; t }
print(huge(teams, 3), red)
print(huge(teams, 900), red)

# one row of a big grid, many times
fn row(rows: [[int]], i: int) -> int <fails> { var t = 0; for x in rows[i] { t += x }; t }
var t = 0
for i in 0..300 { t += row(rows, i * 3) or 0 }
print(t)
