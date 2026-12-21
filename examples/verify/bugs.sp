# Bugs `sprout verify` finds that tests usually miss. Run: sprout verify examples/verify/bugs.sp

# The midpoint bug that hid in binary searches for decades: lo + hi can overflow.
fn mid(lo: int, hi: int) -> int <pure> requires lo <= hi ensures lo <= result && result <= hi {
  (lo + hi) / 2
}

# The textbook fix still overflows when lo can be negative: hi - lo doesn't fit.
fn mid_fixed(lo: int, hi: int) -> int <pure> requires lo <= hi ensures lo <= result && result <= hi {
  lo + (hi - lo) / 2
}

# abs looks obviously non-negative, until x is the smallest int.
fn abs(x: int) -> int <pure> ensures result >= 0 {
  if x < 0 { return -x }
  x
}

# An invariant that the loop body quietly breaks on its last step.
fn count_up(n: int) -> int requires n >= 0 && n < 1000 ensures result == n {
  var i = 0
  while i < n invariant i >= 0 && i < n {
    i += 1
  }
  i
}

# A caller that doesn't meet a requirement.
fn percent(part: int, whole: int) -> int <pure, fails> requires whole > 0 && part >= 0 && part <= whole ensures result >= 0 && result <= 100 {
  part * 100 / whole
}
fn report(done: int, total: int) -> int { percent(done, total) or 0 }

# A loop that may never end: when step is 0, i never moves. `decreases n - i` catches it.
fn walk(n: int, step: int) -> int requires n >= 0 && n <= 1000 && step >= 0 && step <= 10 {
  var i = 0
  while i < n invariant 0 <= i decreases n - i {
    i += step
  }
  i
}

print(mid(2, 8), mid_fixed(2, 8), abs(-3), count_up(4), report(1, 4), walk(10, 2))
