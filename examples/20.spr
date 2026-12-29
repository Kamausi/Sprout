# A loop's `decreases` clause, checked as the program runs. Until `sprout verify` proves it,
# the measure must stay >= 0 and go down every round, so a loop that would never end stops
# with a broken contract instead of hanging.
fn walk(n: int, step: int) -> int decreases n {
  var i = 0
  var steps = 0
  while i < n decreases n - i { i += step; steps += 1 }
  steps
}
print(walk(10, 3))    # 4 rounds: the measure goes 10, 7, 4, 1
print(walk(10, 0))    # the measure stays at 10: broken contract on the second round
