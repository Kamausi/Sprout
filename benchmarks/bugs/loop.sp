# Bug 4: a loop that never ends when step is 0.
fn walk(n: int, step: int) -> int <pure> decreases n {
  var i = 0
  var steps = 0
  while i < n decreases n - i { i += step; steps += 1 }
  steps
}
print(walk(10, 0))
