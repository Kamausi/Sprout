# A function's struct parameter is a value: it stays as it was, however the original changes meanwhile.
struct In { n: int }
struct Box { x: int, part: In, all: [In] }
struct Other { x: int }

var home = Box { x: 1, part: In { n: 1 }, all: [In { n: 1 }] }
var far = Other { x: 0 }

fn bump() { home.x += 1 }
fn deeper() { bump() }
fn inside() { home.part.n += 10 }
fn swap() { home.part = In { n: 77 } }
fn aside() { far.x += 1 }
fn grow(b: inout Box) { b.x += 100 }
fn whole(b: inout Box) { b = Box { x: 9, part: In { n: 9 }, all: [] } }

fn direct(b: Box) -> int { home.x += 1; b.x }
fn called(b: Box) -> int { deeper(); b.x }
fn nested(b: Box) -> int { inside(); b.part.n }
fn swapped(b: Box) -> int { swap(); b.part.n }
fn just_inner(i: In) -> int { inside(); i.n }
fn twice(a: inout Box, b: Box) -> int { grow(&a); b.x }
fn replaced(a: inout Box, b: Box) -> int { whole(&a); b.x * 10 + b.part.n }
fn safe(b: Box) -> int { aside(); b.x }                 # nothing here can change a Box: no copy needed
fn relist(b: Box) -> int { push(b.all, In { n: 5 }); len(b.all) }   # a list inside is shared
fn again(b: Box, depth: int) -> int { if depth > 0 { let r = again(b, depth - 1); return r + b.x }; bump(); b.x }

print(direct(home), home.x)
print(called(home), home.x)
print(nested(home), home.part.n)
print(swapped(home), home.part.n)
print(just_inner(home.part), home.part.n)
var b = Box { x: 3, part: In { n: 4 }, all: [] }
print(twice(&b, b), b.x)
print(replaced(&b, b), b.x)
print(safe(home), home.x, far.x)
print(relist(home), len(home.all))
print(again(home, 3), home.x)

# the same for a loop's variable
var ins = [In { n: 1 }, In { n: 2 }]
fn poke(at: int) <fails> { ins[at].n += 50 }
var seen: [int] = []
var i = 0
for v in ins { try { poke(i) } else { }; push(seen, v.n); i += 1 }
print(seen, ins)
for v in ins { aside(); push(seen, v.n) }
print(seen, far.x)
fn local(xs: [In]) -> int <fails> { var t = 0; for v in xs { xs[0].n += 1; t = t * 100 + v.n }; t }
print(local([In { n: 1 }, In { n: 2 }]) or -1)

# ints of every size, in lists, in structs in lists, sorted, and undone
struct Pair { a: int, f: float, ok: bool }
fn sizes(xs: [int], ps: [Pair]) -> [int] {
  push(xs, -1)
  push(xs, 4294967296 * 3 + 5)
  push(xs, 0 - 4294967296 * 3 - 5)
  push(xs, 2147483648)
  push(xs, -2147483649)
  for x in xs { push(ps, Pair { a: x, f: float(x) / 2.0, ok: x > 0 }) }
  sort(xs)
  var out: [int] = []
  for p in ps { push(out, p.a + (if p.ok { 1 } else { -1 })) }
  out
}
let some = [9007199254740991, 0, -9007199254740991, 7]
let pairs = [Pair { a: -9007199254740991, f: 0.5, ok: true }]
print(sizes(some, pairs))
print(some)
print(pairs)
fn undo(xs: [int]) -> int { try { xs[0] = -8589934593; xs[1] = xs[99]; 1 } else { xs[0] or -1 } }
print(undo(some), some[0] or -1)
