# Undoing a pop followed by a push, and leaving a try early many times.
# pop then push writes over the old last element: a failure has to bring it back
fn swap_last(xs: [int], n: int) -> int {
  var t = 0
  for i in 0..n { try { t += pop(xs); push(xs, 90 + i); fail } else { t += 1 } }
  t
}
# leaving a try early keeps what it wrote
fn early(n: int) -> int {
  let xs = [0, 0]
  for i in 0..n { try { xs[0] = xs[0] + 1; if i % 2 == 0 { continue }; xs[1] = xs[1] + 1 } else { } }
  (xs[0] or 0) * 10 + (xs[1] or 0)
}

let xs = [4, 5, 6]
print(swap_last(xs, 2), xs)
print(early(100001))
