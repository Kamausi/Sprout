# Counting loops whose counter goes where the loop's own bounds don't say: past the end after the
# loop, or moved a second time inside it. Those indexes must still be checked.
fn after(xs: [int], n: int) -> int <fails> {
  for r in 0..2 {
    var i = 0
    while i < n { xs[i] += 1; i += 1 }
    xs[i] = 99                      # i is n here
  }
  xs[0]
}
fn twice(xs: [int], n: int) -> int <fails> {
  for r in 0..2 {
    var i = 0
    while i < n {
      if i == 2 { i += 5 }
      xs[i] += 1                    # i may be 7 here
      i += 1
    }
  }
  xs[0]
}
fn before(xs: [int], n: int) -> int <fails> {
  for r in 0..2 {
    var i = 0 - 1
    if r == 1 { xs[i] = 5 }
    i += 1
    while i < n { xs[i] += 1; i += 1 }
  }
  xs[0]
}
let a = [1, 2, 3, 4]
print(after(a, 4) or -1, a)
print(after(a, 3) or -1, a)
print(twice(a, 4) or -1, a)
print(twice(a, 2) or -1, a)
print(before(a, 4) or -1, a)
# Made inside the same attempt, an array needs no undo log, so natively these take the unchecked copy.
fn mine(k: int, n: int) -> int <fails> {
  let xs = [1, 2, 3, 4]
  let x = if k == 0 { after(xs, n) } else { if k == 1 { twice(xs, n) } else { before(xs, n) } }
  print(k, n, xs)
  x
}
for k in 0..3 { for n in 0..6 { print(mine(k, n) or -1) } }
