# Numbers that travel: through lists under two names, fields, maps, enum values, functions and variables that everyone sees.
# Natively the compiler works out from the whole program how large a number in each of those can get, and then divides the quick way
# and leaves out checks. So in each part here all numbers are small, but for one that comes in by a side door, too large for 32 bits.
struct Point { x: int, y: int }
struct Shelf { rows: [int], most: int }
struct Box { rows: [int] }
enum Parcel { Nothing, Two(a: int, b: int), Many(all: [int], times: int) }
let big = 2147483648

print("two names for one list")
let a = [6, 10]
let b = a
push(b, big)
let n1 = a[2] or 0
print(n1 / 7, n1 % 1000, n1 * 3)
let a2 = [6, 10]
var b2 = [1]
b2 = a2
try { b2[1] = -big } else { print("no") }
let n2 = a2[1] or 0
print(n2 / 7, n2 % 1000, -n2)

print("a list in a list")
let grid = [[1, 2], [3, 4]]
fn row(g: [[int]], y: int) -> [int] { g[y] or [0] }
let second = row(grid, 1)
push(second, big + 1)
let n3 = grid[1][2] or 0
print(n3 / 7, n3 % 1000, n3 * 3)
let grid2 = [[1, 2], [3, 4]]
for line in grid2 { push(line, big + 2) }
let n4 = grid2[1][2] or 0
print(n4 / 7, n4 % 1000, n4 * 3)
let grid3 = [[1, 2], [3, 4]]
if let line = grid3[0] { push(line, big + 3) }
let n5 = grid3[0][2] or 0
print(n5 / 7, n5 % 1000, n5 * 3)
let deep = [5]
let stack: [[int]] = []
push(stack, deep)
let top = pop(stack) or [0]
push(top, big + 4)
let n6 = deep[1] or 0
print(n6 / 7, n6 % 1000, n6 * 3)

print("fields")
fn move(p: inout Point, by: int) { p.x += by; p.y = p.x % 100 }
var p = Point { x: 4294967290, y: 6 }
move(&p, 10)
print(p.x / 7, p.x % 1000, p.x * 3, p.y * 3)
let mine = [1, 2]
var shelf = Shelf { rows: mine, most: 3 }
fn fill(s: inout Shelf, n: int) { push(s.rows, n); s.most = max(s.most, n - 1) }
fill(&shelf, big + 5)
let n7 = mine[2] or 0
print(n7 / 7, n7 % 1000, n7 * 3, shelf.most / 7)
let yours = [1, 2]
var box = Box { rows: [0] }
box.rows = yours
push(box.rows, big + 6)
let n8 = yours[2] or 0
print(n8 / 7, n8 % 1000, n8 * 3)

print("maps")
let hall = [1, 2]
let rooms: map[[int]] = dict()
rooms["hall"] = hall
for room in values(rooms) { push(room, big + 7) }
let n9 = hall[2] or 0
print(n9 / 7, n9 % 1000, n9 * 3)
let ages: map[int] = dict()
ages["old"] = 4294967290
ages["old"] += 10
let n10 = ages["old"] or 0
print(n10 / 7, n10 % 1000, n10 * 3)

print("enum values")
let all = [4, 5]
fn send(n: int) -> Parcel { if n > 2 { Parcel.Many(all, n) } else if n > 1 { Parcel.Two(n, big + 8) } else { Parcel.Nothing } }
for n in 1..4 {
  match send(n) {
    Nothing => { print("nothing") }
    Two(x, y) => { print(y / 7, y % 1000, y * 3, x * 3) }
    Many(l, times) => { push(l, big * times) }
  }
}
let n11 = all[2] or 0
print(n11 / 7, n11 % 1000, n11 * 3)

print("kept outside, and given back early")
var kept = [1]
fn keep(l: [int]) { kept = l }
fn last(early: bool) -> [int] {
  if early { return kept }
  [7]
}
let own = [8, 9]
keep(own)
push(last(true), big + 9)
let n12 = own[2] or 0
print(n12 / 7, n12 % 1000, n12 * 3, last(false))
var seen = 3
fn see() { seen = big + 10 }
see()
print(seen / 7, seen % 1000, seen * 3)

print("one of two")
let few = [1]
let one = [2]
push((if len(few) > 5 { one } else { few }), big + 11)
let n13 = few[1] or 0
print(n13 / 7, n13 % 1000, n13 * 3)
let this = [1]
let that = [2]
push((if len(this) > 0 { this } else { that }), big + 17)
let n19 = this[1] or 0
print(n19 / 7, n19 % 1000, n19 * 3)
let first = [1]
let other = [2]
push((try { if len(few) > 1 { fail }
  first } else { other }), big + 12)
let n14 = other[1] or 0
print(n14 / 7, n14 % 1000, n14 * 3)
let some = [3]
push([few][7] or some, big + 13)
let n15 = some[1] or 0
print(n15 / 7, n15 % 1000, n15 * 3)
let n16 = (if len(few) > 9 { [1] } else { [big + 14] })[0] or 0
print(n16 / 7, n16 % 1000, n16 * 3)

print("copies, and one number many times")
let copy = slice(concat([1, 2], [big + 15]), 1, 3) or [0]
let n17 = copy[1] or 0
print(n17 / 7, n17 % 1000, n17 * 3)
let n18 = array(3, big + 16)[2] or 0
print(n18 / 7, n18 % 1000, n18 * 3)

print("loops")
fn total(l: [int]) -> int { var t = 0; for x in l { t += x }; t }
fn sevenths(l: [int]) -> int { var t = 0; for i in 0..len(l) { try { t += l[i] / 7 } else { t = -1 } }; t }
let many = array(40, 3)
let same = many
for i in 0..40 { try { same[i] = i * big - 7 } else { print("no") } }
print(total(many), sevenths(many))

print("and one that doesn't fit, however far it came")
let far = [5]
let there = [far]
try { there[0][0] = 4611686018427387904 } else { print("no") }
let near = there[0] or [0]
try { near[0] += near[0] - 1 } else { print("no") }
print(far[0] or 0)
print((far[0] or 0) + 1)
