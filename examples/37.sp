# Contracts that are checked as the program runs and old(...).
import rand

struct P { x: int }

# old(...) is the value from when the function started, for structs, elements and globals too
fn bump(p: inout P, n: int) requires n >= 0 ensures p.x == old(p.x) + n { for i in 0..n { p.x += 1 } }
fn raise(ps: [P], n: int) requires len(ps) > 0 ensures ps[0].x == old(ps[0].x) + n { for i in 0..n { try { ps[0].x += 1 } else { } } }
var total = 0
fn count(n: int) ensures total == old(total) + n { for i in 0..n { total += 1 } }

fn add(xs: [int], n: int) -> int
    requires forall i in 0..len(xs): xs[i] >= 0
    ensures len(xs) == len(old(xs)) + n && result >= old(len(xs))
    ensures n == 0 || exists i in 0..len(xs): xs[i] == n - 1 {
  for i in 0..n invariant len(xs) >= i { push(xs, i) }
  assert len(xs) >= n
  len(xs)
}
fn halve(n: int) -> int requires n > 0 ensures 0 <= result && result < 64 {
  var x = n
  var steps = 0
  while x > 1 invariant x >= 1 decreases x { x = x / 2; steps += 1 }
  steps
}

var p = P { x: 1 }
bump(&p, 3)
bump(&p, 50000)
print(p.x)
let ps = [P { x: 5 }]
raise(ps, 4)
print(ps)
count(3)
print(total)
let xs = [4]
print(add(xs, 3), xs, add(xs, 0))
print(halve(1), halve(1000000))
let r = rand.seeded(7)
var sum = 0
for i in 0..1000 { sum += rand.between(r, 0, 10) }
print(sum)
print(halve(0))        # stops here: requires n > 0
