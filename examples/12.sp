# Compile-time code: one mechanism, no new keywords in the library.
# A `type` parameter makes a function a pattern the compiler fills in for each type you use;
# fields(T), field(v, f) and friends ask about the type while compiling; comptime { } runs
# ordinary Sprout while compiling and bakes the value in. What's left is plain typed code,
# so it all runs native too (Native ▸).
import json

struct Pos { x: float, y: float }
struct Unit { name: str, hp: int, pos: Pos, tags: [str] }

# 1. Generics by specialization: one copy per element type
fn total(T: type, xs: [T]) -> T {
  var s = zero(T)
  for x in xs { s += x }
  s
}
print(total(int, [1, 2, 3]), total(float, [0.5, 0.25]))

# 2. Libraries that feel built in: json.encode / json.decode are generated for Unit
let u = Unit { name: "scout", hp: 12, pos: Pos { x: 1.5, y: -2.0 }, tags: ["fast"] }
let text = json.encode(Unit, u)
print(text)

# 3. Your own reflection: equality and a diff for any struct, written once
fn same(T: type, a: T, b: T) -> bool {
  if is_struct(T) {
    for f in fields(T) { if !same(field_type(T, f), field(a, f), field(b, f)) { return false } }
    return true
  }
  if is_array(T) {
    if len(a) != len(b) { return false }
    for i in 0..len(a) { if !same(elem(T), a[i] or zero(elem(T)), b[i] or zero(elem(T))) { return false } }
    return true
  }
  a == b
}
let back = json.decode(Unit, text) or u
print(back.name, back.pos.y, same(Unit, back, u))

fn changes(T: type, a: T, b: T) -> [str] {
  var out: [str] = []
  for f in fields(T) {
    let ft = field_type(T, f)
    if !same(ft, field(a, f), field(b, f)) { push(out, f + ": " + str(field(a, f)) + " -> " + str(field(b, f))) }
  }
  out
}
var hurt = u
hurt.hp -= 5
print(changes(Unit, u, hurt))

# 4. comptime { }: work done while compiling, only the answer ships
let PRIMES = comptime {
  var ps: [int] = []
  for n in 2..100 {
    var prime = true
    for d in 2..n { if d * d <= n && n % d == 0 { prime = false } }
    if prime { push(ps, n) }
  }
  ps
}
print(len(PRIMES), "primes below 100, the last is", PRIMES[len(PRIMES) - 1] or 0)
