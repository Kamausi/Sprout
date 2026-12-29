# A line that starts with -x is a value of its own, also after a block that could be one; `- x` goes on with the line before it.
# Within brackets nothing new can start, so there it goes on either way.
struct Pair { x: int, y: int }
fn away(n: int) -> int {
  if n < 0 { return -1 }
  -n
}
fn last(xs: [float]) -> float {
  let least = -(xs[0] or 0.0)
  -least
}
fn rest(a: int, b: int) -> int {
  a
    - b
}
fn inside(a: int, b: int) -> int {
  let p = Pair { x: a
      - b, y: (a
        - b) }
  let xs = [a
    - b, -b]
  p.x * 100 + p.y * 10 + (xs[0] or 0) - (xs[1] or 0)
}
print(away(3), away(-3), last([2.5]), rest(7, 2), inside(5, 2), 3 - -1, -2 * -3, 4 - 1)
var total = 10
total -= 3
-total
print(total)
