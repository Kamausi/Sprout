# The longest chain of "halve it, or triple it and add one" below two million.
fn chain(start: int) -> int {
  var n = start
  var steps = 0
  while n != 1 { n = if n % 2 == 0 { n / 2 } else { 3 * n + 1 }; steps += 1 }
  steps
}
fn run(top: int) -> int {
  var best = 0
  var at = 0
  for i in 1..top { let s = chain(i); if s > best { best = s; at = i } }
  at * 1000 + best
}
print(run(2000000))
