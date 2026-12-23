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
