# without saying what it gives back: it's what the other ends give
fn fib(n: int) { if n < 2 { return n }; fib(n - 1) + fib(n - 2) }
fn half(n: int) { if n == 0 { 100 } else { half(n - 1) / 2 } }
fn shrink(n: int) { if n == 0 { 1 } else { shrink(n - 1) * 0.5 } }
fn stars(n: int) { if n == 0 { "" } else { "*" + stars(n - 1) } }
fn is_even(n: int) { if n == 0 { true } else { is_odd(n - 1) } }
fn is_odd(n: int) { if n == 0 { false } else { is_even(n - 1) } }
struct Spot { x: int, y: int }
fn walk(n: int) { if n == 0 { return Spot { x: 0, y: 0 } }; let p = walk(n - 1); if n % 2 == 0 { Spot { x: p.x + 1, y: p.y } } else { Spot { x: p.x, y: p.y + n } } }
fn count(xs: [int], i: int) <fails> { if i == len(xs) { return 0 }; let rest = count(xs, i + 1); if xs[i] > 2 { rest + 1 } else { rest } }
fn try_it(n: int) <fails> { if n < 0 { fail }; if n == 1 { return 7 }; try_it(n - 2) or 3 }
fn say(n: int) { if n == 0 { print("done"); return }; print(n); say(n - 1); n * 2 }
print(fib(20), half(3), half(9), shrink(3), stars(4) + "|", is_even(10), is_odd(10))
let p = walk(5); print(p.x, p.y)
print(count([1, 2, 3, 4], 0) or -1, try_it(5) or 0, try_it(4) or 0)
say(2)
