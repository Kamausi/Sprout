# Who keeps what alive: arguments, structs passed to functions, conditions that call functions, and small structs made and dropped.
struct Empty { }
struct One { a: int }
struct Pair { a: int, b: float }
struct Named { name: str, at: Pair, list: [int] }
enum Shape { Dot, Circle(r: float), Box(w: float, h: float, name: str) }

var kept = Named { name: "first " + str(1), at: Pair { a: 1, b: 1.5 }, list: [1, 2, 3] }
var nums = [1, 2, 3]
var count = 0

fn replace() -> int { kept = Named { name: "new " + str(count), at: Pair { a: count, b: 0.5 }, list: [count, count] }; nums = [count, 7]; count += 1; count }
fn look(n: Named, k: int) -> str <fails> { n.name + ":" + str(n.at.a + n.list[0]) + ":" + str(k) }
fn look_late(n: Named) -> str <fails> { let k = replace(); n.name + ":" + str(n.at.a + n.list[0]) + ":" + str(k) }
fn first(xs: [int], k: int) -> int <fails> { xs[0] * 100 + k }
fn plain(k: int) -> int <fails> { if k > 5 { fail }; k * 2 }
fn total(xs: [int]) -> int { var t = 0; for x in xs { t += x }; t }
# a safe neighbour, then ones that throw away what the first argument came from
print(look(kept, total(nums)) or "?", first(nums, total(kept.list)) or -1)
print(look(kept, replace()) or "?", first(nums, replace()) or -1)
print(look_late(kept) or "?", first(kept.list, replace()) or -1)
print(kept == kept, nums == nums, kept.name, len(nums))

# the same with nothing around it that would put the freeing off
fn steady(n: Named) -> str { let k = replace(); let m = replace(); n.name + " " + str(n.at.a) + " " + str(len(n.list)) + " " + str(m) }
fn steady_list(xs: [int]) -> str { let k = replace(); let m = replace(); str(xs[0] or -1) + " " + str(len(xs)) + " " + str(total(xs) + m) }
print(steady(kept))
print(steady(kept))
print(steady_list(nums), steady_list(kept.list))

# conditions: one only reads, the others change something and then fail, which has to be undone
fn bump(xs: [int], k: int) -> int <fails> { xs[0] = xs[0] + 1000; if k > 1 { fail }; xs[0] }
fn grow(xs: [int], k: int) -> int <fails> { push(xs, k); if k > 1 { fail }; len(xs) }
fn note(k: int) -> int <fails> { count += 100; if k > 1 { fail }; count }
fn move(p: inout Pair, k: int) -> int <fails> { p.a = p.a + 5; if k > 1 { fail }; p.a }
fn deep(xs: [int], k: int) -> int <fails> { let y = plain(k); bump(xs, k) + y }
let xs = [5, 6]
var p = Pair { a: 1, b: 2.0 }
for k in 0..8 {
  if plain(k) > 3 { print("read", k) } else { print("no", k) }
  if bump(xs, k) > 0 { print("bump", xs) } else { print("bump undone", xs) }
  if grow(xs, k) > 0 { print("grow", xs) } else { print("grow undone", xs) }
  if note(k) > 0 { print("note", count) } else { print("note undone", count) }
  if move(&p, k) > 0 { print("move", p.a) } else { print("move undone", p.a) }
  if deep(xs, k) > 0 { print("deep", xs) } else { print("deep undone", xs) }
  print(plain(k) or -1, (bump(xs, k) or -1), xs)
}

# many small structs of different sizes, made and dropped in turn: each keeps its own values
fn pair(k: int) -> Pair { Pair { a: k, b: float(k) * 0.5 } }
fn shape(k: int) -> Shape { if k % 3 == 0 { Shape.Dot } else if k % 3 == 1 { Shape.Circle(float(k)) } else { Shape.Box(float(k), 2.0, "box " + str(k)) } }
fn area(s: Shape) -> float { match s { Dot => 0.0, Circle(r) => r * r, Box(w, h, name) => w * h + float(len(name)) } }
var held: [Pair] = []
var shapes: [Shape] = []
var ones: [One] = []
var empties: [Empty] = []
var sum = 0.0
for k in 0..3000 {
  let q = pair(k)
  sum += q.b + area(shape(k)) + float(One { a: k }.a)
  if k % 7 == 0 { push(held, q); push(shapes, shape(k)); push(ones, One { a: k }); push(empties, Empty { }) }
  if k % 50 == 49 { try { pop(held); pop(shapes); pop(ones); pop(empties) } else { print("empty") } }
}
var check = 0.0
for h in held { check += float(h.a) - h.b }
for s in shapes { check += area(s) }
for o in ones { check += float(o.a) }
print(sum, check, len(held), len(empties), shapes[1] or Shape.Dot, ones[2] or One { a: -1 })

