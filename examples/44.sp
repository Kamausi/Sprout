# A branch that leaves (return, break, continue, fail) gives no value: the others decide the type.
fn a(c: int) -> int { let x = if c > 0 { 1 } else { return 9 }; x + 1 }
fn b(c: int) -> int { let x: int = if c > 0 { 1 } else { return 9 }; x + 1 }
fn d(c: int) -> int { if c > 0 { 5 } else { return 9 } }
fn g(c: int) -> int { 1 + (if c > 0 { 5 } else { return 9 }) }
fn h(c: int) -> int { var s = 0; for i in 0..4 { let y = if i == c { continue } else { i }; s += y }; s }
fn k(c: int) -> int { var s = 0; for i in 0..4 { let y: int = try { if i == c { fail }; i } else { continue }; s += y }; s }
fn m(xs: [int], c: int) -> int { if let v = xs[c] { v } else { return -4 } }
fn q(x: int) -> int { x * 2 }
fn u(c: int) -> int { q(if c > 0 { 5 } else { return 9 }) }
for i in 0..3 { print(a(i), b(i), d(i), g(i), h(i), k(i), m([4, 5], i), u(i)) }
fn n1(c: int) -> float { let x = if c == 0 { 1 } else if c == 1 { 0.5 } else { return 9.0 }; x / 2.0 }
enum K { A, B, C(n: int) }
fn n2(c: int) -> int { let k = if c == 0 { K.A } else if c == 1 { K.B } else { K.C(c) }; let x = match k { A => { return 7 }, B => 10, C(n) => n * 2 }; x + 1 }
fn n3(xs: [int], c: int) -> [int] { let y = if c == 1 { return [0] } else { [c, 1] }; push(y, len(xs)); y }
struct P { a: int, b: float }
fn n4(c: int) -> float { let p = if c < 2 { P { a: c, b: 1.5 } } else { return -1.0 }; p.b + float(p.a) }
fn n5(c: int) -> int <fails> { let p = if c < 2 { c } else { fail }; p + 1 }
fn n6(c: int) -> int { var t = 0; while true { let x = if t > 5 { break } else { c + 1 }; t += x }; t }
fn n7(c: int) -> int { let x = if c == 0 { if c > 5 { return 1 } else { return 2 } } else { c * 3 }; x }
fn n8(c: int) -> str { let s = if c == 0 { return "none" } else { "some" }; s + "!" }
for i in 0..4 { print(n1(i), n2(i), n3([4], i), n4(i), n5(i) or -1, n6(i), n7(i), n8(i)) }
var tot = 0
for i in 0..6 { let z = if i == 3 { continue } else { i }; tot += z }
print(tot)
fn show(c: int) { if c > 0 { print("up") } else { c + 1 } }
show(1)
show(0)

# branches with nothing to give, next to ones whose value isn't wanted
enum Pick { None, Some(n: int) }
fn one(xs: [int], i: int) { add(xs, i) or 0 }
fn add(xs: [int], i: int) -> int <fails> { push(xs, i); if i == 3 { fail }; i }
fn two(xs: [int], i: int) { one(xs, i); push(xs, 2) }
fn mixed(n: int, e: Pick) -> [int] {
  let xs: [int] = []
  for i in 0..n {
    if i % 2 == 1 { one(xs, i) } else { two(xs, i) }
    if i % 2 == 0 { two(xs, 5) } else { one(xs, i) }
    try { one(xs, i); add(xs, i) } else { two(xs, 90) }
    try { add(xs, i); two(xs, 8) } else { one(xs, 70) }
    match e { None => one(xs, 100), Some(k) => two(xs, k) }
    if i == 2 { one(xs, 1) } else if i == 1 { two(xs, 1) } else { for j in 0..2 { one(xs, j) } }
  }
  xs
}
fn last(xs: [int], i: int) { if i > 1 { one(xs, i) } else { two(xs, i) } }
print(mixed(5, Pick.None))
print(mixed(3, Pick.Some(4)))
let ys = [1]
last(ys, 1)
last(ys, 2)
print(ys)
