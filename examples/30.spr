# Native loops run unchecked when one test up front shows that's safe. These are the cases where it
# isn't: the same array under two names, an index that runs off the end, a write that must be undone.
fn spread(a: [int], b: [int], n: int) <fails> { for i in 0..n { a[i] = a[i] + b[2] } }
fn shift(a: [int], b: [int], n: int) <fails> { for i in 1..n { a[i] = b[i - 1] + 1 } }
fn totals(rows: [int], out: [int], w: int, h: int) <fails> {
  for y in 0..h { for x in 0..w { out[y] = out[y] + rows[y * w + x] } }
}
fn demo() <fails> {
  var p = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
  var q = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
  spread(p, q, 10)
  print(p)
  spread(q, q, 10)                     # q[2] changes halfway through: later elements see the new value
  print(q)
  var r = array(10, 0)
  shift(r, r, 10)
  print(r)
  var out = array(3, 0)
  totals([1, 2, 3, 4, 5, 6], out, 2, 3)
  print(out)
}
try { demo() } else { print("no") }
var old = [5, 5, 5, 5]
try { spread(old, [1, 1, 1], 6) } else { print("ran off the end:", old) }     # four writes undone
try { totals([1, 2, 3], old, 9223372036854775807, 2) } else { print("huge width:", old) }
try { spread(old, [1, 1, 1], 4); print(old); fail } else { print("undone:", old) }
