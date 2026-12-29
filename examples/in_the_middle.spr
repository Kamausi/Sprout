# Lists that grow and shrink in the middle of something: a struct or a list being written out, or the arguments of a call.
# How long they are by then is counted once, not once for each place the compiler keeps the value in.
struct Pair { a: int, b: int }
enum Way { Two(a: int, b: int), None }

fn add(xs: [int], v: int) -> int { push(xs, v); v }
fn grows(xs: [int], c: int) -> int {
  let n = len(xs)
  let p = Pair { a: if c > 3 { push(xs, 1); 3 } else { push(xs, 2); 4 }, b: 1 }
  (xs[n + 1] or -7) + p.a * 100
}
fn listed(xs: [int], c: int) -> int {
  let n = len(xs)
  let l = [if c > 3 { push(xs, 1); 3 } else { push(xs, 2); 4 }, 5]
  (xs[n + 1] or -7) + (l[0] or 0) * 100
}
fn shrinks(xs: [int], ys: [int]) -> int {
  try { let p = Pair { a: xs[1], b: pop(xs) }; p.a + p.b + ys[2] } else { -3 }
}
fn cases(xs: [int]) -> int {
  let n = len(xs)
  let w = Way.Two(add(xs, 1), add(xs, 2))
  match w { Two(a, b) => { a * 10 + b + (xs[n + 2] or -9) * 100 } None => { 0 } }
}
fn largest(xs: [int]) -> int { let n = len(xs); max(add(xs, 5), pop(xs) or 0) + (xs[n] or -9) * 100 }

let xs = [5, 6, 7]
print(grows(xs, 2), grows(xs, 9), listed(xs, 2), listed(xs, 9), xs)
print(shrinks(xs, []), shrinks([1], [1, 2, 3]), shrinks([1, 2], [1, 2, 3]), xs)
print(cases(xs), largest(xs), xs)

# The same in code outside functions
let ps = [Pair { a: 4, b: 5 }, Pair { a: 6, b: 7 }]
let none: [Pair] = []
try { print(Pair { a: ps[1].a, b: pop(xs) }, pop(ps), none[2].b) } else { print("no such place") }
print(ps, xs)

# A place that is looked at twice in a round is there the second time. That says nothing about the first.
fn spread(n: int, p: int) -> [int] {
  let zs = array(n, 7)
  for i in 0..n { try { zs[i + p] = (if zs[i + p] % 2 == 0 { zs[i + p] / 2 } else { zs[i + p] * 3 + 1 }) } else { } }
  zs
}
fn ends(zs: [int]) -> [int] { [zs[0] or -1, zs[1] or -1, zs[len(zs) - 2] or -1, zs[len(zs) - 1] or -1] }
for p in [0, 1, -1, 500] { print(p, ends(spread(400, p)), ends(spread(70, p * 3))) }
let steps = [2, -2]
for p in steps {
  let zs = array(300, 9)
  for i in 0..300 { try { zs[i + p] = zs[i + p] * 3 - i } else { } }
  print(p, ends(zs))
}
