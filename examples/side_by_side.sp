# Small structs of numbers are kept as those numbers, side by side, natively: in registers, and in a list one after the other. It has to
# look just like a struct in a place of its own: a value when it's stored or handed over, a place when it's `&place`, and put back when
# something fails.
struct V { x: float, y: float }
struct Ball { id: int, at: V, on: bool }
struct Shelf { name: str, first: Ball, all: [Ball] }
enum Thing { None, Round(b: Ball), Flat(n: int, v: V, s: str) }

fn v(x: float, y: float) -> V { V { y: y, x: x } }
fn ball(id: int) -> Ball { Ball { on: id % 2 == 0, at: v(id * 1.5, 0.5), id: id } }
fn plus(a: V, b: V) -> V { V { x: a.x + b.x, y: a.y + b.y } }
fn move(b: inout Ball, by: V) { b.at = plus(b.at, by); b.id += 100 }
fn trade(a: inout Ball, b: inout Ball) { let t = a; a = b; b = t }
fn longer(xs: [Ball]) -> int { push(xs, ball(len(xs) + 50)); len(xs) }
fn tag(b: inout Ball, n: int) { b.id = n }

# ---- lists of them, in a function: also as WebAssembly
fn total(xs: [Ball]) -> float { var t = v(0.0, 0.0); for b in xs { if b.on { t = plus(t, b.at) } }; t.x * 10.0 + t.y }
fn build(n: int) -> [Ball] { let xs: [Ball] = []; for i in 0..n { push(xs, ball(i)) }; xs }
fn work(n: int) -> [Ball] {
  let xs = build(n)
  for &b in xs { b.at.x += 0.25; if b.id == 3 { b = ball(30) } }
  try {
    xs[0].at.y = 7.0
    xs[1] = xs[2]
    xs[2].at = xs[0].at
    move(&xs[2], v(1.0, 1.0))
    trade(&xs[0], &xs[4])
    let last = pop(xs)
    push(xs, last)
    push(xs, pop(xs))
  } else { }
  xs
}
let xs = work(6)
print(xs)
print(total(xs), len(xs), xs[1] == xs[2] or false, xs[1] == ball(2) or false)

# ---- what a failure puts back: fields, whole ones, what's left past the end of a list, and what `for &b` and functions wrote
fn spoil(xs: [Ball], at: int) -> int {
  try {
    xs[0].id = -1
    xs[1].at.y = -1.0
    xs[2] = ball(99)
    trade(&xs[0], &xs[3])
    move(&xs[1], v(5.0, 5.0))
    for &b in xs { b.on = !b.on; b.at = v(0.0, 0.0) }
    let a = pop(xs)
    let b = pop(xs)
    push(xs, b)
    push(xs, ball(77))
    push(xs, a)
    for i in 0..20 { push(xs, ball(i)) }
    xs[0].id += 5
    xs[at].id
  } else { -5 }
}
print(spoil(xs, 1000), xs)
print(spoil(slice(xs, 0, 5) or [], 4), xs)

var g = ball(1)
var shelf = Shelf { name: "s", first: ball(8), all: [ball(9)] }
fn outside(fails_at: int) -> int <fails> {
  g.at.x = 4.5
  g = Ball { id: 5, at: g.at, on: true }
  move(&g, g.at)
  shelf.first.at.y = 9.5
  shelf.first = g
  move(&shelf.first, v(1.0, 2.0))
  move(&shelf.all[0], v(1.0, 2.0))
  shelf.all[0].at.x *= 3.0
  if fails_at > 0 { fail }
  g.id
}
print(outside(1) or -1, g, shelf)
print(outside(0) or -1, g, shelf)
fn half(b: inout Ball, n: int) -> int <fails> { b.id = 1000; b.at.x = 0.0; if n == 0 { fail }; b.id }
print(half(&g, 0) or -1, g, half(&xs[1], 0) or -1, xs[1] or ball(0), half(&shelf.first, 0) or -1, shelf.first)
print(half(&g, 1) or -1, g, half(&xs[1], 1) or -1, xs[1] or ball(0), half(&shelf.first, 1) or -1, shelf.first)
fn inside(n: int) -> Ball { var b = ball(4); let r = half(&b, n) or -1; try { b.at.y = 3.0; b = plusId(b, r); if n < 2 { fail } } else { }; b }
fn plusId(b: Ball, n: int) -> Ball { Ball { id: b.id + n, at: b.at, on: b.on } }
print(inside(0), inside(1), inside(2))

# ---- the place is looked up when the other arguments are known: the list has grown and moved by then
let small = [ball(1)]
try { tag(&small[0], longer(small)); tag(&small[0], longer(small)); tag(&small[1], longer(small) + longer(small) + longer(small)) } else { print("no") }
print(small)
# ---- a loop over a list that grows, and one that fails half way
fn grow(xs: [Ball]) -> int { var n = 0; for b in xs { n += b.id; if len(xs) < 9 { push(xs, b) } }; n }
print(grow(small), len(small))
for &b in small { try { b.id = 7; b.at.x = 70.0; if b.on { fail } } else { b.at.y = 1.25 } }
print(small)

# ---- in other things, and lists that start empty
let things = [Thing.Round(ball(3)), Thing.Flat(4, v(1.0, 2.0), "t"), Thing.None]
for t in things { match t { Round(b) => { print(b.at, b) } Flat(n, w, s) => { print(n, w.y, s) } None => { print("none") } } }
print(things, things[0] == Thing.Round(ball(3)) or false, things[1] == Thing.Flat(4, v(1.0, 2.5), "t") or true)
let none: [Ball] = []
print(concat(none, small) == small, len(concat(none, none)), concat([], [v(1.0, 2.0)]), concat([v(1.0, 2.0)], []))
let e = slice(small, 1, 1) or small
push(e, ball(6)); push(e, ball(7))
print(e, array(2, v(-0.0, 0.0)), array(2, ball(5)), array(0, ball(5)))
let grid = [[v(1.0, 2.0)], [], [v(3.0, 4.0), v(5.0, 6.0)]]
try { grid[2][1].x = 50.0; push(grid[1], grid[2][1]); print(grid) } else { print("no") }
if let b = small[1] { print(b.id) }
if let b = small[100] { print(b.id) } else { print("not there") }
print((small[100] or ball(12)).at, str(ball(2)), "{v(0.5, 1.0)}", join([v(1.0, 2.0), v(3.0, 4.0)], " + "))
let nan = v(0.0 / 0.0, 1.0)
print(nan == nan, nan != nan, [nan] == [nan], v(0.0, 1.0) == v(-0.0, 1.0), ball(2) == ball(2), ball(2) != ball(4))