# many kinds of struct, some of different sizes, some holding text
struct T1 { f1: int }
struct T2 { f1: int, f2: int }
struct T3 { f1: int, f2: int, f3: int }
struct T4 { f1: int, f2: int, f3: int, f4: int }
struct T5 { f1: int, f2: int, f3: int, f4: int, f5: int, s: str }
struct T6 { f1: int, f2: int, f3: int, f4: int, f5: int, f6: int }
struct T7 { f1: int, f2: int, f3: int, f4: int, f5: int, f6: int, f7: int }
struct T8 { f1: int, f2: int, f3: int, f4: int, f5: int, f6: int, f7: int, f8: int }
struct T9 { f1: int, f2: int, f3: int, f4: int, f5: int, f6: int, f7: int, f8: int, f9: int }
struct T10 { f1: int, f2: int, f3: int, f4: int, f5: int, f6: int, f7: int, f8: int, f9: int, f10: int, s: str }
struct T11 { f1: int, f2: int, f3: int, f4: int, f5: int, f6: int, f7: int, f8: int, f9: int, f10: int, f11: int }
struct T12 { f1: int, f2: int, f3: int, f4: int, f5: int, f6: int, f7: int, f8: int, f9: int, f10: int, f11: int, f12: int }
struct T13 { f1: int, f2: int, f3: int, f4: int, f5: int, f6: int, f7: int, f8: int, f9: int, f10: int, f11: int, f12: int, f13: int }
struct T14 { f1: int, f2: int, f3: int, f4: int, f5: int, f6: int, f7: int, f8: int, f9: int, f10: int, f11: int, f12: int, f13: int, f14: int }
struct T15 { f1: int, f2: int, f3: int, f4: int, f5: int, f6: int, f7: int, f8: int, f9: int, f10: int, f11: int, f12: int, f13: int, f14: int, f15: int, s: str }
struct T16 { f1: int, f2: int, f3: int, f4: int, f5: int, f6: int, f7: int, f8: int, f9: int, f10: int, f11: int, f12: int, f13: int, f14: int, f15: int, f16: int }
fn mixed(k: int) -> int {
  let a1 = T1 { f1: k + 1 }
  let a2 = T2 { f1: k + 2, f2: k + 4 }
  let a3 = T3 { f1: k + 3, f2: k + 6, f3: k + 9 }
  let a4 = T4 { f1: k + 4, f2: k + 8, f3: k + 12, f4: k + 16 }
  let a5 = T5 { f1: k + 5, f2: k + 10, f3: k + 15, f4: k + 20, f5: k + 25, s: str(k) }
  let a6 = T6 { f1: k + 6, f2: k + 12, f3: k + 18, f4: k + 24, f5: k + 30, f6: k + 36 }
  let a7 = T7 { f1: k + 7, f2: k + 14, f3: k + 21, f4: k + 28, f5: k + 35, f6: k + 42, f7: k + 49 }
  let a8 = T8 { f1: k + 8, f2: k + 16, f3: k + 24, f4: k + 32, f5: k + 40, f6: k + 48, f7: k + 56, f8: k + 64 }
  let a9 = T9 { f1: k + 9, f2: k + 18, f3: k + 27, f4: k + 36, f5: k + 45, f6: k + 54, f7: k + 63, f8: k + 72, f9: k + 81 }
  let a10 = T10 { f1: k + 10, f2: k + 20, f3: k + 30, f4: k + 40, f5: k + 50, f6: k + 60, f7: k + 70, f8: k + 80, f9: k + 90, f10: k + 100, s: str(k) }
  let a11 = T11 { f1: k + 11, f2: k + 22, f3: k + 33, f4: k + 44, f5: k + 55, f6: k + 66, f7: k + 77, f8: k + 88, f9: k + 99, f10: k + 110, f11: k + 121 }
  let a12 = T12 { f1: k + 12, f2: k + 24, f3: k + 36, f4: k + 48, f5: k + 60, f6: k + 72, f7: k + 84, f8: k + 96, f9: k + 108, f10: k + 120, f11: k + 132, f12: k + 144 }
  let a13 = T13 { f1: k + 13, f2: k + 26, f3: k + 39, f4: k + 52, f5: k + 65, f6: k + 78, f7: k + 91, f8: k + 104, f9: k + 117, f10: k + 130, f11: k + 143, f12: k + 156, f13: k + 169 }
  let a14 = T14 { f1: k + 14, f2: k + 28, f3: k + 42, f4: k + 56, f5: k + 70, f6: k + 84, f7: k + 98, f8: k + 112, f9: k + 126, f10: k + 140, f11: k + 154, f12: k + 168, f13: k + 182, f14: k + 196 }
  let a15 = T15 { f1: k + 15, f2: k + 30, f3: k + 45, f4: k + 60, f5: k + 75, f6: k + 90, f7: k + 105, f8: k + 120, f9: k + 135, f10: k + 150, f11: k + 165, f12: k + 180, f13: k + 195, f14: k + 210, f15: k + 225, s: str(k) }
  let a16 = T16 { f1: k + 16, f2: k + 32, f3: k + 48, f4: k + 64, f5: k + 80, f6: k + 96, f7: k + 112, f8: k + 128, f9: k + 144, f10: k + 160, f11: k + 176, f12: k + 192, f13: k + 208, f14: k + 224, f15: k + 240, f16: k + 256 }
  a1.f1 + a1.f1 + a2.f1 + a2.f2 + a3.f1 + a3.f3 + a4.f1 + a4.f4 + a5.f1 + a5.f5 + a6.f1 + a6.f6 + a7.f1 + a7.f7 + a8.f1 + a8.f8 + a9.f1 + a9.f9 + a10.f1 + a10.f10 + a11.f1 + a11.f11 + a12.f1 + a12.f12 + a13.f1 + a13.f13 + a14.f1 + a14.f14 + a15.f1 + a15.f15 + a16.f1 + a16.f16 + len(a10.s)
}
var all = 0
for k in 0..2000 { all += mixed(k) }
print(all)
