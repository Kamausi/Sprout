# A `try` or `or` inside the first half of an `if let` must not make a failure forget what the other half wrote.
struct P { a: int, b: float }
fn first(fs: [float], p: inout P, n: int) -> float <fails> { for i in 0..4 { fs[n] += 0.5 }; p.b }
fn both(xs: [int], fs: [float], p: inout P, n: int) -> int <fails> {
  if let v = first(fs, &p, n) {
    p.b = first(fs, &p, 9) or 0.25
    p.a += 1
  } else {
    for i in 0..len(xs) { xs[i] = xs[i] % 100 + 7 }
  }
  if p.a > 3 { fail }
  xs[0]
}
fn go(xs: [int], fs: [float], p: inout P, n: int) -> int { both(xs, fs, &p, n) or 1000 }

for n in [0, 5] {
  for a in [1, 4] {
    var xs = [3, 104]
    var fs = [0.5]
    var p = P { a: a, b: 2.5 }
    print(go(xs, fs, &p, n), xs, fs, p.a, p.b)
  }
}
