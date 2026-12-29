# Ints where floats are wanted, and floats turned into ints: the same answer on every backend.
struct P { a: float, xs: [float] }
enum E { A(x: float), B }
fn half(x: float) -> float { x / 2.0 }
fn wide(n: int) -> float { n }
fn pick(b: bool, n: int) -> float { if b { n } else { 0.5 } }
fn early(b: bool, n: int) -> float { if b { return n }; 1 }
fn total(xs: [float]) -> float { var s = 0.0; for x in xs { s += x }; s }
fn area(e: E) -> float { match e { A(x) => x * 2.0, B => 7 } }
let n = 9007199254740993          # an int can hold this exactly, a float can't
let xs: [float] = [1, 2]
let grid: [[float]] = [[1, 2], [3.5]]
let zeros: [float] = array(3, 0)
print(xs, grid, zeros, total([1, 2, 3]), total(xs), xs[0] or 9)
var p = P { a: n, xs: [4, 5] }
print(p.a, total(p.xs))
p.a = 3
push(p.xs, 6)
print(p.a / 2.0, total(p.xs))
var y: float = n
y += n
print(y, half(n), half(3), wide(n) * 1.5, pick(true, n) + 0.5, early(true, 4) / 8.0, early(false, 4) / 8.0, area(E.A(3)), area(E.B))
print(n + 0.5, 1.5 * n, n < 1.5, n == 9007199254740992.0, n != 1.5, sqrt(n), min(n, 1.5), max(2, 1.5), pow(2, 0.5), abs(n))
let m: map[float] = dict()
m["a"] = 1
print((m["a"] or 0) / 4.0, (m["b"] or 1) / 4.0)
let back = if n > 5 { 2 } else { 0.5 }
print(back / 4.0, floor(n), round(n), min(n, 5), -n + 0.5)

print(int(-2.7), int(2.7), floor(-0.5), floor(2.5), round(2.5), round(-2.5), round(-0.4), round(0.49999999999999994), round(4503599627370497.5))
print(int(5e18), floor(-9.2e18), round(1e18), int(-9223372036854775808.0))
print(1.0 / float(int(-0.5)), 1.0 / float(round(-0.2)), 1.0 / min(0.0, -0.0), 1.0 / max(-0.0, 0.0))
let nan = sqrt(-1.0)
print(min(nan, 1.0), min(1.0, nan), max(nan, 1.0), max(1.0, nan))
fn thirds(n: int) -> float { let k = n / 3; k * 1.0 }
print(1.0 / thirds(-1), 1.0 / thirds(1), min(1.5, thirds(-2)))     # an int zero has no sign
