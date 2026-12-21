# Maps that grow, shrink and roll back inside failure contexts, nested ones too.
fn fill(m: map[int], n: int, stop: int) <fails> {
  for i in 0..n { m["k" + str(i)] = i; if i % 3 == 0 { remove(m, "k" + str(i)) }; if i == stop { fail } }
}
fn sum(m: map[int]) -> int { var t = 0; for k in keys(m) { t += m[k] or 0 }; t }
fn main_test() -> int {
  var m: map[int] = dict()
  m["first"] = 1000
  try { fill(m, 100, -1) } else { print("not reached") }
  print(len(m), sum(m))
  try { fill(m, 5000, 4000) } else { print("rolled back") }
  print(len(m), sum(m), m["k4"] or -1, m["k3000"] or -1)
  try {
    m["outer"] = 1
    try { fill(m, 900, 700) } else { m["inner failed"] = 1 }
    try { fill(m, 300, -1) } else { }
    if len(m) > 100 { fail }
  } else { print("outer rolled back") }
  print(len(m), sum(m))
  var words: map[[str]] = dict()
  for i in 0..200 { try { words[str(i)] = ["w" + str(i)]; if i % 2 == 1 { fail } } else { } }
  print(len(words), words["42"] or [], words["43"] or ["none"])
  for i in 0..50 { try { m["last" + str(i)] = i; if i == 40 { return len(m) } } else { } }
  -1
}
print(main_test())
