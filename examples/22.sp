# [bool] arrays: native builds keep one byte per flag (a 20-million-flag sieve takes 20 MB, not
# 160 MB). Every way of making, changing and reading one has to agree with the other backends.

struct Row { name: str, cells: [bool] }

fn demo() <fails> {
  var flags = array(10, false)
  flags[3] = true
  flags[7] = !flags[3]
  print(flags, len(flags))

  var grown: [bool] = []                 # starts empty, becomes [bool] at its first push
  for i in 0..6 { push(grown, i % 2 == 0) }
  print(grown, pop(grown) or false, grown)

  var lit = [true, false, true]
  print(str(lit), join(lit, "-"))
  var none: [bool] = []                  # an empty [] starts 8 bytes wide: concat repacks
  print(concat(none, lit), concat(lit, grown), slice(lit, 1, 3) or [])

  var count = 0
  for f in flags { if f { count += 1 } }
  print(count)

  var m: map[bool] = dict()
  m["a"] = true
  m["b"] = false
  print(values(m), keys(m))

  # rollback: writes, pushes and pops inside a failed try come undone
  var keep = [true, true, true]
  try { keep[0] = false; push(keep, false); fail } else { print("undone") }
  try { let x = pop(keep) or true; keep[1] = x; fail } else { print("undone again") }
  print(keep)


  var grid = [[true, false], [false, false, true]]
  grid[1][0] = true
  var row = Row { name: "r", cells: array(4, true) }
  row.cells[2] = false
  print(grid, row.cells)
}

fn primes_below(n: int) -> int <fails> {
  var sieve = array(n, true)
  var c = 0
  for i in 2..n {
    if sieve[i] {
      c += 1
      var j = i * i
      while j < n { sieve[j] = false; j += i }
    }
  }
  c
}
print(primes_below(100000) or -1)
try { demo() } else { print("failed") }
