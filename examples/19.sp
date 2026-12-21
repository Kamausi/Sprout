# Rollback: what a failed context undoes, and what it can skip.
# An array made before a failure context is restored when the context fails.
# An array made inside one is thrown away with it, so its writes need no undo log.

fn fill_then_fail(xs: [int], n: int) <fails> {
  for i in 0..len(xs) { xs[i] = n }
  push(xs, n)
  if n > 2 { fail }
}

fn build(n: int) -> [int] <fails> {
  var fresh = array(3, 0)
  for i in 0..3 { fresh[i] = i * n }
  push(fresh, n)
  if n == 0 { fail }
  fresh
}

var old = [1, 2, 3]
try { fill_then_fail(old, 9) } else { print("failed") }
print(old)                       # restored: [1, 2, 3]
try { fill_then_fail(old, 1) } else { print("not reached") }
print(old)                       # kept: [1, 1, 1, 1]

print(build(5) or [-1])          # made inside, kept: [0, 5, 10, 5]
print(build(0) or [-1])          # made inside, discarded: [-1]

# Nested: an array made in the outer context is old to the inner one.
var keep = [0]
try {
  var mid = [7, 7]
  try { mid[0] = 1; keep[0] = 1; fail } else { print("inner undone") }
  print(mid, keep)               # [7, 7] [0]
  mid[1] = 2
  keep[0] = 2
  print(mid, keep)               # [7, 2] [2]
  fail
} else { print("outer undone") }
print(keep)                      # [0]

# A fresh array of strings: counted elements, replaced inside a failing context.
fn names(fail_it: bool) -> [str] <fails> {
  var ns = ["a", "b"]
  ns[0] = "z"
  if fail_it { fail }
  ns
}
print(names(false) or ["none"])
print(names(true) or ["none"])

# Bytes: a slice is a view into its source, so a slice made inside a context still writes
# into older memory, and that write is undone.
var buf = new_bytes(4)
try {
  var view = slice(buf, 1, 3) or new_bytes(0)
  view[0] = 9
  buf[3] = 7
  fail
} else { print("bytes undone") }
print(buf[0] or -1, buf[1] or -1, buf[2] or -1, buf[3] or -1)     # 0 0 0 0
fn fresh_bytes(fail_it: bool) -> int <fails> {
  var b = new_bytes(3)
  b[0] = 5; b[2] = 6
  if fail_it { fail }
  b[0] + b[2]
}
print(fresh_bytes(false) or -1, fresh_bytes(true) or -1)   # 11 -1
