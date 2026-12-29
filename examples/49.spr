# Whole lists rewritten in a call that then fails: every number has to come back.
fn scale(xs: [float], flags: [bool], at: [int], k: float, stop: int) -> int <fails> {
  let n = len(xs)
  for i in 0..n { xs[i] = xs[i] * k + float(i % 3); flags[i] = i % 2 == 0; at[i] = at[i] + i }
  if stop > 0 { at[0] = -5; fail }
  n
}
fn total(xs: [float], flags: [bool], at: [int]) -> float { sum(xs, flags, at) or -1.0 }
fn sum(xs: [float], flags: [bool], at: [int]) -> float <fails> {
  var t = 0.0
  for i in 0..len(xs) { t += xs[i] * float(i % 7) + (if flags[i] { 1.0 } else { 0.0 }) + float(at[i] % 1000) }
  t
}
# many rounds in one try, so the same lists are recorded over and over, between single writes
fn many(xs: [float], flags: [bool], at: [int], rounds: int, stop: bool) -> int {
  try {
    for r in 0..rounds {
      at[r % len(at)] = r
      scale(xs, flags, at, 0.5, 0)
      xs[(r * 31) % len(xs)] = 2.5
      flags[(r * 17) % len(xs)] = true
    }
    if stop { fail }
  } else { return -1 }
  rounds
}
# an inner failure undoes only its own part
fn nested(xs: [float], flags: [bool], at: [int]) -> int {
  var got = 0
  try {
    scale(xs, flags, at, 2.0, 0)
    got = scale(xs, flags, at, 3.0, 1) or -2
    xs[1] = 100.0
    if at[len(at) - 1] % 2 == 0 { fail }
  } else { got += 1000 }
  got
}
for n in [1, 5, 100, 3001, 70001] {
  let xs = array(n + 1, 1.5)
  let flags = array(n + 1, false)
  let at = array(n + 1, 7)
  print(n, total(xs, flags, at))
  print(scale(xs, flags, at, 2.0, 0) or -1, total(xs, flags, at))
  print(scale(xs, flags, at, 2.0, 1) or -1, total(xs, flags, at))
  print(many(xs, flags, at, 40, true), total(xs, flags, at))
  print(many(xs, flags, at, 9, false), total(xs, flags, at))
  if n > 4 { print(nested(xs, flags, at), total(xs, flags, at)); push(at, (pop(at) or 0) + 1); print(nested(xs, flags, at), total(xs, flags, at)) }
}
# one place written again and again, then whole lists, then more of the same: the record gets tidied in between
fn poke(xs: [float], spare: [int], times: int) <fails> { for i in 0..times { push(spare, i); pop(spare); xs[i % 3] = float(i) } }
fn tidied(xs: [float], flags: [bool], at: [int], spare: [int]) -> int {
  try { poke(xs, spare, 30000); scale(xs, flags, at, 3.0, 0); poke(xs, spare, 50000); fail } else { return -1 }
  0
}
let xs = array(500, 1.25)
let flags = array(500, true)
let at = array(500, 3)
for i in 0..500 { if i % 5 == 0 { try { xs[i] = float(i); flags[i] = false; at[i] = i } else { } } }
print(total(xs, flags, at), tidied(xs, flags, at, [1, 2]), total(xs, flags, at))
