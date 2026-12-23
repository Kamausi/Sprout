# In how many ways can eleven queens stand on a board without seeing each other? Lists of flags, tried and undone.
fn place(row: int, n: int, cols: [bool], up: [bool], down: [bool]) -> int {
  if row == n { return 1 }
  var ways = 0
  for c in 0..n {
    try {
      if !cols[c] && !up[row + c] && !down[row - c + n] {
        cols[c] = true; up[row + c] = true; down[row - c + n] = true
        ways += place(row + 1, n, cols, up, down)
        cols[c] = false; up[row + c] = false; down[row - c + n] = false
      }
    } else { }
  }
  ways
}
fn run(n: int) -> int { place(0, n, array(n, false), array(2 * n, false), array(2 * n + 1, false)) }
print(run(11))
