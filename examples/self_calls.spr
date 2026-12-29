# Short functions that call themselves: the compiler puts one copy of the function in place of each call.
# Each copy needs variables of its own, and must leave, fail and stop just as a call does.
fn fib(n: int) -> int { if n < 2 { n } else { fib(n - 1) + fib(n - 2) } }
fn swapped(a: int, b: int) -> int { if a <= 0 { b } else { let c = a - 1; let d = swapped(b - 1, c); a * 100 + b * 10 + d - swapped(c - 1, b) } }
fn early(n: int, sum: int) -> int { if n == 0 { return sum }; let k = n * 2; if k % 3 == 0 { return early(n - 1, sum + k) + k }; early(n - 1, sum + 1) - k }
fn changes(n: int) -> int { var x = n; if n > 0 { x = x * 3; let y = changes(n - 1); x += y; x = x - changes(n - 2) }; x }
fn stops(n: int) -> int <fails> { if n < 0 { fail }; if n % 7 == 3 { stops(-1) } else if n == 0 { 1 } else { stops(n - 1) + n } }
fn is_even(n: int) -> bool { if n == 0 { true } else { is_odd(n - 1) } }
fn is_odd(n: int) -> bool { if n == 0 { false } else { is_even(n - 1) } }
fn halves(x: float, n: int) -> float { if n == 0 { x } else { halves(x / 2.0, n - 1) + halves(x, n - 1) / 4.0 } }
fn fill(xs: [int], i: int) <fails> { if i < len(xs) { xs[i] = i * i; fill(xs, i + 1); if i == 5 && xs[4] == 16 { fail } } }
struct P { x: int, y: float }
fn walk(p: P, n: int) -> P { if n == 0 { p } else { walk(P { x: p.x + n, y: p.y * 0.5 }, n - 1) } }
fn acker(m: int, n: int) -> int { if m == 0 { n + 1 } else if n == 0 { acker(m - 1, 1) } else { acker(m - 1, acker(m, n - 1)) } }

for n in 0..12 { print(fib(n), swapped(n, n / 2), early(n, 1), changes(n), stops(n) or -1, is_even(n), halves(8.0, n)) }
print(fib(24), acker(2, 5), walk(P { x: 1, y: 64.0 }, 5))
let few = [0, 0, 0]
let many = [0, 0, 0, 0, 0, 0, 0, 0]
if let u = fill(few, 0) { print("filled") } else { print("undone") }
if let u = fill(many, 0) { print("filled") } else { print("undone") }
print(few, many)

# Where there's no room for another copy, the start of the function goes before the call, up to where it would call itself:
# tests that change nothing, and what it does if they settle it. Anything else must still happen exactly once.
fn trib(n: int) -> int { if n < 3 { return if n == 2 { 1 } else { 0 } }; trib(n - 1) + trib(n - 2) + trib(n - 3) }
fn up(n: int, to: int) -> int { if n >= to { n } else { up(n + 1, to) + up(n + 3, to) } }
fn choose(n: int, k: int) -> int { if k == 0 || k == n { return 1 }; if k > n { return 0 }; choose(n - 1, k - 1) + choose(n - 1, k) }
fn moves(n: int, a: int, b: int, c: int, log: [int]) { if n > 0 { moves(n - 1, a, c, b, log); push(log, a * 10 + b); moves(n - 1, c, b, a, log) } }
fn note(log: [int], x: int) -> int { push(log, x); x }
fn noisy(n: int, log: [int]) -> int { if note(log, n) <= 0 { return 0 }; if n == 3 { push(log, 33) }; noisy(n - 1, log) + noisy(n - 2, log) + 1 }
fn sorted(n: int) -> str { if n < 0 { "" } else if n % 2 == 0 { if n == 4 { "four" } else { str(n) + sorted(n - 1) } } else { sorted(n - 2) + "." } }
fn picky(n: int) -> int <fails> { if n == 0 { fail }; if n < 0 { return -n }; let a = picky(n - 2) or 100; a + picky(n - 3) }
fn move(p: inout P, n: int) { if n <= 0 { p.y += 0.5; return }; p.x += n; move(&p, n - 1); move(&p, n - 2) }
var limit = 2
fn lower(n: int) -> int { if n < limit { return n }; limit += 1; let a = lower(n - 1); a * 2 + lower(n - 2) }
fn few_left(n: int) -> int
  requires n > -3
  ensures result >= 0
{ if n < 0 { 0 } else { few_left(n - 1) + few_left(n - 2) + 1 } }
fn grow(n: int) -> int { if n == 0 { 3 } else { grow(n - 1) * grow(n - 1) } }

let log: [int] = []
print(trib(20), up(0, 14), choose(12, 5), choose(3, 5), noisy(5, log), log)
let steps: [int] = []
moves(4, 1, 2, 3, steps)
print(steps)
for n in 0..9 { print(sorted(n), picky(n) or -5, limit, lower(n), few_left(n)) }
var p = P { x: 0, y: 0.0 }
move(&p, 6)
print(p)
print(grow(5))
print(grow(6))
